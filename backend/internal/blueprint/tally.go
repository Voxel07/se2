package blueprint

import (
	"slices"
	"sort"
	"strings"
)

// Real ships need a few hundred of these at most. The limits keep a made-up file
// from using much memory or time. What is beyond them has no direction.
const (
	maxSeatTurns     = 500
	maxThrusterTurns = 20_000
)

// tally is all that is kept of a grid while it is read.
type tally struct {
	blocks         map[string]*Block
	unknown, total int
	seats          []turns // one for each group in the list of seats
	thrusters      map[string]*turns
	room           int // for more thruster turns
}

func newTally() *tally {
	return &tally{
		blocks: map[string]*Block{}, seats: make([]turns, len(seats)),
		thrusters: map[string]*turns{}, room: maxThrusterTurns,
	}
}

func (t *tally) add(p placed) {
	t.total++
	name, ok := blockNames()[p.def]
	if !ok {
		t.unknown++
		return
	}
	b := t.blocks[name]
	if b == nil {
		b = &Block{Name: name}
		t.blocks[name] = b
	}
	b.Count++
	if !p.turn.valid() {
		return
	}
	for i, names := range seats {
		if slices.Contains(names, name) {
			t.seats[i].add(p.turn, maxSeatTurns)
		}
	}
	if strings.Contains(name, "Thruster") {
		w := t.thrusters[name]
		if w == nil {
			w = &turns{}
			t.thrusters[name] = w
		}
		before := len(w.list)
		w.add(p.turn, before+t.room)
		t.room -= len(w.list) - before
	}
}

func (t *tally) result(name string) (*Result, error) {
	if len(t.blocks) == 0 {
		return nil, ErrNoBlocks
	}
	if seat, ok := pilot(t.seats); ok {
		for name, w := range t.thrusters {
			for _, q := range w.list {
				if d := push(q, seat); d != "" {
					b := t.blocks[name]
					if b.Dirs == nil {
						b.Dirs = map[string]int{}
					}
					b.Dirs[d] += w.count[q]
				}
			}
		}
	}
	res := &Result{Name: name, Blocks: []Block{}, Unknown: t.unknown, Total: t.total}
	for _, b := range t.blocks {
		res.Blocks = append(res.Blocks, *b)
	}
	sort.Slice(res.Blocks, func(i, j int) bool { return res.Blocks[i].Name < res.Blocks[j].Name })
	return res, nil
}
