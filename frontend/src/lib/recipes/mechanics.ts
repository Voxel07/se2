// Weapons, tools, wheels and what moves. See ../recipes.ts.
import type { Recipe } from '../recipes.ts'
import { cutSquare, type Look, type Place, type Point, QUARTER, reversed, round, type Workpiece } from './workpiece.ts'

/** A rectangle across an axis, at a place along it: x takes y and z, y takes x and z, z takes x and y. */
type End = [at: number, u0: number, v0: number, u1: number, v1: number]

/** A solid between two rectangles without their corners. */
function loft(w: Workpiece, look: Look, axis: 0 | 1 | 2, ends: End[], cut = 0) {
  w.solid(look, ends.flatMap(([at, u0, v0, u1, v1]) => [[u0 + cut, v0], [u1 - cut, v0], [u1, v0 + cut], [u1, v1 - cut], [u1 - cut, v1], [u0 + cut, v1], [u0, v1 - cut], [u0, v0 + cut]].map(([u, v]) => {
    const p = [u, v]
    p.splice(axis, 0, at)
    return p as Place
  })))
}

/** A box without the edges that run along an axis. */
function chamfer(w: Workpiece, look: Look, from: Place, to: Place, cut: number, axis: 0 | 1 | 2 = 2) {
  const [u, v] = [0, 1, 2].filter((a) => a !== axis)
  loft(w, look, axis, [from[axis], to[axis]].map((at): End => [at, from[u], from[v], to[u], to[v]]), cut)
}

/** A flat spot that faces the front, or the back with way 1. */
const spot = (w: Workpiece, look: Look, [x, y, z]: Place, r: number, way = -1, sides = 8) =>
  w.placed([x, y, z], 'y', way < 0 ? 2 : 0, () => w.turn(look, round(sides), [[0, r], [0, 0]]))

/** Turns that point z out of a side of the block. */
const SIDES = { front: ['y', 2], back: ['y', 0], left: ['y', -1], right: ['y', 1], up: ['x', -1], down: ['x', 1] } as const

/** Where conveyors connect: a ring around a dark cover with a handle. at is on the side of the box. */
function port(w: Workpiece, side: keyof typeof SIDES, at: Place, r: number, ring: Look = 'yellow', deep = 0.04) {
  const outline = cutSquare(0.3)
  const [axis, quarters] = SIDES[side]
  w.placed(at, axis, quarters, () => {
    w.turn(ring, outline, [[-deep, r], [0, r], [0, r * 0.76], [-0.006, r * 0.76]])
    w.turn('dark', outline, [[-0.006, r * 0.76], [-0.006, 0]])
    w.box('metal', [-r * 0.45, -r * 0.1, -0.008], [r * 0.45, r * 0.1, -0.001])
  })
}

const middle = (from: number[], to: number[]) => from.map((v, i) => (v + to[i]) / 2) as Place

/** A bundle of barrels that ends at z, with its holes. */
function barrels(w: Workpiece, [x, y, z]: Place, back: number, r: number) {
  w.rod('metal', [x, y, z + r], [x, y, back], r * 0.86, r * 0.86, 12)
  w.rod('paint', [x, y, z + 0.004], [x, y, z + r * 1.1], r, r, 12)
  for (let n = 0; n < 6; n++) spot(w, 'black', [x + Math.cos((n / 3) * Math.PI) * r * 0.6, y + Math.sin((n / 3) * Math.PI) * r * 0.6, z], r * 0.22, -1, 6)
}

const gatlingCannon: Recipe = (w, from, to) => {
  const [x, y] = middle(from, to), size = to[0] - from[0], breech = to[2] - size
  chamfer(w, 'paint', [from[0], from[1] + 0.01, breech], [to[0], to[1], to[2] - 0.01], 0.05)
  w.rod('dark', [x, y, breech - 0.14], [x, y, breech + 0.02], size * 0.42)
  barrels(w, [x, y, from[2]], breech - 0.1, size * 0.34)
  w.rod('dark', [x, y, breech - 0.3], [x, y, breech - 0.22], size * 0.38)
  w.box('dark', [x - 0.06, y + size * 0.3, breech - 0.28], [x + 0.06, to[1] - 0.03, breech + 0.02])
  port(w, 'back', [x, y, to[2]], size * 0.4)
  port(w, 'down', [x, from[1], to[2] - size / 2], size * 0.4)
}

