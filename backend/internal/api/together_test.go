package api

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"se2planner/internal/store"
)

func newPlan(c client, name string) string {
	c.t.Helper()
	return c.do("POST", "/api/plans", map[string]any{"name": name, "data": map[string]any{"blocks": []any{}}}, 200)["id"].(string)
}

func TestSeveralBuildsAreDeletedAtOnce(t *testing.T) {
	srv, _, s := serverWith(t)
	ada, alice, bob := admin(t, srv, s), session(t, srv), session(t, srv)
	a1, a2, a3, b1 := newPlan(alice, "1"), newPlan(alice, "2"), newPlan(alice, "3"), newPlan(bob, "4")
	ids := func(ids ...string) map[string]any { return map[string]any{"ids": ids} }

	// Someone else's builds stay, without an error for the others.
	if out := alice.do("POST", "/api/plans/delete", ids(a1, a2, b1, "nothing"), 200); out["deleted"] != 2.0 {
		t.Fatal(out)
	}
	alice.do("GET", "/api/plans/"+a1, nil, 404)
	alice.do("GET", "/api/plans/"+a3, nil, 200)
	bob.do("GET", "/api/plans/"+b1, nil, 200)
	alice.do("POST", "/api/plans/delete", ids(), 400)
	alice.do("POST", "/api/plans/delete", ids(make([]string, 1001)...), 400)

	alice.do("POST", "/api/admin/plans/delete", ids(b1), 401)
	if out := ada.do("POST", "/api/admin/plans/delete", ids(a3, b1), 200); out["deleted"] != 2.0 {
		t.Fatal(out)
	}
	bob.do("GET", "/api/plans/"+b1, nil, 404)

	many := make([]string, 120)
	for i := range many {
		many[i] = newPlan(bob, "many")
	}
	if out := bob.do("POST", "/api/plans/delete", ids(many...), 200); out["deleted"] != 120.0 {
		t.Fatal(out)
	}
}

func TestSignedInPeopleShareABuild(t *testing.T) {
	srv, _, s := serverWith(t)
	ada, visitor := admin(t, srv, s), session(t, srv)
	// Another browser with a login of its own.
	s.Auth.sessions[store.OwnerOf("key2")] = adminSession{"grace", time.Now().Add(time.Hour)}
	grace := session(t, srv)
	u, _ := url.Parse(srv.URL)
	grace.http.Jar.SetCookies(u, []*http.Cookie{{Name: adminCookie, Value: "key2"}})
	body := func(name string, base any) map[string]any {
		return map[string]any{"name": name, "data": map[string]any{"blocks": []any{}}, "base": base}
	}

	// A visitor's build belongs to the visitor, whoever looks at it.
	theirs := newPlan(visitor, "Visitor")
	if p := ada.do("GET", "/api/plans/"+theirs, nil, 200); p["editable"] != false {
		t.Fatal(p)
	}
	ada.do("PUT", "/api/plans/"+theirs, body("x", nil), 404)
	if p := visitor.do("GET", "/api/plans/"+theirs, nil, 200); p["editable"] != true || p["together"] != nil {
		t.Fatal(p)
	}

	id := newPlan(ada, "Base")
	at := "/api/plans/" + id
	if p := grace.do("GET", at, nil, 200); p["editable"] != false {
		t.Fatal("open to others before its owner was there signed in", p)
	}
	if p := ada.do("GET", at, nil, 200); p["together"] != true || p["mine"] != true {
		t.Fatal(p)
	}
	first := grace.do("GET", at, nil, 200)
	if first["editable"] != true || first["mine"] != false {
		t.Fatal(first)
	}
	if p := visitor.do("GET", at, nil, 200); p["editable"] != false {
		t.Fatal(p)
	}
	visitor.do("PUT", at, body("x", nil), 401)

	since := func(p map[string]any) string { return at + "?since=" + url.QueryEscape(p["updatedAt"].(string)) }
	if p := ada.do("GET", since(first), nil, 200); p != nil {
		t.Fatal("nothing changed", p)
	}
	second := grace.do("PUT", at, body("By Grace", first["updatedAt"]), 200)
	if p := ada.do("GET", since(first), nil, 200); p["name"] != "By Grace" || p["updatedAt"] != second["updatedAt"] {
		t.Fatal(p)
	}
	// Ada has not seen this yet, so her change must not replace it.
	ada.do("PUT", at, body("By Ada", first["updatedAt"]), 412)
	third := ada.do("PUT", at, body("By both", second["updatedAt"]), 200)
	if third["updatedAt"] == second["updatedAt"] {
		t.Fatal("two versions have the same time")
	}
	// Only its owner can delete it like this.
	grace.do("DELETE", at, nil, 404)
	delete(s.Auth.sessions, store.OwnerOf("key2"))
	grace.do("PUT", at, body("x", third["updatedAt"]), 401)
}
