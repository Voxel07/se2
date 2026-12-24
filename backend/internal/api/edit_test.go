package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"se2planner/internal/unpack"
)

func postForm(t *testing.T, url string, files map[string][]byte) (int, []byte) {
	t.Helper()
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	for name, data := range files {
		f, _ := mw.CreateFormFile(name, name+".vrb")
		f.Write(data)
	}
	mw.Close()
	res, err := http.Post(url, mw.FormDataContentType(), &b)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, out
}

func picture(size int) []byte {
	var b bytes.Buffer
	png.Encode(&b, image.NewNRGBA(image.Rect(0, 0, size, size)))
	return b.Bytes()
}

// The server starts itself as the helper for blueprints, and here that is the test.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 && os.Args[1] == unpack.Arg {
		unpack.Main()
		return
	}
	os.Exit(m.Run())
}

// A new ship is made, opened again and changed, all through the API.
func TestEditBlueprint(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: NewTraffic(nil, slog.New(slog.DiscardHandler), 0, false)}
	srv := httptest.NewServer(s.Handler())
	defer srv.Close()
	var blocks struct{ Names, Later []string }
	res, err := http.Get(srv.URL + "/api/blueprints/blocks")
	if err != nil {
		t.Fatal(err)
	}
	json.NewDecoder(res.Body).Decode(&blocks)
	res.Body.Close()
	if !slices.Contains(blocks.Names, "Cockpit 1.5 m") || !slices.Contains(blocks.Names, "Cryo Pod 2.5 m") || !slices.Contains(blocks.Later, "Cryo Pod 2.5 m") {
		t.Fatal(blocks)
	}

	edit := srv.URL + "/api/blueprints/edit"
	code, made := postForm(t, edit, map[string][]byte{
		"changes": []byte(`{"name":"New ship","pcu":7,"kinds":["Cockpit 1.5 m"],"turns":[[0,0,0,1]],"colors":["#ff0000"],"add":[0,0,0,0,0,0,0,20,0,0,0,-1]}`),
		"icon":    picture(200),
	})
	if code != 200 {
		t.Fatalf("%d %s", code, made)
	}
	z, err := zip.NewReader(bytes.NewReader(made), int64(len(made)))
	if err != nil || len(z.File) != 4 || !strings.HasPrefix(z.File[0].Name, "New ship/") {
		t.Fatal(err, z)
	}
	code, view := postForm(t, srv.URL+"/api/blueprints?blocks", map[string][]byte{"file": made})
	if code != 200 || !strings.Contains(string(view), `"main":2`) {
		t.Fatalf("%d %s", code, view)
	}
	code, made = postForm(t, edit, map[string][]byte{"file": made, "changes": []byte(`{"name":"Less","remove":[0]}`)})
	if code != 200 {
		t.Fatalf("%d %s", code, made)
	}

	for name, x := range map[string]struct {
		code  int
		files map[string][]byte
	}{
		"nothing":       {400, nil},
		"not JSON":      {400, map[string][]byte{"changes": []byte("{")}},
		"no name":       {400, map[string][]byte{"changes": []byte(`{"name":" "}`)}},
		"small picture": {400, map[string][]byte{"changes": []byte(`{"name":"A"}`), "icon": picture(20)}},
		"empty ship":    {422, map[string][]byte{"changes": []byte(`{"name":"A"}`)}},
		"unknown block": {422, map[string][]byte{"changes": []byte(`{"name":"A","kinds":["No such block"],"turns":[[0,0,0,1]],"add":[0,0,0,0,0,-1]}`)}},
		"not a ship":    {422, map[string][]byte{"changes": []byte(`{"name":"A"}`), "file": []byte("hello")}},
	} {
		if code, out := postForm(t, edit, x.files); code != x.code {
			t.Errorf("%s: %d %s", name, code, out)
		}
	}
	allLeft(t, s)
}

// allLeft fails if a request kept its place in a queue.
func allLeft(t *testing.T, s *Server) {
	t.Helper()
	for name, q := range map[string]*queue{"arriving": s.arriving, "unpacking": s.unpacking, "leaving": s.leaving} {
		q.mu.Lock()
		if q.working != 0 || len(q.waiting) != 0 || len(q.inside) != 0 {
			t.Errorf("%s: %d working, %d waiting, inside %v", name, q.working, len(q.waiting), q.inside)
		}
		q.mu.Unlock()
	}
}