const gatlingTurret: Recipe = (w, from, to) => {
  const [x, , z] = [0.125, 0, 0.125], [x0, y0] = from, x1 = to[0]
  // The base, as wide as the block.
  chamfer(w, 'paint', [x0 + 0.015, y0 + 0.01, x0 + 0.015], [x1 - 0.015, 0.75, x1 - 0.015], 0.4, 1)
  chamfer(w, 'dark', [x0, y0 + 0.02, x0], [x1, y0 + 0.22, x1], 0.4, 1)
  w.rod('dark', [x, 0.75, z], [x, 1, z], 0.95, 0.95, 12)
  w.rod('paint', [x, 0.95, z], [x, 1.25, z], 1.1, 1, 12)
  for (const s of [-1, 1]) loft(w, 'paint', 1, [[1.2, x + s * 0.68 - 0.17, -0.75, x + s * 0.68 + 0.17, 1.05], [2.75, x + s * 0.68 - 0.14, -0.1, x + s * 0.68 + 0.14, 0.55]])
  w.rod('metal', [x - 0.95, 2.5, 0.2], [x + 0.95, 2.5, 0.2], 0.24)
  // The gun, with its barrels to the front.
  chamfer(w, 'paint', [x - 0.45, 2.2, -0.35], [x + 0.45, 2.95, 1.3], 0.15)
  w.box('dark', [x - 0.3, 2.3, 1.25], [x + 0.3, 2.85, to[2]])
  barrels(w, [x, 2.57, from[2]], -0.3, 0.23)
  // Sight and feed on top.
  w.box('dark', [x - 0.75, 2.9, 0.55], [x - 0.2, to[1], 1.1])
  spot(w, 'light', [x - 0.48, 3.28, 0.54], 0.13)
  chamfer(w, 'paint', [x + 0.15, 2.9, 0.4], [x + 0.85, 3.3, 1.2], 0.1)
  port(w, 'down', [x, y0, z], 0.7, 'metal')
}

const interiorTurret: Recipe = (w, from, to) => {
  const x = 0.125, z = 0.125, y = from[1]
  w.rod('paint', [x, y + 0.012, z], [x, y + 0.24, z], 0.47, 0.47, 16)
  w.rod('dark', [x, y + 0.24, z], [x, y + 0.3, z], 0.4, 0.4, 16)
  // Feet that stick out to the sides.
  for (const [a, b] of [[[from[0], -0.1], [-0.25, 0.1]], [[0.5, -0.1], [to[0], 0.1]]]) w.box('metal', [a[0], y + 0.004, z + a[1]], [b[0], y + 0.08, z + b[1]])
  w.box('metal', [x - 0.1, y + 0.004, z + 0.35], [x + 0.1, y + 0.08, to[2]])
  w.box('metal', [x - 0.1, y + 0.004, z - 0.5], [x + 0.1, y + 0.08, z - 0.35])
  for (const s of [-1, 1]) loft(w, 'paint', 1, [[y + 0.28, x + s * 0.27 - 0.06, z - 0.3, x + s * 0.27 + 0.06, z + 0.3], [0.25, x + s * 0.24 - 0.05, z - 0.08, x + s * 0.24 + 0.05, z + 0.1]])
  w.rod('metal', [x - 0.31, 0.2, z], [x + 0.31, 0.2, z], 0.07)
  chamfer(w, 'paint', [x - 0.17, 0.18, -0.34], [x + 0.17, 0.53, to[2]], 0.08)
  w.box('dark', [x - 0.1, 0.5, 0.15], [x + 0.1, to[1], 0.6])
  w.rod('dark', [x, 0.34, from[2] + 0.004], [x, 0.34, -0.3], 0.07)
  spot(w, 'black', [x, 0.34, from[2]], 0.045)
  port(w, 'down', [x, y, z], 0.2, 'metal')
}

const rocketLauncher: Recipe = (w, from, to) => {
  const [x, y] = middle(from, to)
  const block = (look: Look, inset: number, z0: number, z1: number) =>
    chamfer(w, look, [from[0] + inset, from[1] + inset, z0], [to[0] - inset, to[1] - inset, z1], 0.06)
  // Painted tubes in front, a collar, and the dark exhaust behind.
  block('paint', 0.015, from[2] + 0.01, 0.1)
  block('dark', 0.05, from[2] + 0.004, from[2] + 0.04)
  chamfer(w, 'paint', [from[0], from[1] + 0.01, 0.08], [to[0], to[1], 0.35], 0.06)
  block('dark', 0.035, 0.33, to[2] - 0.004)
  for (const dx of [-0.09, 0.09]) for (const dy of [-0.09, 0.09]) {
    spot(w, 'black', [x + dx, y + dy, from[2]], 0.07)
    spot(w, 'black', [x + dx, y + dy, to[2]], 0.07, 1)
  }
  port(w, 'down', [x, from[1], 0.375], 0.18, 'metal', 0.06)
}

const largeLauncher: Recipe = (w, from, to) => {
  const [x, y] = middle(from, to)
  chamfer(w, 'paint', [from[0] + 0.015, from[1] + 0.015, from[2] + 0.03], [to[0] - 0.015, to[1] - 0.015, to[2] - 0.015], 0.45)
  chamfer(w, 'dark', [from[0] + 0.15, from[1] + 0.15, from[2] + 0.01], [to[0] - 0.15, to[1] - 0.15, from[2] + 0.05], 0.4)
  for (const [row, count] of [3, 4, 5, 4, 3].entries()) {
    for (let i = 0; i < count; i++) spot(w, 'black', [x + (i - (count - 1) / 2) * 0.4, y + (row - 2) * 0.35, from[2]], 0.14)
  }
  for (const [a, b] of [[from[0], from[0] + 0.04], [to[0] - 0.04, to[0]]]) {
    w.box('dark', [a, y - 0.55, -1.2], [b, y + 0.55, 1.4])
    for (const dy of [-0.28, 0.16]) w.box('metal', [a - 0.003, y + dy, -0.9], [b + 0.003, y + dy + 0.12, 1.1])
  }
  w.box('dark', [x - 0.3, to[1] - 0.04, -1.6], [x + 0.3, to[1], 2.2])
  port(w, 'back', [x, y, to[2]], 0.72, 'metal')
  port(w, 'down', [x, from[1], 1.375], 0.72, 'metal')
}

