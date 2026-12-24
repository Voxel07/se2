// Command genlibrary writes the blocks that the editor can add to a ship. It takes
// one clean block of every kind from blueprints and from the worlds that come with
// the game, without cargo, names or anything else of their owners. Run it again
// after a game update, once a blueprint was saved with the new version:
//
//	go run ./cmd/genlibrary -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -next "E:/SteamLibrary/steamapps/common/SpaceEngineers2Playtest" -base "<Blueprints folder>/<ship>"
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
	next := flag.String("next", "", "install folder of a newer version, such as the Playtest, for blocks that the game does not have yet")
	base := flag.String("base", "", "folder of a blueprint, saved by the current version of the game")
	out := flag.String("out", "internal/blueprint/library.br", "output file")
	flag.Parse()
	if *game == "" || *base == "" {
		log.Fatal("-game and -base are required")
	}
	if err := run(*game, *next, *base, *out); err != nil {
		log.Fatal(err)
	}
}

func run(game, next, base, out string) error {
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
	kinds, err := kindsOf(gamefiles.Content(game))
	if err != nil {
		return err
	}
	if next != "" {
		newer, err := kindsOf(gamefiles.Content(next))
		if err != nil {
			return err
		}
		for id, parts := range newer.Parts {
			if kinds.Parts[id] == nil {
				kinds.Parts[id], kinds.Pivots[id] = parts, newer.Pivots[id]
				kinds.Later = append(kinds.Later, id)
			}
		}
		for key, value := range newer.Starts {
			if _, ok := kinds.Starts[key]; !ok {
				kinds.Starts[key] = value
			}
		}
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
	b, missing, err := blueprint.MakeLibrary(grid, snapshot, info, worlds, kinds)
	if err != nil {
		return err
	}
	fmt.Printf("%d KB in %s. Without a sample: %s\n", len(b)/1000, out, strings.Join(missing, ", "))
	return os.WriteFile(out, b, 0o644)
}

// kindsOf reads what the game says about its blocks.
func kindsOf(content string) (*blueprint.Kinds, error) {
	defs, err := gamefiles.Defs(content, "Templates")
	if err != nil {
		return nil, err
	}
	kinds := map[string]string{}
	for _, d := range defs {
		kinds[d.Value.Guid] = d.Type[strings.LastIndex(d.Type, ".")+1:]
	}
	names := blueprint.Names()
	parts, pivots := map[string][]string{}, map[string]string{}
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
			return nil, fmt.Errorf("%s: %w", d.Path, err)
		}
		if v.Value.Components.Keys != nil {
			parts[id] = v.Value.Components.Keys
		}
		for _, ref := range d.Refs() {
			switch kinds[ref] {
			case "CubeBlockDefinitionObjectBuilder", "FunctionalBlockDefinitionObjectBuilder", "PowerableBlockDefinitionObjectBuilder":
				if old, ok := pivots[id]; ok && old != ref {
					return nil, fmt.Errorf("%s has two block definitions", d.Path)
				}
				pivots[id] = ref
			}
		}
	}
	if len(pivots) != len(parts) {
		return nil, fmt.Errorf("%d blocks, but %d block definitions", len(parts), len(pivots))
	}
	starts, err := startsOf(defs)
	return &blueprint.Kinds{Parts: parts, Pivots: pivots, Starts: starts}, err
}

// startsOf reads what the parts of a new block start with, by the ID of the part: the
// type of the values, or "" for none. The game keeps that in a prefab for each block.
func startsOf(defs []*gamefiles.Def) (map[string]string, error) {
	starts := map[string]string{}
	for _, d := range defs {
		// Those for the client are for what is drawn and heard, which is not saved.
		if !strings.HasSuffix(d.Type, ".PrefabDefinitionObjectBuilder") || strings.Contains(filepath.Base(d.Path), "Client") {
			continue
		}
		var v struct {
			Value struct {
				Entity struct{ ObjectBuilders json.RawMessage } `json:"_entity"`
			} `json:"$Value"`
		}
		if err := json.Unmarshal(d.Raw, &v); err != nil {
			return nil, fmt.Errorf("%s: %w", d.Path, err)
		}
		var list struct {
			Keys    []string
			Changed []struct {
				Kind  string
				Index int
				Value *struct {
					Type string `json:"$Type"`
				}
			}
		}
		// Parts of blocks that are no change to a template have a plain list instead.
		if json.Unmarshal(v.Value.Entity.ObjectBuilders, &list) != nil {
			continue
		}
		for _, c := range list.Changed {
			if c.Kind != "Insert" || c.Index >= len(list.Keys) {
				continue
			}
			kind := ""
			if c.Value != nil {
				kind = c.Value.Type
			}
			starts[list.Keys[c.Index]] = kind
		}
	}
	return starts, nil
}
