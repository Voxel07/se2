package blueprint

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"strings"
)

// Changes is what somebody did to a ship in the editor. Turns and colours are lists
// that the blocks refer to, as in View.
type Changes struct {
	Name   string       `json:"name"`
	Kinds  []string     `json:"kinds"`
	Turns  [][4]float64 `json:"turns"`
	Colors []string     `json:"colors"`
	// Remove has places in View.Blocks.
	Remove []int `json:"remove"`
	// Change has 6 numbers for each block: its place in View.Blocks, x, y, z, turn
	// and colour, -1 to leave the paint as it is.
	Change []float64 `json:"change"`
	// Add has 6 numbers for each new block, as in View.Blocks.
	Add []float64 `json:"add"`
}

// Files are what the game keeps of a blueprint, without its picture and title.
type Files struct {
	Grid, Snapshot []byte
	Blocks         int
}

const (
	// A ship is unpacked in memory as a whole to change it. One with 240,000 blocks
	// has 65 MB.
	maxEdited = 128 << 20
	// Descriptions of types have 300 KB.
	maxTypes = 8 << 20
	// Blocks can be this many cells from the ship's zero point, 5 km.
	maxCell = 20_000

	typesRow = tableStart
	dataRow  = tableStart + rowSize
)

var (
	errChanges     = errors.New("the changes do not fit this blueprint")
	errOtherFormat = errors.New("only blueprints in the game's own format, grid.json.vrb, can be edited")
)

// contents unpacks a file with a list of types and one section of data.
func contents(file []byte) (*table, []byte, error) {
	if len(file) < dataRow+rowSize || string(file[:4]) != "VR3B" {
		return nil, nil, errOtherFormat
	}
	if binary.LittleEndian.Uint32(file[0x30:]) != 2 {
		return nil, nil, errUnsupported
	}
	if binary.LittleEndian.Uint64(file[typesRow+24:]) > maxTypes || binary.LittleEndian.Uint64(file[dataRow+24:]) > maxEdited {
		return nil, nil, errTooLarge
	}
	b, err := unpackEntry(file, typesRow)
	if err != nil {
		return nil, nil, err
	}
	t, err := readTable(b)
	if err != nil {
		return nil, nil, err
	}
	data, err := unpackEntry(file, dataRow)
	return t, data, err
}

func withContents(file []byte, t *table, data []byte) ([]byte, error) {
	file, err := replaceEntry(file, typesRow, t.bytes())
	if err != nil {
		return nil, err
	}
	return replaceEntry(file, dataRow, data)
}

// run copies everything there is to copy.
func (c *copier) run() (err error) {
	defer catch(&err)
	c.value(firstType, firstType, 0, false)
	if c.i != len(c.b) {
		return errFormat
	}
	return nil
}

// thing is a grid, a block or a part of one.
type thing struct {
	def   guid
	depth int
	grid  int
	// at is where its marker is.
	at int
}

// spot is where a block is and how it is turned, 28 bytes as they are in the file.
type spot [28]byte

func spotOf(at [3]float32, turn [4]float64) (s spot) {
	for i, v := range at {
		binary.LittleEndian.PutUint32(s[4*i:], math.Float32bits(v))
	}
	for i, v := range turn {
		binary.LittleEndian.PutUint32(s[12+4*i:], math.Float32bits(float32(v)))
	}
	return s
}

func (s spot) at() (p [3]float64) {
	for i := range p {
		p[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(s[4*i:])))
	}
	return p
}

// survey lists everything in the data, in the order of its numbers.
func survey(t *table, data []byte) ([]thing, error) {
	var all []thing
	c := &copier{scan: scan{b: data}, src: t, dst: t, looks: true}
	c.object = func(id uint32, def guid) uint32 {
		if int(id) != len(all) {
			panic(errFormat)
		}
		all = append(all, thing{def, c.depth, c.grid, c.i})
		return id
	}
	if err := c.run(); err != nil {
		return nil, err
	}
	return all, nil
}

// newBlock is one from Changes.Add, or the new state of one from Changes.Change.
type newBlock struct {
	kind  string
	spot  spot
	paint *Color
}

