package main

import bp "se2planner/internal/blueprint"

const (
	armor     = "Light Armor Cube 0.5 m"
	slope     = "Light Armor Slope 0.5 m"
	plate     = "Light Armor Half 0.5 m"
	node      = "Conveyor Node Junction 0.5 m"
	cargo     = "Cargo Container 1.5 m"
	tank      = "Hydrogen Tank 1.5 m"
	bigEngine = "Hydrogen Thruster 2 m"
	engine    = "Hydrogen Thruster 0.5 m"
	gear      = "Landing Gear 1 m"
)

var (
	white  = &bp.Color{0, 0, 0.85}
	dark   = &bp.Color{0.6, 0.15, 0.2}
	orange = &bp.Color{0.07, 0.9, 0.85}
)

// builder adds what is repeated: rows, and the same on both sides of the ship.
// Its middle is between cells 0 and 1 from left to right.
type builder struct{ bp.Layout }

func (b *builder) put(name string, x, y, z int, front, up bp.Dir, c *bp.Color) {
	b.Put(name, bp.Cell{x, y, z}, front, up, c)
}

// rows fills nx times nz places, each two cells wide.
func (b *builder) rows(name string, x, y, z, nx, nz int, front, up bp.Dir, c *bp.Color) {
	for i := range nx {
		for k := range nz {
			b.put(name, x+2*i, y, z+2*k, front, up, c)
		}
	}
}

// both adds a block on the right and its mirror image on the left. wide is how
// many cells it covers from left to right.
func (b *builder) both(name string, x, y, z, wide int, front, up bp.Dir, c *bp.Color) {
	b.put(name, x, y, z, front, up, c)
	b.put(name, 2-x-wide, y, z, mirror(front), mirror(up), c)
}

func mirror(d bp.Dir) bp.Dir {
	switch d {
	case bp.Left:
		return bp.Right
	case bp.Right:
		return bp.Left
	}
	return d
}

// wedge adds slopes on both sides. A slope is open to its own top and back.
func (b *builder) wedge(x, y, z int, open, top bp.Dir, c *bp.Color) {
	b.both(slope, x, y, z, 2, reverse[open], top, c)
}

var reverse = map[bp.Dir]bp.Dir{bp.Front: bp.Back, bp.Back: bp.Front, bp.Left: bp.Right, bp.Right: bp.Left}

