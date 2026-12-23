// Screens, lights, cables and pipes. See ../recipes.ts.
import type { Recipe } from '../recipes.ts'
import { type Look, type Place, type Point, QUARTER, round, type Workpiece } from './workpiece.ts'

/** Four bars around a rectangle. axis is the one the frame faces along. They do not overlap. */
function ring(w: Workpiece, look: Look, from: Place, to: Place, axis: 0 | 1 | 2, t: number) {
  const [u, v] = [0, 1, 2].filter((i) => i !== axis)
  const bar = (u0: number, u1: number, v0: number, v1: number) => {
    const a: Place = [...from], b: Place = [...to]
    a[u] = u0, b[u] = u1, a[v] = v0, b[v] = v1
    w.box(look, a, b)
  }
  bar(from[u], to[u], from[v], from[v] + t)
  bar(from[u], to[u], to[v] - t, to[v])
  bar(from[u], from[u] + t, from[v] + t, to[v] - t)
  bar(to[u] - t, to[u], from[v] + t, to[v] - t)
}

/** A flat screen: the picture in a thin frame in front, a plate with a socket behind. */
const screen: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const wide = x1 - x0, high = y1 - y0, cx = (x0 + x1) / 2
  const f = Math.min(0.035, high * 0.08), rim = Math.min(0.14, high * 0.16)
  ring(w, 'paint', [x0, y0, z0], [x1, y1, z0 + 0.03], 2, f)
  w.box('black', [x0 + f - 0.002, y0 + f - 0.002, z0 + 0.012], [x1 - f + 0.002, y1 - f + 0.002, z0 + 0.035])
  w.box('paint', [x0, y0, z0 + 0.03], [x1, y1, z1 - 0.03])
  // Back: a rim and a raised plate with a dark groove between them.
  ring(w, 'paint', [x0, y0, z1 - 0.03], [x1, y1, z1], 2, rim)
  w.box('dark', [x0 + rim, y0 + rim, z1 - 0.034], [x1 - rim, y1 - rim, z1 - 0.022])
  w.box('paint', [x0 + rim + 0.025, y0 + rim + 0.025, z1 - 0.026], [x1 - rim - 0.025, y1 - rim - 0.025, z1 - 0.004])
  // A grip high up and the socket low down, on the right as seen from behind, tell which way is up.
  w.box('black', [cx - wide * 0.15, y0 + high * 0.64, z1 - 0.02], [cx + wide * 0.15, y0 + high * 0.7, z1])
  w.box('metal', [cx - wide * 0.2, y0 + high * 0.27, z1 - 0.02], [cx - wide * 0.08, y0 + high * 0.36, z1])
  // Notches in the upper and lower edge.
  for (const [a, b] of [[y1 - 0.02, y1 + 0.006], [y0 - 0.006, y0 + 0.02]]) w.box('dark', [cx - wide * 0.2, a, z0 + (z1 - z0) * 0.45], [cx + wide * 0.2, b, z1 - 0.01])
}

/** A wedge with the screen on the slope, which looks up and to the front. */
const corner: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const lip = 0.025, f = Math.min(0.035, (y1 - y0) * 0.07), cx = (x0 + x1) / 2, wide = x1 - x0, high = y1 - y0
  const side: Point[] = [[y0, z0], [y0 + lip, z0], [y1, z1 - lip], [y1, z1], [y0, z1]]
  w.solid('paint', [x0, x1].flatMap((x) => side.map(([y, z]): Place => [x, y, z])))
  // A place on the slope, raised by out.
  const at = (x: number, s: number, out: number): Place => [x, y0 + lip + (y1 - y0 - lip) * s + out * 0.7, z0 + (z1 - lip - z0) * s - out * 0.7]
  const s = f / (high * 1.41)
  w.solid('black', [x0 + f, x1 - f].flatMap((x) => [s, 1 - s].flatMap((t) => [at(x, t, -0.01), at(x, t, 0.006)])))
  w.box('dark', [cx - wide * 0.3, y0 + high * 0.15, z1 - 0.02], [cx + wide * 0.3, y0 + high * 0.55, z1 + 0.006])
  w.box('metal', [cx - wide * 0.22, y0 + high * 0.22, z1 - 0.01], [cx - wide * 0.1, y0 + high * 0.34, z1 + 0.012])
  w.box('dark', [cx - wide * 0.25, y0 - 0.006, z0 + (z1 - z0) * 0.4], [cx + wide * 0.25, y0 + 0.02, z1 - (z1 - z0) * 0.15])
}

