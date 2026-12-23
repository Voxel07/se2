// Production, power, storage and antennas. See ../recipes.ts.
import type { Recipe } from '../recipes.ts'
import list from '../shapes.json'
import { cutSquare, type Look, type Place, type Point, round, type Step, type Workpiece } from './workpiece.ts'

const rooms = (list as unknown as { rooms: Record<string, { ports?: number[][] }> }).rooms

type Side = 'front' | 'back' | 'left' | 'right' | 'up' | 'down'
/** In the order of the game: the axis of a side, which way it faces, and how to turn z towards it. */
const SIDES: { side: Side; axis: number; way: number; turn: ['x' | 'y', number] }[] = [
  { side: 'front', axis: 2, way: -1, turn: ['y', 2] }, { side: 'back', axis: 2, way: 1, turn: ['y', 0] },
  { side: 'left', axis: 0, way: -1, turn: ['y', -1] }, { side: 'right', axis: 0, way: 1, turn: ['y', 1] },
  { side: 'up', axis: 1, way: 1, turn: ['x', -1] }, { side: 'down', axis: 1, way: -1, turn: ['x', 1] },
]

/** A connector that looks to z, with its face at 0: a frame, a yellow ring and a cover. */
function socket(w: Workpiece, s: number, deep: number) {
  const o = cutSquare(0.3), z = -Math.min(0.02, s * 0.1)
  w.turn('dark', o, [[-deep, 0], [-deep, s], [0, s], [0, s * 0.84], [z, s * 0.82]])
  w.turn('yellow', o, [[z, s * 0.82], [z, s * 0.66]])
  w.turn('metal', o, [[z, s * 0.66], [z, 0]])
}

/** The conveyor ports where the game has them, out to the faces of the box. */
function ports(w: Workpiece, name: string, from: Place, to: Place, deep = 0.08) {
  rooms[name]?.ports?.forEach((l, n) => {
    const { axis, way, turn } = SIDES[n]
    for (let i = 0; i < l.length; i += 6) {
      const at = [0, 1, 2].map((a) => (l[i + a] + l[i + a + 3]) / 8) as Place
      const edge = (l[i + axis] + way / 2) / 4, face = way < 0 ? from[axis] : to[axis]
      at[axis] = Math.abs(edge - face) < 0.1 ? face : edge
      const wide = Math.max(...[0, 1, 2].filter((a) => a !== axis).map((a) => l[i + a + 3] - l[i + a] + 1))
      w.placed(at, ...turn, () => socket(w, wide * 0.118, deep))
    }
  })
}

/** Places in a box from -1 to 1, and plates on its sides, which lie g inside of it. */
function kit(w: Workpiece, from: Place, to: Place, g: number) {
  const at = (x: number, y: number, z: number) => [x, y, z].map((v, a) => (from[a] + to[a]) / 2 + (v * (to[a] - from[a])) / 2) as Place
  const box = (look: Look, a: Place, b: Place) => w.box(look, at(...a), at(...b))
  /** a and b are x and y on the front and back, z and y left and right, x and z above and below. */
  const on = (look: Look, side: Side, a: Point, b: Point, lift = g / 2) => {
    const { axis, way } = SIDES.find((s) => s.side === side)!
    const [u, v] = axis === 0 ? [2, 1] : axis === 1 ? [0, 2] : [0, 1]
    const low: Place = [0, 0, 0], high: Place = [0, 0, 0]
    ;[low[u], low[v]] = a
    ;[high[u], high[v]] = b
    const p = at(...low), q = at(...high), face = (way < 0 ? from[axis] : to[axis]) - way * g
    p[axis] = Math.min(face - way * 0.01, face + way * lift)
    q[axis] = Math.max(face - way * 0.01, face + way * lift)
    w.box(look, p, q)
  }
  /** The body, g inside of the box, with rails along z that reach its corners. */
  const body = (rail = 0.12) => {
    w.box('paint', from.map((v) => v + g) as Place, to.map((v) => v - g) as Place)
    const [x, y] = [1 - (rail * 2) / (to[0] - from[0]), 1 - (rail * 2) / (to[1] - from[1])]
    for (const i of [-1, 1]) for (const j of [-1, 1]) box('paint', [i < 0 ? -1 : x, j < 0 ? -1 : y, -1], [i < 0 ? -x : 1, j < 0 ? -y : 1, 1])
  }
  /** A dark frame with a pane in it. */
  const window = (side: Side, a: Point, b: Point) => {
    const inner = ([u, v]: Point, i: number): Point => [u + (b[0] - a[0]) * 0.06 * i, v + (b[1] - a[1]) * 0.06 * i]
    on('dark', side, a, b, g * 0.25)
    on('glass', side, inner(a, 1), inner(b, -1), g * 0.55)
  }
  /** A dark panel with a long light and three short ones, as on batteries. */
  const gauge = (side: Side, [u0, v0]: Point, [u1, v1]: Point) => {
    const p = (u: number, v: number): Point => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * v]
    on('dark', side, p(0, 0), p(1, 1), g * 0.4)
    on('light', side, p(0.08, 0.55), p(0.92, 0.77), g * 0.7)
    for (const u of [0.27, 0.44, 0.61]) on('light', side, p(u, 0.14), p(u + 0.12, 0.4), g * 0.7)
  }
  return { at, box, on, body, window, gauge }
}