func (e *Changes) block(n []float64) (b newBlock, err error) {
	whole := func(v float64, below int) (int, bool) {
		return int(v), v == math.Trunc(v) && v >= 0 && v < float64(below)
	}
	turn, ok := whole(n[4], len(e.Turns))
	var at [3]float32
	for i := range at {
		ok = ok && n[1+i] == math.Trunc(n[1+i]) && math.Abs(n[1+i]) <= maxCell
		at[i] = float32(n[1+i] / 4)
	}
	if !ok {
		return b, errChanges
	}
	q, ok := straight(e.Turns[turn])
	if !ok {
		return b, errChanges
	}
	b.spot = spotOf(at, q)
	if n[5] != -1 {
		c, ok := whole(n[5], len(e.Colors))
		if !ok {
			return b, errChanges
		}
		if b.paint, ok = colorOf(e.Colors[c]); !ok {
			return b, errChanges
		}
	}
	return b, nil
}

// straight returns the exact numbers of a turn that keeps a block in the cells.
func straight(q quat) (quat, bool) {
	half := math.Sqrt2 / 2
	length := 0.0
	for i, v := range q {
		for _, exact := range []float64{0, 0.5, half, 1} {
			if math.Abs(math.Abs(v)-exact) < 2e-3 {
				q[i] = math.Copysign(exact, v) + 0
			}
		}
		length += q[i] * q[i]
	}
	if math.Abs(length-1) > 1e-9 {
		return q, false
	}
	// Two parts of 0.5 and one of 0.707 are 1 long, too, but not a straight turn.
	return q, slices.ContainsFunc([]Dir{Front, Back, Left, Right, Up, Down}, func(d Dir) bool { return q.dir(Front) == d }) && q.dir(Up) != 0
}

// colorOf reads "#rrggbb" as hue, saturation and value.
func colorOf(hex string) (*Color, bool) {
	var r, g, b uint8
	if n, err := fmt.Sscanf(hex, "#%02x%02x%02x", &r, &g, &b); n != 3 || err != nil || len(hex) != 7 {
		return nil, false
	}
	high, low := float64(max(r, g, b)), float64(min(r, g, b))
	c := &Color{0, 0, float32(high / 255)}
	if high == low {
		return c, true
	}
	d := high - low
	h := 0.0
	switch high {
	case float64(r):
		h = math.Mod((float64(g)-float64(b))/d+6, 6)
	case float64(g):
		h = (float64(b)-float64(r))/d + 2
	default:
		h = (float64(r)-float64(g))/d + 4
	}
	c[0], c[1] = float32(h/6), float32(d/high)
	return c, true
}

func (c Color) bytes() []byte {
	var b []byte
	for _, v := range append(c[:], 1) {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(v))
	}
	return b
}

// paintField is a block's colour, which is a field of one of its parts.
func (t *table) paintField(f field) (optional, ok bool) {
	if f.name != "Color" || f.typ < firstType {
		return false, false
	}
	text := t.text(f.typ)
	return text != hsvType, text == hsvType || text == "#14<"+hsvType+">"
}

func (t *table) painted(f field, c *Color) []byte {
	optional, ok := t.paintField(f)
	if !ok {
		return nil
	}
	if optional {
		return append([]byte{0}, c.bytes()...)
	}
	return c.bytes()
}

// Save writes a ship with its changes. r is the blueprint that was opened, or nil
// for a new ship.
func Save(r io.ReaderAt, size int64, e *Changes) (*Files, error) {
	if r == nil {
		return save(nil, e)
	}
	file, err := gridFile(r, size)
	if err != nil {
		return nil, err
	}
	return save(file, e)
}