/** A glowing face in front. Behind it two rails and a dark housing with cooling fins. */
const lightPanel: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const wide = x1 - x0, high = y1 - y0, f = 0.025, rail = wide * 0.17
  ring(w, 'paint', [x0, y0, z0], [x1, y1, z0 + 0.04], 2, f)
  w.box('light', [x0 + f - 0.002, y0 + f - 0.002, z0 + 0.008], [x1 - f + 0.002, y1 - f + 0.002, z0 + 0.045])
  w.box('paint', [x0, y0, z0 + 0.04], [x1, y1, z0 + 0.09])
  for (const x of [x0, x1 - rail]) w.box('paint', [x, y0, z0 + 0.09], [x + rail, y1, z1])
  for (const y of [y0 + 0.008, y1 - high * 0.14 - 0.008]) w.box('paint', [x0 + rail, y, z0 + 0.09], [x1 - rail, y + high * 0.14, z1 - 0.04])
  w.box('dark', [x0 + rail + 0.01, y0 + high * 0.2, z0 + 0.09], [x1 - rail - 0.01, y1 - high * 0.2, z1 - 0.04])
  for (let i = 0; i < 4; i++) {
    const x = x0 + rail + wide * (0.04 + i * 0.07)
    w.box('black', [x, y0 + high * 0.25, z1 - 0.045], [x + wide * 0.035, y1 - high * 0.25, z1 - 0.015])
  }
}

/** A tube in the angle of a back plate and a floor plate, shining to the front and up. */
const cornerLight: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  w.box('paint', [x0 + 0.005, y0, z1 - 0.035], [x1 - 0.005, y1, z1])
  w.box('paint', [x0 + 0.005, y0, z0], [x1 - 0.005, y0 + 0.035, z1 - 0.035])
  const side: Point[] = [[y0, z0], [y0 + 0.08, z0], [y0 + 0.11, z0 + 0.11], [y1, z1 - 0.08], [y1, z1], [y0, z1]]
  for (const x of [x0, x1 - 0.035]) w.solid('paint', [x, x + 0.035].flatMap((a) => side.map(([y, z]): Place => [a, y, z])))
  const y = y0 + 0.12, z = z1 - 0.12
  w.rod('light', [x0 + 0.08, y, z], [x1 - 0.08, y, z], 0.072)
  for (const [a, b] of [[x0 + 0.03, x0 + 0.085], [x1 - 0.085, x1 - 0.03]]) w.rod('dark', [a, y, z], [b, y, z], 0.05)
}

/** A long lamp with cut corners: a base on the wall, a glass dome and the tube inside. */
const interiorLight: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const c = (y1 - y0) * 0.3, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const outline = (by: number, z: number): Place[] => {
    const a = x0 + by, b = x1 - by, d = y0 + by, e = y1 - by
    return [[a, d + c], [a + c, d], [b - c, d], [b, d + c], [b, e - c], [b - c, e], [a + c, e], [a, e - c]].map(([x, y]): Place => [x, y, z])
  }
  w.solid('paint', [...outline(0, z1 - 0.06), ...outline(0, z1)])
  w.solid('dark', [...outline(0.015, z1 - 0.085), ...outline(0.015, z1 - 0.055)])
  w.solid('glass', [...outline(0.025, z1 - 0.085), ...outline(0.025, z0 + 0.12), ...outline(0.07, z0)])
  const z = z0 + (z1 - z0) * 0.55
  w.rod('light', [x0 + 0.11, cy, z], [x1 - 0.11, cy, z], 0.04)
  for (const x of [x0 + 0.11, x1 - 0.11]) w.box('metal', [x - 0.02, cy - 0.025, z], [x + 0.02, cy + 0.025, z1 - 0.08])
  w.box('light', [cx - 0.12, cy - 0.015, z1 - 0.09], [cx + 0.12, cy + 0.015, z1 - 0.08])
}

