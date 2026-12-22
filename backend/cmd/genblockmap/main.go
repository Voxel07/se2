// Command genblockmap reads the definition files of a local Space Engineers 2
// install and writes the block GUID → block name table used by the blueprint
// importer. Run it again after a game update that adds blocks:
//
//	go run ./cmd/genblockmap -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2"
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

type def struct {
	path  string
	Type  string `json:"$Type"`
	Value struct {
		Guid                string
		UIData              struct{ Name string }
		DisplaySizeOverride float64
	} `json:"$Value"`
	raw []byte
}

var (
	refRe  = regexp.MustCompile(`"Definition": "([0-9a-f-]{36})"`)
	sizeRe = regexp.MustCompile(`(\d+)`)
)

// Some definitions take their display name from a parent definition that the
// files do not link to in a readable way.
var inheritedNames = map[string]string{
	"HydrogenThruster":  "Hydrogen Thruster",
	"Welder":            "Welder",
	"Grinder":           "Grinder",
	"WheelCornerModule": "Wheel Suspension",
}

// The game labels these blocks by their measured size, which differs from the
// size in the file name. The names on the right are the ones the wiki uses.
var displayedAs = map[string]string{
	"Atmospheric Thruster 2.5 m":          "Atmospheric Thruster 2 m",
	"Drill 5 m":                           "Drill 5.25 m",
	"Gatling Turret 6 m":                  "Gatling Turret 5.5 m",
	"Heavy Armor Half Corner 0.5 m":       "Heavy Armor Half Corner 0.25 m",
	"Heavy Armor Half Corner 2.5 m":       "Heavy Armor Half Corner 1.25 m",
	"Light Armor Half Corner 0.5 m":       "Light Armor Half Corner 0.25 m",
	"Light Armor Half Corner 2.5 m":       "Light Armor Half Corner 1.25 m",
	"Magnetic Plate 2.5 m":                "Magnetic Plate 1.5 m",
	"O2/H2 Generator 2.5 m":               "O2/H2 Generator 5 m",
	"Piston 1.5 m":                        "Piston 1.25 m",
	"Piston 5 m":                          "Piston 4.75 m",
	"Piston Head 1.5 m":                   "Piston Head 0.5 m",
	"Piston Head 5 m":                     "Piston Head 2.5 m",
	"Rocket Turret 2.5 m":                 "Rocket Turret 2 m",
	"Rocket Turret 6 m":                   "Rocket Turret 5 m",
	"Structural Support Straight":         "Structural Support Straight 2.5 m",
	"Structural Support Wide":             "Structural Support Wide 2.5 m",
	"Wall Insert Conveyor":                "Wall Insert Conveyor 1.5 m",
	"Wall Insert Panel":                   "Wall Insert Panel 1.5 m",
	"Wall Insert Pipes":                   "Wall Insert Pipes 1.5 m",
	"Wall Insert Vent":                    "Wall Insert Vent 1.5 m",
	"Window Curved Inward Triangle 2.5 m": "Window Curved Inward Triangle 2.75 m",
}

func main() {
	game := flag.String("game", "", "Space Engineers 2 install folder")
	out := flag.String("out", "internal/blueprint/blockmap.json", "output file")
	flag.Parse()
	if *game == "" {
		log.Fatal("-game is required")
	}
	content := filepath.Join(*game, "GameData", "Vanilla", "Content")

	names := map[string]string{}
	b, err := os.ReadFile(filepath.Join(content, "MainMenuData/Texts/en-US/BlockNames.loc-texts"))
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")), &names); err != nil {
		log.Fatal(err)
	}

	defs := load(filepath.Join(content, "Blocks"), filepath.Join(content, "Armors"))
	byGuid := map[string]*def{}
	for _, d := range defs {
		byGuid[d.Value.Guid] = d
	}

	result, unnamed := map[string]string{}, 0
	for _, d := range defs {
		base := filepath.Base(d.path)
		if !strings.HasSuffix(d.Type, "EntityCompositeDefinitionObjectBuilder") || strings.Contains(base, "Client") {
			continue
		}
		isBlock, name, override := false, "", 0.0
		for _, m := range refRe.FindAllSubmatch(d.raw, -1) {
			ref := byGuid[string(m[1])]
			if ref == nil || !strings.Contains(ref.Type, "BlockDefinition") {
				continue
			}
			isBlock = true
			if ref.Value.UIData.Name != "" {
				name = ref.Value.UIData.Name
			}
			if ref.Value.DisplaySizeOverride > 0 {
				override = ref.Value.DisplaySizeOverride
			}
		}
		if !isBlock {
			continue
		}
		text := names[name]
		if text == "" {
			stem, _, _ := strings.Cut(base, "_")
			text = inheritedNames[strings.TrimRight(stem, "0123456789")]
		}
		if text == "" {
			unnamed++
			fmt.Println("no display name:", base)
			continue
		}
		text = strings.Replace(text, " (No Functionality)", "", 1)
		if override > 0 {
			text += " " + strconv.FormatFloat(override, 'f', -1, 64) + " m"
		} else if s := size(d.path); s != "" {
			text += " " + s + " m"
		}
		if shown, ok := displayedAs[text]; ok {
			text = shown
		}
		result[d.Value.Guid] = text
	}

	js, _ := json.MarshalIndent(result, "", " ")
	if err := os.WriteFile(*out, append(js, '\n'), 0o644); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("%d blocks written, %d without a name\n", len(result), unnamed)
}

// size reads the block size in centimetres from the folder or file name.
func size(path string) string {
	stem, _, _ := strings.Cut(filepath.Base(path), "_")
	for _, s := range []string{filepath.Base(filepath.Dir(path)), stem, filepath.Base(filepath.Dir(filepath.Dir(path)))} {
		all := sizeRe.FindAllString(s, -1)
		if len(all) == 0 {
			continue
		}
		if cm, _ := strconv.Atoi(all[len(all)-1]); cm >= 25 {
			return strconv.FormatFloat(float64(cm)/100, 'f', -1, 64)
		}
	}
	return ""
}

func load(roots ...string) []*def {
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		defs []*def
		sem  = make(chan struct{}, 16)
	)
	for _, root := range roots {
		err := filepath.WalkDir(root, func(p string, e fs.DirEntry, err error) error {
			if err != nil || e.IsDir() || filepath.Ext(p) != ".def" {
				return err
			}
			wg.Go(func() {
				sem <- struct{}{}
				defer func() { <-sem }()
				b, err := os.ReadFile(p)
				if err != nil {
					return
				}
				b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
				d := &def{path: p, raw: b}
				if json.Unmarshal(b, d) != nil || d.Value.Guid == "" {
					return
				}
				mu.Lock()
				defs = append(defs, d)
				mu.Unlock()
			})
			return nil
		})
		if err != nil {
			log.Fatal(err)
		}
	}
	wg.Wait()
	return defs
}
