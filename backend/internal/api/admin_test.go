package api

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"se2planner/internal/store"
)

// provider is a small OpenID Connect server that lets one user in.
type provider struct {
	*httptest.Server
	groups []string
	nonce  string // replaces the right one when set
}

func newProvider(t *testing.T) *provider {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	jwk := jose.JSONWebKey{Key: key, KeyID: "1", Algorithm: "RS256", Use: "sig"}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jwk}, nil)
	if err != nil {
		t.Fatal(err)
	}
	p := &provider{}
	var asked url.Values
	mux := http.NewServeMux()
	reply := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		reply(w, map[string]any{
			"issuer": p.URL + "/", "authorization_endpoint": p.URL + "/authorize", "token_endpoint": p.URL + "/token",
			"jwks_uri": p.URL + "/jwks", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, r *http.Request) {
		reply(w, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{jwk.Public()}})
	})
	mux.HandleFunc("/authorize", func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.Query()
		http.Redirect(w, r, asked.Get("redirect_uri")+"?code=c1&state="+url.QueryEscape(asked.Get("state")), http.StatusFound)
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		sum := sha256.Sum256([]byte(r.FormValue("code_verifier")))
		if r.FormValue("code") != "c1" || base64.RawURLEncoding.EncodeToString(sum[:]) != asked.Get("code_challenge") {
			http.Error(w, "{}", http.StatusBadRequest)
			return
		}
		nonce := asked.Get("nonce")
		if p.nonce != "" {
			nonce = p.nonce
		}
		id, _ := jwt.Signed(signer).Claims(map[string]any{
			"iss": p.URL + "/", "aud": "planner", "sub": "1", "exp": time.Now().Add(time.Hour).Unix(), "iat": time.Now().Unix(),
			"nonce": nonce, "preferred_username": "ada", "groups": p.groups,
		}).Serialize()
		reply(w, map[string]any{"access_token": "a", "token_type": "Bearer", "id_token": id})
	})
	p.Server = httptest.NewServer(mux)
	t.Cleanup(p.Close)
	return p
}

// signIn follows the login and returns the address it ends at.
func signIn(t *testing.T, c client) string {
	t.Helper()
	resp, err := c.http.Get(c.base + "/api/auth/login")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp.Request.URL.RequestURI()
}

func TestAdminNeedsTheLogin(t *testing.T) {
	srv, _, s := serverWith(t)
	paths := []string{"/api/admin/traffic?range=1h", "/api/admin/plans"}
	c := session(t, srv)
	for _, p := range paths {
		c.do("GET", p, nil, 401)
	}
	c.do("POST", "/api/sync", map[string]any{}, 401)

	idp := newProvider(t)
	idp.groups = []string{"users"}
	auth, err := NewAuth(idp.URL+"/", "planner", "secret", srv.URL+"/", "se2 admins")
	if err != nil {
		t.Fatal(err)
	}
	s.Auth = auth
	if at := signIn(t, c); at != "/admin?login=denied" {
		t.Fatal("someone outside the group got to", at)
	}
	c.do("GET", paths[0], nil, 401)

	idp.groups = append(idp.groups, "se2 admins")
	idp.nonce = "other"
	if at := signIn(t, c); at != "/admin?login=failed" {
		t.Fatal("a wrong nonce got to", at)
	}
	idp.nonce = ""
	// An answer that this browser did not ask for.
	stranger := session(t, srv)
	resp, err := stranger.http.Get(srv.URL + callbackPath + "?code=c1&state=x")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if at := resp.Request.URL.RequestURI(); at != "/admin?login=failed" {
		t.Fatal("a foreign answer got to", at)
	}

	if at := signIn(t, c); at != "/admin" {
		t.Fatal("signing in got to", at)
	}
	if me := c.do("GET", "/api/me", nil, 200); me["admin"] != "ada" || me["login"] != true {
		t.Fatal(me)
	}
	for _, p := range paths {
		c.do("GET", p, nil, 200)
	}
	stranger.do("GET", paths[0], nil, 401)

	c.do("POST", "/api/auth/logout", nil, 200)
	c.do("GET", paths[0], nil, 401)
}

func TestAdminSeesTrafficAndAllBuilds(t *testing.T) {
	srv, st, s := serverWith(t)
	s.Auth = &Auth{sessions: map[store.Owner]adminSession{store.OwnerOf("key"): {"ada", time.Now().Add(time.Hour)}}}
	a, b := session(t, srv), session(t, srv)
	blocks := map[string]any{"blocks": []any{map[string]any{"slug": "x"}, map[string]any{"slug": "y"}}}
	name := "Hauler 100%_" + store.NewID()
	id := a.do("POST", "/api/plans", map[string]any{"name": name, "data": blocks}, 200)["id"].(string)
	b.do("POST", "/api/plans", map[string]any{"name": "Miner " + name, "data": blocks}, 200)
	a.do("GET", "/api/plans/"+id, nil, 200)
	a.do("GET", "/api/plans/none", nil, 404)
	b.do("GET", "/api/plans", nil, 200)

	admin := session(t, srv)
	u, _ := url.Parse(srv.URL)
	admin.http.Jar.(*cookiejar.Jar).SetCookies(u, []*http.Cookie{{Name: adminCookie, Value: "key"}})

	out := admin.do("GET", "/api/admin/plans?sort=name&search="+url.QueryEscape(name), nil, 200)
	if out["total"] != 2.0 {
		t.Fatal(out)
	}
	first := out["plans"].([]any)[0].(map[string]any)
	if first["name"] != name || first["kinds"] != 2.0 || first["id"] != id {
		t.Fatal(first)
	}
	if out := admin.do("GET", "/api/admin/plans?search="+url.QueryEscape("%"+store.NewID()), nil, 200); out["total"] != 0.0 {
		t.Fatal(out)
	}

	if err := s.Traffic.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	// The running minute is left out, so look from a minute later. Saving twice must add up.
	now := time.Now().Add(time.Minute)
	stats, err := st.Traffic(t.Context(), now, 60, 1)
	if err != nil {
		t.Fatal(err)
	}
	a.do("GET", "/api/plans/"+id, nil, 200)
	a.do("GET", "/api/health", nil, 200)
	if err := s.Traffic.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	more, err := st.Traffic(t.Context(), now, 60, 1)
	if err != nil {
		t.Fatal(err)
	}
	opened := func(ts *store.TrafficStats) store.TrafficRoute {
		for _, r := range ts.Routes {
			if r.Route == "GET /api/plans/{id}" {
				return r
			}
		}
		return store.TrafficRoute{}
	}
	if o, m := opened(stats), opened(more); o.Requests < 2 || o.Errors < 1 || m.Requests != o.Requests+1 {
		t.Fatalf("got %+v, then %+v", o, m)
	}
	if stats.Users < 2 || stats.ActiveNow < 2 || len(stats.Points) != 60 {
		t.Fatalf("got %d users, %d active, %d points", stats.Users, stats.ActiveNow, len(stats.Points))
	}
	for _, r := range more.Routes {
		if strings.Contains(r.Route, "admin") || strings.Contains(r.Route, "health") {
			t.Fatal("counted", r.Route)
		}
	}
	for r := range ranges {
		admin.do("GET", "/api/admin/traffic?range="+r, nil, 200)
	}
	admin.do("GET", "/api/admin/traffic?range=1y", nil, 400)
	if err := st.ForgetTraffic(t.Context(), now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if left, err := st.Traffic(t.Context(), now, 60, 1); err != nil || len(left.Routes) != 0 || left.Users != 0 {
		t.Fatal(left, err)
	}
}
