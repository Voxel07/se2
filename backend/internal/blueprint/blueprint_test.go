package blueprint

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/andybalholm/brotli"
)

const (
	battery150 = "afcc04c2-d2a9-4179-9df3-89c1bdef7470"
	wallFlat   = "72d44945-bcb9-496e-98bc-05879adfab30"
	modded     = "11111111-2222-3333-4444-555555555555"
)

func entity(t *testing.T, def string) []byte {
	t.Helper()
	g, ok := parseGUID(def)
	if !ok {
		t.Fatal("bad guid")
	}
	b := append([]byte{7, 0, 0, 0, entityMarker}, g[:]...)
	b = append(b, 0, 5, 0, 0)
	return append(b, childTransform[:]...)
}

func container(sections ...[]byte) []byte {
	const table, stride = 0x34, 0x50
	head := make([]byte, table+len(sections)*stride)
	copy(head, "VR3B")
	binary.LittleEndian.PutUint32(head[0x30:], uint32(len(sections)))
	body := []byte{}
	for i, s := range sections {
		var z bytes.Buffer
		w := brotli.NewWriter(&z)
		w.Write(s)
		w.Close()
		h := head[table+i*stride:]
		binary.LittleEndian.PutUint64(h, uint64(len(head)+len(body)))
		binary.LittleEndian.PutUint64(h[16:], uint64(z.Len()))
		binary.LittleEndian.PutUint64(h[24:], uint64(len(s)))
		body = append(body, z.Bytes()...)
	}
	return append(head, body...)
}

func parseBytes(name string, data []byte) (*Result, error) {
	return Parse(context.Background(), name, bytes.NewReader(data), int64(len(data)))
}

// asInGame stores the sections back to front and starts right after the used part
// of the table, as the game's own files do.
func asInGame(sections ...[]byte) []byte {
	const table, stride, used = 0x34, 0x50, 0x20
	plain := container(sections...)
	at := table + (len(sections)-1)*stride + used
	out := bytes.Clone(plain[:at])
	for i := len(sections) - 1; i >= 0; i-- {
		h := plain[table+i*stride:]
		offset, size := binary.LittleEndian.Uint64(h), binary.LittleEndian.Uint64(h[16:])
		binary.LittleEndian.PutUint64(out[table+i*stride:], uint64(len(out)))
		out = append(out, plain[offset:offset+size]...)
	}
	return out
}

func check(t *testing.T, r *Result, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]int{}
	for _, b := range r.Blocks {
		got[b.Name] = b.Count
	}
	if got["Battery 1.5 m"] != 1 || got["Interior Wall Flat 2.5 m"] != 2 || r.Unknown != 1 || r.Total != 4 {
		t.Fatalf("unexpected result: %+v", r)
	}
}

func sample(t *testing.T) []byte {
	var grid []byte
	for _, d := range []string{battery150, wallFlat, wallFlat, modded} {
		grid = append(grid, entity(t, d)...)
	}
	// Neither a toolbar slot nor a block's terminal settings are blocks.
	g, _ := parseGUID(battery150)
	grid = append(append(grid, 0, 1), g[:]...)
	grid = append(append(append(grid, entityMarker), g[:]...), 0, 0x55, 2, 0, 0, 0, 0xba, 0, 0, 0)
	grid = append(grid, make([]byte, 80)...)
	return container([]byte("types"), grid)
}

func TestParseBinary(t *testing.T) {
	r, err := parseBytes("My ship.vrb", sample(t))
	check(t, r, err)
	if r.Name != "My ship" {
		t.Fatal(r.Name)
	}
}

func TestParseZip(t *testing.T) {
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	f, _ := w.Create("ship/grid.json.vrb")
	f.Write(sample(t))
	f, _ = w.Create("ship/snapshot.vrb")
	f.Write(bytes.Repeat([]byte("x"), 9000))
	w.Close()
	r, err := parseBytes("ship.zip", b.Bytes())
	check(t, r, err)
}

func TestParseJSON(t *testing.T) {
	js := `{"$Value":{"Builders":[`
	for i, d := range []string{battery150, wallFlat, wallFlat, modded} {
		if i > 0 {
			js += ","
		}
		js += `{"$ObjectId":1,"Definition":"` + d + `","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3","Value":null}]}`
	}
	r, err := parseBytes("a.json", []byte(js+`]}}`))
	check(t, r, err)
}

