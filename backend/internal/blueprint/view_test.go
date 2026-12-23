package blueprint

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func viewBytes(t *testing.T, name string, data []byte) (*View, error) {
	t.Helper()
	return ParseView(t.Context(), name, bytes.NewReader(data), int64(len(data)))
}

// standing is a block with a place and, if there is one, paint.
func standing(t *testing.T, def string, at [3]float32, q [4]float32, paint *Color) []byte {
	b := append(entity(t, def), 0, 0, 0, 0, 0)
	b, _ = binary.Append(b, binary.LittleEndian, at)
	b, _ = binary.Append(b, binary.LittleEndian, q)
	b = append(b, make([]byte, 76)...)
	if paint != nil {
		b, _ = binary.Append(b, binary.LittleEndian, *paint)
		b, _ = binary.Append(b, binary.LittleEndian, [3]float32{1, 1, 1})
	}
	return append(b, make([]byte, 30)...)
}

func TestViewKeepsPlaces(t *testing.T) {
	half := float32(math.Sqrt(0.5))
	grid := slices.Concat(
		standing(t, battery150, [3]float32{0.25, -1, 2.5}, [4]float32{0, 0, 0, 1}, &Color{0, 0.5, 1}),
		// The next block's paint is not this one's.
		standing(t, modded, [3]float32{0, 0, 0}, [4]float32{0, half, 0, half}, nil),
		// Turned the same way as the one before, in other numbers.
		standing(t, battery150, [3]float32{1, 0, 0}, [4]float32{0, -half, 0, -half}, &Color{1.0 / 3, 1, 1}),
		standing(t, battery150, [3]float32{float32(math.NaN()), 0, 0}, [4]float32{0, 0, 0, 1}, nil),
	)
	v, err := viewBytes(t, "a.vrb", container([]byte("types"), grid))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(v.Kinds, []string{"Battery 1.5 m", ""}) || !slices.Equal(v.Colors, []string{"#ff8080", "#00ff00"}) {
		t.Error(v.Kinds, v.Colors)
	}
	if !slices.Equal(v.Turns, [][4]float64{{0, 0, 0, 1}, {0, 0.7071, 0, 0.7071}}) {
		t.Error(v.Turns)
	}
	if want := []float64{0, 1, -4, 10, 0, 0, 1, 0, 0, 0, 1, -1, 0, 4, 0, 0, 1, 1}; !slices.Equal(v.Blocks, want) {
		t.Errorf("%v, not %v", v.Blocks, want)
	}
}

func TestViewReadsJSON(t *testing.T) {
	v, err := viewBytes(t, "a.json", []byte(`{"Definition":"`+battery150+`","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3","Value":`+
		`{"$Type":"T","TransformWithEulerHint":{"Transform":{"Position":{"X":1,"Y":-2,"Z":0.25},"Orientation":{"X":1,"Y":0,"Z":0,"W":0}}}}}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(v.Blocks, []float64{0, 4, -8, 1, 0, -1}) || !slices.Equal(v.Turns, [][4]float64{{1, 0, 0, 0}}) {
		t.Errorf("%+v", v)
	}
}

func TestViewHasLimits(t *testing.T) {
	if _, err := viewBytes(t, "a.vrb", container([]byte("types"), []byte("nothing"))); !errors.Is(err, ErrNoBlocks) {
		t.Error(err)
	}
	one := standing(t, battery150, [3]float32{}, [4]float32{0, 0, 0, 1}, nil)
	if _, err := viewBytes(t, "a.vrb", container([]byte("types"), bytes.Repeat(one, maxViewed+1))); !errors.Is(err, errTooMany) {
		t.Error(err)
	}
}

// Every block of a ship that Parse counts has to be in the view, and nearly all of
// them have paint. SE2_BLUEPRINTS is a folder with blueprints, in subfolders.
func TestViewOfRealShips(t *testing.T) {
	dir := os.Getenv("SE2_BLUEPRINTS")
	if dir == "" {
		t.Skip("SE2_BLUEPRINTS is not set")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*", "grid*.vrb"))
	if len(files) == 0 {
		t.Fatal("no blueprints in", dir)
	}
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		v, err := viewBytes(t, f, data)
		if err != nil {
			t.Fatal(f, err)
		}
		r, err := parseBytes(f, data)
		if err != nil {
			t.Fatal(f, err)
		}
		plain := map[string]int{}
		n := 0
		for b := range slices.Chunk(v.Blocks, 6) {
			if b[5] < 0 {
				plain[v.Kinds[int(b[0])]]++
				n++
			}
		}
		if len(v.Blocks) != 6*r.Total {
			t.Errorf("%s: %d blocks of %d", f, len(v.Blocks)/6, r.Total)
		}
		if n*20 > r.Total {
			t.Errorf("%s: %d of %d blocks have no paint", f, n, r.Total)
		}
		t.Logf("%s: %d blocks, %d turns, %d colours, without paint: %v", filepath.Base(filepath.Dir(f)), r.Total, len(v.Turns), len(v.Colors), plain)
	}
}
