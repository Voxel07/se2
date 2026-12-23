package blueprint

import (
	"encoding/binary"
	"fmt"
	"math"
	"slices"
	"strings"
)

// A grid has cells of 0.25 m, centred on multiples of that. A block is placed by
// one of its inner cells, so what it covers depends on how it is turned.

// Cell is a place in the grid: right, up and back, as seen by a pilot whose
// cockpit is not turned.
type Cell [3]int

func (c Cell) add(o Cell) Cell { return Cell{c[0] + o[0], c[1] + o[1], c[2] + o[2]} }

// Dir is a direction as seen by the same pilot.
type Dir byte

const (
	Front Dir = 'f'
	Back  Dir = 'b'
	Left  Dir = 'l'
	Right Dir = 'r'
	Up    Dir = 'u'
	Down  Dir = 'd'
)

var steps = map[Dir]Cell{Front: {0, 0, -1}, Back: {0, 0, 1}, Left: {-1, 0, 0}, Right: {1, 0, 0}, Up: {0, 1, 0}, Down: {0, -1, 0}}

// port is where a conveyor connects, in eighths of a metre from the block's
// position. Only ports of the same size connect.
type port struct {
	at    Cell
	dir   Dir
	large bool
}

type shape struct {
	min, max Cell
	ports    []port
	// loose lists the sides that are not known to hold on to other blocks.
	loose string
	pcu   int
}

func cube(min, max int) (Cell, Cell) { return Cell{min, min, min}, Cell{max, max, max} }

// Sizes are those of the models in the game's files (Models/*/*.vrm), ports are
// the "Conveyor" dummies in each block's *_BlockModelDefinition.def. Armor has no
// model; its size and slopes are from *.armblock. Every block of a player's ship
// fits together with these, and all its conveyors connect.
var shapes = map[string]shape{
	lightCube:                 {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, pcu: 1},
	"Light Armor Slope 0.5 m": {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, loose: "ublr", pcu: 1},
	"Light Armor Half 0.5 m":  {min: Cell{0, 0, 0}, max: Cell{1, 1, 0}, pcu: 1},
	"Antenna 1.5 m":           {min: Cell{0, -2, 0}, max: Cell{0, 3, 0}, loose: "ufblr", pcu: 40},
	"Gyroscope 0.5 m":         {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, pcu: 30},
	"Landing Gear 1 m":        {min: Cell{0, -1, -1}, max: Cell{1, 2, 2}, loose: "dfblr", pcu: 150},
	"Spotlight 0.5 m":         {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, loose: "df", pcu: 50},
	"Battery 1.5 m":           {min: Cell{-2, -1, -2}, max: Cell{3, 2, 3}, loose: "f", pcu: 25},
	"Cockpit 1.5 m": {min: Cell{-2, -2, -2}, max: Cell{3, 3, 3}, loose: "uf", pcu: 15,
		ports: []port{{Cell{1, -5, 1}, Down, true}, {Cell{1, 1, 7}, Back, true}, {Cell{1, -3, -5}, Front, false}}},
	"Cargo Container 1.5 m": {min: Cell{-2, -2, -2}, max: Cell{3, 3, 3}, pcu: 80,
		ports: []port{{Cell{1, 1, -5}, Front, true}, {Cell{1, 1, 7}, Back, true}, {Cell{-5, 1, 1}, Left, false}, {Cell{7, 1, 1}, Right, false}}},
	"Hydrogen Tank 1.5 m": {min: Cell{-2, -2, -2}, max: Cell{3, 3, 3}, pcu: 40, ports: tankPorts},
	"Oxygen Tank 1.5 m":   {min: Cell{-2, -2, -2}, max: Cell{3, 3, 3}, pcu: 40, ports: tankPorts},
	"O2/H2 Generator 1.5 m": {min: Cell{-2, -2, -1}, max: Cell{3, 3, 2}, loose: "f", pcu: 40,
		ports: []port{{Cell{1, 1, 5}, Back, false}}},
	"Connector 1.5 m": {min: Cell{-2, -2, -1}, max: Cell{3, 3, 2}, loose: "f", pcu: 600,
		ports: []port{{Cell{1, 1, 5}, Back, true}, {Cell{7, 1, 3}, Right, false}, {Cell{-5, 1, 3}, Left, false},
			{Cell{1, 7, 3}, Up, false}, {Cell{1, -5, 3}, Down, false}}},
	"Hydrogen Thruster 2 m": {min: Cell{-2, -2, -3}, max: Cell{3, 3, 4}, loose: "b", pcu: 100,
		ports: []port{{Cell{1, 1, -7}, Front, true}, {Cell{-5, 1, -5}, Left, false}, {Cell{7, 1, -5}, Right, false},
			{Cell{1, 7, -5}, Up, false}, {Cell{1, -5, -5}, Down, false}}},
	"Hydrogen Thruster 0.5 m": {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, loose: "b", pcu: 100,
		ports: []port{{Cell{1, 1, -1}, Front, false}}},
	"Conveyor Node Junction 0.5 m": {min: Cell{0, 0, 0}, max: Cell{1, 1, 1}, pcu: 60,
		ports: []port{{Cell{1, 1, -1}, Front, false}, {Cell{1, 1, 3}, Back, false}, {Cell{-1, 1, 1}, Left, false},
			{Cell{3, 1, 1}, Right, false}, {Cell{1, 3, 1}, Up, false}, {Cell{1, -1, 1}, Down, false}}},
}

