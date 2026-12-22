package api

import (
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"se2planner/internal/store"
)

func (c client) requests() []store.ChangeRequest {
	c.t.Helper()
	var out []store.ChangeRequest
	if err := json.Unmarshal(c.raw("GET", "/api/requests", nil, 200), &out); err != nil {
		c.t.Fatal(err)
	}
	return out
}

func TestVisitorsAskAndAdministratorsDecide(t *testing.T) {
	srv, _, s := serverWith(t)
	ada, ann, bob := admin(t, srv, s), session(t, srv), session(t, srv)
	name := "Asked " + store.NewID()
	slug := ada.do("POST", "/api/catalog", map[string]any{"kind": "block", "name": name, "data": map[string]any{"mass": 10, "pcu": 5}}, 200)["slug"].(string)
	defer ada.do("DELETE", "/api/catalog/"+slug, nil, 200)

	// Both start from the same data and change different things.
	heavier := ann.do("POST", "/api/requests", map[string]any{"slug": slug, "kind": "block", "name": name, "note": " seen in the game ", "data": map[string]any{"mass": 12, "pcu": 5}}, 200)
	cheaper := bob.do("POST", "/api/requests", map[string]any{"slug": slug, "kind": "block", "name": name, "data": map[string]any{"mass": 10, "pcu": 3}}, 200)
	if e := bob.entry(slug); e.Data.Mass != 10 || e.Data.PCU != 5 {
		t.Fatalf("a request already changed the catalog: %+v", e.Data)
	}
	if got := ann.requests(); len(got) != 1 || got[0].State != "open" || got[0].Note != "seen in the game" || len(got[0].Changes) != 1 || string(got[0].Changes["mass"]) != "12" {
		t.Fatalf("got %+v", got)
	}

	// Visitors can neither read nor decide those of others.
	accept := "/api/admin/requests/" + heavier["id"].(string) + "/accept"
	ann.do("POST", accept, nil, 401)
	ann.do("POST", "/api/admin/requests/"+heavier["id"].(string)+"/decline", nil, 401)
	ann.do("GET", "/api/admin/requests", nil, 401)
	if me := ann.do("GET", "/api/me", nil, 200); me["requests"] != nil {
		t.Fatalf("got %v", me)
	}
	if n := ada.do("GET", "/api/me", nil, 200)["requests"].(float64); n < 2 {
		t.Fatalf("got %v", n)
	}

	ada.do("POST", accept, nil, 200)
	ada.do("POST", "/api/admin/requests/"+cheaper["id"].(string)+"/accept", nil, 200)
	if e := bob.entry(slug); e.Data.Mass != 12 || e.Data.PCU != 3 {
		t.Fatalf("got %+v", e.Data)
	}
	ada.do("POST", accept, nil, 404)
	if got := ann.requests(); len(got) != 1 || got[0].State != "accepted" {
		t.Fatalf("got %+v", got)
	}

	no := ann.do("POST", "/api/requests", map[string]any{"slug": slug, "kind": "block", "name": "Nonsense", "data": map[string]any{}}, 200)
	ada.do("POST", "/api/admin/requests/"+no["id"].(string)+"/decline", nil, 200)
	if e := bob.entry(slug); e.Name != name || ann.requests()[0].State != "declined" {
		t.Fatalf("got %+v", e)
	}

	added := "Added " + store.NewID()
	q := ann.do("POST", "/api/requests", map[string]any{"kind": "item", "name": added, "data": map[string]any{"mass": 3}}, 200)
	e := ada.do("POST", "/api/admin/requests/"+q["id"].(string)+"/accept", nil, 200)
	defer ada.do("DELETE", "/api/catalog/"+e["slug"].(string), nil, 200)
	if got := bob.entry(e["slug"].(string)); got == nil || got.Name != added || got.Kind != "item" || got.Data.Mass != 3 {
		t.Fatalf("got %+v", got)
	}
}

