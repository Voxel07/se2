// Walls, passages, stairs and railings. See ../recipes.ts.
import type { Recipe } from '../recipes.ts'
import { type Look, type Place, type Point, type Workpiece, reversed, round } from './workpiece.ts'

/** A flat solid from a convex outline, pulled along an axis: (x, y) along z, (z, y) along x, (x, z) along y. */
function prism(w: Workpiece, look: Look, axis: 'x' | 'y' | 'z', outline: Point[], a: number, b: number) {
  w.solid(look, outline.flatMap(([u, v]) => [a, b].map((d): Place => axis === 'x' ? [d, v, u] : axis === 'y' ? [u, d, v] : [u, v, d])))
}

/** A slanted bar in the plane across z. */
function beam(w: Workpiece, look: Look, [ax, ay]: Point, [bx, by]: Point, wide: number, z0: number, z1: number) {
  const long = Math.hypot(bx - ax, by - ay), x = (ay - by) / long * wide / 2, y = (bx - ax) / long * wide / 2
  prism(w, look, 'z', [[ax + x, ay + y], [bx + x, by + y], [bx - x, by - y], [ax - x, ay - y]], z0, z1)
}

/** A frame around a grating, on feet at its corners. */
function catwalk(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const f = 0.22, mid = (y0 + y1) / 2 - 0.02
  w.box('paint', [x0, mid, z0], [x0 + f, y1, z1])
  w.box('paint', [x1 - f, mid, z0], [x1, y1, z1])
  w.box('paint', [x0 + f, mid, z0], [x1 - f, y1, z0 + f])
  w.box('paint', [x0 + f, mid, z1 - f], [x1 - f, y1, z1])
  w.box('metal', [x0 + f, mid + 0.04, z0 + f], [x1 - f, y1 - 0.025, z1 - f])
  for (const x of [x0, x1 - f]) for (const z of [z0, z1 - f]) w.box('dark', [x + 0.005, y0, z + 0.005], [x + f - 0.005, mid, z + f - 0.005])
  for (const t of [0.3, 0.7]) {
    const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t
    w.box('dark', [x - 0.03, mid - 0.03, z0 + f], [x + 0.03, mid + 0.05, z1 - f])
    w.box('dark', [x0 + f, mid - 0.025, z - 0.03], [x1 - f, mid + 0.045, z + 0.03])
  }
}

/** Half a catwalk: the full edges are left and back. */
function catwalkCorner(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const f = 0.22, mid = (y0 + y1) / 2 - 0.02, slant = f * Math.SQRT2
  const out: Point[] = [[x0, z0], [x0, z1], [x1, z1]]
  const inner: Point[] = [[x0 + f, z0 + f + slant], [x0 + f, z1 - f], [x0 + z1 - z0 - f - slant, z1 - f]]
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3
    prism(w, 'paint', 'y', [out[i], out[j], inner[j], inner[i]], mid, y1)
  }
  prism(w, 'metal', 'y', inner, mid + 0.04, y1 - 0.025)
  prism(w, 'dark', 'y', [[x0 + 0.005, z0 + 0.012], [x0 + 0.005, z0 + 0.35], [x0 + 0.2, z0 + 0.35], [x0 + 0.2, z0 + 0.207]], y0, mid)
  prism(w, 'dark', 'y', [[x1 - 0.012, z1 - 0.005], [x1 - 0.35, z1 - 0.005], [x1 - 0.35, z1 - 0.2], [x1 - 0.207, z1 - 0.2]], y0, mid)
  w.box('dark', [x0 + 0.005, y0, z1 - f], [x0 + f, mid, z1 - 0.005])
}