func save(file []byte, e *Changes) (_ *Files, err error) {
	defer catch(&err)
	lib := blockLibrary()
	if file == nil {
		file = lib.Grid
	}
	types, data, err := contents(file)
	if err != nil {
		return nil, err
	}
	things, err := survey(types, data)
	if err != nil {
		return nil, err
	}
	if len(things) == 0 || things[0].depth != 0 {
		return nil, errUnsupported
	}

	// Blocks by their place in the first grid, which is the ship.
	var blocks []int
	for i, t := range things {
		if t.grid == 0 && t.depth == 1 {
			blocks = append(blocks, i)
		}
	}
	removed := make([]bool, len(blocks))
	for _, n := range e.Remove {
		if n < 0 || n >= len(blocks) {
			return nil, errChanges
		}
		removed[n] = true
	}
	changed := map[int]newBlock{}
	if len(e.Change)%6 != 0 || len(e.Add)%6 != 0 || len(e.Add)/6+len(blocks) > maxViewed {
		return nil, errChanges
	}
	for n := range slices.Chunk(e.Change, 6) {
		i := int(n[0])
		if n[0] != math.Trunc(n[0]) || i < 0 || i >= len(blocks) || removed[i] {
			return nil, errChanges
		}
		if changed[i], err = e.block(n); err != nil {
			return nil, err
		}
	}
	var added []newBlock
	for n := range slices.Chunk(e.Add, 6) {
		b, err := e.block(n)
		if err != nil {
			return nil, err
		}
		if n[0] != math.Trunc(n[0]) || n[0] < 0 || int(n[0]) >= len(e.Kinds) {
			return nil, errChanges
		}
		b.kind = e.Kinds[int(n[0])]
		added = append(added, b)
	}

	// Everything is numbered in the order it comes in, and the new blocks are at the
	// end of the first grid.
	now := make([]uint32, len(things))
	next, firstNew := uint32(0), uint32(0)
	ordinal, gone := -1, false
	for i, t := range things {
		if t.grid == 1 && firstNew == 0 {
			firstNew = next
			next += uint32(len(added))
		}
		if t.grid == 0 && t.depth == 1 {
			ordinal++
			gone = removed[ordinal]
		}
		if t.grid == 0 && t.depth > 0 && gone {
			now[i] = noObject
			continue
		}
		now[i] = next
		next++
	}
	if firstNew == 0 {
		firstNew = next
	}

	samples, err := newSamples(lib, types, data, things, added)
	if err != nil {
		return nil, err
	}
	pivot, err := choosePivot(types, data, things, blocks, removed, changed, added, samples)
	if err != nil {
		return nil, err
	}

	to := types.clone()
	current := -1
	size := len(data) + 4096
	for _, b := range added {
		size += len(samples[b.kind].record) + 64
	}
	// In one piece from the start: growing it would take more than twice as much memory.
	c := &copier{scan: scan{b: data}, src: types, dst: to, out: make([]byte, 0, min(size, maxDecoded))}
	seen := 0
	c.object = func(uint32, guid) uint32 {
		// Those of removed blocks are skipped, not seen.
		for now[seen] == noObject {
			seen++
		}
		seen++
		return now[seen-1]
	}
	c.refer = func(id uint32) uint32 {
		if int(id) >= len(now) {
			panic(errFormat)
		}
		return now[id]
	}
	c.block = func(c *copier, n int) bool {
		current = n
		return c.grid > 0 || !removed[n]
	}
	c.placed = func(c *copier, n int, b []byte) {
		if s, ok := changed[n]; ok && c.grid == 0 {
			copy(b[placeAt:], s.spot[:])
		}
	}
	c.replace = func(c *copier, owner string, f field) []byte {
		if c.grid > 0 {
			return nil
		}
		if c.depth == 1 {
			return gridField(owner, f, e.Name, pivot)
		}
		if s, ok := changed[current]; ok && c.depth == 2 && s.paint != nil {
			return to.painted(f, s.paint)
		}
		return nil
	}
	c.extra = func(c *copier, kept int) int {
		if c.grid > 0 {
			return 0
		}
		for i, b := range added {
			s := samples[b.kind]
			c.put(inOrder(kept + i)...)
			start := len(c.out)
			n := &copier{scan: scan{b: s.record}, src: s.types, dst: to, out: c.out, depth: 1}
			n.object = func(uint32, guid) uint32 { return firstNew + uint32(i) }
			if b.paint != nil {
				n.replace = func(_ *copier, _ string, f field) []byte { return to.painted(f, b.paint) }
			}
			id := to.byText[entityBuilder]
			n.value(s.types.byText[entityBuilder], id, 0, false)
			c.out = n.out
			copy(c.out[start+blockAt-16+placeAt:], b.spot[:])
		}
		return len(added)
	}
	if err := c.run(); err != nil {
		return nil, err
	}
	return finish(file, lib, to, c.out)
}

// finish packs the grid and writes the snapshot that belongs to it.
func finish(file []byte, lib *library, t *table, data []byte) (*Files, error) {
	if len(data) > maxDecoded {
		return nil, errTooLarge
	}
	things, err := survey(t, data)
	if err != nil {
		return nil, err
	}
	out := &Files{}
	for _, x := range things {
		if x.depth == 1 {
			out.Blocks++
		}
	}
	if out.Grid, err = withContents(file, t, data); err != nil {
		return nil, err
	}
	out.Snapshot, err = snapshot(lib.Snapshot, t, data, things)
	return out, err
}

// gridField has what changes in the grid itself.
func gridField(owner string, f field, name string, pivot *newPivot) []byte {
	switch {
	case strings.HasSuffix(owner, ".CubeGridObjectBuilder") && f.name == "DisplayName" && name != "":
		return putText([]byte{0}, name)
	case !strings.HasSuffix(owner, ".BuildingInfoComponentObjectBuilder") || pivot == nil:
		return nil
	case f.name == "PivotTransform":
		return pivot.spot[:]
	case f.name == "PivotBlock":
		return append([]byte{entityMarker}, pivot.def[:]...)
	}
	return nil
}