/** A lathe that stands upright: the steps go from the bottom up. */
const upright = (w: Workpiece, look: Look, [x, y, z]: Place, outline: Point[], steps: Step[]) =>
  w.placed([x, y, z], 'x', -1, () => w.turn(look, outline, steps))

/** A ball with flat ends, around an upright axis. */
function ball(w: Workpiece, look: Look, at: Place, r: number) {
  upright(w, look, at, round(12), [[-r * 0.95, 0], [-r * 0.95, r * 0.35], [-r * 0.6, r * 0.8], [0, r], [r * 0.6, r * 0.8], [r * 0.95, r * 0.35], [r * 0.95, 0]])
}

function assembler(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.07)
  k.body(0.2)
  // The band around the top, with its display and two yellow sockets in front.
  for (const side of ['front', 'left', 'right'] as const) k.on('dark', side, [-0.99, 0.6], [0.99, 0.66])
  k.on('light', 'front', [-0.4, 0.86], [0.4, 0.91], 0.04)
  for (const x of [-0.55, 0.25]) k.on('yellow', 'front', [x, 0.7], [x + 0.3, 0.8], 0.04)
  k.window('front', [-0.82, -0.08], [0.82, 0.38])
  // The wide window on the right and the console below it, both towards the front.
  k.window('right', [-0.65, -0.05], [0.6, 0.42])
  k.on('dark', 'right', [-0.66, -0.75], [-0.25, -0.2], 0.04)
  k.on('light', 'right', [-0.6, -0.42], [-0.32, -0.26], 0.06)
  k.on('dark', 'left', [-0.75, -0.15], [0.3, 0.5], 0.04)
  k.on('metal', 'left', [-0.65, 0.38], [0.2, 0.44], 0.06)
  k.on('metal', 'up', [-0.5, -0.7], [0.5, -0.25])
}

function fabricator(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.1)
  k.body(0.35)
  k.on('dark', 'front', [-0.75, -0.3], [0.75, 0.24], 0.02)
  k.on('dark', 'front', [-0.42, -0.2], [0.42, 0.2], 0.035)
  k.on('glass', 'front', [-0.39, -0.17], [0.39, 0.17], 0.06)
  // The hopper above the window, the sockets and the screen below it.
  k.on('paint', 'front', [-0.42, 0.32], [0.42, 0.96], 0.08)
  k.on('dark', 'front', [-0.36, 0.3], [0.36, 0.34], 0.09)
  for (const x of [0.11, 0.2, 0.29, 0.38]) k.on('yellow', 'front', [x, -0.66], [x + 0.05, -0.56], 0.04)
  k.on('dark', 'front', [-0.4, -0.68], [-0.14, -0.5], 0.05)
  // A large plate covers the back.
  k.on('dark', 'back', [-0.6, -0.9], [0.6, 0.9], 0.02)
  k.on('paint', 'back', [-0.45, -0.7], [0.45, 0.7], 0.05)
  k.on('paint', 'back', [-0.53, -0.45], [0.53, 0.45], 0.06)
  for (const side of ['left', 'right'] as const) k.on('dark', side, [-0.6, 0], [0.4, 0.5], 0.04)
  for (const x of [-0.2, 0.2]) upright(w, 'metal', k.at(x, 1, 0.25), round(10), [[-0.15, 0], [-0.15, 0.4], [-0.02, 0.4], [-0.02, 0]])
  k.on('dark', 'up', [-0.35, -0.8], [0.35, -0.2], 0.04)
}

/** An open workbench under a hood. */
function gearforge(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.05)
  // Cabinet, back wall and hood.
  k.box('paint', [-0.98, -0.96, -0.96], [0.98, -0.15, 0.93])
  k.box('paint', [-0.96, -0.16, 0], [0.96, 0.62, 0.93])
  k.box('paint', [-1, 0.6, -0.94], [1, 1, 0.93])
  for (const x of [-1, 0.9]) k.box('paint', [x, -1, -1], [x + 0.1, -0.1, 1])
  k.box('metal', [-0.94, -0.16, -1], [0.94, -0.1, 0.1])
  k.box('light', [-0.5, 0.57, -0.7], [0.5, 0.61, -0.55])
  // Glass chamber on the right of the block, screen in the middle, shelves on the left.
  k.box('metal', [0.3, -0.09, -0.45], [0.75, 0.25, -0.1])
  k.box('glass', [0.15, -0.11, -0.62], [0.9, 0.45, 0.02])
  k.box('dark', [-0.5, 0.05, -0.08], [0.05, 0.48, 0.02])
  for (const y of [0, 0.22, 0.44]) k.box('dark', [-0.92, y, -0.3], [-0.6, y + 0.07, 0.02])
  for (const y of [-0.47, -0.75]) for (const x of [-0.86, -0.38]) k.box('dark', [x, y, -0.98], [x + 0.44, y + 0.2, -0.94])
  k.box('dark', [0.35, -0.9, -0.975], [0.7, -0.2, -0.94])
}