// What was made to use up the memory ends the helper, or is refused before. The server goes on.
func TestHarmfulChangesAreRefused(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: NewTraffic(nil, slog.New(slog.DiscardHandler), 0, false)}
	srv := httptest.NewServer(s.Handler())
	defer srv.Close()
	turns := func(size int) []byte {
		return []byte(`{"name":"A","turns":[` + strings.Repeat("[],", size/3) + `[]]}`)
	}
	if code, out := postForm(t, srv.URL+"/api/blueprints/edit", map[string][]byte{"changes": turns(20 << 20)}); code != 400 {
		t.Errorf("%d %s", code, out)
	}
	if code, out := postForm(t, srv.URL+"/api/blueprints/edit", map[string][]byte{"changes": turns(15 << 20)}); code != 422 {
		t.Errorf("%d %s", code, out)
	}
	if left, _ := filepath.Glob(filepath.Join(os.TempDir(), "blueprint-*")); len(left) != 0 {
		t.Error("files were left behind:", left)
	}
	allLeft(t, s)
}

// A refused upload has to give its place back, or the next ones wait forever.
func TestRefusedUploadsFreeTheirPlace(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: NewTraffic(nil, slog.New(slog.DiscardHandler), 0, false)}
	srv := httptest.NewServer(s.Handler())
	defer srv.Close()
	for _, path := range []string{"/api/blueprints", "/api/blueprints/edit"} {
		for range 6 {
			res, err := http.Post(srv.URL+path, "text/plain", strings.NewReader("no form"))
			if err != nil {
				t.Fatal(path, err)
			}
			res.Body.Close()
			if res.StatusCode != 400 {
				t.Fatal(path, res.StatusCode)
			}
		}
	}
	allLeft(t, s)
}

// A build keeps its ship, for its owner and for those who copy it.
func TestABuildKeepsItsBlueprint(t *testing.T) {
	srv, _ := server(t)
	alice, bob := session(t, srv), session(t, srv)
	send := func(c client, id string, file []byte) (int, map[string]any) {
		t.Helper()
		var b bytes.Buffer
		mw := multipart.NewWriter(&b)
		f, _ := mw.CreateFormFile("file", "ship.zip")
		f.Write(file)
		mw.Close()
		req, _ := http.NewRequest("PUT", c.base+"/api/plans/"+id+"/blueprint", &b)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		res, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	code, ship := postForm(t, srv.URL+"/api/blueprints/edit", map[string][]byte{
		"changes": []byte(`{"name":"Kept","kinds":["Cockpit 1.5 m"],"turns":[[0,0,0,1]],"add":[0,0,0,0,0,-1]}`),
	})
	if code != 200 {
		t.Fatalf("%d %s", code, ship)
	}
	made := alice.do("POST", "/api/plans", map[string]any{"name": "Kept", "data": map[string]any{"blocks": []any{}}}, 200)
	id := made["id"].(string)
	bob.raw("GET", "/api/plans/"+id+"/blueprint", nil, 404)
	if _, has := made["blueprint"]; has {
		t.Fatal(made)
	}

	for name, x := range map[string]struct {
		who  client
		id   string
		file []byte
		code int
	}{
		"of someone else": {bob, id, ship, 404},
		"no such build":   {alice, "3f2b8c1e-5a7d-4e90-b1c2-8d6f0a9e7b34", ship, 404},
		"not a ship":      {alice, id, []byte("hello"), 422},
		"too large":       {alice, id, make([]byte, maxKept+1), 413},
	} {
		if code, out := send(x.who, x.id, x.file); code != x.code {
			t.Errorf("%s: %d %v", name, code, out)
		}
	}
	bob.raw("GET", "/api/plans/"+id+"/blueprint", nil, 404)

	code, p := send(alice, id, ship)
	if code != 200 || p["blueprint"] != float64(len(ship)) || p["updatedAt"] != made["updatedAt"] {
		t.Fatalf("%d %v", code, p)
	}
	// Edits of the build leave the ship alone.
	alice.do("PUT", "/api/plans/"+id, map[string]any{"name": "Renamed", "data": map[string]any{"blocks": []any{}}}, 200)
	copied := bob.do("POST", "/api/plans/"+id+"/copy", nil, 200)["id"].(string)
	alice.do("DELETE", "/api/plans/"+id, nil, 200)
	if got := bob.raw("GET", "/api/plans/"+copied+"/blueprint", nil, 200); !bytes.Equal(got, ship) {
		t.Fatalf("got %d bytes, want %d", len(got), len(ship))
	}
	var list []map[string]any
	json.Unmarshal(bob.raw("GET", "/api/plans", nil, 200), &list)
	if len(list) != 1 || list[0]["blueprint"] != float64(len(ship)) {
		t.Fatal(list)
	}
}