var tankPorts = []port{{Cell{1, 7, 1}, Up, true}, {Cell{1, -5, 1}, Down, true}, {Cell{1, 1, -5}, Front, false}, {Cell{1, 1, 7}, Back, false}}

const lightCube = "Light Armor Cube 0.5 m"

func (q quat) times(o quat) quat {
	return quat{
		q[3]*o[0] + q[0]*o[3] + q[1]*o[2] - q[2]*o[1],
		q[3]*o[1] - q[0]*o[2] + q[1]*o[3] + q[2]*o[0],
		q[3]*o[2] + q[0]*o[1] - q[1]*o[0] + q[2]*o[3],
		q[3]*o[3] - q[0]*o[0] - q[1]*o[1] - q[2]*o[2],
	}
}

func (q quat) turn(c Cell) Cell {
	v := q.rotate(vec{float64(c[0]), float64(c[1]), float64(c[2])})
	return Cell{int(math.Round(v[0])), int(math.Round(v[1])), int(math.Round(v[2]))}
}

func (q quat) dir(d Dir) Dir {
	to := q.turn(steps[d])
	for k, s := range steps {
		if s == to {
			return k
		}
	}
	return 0
}

// facing returns the rotation for a block whose front and top point there.
func facing(front, up Dir) (quat, bool) {
	s := math.Sqrt2 / 2
	quarter := []quat{{s, 0, 0, s}, {0, s, 0, s}, {0, 0, s, s}}
	all := []quat{{0, 0, 0, 1}}
	for i := 0; i < len(all); i++ {
		q := all[i]
		if q.dir(Front) == front && q.dir(Up) == up {
			return q, true
		}
		for _, t := range quarter {
			n := t.times(q)
			for k := range n { // exactly 0, 0.5, 0.707 or 1, as in the game
				n[k] = math.Copysign(math.Sqrt(math.Round(4*n[k]*n[k])/4), n[k])
			}
			if !slices.ContainsFunc(all, func(o quat) bool { return o.dir(Front) == n.dir(Front) && o.dir(Up) == n.dir(Up) }) {
				all = append(all, n)
			}
		}
	}
	return quat{}, false
}

// Color is hue, saturation and value, each from 0 to 1. It is for armor only.
type Color [3]float32

type part struct {
	name  string
	at    Cell
	turn  quat
	paint *Color
}

