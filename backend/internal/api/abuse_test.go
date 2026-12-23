package api

import (
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"

	"se2planner/internal/store"
)

func setCookie(t *testing.T, base, cookie string) *http.Cookie {
	t.Helper()
	req, _ := http.NewRequest("GET", base+"/api/session", nil)
	req.Header.Set("Cookie", cookie)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	got := resp.Cookies()
	if len(got) != 1 {
		t.Fatalf("got %v", got)
	}
	return got[0]
}

func TestCookieIsBoundToTheHostOnHTTPS(t *testing.T) {
	srv, _, s := serverWith(t)
	value := store.NewID() + store.NewID()
	if c := setCookie(t, srv.URL, cookieName+"="+value); c.Name != cookieName || c.Value != value || c.Secure {
		t.Fatalf("over http: %v", c)
	}
	if c := setCookie(t, srv.URL, cookieName+"="+strings.Repeat("x!", 22)); c.Value == strings.Repeat("x!", 22) {
		t.Fatal("a value the server cannot have made was kept")
	}
	s.SecureCookie = true
	// Another subdomain can plant the plain name, but not the one with the prefix.
	if c := setCookie(t, srv.URL, cookieName+"="+value); c.Value == value {
		t.Fatal("a planted cookie was taken over")
	}
	c := setCookie(t, srv.URL, "__Host-"+cookieName+"="+value)
	// Browsers refuse the prefix unless all of this is so.
	if c.Name != "__Host-"+cookieName || c.Value != value || !c.Secure || !c.HttpOnly || c.Path != "/" || c.Domain != "" {
		t.Fatalf("over https: %v", c)
	}
	a := &Auth{publicURL: "https://se2.example.com"}
	for _, name := range []string{adminCookie, loginCookie} {
		if c := a.cookie(name, "x", time.Hour); c.Name != "__Host-"+name || !c.Secure || !c.HttpOnly || c.Path != "/" || c.Domain != "" {
			t.Fatalf("got %v", c)
		}
	}
}

func TestAdminCookieWithoutPrefixIsIgnoredOnHTTPS(t *testing.T) {
	a := &Auth{publicURL: "https://x", sessions: map[store.Owner]adminSession{store.OwnerOf("key"): {"ada", time.Now().Add(time.Hour)}}}
	for name, want := range map[string]string{adminCookie: "", "__Host-" + adminCookie: "ada"} {
		r, _ := http.NewRequest("GET", "/", nil)
		r.AddCookie(&http.Cookie{Name: name, Value: "key"})
		if got := a.admin(r); got != want {
			t.Errorf("%s: got %q", name, got)
		}
	}
}

func TestOnlyAdministratorsChangeTheCatalog(t *testing.T) {
	srv, _, s := serverWith(t)
	entry := func(size int) map[string]any {
		return map[string]any{"kind": "block", "name": "Block " + store.NewID(), "data": map[string]any{
			"components": []any{map[string]any{"item": "x", "name": strings.Repeat("y", size)}}}}
	}
	first := map[string]any{"item": "x", "count": 1}
	for range 2 { // without a login set up, and with one
		visitor := session(t, srv)
		visitor.do("POST", "/api/catalog", entry(1), 401)
		visitor.do("PUT", "/api/catalog/Steel_Plate", entry(1), 401)
		visitor.do("DELETE", "/api/catalog/Steel_Plate", nil, 401)
		visitor.do("PUT", "/api/catalog/Steel_Plate/first", first, 401)
		visitor.do("DELETE", "/api/catalog/Steel_Plate/first", nil, 401)
		admin(t, srv, s)
	}
	ada := admin(t, srv, s)
	ada.do("POST", "/api/catalog", entry(20_000), 413)
	slug := ada.do("POST", "/api/catalog", entry(1), 200)["slug"].(string)
	if session(t, srv).entry(slug) == nil {
		t.Fatal("visitors do not see the new entry")
	}
	ada.do("DELETE", "/api/catalog/"+slug, nil, 200)
}

