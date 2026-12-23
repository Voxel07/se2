package blueprint

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"slices"

	"github.com/andybalholm/brotli"
)

// Writing changes an existing blueprint, because a file also has a table of the
// types in it, and every block has data that is only partly understood. Both are
// kept as they are.

const (
	tableStart = 0x34
	rowSize    = 0x50
	// Between two blocks: the key of the next one, a zero and its object ID.
	gapSize = 16 + 1 + 4
	// Where a block's record has its position. The rotation follows.
	placeAt = 42
	// Where armor has its colour, build progress and health.
	paintAt = 129
)

var (
	// The grid's component after the list of blocks.
	boneStorage, _ = parseGUID("8c57db5e-f174-3607-04f1-46ff6fa94ea1")
	// The one that says which block the ship is held by when it is placed.
	buildingInfo, _ = parseGUID("01420fc4-5850-442e-8023-e73cd08e49c9")
	// From ArmorCubeLight50_LightArmorCubeBlockDefinition.def.
	pivotBlock, _ = parseGUID("e7f8da13-3742-4d19-bb83-5e8900e819a8")
)

// Record is one block as it is in the file.
type Record []byte

func (r Record) Name() string { return blockNames()[guid(r[1:17])] }

func (r Record) floats(at, n int) []float32 {
	f := make([]float32, n)
	for i := range f {
		f[i] = math.Float32frombits(binary.LittleEndian.Uint32(r[at+4*i:]))
	}
	return f
}

func (r Record) set(at int, f ...float32) {
	for i, v := range f {
		binary.LittleEndian.PutUint32(r[at+4*i:], math.Float32bits(v))
	}
}

// Position is in metres, in steps of 0.25.
func (r Record) Position() [3]float32 { return [3]float32(r.floats(placeAt, 3)) }

// Turn returns the rotation as x, y, z, w.
func (r Record) Turn() [4]float32 { return [4]float32(r.floats(placeAt+12, 4)) }

// At returns a copy of the block in another place.
func (r Record) At(pos [3]float32) Record {
	c := slices.Clone(r)
	c.set(placeAt, pos[:]...)
	return c
}

// Painted returns a copy in another colour. It works for armor only.
func (r Record) Painted(hue, saturation, value float32) (Record, error) {
	if len(r) < paintAt+24 || !slices.Equal(r.floats(paintAt+12, 3), []float32{1, 1, 1}) {
		return nil, fmt.Errorf("cannot paint %s", r.Name())
	}
	c := slices.Clone(r)
	c.set(paintAt, hue, saturation, value)
	return c, nil
}

// Grid is the content of a blueprint, split at its blocks.
type Grid struct {
	Blocks     []Record
	head, tail []byte
}

func gap(i int) []byte {
	b := make([]byte, gapSize)
	binary.LittleEndian.PutUint32(b[8:], uint32(i))
	binary.LittleEndian.PutUint32(b[17:], uint32(i+1)) // the grid itself is object 0
	return b
}

func splitGrid(b []byte) (*Grid, error) {
	var at []int
	for i := 0; ; {
		j := bytes.Index(b[i:], childTransform[:])
		if j < 0 {
			break
		}
		if i += j; i >= 21 && b[i-21] == entityMarker {
			at = append(at, i-21)
		}
		i += 16
	}
	if len(at) == 0 {
		return nil, ErrNoBlocks
	}
	last := at[len(at)-1]
	end := bytes.Index(b[last:], boneStorage[:])
	if end < 0 {
		return nil, errUnsupported
	}
	g := &Grid{head: b[:max(0, at[0]-gapSize)], tail: b[last+end:]}
	for i, from := range at {
		// This also refuses worlds, which have more than one grid.
		if from < gapSize || !bytes.Equal(b[from-gapSize:from], gap(i)) {
			return nil, errUnsupported
		}
		to := last + end
		if i+1 < len(at) {
			to = at[i+1] - gapSize
		}
		if to-from < placeAt+28 {
			return nil, errUnsupported
		}
		g.Blocks = append(g.Blocks, Record(b[from:to]))
	}
	if len(g.head) < 3 || g.count() != len(g.Blocks) {
		return nil, errUnsupported
	}
	return g, nil
}

