package blueprint

import (
	"strings"
	"testing"
)

const (
	testCargo  = "Cargo Container 1.5 m"
	testEngine = "Hydrogen Thruster 0.5 m"
	testNode   = "Conveyor Node Junction 0.5 m"
)

func TestFacing(t *testing.T) {
	n := 0
	for front := range steps {
		for up := range steps {
			q, ok := facing(front, up)
			if ok != (up != front && up != opposite[front]) {
				t.Errorf("%c %c: %v", front, up, ok)
			}
			if !ok {
				continue
			}
			n++
			if !q.valid() || q.dir(Front) != front || q.dir(Up) != up || q.dir(Down) != opposite[up] {
				t.Errorf("%c %c: wrong rotation %v", front, up, q)
			}
		}
	}
	if n != 24 {
		t.Error(n, "rotations")
	}
}

// The corner given to Put stays the corner, however the block is turned.
func TestPutKeepsCorner(t *testing.T) {
	for front := range steps {
		for up := range steps {
			if _, ok := facing(front, up); !ok {
				continue
			}
			for name := range shapes {
				var l Layout
				l.Put(name, Cell{5, -3, 7}, front, up, nil)
				low := Cell{99, 99, 99}
				for c := range l.cells {
					for i := range c {
						low[i] = min(low[i], c[i])
					}
				}
				if low != (Cell{5, -3, 7}) {
					t.Fatalf("%s facing %c %c starts at %v", name, front, up, low)
				}
			}
		}
	}
}

func TestLayoutCheck(t *testing.T) {
	engineOn := func(x int, front Dir) func(*Layout) {
		return func(l *Layout) {
			l.Put(testNode, Cell{0, 0, 0}, Front, Up, nil)
			l.Put(testEngine, Cell{x, 0, 0}, front, Up, nil)
		}
	}
	for _, c := range []struct {
		name, want string
		build      func(*Layout)
	}{
		{"engine on a conveyor", "", engineOn(2, Left)},
		{"engine turned away", "in the way", engineOn(2, Right)},
		{"engine without conveyor", "no conveyor", engineOn(2, Front)},
		{"gap", "not attached", engineOn(3, Left)},
		{"same place", "overlaps", engineOn(1, Left)},
		{"nothing", "no blocks", func(*Layout) {}},
		{"unknown block", "not known", func(l *Layout) { l.Put("Warp Drive 5 m", Cell{}, Front, Up, nil) }},
		{"impossible turn", "cannot face", func(l *Layout) { l.Put(testCargo, Cell{}, Front, Back, nil) }},
		{"large port on a small one", "no conveyor", func(l *Layout) {
			l.Put(testCargo, Cell{-2, -2, -2}, Front, Up, nil)
			l.Put(testNode, Cell{0, 0, 4}, Front, Up, nil)
		}},
		{"open side of a slope", "not attached", func(l *Layout) {
			l.Put("Light Armor Slope 0.5 m", Cell{0, 0, 0}, Front, Up, nil)
			l.Put(lightCube, Cell{0, 2, 0}, Front, Up, nil)
		}},
		{"closed side of a slope", "", func(l *Layout) {
			l.Put("Light Armor Slope 0.5 m", Cell{0, 0, 0}, Front, Up, nil)
			l.Put(lightCube, Cell{0, -2, 0}, Front, Up, nil)
		}},
	} {
		var l Layout
		c.build(&l)
		err := l.Check()
		if c.want == "" && err != nil || c.want != "" && (err == nil || !strings.Contains(err.Error(), c.want)) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}

func TestBuildZeroPoint(t *testing.T) {
	var l Layout
	for x := range 5 {
		l.Put(lightCube, Cell{100 + 2*x, 40, 8}, Front, Up, &Color{0.5, 1, 1})
	}
	out := edit(t, blueprintFile(t, 3), l.Build)
	edit(t, out, func(g *Grid) error {
		for i, r := range g.Blocks {
			if want := [3]float32{float32(i-2) / 2, 0, 0}; r.Position() != want {
				t.Errorf("block %d is at %v, not %v", i, r.Position(), want)
			}
			if r.floats(paintAt, 1)[0] != 0.5 {
				t.Error("not painted")
			}
		}
		return nil
	})
}