function refinery(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.08)
  // Base, the tall back and the roof. The pipes stand in the open front.
  k.box('paint', [-0.97, -0.97, -0.97], [0.97, -0.42, 0.97])
  k.box('paint', [-0.94, -0.43, -0.05], [0.94, 0.84, 0.96])
  k.box('paint', [-1, 0.83, -0.75], [1, 0.97, 0.97])
  for (const x of [-1, 0.86]) k.box('paint', [x, -1, -1], [x + 0.14, -0.9, 1])
  for (const x of [-1, 0.86]) k.box('paint', [x, -0.92, 0.88], [x + 0.14, 0.9, 1])
  for (const [x, low] of [[0.38, -0.05], [-0.28, 0.1]]) {
    const [cx, y0, cz] = k.at(x, -0.43, -0.5), y = (v: number) => k.at(0, v, 0)[1] - y0
    upright(w, 'metal', [cx, y0, cz], round(10), [[0, 0], [0, 0.62], [y(low), 0.62], [y(low + 0.1), 0.4], [y(low + 0.1), 0]])
    upright(w, 'glass', [cx, y0, cz], round(10), [[y(low + 0.1), 0.35], [y(0.6), 0.35]])
    upright(w, 'dark', [cx, y0, cz], round(10), [[y(low + 0.1), 0.18], [y(0.6), 0.18]])
    upright(w, 'metal', [cx, y0, cz], round(10), [[y(0.6), 0], [y(0.6), 0.4], [y(0.65), 0.55], [y(0.84), 0.55], [y(0.84), 0]])
  }
  for (const x of [0.25, 0.55]) k.box('yellow', [x - 0.6, 0.86, -0.77], [x - 0.48, 0.93, -0.73])
  // The console at the front, on the right of the block.
  k.box('dark', [0.15, -0.8, -1], [0.7, -0.45, -0.94])
  k.box('light', [0.25, -0.64, -1], [0.6, -0.52, -0.985])
  for (const side of ['left', 'right'] as const) k.on('dark', side, [-0.1, -0.25], [0.6, -0.1], 0.04)
  for (const x of [-0.45, 0.35]) k.on('metal', 'back', [x, -0.3], [x + 0.1, 0.75], 0.06)
}

function smelter(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.06)
  k.body(0.14)
  k.on('dark', 'front', [-0.8, 0.5], [0.8, 0.86], 0.015)
  for (const x of [-0.72, -0.34, 0.04, 0.42]) {
    k.on('yellow', 'front', [x, 0.54], [x + 0.3, 0.82], 0.03)
    k.on('dark', 'front', [x + 0.05, 0.59], [x + 0.25, 0.77], 0.045)
  }
  k.window('front', [0.14, -0.05], [0.84, 0.36])
  k.on('dark', 'front', [-0.82, -0.08], [-0.08, 0.36], 0.04)
  k.on('metal', 'front', [-0.82, -0.45], [0.02, -0.2], 0.055)
  // The chute.
  k.on('dark', 'front', [0.2, -0.85], [0.75, -0.2], 0.015)
  k.on('dark', 'front', [0.3, -0.75], [0.65, -0.45], 0.04)
  k.on('metal', 'front', [-0.85, -0.9], [0.05, -0.75], 0.04)
  k.on('dark', 'up', [-0.75, -0.75], [0.75, 0.75], 0.02)
}

/** 0.5 m: one large socket in front and gauges on the other sides. */
function smallBattery(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.03)
  k.body(0.06)
  w.placed(k.at(0, 0, -1), 'y', 2, () => socket(w, 0.19, 0.03))
  for (const side of ['back', 'left', 'right'] as const) k.gauge(side, [-0.75, -0.55], [0.75, 0.35])
}

function battery(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.04)
  k.body(0.08)
  // A socket at the top right of the block, and the display beside it.
  w.placed(k.at(0.64, 0.46, -1), 'y', 2, () => socket(w, 0.22, 0.06))
  k.gauge('front', [-0.95, 0.15], [0.3, 0.9])
  k.on('dark', 'front', [-0.3, -0.65], [0.3, -0.25])
  for (const x of [-0.85, 0.4]) k.on('paint', 'front', [x, -0.85], [x + 0.45, -0.2])
  for (const side of ['left', 'right'] as const) k.gauge(side, [-0.55, -0.35], [0.65, 0.35])
  k.gauge('back', [-0.65, -0.35], [0.55, 0.35])
}

/** 2.5 m: four sockets in front. */
function largeBattery(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.05)
  k.body()
  for (const x of [-0.24, 0.24]) for (const y of [-0.2, 0.22]) w.placed(k.at(x, y, -0.99), 'y', 2, () => socket(w, 0.19, 0.05))
  k.gauge('front', [-0.45, 0.6], [0.45, 0.9])
  for (const side of ['back', 'left', 'right'] as const) {
    k.window(side, [-0.3, 0], [0.2, 0.55])
    k.on('dark', side, [-0.2, -0.75], [0.6, -0.35])
  }
  k.on('metal', 'up', [-0.65, -0.65], [0.65, 0.65], 0.02)
}

function smallReactor(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.07)
  k.body(0.3)
  k.window('front', [-0.42, 0], [0.42, 0.6])
  k.on('dark', 'front', [-0.45, -0.85], [0.45, -0.35], 0.02)
  // The desk under the window.
  k.box('metal', [-0.62, -0.24, -1], [0.62, -0.08, -0.9])
  k.box('light', [-0.15, -0.085, -0.99], [0.3, -0.06, -0.93])
  for (const side of ['left', 'right'] as const) {
    k.window(side, [-0.55, -0.5], [0.05, 0.6])
    k.on('dark', side, [0.4, 0.15], [0.68, 0.55], 0.04)
  }
  for (const x of [-0.72, 0.68]) k.on('light', 'front', [x, -0.6], [x + 0.04, 0.8], 0.02)
}