/** Steps between two stringers with a railing on each. They rise to the front. */
function catwalkStairs(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const low = y0 + 0.25, high = 0.125, rise = high - low, run = z1 - z0, n = Math.round(rise / 0.19), r = 0.035
  for (const x of [x0, x1 - 0.12]) prism(w, 'paint', 'x', [[z1, y0], [z1, low], [z0, high], [z0, high - 0.25]], x, x + 0.12)
  for (let i = 0; i < n; i++) {
    const z = z1 - (i + 1) * run / n, y = low + (i + 0.5) * rise / n
    w.box('metal', [x0 + 0.12, y - 0.04, z + 0.02], [x1 - 0.12, y, z + run / n])
    w.box('dark', [x0 + 0.12, y - 0.05, z], [x1 - 0.12, y + 0.005, z + 0.035])
  }
  const front = z0 + 0.1, back = z1 - 0.1
  for (const x of [x0 + r, x1 - r]) {
    w.rod('metal', [x, high - 0.2, front], [x, y1, front], r, r, 6)
    w.rod('metal', [x, y0 + 0.1, back], [x, low + 1, back], r, r, 6)
    w.rod('metal', [x, low + 0.97, back], [x, y1 - 0.04, front], r, r, 6)
    railPlate(w, x, [back, low + 0.5], [front, high + 0.5], 0.16)
  }
}

/** A slanted plate of a railing, in the plane across x. */
function railPlate(w: Workpiece, x: number, [z0, y0]: Point, [z1, y1]: Point, high: number) {
  prism(w, 'paint', 'x', [[z0, y0 - high / 2], [z0, y0 + high / 2], [z1, y1 + high / 2], [z1, y1 - high / 2]], x - 0.015, x + 0.015)
}

/** One railing from a to b, both (x, z) on the deck: two posts, a rail with round corners and a plate. */
function rail(w: Workpiece, [ax, az]: Point, [bx, bz]: Point, y0: number, y1: number) {
  const long = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / long, uz = (bz - az) / long, r = 0.038, bend = 0.17
  const at = (s: number, y: number): Place => [ax + ux * s, y, az + uz * s]
  for (const s of [0, long]) {
    w.rod('dark', at(s, y0), at(s, y0 + 0.09), 0.056)
    w.rod('metal', at(s, y0 + 0.09), at(s, y1 - bend), r, r, 6)
    w.rod('paint', at(s, y0 + 0.32), at(s, y0 + 0.57), 0.05, 0.05, 6)
  }
  const top = y1 - r
  w.rod('metal', at(0, y1 - bend - 0.02), at(bend, top), r, r, 6)
  w.rod('metal', at(long, y1 - bend - 0.02), at(long - bend, top), r, r, 6)
  w.rod('metal', at(bend - 0.02, top), at(long - bend + 0.02, top), r, r, 6)
  const side = (s: number, y: number, o: number): Place => [ax + ux * s - uz * o, y, az + uz * s + ux * o]
  w.solid('paint', [0, long].flatMap((s) => [y0 + 0.36, y0 + 0.53].flatMap((y) => [side(s, y, -0.02), side(s, y, 0.02)])))
  w.solid('dark', [long * 0.4, long * 0.6].flatMap((s) => [y0 + 0.43, y0 + 0.47].flatMap((y) => [side(s, y, -0.026), side(s, y, 0.026)])))
}

const straightRail: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2
  rail(w, [x, z0 + 0.056], [x, z1 - 0.056], y0, y1)
}
/** Along the front and the left edge. */
const cornerRail: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  rail(w, [x0 + 0.19, z0 + 0.056], [x1 - 0.056, z0 + 0.056], y0, y1)
  rail(w, [x0 + 0.056, z0 + 0.19], [x0 + 0.056, z1 - 0.056], y0, y1)
}
const diagonalRail: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => rail(w, [x0 + 0.056, z0 + 0.056], [x1 - 0.056, z1 - 0.056], y0, y1)

/** A wall across z with a groove near each end, and a skirting unless it is low. */
function wall(w: Workpiece, [u0, v0, d0]: Place, [u1, v1, d1]: Place) {
  const low = v1 - v0 < 2, kick = v0 + 0.45, mid = (u0 + u1) / 2
  w.box('dark', [u0 + 0.02, v0 + 0.02, d0 + 0.035], [u1 - 0.02, v1 - 0.02, d1 - 0.035])
  w.box('paint', [u0, v0, d0], [u0 + 0.2, v1, d1])
  w.box('paint', [u1 - 0.2, v0, d0], [u1, v1, d1])
  w.box('paint', [u0 + 0.25, low ? v0 : kick + 0.035, d0], [u1 - 0.25, v1, d1])
  if (low) return
  w.box('paint', [u0 + 0.25, v0, d0], [u1 - 0.25, kick, d1])
  w.box('metal', [mid - 0.35, kick - 0.03, d0 + 0.012], [mid + 0.35, kick + 0.065, d1 - 0.012])
}