type newPivot struct {
	spot spot
	def  guid
}

// choosePivot finds the block that the ship is held by when it is placed. In all
// ships made by the game it has the exact place, turn and kind of one of the blocks.
// The one it has stays, unless that block was moved or removed.
func choosePivot(t *table, data []byte, things []thing, blocks []int, removed []bool, changed map[int]newBlock, added []newBlock, samples map[string]model) (*newPivot, error) {
	var old newPivot
	c := &copier{scan: scan{b: data}, src: t, dst: t}
	c.replace = func(c *copier, owner string, f field) []byte {
		if c.grid == 0 && c.depth == 1 && strings.HasSuffix(owner, ".BuildingInfoComponentObjectBuilder") {
			if f.name == "PivotTransform" {
				copy(old.spot[:], c.b[c.i:])
			}
		}
		return nil
	}
	if err := c.run(); err != nil {
		return nil, err
	}
	var all []newPivot
	add := func(s spot, def guid) {
		// Blocks of mods are left out, because their other ID is not known.
		if id, ok := parseGUID(blockLibrary().Pivots[def.String()]); ok {
			all = append(all, newPivot{s, id})
		}
	}
	for n, i := range blocks {
		if removed[n] {
			continue
		}
		s := spot(data[things[i].at+placeAt:])
		if c, ok := changed[n]; ok {
			s = c.spot
		} else if s == old.spot {
			return nil, nil
		}
		add(s, things[i].def)
	}
	for _, b := range added {
		add(b.spot, samples[b.kind].id())
	}
	if len(all) == 0 {
		return nil, ErrNoBlocks
	}
	low, high := all[0].spot.at(), all[0].spot.at()
	for _, p := range all {
		for i, v := range p.spot.at() {
			low[i], high[i] = min(low[i], v), max(high[i], v)
		}
	}
	away := func(p newPivot) (d float64) {
		for i, v := range p.spot.at() {
			d += (v - (low[i]+high[i])/2) * (v - (low[i]+high[i])/2)
		}
		return d
	}
	best := all[0]
	for _, p := range all {
		if away(p) < away(best) {
			best = p
		}
	}
	return &best, nil
}

// component is one of the things a block consists of. what is "" if the block has no
// values for it.
type component struct {
	key  guid
	what string
	name uint32
}

// eachPart calls f with the parts of a grid or block and with what is stored for
// each. record starts with the byte for null and its number.
func eachPart(t *table, record []byte, f func(p component, value []byte)) (err error) {
	defer catch(&err)
	c := &copier{scan: scan{b: record}, src: t, dst: t, depth: 1}
	c.take(5 + 17)
	if c.null() {
		return nil
	}
	for range c.u24() {
		p := component{key: guid(c.take(16))}
		start := c.i
		if c.take(1)[0] == 0 {
			id := c.u24()
			p.what, p.name = t.text(id), t.schema(id).name
		}
		c.i = start
		c.skip(anyType, 0)
		f(p, c.b[start:c.i])
	}
	return nil
}

func partsOf(t *table, record []byte) (parts []component, err error) {
	err = eachPart(t, record, func(p component, _ []byte) { parts = append(parts, p) })
	return parts, err
}

func sameParts(a, b []component) bool {
	return slices.EqualFunc(a, b, func(x, y component) bool { return x.key == y.key && x.what == y.what })
}

// snapshot writes the file that tells the game which parts each kind of block had
// when the blueprint was saved, so that it can update them later.
func snapshot(file []byte, t *table, data []byte, things []thing) ([]byte, error) {
	types, _, err := contents(file)
	if err != nil {
		return nil, err
	}
	var entries []byte
	seen := map[guid]bool{}
	for _, x := range things {
		if seen[x.def] {
			continue
		}
		seen[x.def] = true
		parts, err := partsOf(t, data[x.at-5:])
		if err != nil {
			return nil, err
		}
		entries = append(entries, x.def[:]...)
		entries = append(append(entries, 0, entityMarker), x.def[:]...)
		entries = putU24(append(entries, 0), uint32(len(parts)))
		for _, p := range parts {
			entries = append(entries, p.key[:]...)
		}
		entries = putU24(append(entries, 0), uint32(len(parts)))
		for _, p := range parts {
			if p.what == "" {
				entries = append(entries, null)
			} else {
				entries = putU24(append(entries, 0), types.adoptName(t, p.name))
			}
		}
	}
	out := putU24([]byte{0, 0}, uint32(len(seen)))
	out = append(out, entries...)
	if err := (&copier{scan: scan{b: out}, src: types, dst: types}).run(); err != nil {
		return nil, err
	}
	return withContents(file, types, out)
}