/** A round vessel towards the front and a flat housing behind it. */
function largeReactor(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.08)
  const [cx, , cz] = k.at(0, 0, 0.02), rx = (to[0] - from[0]) / 2, front = cz - from[2]
  // The flanges are round in front and square behind.
  const flange = (look: Look, y0: number, y1: number, size: number) => w.solid(look, [y0, y1].flatMap((y): Place[] => {
    const arc = Array.from({ length: 13 }, (_, i): Place => {
      const a = (i / 12) * Math.PI
      return [cx - Math.cos(a) * rx * size, y, cz - Math.sin(a) * front * size]
    })
    return [...arc, [cx - rx * size, y, to[2] - 0.1], [cx + rx * size, y, to[2] - 0.1]]
  }))
  const y = (v: number) => k.at(0, v, 0)[1]
  flange('paint', y(-1), y(-0.78), 1)
  flange('paint', y(0.78), y(0.98), 1)
  flange('dark', y(0.7), y(0.79), 0.93)
  flange('dark', y(-0.79), y(-0.72), 0.93)
  upright(w, 'paint', [cx, 0, cz], round(24), [[y(-0.73), rx * 0.86], [y(0.71), rx * 0.86]])
  for (const v of [-0.36, -0.28]) upright(w, 'dark', [cx, 0, cz], round(24), [[y(v), rx * 0.86], [y(v), rx * 0.89], [y(v + 0.04), rx * 0.89], [y(v + 0.04), rx * 0.86]])
  k.box('paint', [-0.98, -0.8, 0.05], [0.98, 0.8, 0.95])
  // Control panel at the front and vents at the back.
  k.box('dark', [-0.14, -0.95, -1], [0.14, -0.55, -0.82])
  k.box('light', [-0.08, -0.72, -1], [0.08, -0.65, -0.99])
  k.box('glass', [-0.1, -0.1, -0.87], [0.1, 0.55, -0.8])
  for (const x of [-0.8, 0.45]) k.on('dark', 'back', [x, -0.65], [x + 0.35, 0.65], 0.04)
}

/** Cells on both faces, as in the game, in a frame. rows is the number of panels above each other. */
function solar(w: Workpiece, from: Place, to: Place, rows: number) {
  const k = kit(w, from, to, 0), thin = to[0] - from[0] > 3 ? 0.06 : 0.09
  const tall = thin * ((to[0] - from[0]) / (to[1] - from[1]))
  for (const x of [-1, 1 - thin]) k.box('paint', [x, -1, -1], [x + thin, 1, 1])
  for (let i = 0; i <= rows; i++) {
    const y = -1 + (i / rows) * (2 - tall)
    k.box('paint', [-0.95, y, -0.96], [0.95, y + tall, 0.96])
  }
  k.box('black', [-0.95, -0.97, -0.4], [0.95, 0.97, 0.4])
  for (const x of [-0.33, 0.31]) k.box('dark', [x, -0.96, -0.5], [x + 0.02, 0.96, 0.5])
  k.box('dark', [-0.35, 1 - tall * 1.6, -1], [0.35, 1 - tall * 0.3, 1])
  k.box('light', [-0.15, 1 - tall * 1.1, -1], [0.15, 1 - tall * 0.8, 1])
}

function turbine(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0), [cx, , cz] = k.at(0, 0, 0)
  const rx = (to[0] - from[0]) / 2, rz = (to[2] - from[2]) / 2, y = (v: number) => k.at(0, v, 0)[1]
  upright(w, 'paint', [cx, 0, cz], round(16), [[y(-1), 0], [y(-1), 1.15], [y(-0.9), 1.15], [y(-0.84), 0.6], [y(-0.7), 0.35]])
  upright(w, 'metal', [cx, 0, cz], round(10), [[y(-0.7), 0.35], [y(0.86), 0.25]])
  upright(w, 'dark', [cx, 0, cz], round(12), [[y(-0.12), 0], [y(-0.12), 0.55], [y(0.06), 0.55], [y(0.06), 0]])
  upright(w, 'paint', [cx, 0, cz], round(16), [[y(0.86), 0], [y(0.86), 0.85], [y(0.9), 1.1], [y(1), 1.1], [y(1), 0]])
  // Bent blades: how high each part is, and how far out.
  const bend: Point[] = [[-0.82, 0.55], [-0.4, 0.9], [0.3, 1], [0.92, 0.66]]
  for (let n = 0; n < 8; n++) {
    const a = (n / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
    const at = (v: number, out: number, side: number): Place => [cx + c * rx * out - s * side, y(v), cz + s * rz * out + c * side]
    for (let i = 1; i < bend.length; i++) {
      w.solid('paint', [bend[i - 1], bend[i]].flatMap(([v, out]) => [at(v, out, 0.32), at(v, out, -0.32), at(v, out - 0.05, 0.32), at(v, out - 0.05, -0.32)]))
    }
    w.rod('dark', [cx, y(-0.06), cz], at(-0.06, 0.92, 0), 0.05, 0.05, 4)
  }
}