const flatWall: Recipe = (w, from, to) => wall(w, from, to)

/** Walls on the left and at the back, and for one kind a ceiling. */
function cornerWall(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place, ceiling: boolean) {
  w.placed([0, 0, 0], 'y', 1, () => wall(w, [-z1, y0, x0], [-z0, y1, x0 + 0.25]))
  wall(w, [x0 + 0.25, y0, z1 - 0.25], [x1, y1, z1])
  if (ceiling) w.placed([0, 0, 0], 'x', 1, () => wall(w, [x0 + 0.25, z0, -y1], [x1, z1 - 0.25, 0.25 - y1]))
}

/** A wall with an opening of 1.5 m for an insert. */
function cutoutWall(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const left = -0.625, right = 0.875, sill = 0.625, head = 2.125
  for (const [a, b] of [[x0, x0 + 0.2], [x1 - 0.2, x1]]) w.box('paint', [a, y0, z0], [b, y1, z1])
  for (const x of [x0 + 0.2, x1 - 0.25]) w.box('dark', [x, y0 + 0.02, z0 + 0.035], [x + 0.05, y1 - 0.02, z1 - 0.035])
  w.box('paint', [x0 + 0.25, y0, z0], [x1 - 0.25, sill - 0.14, z1])
  w.box('dark', [x0 + 0.25, sill - 0.14, z0 + 0.035], [x1 - 0.25, sill - 0.1, z1 - 0.035])
  w.box('paint', [x0 + 0.25, sill - 0.1, z0], [x1 - 0.25, sill, z1])
  w.box('paint', [x0 + 0.25, sill, z0], [left, head, z1])
  w.box('paint', [right, sill, z0], [x1 - 0.25, head, z1])
  w.box('paint', [x0 + 0.25, head, z0], [x1 - 0.25, y1, z1])
  w.box('metal', [-0.3, sill - 0.01, z0 + 0.03], [0.55, sill + 0.03, z1 - 0.03])
}

/** A round pillar with a base ring and a dark cap. */
function roundPillar(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const r = (x1 - x0) / 2, h = y1 - y0, disc = round(20)
  w.placed([x0 + r, y0, (z0 + z1) / 2], 'x', -1, () => {
    w.turn('paint', disc, [[0, 0], [0, r], [0.42, r]])
    w.turn('dark', disc, [[0.42, r], [0.42, r * 0.88], [0.48, r * 0.88], [0.48, r]])
    w.turn('paint', disc, [[0.48, r], [h - 0.04, r], [h, r * 0.9], [h, r * 0.7]])
    w.turn('dark', disc, [[h, r * 0.7], [h, 0]])
  })
  for (const z of [z0 - 0.004, z1 - 0.016]) w.box('dark', [x0 + r - 0.015, y0 + 0.6, z], [x0 + r + 0.015, y1 - 0.2, z + 0.02])
}

/** A square post with a groove left and right. */
function flatPillar(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  w.box('dark', [x0 + 0.04, y0 + 0.01, z0 + 0.02], [x1 - 0.04, y1 - 0.01, z1 - 0.02])
  w.box('paint', [x0, y0, z0], [x1, y0 + 0.3, z1])
  w.box('paint', [x0, y1 - 0.08, z0], [x1, y1, z1])
  for (const [a, b] of [[z0, z0 + 0.07], [z1 - 0.07, z1]]) w.box('paint', [x0, y0 + 0.3, a], [x1, y1 - 0.08, b])
}

/** A three-sided post: flat at the back and on the left, slanted to the front right. */
function slopePillar(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  prism(w, 'paint', 'y', [[x0, z0], [x0, z1], [x1, z1]], y0, y1)
  w.box('dark', [x0 + 0.04, y0 + 0.3, z1 - 0.02], [x1 - 0.04, y1 - 0.08, z1 + 0.005])
  w.box('dark', [x0 - 0.005, y0 + 0.3, z0 + 0.04], [x0 + 0.02, y1 - 0.08, z1 - 0.04])
}

type Side = 'front' | 'left' | 'back' | 'right'
const TURNS: Side[] = ['front', 'left', 'back', 'right']