func TestAskingForAFirstPartDoesNotBlockWikiUpdates(t *testing.T) {
	srv, st, s := serverWith(t)
	slug := "First_" + store.NewUUID()
	save := func(mass float64) {
		if _, err := st.SavePage(t.Context(), "https://example.test/"+slug, "1", 1, wikiEntry(slug, mass), ""); err != nil {
			t.Fatal(err)
		}
	}
	save(10)
	ada, ann := admin(t, srv, s), session(t, srv)
	e := ann.entry(slug)
	q := ann.do("POST", "/api/requests", map[string]any{"slug": slug, "kind": e.Kind, "name": e.Name, "category": e.Category,
		"data": map[string]any{"mass": 10, "first": map[string]any{"item": "Steel_Plate", "count": 2}}}, 200)
	ada.do("POST", "/api/admin/requests/"+q["id"].(string)+"/accept", nil, 200)
	defer ada.do("DELETE", "/api/catalog/"+slug+"/first", nil, 200)
	save(20)
	if e := ann.entry(slug); e.Origin != "wiki" || e.Data.Mass != 20 || e.Data.First == nil || e.Data.First.Count != 2 {
		t.Fatalf("got %+v", e)
	}
}

func TestRequestsForChangesAreChecked(t *testing.T) {
	srv, _, s := serverWith(t)
	ada, c := admin(t, srv, s), session(t, srv)
	name := "Checked " + store.NewID()
	body := func(slug, name, note string, mass float64) map[string]any {
		return map[string]any{"slug": slug, "kind": "block", "name": name, "note": note, "data": map[string]any{"mass": mass}}
	}
	slug := ada.do("POST", "/api/catalog", body("", name, "", 1), 200)["slug"].(string)
	c.do("POST", "/api/requests", body(slug, name, "", 1), 400) // changes nothing
	c.do("POST", "/api/requests", body(slug, "", "", 2), 400)
	c.do("POST", "/api/requests", body(slug, name, "", -2), 400)
	c.do("POST", "/api/requests", body(slug, name, strings.Repeat("ä", 501), 2), 400)
	c.do("POST", "/api/requests", body("Does_not_exist", name, "", 2), 404)
	q := c.do("POST", "/api/requests", body(slug, name, strings.Repeat("ä", 500), 2), 200)

	// Two administrators at once: one accepts it, the other is told.
	var ok atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if ada.rawStatus("POST", "/api/admin/requests/"+q["id"].(string)+"/accept", nil).code == 200 {
				ok.Add(1)
			}
		})
	}
	wg.Wait()
	if ok.Load() != 1 {
		t.Fatalf("accepted %d times", ok.Load())
	}

	// The entry is gone by the time someone decides.
	q = c.do("POST", "/api/requests", body(slug, name, "", 3), 200)
	ada.do("DELETE", "/api/catalog/"+slug, nil, 200)
	ada.do("POST", "/api/admin/requests/"+q["id"].(string)+"/accept", nil, 409)
	ada.do("POST", "/api/admin/requests/"+q["id"].(string)+"/decline", nil, 200)
}

func TestNobodyFloodsTheAdministrators(t *testing.T) {
	srv, _, s := serverWith(t)
	c := session(t, srv)
	ask := func(c client) int {
		return c.rawStatus("POST", "/api/requests", map[string]any{"kind": "item", "name": "Flood", "data": map[string]any{}}).code
	}
	for i := range 30 {
		if code := ask(c); code != 200 {
			t.Fatalf("request %d: got %d", i, code)
		}
	}
	if code := ask(c); code != 429 {
		t.Fatalf("one session: got %d", code)
	}
	s.Traffic.perMinute = 1_000_000
	for range maxAsksPerDay { // a new session every time does not help
		ask(session(t, srv))
	}
	if code := ask(session(t, srv)); code != 429 {
		t.Fatalf("one address: got %d", code)
	}
}