const rocketTurret: Recipe = (w, from, to) => {
  const x = 0.125, y = from[1]
  chamfer(w, 'paint', [from[0], y + 0.01, from[2] + 0.01], [to[0], y + 0.32, to[2]], 0.08, 1)
  w.box('dark', [x - 0.35, y + 0.07, from[2]], [x + 0.35, y + 0.25, from[2] + 0.05])
  w.rod('paint', [x, y + 0.3, x], [x, y + 0.4, x], 0.55, 0.45, 16)
  loft(w, 'dark', 1, [[y + 0.38, x - 0.13, -0.15, x + 0.13, 0.55], [0.95, x - 0.08, 0, x + 0.08, 0.25]])
  w.rod('metal', [x - 0.2, 0.98, x], [x + 0.2, 0.98, x], 0.13)
  // One launcher on each side, open to the front.
  for (const s of [-1, 1]) {
    const c = x + s * 0.36
    chamfer(w, 'paint', [c - 0.23, 0.75, -0.6], [c + 0.23, to[1], 0.8], 0.09)
    chamfer(w, 'dark', [c - 0.18, 0.8, 0.78], [c + 0.18, to[1] - 0.05, to[2] - 0.005], 0.07)
    spot(w, 'black', [c, (0.75 + to[1]) / 2, -0.606], 0.15, -1, 10)
  }
  port(w, 'down', [x, y, x], 0.22, 'metal')
}

const largeRocketTurret: Recipe = (w, from, to) => {
  const x = 0.125, y = from[1], lo = -1.125, hi = 1.375
  chamfer(w, 'paint', [lo + 0.012, y + 0.01, lo + 0.012], [hi - 0.012, 1, hi - 0.012], 0.2, 1)
  chamfer(w, 'dark', [lo, y + 0.2, lo], [hi, y + 0.5, hi], 0.2, 1)
  w.rod('metal', [x, 1, x], [x, 1.12, x], 0.95, 0.95, 16)
  w.rod('paint', [x, 1.1, x], [x, 1.55, x], 0.7, 0.4, 12)
  for (const dx of [-0.32, 0.2]) w.box('light', [x + dx, 1.2, x - 0.68], [x + dx + 0.12, 1.4, x - 0.45])
  w.box('dark', [x - 0.22, 1.4, x - 0.22], [x + 0.22, 2.5, x + 0.22])
  w.rod('metal', [x - 0.75, 2.45, x], [x + 0.75, 2.45, x], 0.24)
  // Two pods with six tubes each.
  for (const [a, b] of [[from[0], from[0] + 0.92], [to[0] - 0.92, to[0]]]) {
    chamfer(w, 'paint', [a, 1.6, -0.95], [b, to[1], 1.15], 0.18)
    chamfer(w, 'dark', [a + 0.07, 1.67, -1], [b - 0.07, to[1] - 0.07, -0.93], 0.14)
    for (const dx of [0.29, 0.63]) for (const dy of [0.45, 0.91, 1.37]) spot(w, 'black', [a + dx, 1.6 + dy, -1.005], 0.12)
  }
  port(w, 'down', [x, y, x], 0.72, 'metal')
}

/** A ball in a cage: caps below and above, ribs at the corners and a glowing slit in front and behind. */
const warhead: Recipe = (w, from, to) => {
  const [x, y, z] = middle(from, to), h = (to[0] - from[0]) / 2, ends: Look = h > 1 ? 'dark' : 'paint'
  w.placed([x, y, z], 'x', -1, () => {
    w.turn('dark', round(12), [[-0.75 * h, 0], [-0.75 * h, 0.42 * h], [-0.35 * h, 0.7 * h], [0.35 * h, 0.7 * h], [0.75 * h, 0.42 * h], [0.75 * h, 0]])
    w.turn('metal', round(12), [[-h, 0], [-h, 0.5 * h], [-0.9 * h, 0.62 * h], [-0.72 * h, 0.62 * h], [-0.72 * h, 0]])
    w.turn('metal', round(12), [[0.72 * h, 0], [0.72 * h, 0.62 * h], [0.9 * h, 0.62 * h], [h, 0.5 * h], [h, 0]])
  })
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const at = (v: number, wide: number) => ([[1, 0.36], [0.36, 1], [0.74, 0.3], [0.3, 0.74]] as Point[])
      .map(([a, b]): Place => [x + sx * a * wide * h, y + v * h, z + sz * b * wide * h])
    w.solid('paint', [...at(-0.42, 1), ...at(0.42, 1)])
    for (const s of [-1, 1]) w.solid(ends, [...at(s * 0.42, 1), ...at(s * 0.9, 0.66)])
  }
  for (const s of [-1, 1]) w.box('light', [x - 0.38 * h, y - 0.08 * h, z + s * 0.62 * h - 0.1 * h], [x + 0.38 * h, y + 0.08 * h, z + s * 0.62 * h + 0.1 * h])
}

