package api

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"se2planner/internal/catalog"
	"se2planner/internal/store"
	"se2planner/internal/wiki"
)

// server starts the API on an empty database. The tests need MariaDB:
// TEST_DATABASE_DSN must name a database whose name ends in _test, because its
// tables are cleared.
func server(t *testing.T) (*httptest.Server, *store.Store) {
	t.Helper()
	srv, st, _ := serverWith(t)
	return srv, st
}

// serverWith also returns the API, to change its settings.
func serverWith(t *testing.T) (*httptest.Server, *store.Store, *Server) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("TEST_DATABASE_DSN is not set")
	}
	if db := dsn[strings.LastIndex(dsn, "/")+1:]; !strings.HasSuffix(strings.Split(db, "?")[0], "_test") {
		t.Fatal("TEST_DATABASE_DSN must point to a database ending in _test")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	st, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	static := t.TempDir()
	os.WriteFile(filepath.Join(static, "index.html"), []byte("<title>app</title>"), 0o644)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s := &Server{Store: st, Sync: wiki.NewSyncer(st, log), Log: log, StaticDir: static, Background: t.Context(), Traffic: NewTraffic(st, log, 0, false)}
	srv := httptest.NewServer(s.Handler())
	t.Cleanup(srv.Close)
	return srv, st, s
}

// admin returns a signed-in administrator.
func admin(t *testing.T, srv *httptest.Server, s *Server) client {
	s.Auth = &Auth{sessions: map[store.Owner]adminSession{store.OwnerOf("key"): {"ada", time.Now().Add(time.Hour)}}}
	c := session(t, srv)
	u, _ := url.Parse(srv.URL)
	c.http.Jar.SetCookies(u, []*http.Cookie{{Name: adminCookie, Value: "key"}})
	return c
}

type client struct {
	t    *testing.T
	http *http.Client
	base string
}

func session(t *testing.T, srv *httptest.Server) client {
	jar, _ := cookiejar.New(nil)
	return client{t, &http.Client{Jar: jar}, srv.URL}
}

func (c client) do(method, path string, body any, want int) map[string]any {
	c.t.Helper()
	raw := c.raw(method, path, body, want)
	var out map[string]any
	json.Unmarshal(raw, &out)
	return out
}

func (c client) raw(method, path string, body any, want int) []byte {
	c.t.Helper()
	got := c.rawStatus(method, path, body)
	if got.code != want {
		c.t.Fatalf("%s %s: got %d, want %d: %s", method, path, got.code, want, got.body)
	}
	return []byte(got.body)
}

type answer struct {
	code int
	body string
}

func (c client) rawStatus(method, path string, body any) answer {
	c.t.Helper()
	js, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, c.base+path, bytes.NewReader(js))
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return answer{resp.StatusCode, string(out)}
}

func (c client) entry(slug string) *catalog.Entry {
	c.t.Helper()
	var list []catalog.Entry
	if err := json.Unmarshal(c.raw("GET", "/api/catalog", nil, 200), &list); err != nil {
		c.t.Fatal(err)
	}
	for _, e := range list {
		if e.Slug == slug {
			return &e
		}
	}
	return nil
}

func wikiEntry(slug string, mass float64) *catalog.Entry {
	return &catalog.Entry{Slug: slug, Kind: "block", Name: slug, Category: "Test", SourceURL: "https://example.test", Data: catalog.Data{Mass: mass}}
}

func TestSessionsAreSeparate(t *testing.T) {
	srv, _ := server(t)
	alice, bob := session(t, srv), session(t, srv)
	plan := map[string]any{"name": "Miner", "data": map[string]any{"blocks": []any{}}}
	id := alice.do("POST", "/api/plans", plan, 200)["id"].(string)
	alice.do("GET", "/api/plans/"+id, nil, 200)
	alice.do("PUT", "/api/plans/"+id, plan, 200)
	if got := string(alice.raw("GET", "/api/plans", nil, 200)); !strings.Contains(got, id) || !strings.Contains(got, `"Miner"`) || strings.Contains(got, "blocks") {
		t.Fatalf("the list should name the build but not contain it: %s", got)
	}
	bob.do("PUT", "/api/plans/"+id, plan, 404)
	bob.do("DELETE", "/api/plans/"+id, nil, 404)
	if got := string(bob.raw("GET", "/api/plans", nil, 200)); strings.TrimSpace(got) != "[]" {
		t.Fatal(got)
	}
	alice.do("DELETE", "/api/plans/"+id, nil, 200)
	alice.do("GET", "/api/plans/"+id, nil, 404)
}

