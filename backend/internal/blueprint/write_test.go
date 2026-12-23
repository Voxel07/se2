package blueprint

import (
	"bytes"
	"encoding/binary"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func idOf(name string) guid {
	for g, n := range blockNames() {
		if n == name {
			return g
		}
	}
	return guid{}
}

func record(name string, x float32) Record {
	r := make(Record, 200)
	r[0] = entityMarker
	id := idOf(name)
	copy(r[1:], id[:])
	copy(r[21:], childTransform[:])
	r.set(placeAt, x, 0, 0, 0, 0, 0, 1)
	r.set(paintAt, 0.1, 0.2, 0.3, 1, 1, 1)
	return r
}

// blueprintFile makes a file like the game's, in which the second block is in a
// group, so that the lists at both ends refer to it.
func blueprintFile(t *testing.T, blocks int) []byte {
	t.Helper()
	g := &Grid{head: []byte{0, 1, 0, 0, 0}}
	g.head = append(g.head, 0, 2, 0, 0, entityMarker, 0, 0, 0, 0, entityMarker, 1, 0, 0, 0)
	g.head = append(g.head, 0, 2, 0, 0, 0, 0, 0, 0, entityMarker)
	g.head = append(g.head, "the grid"...)
	g.head = append(g.head, 0, 0, 0, 0)
	g.tail = slices.Concat(boneStorage[:], buildingInfo[:], make([]byte, 5+12+28), []byte{entityMarker}, make([]byte, 16),
		[]byte("the end"), []byte{entityMarker, 2, 0, 0, 0})
	for i := range blocks {
		r := record(lightCube, float32(i)/2)
		g.Blocks = append(g.Blocks, r)
	}
	b, err := g.join()
	if err != nil {
		t.Fatal(err)
	}
	return sealed(container([]byte("types"), b))
}

// sealed adds the checksums and the row for the game's parts to a container.
func sealed(file []byte) []byte {
	end := uint64(len(file))
	file = append(file, "parts"...)
	binary.LittleEndian.PutUint64(file[0x10:], end)
	n := int(binary.LittleEndian.Uint32(file[0x30:]))
	for row := tableStart; row < tableStart+n*rowSize; row += rowSize {
		from, to, _ := entry(file, row)
		binary.LittleEndian.PutUint64(file[row+8:], checksum(file[from:to]))
	}
	return file
}

func edit(t *testing.T, file []byte, change func(*Grid) error) []byte {
	t.Helper()
	out, err := Edit(file, change)
	if err != nil {
		t.Fatal(err)
	}
	head := slices.Clone(out[:tableStart+2*rowSize])
	clear(head[8:16])
	if checksum(head) != binary.LittleEndian.Uint64(out[8:]) {
		t.Error("wrong checksum of the header")
	}
	if at := binary.LittleEndian.Uint64(out[0x10:]); string(out[at:]) != "parts" {
		t.Error("the row for the game's parts was not moved")
	}
	return out
}

func gridOf(t *testing.T, file []byte) []byte {
	t.Helper()
	b, err := unpackEntry(file, tableStart+rowSize)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestChecksum(t *testing.T) {
	// From a file saved by the game: its list of parts, compressed.
	parts := []byte("\x1b\x6b\x00\x00\x84\xa0\xb9\xdd\x60\x69\x21\x1b\xb2\xc1\x52\xec\x13\xec\x1f\x1e\x31\xcc\xe2\x0c" +
		"\xc2\x06\x9c\x04\x4a\xe1\x00\x38\xc3\x20\xb7\x73\x61\xa9\xd5\xb0\x0b\x43\xda\xd4\x23\x00\x6f\x60\xc1\xe1" +
		"\xf7\x9a\xd2\xb0\xea\x3e\x8f\xe9\xb6\x4a\x41\x8a\xfe\xd4\x85\x4b\x02")
	if got := checksum(parts); got != 0x4642a6f4791981de {
		t.Fatalf("%x", got)
	}
}

func TestEditKeepsGrid(t *testing.T) {
	file := blueprintFile(t, 300)
	out := edit(t, file, func(*Grid) error { return nil })
	if !bytes.Equal(gridOf(t, file), gridOf(t, out)) {
		t.Fatal("the grid changed")
	}
}

func TestEditAddsBlocks(t *testing.T) {
	file := blueprintFile(t, 255) // one more needs a second byte
	out := edit(t, file, func(g *Grid) error {
		red, err := g.Blocks[0].Painted(0, 1, 1)
		if err != nil {
			return err
		}
		g.Blocks = append(g.Blocks, red.At([3]float32{0, 2.5, -1}))
		return nil
	})
	r, err := parseBytes("a.vrb", out)
	if err != nil || r.Total != 256 || r.Blocks[0].Name != lightCube {
		t.Fatalf("%+v %v", r, err)
	}
	edit(t, out, func(g *Grid) error {
		last := g.Blocks[255]
		if last.Position() != [3]float32{0, 2.5, -1} || last.Turn() != [4]float32{0, 0, 0, 1} {
			t.Error("wrong place", last.Position(), last.Turn())
		}
		if !slices.Equal(last.floats(paintAt, 6), []float32{0, 1, 1, 1, 1, 1}) || g.Blocks[0].floats(paintAt, 1)[0] != 0.1 {
			t.Error("wrong colour")
		}
		return nil
	})
}

func TestReplace(t *testing.T) {
	const other = "Light Armor Slope 0.5 m"
	out := edit(t, blueprintFile(t, 3), func(g *Grid) error {
		return g.Replace([]Record{record(other, 1), record(other, 2), record(lightCube, 0), record(other, 3)})
	})
	b := gridOf(t, out)
	if !bytes.HasSuffix(b, []byte{'e', 'n', 'd', entityMarker, 3, 0, 0, 0}) {
		t.Errorf("the group does not refer to the new cube: %v", b[len(b)-8:])
	}
	at := bytes.Index(b, buildingInfo[:])
	if want := slices.Concat([]byte{0, 0, 0x80, 0x3f, entityMarker}, pivotBlock[:]); !bytes.Equal(b[at+57:at+78], want) {
		t.Errorf("wrong pivot: %x", b[at:at+78])
	}
	if _, err := Edit(blueprintFile(t, 3), func(g *Grid) error { return g.Replace([]Record{record(other, 0)}) }); err == nil {
		t.Error("a group lost its block")
	}
}

func TestEditRefuses(t *testing.T) {
	good := blueprintFile(t, 2)
	same := func(*Grid) error { return nil }
	damaged := slices.Clone(good)
	from, _, _ := entry(good, tableStart+rowSize)
	damaged[from+5] ^= 1
	far := slices.Clone(good)
	binary.LittleEndian.PutUint64(far[tableStart:], 1<<63)
	for name, file := range map[string][]byte{
		"empty": nil, "text": []byte("hello"), "cut off": good[:100], "damaged": damaged, "offset": far,
	} {
		if _, err := Edit(file, same); err == nil {
			t.Error(name, "was accepted")
		}
	}
	if _, err := Edit(good, func(g *Grid) error { g.Blocks = nil; return nil }); err == nil {
		t.Error("a grid without blocks was written")
	}
}

// All files the game ships must have the checksums that are expected here, and be
// the same after they are written again.
func TestRewriteShippedWorlds(t *testing.T) {
	dir := os.Getenv("SE2_GAME_DIR")
	if dir == "" {
		t.Skip("SE2_GAME_DIR is not set")
	}
	files := 0
	err := filepath.WalkDir(filepath.Join(dir, "GameData", "Vanilla", "Worlds"), func(p string, e fs.DirEntry, err error) error {
		if err != nil || e.Name() != "savegame.vrb" {
			return err
		}
		files++
		t.Run(filepath.Base(filepath.Dir(p)), func(t *testing.T) {
			t.Parallel()
			file, err := os.ReadFile(p)
			if err != nil {
				t.Fatal(err)
			}
			const row = tableStart + rowSize
			old, err := unpackEntry(file, row)
			if err != nil {
				t.Fatal(err)
			}
			out, err := replaceEntry(file, row, old)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(old, gridOf(t, out)) {
				t.Error("the data changed")
			}
			if a, err := unpackEntry(file, tableStart); err != nil {
				t.Error(err)
			} else if b, err := unpackEntry(out, tableStart); err != nil || !bytes.Equal(a, b) {
				t.Error("the type table changed", err)
			}
			// Rewriting the original's own bytes must give its own header.
			first, _, _ := entry(file, row)
			head := slices.Clone(file[:first])
			clear(head[8:16])
			if checksum(head) != binary.LittleEndian.Uint64(file[8:]) {
				t.Error("the header has another checksum")
			}
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if files == 0 {
		t.Fatal("no worlds found")
	}
}