/** bh is half the width of the body, front where it ends and neck where the head begins. */
const drill = (bh: number, front: number, neck: number): Recipe => (w, from, to) => {
  const [x, y] = middle(from, to), h = (to[0] - from[0]) / 2, tip = from[2]
  chamfer(w, 'paint', [x - bh + 0.01, y - bh + 0.01, front], [x + bh - 0.01, y + bh - 0.01, to[2] - 0.012], bh * 0.18)
  chamfer(w, 'yellow', [x - bh * 0.86, y - bh * 0.86, front - 0.07], [x + bh * 0.86, y + bh * 0.86, front + 0.02], bh * 0.3)
  w.box('dark', [x - bh * 0.25, y - bh, front + 0.15], [x + bh * 0.25, y + bh, to[2] - 1.1])
  w.rod('dark', [x, y, neck - 0.05], [x, y, front], h * 0.66, h * 0.66, 12)
  // A blunt cone with teeth around and in front.
  w.placed([x, y, 0], 'x', 0, () => {
    w.turn('metal', round(12), [[tip + h * 0.2, 0], [tip + h * 0.2, h * 0.36], [(tip + neck) / 2, h * 0.76], [neck - h * 0.12, h * 0.86], [neck, h * 0.72], [neck, 0]])
  })
  for (let n = 0; n < 8; n++) {
    const a = (n / 4) * Math.PI, at = (r: number, side: number, z: number): Place => [x + Math.cos(a) * r - Math.sin(a) * side, y + Math.sin(a) * r + Math.cos(a) * side, z]
    w.solid('metal', [at(h, 0, (tip + neck) / 2), at(h * 0.66, -h * 0.14, neck), at(h * 0.66, h * 0.14, neck), at(h * 0.6, 0, (tip * 2 + neck) / 3)])
  }
  for (const [dx, dy] of [[0, 0], [0.2, 0.1], [-0.12, 0.2], [-0.2, -0.1], [0.12, -0.2]]) {
    const at: Place = [x + dx * h, y + dy * h, tip + h * 0.22]
    w.rod('dark', at, [at[0], at[1], dx || dy ? tip + 0.08 : tip], h * 0.09, h * 0.02, 6)
  }
}

const smallDrill: Recipe = (w, from, to) => {
  drill(0.75, -0.45, -0.8)(w, from, to)
  port(w, 'back', [0.125, 0.125, to[2]], 0.22)
  port(w, 'left', [-0.625, 0.125, 1.125], 0.2)
  port(w, 'right', [0.875, 0.125, 1.125], 0.2)
}

const largeDrill: Recipe = (w, from, to) => {
  drill(1.25, 0.05, -1.2)(w, from, to)
  port(w, 'back', [0.125, 0.125, to[2]], 0.72)
  port(w, 'up', [0.125, 1.375, 1.375], 0.22)
  port(w, 'down', [0.125, -1.125, 1.375], 0.22)
}

/** The square back of a grinder or welder, with its three ports. side is the z of the side ports. */
function toolBody(w: Workpiece, from: number[], to: number[], front: number, side: number) {
  const [x, y] = middle(from, to), h = (to[0] - from[0]) / 2
  chamfer(w, 'paint', [from[0] + 0.01, from[1], front], [to[0] - 0.01, to[1], to[2] - 0.012], h * 0.12)
  for (const [a, b] of [[from[1] - 0.004, from[1] + 0.05], [to[1] - 0.05, to[1] + 0.004]]) w.box('dark', [x - h * 0.3, a, front + 0.12], [x + h * 0.3, b, to[2] - 0.2])
  port(w, 'back', [x, y, to[2]], Math.min(0.62, h * 0.6))
  port(w, 'left', [from[0], y, side], 0.2)
  port(w, 'right', [to[0], y, side], 0.2)
  return [x, y, h]
}

/** Two thin wheels side by side. */
const smallGrinder: Recipe = (w, from, to) => {
  const [x, y] = toolBody(w, from, to, 0.45, 1.125), r = 0.58, z = from[2] + r
  loft(w, 'dark', 2, [[-0.6, x - 0.3, y - 0.35, x + 0.3, y + 0.35], [0.47, x - 0.55, y - 0.6, x + 0.55, y + 0.6]], 0.15)
  loft(w, 'paint', 2, [[-0.45, x - 0.25, y + 0.2, x + 0.25, y + 0.45], [0.46, x - 0.35, y + 0.35, x + 0.35, y + 0.68]])
  for (const s of [-1, 1]) {
    w.rod('metal', [x + s * 0.2 - 0.045, y, z], [x + s * 0.2 + 0.045, y, z], r, r, 16)
    for (const dy of [-0.1, 0.1]) w.rod('black', [x + s * 0.44, y + dy * 1.8, 0.5], [x + s * 0.34, y + dy, z + 0.1], 0.06, 0.06, 6)
  }
  w.rod('dark', [x - 0.36, y, z], [x + 0.36, y, z], 0.17)
}

