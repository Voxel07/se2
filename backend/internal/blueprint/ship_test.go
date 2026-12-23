package blueprint

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

var straightTurns = [][4]float64{{0, 0, 0, 1}, {0, 0.7071, 0, 0.7071}, {0.5, 0.5, -0.5, 0.5}}

// everyKind adds one block of each kind that can be placed, far enough apart.
func everyKind() *Changes {
	e := &Changes{Name: "Every kind", Kinds: Placeable(), Turns: straightTurns, Colors: []string{"#ff8000", "#103060"}}
	for i := range e.Kinds {
		e.Add = append(e.Add, float64(i), float64(60*(i%20)), 200, float64(60*(i/20)), float64(i%3), float64(i%3-1))
	}
	return e
}

func mustSave(t *testing.T, file []byte, e *Changes) *Files {
	t.Helper()
	f, err := save(file, e)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func mustView(t *testing.T, file []byte) *View {
	t.Helper()
	v, err := wholeView("", file)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// blocksOf writes a view's blocks out, so that two can be compared.
func blocksOf(v *View) []string {
	var out []string
	for b := range slices.Chunk(v.Blocks, 6) {
		color := ""
		if b[5] >= 0 {
			color = v.Colors[int(b[5])]
		}
		line, _ := json.Marshal([]any{v.Kinds[int(b[0])], b[1:4], v.Turns[int(b[4])], color})
		out = append(out, string(line))
	}
	return out
}

// pivotFits reports whether the ship is held by one of its own blocks.
func pivotFits(t *testing.T, file []byte) (found bool) {
	t.Helper()
	types, data, err := contents(file)
	if err != nil {
		t.Fatal(err)
	}
	things, err := survey(types, data)
	if err != nil {
		t.Fatal(err)
	}
	c := &copier{scan: scan{b: data}, src: types, dst: types}
	c.replace = func(c *copier, _ string, f field) []byte {
		if c.grid == 0 && c.depth == 1 && f.name == "PivotTransform" {
			for _, x := range things {
				if x.grid == 0 && x.depth == 1 && spot(data[x.at+placeAt:]) == spot(c.b[c.i:]) {
					id, _ := parseGUID(blockLibrary().Pivots[x.def.String()])
					found = bytes.Equal(c.b[c.i+29:c.i+45], id[:])
				}
			}
		}
		return nil
	}
	if err := c.run(); err != nil {
		t.Fatal(err)
	}
	return found
}

// checkWhole looks at what the game relies on: numbers in order, a pivot on a block
// of the ship, and a snapshot of every kind.
func checkWhole(t *testing.T, f *Files) {
	t.Helper()
	types, data, err := contents(f.Grid)
	if err != nil {
		t.Fatal(err)
	}
	things, err := survey(types, data)
	if err != nil {
		t.Fatal(err)
	}
	// The game does not load a file without the types of values that can be left out.
	for _, text := range types.texts {
		inner, ok := strings.CutPrefix(text, "#14<")
		if ok && inner[0] != '#' && types.byText[strings.TrimSuffix(inner, ">")] == 0 {
			t.Errorf("the type inside %s is not there", text)
		}
	}
	// It loads without a block that has no such name, and says so only in its log.
	names := &copier{scan: scan{b: data}, src: types, dst: types}
	names.replace = func(c *copier, owner string, f field) []byte {
		if f.name == "DebugName" && c.b[c.i] == null {
			t.Errorf("a %s has no DebugName", owner)
		}
		return nil
	}
	if err := names.run(); err != nil {
		t.Error(err)
	}
	defs, blocks := map[guid]bool{}, 0
	for _, x := range things {
		defs[x.def] = true
		if x.depth == 1 {
			blocks++
			if key := data[x.at-blockAt : x.at-blockAt+16]; x.grid == 0 && !bytes.Equal(key, inOrder(blocks-1)) {
				t.Fatalf("block %d has the key %x", blocks-1, key)
			}
		}
	}
	if blocks != f.Blocks {
		t.Errorf("%d blocks, not %d", f.Blocks, blocks)
	}
	c := &copier{scan: scan{b: data}, src: types, dst: types}
	c.refer = func(id uint32) uint32 {
		if int(id) >= len(things) {
			t.Errorf("something refers to block %d of %d", id, len(things))
		}
		return id
	}
	if err := c.run(); err != nil {
		t.Fatal(err)
	}
	if !pivotFits(t, f.Grid) {
		t.Error("the pivot is not on a block of the ship")
	}
	_, snap, err := contents(f.Snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if n := (&scan{b: snap, i: 2}).u24(); int(n) != len(defs) {
		t.Errorf("the snapshot has %d kinds of %d", n, len(defs))
	}
}

func TestNewShipHasEveryKind(t *testing.T) {
	e := everyKind()
	if len(e.Kinds) < 300 {
		t.Fatal("only", len(e.Kinds), "blocks can be placed")
	}
	f := mustSave(t, nil, e)
	checkWhole(t, f)
	v := mustView(t, f.Grid)
	if v.Main != len(e.Kinds) || len(v.Blocks) != 6*v.Main {
		t.Fatal(v.Main, len(v.Blocks))
	}
	for i, got := range blocksOf(v) {
		b := e.Add[6*i:]
		color := "" // what the sample has
		if b[5] >= 0 {
			color = e.Colors[int(b[5])]
		} else if at := v.Blocks[6*i+5]; at >= 0 {
			color = v.Colors[int(at)]
		}
		want, _ := json.Marshal([]any{e.Kinds[i], b[1:4], e.Turns[int(b[4])], color})
		if got != string(want) {
			t.Errorf("%s, not %s", got, want)
		}
	}
	// The search that also reads other formats finds the same.
	r, err := parseBytes("a.vrb", f.Grid)
	if err != nil || r.Total != v.Main || r.Unknown != 0 {
		t.Error(r, err)
	}
}

func TestChanges(t *testing.T) {
	file := mustSave(t, nil, everyKind()).Grid
	before := blocksOf(mustView(t, file))
	e := &Changes{
		Name: "Changed", Kinds: []string{lightCube}, Turns: straightTurns, Colors: []string{"#00ff00"},
		Remove: []int{0, 7, 8, len(before) - 1},
		Change: []float64{3, 1, 2, 3, 1, 0},
		Add:    []float64{0, -4, -5, -6, 2, 0},
	}
	f := mustSave(t, file, e)
	checkWhole(t, f)
	want := slices.Clone(before)
	kind := e.Kinds[0]
	var old []any
	json.Unmarshal([]byte(before[3]), &old)
	line, _ := json.Marshal([]any{old[0], []float64{1, 2, 3}, straightTurns[1], "#00ff00"})
	want[3] = string(line)
	for i, n := range []int{0, 7, 8, len(before) - 1} {
		want = slices.Delete(want, n-i, n-i+1)
	}
	line, _ = json.Marshal([]any{kind, []float64{-4, -5, -6}, straightTurns[2], "#00ff00"})
	want = append(want, string(line))
	if got := blocksOf(mustView(t, f.Grid)); !slices.Equal(got, want) {
		t.Errorf("%v\nnot\n%v", got, want)
	}
}

func TestChangesThatDoNotFit(t *testing.T) {
	file := mustSave(t, nil, everyKind()).Grid
	kinds, turns, colors := []string{lightCube}, straightTurns, []string{"#00ff00"}
	for name, e := range map[string]*Changes{
		"no such block":    {Remove: []int{100_000}},
		"negative":         {Remove: []int{-1}},
		"half a block":     {Add: []float64{0, 0, 0}},
		"no such kind":     {Add: []float64{1, 0, 0, 0, 0, -1}},
		"no such turn":     {Add: []float64{0, 0, 0, 0, 9, -1}},
		"no such colour":   {Add: []float64{0, 0, 0, 0, 0, 5}},
		"between cells":    {Add: []float64{0, 0.5, 0, 0, 0, -1}},
		"far away":         {Add: []float64{0, 1e9, 0, 0, 0, -1}},
		"not a number":     {Change: []float64{math.NaN(), 0, 0, 0, 0, -1}},
		"changed and gone": {Remove: []int{2}, Change: []float64{2, 0, 0, 0, 0, -1}},
		"crooked":          {Turns: [][4]float64{{0.1, 0, 0, 0.995}}, Add: []float64{0, 0, 0, 0, 0, -1}},
		"no colour":        {Colors: []string{"red"}, Add: []float64{0, 0, 0, 0, 0, 0}},
		"cannot be made":   {Kinds: []string{"Rotor 2.5 m"}, Add: []float64{0, 0, 0, 0, 0, -1}},
	} {
		if e.Kinds == nil {
			e.Kinds = kinds
		}
		if e.Turns == nil {
			e.Turns = turns
		}
		if e.Colors == nil {
			e.Colors = colors
		}
		if _, err := save(file, e); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	all := &Changes{}
	for i := range mustView(t, file).Main {
		all.Remove = append(all.Remove, i)
	}
	if _, err := save(file, all); err != ErrNoBlocks {
		t.Error("a ship without blocks:", err)
	}
}

func TestColorsComeBack(t *testing.T) {
	for _, hex := range []string{"#000000", "#ffffff", "#808080", "#ff8000", "#103060", "#ff0040", "#00ff7f", "#010203"} {
		if c, ok := colorOf(hex); !ok || c.hex() != hex {
			t.Error(hex, "is", c)
		}
	}
	if _, ok := colorOf("#12345"); ok {
		t.Error("too short")
	}
}

func TestPack(t *testing.T) {
	f := mustSave(t, nil, everyKind())
	var b bytes.Buffer
	now := time.Date(2026, 12, 23, 1, 2, 3, 0, time.FixedZone("", 3600))
	if err := f.Pack(&b, `A "ship"/2`, 1234, []byte("png"), nil, now); err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(b.Bytes()), int64(b.Len()))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{}
	for _, x := range z.File {
		r, err := x.Open()
		if err != nil {
			t.Fatal(err)
		}
		files[x.Name], _ = io.ReadAll(r)
	}
	const folder = "A -ship--2/"
	if len(files) != 4 || !bytes.Equal(files[folder+"grid.json.vrb"], f.Grid) || !bytes.Equal(files[folder+"snapshot.vrb"], f.Snapshot) || files[folder+"icon.png"] == nil {
		t.Error("wrong files", len(files))
	}
	var i info
	if err := json.Unmarshal(files[folder+".container-info"], &i); err != nil {
		t.Fatal(err)
	}
	if m := i.Value.Meta; m.UserInfo.DisplayName.RawText != `A "ship"/2` || m.BaseMetadata.Title != `A "ship"/2` || m.BlockCount != f.Blocks || m.PCU != 1234 || m.GameVersion == 0 || len(i.Bundles) == 0 {
		t.Errorf("%+v", i)
	}
	// The archive can be opened again.
	if v, err := ParseView(t.Context(), "a.zip", bytes.NewReader(b.Bytes()), int64(b.Len())); err != nil || v.Main != f.Blocks {
		t.Error(v, err)
	}
	for name, want := range map[string]string{"": "Ship", "..": "Ship", "con": "Ship", " a. ": "a", "ü\x00b": "üb"} {
		if got := FolderName(name); got != want {
			t.Errorf("%q becomes %q", name, got)
		}
	}
}

// Files that were made to do harm must end in an error, not in a crash or an
// endless loop.
func TestDamagedShips(t *testing.T) {
	good := mustSave(t, nil, &Changes{Kinds: []string{lightCube, "Cockpit 1.5 m", "Battery 2.5 m"}, Turns: straightTurns, Add: []float64{0, 0, 0, 0, 0, -1, 2, 10, 0, 0, 0, -1}})
	parts := [2][]byte{}
	for i, row := range []int{typesRow, dataRow} {
		parts[i], _ = unpackEntry(good.Grid, row)
	}
	e := everyKind()
	few := &Changes{Kinds: []string{"Event Controller 1 m", "Cargo Container 2.5 m"}, Turns: straightTurns, Remove: []int{1}, Add: []float64{0, 9, 9, 9, 0, -1, 1, 50, 0, 0, 1, -1}}
	var wg sync.WaitGroup
	for seed := range uint64(8) {
		wg.Go(func() { damage(t, good.Grid, parts, few, rand.New(rand.NewPCG(1, seed))) })
	}
	wg.Wait()
	for _, cut := range []int{0, 10, tableStart, dataRow + 3, dataRow + rowSize, len(good.Grid) / 2} {
		if _, err := save(good.Grid[:cut], e); err == nil {
			t.Error("cut off at", cut)
		}
	}
	// The table in front of the data is not covered by a checksum.
	for i := range dataRow + rowSize {
		b := bytes.Clone(good.Grid)
		b[i] ^= 0xc1
		save(b, &Changes{})
	}
}

// damage reads parts of a file with a few bytes changed.
func damage(t *testing.T, file []byte, parts [2][]byte, few *Changes, r *rand.Rand) {
	worst := time.Duration(0)
	for n := range 400 {
		which := n % 2
		b := bytes.Clone(parts[which])
		for range 1 + r.IntN(3) {
			switch i := r.IntN(len(b) - 4); r.IntN(4) {
			case 0:
				b[i] = byte(r.Uint32())
			case 1:
				binary.LittleEndian.PutUint32(b[i:], []uint32{0, 1, 0x200, 0x7fffffff, 0xffffffff, 0x220}[r.IntN(6)])
			case 2:
				b = b[:i+1]
			default:
				b[i]++
			}
			if len(b) < 8 {
				break
			}
		}
		start := time.Now()
		types, data := parts[0], b
		if which == 0 {
			types, data = b, parts[1]
		}
		table, err := readTable(types)
		if err != nil {
			continue
		}
		survey(table, data)
		if n%10 < 2 {
			if bad, err := withContents(file, table, data); err == nil {
				wholeView("", bad)
				save(bad, few)
			}
		}
		worst = max(worst, time.Since(start))
	}
	if worst > 5*time.Second {
		t.Error("one took", worst)
	}
}

// Types that contain each other have no end.
func TestEndlessTypes(t *testing.T) {
	names := putText(append(append(putU32(putU32(nil, 1), 1), 'N'), 0, 0), "A")
	inItself := putU32(append(putU32(append(names, 'C'), firstType), isStruct), 0)
	inItself = inItself[:len(inItself)-4]
	inItself = append(inItself, 2, 0) // fields
	for _, f := range []string{"a", "b"} {
		inItself = putU32(putU32(putText(inItself, f), 0), firstType)
	}
	table, err := readTable(inItself)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := survey(table, []byte{0, 0}); err == nil {
		t.Error("no error")
	}
	func() {
		defer catch(&err)
		table.empty(firstType, 0)
	}()
	if err == nil {
		t.Error("no error")
	}
}

// A ship that nobody changed has to stay as it is, byte for byte.
func TestRealShipsStayTheSame(t *testing.T) {
	dir := os.Getenv("SE2_BLUEPRINTS")
	if dir == "" {
		t.Skip("SE2_BLUEPRINTS is not set")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*", "grid*.vrb"))
	if len(files) == 0 {
		t.Fatal("no blueprints in", dir)
	}
	for _, name := range files {
		file, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		types, data, err := contents(file)
		if err != nil {
			t.Fatal(name, err)
		}
		f := mustSave(t, file, &Changes{})
		checkWhole(t, f)
		newTypes, newData, err := contents(f.Grid)
		same := bytes.Equal(types.bytes(), newTypes.bytes()) && bytes.Equal(data, newData)
		// Without a pivot on one of its blocks a ship is repaired.
		if err != nil || same != pivotFits(t, file) {
			t.Error(name, "is not the same", err)
		}
		whole := mustView(t, file)
		if old, err := os.ReadFile(filepath.Join(filepath.Dir(name), "snapshot.vrb")); err == nil {
			a, x, err := contents(old)
			if err != nil {
				t.Fatal(err)
			}
			b, y, _ := contents(f.Snapshot)
			// Some blueprints come with the list of another ship. What both have still
			// has to match.
			was, now := kindsIn(a, x), kindsIn(b, y)
			id := func(line string) string { return line[:36] }
			foreign := slices.ContainsFunc(was, func(l string) bool {
				return !slices.ContainsFunc(now, func(k string) bool { return id(k) == id(l) })
			})
			for _, l := range now {
				listed := slices.ContainsFunc(was, func(k string) bool { return id(k) == id(l) })
				if (listed || !foreign) && !slices.Contains(was, l) {
					t.Errorf("%s: another entry in the snapshot: %s", name, l)
				}
			}
		}
		// Every second block goes, the rest stays.
		e := everyKind()
		for i := 0; i < whole.Main; i += 2 {
			e.Remove = append(e.Remove, i)
		}
		g := mustSave(t, file, e)
		checkWhole(t, g)
		if want := f.Blocks - len(e.Remove) + len(e.Kinds); g.Blocks != want {
			t.Errorf("%s: %d blocks, not %d", name, g.Blocks, want)
		}
		t.Logf("%s: %d blocks, %d of them the ship", filepath.Base(filepath.Dir(name)), f.Blocks, whole.Main)
	}
}

// kindsIn lists a snapshot's entries in a fixed order.
func kindsIn(t *table, data []byte) []string {
	s := scan{b: data, i: 2}
	var out []string
	for range s.u24() {
		id := guid(s.take(16))
		s.take(18)
		line := id.String()
		s.take(1)
		for range s.u24() {
			line += " " + guid(s.take(16)).String()
		}
		s.take(1)
		for range s.u24() {
			if s.null() {
				line += " -"
			} else {
				line += " " + t.nameText(s.u24(), 0)
			}
		}
		out = append(out, line)
	}
	slices.Sort(out)
	return out
}

// A battery has its charge twice: in its cells, and as the sum. The game's own new
// ones have 30 % in both.
func TestNewBatteriesAreCharged(t *testing.T) {
	l := blockLibrary()
	for _, name := range []string{"Battery 0.5 m", "Battery 1.5 m", "Battery 2.5 m"} {
		levels := map[string]string{}
		c := &copier{scan: scan{b: l.Blocks[name]}, src: l.types, dst: l.types, depth: 1}
		c.replace = func(c *copier, _ string, f field) []byte {
			if f.name == "FillRatio" || f.name == "CurrentChargeLevel" {
				levels[f.name] = string(c.b[c.i : c.i+16])
			}
			return nil
		}
		id := l.types.byText[entityBuilder]
		c.value(id, id, 0, false)
		if len(levels) != 2 || levels["FillRatio"] != levels["CurrentChargeLevel"] || levels["FillRatio"] == string(make([]byte, 16)) {
			t.Errorf("%s: %x", name, levels)
		}
	}
}

// Samples come from the game's worlds, where screens tell stories and controllers
// watch the blocks of a station.
func TestNewBlocksAreBlank(t *testing.T) {
	l := blockLibrary()
	for name, record := range l.Blocks {
		c := &copier{scan: scan{b: record}, src: l.types, dst: l.types, depth: 1}
		c.replace = func(c *copier, owner string, f field) []byte {
			if f.name == "DebugName" || f.typ >= firstType || plainSizes[f.typ] != 0 {
				return nil
			}
			if s := c.scan; f.name == "RawText" || f.name == "Text" || f.name == "DisplayName" {
				if s.null() {
					return nil
				}
				if text := s.text(); text != "" && text != name && !strings.HasPrefix(text, "{Loc:") {
					t.Errorf("%s: %s of %s is %q", name, f.name, owner, text)
				}
			}
			return nil
		}
		id := l.types.byText[entityBuilder]
		c.value(id, id, 0, false)
	}
}
