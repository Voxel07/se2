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
	"slices"
	"strings"
	"testing"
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

// A new ship is made, opened again and changed, all through the API.
func TestEditBlueprint(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: NewTraffic(nil, slog.New(slog.DiscardHandler), 0, false)}
	srv := httptest.NewServer(s.Handler())
	defer srv.Close()
	var blocks []string
	res, err := http.Get(srv.URL + "/api/blueprints/blocks")
	if err != nil {
		t.Fatal(err)
	}
	json.NewDecoder(res.Body).Decode(&blocks)
	res.Body.Close()
	if !slices.Contains(blocks, "Cockpit 1.5 m") {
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
	if len(s.imports) != 0 || len(s.uploads) != 0 {
		t.Error("a place was not given back")
	}
}

// A refused upload has to give its place back, or the next ones wait forever.
func TestRefusedUploadsFreeTheirPlace(t *testing.T) {
	s := &Server{Log: slog.New(slog.DiscardHandler), Traffic: NewTraffic(nil, slog.New(slog.DiscardHandler), 0, false)}
	srv := httptest.NewServer(s.Handler())
	defer srv.Close()
	for _, path := range []string{"/api/blueprints", "/api/blueprints/edit"} {
		for range maxUploads + 1 {
			res, err := http.Post(srv.URL+path, "text/plain", strings.NewReader("no form"))
			if err != nil {
				t.Fatal(path, err)
			}
			res.Body.Close()
			if res.StatusCode != 400 {
				t.Fatal(path, res.StatusCode)
			}
		}
		for range maxUploads {
			s.uploads <- struct{}{}
		}
		if code, _ := postForm(t, srv.URL+path, nil); code != 503 {
			t.Error(path, code)
		}
		for range maxUploads {
			<-s.uploads
		}
	}
}