/** A rounded nose between two large plates. */
const largeGrinder: Recipe = (w, from, to) => {
  const [x, y] = toolBody(w, from, to, 0.1, 1.375), r = 1.05, z = from[2] + r
  loft(w, 'paint', 2, [[-1.35, x - 0.3, y - 0.3, x + 0.3, y + 0.4], [-0.6, x - 0.55, y - 0.6, x + 0.55, y + 0.85], [0.12, x - 0.6, y - 0.9, x + 0.6, y + 0.95]], 0.18)
  w.box('dark', [x - 0.16, y - 0.2, -1.42], [x + 0.16, y + 0.2, -1.3])
  for (const s of [-1, 1]) {
    w.rod('metal', [x + s * 0.72, y, z], [x + s * 0.9, y, z], r, r, 12)
    w.rod('dark', [x + s * 0.86, y, z], [x + s * 1.02, y, z], 0.3)
    loft(w, 'paint', 2, [[z, x + s * 1.02 - 0.1, y - 0.22, x + s * 1.02 + 0.1, y + 0.22], [0.15, x + s * 1.02 - 0.12, y - 0.45, x + s * 1.02 + 0.12, y + 0.45]])
  }
}

/** A claw above and one below the yellow emitter. */
const smallWelder: Recipe = (w, from, to) => {
  const [x, y] = toolBody(w, from, to, 0.4, 1.125)
  chamfer(w, 'paint', [x - 0.68, y - 0.72, -0.4], [x + 0.68, y + 0.72, 0.42], 0.25)
  chamfer(w, 'dark', [x - 0.52, y - 0.56, -0.46], [x + 0.52, y + 0.56, -0.37], 0.2)
  for (const dy of [-0.11, 0.03]) w.box('yellow', [x - 0.3, y + dy, -0.5], [x + 0.3, y + dy + 0.08, -0.44])
  for (const s of [-1, 1]) {
    loft(w, 'paint', 2, [[-1.2, x - 0.17, y + s * 0.55 - 0.08, x + 0.17, y + s * 0.55 + 0.08], [-0.38, x - 0.25, y + s * 0.55 - 0.17, x + 0.25, y + s * 0.55 + 0.17]])
    loft(w, 'dark', 2, [[from[2], x - 0.09, y + s * 0.32 - 0.05, x + 0.09, y + s * 0.32 + 0.05], [-1.18, x - 0.17, y + s * 0.55 - 0.08, x + 0.17, y + s * 0.55 + 0.08]])
    w.box('yellow', [x + s * 0.5 - 0.03, y - 0.4, -0.48], [x + s * 0.5 + 0.03, y + 0.4, -0.4])
  }
}

/** Four claws around a long dark head. */
const largeWelder: Recipe = (w, from, to) => {
  const [x, y] = toolBody(w, from, to, -0.55, 1.375)
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const square = (z: number, at: number, r: number): End => [z, x + sx * at - r, y + sy * at - r, x + sx * at + r, y + sy * at + r]
    loft(w, 'paint', 2, [square(-1.45, 0.82, 0.17), square(-0.53, 0.88, 0.28)], 0.08)
    loft(w, 'dark', 2, [square(from[2], 0.6, 0.09), square(-1.43, 0.82, 0.16)])
  }
  loft(w, 'dark', 2, [[-1.25, x - 0.28, y - 0.75, x + 0.28, y + 0.75], [-0.8, x - 0.5, y - 1.05, x + 0.5, y + 1.05], [-0.53, x - 0.42, y - 0.95, x + 0.42, y + 0.95]], 0.18)
  for (const s of [-1, 1]) w.box('yellow', [x + s * 0.15 - 0.04, y - 0.55, -1.28], [x + s * 0.15 + 0.04, y + 0.55, -1.2])
}

/** A round collar in front that docks, on a square back. */
const connector = (large: boolean): Recipe => (w, from, to) => {
  const [x, y] = middle(from, to), h = (to[0] - from[0]) / 2, tip = from[2], back = tip + (large ? 0.45 : 0.14)
  chamfer(w, 'paint', [from[0] + 0.01, from[1] + 0.01, back], [to[0] - 0.01, to[1] - 0.01, to[2] - 0.01], h * 0.1)
  w.placed([x, y, 0], 'x', 0, () => {
    const circle = round(16), lip = tip + h * 0.2
    w.turn('dark', circle, [[tip + h * 0.22, 0], [tip + h * 0.22, h * 0.6]])
    w.turn('metal', circle, [[tip + h * 0.22, h * 0.6], [tip, h * 0.66]])
    w.turn('yellow', circle, [[tip, h * 0.66], [tip, h * 0.9], [lip, h * 0.97], [lip, h * 0.88]])
    w.turn('paint', circle, [[lip, h * 0.88], [back + 0.01, h * 0.88]])
  })
  w.box('yellow', [x - h * 0.4, y - h * 0.07, tip + h * 0.18], [x + h * 0.4, y + h * 0.07, tip + h * 0.23])
  if (!large) return port(w, 'back', [x, y, to[2]], h * 0.8, 'metal')
  port(w, 'back', [x, y, to[2]], h * 0.8)
  const z = 0.375
  port(w, 'left', [from[0], y, z], 0.2)
  port(w, 'right', [to[0], y, z], 0.2)
  port(w, 'up', [x, to[1], z], 0.2)
  port(w, 'down', [x, from[1], z], 0.2)
}

