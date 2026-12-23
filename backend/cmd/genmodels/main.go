// Command genmodels reads the blocks' shapes from a local Space Engineers 2
// install, for the planner's 3D view:
//
//	go run ./cmd/genmodels -game "E:/SteamLibrary/steamapps/common/SpaceEngineers2" -models ../models
//
// Without -models it only writes the box and the room of each block. The view works out
// the shape of armor by itself. Run that after a game update that adds blocks.
//
// With -models it also writes the game's own 3D models, one .glb file for each block in
// a folder for each level of detail. They belong to Keen Software House, so they stay out of the repository.
package main

import (
	"cmp"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"se2planner/internal/blueprint"
	"se2planner/internal/gamefiles"
)

// The game's materials come down to these. The view gives "paint" the block's colour.
var looks = map[string]gamefiles.Look{
	"paint":  {Color: [4]float32{0.62, 0.65, 0.68, 1}, Metal: 0.2, Roughness: 0.6},
	"dark":   {Color: [4]float32{0.085, 0.095, 0.105, 1}, Metal: 0.3, Roughness: 0.6},
	"metal":  {Color: [4]float32{0.42, 0.44, 0.46, 1}, Metal: 0.5, Roughness: 0.45},
	"black":  {Color: [4]float32{0.03, 0.03, 0.035, 1}, Roughness: 0.85},
	"yellow": {Color: [4]float32{0.75, 0.42, 0.03, 1}, Metal: 0.1, Roughness: 0.6},
	"copper": {Color: [4]float32{0.6, 0.27, 0.14, 1}, Metal: 0.5, Roughness: 0.45},
	"white":  {Color: [4]float32{0.75, 0.75, 0.72, 1}, Roughness: 0.7},
	"glass":  {Color: [4]float32{0.25, 0.5, 0.6, 0.35}, Roughness: 0.1},
	"light":  {Color: [4]float32{0.35, 0.85, 1, 1}, Glows: true},
}

// The first word that a material's name contains decides. An empty look leaves the
// part out: decals are pictures on top of the surface and would hide it.
var lookOf = [][2]string{
	{"AtlasDecal", ""}, {"AtlasFont", ""}, {"Sticker", ""},
	{"EmissiveOff", "dark"}, {"IndicatorHydrogenOff", "dark"}, {"IndicatorOxygenOff", "dark"}, {"Screen_Off", "black"},
	{"Emissive", "light"}, {"Indicator", "light"}, {"Liquid", "light"},
	{"Glass", "glass"},
	{"Colorable", "paint"}, {"PaintedMetalGrey", "metal"}, {"Yellow", "yellow"}, {"WarningStripes", "yellow"},
	{"White", "white"}, {"Bed", "white"}, {"Copper", "copper"},
	{"Rubber", "black"}, {"Plastic", "black"}, {"Carbon", "black"}, {"SolarPanel", "black"},
	{"Display", "black"}, {"LCDScreen", "black"}, {"Terminal", "black"},
	{"Dark", "dark"}, {"Fractured", "dark"},
}

func look(material string) string {
	for _, l := range lookOf {
		if strings.Contains(material, l[0]) {
			return l[1]
		}
	}
	return "metal"
}

// shapes is what the frontend gets. A block is its box in millimetres from its
// position.
type shapes struct {
	Blocks map[string][]int `json:"blocks"`
	Rooms  map[string]room  `json:"rooms"`
}

// room is what a block takes up in a grid. Every six numbers are a box of cells,
// from the first to the last one.
type room struct {
	Cells []int `json:"cells"`
	// Mounts are the places on its surface that hold on to other blocks: forward,
	// backward, left, right, up and down.
	Mounts [6][]int `json:"mounts"`
	// Ports are the places where conveyors connect, in the same order.
	Ports [][]int `json:"ports,omitempty"`
}

// sides are the names that definitions use for the directions.
var sides = [6]string{"Forward", "Backward", "Left", "Right", "Up", "Down"}

