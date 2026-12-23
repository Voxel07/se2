// Command genlibrary writes the blocks that the editor can add to a ship. It takes
// one clean block of every kind from blueprints and from the worlds that come with
// the game, without cargo, names or anything else of their owners. Run it again
// after a game update, once a blueprint was saved with the new version:
//
//	go run ./cmd/genlibrary -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -base "<Blueprints folder>/<ship>"
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"

	"se2planner/internal/blueprint"
	"se2planner/internal/gamefiles"
)

func main() {
	game := flag.String("game", "", "Space Engineers 2 install folder")
	base := flag.String("base", "", "folder of a blueprint, saved by the current version of the game")
	out := flag.String("out", "internal/blueprint/library.br", "output file")
	flag.Parse()
	if *game == "" || *base == "" {
		log.Fatal("-game and -base are required")
	}
	if err := run(*game, *base, *out); err != nil {
		log.Fatal(err)
	}
}

func run(game, base, out string) error {
	grid, err := os.ReadFile(filepath.Join(base, "grid.json.vrb"))
	if err != nil {
		return err
	}
	snapshot, err := os.ReadFile(filepath.Join(base, "snapshot.vrb"))
	if err != nil {
		return err
	}
	info, err := os.ReadFile(filepath.Join(base, ".container-info"))
	if err != nil {
		return err
	}
	parts, pivots, err := partsOf(gamefiles.Content(game))
	if err != nil {
		return err
	}
	var worlds [][]byte
	err = filepath.WalkDir(filepath.Join(game, "GameData", "Vanilla", "Worlds"), func(p string, _ fs.DirEntry, err error) error {
		if err != nil || filepath.Base(p) != "savegame.vrb" {
			return err
		}
		b, err := os.ReadFile(p)
		worlds = append(worlds, b)
		return err
	})
	if err != nil {
		return err
	}
	b, missing, err := blueprint.MakeLibrary(grid, snapshot, info, worlds, parts, pivots)
	if err != nil {
		return err
	}
	fmt.Printf("%d KB in %s. Without a sample: %s\n", len(b)/1000, out, strings.Join(missing, ", "))
	return os.WriteFile(out, b, 0o644)
}

// partsOf reads what each block consists of, by the block's ID, and which of its
// definitions a grid's pivot refers to.
func partsOf(content string) (parts map[string][]string, pivots map[string]string, err error) {
	defs, err := gamefiles.Defs(content)
	if err != nil {
		return nil, nil, err
	}
	kinds := map[string]string{}
	for _, d := range defs {
		kinds[d.Value.Guid] = d.Type[strings.LastIndex(d.Type, ".")+1:]
	}
	names := blueprint.Names()
	parts, pivots = map[string][]string{}, map[string]string{}
	for _, d := range defs {
		id := d.Value.Guid
		// Old versions of blocks are only there for old ships.
		if names[id] == "" || strings.Contains(filepath.Base(d.Path), "Legacy") {
			continue
		}
		var v struct {
			Value struct{ Components struct{ Keys []string } } `json:"$Value"`
		}
		if err := json.Unmarshal(d.Raw, &v); err != nil {
			return nil, nil, fmt.Errorf("%s: %w", d.Path, err)
		}
		if v.Value.Components.Keys != nil {
			parts[id] = v.Value.Components.Keys
		}
		for _, ref := range d.Refs() {
			switch kinds[ref] {
			case "CubeBlockDefinitionObjectBuilder", "FunctionalBlockDefinitionObjectBuilder", "PowerableBlockDefinitionObjectBuilder":
				if old, ok := pivots[id]; ok && old != ref {
					return nil, nil, fmt.Errorf("%s has two block definitions", d.Path)
				}
				pivots[id] = ref
			}
		}
	}
	if len(pivots) != len(parts) {
		return nil, nil, fmt.Errorf("%d blocks, but %d block definitions", len(parts), len(pivots))
	}
	return parts, pivots, nil
}