// count reads the number of blocks, which stands in front of the first one.
func (g *Grid) count() int {
	n := g.head[len(g.head)-3:]
	return int(n[0]) | int(n[1])<<8 | int(n[2])<<16
}

func (g *Grid) join() ([]byte, error) {
	n := len(g.Blocks)
	if n == 0 || n >= 1<<24 {
		return nil, errors.New("wrong number of blocks")
	}
	b := slices.Clone(g.head)
	copy(b[len(b)-3:], []byte{byte(n), byte(n >> 8), byte(n >> 16)})
	for i, r := range g.Blocks {
		b = append(append(b, gap(i)...), r...)
	}
	return append(b, g.tail...), nil
}

// Replace swaps all blocks for others that have an armor cube at the zero point.
// Groups and the pilot's hotbar refer to some
// blocks; each of those needs one of the same kind to take its place.
func (g *Grid) Replace(blocks []Record) error {
	// The file ends with the objects that something refers to. The first is the
	// grid itself, so it is not among them. The number is at the start, too.
	const list, item = 5, 5
	if len(g.head) < list+4 {
		return errUnsupported
	}
	n := int(g.head[list+1]) - 1
	from := len(g.tail) - n*item
	if n < 0 || from < 0 {
		return errUnsupported
	}
	g.tail = slices.Clone(g.tail)
	used := map[int]bool{}
	for i := range n {
		ref := g.tail[from+i*item:]
		old := int(binary.LittleEndian.Uint32(ref[1:])) - 1 // the grid is object 0
		if ref[0] != entityMarker || old < 0 || old >= len(g.Blocks) {
			return errUnsupported
		}
		name := g.Blocks[old].Name()
		now := slices.IndexFunc(blocks, func(r Record) bool { return r.Name() == name })
		for now >= 0 && used[now] {
			next := slices.IndexFunc(blocks[now+1:], func(r Record) bool { return r.Name() == name })
			if next < 0 {
				now = -1
				break
			}
			now += next + 1
		}
		if now < 0 {
			return fmt.Errorf("groups or the hotbar need one more %s", name)
		}
		used[now] = true
		binary.LittleEndian.PutUint32(ref[1:], uint32(now+1))
	}
	g.Blocks = blocks
	return g.setPivot()
}

// Edit returns a copy of a blueprint's grid file with changed blocks.
func Edit(file []byte, change func(*Grid) error) ([]byte, error) {
	if len(file) < tableStart || string(file[:4]) != "VR3B" {
		return nil, errors.New("not a Space Engineers 2 grid file")
	}
	n := int(binary.LittleEndian.Uint32(file[0x30:]))
	if n < 1 || n > 64 || len(file) < tableStart+n*rowSize {
		return nil, errUnsupported
	}
	for i := range n {
		row := tableStart + i*rowSize
		old, err := unpackEntry(file, row)
		if err != nil {
			return nil, err
		}
		if !bytes.Contains(old, childTransform[:]) {
			continue
		}
		g, err := splitGrid(old)
		if err != nil {
			return nil, err
		}
		if err := change(g); err != nil {
			return nil, err
		}
		b, err := g.join()
		if err != nil {
			return nil, err
		}
		return replaceEntry(file, row, b)
	}
	return nil, ErrNoBlocks
}

// entry returns where the data of a table row is.
func entry(file []byte, row int) (from, to int, err error) {
	offset, size := binary.LittleEndian.Uint64(file[row:]), binary.LittleEndian.Uint64(file[row+16:])
	if offset > uint64(len(file)) || size > uint64(len(file))-offset {
		return 0, 0, errCutOff
	}
	return int(offset), int(offset + size), nil
}

