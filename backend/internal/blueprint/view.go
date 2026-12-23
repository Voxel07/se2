package blueprint

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
)

// View is every block of a grid with its place, for drawing it.
type View struct {
	Name string `json:"name"`
	// Kinds are block names. Blocks the planner does not know are "".
	Kinds []string `json:"kinds"`
	// Turns are quaternions, Colors are "#rrggbb".
	Turns  [][4]float64 `json:"turns"`
	Colors []string     `json:"colors"`
	// Blocks has 6 numbers for each block, because big ships have 200,000 of them:
	// its kind, its x, y and z in cells of 0.25 m, its turn and its colour, -1 if
	// it has none.
	Blocks []float64 `json:"blocks"`
	// Main is how many of them, from the first on, are the ship itself and can be
	// edited. The others belong to what is docked or turns. 0 if the file can only be
	// looked at.
	Main int `json:"main"`
}

const (
	maxViewed = 300_000
	// No grid is this many cells long.
	farAway = 1e6
)

var errTooMany = fmt.Errorf("the blueprint has more than %d blocks, too many to show", maxViewed)

// ParseView reads a file like Parse does, and keeps every block.
func ParseView(ctx context.Context, name string, r io.ReaderAt, size int64) (*View, error) {
	// Files that are understood as a whole say where docked ships are, too.
	if file, err := gridFile(r, size); err == nil {
		if v, err := wholeView(title(name), file); err == nil {
			return v, nil
		} else if errors.Is(err, errTooMany) {
			return nil, err
		}
	}
	v := newView(title(name))
	var (
		kinds   = map[string]int{}
		turns   = map[[4]float64]int{}
		colors  = map[string]int{}
		tooMany bool
	)
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	err := readFile(ctx, r, size, func(p placed) {
		if len(v.Blocks) >= 6*maxViewed {
			tooMany = true
			stop()
			return
		}
		at := [3]float64{}
		for i, m := range p.at {
			// Rounded, because a whole number is short to send.
			at[i] = math.Round(m*4*1000) / 1000
			if math.IsNaN(at[i]) || math.Abs(at[i]) > farAway {
				return
			}
		}
		color := -1
		if p.painted {
			color = number(colors, &v.Colors, p.paint.hex())
		}
		v.Blocks = append(v.Blocks, float64(number(kinds, &v.Kinds, blockNames()[p.def])),
			at[0], at[1], at[2], float64(number(turns, &v.Turns, p.turn.rounded())), float64(color))
	})
	if tooMany {
		return nil, errTooMany
	}
	if err != nil {
		return nil, err
	}
	if len(v.Blocks) == 0 {
		return nil, ErrNoBlocks
	}
	return v, nil
}

func newView(name string) *View {
	return &View{Name: name, Kinds: []string{}, Turns: [][4]float64{}, Colors: []string{}, Blocks: []float64{}}
}