/** The dark magnet is below; the ship holds the plate from above. */
const magneticPlate: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), wide = to[0] - from[0], top = to[1], y = from[1]
  const square = (look: Look, inset: number, y0: number, y1: number, cut: number) =>
    chamfer(w, look, [from[0] + inset, y0, from[2] + inset], [to[0] - inset, y1, to[2] - inset], cut, 1)
  square('paint', 0.008, y + 0.035, top - 0.05, wide * 0.1)
  square('dark', wide * 0.07, y, y + 0.05, wide * 0.08)
  square('paint', wide * 0.24, top - 0.06, top - 0.012, wide * 0.05)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const at: Place = [x + sx * wide * 0.39, top - 0.06, z + sz * wide * 0.39]
    w.rod('metal', at, [at[0], top, at[2]], wide * 0.06)
  }
  const band: [number, number] = [y + (top - y) * 0.3, y + (top - y) * 0.55]
  w.box('dark', [from[0], band[0], z - wide * 0.3], [to[0], band[1], z + wide * 0.3])
  w.box('dark', [x - wide * 0.3, band[0], from[2]], [x + wide * 0.3, band[1], to[2]])
  for (const s of [-1, 1]) w.rod('metal', [x + s * wide * 0.34, top - wide * 0.035, z - wide * 0.2], [x + s * wide * 0.34, top - wide * 0.035, z + wide * 0.2], wide * 0.035)
}

/** A foot with its toe to the front, and a leg up to the mount at the back. */
const landingGear: Recipe = (w, from, to) => {
  const [x] = middle(from, to), wide = to[0] - from[0], high = to[1] - from[1], long = to[2] - from[2]
  const Y = (f: number) => from[1] + f * high, Z = (f: number) => from[2] + f * long, X = (f: number) => x + f * wide
  chamfer(w, 'dark', [X(-0.5), Y(0.015), Z(0)], [X(0.5), Y(0.07), Z(1) - long * 0.02], long * 0.03, 0)
  for (const f of [0.04, 0.3, 0.56, 0.82]) w.box('metal', [X(-0.46), Y(0), Z(f)], [X(0.46), Y(0.03), Z(f + 0.13)])
  loft(w, 'paint', 2, [[Z(0.01), X(-0.47), Y(0.06), X(0.47), Y(0.13)], [Z(0.3), X(-0.49), Y(0.06), X(0.49), Y(0.23)], [Z(0.46), X(-0.49), Y(0.06), X(0.49), Y(0.14)]])
  chamfer(w, 'paint', [X(-0.49), Y(0.06), Z(0.5)], [X(0.49), Y(0.14), Z(0.97)], long * 0.02, 0)
  for (const s of [-1, 1]) loft(w, 'paint', 1, [[Y(0.12), X(s * 0.27 - 0.1), Z(0.35), X(s * 0.27 + 0.1), Z(0.82)], [Y(0.45), X(s * 0.27 - 0.08), Z(0.5), X(s * 0.27 + 0.08), Z(0.66)]])
  w.rod('metal', [X(-0.49), Y(0.42), Z(0.58)], [X(0.49), Y(0.42), Z(0.58)], high * 0.1, high * 0.1, 12)
  w.rod('dark', [X(-0.5), Y(0.42), Z(0.58)], [X(0.5), Y(0.42), Z(0.58)], high * 0.04)
  loft(w, 'dark', 1, [[Y(0.42), X(-0.17), Z(0.48), X(0.17), Z(0.68)], [Y(0.72), X(-0.3), Z(0.62), X(0.3), Z(0.9)]])
  chamfer(w, 'paint', [X(-0.5), Y(0.68), Z(0.5)], [X(0.5), Y(1), Z(1)], high * 0.05, 0)
  w.rod('metal', [x, Y(0.14), Z(0.2)], [x, Y(0.4), Z(0.43)], wide * 0.09)
  w.rod('dark', [x, Y(0.4), Z(0.43)], [x, Y(0.7), Z(0.56)], wide * 0.13)
}

/** Ears in front and behind carry the head; the port to the ship is below. */
const hinge: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), wide = to[0] - from[0], deep = to[2] - from[2], y = from[1]
  const r = wide * 0.34, top = to[1] - r, base = y + wide * 0.14
  chamfer(w, 'paint', [from[0], y + 0.01, from[2] + deep * 0.07], [to[0], base, to[2] - deep * 0.07], wide * 0.18, 1)
  w.box('dark', [x - wide * 0.3, base - 0.01, z - deep * 0.3], [x + wide * 0.3, base + 0.008, z + deep * 0.3])
  for (const [end, way] of [[from[2], 1], [to[2], -1]]) {
    const span = (a: number, b: number) => [end + way * a * deep, end + way * b * deep].sort((p, q) => p - q)
    const [a, b] = span(0.03, 0.2)
    w.rod('paint', [x, top, a], [x, top, b], r, r, 16)
    loft(w, 'paint', 1, [[y + 0.012, x - r, a, x + r, b], [top, x - r * 0.8, a, x + r * 0.8, b]])
    w.rod('dark', [x, top, end], [x, top, end + way * deep * 0.05], r * 0.6, r * 0.6, 12)
    spot(w, 'metal', [x, top, end - way * 0.003], r * 0.28, -way)
  }
  port(w, 'down', [x, y, z], wide * 0.32, 'metal')
}

