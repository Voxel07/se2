package blueprint

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/andybalholm/brotli"
)

// The library has one clean block of every kind, and an empty ship. Its blocks are
// copied into ships, because what a block consists of is not known otherwise.
// cmd/genlibrary makes it.

//go:embed library.br
var libraryFile []byte

type library struct {
	// Grid is a blueprint file without blocks, Snapshot what belongs to it.
	Grid, Snapshot []byte
	// Types describe the blocks.
	Types  []byte
	Blocks map[string][]byte
	// Pivots has the ID that a grid's pivot uses, by the ID of the block. This is
	// not the block's own, but that of the CubeBlockDefinition among its parts.
	Pivots map[string]string
	// Later are the blocks that only a newer version of the game has.
	Later []string
	// Version is that of the game that saved the empty ship.
	Version version

	types *table
}

var blockLibrary = sync.OnceValue(func() *library {
	l := &library{}
	b, err := io.ReadAll(brotli.NewReader(bytes.NewReader(libraryFile)))
	if err == nil {
		err = json.Unmarshal(b, l)
	}
	if err == nil {
		l.types, err = readTable(l.Types)
	}
	if err != nil {
		panic(err)
	}
	return l
})

func (l *library) sample(kind string) (model, bool) {
	b, ok := l.Blocks[kind]
	return model{l.types, b}, ok
}

// Placeable lists the blocks that can be added to a ship.
func Placeable() []string { return slices.Sorted(maps.Keys(blockLibrary().Blocks)) }

// Later lists those of them that only a newer version of the game has, such as the Playtest.
func Later() []string { return blockLibrary().Later }

// needsPartner tells which blocks are useless alone: the game keeps what turns or
// slides on them as a second grid.
func needsPartner(name string) bool {
	for _, s := range []string{"Rotor", "Piston", "Hinge", "Wheel Suspension"} {
		if strings.HasPrefix(name, s) {
			return true
		}
	}
	return false
}

// Kinds is what the game's definitions say about its blocks.
type Kinds struct {
	// Parts has the IDs of what each block consists of, by its own ID.
	Parts map[string][]string
	// Pivots is that of the library.
	Pivots map[string]string
	// Starts has the type of the values that a part of a new block starts with, by the
	// ID of the part, or "" if it has none.
	Starts map[string]string
	// Later has the IDs of the blocks that only a newer version of the game has.
	Later []string
}