// freighter is a hydrogen ship with two nacelles, 10 m long.
func freighter() *bp.Layout {
	const f, k, l, r, u, d = bp.Front, bp.Back, bp.Left, bp.Right, bp.Up, bp.Down
	b := &builder{}

	// The body, front to back. All of these connect through their large ports.
	b.put("Cockpit 1.5 m", -2, 0, 0, f, u, nil)
	b.put("Oxygen Tank 1.5 m", -2, 0, 6, r, f, nil)
	b.put(cargo, -2, 0, 12, f, u, nil)
	b.put(tank, -2, 0, 18, r, f, nil)
	b.put(cargo, -2, 0, 24, f, u, nil)
	b.put(bigEngine, -2, 0, 30, f, u, nil)
	b.put("Connector 1.5 m", -2, -4, 0, d, f, nil)
	b.both("O2/H2 Generator 1.5 m", 4, 0, 24, 4, r, u, nil)

	// Nacelles: an engine to brake, cargo, hydrogen, the main engine.
	b.both(bigEngine, 10, 0, 4, 6, k, u, nil)
	b.both(cargo, 10, 0, 12, 6, f, u, nil)
	b.both(tank, 10, 0, 18, 6, r, f, nil)
	b.both(bigEngine, 10, 0, 24, 6, f, u, nil)

	// Wings: two conveyors to each nacelle, with the engines for going up and down.
	for _, z := range []int{14, 20} {
		for x := 4; x < 10; x += 2 {
			b.both(node, x, 2, z, 2, f, u, nil)
			b.both(engine, x, 0, z, 2, u, f, nil)
		}
		b.both(engine, 8, 4, z, 2, d, f, nil)
		b.both(plate, 4, 4, z, 2, u, f, orange)
		b.both(plate, 6, 4, z, 2, u, f, orange)
		b.both(engine, 16, 2, z, 2, l, u, nil)
	}
	for x := 4; x < 10; x += 2 {
		b.both("Gyroscope 0.5 m", x, 2, 16, 2, f, u, nil)
		b.both(armor, x, 2, 18, 2, f, u, dark)
		b.wedge(x, 2, 12, f, u, white)
		b.wedge(x, 2, 22, k, u, white)
	}

	// Nacelle armor, and a fairing around the engines at its side.
	for x := 10; x < 16; x += 2 {
		for z := 12; z < 24; z += 2 {
			c := white
			if x == 12 {
				c = orange
			}
			b.both(plate, x, 6, z, 2, u, f, c)
			if z < 18 {
				b.both(plate, x, -1, z, 2, d, f, dark)
			}
		}
	}
	b.both(slope, 16, 2, 12, 2, k, r, white)
	b.both(armor, 16, 2, 16, 2, f, u, dark)
	b.both(armor, 16, 2, 18, 2, f, u, dark)
	b.both(slope, 16, 2, 22, 2, f, r, white)

	// Tail fins, swept back.
	for i := range 3 {
		b.wedge(12, 7+2*i, 14+2*i, f, u, orange)
		for z := 16 + 2*i; z < 24; z += 2 {
			b.both(armor, 12, 7+2*i, z, 2, f, u, white)
		}
	}

	// Batteries on the back of the ship, with a fairing at both ends.
	for _, z := range []int{12, 18, 24} {
		b.put("Battery 1.5 m", -2, 6, z, f, u, nil)
	}
	b.rows(slope, -2, 6, 8, 3, 1, k, u, white)
	b.rows(armor, -2, 6, 10, 3, 1, f, u, white)
	b.rows(slope, -2, 8, 10, 3, 1, k, u, white)
	b.rows(plate, -2, 10, 12, 1, 9, u, f, white)
	b.rows(plate, 0, 10, 12, 1, 9, u, f, orange)
	b.rows(plate, 2, 10, 12, 1, 9, u, f, white)
	b.rows(slope, -2, 8, 30, 3, 1, f, u, white)
	b.rows(armor, -2, 6, 30, 3, 1, f, u, white)
	b.rows(slope, -2, 6, 32, 3, 1, f, u, white)
	b.put("Antenna 1.5 m", 0, 11, 26, f, u, nil)

	// Sides of the cockpit and of the oxygen tank behind it.
	for z := 0; z < 12; z += 2 {
		for y := 0; y < 6; y += 2 {
			if z >= 6 || y < 4 {
				c := white
				if y == 2 {
					c = orange
				}
				b.both(plate, 4, y, z, 1, r, u, c)
			}
		}
	}

	// Nose, below the pilot.
	b.both("Spotlight 0.5 m", 2, -2, -2, 2, f, u, nil)
	b.put(armor, 0, -2, -2, f, u, dark)
	b.rows(slope, -2, -4, -2, 3, 1, k, d, dark)

	// Belly and landing gear.
	b.rows(armor, 0, -2, 6, 1, 12, f, u, dark)
	for z := 6; z < 30; z += 2 {
		b.both(slope, 2, -2, z, 2, l, d, dark)
	}
	b.rows(slope, -2, -2, 30, 3, 1, f, d, dark)
	b.put(slope, 0, -4, 6, f, d, dark)
	b.put(gear, 0, -6, 8, f, u, nil)
	b.put(gear, 0, -6, 25, f, u, nil)
	for z := 19; z < 23; z += 2 {
		b.both(armor, 12, -2, z, 2, f, u, dark)
	}
	b.both(gear, 12, -6, 19, 2, f, u, nil)
	return &b.Layout
}