/** A drum between the ears of the hinge, with its port on top. */
const hingeHead: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), r = (to[0] - from[0]) / 2, deep = to[2] - from[2], y = from[1] + r
  w.placed([x, y, 0], 'x', 0, () => {
    w.turn('paint', round(16), [[from[2], 0], [from[2], r * 0.72], [from[2] + deep * 0.15, r], [to[2] - deep * 0.15, r], [to[2], r * 0.72], [to[2], 0]])
    w.turn('dark', round(16), [[z - deep * 0.14, r * 0.98], [z - deep * 0.14, r + 0.006], [z + deep * 0.14, r + 0.006], [z + deep * 0.14, r * 0.98]])
  })
  chamfer(w, 'paint', [x - r * 0.84, y, from[2] + deep * 0.08], [x + r * 0.84, to[1] - 0.008, to[2] - deep * 0.08], r * 0.2, 1)
  port(w, 'up', [x, to[1], z], Math.min(r * 0.75, deep * 0.4), 'metal')
}

/** An open ring that takes the head from above. */
const rotor: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), r = (to[0] - from[0]) / 2, y = from[1], high = to[1] - y
  chamfer(w, 'paint', [from[0], y + 0.01, from[2]], [to[0], y + high * 0.14, to[2]], r * 0.5, 1)
  w.placed([x, 0, z], 'x', -1, () => {
    const circle = round(16)
    w.turn('paint', circle, [[y + high * 0.1, r * 0.86], [y + high * 0.7, r * 0.86], [y + high * 0.7, r * 0.74]])
    w.turn('dark', circle, [[y + high * 0.7, r * 0.74], [to[1], r * 0.72], [to[1], r * 0.56], [y + high * 0.45, r * 0.54]])
    w.turn('black', circle, [[y + high * 0.45, r * 0.54], [y + high * 0.45, 0]])
    w.boxes('dark', [r * 0.8, -r * 0.18, y + high * 0.2], [r * 0.93, r * 0.18, y + high * 0.6], 4)
    w.boxes('metal', [r * 0.82, -r * 0.1, y + high * 0.62], [r * 0.9, r * 0.1, y + high * 0.82], 4, QUARTER / 2)
  })
  port(w, 'down', [x, y, z], r * 0.62, 'metal')
}

/** A square plate with the port, on a stem that sits in the rotor. */
const smallRotorHead: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), r = (to[0] - from[0]) / 2, plate = to[1] - (to[1] - from[1]) * 0.36
  w.rod('dark', [x, from[1], z], [x, plate, z], r * 0.68)
  w.rod('metal', [x, plate - 0.06, z], [x, plate + 0.005, z], r * 0.76)
  chamfer(w, 'paint', [from[0], plate, from[2]], [to[0], to[1] - 0.01, to[2]], r * 0.3, 1)
  port(w, 'up', [x, to[1], z], r * 0.82, 'metal')
}

const largeRotorHead: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), r = (to[0] - from[0]) / 2, plate = to[1] - (to[1] - from[1]) * 0.22
  w.rod('metal', [x, from[1], z], [x, plate, z], r * 0.62, r * 0.62, 16)
  w.rod('dark', [x, plate - 0.22, z], [x, plate, z], r * 0.82, r * 0.92, 16)
  w.rod('paint', [x, plate, z], [x, to[1] - 0.01, z], r, r * 0.94, 16)
  for (const [a, b] of [[-0.95, -0.6], [0.6, 0.95]]) {
    w.box('dark', [x + a * r, plate - 0.4, z - 0.15], [x + b * r, plate + 0.1, z + 0.15])
    w.box('dark', [x - 0.15, plate - 0.4, z + a * r], [x + 0.15, plate + 0.1, z + b * r])
  }
  port(w, 'up', [x, to[1], z], r * 0.6, 'metal')
}

/** A column that stands on its port and pushes upward. */
const piston: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), wide = to[0] - from[0], y = from[1], high = to[1] - y, cap = to[1] - high * 0.18
  chamfer(w, 'paint', [from[0], y + 0.008, from[2]], [to[0], y + high * 0.09, to[2]], wide * 0.06, 1)
  chamfer(w, 'dark', [x - wide * 0.34, y + 0.03, z - wide * 0.34], [x + wide * 0.34, cap, z + wide * 0.34], wide * 0.05, 1)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    chamfer(w, 'paint', [x + sx * wide * 0.32 - wide * 0.13, y + 0.02, z + sz * wide * 0.32 - wide * 0.13], [x + sx * wide * 0.32 + wide * 0.13, cap, z + sz * wide * 0.32 + wide * 0.13], wide * 0.05, 1)
  }
  for (const [dx, dz] of [[wide * 0.4, wide * 0.07], [wide * 0.07, wide * 0.4]]) w.box('metal', [x - dx, y + high * 0.12, z - dz], [x + dx, cap - high * 0.08, z + dz])
  chamfer(w, 'dark', [from[0] + 0.006, cap - 0.01, from[2] + 0.006], [to[0] - 0.006, to[1] - high * 0.02, to[2] - 0.006], wide * 0.1, 1)
  chamfer(w, 'metal', [x - wide * 0.34, to[1] - high * 0.03, z - wide * 0.34], [x + wide * 0.34, to[1], z + wide * 0.34], wide * 0.08, 1)
  port(w, 'down', [x, y, z], wide * 0.38, 'metal')
}

