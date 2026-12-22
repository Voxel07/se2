package blueprint

import "math"

// quat is a rotation as x, y, z, w. A zero value means the file has none.
type quat [4]float64

type vec [3]float64

// The game's axes for a block that is not turned.
var (
	forward = vec{0, 0, -1}
	up      = vec{0, 1, 0}
	right   = vec{1, 0, 0}
)

func (q quat) valid() bool {
	n := 0.0
	for _, v := range q {
		n += v * v
	}
	return math.Abs(n-1) < 0.01 // false for NaN, too
}

func (q quat) rotate(v vec) vec {
	x, y, z, w := q[0], q[1], q[2], q[3]
	tx, ty, tz := 2*(y*v[2]-z*v[1]), 2*(z*v[0]-x*v[2]), 2*(x*v[1]-y*v[0])
	return vec{v[0] + w*tx + y*tz - z*ty, v[1] + w*ty + z*tx - x*tz, v[2] + w*tz + x*ty - y*tx}
}

func dot(a, b vec) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }

// Seats a ship is flown from, the likeliest first.
var seats = [][]string{{"Cockpit 1.5 m", "Fighter Cockpit 3 m"}, {"Flight Seat 1.5 m", "Control Seat 2.5 m"}}

// turns counts blocks by how they are turned, in the order of their first
// appearance. A grid has 24 ways to turn a block, so there are few of them.
type turns struct {
	list  []quat
	count map[quat]int
}

// add counts a block, unless it would be more than the given number of ways.
func (t *turns) add(q quat, most int) {
	if t.count[q] == 0 {
		if len(t.list) >= most {
			return
		}
		if t.count == nil {
			t.count = map[quat]int{}
		}
		t.list = append(t.list, q)
	}
	t.count[q]++
}

// pilot returns how the pilot's seat is turned. If there are several, the way
// most of them face counts.
func pilot(seats []turns) (quat, bool) {
	for _, found := range seats {
		best, votes := quat{}, 0
		for _, q := range found.list {
			n, ahead, above := 0, q.rotate(forward), q.rotate(up)
			for _, o := range found.list {
				if dot(ahead, o.rotate(forward)) > 0.9 && dot(above, o.rotate(up)) > 0.9 {
					n += found.count[o]
				}
			}
			if n > votes {
				best, votes = q, n
			}
		}
		if votes > 0 {
			return best, true
		}
	}
	return quat{}, false
}

// push returns the direction a thruster moves the ship, as seen from the seat.
// All thrusters push toward their own front. It returns "" if the thruster is
// not in line with the seat.
func push(thruster, seat quat) string {
	if !thruster.valid() {
		return ""
	}
	force := thruster.rotate(forward)
	for _, d := range []struct {
		axis     vec
		pos, neg string
	}{{up, "up", "down"}, {forward, "forward", "backward"}, {right, "right", "left"}} {
		switch v := dot(force, seat.rotate(d.axis)); {
		case v > 0.9:
			return d.pos
		case v < -0.9:
			return d.neg
		}
	}
	return ""
}