// wholeView reads a file by the description of its types. The places of its blocks
// in the list are what Changes refers to, so none is left out.
func wholeView(name string, file []byte) (_ *View, err error) {
	defer catch(&err)
	t, data, err := contents(file)
	if err != nil {
		return nil, err
	}
	type grid struct {
		at   [3]float64
		turn quat
	}
	var (
		grids  []grid
		blocks []thing
		paint  = map[int]Color{}
	)
	c := &copier{scan: scan{b: data}, src: t, dst: t, looks: true}
	c.object = func(id uint32, def guid) uint32 {
		if c.depth == 1 {
			blocks = append(blocks, thing{def, 1, c.grid, c.i})
			if len(blocks) > maxViewed {
				panic(errTooMany)
			}
		}
		return id
	}
	c.replace = func(c *copier, owner string, f field) []byte {
		if c.depth == 1 && f.name == "TransformWithEulerHint" && strings.HasSuffix(owner, ".WorldTransformComponentObjectBuilder") {
			s := scan{b: c.b, i: c.i}
			var g grid
			for i := range g.at {
				g.at[i] = math.Float64frombits(binary.LittleEndian.Uint64(s.take(8)))
			}
			for i := range g.turn {
				g.turn[i] = float64(math.Float32frombits(s.u32()))
			}
			g.turn = g.turn.rounded()
			for len(grids) <= c.grid {
				grids = append(grids, grid{turn: quat{0, 0, 0, 1}})
			}
			grids[c.grid] = g
		}
		if optional, ok := t.paintField(f); ok && c.depth == 2 {
			s := scan{b: c.b, i: c.i}
			if optional && s.null() {
				return nil
			}
			var p Color
			for i := range p {
				p[i] = math.Float32frombits(s.u32())
			}
			if p.valid() {
				paint[len(blocks)-1] = p
			}
		}
		return nil
	}
	if err := c.run(); err != nil {
		return nil, err
	}
	if len(blocks) == 0 {
		return nil, ErrNoBlocks
	}
	v := newView(name)
	kinds, turns, colors := map[string]int{}, map[[4]float64]int{}, map[string]int{}
	for i, b := range blocks {
		if b.at+placeAt+28 > len(data) {
			return nil, errFormat
		}
		s := scan{b: data, i: b.at + placeAt + 12}
		at := spot(data[b.at+placeAt:]).at()
		var q quat
		for k := range q {
			q[k] = float64(math.Float32frombits(s.u32()))
		}
		q = q.rounded()
		if b.grid == 0 {
			v.Main++
		} else if b.grid < len(grids) {
			// Docked ships have their own zero point somewhere in the world.
			ship, other := grids[0], grids[b.grid]
			back := quat{-ship.turn[0], -ship.turn[1], -ship.turn[2], ship.turn[3]}
			at = other.turn.move(at)
			for k := range at {
				at[k] += other.at[k] - ship.at[k]
			}
			at = back.move(at)
			q = back.times(other.turn).times(q)
		}
		color := -1
		if p, ok := paint[i]; ok {
			color = number(colors, &v.Colors, p.hex())
		}
		for k, m := range at {
			at[k] = math.Round(m*4*1000) / 1000
			if math.IsNaN(at[k]) || math.Abs(at[k]) > farAway {
				at[k] = 0
			}
		}
		v.Blocks = append(v.Blocks, float64(number(kinds, &v.Kinds, blockNames()[b.def])),
			at[0], at[1], at[2], float64(number(turns, &v.Turns, q.rounded())), float64(color))
	}
	return v, nil
}

// move turns a point about the zero point.
func (q quat) move(p [3]float64) [3]float64 {
	x, y, z, w := q[0], q[1], q[2], q[3]
	return [3]float64{
		(1-2*(y*y+z*z))*p[0] + 2*(x*y-w*z)*p[1] + 2*(x*z+w*y)*p[2],
		2*(x*y+w*z)*p[0] + (1-2*(x*x+z*z))*p[1] + 2*(y*z-w*x)*p[2],
		2*(x*z-w*y)*p[0] + 2*(y*z+w*x)*p[1] + (1-2*(x*x+y*y))*p[2],
	}
}

// number returns a value's place in a list, and adds it if it is new.
func number[T comparable](seen map[T]int, list *[]T, value T) int {
	n, ok := seen[value]
	if !ok {
		n = len(*list)
		seen[value] = n
		*list = append(*list, value)
	}
	return n
}

// rounded returns the same turn in the same numbers every time.
func (q quat) rounded() [4]float64 {
	length := math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
	if !(length > 0.5 && length < 2) {
		return [4]float64{0, 0, 0, 1}
	}
	sign := 0.0
	var out [4]float64
	for i := 3; i >= 0; i-- { // q and -q are the same turn
		n := math.Round(q[i]/length*1e4) / 1e4
		if sign == 0 && n != 0 {
			sign = math.Copysign(1, n)
		}
		out[i] = n*sign + 0 // no -0
	}
	return out
}

// hex converts a colour for the browser.
func (c Color) hex() string {
	channel := func(n float64) int {
		h, s, v := float64(c[0]), float64(c[1]), float64(c[2])
		k := math.Mod(n+h*6, 6)
		return int(math.Round(255 * v * (1 - s*max(0, min(k, 4-k, 1)))))
	}
	return fmt.Sprintf("#%02x%02x%02x", channel(5), channel(3), channel(1))
}

// valid reports whether all three are from 0 to 1.
func (c Color) valid() bool {
	for _, n := range c {
		if !(n >= 0 && n <= 1) {
			return false
		}
	}
	return true
}