/** The lens of a spotlight: a ring around a glowing disc with louvres in front of it. */
function lens(w: Workpiece, cx: number, cy: number, z0: number, z1: number, out: number, deep: number) {
  const inner = out * 0.82, disc = round(16)
  w.placed([cx, cy, 0], 'z', 0, () => {
    w.turn('paint', disc, [[z0 + deep, inner], [z0, inner], [z0, out], [z1, out], [z1, 0]])
    w.turn('light', disc, [[z0 + deep, 0], [z0 + deep, inner]])
    w.turn('dark', disc, [[z1, out * 0.55], [z1 + 0.006, out * 0.55], [z1 + 0.006, 0]])
  })
  for (let i = -2; i <= 2; i++) {
    const y = cy + i * inner * 0.34, half = inner * Math.sqrt(1 - (i * 0.34) ** 2) * 0.98
    w.box('dark', [cx - half, y - inner * 0.04, z0 + deep * 0.2], [cx + half, y + inner * 0.04, z0 + deep * 0.6])
  }
}

const smallSpotlight: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = (x1 - x0) / 2, c = r * 0.4
  const outline: Point[] = [[r, r - c], [r - c, r], [c - r, r], [-r, r - c], [-r, c - r], [c - r, -r], [r - c, -r], [r, c - r]]
  w.solid('paint', [z0 + 0.07, z1].flatMap((z) => outline.map(([x, y]): Place => [cx + x, cy + y, z])))
  lens(w, cx, cy, z0, z1, r * 0.88, 0.05)
  // The hinge strips on both sides.
  for (const x of [x0 - 0.006, x1 - 0.02]) w.box('dark', [x, cy - 0.05, z0 + 0.1], [x + 0.026, cy + 0.05, z1 - 0.07])
}

const largeSpotlight: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = (x1 - x0) / 2
  lens(w, cx, cy, z0, z1, r * 0.88, 0.2)
  // Long bars at the sides, short lugs on top and below.
  for (const x of [x0, x1 - r * 0.2]) w.box('paint', [x, cy - r * 0.22, z0 + 0.45], [x + r * 0.2, cy + r * 0.22, z1 - 0.15])
  for (const y of [y0, y1 - r * 0.2]) w.box('paint', [cx - r * 0.2, y, z0 + 0.8], [cx + r * 0.2, y + r * 0.2, z1 - 0.5])
  w.placed([cx, cy, 0], 'z', 0, () => {
    for (const z of [z0 + 0.35, z1 - 0.4]) w.turn('dark', round(16), [[z, r * 0.86], [z, r * 0.91], [z + 0.08, r * 0.91], [z + 0.08, r * 0.86]])
  })
}

/** Neon tubes: the tube in front, a light frame behind it and a dark plate against the wall. */
const TUBE = 0.03

/** A run of tube through the places. */
function tube(w: Workpiece, path: Place[]) {
  for (let i = 1; i < path.length; i++) w.rod('light', path[i - 1], path[i], TUBE)
}

/** A tube that bends around a middle, from the side of +x to the side of +y, mirrored by sx and sy. */
const arc = (cx: number, cy: number, z: number, r: number, parts: number, sx = 1, sy = 1): Place[] =>
  Array.from({ length: parts + 1 }, (_, i) => [cx + sx * r * Math.cos((i / parts) * QUARTER), cy + sy * r * Math.sin((i / parts) * QUARTER), z])

/** A bar of the frame on the wall at z1. */
function rail(w: Workpiece, [x0, y0]: Point, [x1, y1]: Point, z1: number) {
  w.box('paint', [x0, y0, z1 - 0.04], [x1, y1, z1 - 0.012])
  w.box('dark', [x0, y0, z1 - 0.012], [x1, y1, z1])
}

/** The dark holder at the end of a tube. along is the direction in which the tube leaves. */
function cap(w: Workpiece, x: number, y: number, z0: number, z1: number, along: 'x' | 'y') {
  const a = 0.035, [dx, dy] = along === 'x' ? [0.018, a] : [a, 0.018]
  w.box('black', [x - dx, y - dy, z0 - 0.003], [x + dx, y + dy, z1 - 0.035])
}