func unpackEntry(file []byte, row int) ([]byte, error) {
	want := binary.LittleEndian.Uint64(file[row+24:])
	if want > maxDecoded {
		return nil, errTooLarge
	}
	from, to, err := entry(file, row)
	if err != nil {
		return nil, err
	}
	if checksum(file[from:to]) != binary.LittleEndian.Uint64(file[row+8:]) {
		return nil, errors.New("the file is damaged")
	}
	b, r := make([]byte, want), brotli.NewReader(bytes.NewReader(file[from:to]))
	_, err = io.ReadFull(r, b)
	if err == io.EOF || err == io.ErrUnexpectedEOF {
		return nil, errCutOff
	}
	if err == nil {
		// There must be nothing after it.
		_, err = io.ReadFull(r, make([]byte, 1))
		if err == io.EOF {
			return b, nil
		}
	}
	if err != nil {
		return nil, fmt.Errorf("could not decompress the grid data: %w", err)
	}
	return nil, errCutOff
}

// replaceEntry swaps the data of one table row and moves what comes after it.
func replaceEntry(file []byte, row int, data []byte) ([]byte, error) {
	var z bytes.Buffer
	w := brotli.NewWriter(&z)
	if _, err := w.Write(data); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	from, to, err := entry(file, row)
	if err != nil {
		return nil, err
	}
	out := slices.Concat(file[:from], z.Bytes(), file[to:])

	// The list of the game's parts has a row of its own in front of the table.
	const parts = 0x10
	rows := []int{parts}
	for i := range int(binary.LittleEndian.Uint32(file[0x30:])) {
		rows = append(rows, tableStart+i*rowSize)
	}
	first := len(out)
	for _, r := range rows {
		offset := int(binary.LittleEndian.Uint64(file[r:]))
		if offset < tableStart || offset > len(file) {
			return nil, errCutOff
		}
		if offset >= to {
			offset += z.Len() - (to - from)
			binary.LittleEndian.PutUint64(out[r:], uint64(offset))
		}
		first = min(first, offset)
	}
	binary.LittleEndian.PutUint64(out[row+8:], checksum(z.Bytes()))
	binary.LittleEndian.PutUint64(out[row+16:], uint64(z.Len()))
	binary.LittleEndian.PutUint64(out[row+24:], uint64(len(data)))

	// The header's own checksum is taken with zeros in its place.
	clear(out[8:16])
	binary.LittleEndian.PutUint64(out[8:], checksum(out[:first]))
	return out, nil
}

// checksum is XXH64 with the file's first four bytes, "VR3B", as the seed.
func checksum(b []byte) uint64 {
	const (
		p1   = 0x9E3779B185EBCA87
		p2   = 0xC2B2AE3D27D4EB4F
		p3   = 0x165667B19E3779F9
		p4   = 0x85EBCA77C2B2AE63
		p5   = 0x27D4EB2F165667C5
		seed = 0x42335256
	)
	round := func(sum, v uint64) uint64 { return bits.RotateLeft64(sum+v*p2, 31) * p1 }
	u64 := binary.LittleEndian.Uint64
	size := uint64(len(b))
	h := uint64(seed)
	if len(b) < 32 {
		h += p5
	} else {
		s := h
		v := [4]uint64{s + p1, s + p2, s, s}
		v[0] += p2
		v[3] -= p1
		for ; len(b) >= 32; b = b[32:] {
			for i := range v {
				v[i] = round(v[i], u64(b[8*i:]))
			}
		}
		h = bits.RotateLeft64(v[0], 1) + bits.RotateLeft64(v[1], 7) + bits.RotateLeft64(v[2], 12) + bits.RotateLeft64(v[3], 18)
		for _, x := range v {
			h = (h^round(0, x))*p1 + p4
		}
	}
	h += size
	for ; len(b) >= 8; b = b[8:] {
		h = bits.RotateLeft64(h^round(0, u64(b)), 27)*p1 + p4
	}
	if len(b) >= 4 {
		h = bits.RotateLeft64(h^uint64(binary.LittleEndian.Uint32(b))*p1, 23)*p2 + p3
		b = b[4:]
	}
	for _, c := range b {
		h = bits.RotateLeft64(h^uint64(c)*p5, 11) * p1
	}
	h = (h ^ h>>33) * p2
	h = (h ^ h>>29) * p3
	return h ^ h>>32
}