/** 1.5 and 2.5 m: framed hatches around the ports, and a small display. */
function cargo(w: Workpiece, name: string, from: Place, to: Place) {
  const k = kit(w, from, to, 0.05), small = to[0] - from[0] < 2
  k.body(small ? 0.1 : 0.14)
  for (const side of ['front', 'back', 'left', 'right'] as const) {
    // Clasps above and below, which mark what is up.
    k.on('dark', side, [-0.35, 0.84], [0.35, 0.98], 0.035)
    if (!small) k.on('metal', side, [-0.75, -0.75], [0.75, 0.75], 0.015)
    else if (side === 'left' || side === 'right') k.on('metal', side, [-0.6, -0.65], [0.6, 0.65], 0.015)
  }
  for (const side of ['left', 'right'] as const) k.on('light', side, [-0.2, 0.67], [0.2, 0.77], 0.03)
  if (!small) k.on('light', 'front', [-0.2, 0.66], [0.2, 0.74], 0.03)
  for (const x of [-0.45, 0, 0.45]) k.on('metal', 'up', [x - 0.04, -0.7], [x + 0.04, 0.7], 0.015)
  ports(w, name, from, to)
}

/** 7.5 m: bumpers on the corners, bands around it and octagonal ends. */
function container(w: Workpiece, name: string, from: Place, to: Place) {
  const k = kit(w, from, to, 0.2)
  w.box('paint', from.map((v) => v + 0.2) as Place, to.map((v) => v - 0.2) as Place)
  for (const x of [-1, 0.78]) for (const y of [-1, 0.78]) {
    k.box('dark', [x, y, -1], [x + 0.22, y + 0.22, -0.72])
    k.box('dark', [x, y, 0.72], [x + 0.22, y + 0.22, 1])
    k.box('paint', [x + 0.03, y + 0.03, -0.73], [x + 0.19, y + 0.19, 0.73])
  }
  for (const z of [-0.45, 0.33]) {
    k.box('paint', [-0.98, -0.82, z], [0.98, 0.82, z + 0.12])
    k.box('paint', [-0.82, -0.98, z], [0.82, 0.98, z + 0.12])
  }
  const r = (to[0] - from[0]) / 2
  for (const [z, turn] of [[from[2], 2], [to[2], 0]] as const) {
    const [x, y] = k.at(0, 0, 0)
    w.placed([x, y, z], 'y', turn, () => {
      w.turn('paint', cutSquare(0.55), [[-0.25, r * 0.82], [-0.1, r * 0.78], [-0.1, r * 0.55]])
      w.turn('metal', cutSquare(0.55), [[-0.1, r * 0.55], [-0.1, 0]])
    })
  }
  for (const side of ['front', 'back'] as const) k.on('light', side, [-0.1, 0.32], [0.1, 0.37], 0.13)
  for (const side of ['left', 'right', 'up', 'down'] as const) k.on('metal', side, [-0.25, -0.25], [0.25, 0.25], 0.04)
  ports(w, name, from, to, 0.24)
}

/** 1.5 m tanks: the vessel shows on the left and right. */
function cubeTank(w: Workpiece, name: string, from: Place, to: Place, vessel: Look) {
  const k = kit(w, from, to, 0.05), [x0, y, z0] = k.at(-0.9, 0, -0.5)
  for (const z of [-0.95, 0.5]) k.box('paint', [-0.93, -0.93, z], [0.93, 0.93, z + 0.45])
  for (const v of [-0.95, 0.65]) k.box('paint', [-0.96, v, -0.9], [0.96, v + 0.3, 0.9])
  for (const x of [-1, 0.82]) for (const v of [-1, 0.82]) k.box('paint', [x, v, -1], [x + 0.18, v + 0.18, 1])
  w.rod(vessel, [x0, y, 0.125], [k.at(0.9, 0, 0)[0], y, 0.125], -z0 + 0.175, -z0 + 0.175, 12)
  for (const x of [-0.6, 0.52]) k.box('dark', [x, -0.66, -0.55], [x + 0.08, 0.66, 0.55])
  k.on('light', 'front', [-0.4, 0.72], [0.15, 0.86], 0.02)
  k.on('dark', 'front', [0.45, 0.72], [0.6, 0.86], 0.02)
  ports(w, name, from, to)
}

/** A standing tank on a base with legs. */
function standingTank(w: Workpiece, name: string, from: Place, to: Place) {
  const big = to[0] - from[0] > 4
  const k = kit(w, from, to, 0.05), [cx, , cz] = k.at(0, 0, 0), half = (to[0] - from[0]) / 2
  const r = half * (big ? 0.82 : 0.94), y = (v: number) => k.at(0, v, 0)[1]
  const low = big ? -0.52 : -0.2, deck = cutSquare(0.3)
  upright(w, 'paint', [cx, 0, cz], deck, [[y(-1), 0], [y(-1), half], [y(-0.88), half], [y(-0.88), 0]])
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    w.solid('paint', [[0.62, 0.98, -0.9], [0.45, 0.66, low]].flatMap(([a, b, v]): Place[] =>
      [[a, a], [a, b], [b, a], [b, b]].map(([p, q]) => k.at(i * p, v, j * q))))
  }
  upright(w, 'dark', [cx, 0, cz], round(12), [[y(-0.89), r * 0.5], [y(low), r * 0.5]])
  upright(w, 'dark', [cx, 0, cz], round(20), [[y(low), r * 0.4], [y(low), r], [y(low + 0.08), r], [y(low + 0.08), r * 0.96]])
  // The top is flat where the port sits.
  upright(w, 'paint', [cx, 0, cz], round(20), [[y(low + 0.08), r * 0.96], [y(0.8), r * 0.96], [y(0.91), r * 0.87], [to[1] - 0.04, r * 0.65], [to[1] - 0.04, 0]])
  // Console and light at the front.
  k.box('metal', [-0.4, -0.88, -0.9], [0.4, low - 0.18, -0.45])
  k.box('dark', [-0.3, -0.8, -0.94], [0.3, low - 0.24, -0.89])
  w.box('light', [cx - r * 0.2, y(low + 0.02), cz - r - 0.015], [cx + r * 0.2, y(low + 0.06), cz - r + 0.1])
  w.box('dark', [cx - 0.08, y(low + 0.08), cz + r * 0.93], [cx + 0.08, y(0.78), cz + r * 0.985])
  // Side ports of the large one are on a neck.
  if (big) for (const z of [-1, 0.6]) k.box('paint', [-0.3, -0.18, z === -1 ? -0.98 : z], [0.3, 0.18, z === -1 ? -0.6 : 0.98])
  ports(w, name, from, to)
}