const flatTube: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const z = z0 + TUBE, long = x1 - x0, posts = Math.round(long / 0.62)
  for (const y of [y0 + 0.09, y1 - 0.13]) rail(w, [x0 + 0.045, y], [x1 - 0.045, y + 0.04], z1)
  for (let i = 0; i <= posts; i++) {
    const x = x0 + (long - 0.045) * (i / posts)
    rail(w, [x, y0], [x + 0.045, y1], z1)
  }
  for (const y of [y0 + 0.065, (y0 + y1) / 2, y1 - 0.065]) {
    tube(w, [[x0 + 0.02, y, z], [x1 - 0.02, y, z]])
    for (const x of [x0 + 0.018, x1 - 0.018]) cap(w, x, y, z0, z1, 'x')
  }
}

const curveTube: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const z = z0 + TUBE, size = x1 - x0
  rail(w, [x0, y0], [x1, y0 + 0.045], z1)
  rail(w, [x0, y0 + 0.045], [x0 + 0.045, y1], z1)
  const outer = arc(x0, y0, z1, size - 0.05, 5)
  for (let i = 1; i < outer.length; i++) {
    const [[ax, ay], [bx, by]] = [outer[i - 1], outer[i]], s = 0.91
    w.solid('paint', [z1 - 0.045, z1 - 0.012].flatMap((d): Place[] => [[ax, ay, d], [bx, by, d], [x0 + (ax - x0) * s, y0 + (ay - y0) * s, d], [x0 + (bx - x0) * s, y0 + (by - y0) * s, d]]))
  }
  for (const [r, parts] of [[0.065, 2], [size / 2, 4], [size - 0.065, 5]]) {
    tube(w, arc(x0, y0, z, r, parts))
    cap(w, x0 + r, y0 + 0.018, z0, z1, 'y')
    cap(w, x0 + 0.018, y0 + r, z0, z1, 'x')
  }
}

/** The square ones: a cross of tubes, or a T whose stem goes up, with small bends in the free corners. */
const junction = (cross: boolean): Recipe => (w, [x0, y0, z0], [x1, y1, z1]) => {
  const z = z0 + TUBE, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  ring(w, 'paint', [x0, y0, z1 - 0.04], [x1, y1, z1 - 0.012], 2, 0.045)
  ring(w, 'dark', [x0, y0, z1 - 0.012], [x1, y1, z1], 2, 0.03)
  tube(w, [[x0 + 0.02, cy, z], [x1 - 0.02, cy, z]])
  tube(w, [[cx, cross ? y0 + 0.02 : cy, z], [cx, y1 - 0.02, z]])
  for (const x of [x0 + 0.018, x1 - 0.018]) cap(w, x, cy, z0, z1, 'x')
  cap(w, cx, y1 - 0.018, z0, z1, 'y')
  if (cross) cap(w, cx, y0 + 0.018, z0, z1, 'y')
  else {
    tube(w, [[x0 + 0.02, y0 + 0.065, z], [x1 - 0.02, y0 + 0.065, z]])
    for (const x of [x0 + 0.018, x1 - 0.018]) cap(w, x, y0 + 0.065, z0, z1, 'x')
  }
  w.box('black', [cx - 0.05, cy - 0.05, z0 - 0.003], [cx + 0.05, cy + 0.05, z1 - 0.035])
  for (const [x, sx] of [[x0, 1], [x1, -1]]) for (const [y, sy] of cross ? [[y0, 1], [y1, -1]] : [[y1, -1]]) {
    tube(w, arc(x, y, z, 0.07, 2, sx, sy))
    cap(w, x + sx * 0.07, y + sy * 0.018, z0, z1, 'y')
    cap(w, x + sx * 0.018, y + sy * 0.07, z0, z1, 'x')
  }
}