func TestEditsSurviveWikiUpdates(t *testing.T) {
	srv, st, s := serverWith(t)
	slug := "Edit_" + store.NewID()
	save := func(mass float64) store.Change {
		c, err := st.SavePage(t.Context(), "https://example.test/"+slug, "1", 1, wikiEntry(slug, mass), "")
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	if save(10) != store.Added || save(10) != store.Unchanged {
		t.Fatal("wrong change reported")
	}
	ada, bob := admin(t, srv, s), session(t, srv)
	ada.do("PUT", "/api/catalog/"+slug, map[string]any{"kind": "block", "name": "Mine", "data": map[string]any{"mass": 99}}, 200)
	if e := ada.entry(slug); e.Data.Mass != 99 || e.Origin != "edited" || e.WikiChanged {
		t.Fatalf("got %+v", e)
	}
	if save(20) != store.Updated {
		t.Fatal("update not noticed")
	}
	if e := ada.entry(slug); e.Data.Mass != 99 || !e.WikiChanged {
		t.Fatalf("edit was lost or the wiki change not flagged: %+v", e)
	}
	if e := bob.entry(slug); e.Data.Mass != 99 || e.Origin != "edited" {
		t.Fatalf("others do not see the edit: %+v", e)
	}
	ada.do("DELETE", "/api/catalog/"+slug, nil, 200)
	if e := ada.entry(slug); e.Data.Mass != 20 {
		t.Fatalf("got %+v", e)
	}
	ada.do("PUT", "/api/catalog/"+slug, map[string]any{"kind": "block", "name": "Bad", "data": map[string]any{"mass": -1}}, 400)
	ada.do("PUT", "/api/catalog/"+slug, map[string]any{"kind": "ship", "name": "Bad"}, 400)
}

func TestSessionLastsAYearFromEveryVisit(t *testing.T) {
	srv, _ := server(t)
	c := session(t, srv)
	var value string
	for i := range 2 {
		resp, err := c.http.Get(srv.URL + "/api/catalog")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		got := resp.Cookies()
		if len(got) != 1 || got[0].MaxAge != 365*24*3600 {
			t.Fatalf("visit %d: got %v", i+1, got)
		}
		if i > 0 && got[0].Value != value {
			t.Fatal("the second visit started a new session")
		}
		value = got[0].Value
	}
}

func TestAnyoneWithTheUUIDCanOpenABuild(t *testing.T) {
	srv, _ := server(t)
	alice, bob := session(t, srv), session(t, srv)
	plan := map[string]any{"name": "Shared", "data": map[string]any{"blocks": []any{map[string]any{"slug": "x", "count": 2}}}}
	id := alice.do("POST", "/api/plans", plan, 200)["id"].(string)
	if !regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`).MatchString(id) {
		t.Fatalf("%q is not a version 4 UUID", id)
	}
	if alice.do("GET", "/api/plans/"+id, nil, 200)["mine"] != true {
		t.Fatal("the author does not own the build")
	}
	if p := bob.do("GET", "/api/plans/"+strings.ToUpper(id), nil, 200); p["mine"] != false || p["name"] != "Shared" {
		t.Fatalf("the opened build has the wrong content: %v", p)
	}
	copied := bob.do("POST", "/api/plans/"+id+"/copy", nil, 200)
	if copied["id"] == id || copied["name"] != "Shared" {
		t.Fatalf("got %v", copied)
	}
	alice.do("DELETE", "/api/plans/"+id, nil, 200)
	bob.do("GET", "/api/plans/"+id, nil, 404)
	bob.do("PUT", "/api/plans/"+copied["id"].(string), plan, 200)
}

func TestOldBuildsGetAUUIDAndKeepTheirLinks(t *testing.T) {
	srv, _ := server(t)
	alice := session(t, srv)
	id := alice.do("POST", "/api/plans", map[string]any{"name": "Old", "data": map[string]any{"blocks": []any{}}}, 200)["id"].(string)
	db, err := sql.Open("mysql", os.Getenv("TEST_DATABASE_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	short := store.NewID()
	if _, err := db.Exec(`UPDATE plans SET id = ? WHERE id = ?`, short, id); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(t.Context(), os.Getenv("TEST_DATABASE_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	p := alice.do("GET", "/api/plans/"+short, nil, 200)
	if p["name"] != "Old" || p["mine"] != true || len(p["id"].(string)) != 36 {
		t.Fatalf("got %v", p)
	}
	alice.do("GET", "/api/plans/"+p["id"].(string), nil, 200)
}

func TestFirstPartDoesNotBlockWikiUpdates(t *testing.T) {
	srv, st, s := serverWith(t)
	ada, bob := admin(t, srv, s), session(t, srv)
	slug := "First_" + store.NewID()
	save := func(mass float64) {
		if _, err := st.SavePage(t.Context(), "https://example.test/"+slug, "1", 1, wikiEntry(slug, mass), ""); err != nil {
			t.Fatal(err)
		}
	}
	save(10)
	at := "/api/catalog/" + slug + "/first"
	ada.do("PUT", at, map[string]any{"item": "Motor", "count": 2}, 200)
	ada.do("PUT", at, map[string]any{"item": "", "count": 1}, 400)
	ada.do("PUT", at, map[string]any{"item": "Motor", "count": 0}, 400)
	save(20)
	if e := ada.entry(slug); e.Data.Mass != 20 || e.Origin != "wiki" || e.Data.First == nil || *e.Data.First != (catalog.FirstPart{Item: "Motor", Count: 2}) {
		t.Fatalf("got %+v", e)
	}
	if e := bob.entry(slug); e.Data.First == nil {
		t.Fatal("others do not see the first part")
	}
	ada.do("PUT", "/api/catalog/"+slug, map[string]any{"kind": "block", "name": "Mine", "data": map[string]any{"mass": 5}}, 200)
	if e := ada.entry(slug); e.Data.Mass != 5 || e.Data.First == nil {
		t.Fatalf("got %+v", e)
	}
	ada.do("DELETE", at, nil, 200)
	if e := ada.entry(slug); e.Data.First != nil {
		t.Fatal("the first part is still there")
	}
}

// Browsers keep the catalog and get it again only when it changed for them.
func TestCatalogIsSentOnlyWhenItChanged(t *testing.T) {
	srv, st, s := serverWith(t)
	ada, bob := admin(t, srv, s), session(t, srv)
	slug := "Cache_" + store.NewID()
	save := func(mass float64) {
		if _, err := st.SavePage(t.Context(), "https://example.test/"+slug, "1", 1, wikiEntry(slug, mass), ""); err != nil {
			t.Fatal(err)
		}
	}
	get := func(c client, etag string, want int) string {
		t.Helper()
		req, _ := http.NewRequest("GET", srv.URL+"/api/catalog", nil)
		req.Header.Set("If-None-Match", etag)
		resp, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("got %d, want %d", resp.StatusCode, want)
		}
		if want == 200 && !resp.Uncompressed {
			t.Fatal("the catalog was not compressed")
		}
		return resp.Header.Get("ETag")
	}
	save(10)
	wiki := get(ada, "", 200)
	get(ada, wiki, 304)
	get(bob, wiki, 304)

	edited := ada.do("PUT", "/api/catalog/"+slug, map[string]any{"kind": "block", "name": "Mine", "data": map[string]any{"mass": 99}}, 200)
	if edited["origin"] != "edited" || edited["name"] != "Mine" || edited["sourceUrl"] != "https://example.test" {
		t.Fatalf("got %v", edited)
	}
	changed := get(ada, wiki, 200)
	get(bob, changed, 304)
	if back := ada.do("DELETE", "/api/catalog/"+slug, nil, 200); back["origin"] != "wiki" || back["name"] != slug {
		t.Fatalf("got %v", back)
	}
	get(bob, changed, 200)
	get(bob, wiki, 304)

	save(20)
	get(bob, wiki, 200)
	if e := bob.entry(slug); e.Data.Mass != 20 {
		t.Fatalf("got %+v", e)
	}
	if _, err := st.RemovePages(t.Context(), []string{"https://example.test/" + slug}); err != nil {
		t.Fatal(err)
	}
	if e := bob.entry(slug); e != nil {
		t.Fatalf("the removed page is still there: %+v", e)
	}
	added := ada.do("POST", "/api/catalog", map[string]any{"kind": "block", "name": slug, "data": map[string]any{"mass": 1}}, 200)
	if added["origin"] != "custom" {
		t.Fatalf("got %v", added)
	}
	if gone := strings.TrimSpace(string(ada.raw("DELETE", "/api/catalog/"+added["slug"].(string), nil, 200))); gone != "null" {
		t.Fatal(gone)
	}
}

// Blueprint imports list blocks the wiki lacks under the name its page would
// have. Adding such a block must give it that name.
func TestAddedEntriesAreNamedLikeWikiPages(t *testing.T) {
	srv, st, s := serverWith(t)
	c := admin(t, srv, s)
	add := func(name string) string {
		return c.do("POST", "/api/catalog", map[string]any{"kind": "block", "name": name, "data": map[string]any{"mass": 1}}, 200)["slug"].(string)
	}
	id := store.NewID()
	if got := add("Cable A/B 2.5 m " + id); got != "Cable_A_B_2.5_m_"+id {
		t.Fatal(got)
	}
	if got := add("Cable A/B 2.5 m " + id); !strings.HasPrefix(got, "custom-") {
		t.Fatalf("a second entry replaced the first: %s", got)
	}
	taken := "Wiki_" + id
	if _, err := st.SavePage(t.Context(), "https://example.test/"+taken, "1", 1, wikiEntry(taken, 5), ""); err != nil {
		t.Fatal(err)
	}
	if got := add("Wiki " + id); !strings.HasPrefix(got, "custom-") {
		t.Fatalf("an added entry replaced a wiki page: %s", got)
	}
}

func TestRequestsAreChecked(t *testing.T) {
	srv, _ := server(t)
	c := session(t, srv)
	c.do("POST", "/api/plans", map[string]any{"name": " ", "data": map[string]any{"blocks": []any{}}}, 400)
	c.do("POST", "/api/plans", map[string]any{"name": "x", "data": map[string]any{}}, 400)
	c.do("POST", "/api/plans", map[string]any{"name": "x", "data": strings.Repeat("x", 2<<20)}, 413)
	c.do("GET", "/api/nope", nil, 404)
	if body := string(c.raw("GET", "/plan/abc", nil, 200)); !strings.Contains(body, "app") {
		t.Fatal(body)
	}
	req, _ := http.NewRequest("POST", srv.URL+"/api/plans", strings.NewReader("{}"))
	req.Header.Set("Origin", "https://evil.example")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin request got %d", resp.StatusCode)
	}

	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	f, _ := mw.CreateFormFile("file", "ship.json")
	f.Write([]byte(`{"Definition":"afcc04c2-d2a9-4179-9df3-89c1bdef7470","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3"}]}`))
	mw.Close()
	resp, err = http.Post(srv.URL+"/api/blueprints", mw.FormDataContentType(), &b)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 || !strings.Contains(string(out), `"Battery 1.5 m"`) {
		t.Fatalf("got %d %s", resp.StatusCode, out)
	}
}
