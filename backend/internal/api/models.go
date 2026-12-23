package api

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// The 3D view draws simple shapes. For a block that has a file in the models folder,
// like "Battery 1.5 m.glb", it draws that instead. Any glTF model will do. The game's own
// are in a folder for each level of detail, where cmd/genmodels puts them.
const modelType = ".glb"

// modelFolders are the models folder itself and the levels in it, 0 with the most detail.
var modelFolders = []string{"", "0", "1", "2", "3"}

// listModels returns the blocks that have a model, by folder, and a mark that changes
// with the file. Files can be added while the server runs.
func (s *Server) listModels(http.ResponseWriter, *http.Request) (any, error) {
	models := map[string]map[string]string{}
	if s.ModelsDir == "" {
		return models, nil
	}
	for _, folder := range modelFolders {
		files, err := os.ReadDir(filepath.Join(s.ModelsDir, folder))
		if err != nil {
			// The view works without them. Nobody has to have all levels.
			if folder == "" || !errors.Is(err, fs.ErrNotExist) {
				s.Log.Warn("a models folder could not be read", "error", err)
			}
			continue
		}
		for _, f := range files {
			name, ok := strings.CutSuffix(f.Name(), modelType)
			info, err := f.Info()
			if !ok || err != nil || !info.Mode().IsRegular() {
				continue
			}
			if models[folder] == nil {
				models[folder] = map[string]string{}
			}
			models[folder][name] = strconv.FormatInt(info.ModTime().UnixMilli(), 36)
		}
	}
	return models, nil
}

func (s *Server) model(w http.ResponseWriter, r *http.Request) {
	name, folder := r.PathValue("file"), r.PathValue("level")
	// Only files of these folders, on Windows too.
	if s.ModelsDir == "" || !slices.Contains(modelFolders, folder) || !strings.HasSuffix(name, modelType) || strings.ContainsAny(name, `/\:`) {
		http.NotFound(w, r)
		return
	}
	file := filepath.Join(s.ModelsDir, folder, name)
	if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "model/gltf-binary")
	if r.URL.Query().Has("v") { // the mark from the list
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	http.ServeFile(w, r, file)
}
