package gamefiles

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestNormal(t *testing.T) {
	// From flat parts of Battery150.vrm, whose triangles show the direction.
	for packed, want := range map[uint32]Vec{
		0x3fff3fff: {0, 0, 1}, 0x3fffbfff: {0, 0, -1}, 0x0000bfff: {0, 1, 0}, 0x7fff3fff: {0, -1, 0},
		0x3fff8000: {1, 0, 0}, 0x3fff7fff: {-1, 0, 0}, 0x12be3fff: {0, 0.7071, 0.7071}, 0x6d40bfff: {0, -0.7071, -0.7071},
	} {
		if got := normal(packed); got.add(want.scale(-1)).length() > 0.001 {
			t.Errorf("%08x is %v, not %v", packed, got, want)
		}
	}
}

func TestHalf(t *testing.T) {
	for bits, want := range map[uint16]float32{0: 0, 0x3c00: 1, 0xb000: -0.125, 0x3d00: 1.25, 1: 1.0 / (1 << 24)} {
		if got := half(bits); got != want {
			t.Errorf("%04x is %v, not %v", bits, got, want)
		}
	}
}

func TestTrianglesOfHollowOutline(t *testing.T) {
	// An L, whose inner corner must stay free.
	loop := []Vec{{0, 0, 0}, {2, 0, 0}, {2, 1, 0}, {1, 1, 0}, {1, 2, 0}, {0, 2, 0}}
	var area float32
	for _, c := range triangles(loop, Vec{0, 0, 1}) {
		a := loop[c[0]].scale(-1)
		part := loop[c[1]].add(a).cross(loop[c[2]].add(a))[2] / 2
		if part <= 0 {
			t.Error("a triangle faces the wrong way", c)
		}
		area += part
	}
	if area != 3 {
		t.Errorf("the area is %v, not 3", area)
	}
}

func TestGLB(t *testing.T) {
	m := Mesh{Points: []Vec{{0, 0, 0}, {1, 0, 0}, {0, 1, 0}}, Normals: []Vec{{0, 0, 1}, {0, 0, 1}, {0, 0, 1}}, Parts: []Part{{"glass", []uint32{0, 1, 2}}}}
	b := m.GLB(map[string]Look{"glass": {Color: [4]float32{1, 1, 1, 0.5}}})
	n := binary.LittleEndian.Uint32(b[12:])
	if !bytes.HasPrefix(b, []byte("glTF\x02\x00\x00\x00")) || int(binary.LittleEndian.Uint32(b[8:])) != len(b) || n%4 != 0 {
		t.Fatalf("bad header: % x", b[:20])
	}
	var head struct{ Buffers []struct{ ByteLength int } }
	if err := json.Unmarshal(b[20:20+n], &head); err != nil {
		t.Fatal(err)
	}
	if want := 3*12*2 + 3*4; head.Buffers[0].ByteLength != want || len(b) != 28+int(n)+want {
		t.Errorf("the data has %d bytes, not %d", head.Buffers[0].ByteLength, want)
	}
}

func TestPorts(t *testing.T) {
	// Marks as in ConveyorCurve50, ConveyorCurve200 and ConveyorTJunction250.
	const mark = `{"Value": {"Type": "29d45e5b-2ddf-4ba5-9031-885260550947", "Scale": {"X": %v}, "Transform": {"Transform": {"Position": {"X": %v, "Y": %v, "Z": %v}, "Orientation": {"X": %v, "Y": %v, "Z": 0, "W": %v}}}}}`
	top := fmt.Sprintf(mark, 0.5, 0.125, 0.35682562, 0.125, 0.70710677, 0, 0.70710677)
	front := fmt.Sprintf(mark, 1.5, 0.125, -0.125, -0.875, 0, 0, 1)
	back := fmt.Sprintf(mark, 1.5, 0.125, 0.125, 1.3554631, 0, 1, -4.371139e-08)
	want := []Port{{4, [2]Spot{{0, 1, 0}, {1, 1, 1}}}, {0, [2]Spot{{-2, -3, -3}, {3, 2, -3}}}, {1, [2]Spot{{-2, -2, 5}, {3, 3, 5}}}}
	list := "[" + top + "," + front + "," + back + `, {"Value": {"Type": "light"}}]`
	for _, dummies := range []string{list, `{"$DeltaEncoded": true, "Changed": ` + list + `}`} {
		d := &Def{Raw: []byte(`{"$Value": {"Dummies": ` + dummies + `}}`)}
		if got := d.Ports(); !slices.Equal(got, want) {
			t.Errorf("got %v, not %v", got, want)
		}
	}
}