function smallGenerator(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.04)
  k.box('paint', [-0.94, -0.94, -0.6], [0.94, 0.94, 0.92])
  for (const x of [-1, 0.82]) for (const y of [-1, 0.82]) k.box('paint', [x, y, -1], [x + 0.18, y + 0.18, 1])
  // Controls above, and the roller where the ice goes in below.
  k.box('dark', [-0.68, 0.02, -0.72], [0.68, 0.7, -0.58])
  for (const x of [-0.5, -0.11, 0.28]) k.box('metal', [x, 0.15, -0.78], [x + 0.22, 0.55, -0.7])
  k.box('light', [-0.07, 0.3, -0.8], [0.07, 0.42, -0.77])
  const [x0, y, z] = k.at(-0.8, -0.42, -0.66), x1 = k.at(0.8, 0, 0)[0]
  w.rod('metal', [x0, y, z], [x1, y, z], 0.16, 0.16, 10)
  for (const x of [-0.93, 0.79]) k.box('dark', [x, -0.7, -0.98], [x + 0.14, -0.14, -0.55])
  for (const side of ['left', 'right'] as const) k.window(side, [-0.4, -0.65], [0.6, 0.65])
  ports(w, 'O2/H2 Generator 1.5 m', from, to, 0.06)
}

function largeGenerator(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.06), name = 'O2/H2 Generator 5 m'
  k.box('paint', [-0.95, -0.96, -0.95], [0.95, -0.25, 0.95])
  k.box('paint', [-0.95, 0.72, -0.95], [0.95, 0.96, 0.95])
  k.box('paint', [-0.92, -0.26, 0.25], [0.92, 0.73, 0.94])
  for (const x of [-1, 0.78]) for (const z of [-1, 0.78]) k.box('paint', [x, -1, z], [x + 0.22, 1, z + 0.22])
  // The cell behind the glass, in front and on both sides.
  const [cx, y0, cz] = k.at(0, -0.25, -0.25), y = (v: number) => k.at(0, v, 0)[1] - y0
  upright(w, 'metal', [cx, y0, cz], round(12), [[0, 0.75], [y(-0.05), 0.75], [y(-0.02), 0.6], [y(0.5), 0.6], [y(0.53), 0.75], [y(0.73), 0.75]])
  k.box('glass', [-0.79, -0.26, -0.93], [0.79, 0.73, -0.9])
  for (const x of [-0.93, 0.9]) k.box('glass', [x, -0.26, -0.79], [x + 0.03, 0.73, 0.26])
  k.on('dark', 'front', [-0.6, -0.82], [0.6, -0.42], 0.03)
  k.on('yellow', 'front', [-0.45, -0.74], [0.45, -0.66], 0.045)
  k.on('light', 'front', [-0.2, -0.56], [0.2, -0.5], 0.045)
  // The dark fork above the port at the back.
  k.on('dark', 'back', [-0.12, -0.2], [0.12, 0.3], 0.03)
  k.on('dark', 'back', [-0.55, 0.3], [0.55, 0.58], 0.03)
  ports(w, name, from, to)
}

/** A machine below and the sphere behind glass above. */
function gravity(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.06)
  k.box('paint', [-1, -1, -1], [1, -0.82, 1])
  k.box('dark', [-0.8, -0.83, -0.8], [0.8, -0.05, 0.8])
  k.box('paint', [-0.98, -0.55, -0.7], [0.98, -0.3, 0.7])
  k.box('paint', [-0.99, -0.06, -0.99], [0.99, 0.08, 0.99])
  k.box('paint', [-1, 0.84, -1], [1, 1, 1])
  for (const x of [-0.98, 0.76]) for (const z of [-0.98, 0.76]) {
    k.box('paint', [x, -0.83, z], [x + 0.22, -0.05, z + 0.22])
    k.box('paint', [x, 0.07, z], [x + 0.22, 0.85, z + 0.22])
  }
  for (const z of [-0.93, 0.9]) k.box('glass', [-0.77, 0.07, z], [0.77, 0.85, z + 0.03])
  for (const x of [-0.93, 0.9]) k.box('glass', [x, 0.07, -0.77], [x + 0.03, 0.85, 0.77])
  ball(w, 'metal', k.at(0, 0.46, 0), 0.8)
  const [x, y, z] = k.at(0, 0.46, 0)
  w.rod('dark', [x, y, z - 0.9], [x, y, z - 0.75], 0.3, 0.3, 10)
  // The console in front.
  k.box('metal', [-0.5, -0.75, -0.92], [0.5, -0.15, -0.79])
  k.box('dark', [-0.4, -0.45, -0.95], [0.2, -0.22, -0.9])
  k.box('light', [0.28, -0.42, -0.95], [0.4, -0.32, -0.9])
}