// Layout is a ship that is made block by block.
type Layout struct {
	parts []part
	cells map[Cell]int // the part in each cell
	err   error
}

// Put adds a block. at is the left-most, lowest and front-most cell it covers once
// it is turned. The first mistake is kept for
// Check and Build.
func (l *Layout) Put(name string, at Cell, front, up Dir, paint *Color) {
	s, ok := shapes[name]
	q, right := facing(front, up)
	if l.err == nil && !ok {
		l.err = fmt.Errorf("the size of %s is not known", name)
	}
	if l.err == nil && !right {
		l.err = fmt.Errorf("%s cannot face %c with its top to %c", name, front, up)
	}
	if l.err != nil {
		return
	}
	a, b := q.turn(s.min), q.turn(s.max)
	p := part{name: name, turn: q, paint: paint}
	for i := range at {
		p.at[i] = at[i] - min(a[i], b[i])
	}
	if l.cells == nil {
		l.cells = map[Cell]int{}
	}
	id := len(l.parts)
	l.parts = append(l.parts, p)
	p.each(func(c, _ Cell) {
		if o, taken := l.cells[c]; taken && l.err == nil {
			l.err = fmt.Errorf("%s at %v overlaps %s", name, at, l.parts[o].name)
		}
		l.cells[c] = id
	})
}

// each calls f with every cell of the block, in the grid and in the block.
func (p part) each(f func(grid, own Cell)) {
	s := shapes[p.name]
	for x := s.min[0]; x <= s.max[0]; x++ {
		for y := s.min[1]; y <= s.max[1]; y++ {
			for z := s.min[2]; z <= s.max[2]; z++ {
				own := Cell{x, y, z}
				f(p.at.add(p.turn.turn(own)), own)
			}
		}
	}
}

// holds tells whether the block can hold on to another one on that side.
func (p part) holds(side Dir) bool {
	for own := range steps {
		if p.turn.dir(own) == side {
			return !strings.ContainsRune(shapes[p.name].loose, rune(own))
		}
	}
	return false
}

// sets joins numbers that belong together.
type sets []int

func newSets(n int) sets {
	s := make(sets, n)
	for i := range s {
		s[i] = i
	}
	return s
}

func (s sets) find(i int) int {
	for s[i] != i {
		i = s[i]
	}
	return i
}

func (s sets) join(a, b int) { s[s.find(a)] = s.find(b) }

// clearance is how many cells behind a thruster must be free.
const clearance = 16

// Check reports the first thing that would keep the ship from working: blocks
// that overlap or are not attached, conveyors that lead nowhere, blocked thrusters.
func (l *Layout) Check() error {
	if l.err != nil {
		return l.err
	}
	if len(l.parts) == 0 {
		return ErrNoBlocks
	}
	attached, piped := newSets(len(l.parts)), newSets(len(l.parts))
	type end struct {
		part int
		port port
	}
	ends := map[Cell]end{}
	for i, p := range l.parts {
		p.each(func(c, _ Cell) {
			for d, step := range steps {
				if o, ok := l.cells[c.add(step)]; ok && o != i && p.holds(d) && l.parts[o].holds(opposite[d]) {
					attached.join(i, o)
				}
			}
		})
		for _, own := range shapes[p.name].ports {
			at := p.turn.turn(own.at)
			at = Cell{at[0] + 2*p.at[0], at[1] + 2*p.at[1], at[2] + 2*p.at[2]}
			mine := port{at, p.turn.dir(own.dir), own.large}
			if o, ok := ends[at]; !ok {
				ends[at] = end{i, mine}
			} else if o.port.dir == opposite[mine.dir] && o.port.large == mine.large {
				piped.join(i, o.part)
			}
		}
		if strings.Contains(p.name, "Thruster") {
			out := steps[p.turn.dir(Back)]
			var blocked error
			p.each(func(c, _ Cell) {
				for range clearance {
					c = c.add(out)
					if o, ok := l.cells[c]; ok && o != i {
						blocked = fmt.Errorf("%s is in the way of a thruster at %v", l.parts[o].name, p.at)
					}
				}
			})
			if blocked != nil {
				return blocked
			}
		}
	}
	first := -1
	for i, p := range l.parts {
		if attached.find(i) != attached.find(0) {
			return fmt.Errorf("%s at %v is not attached", p.name, p.at)
		}
		if len(shapes[p.name].ports) == 0 {
			continue
		}
		if first < 0 {
			first = i
		}
		if piped.find(i) != piped.find(first) {
			return fmt.Errorf("%s at %v has no conveyor to the rest", p.name, p.at)
		}
	}
	return nil
}