/** A piece of corridor without a floor: posts in the corners, a roof, and on each side an arch or a wall. */
function passage(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place, walls: Side[], windows: Side[] = []) {
  const post = 0.5, ceiling = 0.875, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2
  for (const x of [x0, x1 - post]) for (const z of [z0, z1 - post]) {
    w.box('paint', [x, y0, z], [x + post, y1, z + post])
    const cx = x < mx ? x + 0.03 : x + post - 0.25, cz = z < mz ? z + 0.03 : z + post - 0.25
    w.box('dark', [cx, y1 - 0.02, cz], [cx + 0.22, y1 + 0.005, cz + 0.22])
  }
  w.box('paint', [x0 + post, 1, z0 + post], [x1 - post, y1 - 0.01, z1 - post])
  w.box('metal', [x0 + 0.7, y1 - 0.03, z0 + 0.65], [x1 - 0.7, y1 + 0.004, z1 - 0.65])
  TURNS.forEach((side, turn) => {
    // Each side is made as if it were the front, and then turned.
    const half = (turn % 2 ? z1 - z0 : x1 - x0) / 2, face = -(turn % 2 ? x1 - x0 : z1 - z0) / 2, a = half - post
    w.placed([mx, 0, mz], 'y', turn, () => {
      w.box('paint', [-a, ceiling, face], [a, y1, face + post])
      if (!walls.includes(side)) {
        for (const s of [-1, 1]) {
          prism(w, 'paint', 'z', [[s * a, ceiling], [s * (a - 0.3), ceiling], [s * a, ceiling - 0.4]], face + 0.02, face + post - 0.02)
          w.box('dark', [Math.min(s * a, s * (a - 0.14)), y0, face + 0.05], [Math.max(s * a, s * (a - 0.14)), y0 + 0.14, face + post - 0.05])
        }
        return
      }
      const deep = face + 0.36
      w.box('dark', [-a + 0.05, y1 - 0.02, face + 0.1], [a - 0.05, y1 + 0.006, face + 0.24])
      w.box('dark', [-a, y0, deep], [a, y0 + 0.18, deep + 0.09])
      w.box('metal', [-a, -0.55, deep], [a, -0.45, deep + 0.05])
      if (!windows.includes(side)) return w.box('paint', [-a, y0, face], [a, ceiling, deep])
      const u = 0.55, low = -0.2, top = 0.6
      w.box('paint', [-a, y0, face], [a, low, deep])
      w.box('paint', [-a, top, face], [a, ceiling, deep])
      for (const s of [-1, 1]) w.box('paint', [Math.min(s * a, s * u), low, face], [Math.max(s * a, s * u), top, deep])
      for (const [p, q] of [[low - 0.05, low + 0.02], [top - 0.02, top + 0.05]]) w.box('dark', [-u - 0.05, p, face - 0.006], [u + 0.05, q, deep + 0.006])
      for (const s of [-1, 1]) w.box('dark', [s * u - 0.035, low + 0.02, face - 0.006], [s * u + 0.035, top - 0.02, deep + 0.006])
      w.box('glass', [-u, low, face + 0.16], [u, top, face + 0.19])
    })
  })
}

/** A doorway without walls, with a handle on each side. */
function arch(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const post = 0.5, ceiling = 0.875, left = x0 + post, right = x1 - post, z = (z0 + z1) / 2
  w.box('paint', [x0, y0 + 0.12, z0], [left, y1, z1])
  w.box('paint', [right, y0 + 0.12, z0], [x1, y1, z1])
  w.box('paint', [left, ceiling, z0], [right, y1, z1])
  w.box('dark', [-0.3, y1 - 0.02, z0 + 0.03], [0.55, y1 + 0.005, z1 - 0.03])
  for (const [x, s] of [[left, 1], [right, -1]]) {
    prism(w, 'paint', 'z', [[x, ceiling], [x + s * 0.3, ceiling], [x, ceiling - 0.4]], z0 + 0.012, z1 - 0.012)
    w.box('dark', [Math.min(x - s * 0.45, x + s * 0.13), y0, z0 + 0.008], [Math.max(x - s * 0.45, x + s * 0.13), y0 + 0.14, z1 - 0.008])
    for (const y of [-0.5, 0]) w.box('dark', [Math.min(x, x + s * 0.07), y, z - 0.03], [Math.max(x, x + s * 0.07), y + 0.05, z + 0.03])
    w.box('metal', [x + s * 0.07 - 0.02, -0.5, z - 0.025], [x + s * 0.07 + 0.02, 0.05, z + 0.025])
  }
}