/** The long T: a strip 0.5 m high along the bottom with an arm going up from its middle. */
const longT: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const z = z0 + TUBE, cx = (x0 + x1) / 2, top = y0 + 0.5, mid = y0 + 0.25, far = 0.18
  rail(w, [x0, y0], [x1, y0 + 0.045], z1)
  for (const [a, b] of [[x0, cx - 0.205], [cx + 0.205, x1]]) rail(w, [a, top - 0.045], [b, top], z1)
  for (const x of [x0, x0 + 0.62, x1 - 0.665, x1 - 0.045]) rail(w, [x, y0 + 0.045], [x + 0.045, top - 0.045], z1)
  for (const x of [cx - 0.25, cx + 0.205]) rail(w, [x, top - 0.045], [x + 0.045, y1], z1)
  for (const y of [(top + y1) / 2, y1 - 0.045]) rail(w, [cx - 0.205, y], [cx + 0.205, y + 0.045], z1)
  for (const y of [y0 + 0.065, mid]) {
    tube(w, [[x0 + 0.02, y, z], [x1 - 0.02, y, z]])
    for (const x of [x0 + 0.018, x1 - 0.018]) cap(w, x, y, z0, z1, 'x')
  }
  tube(w, [[cx, mid, z], [cx, y1 - 0.02, z]])
  cap(w, cx, y1 - 0.018, z0, z1, 'y')
  const y = top - 0.065
  for (const [end, s] of [[x0, -1], [x1, 1]]) {
    const x = cx + s * far
    tube(w, [[end - s * 0.02, y, z], [x + s * 0.06, y, z], [x, y + 0.06, z], [x, y1 - 0.02, z]])
    cap(w, end - s * 0.018, y, z0, z1, 'x')
    cap(w, x, y1 - 0.018, z0, z1, 'y')
  }
  w.box('black', [cx - 0.05, mid - 0.05, z0 - 0.003], [cx + 0.05, mid + 0.05, z1 - 0.035])
}

/** The long cross: two strips 0.5 m wide. */
const longX: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const z = z0 + TUBE, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, far = 0.18, t = 0.045
  for (const s of [-1, 1]) {
    for (const [a, b] of [[x0, cx - 0.25], [cx + 0.25, x1]]) rail(w, [a, cy + s * 0.228 - t / 2], [b, cy + s * 0.228 + t / 2], z1)
    for (const [a, b] of [[y0, cy - 0.25], [cy + 0.25, y1]]) rail(w, [cx + s * 0.228 - t / 2, a], [cx + s * 0.228 + t / 2, b], z1)
  }
  for (const x of [x0, x0 + 0.6, x1 - 0.645, x1 - t]) rail(w, [x, cy - 0.205], [x + t, cy + 0.205], z1)
  for (const y of [y0, y0 + 0.6, y1 - 0.645, y1 - t]) rail(w, [cx - 0.205, y], [cx + 0.205, y + t], z1)
  tube(w, [[x0 + 0.02, cy, z], [x1 - 0.02, cy, z]])
  tube(w, [[cx, y0 + 0.02, z], [cx, y1 - 0.02, z]])
  for (const [ex, sx] of [[x0, -1], [x1, 1]]) {
    cap(w, ex - sx * 0.018, cy, z0, z1, 'x')
    for (const [ey, sy] of [[y0, -1], [y1, 1]]) {
      const x = cx + sx * far, y = cy + sy * far
      tube(w, [[ex - sx * 0.02, y, z], [x + sx * 0.06, y, z], [x, y + sy * 0.06, z], [x, ey - sy * 0.02, z]])
      cap(w, ex - sx * 0.018, y, z0, z1, 'x')
      cap(w, x, ey - sy * 0.018, z0, z1, 'y')
    }
  }
  for (const y of [y0 + 0.018, y1 - 0.018]) cap(w, cx, y, z0, z1, 'y')
  w.box('black', [cx - 0.05, cy - 0.05, z0 - 0.003], [cx + 0.05, cy + 0.05, z1 - 0.035])
}

/** Three heights of tube in the two bends. */
const heights = (y0: number, y1: number) => [y0 + 0.065, (y0 + y1) / 2, y1 - 0.065]

/** For an inner corner, with walls behind and on the -x side. */
const innerTube: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = x0 + 0.07, z = z1 - 0.07
  for (const y of [y0, y1 - 0.045]) {
    rail(w, [x0 + 0.04, y], [x1, y + 0.045], z1)
    w.box('paint', [x0, y, z0], [x0 + 0.04, y + 0.045, z1])
  }
  rail(w, [x1 - 0.045, y0 + 0.045], [x1, y1 - 0.045], z1)
  w.box('paint', [x0, y0 + 0.045, z0], [x0 + 0.04, y1 - 0.045, z0 + 0.045])
  w.box('dark', [x0, y0 + 0.045, z1 - 0.045], [x0 + 0.04, y1 - 0.045, z1])
  for (const y of heights(y0, y1)) {
    tube(w, [[x1 - 0.02, y, z], [x + 0.04, y, z], [x, y, z - 0.04], [x, y, z0 + 0.02]])
    w.box('black', [x1 - 0.035, y - 0.035, z - 0.035], [x1, y + 0.035, z1 - 0.035])
    w.box('black', [x0 + 0.035, y - 0.035, z0], [x + 0.035, y + 0.035, z0 + 0.035])
  }
}