var opposite = map[Dir]Dir{Front: Back, Back: Front, Left: Right, Right: Left, Up: Down, Down: Up}

// PCU is the sum the game shows for a blueprint.
func (l *Layout) PCU() int {
	n := 0
	for _, p := range l.parts {
		n += shapes[p.name].pcu
	}
	return n
}

// Build replaces the ship in g. Blocks are copies of those in g, which must have
// one of every kind. The armor cube nearest to the middle that is not turned becomes
// the zero point, and the block to hold the ship by when it is placed.
func (l *Layout) Build(g *Grid) error {
	if err := l.Check(); err != nil {
		return err
	}
	low, high := Cell{math.MaxInt, math.MaxInt, math.MaxInt}, Cell{math.MinInt, math.MinInt, math.MinInt}
	for c := range l.cells {
		for i := range c {
			low[i], high[i] = min(low[i], c[i]), max(high[i], c[i])
		}
	}
	var zero *Cell
	best := math.MaxInt
	for _, p := range l.parts {
		if p.name != lightCube || p.turn != (quat{0, 0, 0, 1}) {
			continue
		}
		away := 0
		for i := range p.at {
			// Twice the distance, from the middle of the block.
			d := 2*p.at[i] + 1 - low[i] - high[i]
			if i == 0 {
				d *= 100 // a ship is the same on both sides, so stay between them
			}
			away += d * d
		}
		if away < best {
			best, zero = away, &p.at
		}
	}
	if zero == nil {
		return fmt.Errorf("a ship needs a %s to be placed by", lightCube)
	}
	samples := map[string]Record{}
	for _, r := range g.Blocks {
		if _, ok := samples[r.Name()]; !ok {
			samples[r.Name()] = r
		}
	}
	var blocks []Record
	for _, p := range l.parts {
		r, ok := samples[p.name]
		if !ok {
			return fmt.Errorf("the blueprint has no %s to copy", p.name)
		}
		var pos [3]float32
		for i := range pos {
			pos[i] = float32(p.at[i]-zero[i]) / 4
		}
		r = r.At(pos)
		r.set(placeAt+12, float32(p.turn[0]), float32(p.turn[1]), float32(p.turn[2]), float32(p.turn[3]))
		if p.paint != nil {
			var err error
			if r, err = r.Painted(p.paint[0], p.paint[1], p.paint[2]); err != nil {
				return err
			}
		}
		blocks = append(blocks, r)
	}
	return g.Replace(blocks)
}

// setPivot makes an armor cube at the zero point the one to hold the ship by,
// and forgets the planes of the old ship's symmetry mode.
func (g *Grid) setPivot() error {
	i := strings.Index(string(g.tail), string(buildingInfo[:]))
	const planes, pivot, block = 16 + 5, 16 + 5 + 12, 16 + 5 + 12 + 28
	if i < 0 || len(g.tail) < i+block+17 || g.tail[i+block] != entityMarker {
		return errUnsupported
	}
	b := g.tail[i:]
	for k := range 3 {
		binary.LittleEndian.PutUint32(b[planes+4*k:], math.MaxInt32)
	}
	Record(b).set(pivot, 0, 0, 0, 0, 0, 0, 1)
	copy(b[block+1:], pivotBlock[:])
	return nil
}
