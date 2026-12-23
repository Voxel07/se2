package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestModels(t *testing.T) {
	dir := t.TempDir()
	in := filepath.Join(dir, "models")
	os.Mkdir(in, 0o755)
	os.WriteFile(filepath.Join(in, "O2-H2 Generator 5 m.glb"), []byte("glTF"), 0o600)
	os.WriteFile(filepath.Join(in, "notes.txt"), []byte("mine"), 0o600)
	os.WriteFile(filepath.Join(dir, "secret.glb"), []byte("secret"), 0o600)
	os.Mkdir(filepath.Join(in, "folder.glb"), 0o755)
	for _, folder := range []string{"1", "3", "9"} { // 3 is empty, 9 is no level
		os.Mkdir(filepath.Join(in, folder), 0o755)
	}
	os.WriteFile(filepath.Join(in, "1", "Bed 2 m.glb"), []byte("bed"), 0o600)
	os.WriteFile(filepath.Join(in, "9", "Bed 2 m.glb"), []byte("bed"), 0o600)

	s := &Server{Log: slog.New(slog.DiscardHandler), ModelsDir: in}
	list := func() map[string]map[string]string {
		out, err := s.listModels(nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]map[string]string)
	}
	if m := list(); len(m) != 2 || len(m[""]) != 1 || m[""]["O2-H2 Generator 5 m"] == "" || len(m["1"]) != 1 || m["1"]["Bed 2 m"] == "" {
		t.Error(m)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /models/{file}", s.model)
	mux.HandleFunc("GET /models/{level}/{file}", s.model)
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}
	if w := get("/models/O2-H2%20Generator%205%20m.glb?v=1"); w.Code != 200 || w.Body.String() != "glTF" || w.Header().Get("Content-Type") != "model/gltf-binary" {
		t.Error(w.Code, w.Body, w.Header())
	}
	if w := get("/models/1/Bed%202%20m.glb"); w.Code != 200 || w.Body.String() != "bed" {
		t.Error(w.Code, w.Body)
	}
	for _, p := range []string{"3/Bed%202%20m.glb", "9/Bed%202%20m.glb", "1/..%2F..%2Fsecret.glb", "..%2F/secret.glb", "%2E%2E%2F/secret.glb", "notes.txt", "nothing.glb", "folder.glb", "..%2Fsecret.glb", "..%5Csecret.glb", "C:secret.glb"} {
		if w := get("/models/" + p); w.Code != 404 {
			t.Errorf("%s: got %d %s", p, w.Code, w.Body)
		}
	}
	s.ModelsDir = ""
	if len(list()) != 0 || get("/models/O2-H2%20Generator%205%20m.glb").Code != 404 {
		t.Error("there are models without a folder")
	}
	s.ModelsDir = filepath.Join(dir, "missing")
	if len(list()) != 0 {
		t.Error("there are models in a missing folder")
	}
}