// roomOf leaves out the sides on which a block's definition allows no others.
func roomOf(r *gamefiles.Room, directions string, ports []gamefiles.Port) room {
	out := room{Cells: []int{}}
	for _, b := range r.Boxes {
		out.Cells = append(append(out.Cells, b[0][:]...), b[1][:]...)
	}
	allowed := strings.Split(directions, ", ")
	for d, cells := range r.Mounts {
		out.Mounts[d] = []int{}
		if directions == "All" || slices.Contains(allowed, sides[d]) {
			out.Mounts[d] = plates(cells, d/2)
		}
	}
	for _, p := range ports {
		if out.Ports == nil {
			out.Ports = [][]int{{}, {}, {}, {}, {}, {}}
		}
		// Some lie a little inside of the block, but connect at its surface.
		axis, way := [3]int{2, 0, 1}[p.Side/2], []int{-1, 1, -1, 1, 1, -1}[p.Side]
		for next := p.Cells[0]; ; p.Cells[0], p.Cells[1][axis] = next, next[axis] {
			next[axis] += way
			if !slices.ContainsFunc(r.Boxes, func(b [2]gamefiles.Spot) bool {
				return !slices.ContainsFunc([]int{0, 1, 2}, func(a int) bool { return next[a] < b[0][a] || next[a] > b[1][a] })
			}) {
				break
			}
		}
		out.Ports[p.Side] = append(append(out.Ports[p.Side], p.Cells[0][:]...), p.Cells[1][:]...)
	}
	return out
}

// plates joins cells that lie on a side of a block to rectangles. axis counts from
// front to back, left to right and up to down.
func plates(cells []gamefiles.Spot, axis int) []int {
	depth := [3]int{2, 0, 1}[axis]
	u, v := (depth+1)%3, (depth+2)%3
	slices.SortFunc(cells, func(a, b gamefiles.Spot) int {
		return cmp.Or(a[depth]-b[depth], a[v]-b[v], a[u]-b[u])
	})
	left := map[gamefiles.Spot]bool{}
	for _, c := range cells {
		left[c] = true
	}
	out := []int{}
	for _, c := range cells {
		if !left[c] {
			continue
		}
		end := c
		for next := end; ; end = next {
			if next[u]++; !left[next] {
				break
			}
		}
		row := func(at int) (free bool) {
			free = true
			for p := c; p[u] <= end[u]; p[u]++ {
				p[v] = at
				free = free && left[p]
			}
			return
		}
		for row(end[v] + 1) {
			end[v]++
		}
		for p := c; p[u] <= end[u]; p[u]++ {
			for p[v] = c[v]; p[v] <= end[v]; p[v]++ {
				delete(left, p)
			}
		}
		out = append(append(out, c[:]...), end[:]...)
	}
	return out
}

func main() {
	game := flag.String("game", "", "Space Engineers 2 install folder")
	out := flag.String("shapes", "../frontend/src/lib/shapes.json", "file for the simple shapes")
	models := flag.String("models", "", "folder for the game's models, made if there is none")
	list := flag.String("levels", "0,1,2,3", "detail of the models: 0 is the most, 3 the least")
	flag.Parse()
	levels := strings.Split(*list, ",")
	for _, l := range levels {
		// The planner looks for these folders.
		if len(l) != 1 || l < "0" || l > "3" {
			log.Fatal("-levels takes numbers from 0 to 3, such as 0,1")
		}
	}
	if *game == "" {
		log.Fatal("-game is required")
	}
	if err := run(gamefiles.Content(*game), *out, *models, levels); err != nil {
		log.Fatal(err)
	}
}