// model is a block that new ones are copied from.
type model struct {
	types  *table
	record []byte
}

func (m model) id() guid { return guid(m.record[6:22]) }

// newSamples finds one for each kind that is added. All blocks of a kind have to
// consist of the same parts, so if the ship has one with others, that is copied.
func newSamples(lib *library, t *table, data []byte, things []thing, added []newBlock) (map[string]model, error) {
	have := map[guid]thing{}
	for _, x := range things {
		if _, ok := have[x.def]; !ok && x.depth == 1 {
			have[x.def] = x
		}
	}
	samples := map[string]model{}
	for _, b := range added {
		if _, ok := samples[b.kind]; ok {
			continue
		}
		s, ok := lib.sample(b.kind)
		var old thing
		inShip := false
		if ok {
			old, inShip = have[s.id()]
		} else {
			// Newer than the library, or from a mod.
			for id, x := range have {
				if !inShip && b.kind != "" && blockNames()[id] == b.kind && !needsPartner(b.kind) {
					old, inShip = x, true
				}
			}
		}
		if inShip {
			theirs, err := partsOf(t, data[old.at-5:])
			if err != nil {
				return nil, err
			}
			if ok {
				ours, err := partsOf(s.types, s.record)
				if err != nil {
					return nil, err
				}
				ok = sameParts(ours, theirs)
			}
			if !ok {
				record, err := cleaned(t, t, data[old.at-5:], b.kind)
				if err != nil {
					return nil, err
				}
				s, ok = model{t, record}, true
			}
		}
		if !ok {
			return nil, fmt.Errorf("the planner cannot make a %s", b.kind)
		}
		samples[b.kind] = s
	}
	return samples, nil
}

// cleaned copies a block without what its owner did to it: cargo, damage, hotbars,
// its own name and links to other blocks.
func cleaned(from, to *table, record []byte, name string) (b []byte, err error) {
	defer catch(&err)
	one := binary.LittleEndian.AppendUint32(nil, math.Float32bits(1))
	c := &copier{scan: scan{b: record}, src: from, dst: to, depth: 1, tiles: true}
	c.refer = func(uint32) uint32 { return noObject }
	inside := 0
	c.object = func(uint32, guid) uint32 {
		if inside++; inside > 1 {
			// Parts that move are entities of their own.
			panic(fmt.Errorf("%w: %s has parts of its own", errFormat, name))
		}
		return 0
	}
	c.replace = func(c *copier, owner string, f field) []byte {
		switch f.name {
		case "BuildProgress", "HealthIntegrity":
			return one
		case "Generated", "EphemeralFirstItem", "IsLootGenerated", "WasSupplied", "WasPiloted":
			return []byte{0}
		case "Enabled":
			if strings.HasSuffix(owner, "BlockObjectBuilder") {
				return []byte{1}
			}
		case "PrepaidItems":
			return []byte{null}
		case "DamagedFractures", "SelectedBlocks":
			return []byte{0, 0, 0, 0}
		case "BroadcastCustomMessage":
			return []byte{0}
		case "Text", "CustomMessage":
			// What was written on a screen or sent by an antenna.
			return putText([]byte{0}, "")
		case "OverridePower", "CurrentAction":
			return to.empty(f.typ, f.flags)
		case "Items":
			// Batteries keep their power cells.
			if strings.HasSuffix(owner, ".InventoryObjectBuilder") && !strings.HasPrefix(name, "Battery") {
				return []byte{0, 0, 0, 0}
			}
		case "DisplayName":
			// The game's own names are in all languages.
			s := c.scan
			if !s.null() && strings.HasPrefix(s.text(), "{Loc:") {
				return nil
			}
			return putText([]byte{0}, name)
		}
		if to.typeIs(f.typ, hsvType) {
			return to.painted(f, &Color{0, 0, 0.6})
		}
		return nil
	}
	c.value(from.byText[entityBuilder], to.byText[entityBuilder], 0, false)
	spot := spotOf([3]float32{}, [4]float64{0, 0, 0, 1})
	copy(c.out[5+placeAt:], spot[:])
	return c.out, nil
}

func (t *table) typeIs(id uint32, text string) bool {
	return id >= firstType && (t.text(id) == text || t.text(id) == "#14<"+text+">")
}