/** A sphere in a cage, with a window in front, behind and above, and round hubs on the sides. */
function gyroscope(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0)
  const [wide, high, deep] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  // Frames in front and behind.
  for (const z of [-1, 0.6]) {
    for (const x of [-1, 0.74]) k.box('paint', [x, -1, z], [x + 0.26, 1, z + 0.4])
    for (const y of [-1, 0.7]) k.box('paint', [-0.75, y, z + 0.02], [0.75, y + 0.3, z + 0.38])
  }
  for (const z of [-0.9, 0.87]) k.box('glass', [-0.75, -0.72, z], [0.75, 0.72, z + 0.03])
  for (const x of [-0.9, 0.62]) k.box('dark', [x, -0.93, -0.62], [x + 0.28, -0.6, 0.62])
  for (const x of [-0.9, 0.62]) k.box('dark', [x, 0.6, -0.62], [x + 0.28, 0.93, 0.62])
  k.box('dark', [-0.63, -0.93, -0.62], [0.63, -0.78, 0.62])
  k.box('glass', [-0.63, 0.86, -0.62], [0.63, 0.9, 0.62])
  ball(w, 'metal', k.at(0, 0, 0), Math.min(wide, high, deep) * 0.31)
  const hub = Math.min(high, deep) * 0.17
  for (const way of [-1, 1]) w.rod('paint', k.at(way * 0.3, 0, 0), k.at(way * 0.97, 0, 0), hub * 0.5, hub, 10)
  for (const way of [-1, 1]) w.rod('metal', k.at(way * 0.96, 0, 0), k.at(way, 0, 0), hub * 0.6, hub * 0.6, 10)
  // A light above the front window.
  k.box('light', [-0.25, 0.8, -1], [0.25, 0.86, -0.97])
}

function smallAntenna(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0), [x, , z] = k.at(0, 0, 0), y = (v: number) => k.at(0, v, 0)[1], half = (to[0] - from[0]) / 2
  upright(w, 'paint', [x, 0, z], cutSquare(0.3), [[y(-1), 0], [y(-1), half], [y(-0.93), half], [y(-0.64), half * 0.5], [y(-0.64), 0]])
  w.rod('metal', [x, y(-0.65), z], [x, y(0.1), z], 0.045)
  w.rod('dark', [x, y(0.1), z], [x, y(1), z], 0.018, 0.012, 6)
  w.rod('metal', [x + 0.08, y(-0.45), z], [x + 0.08, y(0.45), z], 0.018, 0.012, 6)
  w.box('dark', [x - 0.06, y(-0.25), z - 0.06], [x + 0.1, y(-0.05), z + 0.06])
}

function largeAntenna(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0), [x, , z] = k.at(0, 0, 0), half = (to[0] - from[0]) / 2
  const y = (below: number) => to[1] - below
  upright(w, 'paint', [x, 0, z], cutSquare(0.4), [[from[1], 0], [from[1], half], [from[1] + 0.25, half], [from[1] + 1.6, 0.45], [from[1] + 1.6, 0]])
  w.rod('metal', [x, from[1] + 1.5, z], [x, y(5), z], 0.3, 0.2)
  w.rod('metal', [x, y(5.1), z], [x, y(0.3), z], 0.12, 0.09)
  w.rod('dark', [x, y(0.35), z], [x, y(0), z], 0.11)
  w.rod('metal', [x + 0.45, y(6), z], [x + 0.45, y(2.5), z], 0.08)
  w.box('dark', [x - 0.3, y(6.2), z - 0.3], [x + 0.55, y(4.8), z + 0.3])
  w.box('metal', [x, y(3.5), z - 0.06], [x + 0.5, y(3.38), z + 0.06])
  // Two panels, in front and behind.
  w.box('metal', [x - 0.07, y(1.75), z - 0.7], [x + 0.07, y(1.55), z + 0.7])
  for (const at of [-0.82, 0.66]) {
    w.box('paint', [x - 0.35, y(2.3), z + at], [x + 0.35, y(0.65), z + at + 0.16])
    w.box('dark', [x - 0.36, y(0.75), z + at - 0.01], [x + 0.36, y(0.64), z + at + 0.17])
  }
  // The handle on the left of the block.
  for (const [a, b] of [[8.3, 8.15], [9.9, 9.75]]) w.box('dark', [x - 0.75, y(a), z - 0.06], [x - 0.2, y(b), z + 0.06])
  w.box('dark', [x - 0.82, y(9.9), z - 0.07], [x - 0.7, y(8.15), z + 0.07])
}

/** 1 m: a drum in a tapered cage on a box. */
function smallDetector(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.02), [x, , z] = k.at(0, 0, 0), y = (v: number) => k.at(0, v, 0)[1], half = (to[0] - from[0]) / 2
  k.box('paint', [-0.96, -1, -0.96], [0.96, 0, 0.96])
  for (const i of [-1, 0.84]) for (const j of [-1, 0.84]) k.box('paint', [i, -0.99, j], [i + 0.16, 0.02, j + 0.16])
  k.on('metal', 'front', [-0.55, -0.85], [0.55, -0.5], 0.012)
  upright(w, 'dark', [x, 0, z], round(12), [[y(-0.02), half * 0.7], [y(0.8), half * 0.7]])
  for (const i of [-1, 1]) for (const j of [-1, 1]) w.rod('paint', k.at(i * 0.84, -0.02, j * 0.84), k.at(i * 0.45, 0.82, j * 0.45), 0.03, 0.025, 4)
  upright(w, 'paint', [x, 0, z], round(8), [[y(0.78), 0], [y(0.78), half * 0.78], [y(0.9), half * 0.78], [y(1), half * 0.55], [y(1), half * 0.3]])
  upright(w, 'dark', [x, 0, z], round(8), [[y(1), half * 0.3], [y(0.97), half * 0.2], [y(0.97), 0]])
}

