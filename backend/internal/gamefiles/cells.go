package gamefiles

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
)

// Spot is a cell of a grid, counted from the block's position.
type Spot [3]int

// Room is what a block takes up in a grid, and where others can hold on to it.
type Room struct {
	// Boxes are the cells that belong to the block, from the first to the last one.
	Boxes [][2]Spot
	// Mounts are cells on the block's surface where the surface is flat enough to hold
	// another block. They are listed for each of the six directions.
	Mounts [6][]Spot
}

// Rooms reads what the game worked out about each model: its cells and its mount
// points, by the ID of the model file.
func Rooms(content string) (map[string]*Room, error) {
	b, err := os.ReadFile(filepath.Join(content, "contentcache.vrb"))
	if err != nil {
		return nil, err
	}
	// The file has a list for each kind of data, in any order, and does not say how
	// long they are. A list starts with its number of entries and the first one's ID.
	id := []byte{0, 2 * 39, 0, 0, 0, '{', 0, 'G', 0, '}', 0}
	const count = 4
	for i := count; ; i++ {
		j := bytes.Index(b[i:], id)
		if j < 0 {
			return nil, errors.New("the game's cells of blocks could not be found")
		}
		i += j
		// Other lists do not fit this one's form to the end.
		if rooms := readRooms(&reader{b: b[i-count:]}); rooms != nil {
			return rooms, nil
		}
	}
}

func readRooms(r *reader) map[string]*Room {
	n := r.count()
	if n < 100 {
		return nil
	}
	spot := func() Spot { return Spot{r.int(), r.int(), r.int()} }
	rooms := map[string]*Room{}
	for range n {
		id, room := r.string(), &Room{}
		for range r.count() {
			room.Boxes = append(room.Boxes, [2]Spot{spot(), spot()})
		}
		r.take(24)        // a box around all of them
		if !r.missing() { // finished mount points, which the game leaves out
			return nil
		}
		for range r.count() {
			d := r.byte()
			if d > 5 {
				return nil
			}
			for range r.count() {
				room.Mounts[d] = append(room.Mounts[d], spot())
			}
		}
		// The last thing is for looking for mistakes, and not there either.
		if !r.missing() || r.bad || len(id) != 39 {
			return nil
		}
		rooms[id] = room
	}
	return rooms
}