// turned is a block at a position that must not be mistaken for its rotation.
func turned(t *testing.T, def string, q quat) []byte {
	b := append(entity(t, def), 0, 0x11, 2, 0, 0)
	for _, v := range []float64{1.75, 14.75, -4.5, q[0], q[1], q[2], q[3], 0, 0, 0} {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(float32(v)))
	}
	return b
}

func TestThrusterDirections(t *testing.T) {
	const (
		cockpit  = "4030ca9e-c269-479c-bb2a-a6b64c2411fc"
		thruster = "b2ca9e79-8533-43f6-9b3b-470fb9b378a2"
		h        = math.Sqrt2 / 2
		numbers  = `{"$ObjectId":1,"Definition":"%s","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3","Value":{"$Type":"T","TransformWithEulerHint":{"Transform":{"Position":{"X":1,"Y":2,"Z":3},"Orientation":{"X":%g,"Y":%g,"Z":%g,"W":%g}}}}}]}`
		unmarked = "Hydrogen Thruster 2 m"
	)
	// As in a real ship: the cockpit looks along +Z.
	seat := quat{0, 1, 0, 0}
	want := map[string]quat{
		"forward": {1, 0, 0, 0}, "backward": {0, 0, 0, 1}, "up": {h, 0, 0, h},
		"down": {-h, 0, 0, h}, "right": {h, 0, h, 0}, "left": {h, 0, -h, 0},
	}
	bin, js := turned(t, cockpit, seat), fmt.Sprintf(numbers, cockpit, seat[0], seat[1], seat[2], seat[3])
	for _, q := range want {
		bin = append(bin, turned(t, thruster, q)...)
		js += "," + fmt.Sprintf(numbers, thruster, q[0], q[1], q[2], q[3])
	}
	dirs := func(name string, data []byte) map[string]int {
		r, err := parseBytes(name, data)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range r.Blocks {
			if b.Name == unmarked {
				return b.Dirs
			}
		}
		t.Fatalf("%s: no thruster in %+v", name, r)
		return nil
	}
	for name, data := range map[string][]byte{"a.vrb": container(bin), "a.json": []byte("{" + js + "}")} {
		got := dirs(name, data)
		for d := range want {
			if got[d] != 1 {
				t.Errorf("%s: %s is %d, want 1 (%v)", name, d, got[d], got)
			}
		}
	}
	for d, q := range want {
		if got := push(q, seat); got != d {
			t.Errorf("push(%v) = %q, want %q", q, got, d)
		}
	}
	if got := dirs("a.vrb", container(turned(t, thruster, want["up"]))); got != nil {
		t.Errorf("directions without a cockpit: %v", got)
	}
}