func TestNothingIsSavedOnceTheStorageIsFull(t *testing.T) {
	srv, st, s := serverWith(t)
	plan := func(size int) map[string]any {
		return map[string]any{"name": "x", "data": map[string]any{"blocks": []any{}, "pad": strings.Repeat("x", size)}}
	}
	c := session(t, srv)
	var ids []string
	for range 40 {
		ids = append(ids, c.do("POST", "/api/plans", plan(200_000), 200)["id"].(string))
	}
	before, err := st.Storage(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if before < 40*200_000 {
		t.Fatalf("40 builds of 200 KB count as %d bytes", before)
	}
	st.MaxBytes = before + 500_000
	small := c.do("POST", "/api/plans", plan(10), 200)["id"].(string)
	saved := 0
	for ; saved < 10 && c.rawStatus("POST", "/api/plans", plan(200_000)).code == 200; saved++ {
	}
	if saved != 2 {
		t.Fatalf("saved %d builds of 200 KB in 500 KB", saved)
	}
	c.do("POST", "/api/plans", plan(200_000), 507)
	c.do("PUT", "/api/plans/"+small, plan(200_000), 507)
	c.do("POST", "/api/plans/"+ids[0]+"/copy", nil, 507)
	st.MaxBytes = 1
	c.do("POST", "/api/requests", map[string]any{"kind": "block", "name": "New " + store.NewID(), "data": map[string]any{}}, 507)
	// Visitors cannot keep administrators from working.
	ada := admin(t, srv, s)
	slug := ada.do("POST", "/api/catalog", map[string]any{"kind": "block", "name": "Block " + store.NewID(), "data": map[string]any{}}, 200)["slug"].(string)
	ada.do("DELETE", "/api/catalog/"+slug, nil, 200)
	if err := s.Traffic.Flush(t.Context()); err != nil {
		t.Fatal("traffic must be dropped quietly:", err)
	}
	// What is there can still be used, and room can be made.
	c.do("GET", "/api/plans/"+ids[0], nil, 200)
	c.do("PUT", "/api/plans/"+ids[0], plan(5), 200)
	for _, id := range ids {
		c.do("DELETE", "/api/plans/"+id, nil, 200)
	}
}

func TestOneAddressCannotFillTheDatabase(t *testing.T) {
	srv, _, s := serverWith(t)
	s.Traffic.perMinute = 1_000_000
	plan := func(size int) map[string]any {
		return map[string]any{"name": "x", "data": map[string]any{"blocks": []any{}, "pad": strings.Repeat("x", size)}}
	}
	c := session(t, srv)
	c.do("POST", "/api/plans", plan(300_000), 413)
	id := c.do("POST", "/api/plans", plan(10), 200)["id"].(string)
	saved := 0
	for ; saved < 200; saved++ {
		// A new session every time does not help.
		if code := session(t, srv).rawStatus("POST", "/api/plans", plan(250_000)).code; code == http.StatusTooManyRequests {
			break
		} else if code != 200 {
			t.Fatal(code)
		}
	}
	if saved < 70 || saved > 90 { // 20 MB
		t.Fatalf("saved %d builds", saved)
	}
	c.do("PUT", "/api/plans/"+id, plan(250_000), 429)
	c.do("PUT", "/api/plans/"+id, plan(5), 200)
	if !s.Traffic.mayStore(netip.MustParseAddr("127.0.0.1"), 1000, time.Now().Add(25*time.Hour)) {
		t.Fatal("the next day does not start again")
	}
}

func TestBrokenRequestsAreNotServerErrors(t *testing.T) {
	srv, _ := server(t)
	c := session(t, srv)
	// Decodes to fewer bytes than an ID has.
	c.do("GET", "/api/plans/AAAAAAAAAA%0A%0AAAAAAAAAAA", nil, 404)
	resp, err := http.Post(srv.URL+"/api/plans", "application/json", strings.NewReader("{\"name\":\"a\",\"data\":{\"blocks\":[],\"x\":\"\xff\"}}"))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("got %d", resp.StatusCode)
	}
}

func TestUploadsAreLimited(t *testing.T) {
	srv, _, s := serverWith(t)
	c := session(t, srv)
	s.Traffic.perMinute = 300
	for range uploadsPerMinute {
		c.do("POST", "/api/blueprints", nil, 400)
	}
	c.do("POST", "/api/blueprints", nil, 429)
}

// Saving a ship with a build is work, too, even when the build is not there.
func TestSavingShipsIsLimited(t *testing.T) {
	srv, _, s := serverWith(t)
	c := session(t, srv)
	s.Traffic.perMinute = 300
	n := 0
	for ; n < 100 && c.rawStatus("PUT", "/api/plans/3f2b8c1e-5a7d-4e90-b1c2-8d6f0a9e7b34/blueprint", nil).code == 404; n++ {
	}
	if n < 3*uploadsPerMinute-1 || n > 3*uploadsPerMinute+2 {
		t.Fatalf("%d requests got through", n)
	}
}