/** Around an outer corner: the wall fills what is behind and to the +x side of the middle. */
const outerTube: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  // The faces of the wall, half a cell inside the block.
  const wx = 0.125, wz = -0.125, x = x0 + TUBE, z = z0 + TUBE
  for (const y of [y0, y1 - 0.045]) {
    w.box('paint', [wx - 0.04, y, wz - 0.04], [wx, y + 0.045, z1])
    w.box('paint', [wx, y, wz - 0.04], [x1, y + 0.045, wz])
  }
  w.box('dark', [wx - 0.035, y0 + 0.045, z1 - 0.045], [wx, y1 - 0.045, z1])
  w.box('dark', [x1 - 0.045, y0 + 0.045, wz - 0.035], [x1, y1 - 0.045, wz])
  w.box('dark', [wx - 0.035, y0 + 0.045, wz - 0.035], [wx, y1 - 0.045, wz])
  for (const y of heights(y0, y1)) {
    tube(w, [[x, y, z1 - 0.02], [x, y, z + 0.05], [x + 0.05, y, z], [x1 - 0.02, y, z]])
    w.box('black', [x - TUBE, y - 0.035, z1 - 0.035], [wx - 0.035, y + 0.035, z1])
    w.box('black', [x1 - 0.035, y - 0.035, z - TUBE], [x1, y + 0.035, wz - 0.035])
  }
}

/** The round socket with four prongs where a cable is plugged in, on one face of a block. */
function socket(w: Workpiece, at: Place, axis: 0 | 1 | 2, out: number) {
  const [u, v] = [0, 1, 2].filter((i) => i !== axis)
  const to = (du: number, dv: number, deep: number): Place => {
    const p: Place = [...at]
    p[u] += du, p[v] += dv, p[axis] -= out * deep
    return p
  }
  w.rod('metal', to(0, 0, 0.035), to(0, 0, 0), 0.05)
  for (const b of [1, -1]) w.rod('metal', to(-0.07, -0.07 * b, 0.02), to(0.07, 0.07 * b, 0.02), 0.014)
}

/** A cable that comes in at the front and leaves to the -x side. */
const cableBend: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const y = (y0 + y1) / 2
  for (const [a, b] of [[y0, y0 + 0.07], [y1 - 0.07, y1]]) ring(w, 'paint', [x0, a, z0], [x1, b, z1], 1, 0.085)
  for (const a of [y0 + 0.02, y1 - 0.06]) w.box('dark', [x0 + 0.06, a, z0 + 0.06], [x1 - 0.06, a + 0.04, z1 - 0.06])
  w.box('paint', [x1 - 0.03, y0 + 0.07, -0.025], [x1, y1 - 0.07, 0.025])
  w.box('paint', [-0.025, y0 + 0.07, z1 - 0.03], [0.025, y1 - 0.07, z1])
  for (const [look, dy, side] of [['black', -0.07, -0.02], ['black', 0.07, 0.02], ['copper', 0, 0]] as const) {
    const path: Place[] = [[side, y + dy, z0 + 0.03], [side, y + dy, -0.04], [-0.04, y + dy, side], [x0 + 0.03, y + dy, side]]
    for (let i = 1; i < path.length; i++) w.rod(look, path[i - 1], path[i], look === 'copper' ? 0.018 : 0.032)
  }
  socket(w, [0, y, z0], 2, -1)
  socket(w, [x0, y, 0], 0, -1)
}

/** A junction box for cables, with sockets on all six sides. */
const cableCross: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const cy = (y0 + y1) / 2, cz = (z0 + z1) / 2
  w.box('dark', [x0 + 0.03, y0 + 0.03, z0 + 0.03], [x1 - 0.03, y1 - 0.03, z1 - 0.03])
  for (const x of [x0, x1 - 0.035]) for (const y of [y0, y1 - 0.06]) w.box('paint', [x, y, z0], [x + 0.035, y + 0.06, z1])
  for (const [x, out] of [[x0, -1], [x1, 1]]) for (const z of [cz - 0.115, cz + 0.115]) socket(w, [x, cy, z], 0, out)
  socket(w, [0, cy, z0], 2, -1)
  socket(w, [0, cy, z1], 2, 1)
  socket(w, [0, y0, cz], 1, -1)
  socket(w, [0, y1, cz], 1, 1)
}