/** Two sliding leaves in a wall, with light strips and a key panel on each face. */
function door(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const mid = (x0 + x1) / 2, half = 0.68, head = 2.25, cut = 0.35
  w.box('paint', [x0, y0 + 0.14, z0], [mid - half, y1, z1])
  w.box('paint', [mid + half, y0 + 0.14, z0], [x1, y1, z1])
  w.box('paint', [mid - half, head, z0], [mid + half, y1, z1])
  for (const s of [-1, 1]) {
    const x = mid + s * half
    prism(w, 'paint', 'z', [[x, head], [x - s * cut, head], [x, head - cut]], z0 + 0.008, z1 - 0.008)
    w.box('dark', [Math.min(x - s * 0.05, mid + s * (x1 - x0) / 2), y0, z0 - 0.006], [Math.max(x - s * 0.05, mid + s * (x1 - x0) / 2), y0 + 0.14, z1 + 0.006])
    w.box('metal', [Math.min(mid + s * 0.015, x), y0 + 0.03, z0 + 0.14], [Math.max(mid + s * 0.015, x), head, z1 - 0.2])
    for (const z of [z0 - 0.006, z1 - 0.014]) w.box('light', [x + s * 0.06 - 0.02, 0.9, z], [x + s * 0.06 + 0.02, 1.7, z + 0.02])
  }
  w.box('dark', [mid - half, y0, z0 + 0.1], [mid + half, y0 + 0.04, z1 - 0.1])
  w.box('dark', [mid - 0.015, y0 + 0.03, z0 + 0.17], [mid + 0.015, head, z1 - 0.23])
  for (const z of [z0 - 0.006, z1 - 0.014]) w.box('light', [mid - 0.35, head + 0.07, z], [mid + 0.35, head + 0.11, z + 0.02])
  // Each face has its panel to the right of who looks at it.
  w.box('black', [x0 + 0.2, 1.45, z0 - 0.008], [x0 + 0.34, 1.75, z0 + 0.02])
  w.box('black', [x1 - 0.34, 1.45, z1 - 0.02], [x1 - 0.2, 1.75, z1 + 0.008])
}

/** A closed wedge that rises to the back, with rails along the slope. */
function ramp(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const y = (z: number) => y0 + (z - z0) / (z1 - z0) * (y1 - y0)
  const slab = (look: Look, a: number, b: number, za: number, zb: number, top: number, thick: number) =>
    prism(w, look, 'x', [[za, Math.max(y0 + 0.006, y(za) - thick)], [za, Math.max(y0 + 0.012, y(za) - top)], [zb, y(zb) - top], [zb, y(zb) - thick]], a, b)
  prism(w, 'dark', 'x', [[z0 + 0.1, y0], [z1, y0], [z1, y1 - 0.06]], x0 + 0.02, x1 - 0.02)
  slab('metal', x0, x0 + 0.22, z0, z1, 0, 0.1)
  slab('metal', x1 - 0.22, x1, z0, z1, 0, 0.1)
  for (let i = 0; i < 3; i++) slab('paint', x0 + 0.24, x1 - 0.24, z0 + i * (z1 - z0) / 3 + 0.02, z0 + (i + 1) * (z1 - z0) / 3, 0.012, 0.1)
  for (const x of [x0, x1 - 0.03]) prism(w, 'paint', 'x', [[z1 - 2.2, y0 + 0.15], [z1 - 0.25, y0 + 0.15], [z1 - 0.25, y(z1 - 0.25) - 0.45], [z1 - 2.2, y(z1 - 2.2) - 0.45]], x, x + 0.03)
  for (const [a, b] of [[y0 + 0.1, 0.1], [0.15, y1 - 0.15]]) w.box('paint', [x0 + 0.3, a, z1 - 0.03], [x1 - 0.3, b, z1 + 0.006])
}

