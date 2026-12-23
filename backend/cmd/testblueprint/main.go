// Command testblueprint writes a ship that was made without the game, to see that
// the game loads it. Blocks are copied from an existing blueprint, which is only
// read and must have every kind of block that the ship uses:
//
//	go run ./cmd/testblueprint -from "<Blueprints folder>/<ship>" -out "<Blueprints folder>/<new ship>"
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strconv"

	"se2planner/internal/blueprint"
)

const (
	gridFile = "grid.json.vrb"
	infoFile = ".container-info"
)

func main() {
	from := flag.String("from", "", "folder of an existing blueprint")
	out := flag.String("out", "", "new folder, named like the ship")
	icon := flag.String("icon", "", "picture of the ship, 200 x 200 PNG")
	flag.Parse()
	if *from == "" || *out == "" {
		log.Fatal("-from and -out are required")
	}
	if *icon == "" {
		*icon = filepath.Join(*from, "icon.png")
	}
	if err := build(*from, *out, *icon); err != nil {
		log.Fatal(err)
	}
}

func build(from, to, icon string) error {
	files := map[string][]byte{}
	for name, path := range map[string]string{
		gridFile: filepath.Join(from, gridFile), infoFile: filepath.Join(from, infoFile),
		"snapshot.vrb": filepath.Join(from, "snapshot.vrb"), "icon.png": icon,
	} {
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		files[name] = b
	}
	ship, blocks := freighter(), 0
	grid, err := blueprint.Edit(files[gridFile], func(g *blueprint.Grid) error {
		err := ship.Build(g)
		blocks = len(g.Blocks)
		return err
	})
	if err != nil {
		return err
	}
	files[gridFile] = grid
	title := strconv.Quote(filepath.Base(to))
	for field, value := range map[string]string{
		"RawText": title, "Title": title, "BlockCount": strconv.Itoa(blocks), "PCU": strconv.Itoa(ship.PCU()),
	} {
		re := regexp.MustCompile(`("` + field + `":\s*)("(?:[^"\\]|\\.)*"|\d+)`)
		if !re.Match(files[infoFile]) {
			return fmt.Errorf("%s has no %s", infoFile, field)
		}
		files[infoFile] = re.ReplaceAll(files[infoFile], []byte("${1}"+value))
	}
	// Mkdir fails if the folder exists, so nothing is ever overwritten.
	if err := os.Mkdir(to, 0o755); err != nil {
		return err
	}
	for name, b := range files {
		if err := os.WriteFile(filepath.Join(to, name), b, 0o644); err != nil {
			return err
		}
	}
	fmt.Printf("%s: %d blocks, %d PCU\n", to, blocks, ship.PCU())
	return nil
}