/** An open cage along x with cables winding through it. */
const cableStraight: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const t = 0.03, cy = (y0 + y1) / 2, long = x1 - x0
  for (const y of [y0, y1 - t]) for (const z of [z0, z1 - t]) w.box('paint', [x0 + 0.05, y, z], [x1 - 0.05, y + t, z + t])
  for (const x of [x0, x0 + long / 2 - 0.025, x1 - 0.05]) ring(w, 'paint', [x, y0, z0], [x + 0.05, y1, z1], 0, 0.04)
  for (const [look, y, z, r] of [['black', 0.12, 0.03, 0.03], ['black', -0.11, -0.02, 0.03], ['copper', 0.02, -0.05, 0.015], ['copper', -0.04, 0.05, 0.015]] as const) {
    const path: Place[] = [0, 0.33, 0.66, 1].map((s, i) => [x0 + 0.03 + (long - 0.06) * s, cy + (i % 3 ? -y * 0.5 : y), i % 3 ? -z : z])
    for (let i = 1; i < path.length; i++) w.rod(look, path[i - 1], path[i], r)
  }
  for (const [x, out] of [[x0, -1], [x1, 1]]) socket(w, [x, cy, 0], 0, out)
}

/** Pipe sets: four pipes, this far from the middle, in an open cage. */
const APART = 0.25, PIPE = 0.14, BAR = 0.08
const PAIRS: Point[] = [[-APART, -APART], [APART, -APART], [-APART, APART], [APART, APART]]
/** Quarter turns about y that bring the front to a side. */
const FRONT = 0, LEFT = 1, BACK = 2, RIGHT = 3

/** A slanted strut across a face that is closed, from one corner to the other. */
function strut(w: Workpiece, axis: 0 | 1 | 2, a: number, b: number, from: Place, to: Place) {
  const [u, v] = [0, 1, 2].filter((i) => i !== axis)
  const corner = (end: Place, du: number, d: number): Place => {
    const p: Place = [...end]
    p[u] += du, p[axis] = d
    return p
  }
  const wide = from[v] < to[v] ? 0.1 : -0.1
  w.solid('paint', [a, b].flatMap((d) => [corner(from, 0, d), corner(from, Math.abs(wide), d), corner(to, 0, d), corner(to, -Math.abs(wide), d)]))
}

/** The cage around pipes: dark frames where they come out, light struts where not. parts is for the long one. */
function cage(w: Workpiece, from: Place, to: Place, open: number[], parts = 1) {
  const [x0, y0, z0] = from, [x1, y1, z1] = to, t = BAR
  // Frames of neighbouring faces stop short of each other so that they do not flicker.
  for (const [q, z] of [[FRONT, z0], [BACK, z1 - t]]) {
    ring(w, open.includes(q) ? 'dark' : 'paint', [x0, y0, z], [x1, y1, z + t], 2, t)
  }
  const long = (z1 - z0 - 2 * t) / parts
  for (let n = 0; n < parts; n++) {
    const a = z0 + t + long * n, b = a + long
    for (const [q, x] of [[LEFT, x0], [RIGHT, x1 - t]]) {
      const shut = !open.includes(q)
      ring(w, shut ? 'paint' : 'dark', [x, y0, a], [x + t, y1, b], 0, t)
      if (shut) strut(w, 0, x + 0.01, x + t - 0.01, [x, y0 + t, n % 2 ? b - t - 0.1 : a + t], [x, y1 - t, n % 2 ? a + t + 0.1 : b - t])
    }
    for (const y of [y0, y1 - t]) {
      ring(w, 'paint', [x0 + t, y, a], [x1 - t, y + t, b], 1, t)
      strut(w, 1, y + 0.01, y + t - 0.01, [x0 + 2 * t, y, n % 2 ? b - t : a + t], [x1 - 2 * t, y, n % 2 ? a + t : b - t])
    }
  }
}

/** The four ring ends of the pipes on one face, reach away from the middle, and the pipes from there
 *  to deep short of the middle. */