/** Solid stairs that rise to the back and end in a landing. */
function stairs(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const n = 13, land = z1 - 0.5, run = (land - z0) / n, rise = (y1 - y0 - 0.12) / n
  for (let i = 0; i < n; i++) {
    const z = z0 + i * run, y = y0 + (i + 1) * rise
    w.box('dark', [x0 + 0.2, y0, z + 0.05], [x1 - 0.2, y - 0.05, z + run + 0.05])
    w.box('metal', [x0 + 0.2, y - 0.05, z], [x1 - 0.2, y, z + run + 0.05])
  }
  w.box('metal', [x0 + 0.2, y0, land + 0.05], [x1 - 0.2, y1 - 0.12, z1 - 0.01])
  for (const x of [x0, x1 - 0.2]) prism(w, 'paint', 'x', [[z0, y0], [z0, y0 + 0.2], [land, y1], [z1, y1], [z1, y0]], x, x + 0.2)
  for (const x of [x0 - 0.006, x1 - 0.014]) prism(w, 'copper', 'x', [[z0 + 0.6, y0 + 0.2], [z0 + 0.6, y0 + 0.27], [land, y1 - 0.45], [land, y1 - 0.52]], x, x + 0.02)
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    w.box('dark', [mx + s * 0.6 - 0.4, my + t * 0.6 - 0.4, z1 - 0.02], [mx + s * 0.6 + 0.4, my + t * 0.6 + 0.4, z1 + 0.005])
  }
}

/** A low wall to hide behind, with a dip to shoot over. */
function coverWall(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const low = y1 - 0.22, base = y0 + 0.05
  const tops: Point[] = [[x0 + 0.014, y1], [-0.375, y1], [-0.15, low], [0.15, low], [0.275, y1], [x1 - 0.014, y1]]
  for (let i = 1; i < tops.length; i++) {
    const [a, ya] = tops[i - 1], [b, yb] = tops[i], dip = i > 1 && i < 5, t = dip ? 0.035 : 0
    prism(w, 'paint', 'z', [[a, base], [b, base], [b, yb - t], [a, ya - t]], z0 + 0.04, z1 - 0.04)
    if (dip) prism(w, 'yellow', 'z', [[a, ya - t], [b, yb - t], [b, yb], [a, ya]], z0 + 0.03, z1 - 0.03)
  }
  for (const [a, b] of [[x0, x0 + 0.2], [x1 - 0.2, x1]]) w.box('dark', [a, y0, z0], [b, y0 + 0.12, z1])
  for (const x of [x0 + 0.007, x1 - 0.077]) w.box('dark', [x, y0 + 0.1, z0 + 0.015], [x + 0.07, y1 - 0.02, z1 - 0.015])
  w.box('dark', [x0 + 0.2, y0, z0 + 0.025], [x1 - 0.2, y0 + 0.08, z1 - 0.025])
  for (const x of [-0.12, 0.07]) w.box('metal', [x, base, z0 + 0.015], [x + 0.05, low - 0.05, z1 - 0.015])
  for (const y of [-0.2, 0, 0.2]) w.box('dark', [-0.07, y, z0 + 0.02], [0.07, y + 0.05, z1 - 0.02])
}

/** A flat lattice: two uprights, four rungs and diagonals that zigzag. */
function support(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const t = 0.08, cap = 0.1, step = (y1 - y0 - cap) / 3, z = (z0 + z1) / 2
  for (const x of [x0, x1 - t]) w.box('paint', [x, y0, z0], [x + t, y1, z1])
  for (let i = 0; i <= 3; i++) {
    const y = y0 + i * step, out = i % 3 ? 0.02 : 0.006
    w.box('paint', [x0 + t, y, z0 + out], [x1 - t, y + cap, z1 - out])
    if (i < 3) beam(w, 'dark', [i % 2 ? x0 + t : x1 - t, y + cap], [i % 2 ? x1 - t : x0 + t, y + step], 0.07, z - 0.04, z + 0.04)
  }
}

/** A cube of beams with a cross on its four sides. Top and bottom stay open. */
function truss(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const size = x1 - x0, t = size < 1 ? 0.05 : 0.16, h = size / 2, y = (y1 - y0) / 2
  for (let turn = 0; turn < 4; turn++) {
    w.placed([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], 'y', turn, () => {
      w.box('paint', [-h, -y, -h], [-h + t, y, -h + t])
      for (const b of [-y, y - t]) w.box('paint', [-h + t, b, -h], [h - t, b + t, -h + t])
      beam(w, 'paint', [-h + t, -y + t], [h - t, y - t], t * 0.8, -h + t * 0.15, -h + t * 0.65)
      beam(w, 'metal', [-h + t, y - t], [h - t, -y + t], t * 0.8, -h + t * 0.25, -h + t * 0.75)
    })
  }
}

