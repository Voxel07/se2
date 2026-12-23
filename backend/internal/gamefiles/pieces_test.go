package gamefiles

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"
)

func near(a, b Vec) bool { return a.add(b.scale(-1)).length() < 1e-5 }

func TestPose(t *testing.T) {
	half := float32(math.Sqrt2 / 2)
	left := Pose{Vec{1, 2, 3}, [4]float32{0, half, 0, half}} // a quarter turn about up
	if got := left.rotate(Vec{0, 0, 1}); !near(got, Vec{1, 0, 0}) {
		t.Error("backward turned to", got)
	}
	// Two in a row move a point like one after the other.
	tilt, p := Pose{Vec{4, 0, 1}, [4]float32{half, 0, 0, half}}, Vec{0.5, -2, 7}
	want := left.rotate(tilt.rotate(p).add(tilt.Move)).add(left.Move)
	both := left.then(tilt)
	if got := both.rotate(p).add(both.Move); !near(got, want) {
		t.Errorf("%v, not %v", got, want)
	}
}

func TestPieces(t *testing.T) {
	// The IDs of the game are longer, so short ones are filled up.
	id := func(s string) string {
		return strings.ReplaceAll("00000000-0000-0000-0000-000000000000"[:36-len(s)]+s, "_", "0")
	}
	def := func(js string) *Def {
		for _, n := range []string{"a1", "a2", "a3", "a4", "a5", "b1", "b2", "c1", "c2", "c3", "c4", "d1"} {
			js = strings.ReplaceAll(js, "<"+n+">", id(n))
		}
		d := &Def{Raw: []byte(js)}
		if err := json.Unmarshal(d.Raw, d); err != nil {
			t.Fatal(err, js)
		}
		return d
	}
	at := func(x, y string) string {
		return `{"Transform":{"Position":{"X":` + x + `,"Y":` + y + `,"Z":0},"Orientation":{"X":0,"Y":0,"Z":0,"W":1}}}`
	}
	for _, parts := range []string{
		`{"<d1>":"<b1>"}`, `{"$DeltaEncoded":true,"ModifiedKeys":[{"$Key":"<d1>","$Value":"<b1>"}]}`,
	} {
		all := Pieces([]*Def{
			def(`{"$Value":{"Guid":"<a1>","ServerComposite":"<a2>","ClientPrefab":"<a3>"}}`),
			def(`{"$Value":{"Guid":"<a2>","x":{"Definition": "<a4>"}}}`),
			def(`{"$Value":{"Guid":"<a3>","_entity":{"Definition": "<c4>"}}}`),
			def(`{"$Value":{"Guid":"<c4>","x":{"Definition": "<a5>"},"y":{"Definition": "<a4>"}}}`),
			def(`{"$Value":{"Guid":"<a4>","Model":"base","Dummies":{"$DeltaEncoded":true,"Changed":[{"Kind":"Insert","Value":{"Type":"<d1>","Transform":` + at("1", "0") + `}}]}}}`),
			def(`{"$Value":{"Guid":"<a5>","SubParts":` + parts + `}}`),
			def(`{"$Value":{"Guid":"<b1>","_entity":{"Definition": "<c1>","ObjectBuilders":[{"Value":null},{"Value":{"Children":[{"Value":{"Definition": "<c2>","ObjectBuilders":[{"Value":{"TransformWithEulerHint":` + at("0", "2") + `}}]}}]}}]}}}`),
			def(`{"$Value":{"Guid":"<c1>","x":{"Definition": "<b2>"}}}`), def(`{"$Value":{"Guid":"<b2>","Model":"mount"}}`),
			def(`{"$Value":{"Guid":"<c2>","x":{"Definition": "<c3>"}}}`), def(`{"$Value":{"Guid":"<c3>","Model":"gun"}}`),
		})
		got := all[id("a2")]
		if len(got) != 2 || got[0].Model != "mount" || got[1].Model != "gun" || !near(got[0].At.Move, Vec{1, 0, 0}) || !near(got[1].At.Move, Vec{1, 2, 0}) {
			t.Errorf("%+v", got)
		}
	}
}

func TestPiecesOfTheGame(t *testing.T) {
	game := os.Getenv("SE2_GAME_DIR")
	if game == "" {
		t.Skip("SE2_GAME_DIR is not set")
	}
	defs, err := Defs(Content(game))
	if err != nil {
		t.Fatal(err)
	}
	paths, err := Paths(Content(game))
	if err != nil {
		t.Fatal(err)
	}
	all := Pieces(defs)
	if len(all) < 30 {
		t.Error("only", len(all), "blocks with moving parts")
	}
	for block, pieces := range all {
		for _, p := range pieces {
			if paths[p.Model] == "" {
				t.Error("no file for a part of", block, p.Model)
			}
		}
	}
}