// A model that is inside out looks hollow in the view. Its volume is negative then.
func TestModelsFaceOutward(t *testing.T) {
	game := os.Getenv("SE2_GAME_DIR")
	if game == "" {
		t.Skip("SE2_GAME_DIR is not set")
	}
	var battery string
	_ = filepath.WalkDir(Content(game), func(path string, _ fs.DirEntry, _ error) error {
		if filepath.Base(path) == "Battery150.vrm" {
			battery = path
			return fs.SkipAll
		}
		return nil
	})
	levels, err := Meshes(battery)
	if err != nil {
		t.Fatal(err)
	}
	m, volume := levels[0], float32(0)
	for _, p := range m.Parts {
		for i := 0; i < len(p.Indices); i += 3 {
			a, b, c := m.Points[p.Indices[i]], m.Points[p.Indices[i+1]], m.Points[p.Indices[i+2]]
			volume += a.dot(b.cross(c)) / 6
		}
	}
	if volume < 2 || volume > 1.5*1.5*1.5 {
		t.Errorf("the battery has a volume of %v m³", volume)
	}
}

// Every armor block of the game has to be closed, and flat plates have to be where
// their outline is, which checks how curved ones are turned.
func TestArmorOfTheGame(t *testing.T) {
	game := os.Getenv("SE2_GAME_DIR")
	if game == "" {
		t.Skip("SE2_GAME_DIR is not set")
	}
	content := Content(game)
	paths, err := Paths(content)
	if err != nil {
		t.Fatal(err)
	}
	find := func(id string) string { return filepath.Join(content, paths[id]) }
	blocks, plates := 0, 0
	filepath.WalkDir(filepath.Join(content, "Armors"), func(p string, _ fs.DirEntry, err error) error {
		if err != nil || filepath.Ext(p) != ".armblock" {
			return err
		}
		m, err := Armor(p, find)
		if err != nil {
			t.Log(err) // some files are leftovers that no block uses
			return nil
		}
		blocks++
		lo, hi := m.Bounds()
		size := hi.add(lo.scale(-1))
		var volume float64
		for i, ix := 0, m.Parts[0].Indices; i < len(ix); i += 3 {
			volume += float64(m.Points[ix[i]].dot(m.Points[ix[i+1]].cross(m.Points[ix[i+2]]))) / 6
		}
		if part := volume / float64(size[0]*size[1]*size[2]); part < 0.16 || part > 1.0001 {
			t.Errorf("%s fills %.3f of its box", filepath.Base(p), part)
		}
		list, _ := readSides(p)
		for _, s := range list {
			loop := s.polygon()
			if loop == nil {
				continue
			}
			points, _, _, err := readPlate(find(s.mesh), s.from)
			if err != nil {
				continue
			}
			plates++
			a, b := (&Mesh{Points: loop}).Bounds()
			for i, q := range points {
				points[i] = s.place(q)
			}
			c, d := (&Mesh{Points: points}).Bounds()
			if off := math.Max(float64(a.scale(armorUnit).add(c.scale(-1)).length()), float64(b.scale(armorUnit).add(d.scale(-1)).length())); off > 0.01 {
				t.Errorf("a plate of %s is %.2f m off", filepath.Base(p), off)
			}
		}
		return nil
	})
	if blocks < 70 || plates < 300 {
		t.Errorf("only %d blocks and %d plates", blocks, plates)
	}
	t.Log(blocks, "blocks and", plates, "flat plates")
}