/** A cabinet with a ribbed hump and a handle in front and a small window at the back. */
function panelInsert(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const plate = -0.08
  w.box('paint', [x0, y0, plate], [x1, y1, z1])
  w.box('paint', [x0 + 0.08, y0 + 0.08, z0], [0.05, y1 - 0.08, plate])
  for (const x of [-0.37, -0.2]) w.box('dark', [x, y0 + 0.4, z0 - 0.005], [x + 0.04, y1 - 0.14, z0 + 0.02])
  w.box('dark', [0.55, -0.35, z0 + 0.06], [0.72, y1 - 0.08, plate])
  w.box('metal', [0.05, y0 + 0.08, -0.2], [0.75, -0.2, plate])
  w.box('dark', [0.15, 0.25, plate - 0.02], [0.4, 0.45, plate + 0.01])
  w.box('glass', [-0.45, -0.3, z1], [-0.05, 0.55, z1 + 0.012])
  w.box('dark', [-0.5, -0.35, z1 - 0.01], [0, 0.6, z1 + 0.005])
}

/** Half a closed cabinet, half a window onto pipes. */
function pipeInsert(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const mid = (x0 + x1) / 2, t = 0.07
  w.box('paint', [x0, y0, z0], [mid - 0.04, y1, z1])
  w.box('dark', [mid - 0.04, y0 + 0.01, z0 + 0.02], [mid + 0.02, y1 - 0.01, z1 - 0.02])
  w.box('black', [x0 + 0.18, 0.4, z0 - 0.008], [x0 + 0.45, 0.62, z0 + 0.02])
  w.box('black', [x0 + 0.2, -0.25, z1 - 0.02], [x0 + 0.34, 0.25, z1 + 0.006])
  w.box('paint', [mid + 0.02, y0, z0], [x1, y0 + t, z1])
  w.box('paint', [mid + 0.02, y1 - t, z0], [x1, y1, z1])
  w.box('paint', [x1 - t, y0 + t, z0], [x1, y1 - t, z1])
  w.box('dark', [mid + 0.02, y0 + t, -0.015], [x1 - t, y1 - t, 0.015])
  for (const z of [-0.07, 0.07]) {
    w.rod('metal', [mid + 0.18, y0 + t, z], [mid + 0.18, 0.05, z], 0.05)
    w.rod('copper', [mid + 0.35, y0 + t, z], [mid + 0.35, y1 - t, z], 0.03, 0.03, 6)
    w.rod('metal', [mid + 0.52, y0 + t, z], [mid + 0.52, y1 - t, z], 0.035, 0.035, 6)
    w.box('metal', [mid + 0.1, 0.3, z - 0.04], [mid + 0.42, 0.65, z + 0.04])
  }
  for (const z of [z0 + 0.01, z1 - 0.02]) w.box('glass', [mid + 0.02, y0 + t, z], [x1 - t, y1 - t, z + 0.01])
}

/** A flat wall with a hooded grille in front. */
function ventInsert(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  w.box('paint', [x0, y0, 0], [x1, y1, z1])
  w.box('black', [-0.15, -0.05, z1 - 0.02], [0.4, 0.35, z1 + 0.006])
  for (let turn = 0; turn < 4; turn++) {
    w.placed([(x0 + x1) / 2, (y0 + y1) / 2, 0], 'z', turn, () => {
      w.solid('paint', [[-0.66, 0.66, 0], [0.66, 0.66, 0], [-0.43, 0.43, 0], [0.43, 0.43, 0], [-0.56, 0.56, z0], [0.56, 0.56, z0], [-0.43, 0.43, z0], [0.43, 0.43, z0]])
    })
  }
  w.box('dark', [-0.31, -0.31, -0.02], [0.56, 0.56, 0.01])
  for (const y of [-0.2, -0.02, 0.16, 0.34]) w.box('metal', [-0.305, y, -0.1], [0.555, y + 0.07, -0.02])
}