/** The box under the head of the 5 m ore detector. */
function detectorBase(w: Workpiece, from: Place, to: Place) {
  const k = kit(w, from, to, 0.05)
  k.body(0.2)
  k.on('dark', 'front', [-0.5, -0.96], [0.5, -0.8], 0.03)
  k.on('paint', 'front', [-0.4, -0.9], [0.4, -0.45], 0.04)
  for (const side of ['left', 'right'] as const) k.window(side, [-0.45, -0.7], [0.45, -0.35])
}

/** 5 m: a ribbed head on a neck. */
function detector(w: Workpiece, from: Place, to: Place) {
  const mid = (from[1] + to[1]) / 2, high = to[1] - mid, half = (to[0] - from[0]) / 2
  const x = (from[0] + to[0]) / 2, z = (from[2] + to[2]) / 2, y = (v: number) => mid + v * high
  detectorBase(w, from, [to[0], mid, to[2]])
  upright(w, 'metal', [x, 0, z], round(12), [[y(0), half * 0.75], [y(0.1), half * 0.75], [y(0.1), half * 0.55], [y(0.28), half * 0.55], [y(0.28), half * 0.85], [y(0.34), half * 0.85], [y(0.34), 0]])
  upright(w, 'dark', [x, 0, z], round(16), [[y(0.34), 0], [y(0.34), half * 0.85], [y(0.36), half * 0.86], [y(0.86), half * 0.86]])
  upright(w, 'paint', [x, 0, z], round(16), [[y(0.83), half * 0.86], [y(0.84), half], [y(0.95), half], [y(1), half * 0.85], [y(1), half * 0.5]])
  upright(w, 'dark', [x, 0, z], round(16), [[y(1), half * 0.5], [y(0.97), half * 0.45], [y(0.97), 0]])
  for (let n = 0; n < 12; n++) {
    const a = (n / 12) * Math.PI * 2
    w.rod('paint', [x + Math.cos(a) * half * 0.9, y(0.36), z + Math.sin(a) * half * 0.9], [x + Math.cos(a) * half * 0.9, y(0.86), z + Math.sin(a) * half * 0.9], 0.1, 0.1, 4)
  }
}

export const machines: Record<string, Recipe> = {
  'Assembler 5 m': (w, from, to) => { assembler(w, from, to); ports(w, 'Assembler 5 m', from, to) },
  'Fabricator 10 m': (w, from, to) => { fabricator(w, from, to); ports(w, 'Fabricator 10 m', from, to, 0.14) },
  'Gearforge 2.5 m': (w, from, to) => { gearforge(w, from, to); ports(w, 'Gearforge 2.5 m', from, to) },
  'Refinery 7.5 m': (w, from, to) => { refinery(w, from, to); ports(w, 'Refinery 7.5 m', from, to, 0.12) },
  'Smelter 2.5 m': (w, from, to) => { smelter(w, from, to); ports(w, 'Smelter 2.5 m', from, to) },
  'Battery 0.5 m': smallBattery,
  'Battery 1.5 m': battery,
  'Battery 2.5 m': largeBattery,
  'Reactor 2.5 m': (w, from, to) => { smallReactor(w, from, to); ports(w, 'Reactor 2.5 m', from, to) },
  'Reactor 7.5 m': (w, from, to) => { largeReactor(w, from, to); ports(w, 'Reactor 7.5 m', from, to, 0.16) },
  'Solar Panel 5 m': (w, from, to) => solar(w, from, to, 1),
  'Solar Panel 10 m': (w, from, to) => solar(w, from, to, 2),
  'Wind Turbine 7.5 m': turbine,
  'Cargo Container 1.5 m': (w, from, to) => cargo(w, 'Cargo Container 1.5 m', from, to),
  'Cargo Container 2.5 m': (w, from, to) => cargo(w, 'Cargo Container 2.5 m', from, to),
  'Cargo Container 7.5 m': (w, from, to) => container(w, 'Cargo Container 7.5 m', from, to),
  'Hydrogen Tank 1.5 m': (w, from, to) => cubeTank(w, 'Hydrogen Tank 1.5 m', from, to, 'paint'),
  'Hydrogen Tank 5 m': (w, from, to) => standingTank(w, 'Hydrogen Tank 5 m', from, to),
  'Hydrogen Tank 12.5 m': (w, from, to) => standingTank(w, 'Hydrogen Tank 12.5 m', from, to),
  'Oxygen Tank 1.5 m': (w, from, to) => cubeTank(w, 'Oxygen Tank 1.5 m', from, to, 'white'),
  'O2/H2 Generator 1.5 m': smallGenerator,
  'O2/H2 Generator 5 m': largeGenerator,
  'Gravity Generator 5 m': gravity,
  'Gyroscope 0.5 m': gyroscope,
  'Gyroscope 2.5 m': gyroscope,
  'Gyroscope 7.5 m': gyroscope,
  'Antenna 1.5 m': smallAntenna,
  'Antenna 12.5 m': largeAntenna,
  'Ore Detector 1 m': smallDetector,
  'Ore Detector 5 m': detector,
}