/** A plate with the port on top. The small one has a thick neck below. */
const pistonHead: Recipe = (w, from, to) => {
  const [x, , z] = middle(from, to), wide = to[0] - from[0], high = to[1] - from[1], small = wide < 1
  const plate = from[1] + high * (small ? 0.45 : 0.3)
  chamfer(w, 'metal', [x - wide * 0.3, from[1], z - wide * 0.3], [x + wide * 0.3, plate + 0.01, z + wide * 0.3], wide * 0.12, 1)
  chamfer(w, 'dark', [from[0], plate, from[2]], [to[0], to[1] - 0.008, to[2]], wide * 0.1, 1)
  port(w, 'up', [x, to[1], z], wide * 0.38, 'metal')
}

/** The flat side goes to the ship, the oval slot on the left takes the wheel. */
const suspension: Recipe = (w, from, to) => {
  const [, y, z] = middle(from, to), wide = to[0] - from[0], high = to[1] - from[1], deep = to[2] - from[2]
  const plate = to[0] - wide * 0.28, face = from[0] + wide * 0.3
  chamfer(w, 'paint', [plate, from[1], from[2] + 0.006], [to[0] - 0.006, to[1], to[2] - 0.006], deep * 0.1, 0)
  chamfer(w, 'dark', [to[0] - 0.03, y - high * 0.42, z - deep * 0.34], [to[0], y + high * 0.42, z + deep * 0.34], deep * 0.14, 0)
  loft(w, 'paint', 0, [[face, y - high * 0.36, z - deep * 0.34, y + high * 0.36, z + deep * 0.34], [plate + 0.005, y - high * 0.47, z - deep * 0.47, y + high * 0.47, z + deep * 0.47]], deep * 0.22)
  // A stadium: two half circles with straight sides between them.
  const a = deep * 0.34, long = (high * 0.36) / a - 1
  const oval: Point[] = [1, -1].flatMap((s) => Array.from({ length: 7 }, (_, i): Point => [s * Math.cos((i / 6) * Math.PI), s * (Math.sin((i / 6) * Math.PI) + long)]))
  w.placed([from[0], y, z], 'y', -1, () => {
    w.turn('paint', oval, [[-wide * 0.35, a], [0, a], [0, a * 0.74], [-wide * 0.2, a * 0.66]])
    w.turn('black', oval, [[-wide * 0.2, a * 0.66], [-wide * 0.2, 0]])
  })
  w.rod('metal', [face + 0.01, y, z], [from[0] + wide * 0.04, y, z], deep * 0.16, deep * 0.14, 12)
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const at = [y + sy * high * 0.42, z + sz * deep * 0.33]
    w.rod('metal', [plate, at[0], at[1]], [from[0] + wide * 0.15, at[0], at[1]], deep * 0.075)
  }
  for (const [a, b] of [[from[2], from[2] + deep * 0.06], [to[2] - deep * 0.06, to[2]]]) {
    for (const dy of [-0.13, 0.09]) w.box('dark', [plate - wide * 0.1, y + dy * high, a], [to[0] - wide * 0.08, y + (dy + 0.04) * high, b])
  }
}

export const mechanics: Record<string, Recipe> = {
  'Gatling Cannon 2 m': gatlingCannon,
  'Gatling Turret 5.5 m': gatlingTurret,
  'Interior Turret 1.5 m': interiorTurret,
  'Rocket Launcher 2 m': rocketLauncher,
  'Rocket Launcher 5 m': largeLauncher,
  'Rocket Turret 2 m': rocketTurret,
  'Rocket Turret 5 m': largeRocketTurret,
  'Warhead 0.5 m': warhead,
  'Warhead 2.5 m': warhead,
  'Drill 3.5 m': smallDrill,
  'Drill 5.25 m': largeDrill,
  'Grinder 3.5 m': smallGrinder,
  'Grinder 4 m': largeGrinder,
  'Welder 3.5 m': smallWelder,
  'Welder 4 m': largeWelder,
  'Connector 0.5 m': connector(false),
  'Connector 1.5 m': connector(true),
  'Magnetic Plate 0.5 m': magneticPlate,
  'Magnetic Plate 1.5 m': magneticPlate,
  'Landing Gear 1 m': landingGear,
  'Landing Gear 5 m': reversed(landingGear),
  'Hinge 0.5 m': hinge,
  'Hinge 2.5 m': hinge,
  'Hinge Head 0.5 m': hingeHead,
  'Hinge Head 2.5 m': hingeHead,
  'Rotor 0.5 m': rotor,
  'Rotor 2.5 m': rotor,
  'Rotor Head 0.5 m': smallRotorHead,
  'Rotor Head 2.5 m': largeRotorHead,
  'Piston 1.25 m': piston,
  'Piston 4.75 m': piston,
  'Piston Head 0.5 m': pistonHead,
  'Piston Head 2.5 m': pistonHead,
  'Wheel Suspension 1 m': suspension,
  'Wheel Suspension 1.5 m': suspension,
  'Wheel Suspension 2.5 m': suspension,
  'Wheel Suspension 5 m': suspension,
  'Wheel Suspension 7.5 m': suspension,
  'Wheel Suspension 12.5 m': suspension,
}