/** A pane in a frame with dark slots around it. */
function windowInsert(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  const t = 0.1, mid = (x0 + x1) / 2
  w.box('paint', [x0, y0, z0], [x1, y0 + t, z1])
  w.box('paint', [x0, y1 - t, z0], [x1, y1, z1])
  for (const x of [x0, x1 - t]) w.box('paint', [x, y0 + t, z0], [x + t, y1 - t, z1])
  w.box('glass', [x0 + t, y0 + t, -0.015], [x1 - t, y1 - t, 0.015])
  for (let turn = 0; turn < 4; turn++) {
    w.placed([mid, (y0 + y1) / 2, 0], 'z', turn, () => {
      for (const x of [-0.55, 0.25]) w.box('dark', [x, (y1 - y0) / 2 - 0.015, -0.06], [x + 0.3, (y1 - y0) / 2 + 0.005, 0.06])
    })
  }
}

/** A plain plate with a dark rim. */
function deckPanel(w: Workpiece, [x0, y0, z0]: Place, [x1, y1, z1]: Place) {
  w.box('dark', [x0, y0, z0], [x1, y1 - 0.012, z1])
  w.box('paint', [x0 + 0.04, y1 - 0.05, z0 + 0.04], [x1 - 0.04, y1, z1 - 0.04])
}

export const structure: Record<string, Recipe> = {
  'Catwalk Corner Base 2.5 m': catwalkCorner,
  'Catwalk Narrow Base 2.5 m': catwalk,
  'Catwalk Square Base 2.5 m': catwalk,
  'Catwalk Stairs Narrow 3.5 m': catwalkStairs,
  'Catwalk Stairs Narrow Half 2.25 m': catwalkStairs,
  'Catwalk Stairs Wide 3.5 m': reversed(catwalkStairs),
  'Catwalk Stairs Wide Half 2.5 m': catwalkStairs,
  'Handrail 1.25 m': straightRail,
  'Handrail 2.5 m': straightRail,
  'Handrail Corner 1.25 m': cornerRail,
  'Handrail Corner 2.5 m': cornerRail,
  'Handrail Diagonal 2.5 m': diagonalRail,
  'Interior Wall Corner 2.5 m': (w, from, to) => cornerWall(w, from, to, false),
  'Interior Wall Corner with Side 2.5 m': (w, from, to) => cornerWall(w, from, to, true),
  'Interior Wall Cutout 2.5 m': cutoutWall,
  'Interior Wall Flat 2.5 m': flatWall,
  'Interior Wall Flat Half 2.5 m': flatWall,
  'Interior Wall Pillar Curved Thick 2.5 m': roundPillar,
  'Interior Wall Pillar Curved Thin 2.5 m': roundPillar,
  'Interior Wall Pillar Flat 2.5 m': flatPillar,
  'Interior Wall Pillar Slope 2.5 m': slopePillar,
  'Passage Arch 2.5 m': arch,
  'Passage Half Arch 2.5 m': arch,
  'Passage Corner 2.5 m': (w, from, to) => passage(w, from, to, ['left', 'back']),
  'Passage Junction 2.5 m': (w, from, to) => passage(w, from, to, []),
  'Passage T-Junction 2.5 m': (w, from, to) => passage(w, from, to, ['left']),
  'Short Passage 2.5 m': (w, from, to) => passage(w, from, to, ['left', 'right']),
  'Straight Passage 2.5 m': (w, from, to) => passage(w, from, to, ['left', 'right']),
  'Single Window Passage 2.5 m': (w, from, to) => passage(w, from, to, ['left', 'right'], ['right']),
  'Double Window Passage 2.5 m': (w, from, to) => passage(w, from, to, ['left', 'right'], ['left', 'right']),
  'Narrow Sliding Door 2.5 m': door,
  'Ramp 5 m': ramp,
  'Stairs 5 m': stairs,
  'Deck Panel 2.5 m': deckPanel,
  'Cover Wall Half 1.25 m': coverWall,
  'Structural Support Straight 2.5 m': support,
  'Structural Support Wide 2.5 m': support,
  'Truss Block 0.5 m': truss,
  'Truss Block 2.5 m': truss,
  'Wall Insert Panel 1.5 m': panelInsert,
  'Wall Insert Pipes 1.5 m': pipeInsert,
  'Wall Insert Vent 1.5 m': ventInsert,
  'Wall Insert Window 1.5 m': windowInsert,
}