func TestParseRejectsBadInput(t *testing.T) {
	good := sample(t)
	cut := good[:len(good)-10]
	huge := bytes.Clone(good)
	binary.LittleEndian.PutUint64(huge[0x34+24:], 1<<40)
	for name, in := range map[string][]byte{
		"empty": nil, "text": []byte("hello"), "header only": []byte("VR3B"), "cut off": cut,
		"claims huge size": huge, "xml": []byte(`<?xml version="1.0"?><Definitions/>`), "no blocks": []byte("{}"),
	} {
		if _, err := parseBytes(name, in); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

// Blocks must be found wherever the pieces the data is read in happen to end.
func TestBlocksAcrossPieces(t *testing.T) {
	seat := turned(t, "4030ca9e-c269-479c-bb2a-a6b64c2411fc", quat{0, 1, 0, 0})
	thruster := turned(t, "b2ca9e79-8533-43f6-9b3b-470fb9b378a2", quat{1, 0, 0, 0})
	js := `{"Definition":"b2ca9e79-8533-43f6-9b3b-470fb9b378a2","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3","Value":{"T":{"Orientation":{"X":1,"Y":0,"Z":0,"W":0}}}}]},`
	jsSeat := `{"Definition":"4030ca9e-c269-479c-bb2a-a6b64c2411fc","ObjectBuilders":[{"Key":"b7bf405c-71aa-46a1-a5ec-4c690f2ab7e3","Value":{"T":{"Orientation":{"X":0,"Y":1,"Z":0,"W":0}}}}]},`
	const n = 40_000 // several pieces
	for name, data := range map[string][]byte{
		"binary":       container([]byte("types"), append(bytes.Repeat(thruster, n), seat...)),
		"two sections": container(bytes.Repeat(thruster, n/2), append(bytes.Repeat(thruster, n/2), seat...)),
		"as in game":   asInGame([]byte("types"), append(bytes.Repeat(thruster, n), seat...)),
		"json":         []byte(`{"Builders":[` + strings.Repeat(js, n) + jsSeat + `]}`),
	} {
		r, err := parseBytes(name, data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if r.Total != n+1 || len(r.Blocks) != 2 || r.Blocks[1].Count != n || r.Blocks[1].Dirs["forward"] != n {
			t.Errorf("%s: got %+v", name, r)
		}
	}
}

// A few kilobytes can unpack to 250 MB. Reading them must not take that memory,
// nor time that grows with the square of the number of seats.
func TestHugeGridStaysCheap(t *testing.T) {
	seat := turned(t, "4030ca9e-c269-479c-bb2a-a6b64c2411fc", quat{0, 1, 0, 0})
	n := 250 << 20 / len(seat)
	data := container(bytes.Repeat(seat, n))
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	r, err := parseBytes("huge.vrb", data)
	runtime.ReadMemStats(&after)
	if err != nil || r.Total != n {
		t.Fatalf("got %+v, %v", r, err)
	}
	if used := (after.TotalAlloc - before.TotalAlloc) >> 20; used > 64 {
		t.Fatalf("allocated %d MB for a file of %d bytes", used, len(data))
	}
}

func TestManyDirectionsAreLimited(t *testing.T) {
	var grid []byte
	for i := range maxSeatTurns * 10 {
		a := float64(i) / 1000
		grid = append(grid, turned(t, "4030ca9e-c269-479c-bb2a-a6b64c2411fc", quat{0, math.Sin(a), 0, math.Cos(a)})...)
	}
	r, err := parseBytes("a.vrb", container(grid))
	if err != nil || r.Blocks[0].Count != maxSeatTurns*10 {
		t.Fatalf("got %+v, %v", r, err)
	}
}

func TestParseStopsWithTheRequest(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	data := sample(t)
	if _, err := Parse(ctx, "a.vrb", bytes.NewReader(data), int64(len(data))); err == nil {
		t.Fatal("expected an error")
	}
}

func count(t *testing.T, read func(io.Reader, func(placed)) error, data []byte) map[guid]int {
	t.Helper()
	m := map[guid]int{}
	if err := read(bytes.NewReader(data), func(p placed) { m[p.def]++ }); err != nil {
		t.Fatal(err)
	}
	return m
}

// TestGameFiles compares the binary worlds that ship with the game with their
// JSON twins. It needs a local install: SE2_GAME_DIR=... go test ./internal/blueprint
func TestGameFiles(t *testing.T) {
	game := os.Getenv("SE2_GAME_DIR")
	if game == "" {
		t.Skip("SE2_GAME_DIR is not set")
	}
	decoded, pairs, equal := 0, 0, 0
	err := filepath.WalkDir(filepath.Join(game, "GameData/Vanilla/Worlds"), func(p string, e fs.DirEntry, err error) error {
		if err != nil || e.Name() != "savegame.vrb" {
			return err
		}
		t.Run(filepath.Base(filepath.Dir(p)), func(t *testing.T) {
			b, err := os.ReadFile(p)
			if err != nil {
				t.Fatal(err)
			}
			bin := count(t, read, b)
			decoded++
			unknown, total := 0, 0
			for g, n := range bin {
				total += n
				if _, ok := blockNames()[g]; !ok {
					unknown += n
				}
			}
			if unknown > 0 {
				t.Logf("%d of %d blocks unknown", unknown, total)
			}
			j, err := os.ReadFile(filepath.Join(filepath.Dir(p), "savegame.bak.json"))
			if err != nil {
				return
			}
			pairs++
			text := count(t, readJSON, j)
			same := len(text) == len(bin)
			for g, n := range text {
				same = same && bin[g] == n
			}
			if same {
				equal++
			} else {
				t.Logf("differs from its JSON copy, which may be an older save")
			}
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d worlds decoded; %d of %d match their JSON copy", decoded, equal, pairs)
}