// MakeLibrary collects one block of every kind from blueprints and worlds. base is a
// player's blueprint, whose snapshot is used, too. Blocks that no file has are made
// from another one with the same parts, or put together from what the game gives a new one.
func MakeLibrary(base, baseSnapshot, baseInfo []byte, files [][]byte, kinds *Kinds) ([]byte, []string, error) {
	parts := kinds.Parts
	types, data, err := contents(base)
	if err != nil {
		return nil, nil, err
	}
	l := &library{types: types.clone(), Blocks: map[string][]byte{}, Pivots: kinds.Pivots}
	if l.Version, err = readVersion(baseInfo); err != nil {
		return nil, nil, err
	}
	type found struct {
		record []byte
		count  int
		fits   bool
	}
	samples := map[string]map[string]*found{}
	for _, file := range append([][]byte{base}, files...) {
		t, d, err := contents(file)
		if err != nil || t.text(firstType) != types.text(firstType) {
			continue
		}
		things, err := survey(t, d)
		if err != nil {
			continue // worlds can have more than one tree of things
		}
		for _, x := range things {
			name := blockNames()[x.def]
			if parts[x.def.String()] == nil || needsPartner(name) || x.at < 5 || x.at+placeAt+28 > len(d) {
				continue
			}
			record, err := cleaned(t, l.types, d[x.at-5:], name)
			if err != nil {
				continue
			}
			f := samples[name][string(record)]
			if f == nil {
				p, err := partsOf(l.types, record)
				if err != nil {
					return nil, nil, err
				}
				f = &found{record: record, fits: setOf(keysOf(p)) == setOf(parts[x.def.String()])}
				if samples[name] == nil {
					samples[name] = map[string]*found{}
				}
				samples[name][string(record)] = f
			}
			f.count++
		}
	}
	// What most blocks of a kind have is what the game gives a new one.
	for name, list := range samples {
		var best *found
		for _, key := range slices.Sorted(maps.Keys(list)) {
			f := list[key]
			if best == nil || f.fits && !best.fits || f.fits == best.fits && f.count > best.count {
				best = f
			}
		}
		l.Blocks[name] = best.record
	}
	made := slices.Sorted(maps.Keys(l.Blocks))
	values, ofType := map[string][]byte{}, map[string][]byte{}
	for _, name := range made {
		if err := eachPart(l.types, l.Blocks[name], func(p component, value []byte) {
			if values[p.key.String()] == nil {
				values[p.key.String()] = value
			}
			// The shortest is the emptiest.
			if v := ofType[p.what]; v == nil || len(value) < len(v) || len(value) == len(v) && bytes.Compare(value, v) < 0 {
				ofType[p.what] = value
			}
		}); err != nil {
			return nil, nil, err
		}
	}
	// What no block of any file has starts like in a new block.
	for key, what := range kinds.Starts {
		if values[key] != nil {
			continue
		}
		if what == "" {
			values[key] = []byte{null}
		} else if ofType[what] != nil {
			values[key] = ofType[what]
		}
	}
	var missing []string
	for _, id := range slices.Sorted(maps.Keys(parts)) {
		id, _ := parseGUID(id)
		name, wanted := blockNames()[id], parts[id.String()]
		if l.Blocks[name] != nil || needsPartner(name) {
			continue
		}
		like, shared := "", -1
		for _, o := range made {
			p, err := partsOf(l.types, l.Blocks[o])
			if err != nil {
				return nil, nil, err
			}
			same := 0
			for same < min(len(o), len(name)) && o[same] == name[same] {
				same++
			}
			if setOf(keysOf(p)) == setOf(wanted) && same > shared {
				like, shared = o, same
			}
		}
		record := bytes.Clone(l.Blocks[like])
		if like == "" {
			// Put together from the parts of several blocks.
			record = append([]byte{0, 0, 0, 0, 0, entityMarker}, id[:]...)
			record = putU24(append(record, 0), uint32(len(wanted)))
			for i, key := range wanted {
				g, _ := parseGUID(key)
				if values[key] == nil || i == 0 && g != childTransform {
					record = nil
					break
				}
				record = append(append(record, g[:]...), values[key]...)
			}
			if record == nil {
				missing = append(missing, name)
				continue
			}
			// The name most blocks have. The game drops a block without one, and only its
			// log says so.
			record = append(record, putText([]byte{0}, "Root Entity")...)
		}
		copy(record[6:], id[:])
		if l.Blocks[name], err = named(l.types, record, name); err != nil {
			return nil, nil, err
		}
	}
	l.Types = l.types.bytes()
	for _, id := range kinds.Later {
		id, _ := parseGUID(id)
		if name := blockNames()[id]; l.Blocks[name] != nil {
			l.Later = append(l.Later, name)
		}
	}
	slices.Sort(l.Later)

	// The empty ship is the base without its blocks and without what its owner did.
	c := &copier{scan: scan{b: data}, src: types, dst: types}
	c.object = func(uint32, guid) uint32 { return 0 }
	c.refer = func(id uint32) uint32 {
		if id == 0 {
			return 0
		}
		return noObject
	}
	c.block = func(*copier, int) bool { return false }
	c.replace = func(_ *copier, owner string, f field) []byte {
		if f.name == "Groups" {
			return []byte{0, 0, 0, 0}
		}
		if f.name == "SymmetryPlanes" {
			return bytes.Repeat([]byte{0xff, 0xff, 0xff, 0x7f}, 3) // none
		}
		return gridField(owner, f, "Ship", nil)
	}
	if err := c.run(); err != nil {
		return nil, nil, err
	}
	if c.grid != 1 {
		return nil, nil, errors.New("the base has more than one grid")
	}
	if l.Grid, err = withContents(base, types, c.out); err != nil {
		return nil, nil, err
	}
	empty := []byte{0, 0, 0, 0, 0}
	if t, _, err := contents(baseSnapshot); err != nil {
		return nil, nil, err
	} else if l.Snapshot, err = withContents(baseSnapshot, t, empty); err != nil {
		return nil, nil, err
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, nil, err
	}
	var z bytes.Buffer
	w := brotli.NewWriterLevel(&z, brotli.BestCompression)
	if _, err := w.Write(b); err != nil {
		return nil, nil, err
	}
	if err := w.Close(); err != nil {
		return nil, nil, err
	}
	return z.Bytes(), missing, nil
}

// named gives a block the name of its kind.
func named(t *table, record []byte, name string) (b []byte, err error) {
	defer catch(&err)
	c := &copier{scan: scan{b: record}, src: t, dst: t, depth: 1}
	c.replace = func(_ *copier, _ string, f field) []byte {
		if f.name == "DisplayName" {
			return putText([]byte{0}, name)
		}
		return nil
	}
	c.value(t.byText[entityBuilder], t.byText[entityBuilder], 0, false)
	return c.out, nil
}

func keysOf(parts []component) []string {
	keys := make([]string, len(parts))
	for i, p := range parts {
		keys[i] = p.key.String()
	}
	return keys
}

func setOf(keys []string) string {
	keys = slices.Clone(keys)
	slices.Sort(keys)
	return strings.Join(slices.Compact(keys), " ")
}

func (g guid) String() string {
	return fmt.Sprintf("%02x%02x%02x%02x-%02x%02x-%02x%02x-%x-%x", g[3], g[2], g[1], g[0], g[5], g[4], g[7], g[6], g[8:10], g[10:])
}