function ends(w: Workpiece, middle: Place, side: number, reach: number, deep: number) {
  w.placed(middle, 'y', side, () => {
    for (const [x, y] of PAIRS) {
      w.placed([x, y, -reach], 'y', 0, () => {
        w.turn('paint', round(6), [[0, 0.14], [0, 0.22], [0.12, 0.22], [0.12, 0]])
        w.turn('black', round(6), [[0, 0], [0, 0.14]])
      })
      if (deep < reach - 0.12) w.rod('paint', [x, y, 0.11 - reach], [x, y, -deep], PIPE, PIPE, 6)
    }
  })
}

/** Straight through, front to back. */
const pipeStraight: Recipe = (w, from, to) => {
  const middle: Place = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]
  const reach = (to[2] - from[2]) / 2
  cage(w, from, to, [FRONT, BACK], Math.round(reach / 0.625))
  ends(w, middle, FRONT, reach, 0.11 - reach)
  ends(w, middle, BACK, reach, reach)
}

/** From the front to the -x side. */
const pipeCurve: Recipe = (w, from, to) => {
  cage(w, from, to, [FRONT, LEFT])
  const reach = (to[0] - from[0]) / 2
  for (const side of [FRONT, LEFT]) ends(w, [0, 0, 0], side, reach, reach)
  for (const [x, y] of PAIRS) {
    // The pipe nearer to the side it goes to takes the inner way.
    const path: Place[] = [[x, y, 0.11 - reach], [x, y, x - 0.13], [x - 0.13, y, x], [0.11 - reach, y, x]]
    for (let i = 1; i < path.length; i++) w.rod('paint', path[i - 1], path[i], PIPE, PIPE, 6)
  }
}

/** A T with ports in front and on both sides, or a cross with one behind as well. */
const pipeJunction = (sides: number[]): Recipe => (w, from, to) => {
  cage(w, from, to, sides)
  const reach = (to[0] - from[0]) / 2
  // One pipe joins two opposite ports. Without a port behind, it ends at the farther pipe across.
  const deep = (side: number) => side === BACK || side === RIGHT ? reach : side === FRONT && !sides.includes(BACK) ? -APART : 0.11 - reach
  for (const side of sides) ends(w, [0, 0, 0], side, reach, deep(side))
}

export const panels: Record<string, Recipe> = {
  'LCD Corner 0.5 m': corner,
  'LCD Corner 2.5 m': corner,
  'LCD Narrow 0.5 m': screen,
  'LCD Narrow 2.5 m': screen,
  'LCD Square 0.5 m': screen,
  'LCD Square 1.5 m': screen,
  'LCD Square 2.5 m': screen,
  'LCD Wide 1.5 m': screen,
  'LCD Wide 3 m': screen,
  'LCD Wide 5 m': screen,
  'Light Panel 0.5 m': lightPanel,
  'Light Panel 1.5 m': lightPanel,
  'Light Panel 2.5 m': lightPanel,
  'Corner Light 0.5 m': cornerLight,
  'Interior Light 0.5 m': interiorLight,
  'Spotlight 0.5 m': smallSpotlight,
  'Spotlight 2.5 m': largeSpotlight,
  'Neon Tube Curve 0.5 m': curveTube,
  'Neon Tube Flat 0.5 m': flatTube,
  'Neon Tube Flat 2.5 m': flatTube,
  'Neon Tube Inner Corner 0.5 m': innerTube,
  'Neon Tube Outer Corner 0.5 m': outerTube,
  'Neon Tube T-Junction 0.5 m': junction(false),
  'Neon Tube T-Junction 2.5 m': longT,
  'Neon Tube X-Junction 0.5 m': junction(true),
  'Neon Tube X-Junction 2.5 m': longX,
  'Cable Bend 0.5 m': cableBend,
  'Cable Cross Section 0.5 m': cableCross,
  'Cable Straight 2.5 m': cableStraight,
  'Pipe Set Cross Junction 1.25 m': pipeJunction([FRONT, BACK, LEFT, RIGHT]),
  'Pipe Set Curve 1.25 m': pipeCurve,
  'Pipe Set Short 1.25 m': pipeStraight,
  'Pipe Set Straight 2.5 m': pipeStraight,
  'Pipe Set T Junction 1.25 m': pipeJunction([FRONT, LEFT, RIGHT]),
}