func run(content, out, models string, levels []string) error {
	defs, err := gamefiles.Defs(content)
	if err != nil {
		return err
	}
	paths, err := gamefiles.Paths(content)
	if err != nil {
		return err
	}
	find := func(id string) string {
		if p := paths[id]; p != "" {
			return filepath.Join(content, filepath.FromSlash(p))
		}
		return ""
	}
	byID := map[string]*gamefiles.Def{}
	for _, d := range defs {
		byID[d.Value.Guid] = d
	}
	rooms, err := gamefiles.Rooms(content)
	if err != nil {
		return err
	}
	hanging := gamefiles.Pieces(defs)
	// By block name.
	files, places, pieces := map[string]string{}, map[string]room{}, map[string][]gamefiles.Piece{}
	known := blueprint.Names()
	for _, id := range slices.Sorted(maps.Keys(known)) {
		d, name := byID[id], known[id]
		if d == nil {
			fmt.Println("no longer in the game:", name)
			continue
		}
		file, directions := "", "All"
		var cells *gamefiles.Room
		var ports []gamefiles.Port
		for _, ref := range d.Refs() {
			r := byID[ref]
			if r == nil {
				continue
			}
			if r.Value.Model != "" {
				file, cells, ports = find(r.Value.Model), rooms[r.Value.Model], r.Ports()
			}
			if s := r.Value.MountPointGeneratorSettings.Directions; s != "" {
				directions = s
			}
		}
		if file == "" || cells == nil {
			fmt.Println("no model:", name)
			continue
		}
		// Old versions of blocks have the same name. Nobody can place them any more.
		if files[name] == "" || !strings.Contains(d.Path, "Legacy") {
			files[name], places[name], pieces[name] = file, roomOf(cells, directions, ports), hanging[id]
		}
	}
	if models != "" {
		for _, l := range levels {
			if err := os.MkdirAll(filepath.Join(models, l), 0o755); err != nil {
				return err
			}
		}
	}

	var (
		mu       sync.Mutex
		wg       sync.WaitGroup
		meshes   = map[string]gamefiles.Mesh{}
		problems []string
		written  int64
		sem      = make(chan struct{}, 4)
	)
	for name, file := range files {
		wg.Go(func() {
			sem <- struct{}{}
			defer func() { <-sem }()
			m, size, err := read(name, file, pieces[name], models, levels, find)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				problems = append(problems, fmt.Sprintf("%s: %v", name, err))
				return
			}
			meshes[name], written = m, written+int64(size)
		})
	}
	wg.Wait()
	slices.Sort(problems)
	for _, p := range problems {
		fmt.Println(p)
	}

	all := shapes{Blocks: map[string][]int{}, Rooms: map[string]room{}}
	names := make([]string, 0, len(meshes))
	for name := range meshes {
		names = append(names, name)
	}
	slices.SortFunc(names, cmp.Compare[string])
	for _, name := range names {
		m := meshes[name]
		lo, hi := m.Bounds()
		var box []int
		for _, v := range append(lo[:], hi[:]...) {
			box = append(box, int(math.Round(float64(v)*1000)))
		}
		all.Blocks[name], all.Rooms[name] = box, places[name]
	}
	js, _ := json.Marshal(all)
	// One block a line, so that changes can be reviewed.
	text := strings.ReplaceAll(strings.ReplaceAll(string(js), `],"`, "],\n\""), `},`, "},\n")
	if err := os.WriteFile(out, []byte(text+"\n"), 0o644); err != nil {
		return err
	}
	fmt.Printf("%d blocks in %s\n", len(all.Blocks), out)
	if models != "" {
		fmt.Printf("%.0f MB of models in %s\n", float64(written)/1e6, models)
		if own, _ := filepath.Glob(filepath.Join(models, "*.glb")); len(own) > 0 {
			fmt.Printf("%d files are in the folder itself. The planner shows them at every quality.\n", len(own))
		}
	}
	return nil
}

func painted(m gamefiles.Mesh) bool {
	return slices.ContainsFunc(m.Parts, func(p gamefiles.Part) bool { return p.Material == "paint" })
}

// shapeLevel is the level that a block's box is measured from. Changing it would move
// blocks in the view a little.
const shapeLevel = 1

// read returns a block's shape. If there is a folder for models, it puts one there for
// each level, except for armor: its simple shape is all there is to it.
func read(name, file string, pieces []gamefiles.Piece, models string, levels []string, find func(string) string) (gamefiles.Mesh, int, error) {
	if strings.HasSuffix(file, ".armblock") {
		m, err := gamefiles.Armor(file, find)
		return m, 0, err
	}
	body, err := gamefiles.Meshes(file)
	if err != nil {
		return gamefiles.Mesh{}, 0, err
	}
	hanging := make([][]gamefiles.Mesh, len(pieces))
	for i, p := range pieces {
		if hanging[i], err = gamefiles.Meshes(find(p.Model)); err != nil {
			return gamefiles.Mesh{}, 0, err
		}
	}
	at := func(level int) gamefiles.Mesh {
		m := body[min(level, len(body)-1)]
		m = m.Join(look)
		for i, p := range pieces {
			piece := hanging[i][min(level, len(hanging[i])-1)]
			m.Add(piece.Join(look), p.At)
		}
		// Once more, for one part of each material.
		return m.Join(func(material string) string { return material })
	}
	size := 0
	if models != "" {
		for _, l := range levels {
			level, _ := strconv.Atoi(l)
			m := at(level)
			// Some small blocks are a bare box at level 2. The view shows that level for what
			// is far away, and there their colour is all one sees.
			if before := at(1); level == 2 && painted(before) && !painted(m) {
				m = before
			}
			glb := m.GLB(looks)
			// "O2/H2 Generator" cannot be a file's name. The view looks for a dash, too.
			to := filepath.Join(models, l, strings.ReplaceAll(name, "/", "-")+".glb")
			if err := os.WriteFile(to, glb, 0o644); err != nil {
				return gamefiles.Mesh{}, 0, err
			}
			size += len(glb)
		}
	}
	return at(shapeLevel), size, nil
}
