// Simple models of our own, put together from a few parts and fitted to the block's box
// in shapes.json. They are what the view shows without the game's models, which belong
// to Keen. Only ship3d.ts loads this file.
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

/** The same materials that genmodels uses. The view gives "paint" the block's colour. */
export type Look = 'paint' | 'dark' | 'metal' | 'black' | 'copper' | 'yellow' | 'light'
export type Piece = { look: Look; geometry: BufferGeometry }

type Point = [x: number, y: number]
/** A distance along the axis, and how wide the outline is there. */
type Step = [z: number, r: number]

const QUARTER = Math.PI / 2

/** Outlines run counterclockwise and reach from -1 to 1. */
const round = (corners: number): Point[] => Array.from({ length: corners }, (_, i) => {
  const a = (i / corners) * 4 * QUARTER
  return [Math.cos(a), Math.sin(a)]
})
/** A square without its corners. */
const cutSquare = (cut: number): Point[] => {
  const c = 1 - cut
  return [[1, -c], [1, c], [c, 1], [-c, 1], [-1, c], [-1, -c], [-c, -1], [c, -1]]
}

/** Makes an outline wider without making its corners or arcs wider. */
const widen = (outline: Point[], by: number): Point[] => outline.map(([x, y]) => [(x + (Math.abs(x) < 1e-6 ? 0 : Math.sign(x) * (by - 1))) / by, y])
const half = (outline: Point[]) => outline.filter((_, i) => i % 2 === 0)

const point = new Vector3()

/** Collects triangles by material. at says where parts go and how large they get. */
class Workpiece {
  private corners = new Map<Look, number[]>()

  constructor(public at: Matrix4) {}

  private add(look: Look, points: number[]) {
    const list = this.corners.get(look) ?? []
    this.corners.set(look, list)
    for (let i = 0; i < points.length; i += 3) list.push(...point.fromArray(points, i).applyMatrix4(this.at).toArray())
  }

  /** Follows the steps with an outline, as on a lathe. Outer sides go from the front to
   *  the back and inner ones return, so that all of them face outward. */
  turn(look: Look, outline: Point[], steps: Step[]) {
    for (let s = 1; s < steps.length; s++) {
      const [z0, r0] = steps[s - 1], [z1, r1] = steps[s]
      outline.forEach(([ax, ay], i) => {
        const [bx, by] = outline[(i + 1) % outline.length]
        const a = [ax * r0, ay * r0, z0], b = [bx * r0, by * r0, z0], c = [bx * r1, by * r1, z1], d = [ax * r1, ay * r1, z1]
        if (r0) this.add(look, [...a, ...b, ...c])
        if (r1) this.add(look, [...a, ...c, ...d])
      })
    }
  }

  /** A box, repeated around the axis. */
  boxes(look: Look, [x0, y0, z0]: number[], [x1, y1, z1]: number[], count = 1, start = 0) {
    const c = (i: number) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0]
    const sides = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    for (let n = 0; n < count; n++) {
      const a = start + (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (i: number) => { const [x, y, z] = c(i); return [x * cos - y * sin, x * sin + y * cos, z] }
      for (const [p, q, r, s] of sides) this.add(look, [...at(p), ...at(q), ...at(r), ...at(p), ...at(r), ...at(s)])
    }
  }

  /** Flat markings that face away from the axis at a distance of r, repeated around it. */
  marks(look: Look, r: number, [y0, y1]: Point, [z0, z1]: Point, count = 4, start = 0) {
    for (let n = 0; n < count; n++) {
      const a = start + (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (y: number, z: number) => [r * cos - y * sin, r * sin + y * cos, z]
      const [p, q, s, t] = [at(y0, z0), at(y1, z0), at(y1, z1), at(y0, z1)]
      this.add(look, [...p, ...q, ...s, ...p, ...s, ...t])
    }
  }

  /** A flat pipe on two or four sides, along points of distance from the middle and rising z. */
  pipe(look: Look, r: number, path: Point[], half: number, count: number) {
    for (let n = 0; n < count; n++) {
      const a = (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (y: number, z: number) => [r * cos - y * sin, r * sin + y * cos, z]
      for (let i = 1; i < path.length; i++) {
        const [y0, z0] = path[i - 1], [y1, z1] = path[i]
        const [p, q, s, t] = [at(y0 - half, z0), at(y0 + half, z0), at(y1 + half, z1), at(y1 - half, z1)]
        this.add(look, [...p, ...q, ...s, ...p, ...s, ...t])
      }
    }
  }

  /** One arm of a bend whose other arm goes to y. They meet halfway between the two, and
   *  the outer edge is cut off like the others. The first arm closes that. */
  bend(look: Look, cut: number, r: number, end: number, first: boolean) {
    const outline = cutSquare(cut), from = (y: number) => Math.max(y, cut - 1) * r
    outline.forEach(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length]
      const a = [ax * r, ay * r, from(ay)], b = [bx * r, by * r, from(by)], c = [bx * r, by * r, end], d = [ax * r, ay * r, end]
      this.add(look, [...a, ...b, ...c, ...a, ...c, ...d])
      if (!first || Math.max(ay, by) > cut - 1) return
      const [e, f] = [[b[0], b[2], b[1]], [a[0], a[2], a[1]]]
      this.add(look, [...b, ...a, ...f, ...b, ...f, ...e])
    })
  }

  /** Blades of a fan: flat, and pitched like a propeller's. */
  blades(look: Look, count: number, r0: number, r1: number, z0: number, z1: number) {
    for (let n = 0; n < count; n++) {
      const at = (r: number, turn: number, z: number) => {
        const a = ((n + turn) / count) * 4 * QUARTER
        return [Math.cos(a) * r, Math.sin(a) * r, z]
      }
      const [a, b, c, d] = [at(r0, 0, z0), at(r1, 0, z0), at(r1, 0.8, z1), at(r0, 0.8, z1)]
      this.add(look, [...a, ...c, ...b, ...a, ...d, ...c])
    }
  }

  finish(): Piece[] {
    return [...this.corners].map(([look, points]) => {
      const flat = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
      // Round sides look smooth, edges stay sharp.
      return { look, geometry: toCreasedNormals(flat, 0.5) }
    })
  }
}

/** For thrusters: x and y run from -1 to 1 around the middle of the block, and z from 0 at
 *  the front to 1 at the back. */
const shares = ([x0, y0, z0, x1, y1, z1]: number[]) =>
  new Matrix4().makeScale((x1 - x0) / 2, (y1 - y0) / 2, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, z0)

/** What differs between the sizes of the atmospheric thruster. Along the axis in shares
 *  of the length, across it in shares of half the width. */
interface Atmospheric {
  /** How much of the corners is missing. */
  cut: number
  /** Where the round cowl at the front ends, its width, and that of its opening. */
  cowl: [end: number, r: number, mouth: number]
  /** The painted frame. */
  body: [from: number, to: number]
  /** Paint around the front and the back of the frame. */
  collars: [front: number, back: number]
  nozzle: Step[]
  /** The small ones have a cone that sticks out of the nozzle, the others a copper ring in it. */
  cone: number
}

const ATMOSPHERIC: Record<string, Atmospheric> = {
  '1 m': { cut: 0.23, cowl: [0.1, 0.97, 0.78], body: [0.07, 0.58], collars: [0.28, 0.06], nozzle: [[0.6, 1], [0.7, 1], [0.95, 0.66]], cone: 1 },
  '2 m': { cut: 0.4, cowl: [0.18, 0.98, 0.78], body: [0.17, 0.66], collars: [0.04, 0.05], nozzle: [[0.64, 1], [0.7, 1], [0.95, 0.66]], cone: 1 },
  '5 m': { cut: 0.54, cowl: [0.27, 0.93, 0.66], body: [0.25, 0.81], collars: [0.05, 0.06], nozzle: [[0.8, 1], [0.84, 1], [1, 0.86]], cone: 0.95 },
  '10 m': { cut: 0.56, cowl: [0.2, 0.9, 0.74], body: [0.18, 0.76], collars: [0.07, 0.07], nozzle: [[0.74, 1], [0.8, 1], [1, 0.92]], cone: 0.95 },
}

function atmospheric(w: Workpiece, t: Atmospheric) {
  const frame = cutSquare(t.cut), disc = round(24)
  const [end, wide, mouth] = t.cowl, [from, to] = t.body, [front, back] = t.collars
  // Half the length of a side of the frame, and how far out its corners are.
  const flat = 1 - t.cut, corner = (2 - t.cut) / Math.SQRT2
  // The fan sits near the front, however long the cowl is.
  const fan = Math.min(end, 0.14), lip = mouth + 0.1

  // The intake: a painted cowl with a dark lip, and a fan in it.
  w.turn('dark', disc, [[fan, mouth], [0.012, mouth], [0, mouth + 0.02], [0, lip - 0.01], [0.02, lip + 0.02]])
  w.turn('paint', disc, [[0.02, lip + 0.02], [end * 0.6, wide], [end, wide]])
  w.turn('dark', disc, [[fan, 0], [fan, mouth]])
  w.blades('metal', 12, 0.16, mouth - 0.02, fan * 0.35, fan * 0.9)
  w.turn('metal', half(disc), [[0.01, 0], [fan * 0.3, 0.14], [fan, 0.18]])

  // The frame is painted, and shows the machine inside at its corners.
  w.turn('dark', frame, [[from + 0.01, wide - 0.05], [from + 0.01, 0.86], [t.nozzle[0][0] + 0.01, 0.86], [t.nozzle[0][0] + 0.01, 0]])
  // Its corners must not reach out of the cowl, or one could look past it.
  const hole = Math.min(0.84, (0.99 * wide) / corner)
  const collar = (z0: number, z1: number, r: number) => w.turn('paint', frame, [[z1, hole], [z0, hole], [z0, r - 0.05], [z0 + 0.015, r], [z1, r], [z1, hole]])
  collar(from, from + front, 0.985)
  collar(to - back, to, 0.99)
  const z0 = from + front * 0.5, z1 = to - back * 0.5
  w.boxes('paint', [0.84, -flat * 0.8, z0], [0.985, flat * 0.8, z1], 4)
  // A hatch on each side, and pipes along the corners.
  const middle = (from + front + to - back) / 2, long = (to - back - from - front) * 0.3
  w.boxes('dark', [0.9, -flat * 0.35, middle - long], [1, flat * 0.35, middle + long], 4)
  for (const y of [-0.15, 0.06]) w.boxes('metal', [corner * 0.84, y, z0], [corner * 0.93, y + 0.09, z1], 4, QUARTER / 2)

  // The nozzle, open at the back.
  const [z, r] = t.nozzle.at(-1)!, inner = r - 0.08, deep = z - 0.12
  w.turn('dark', disc, [[t.nozzle[0][0], 0.8], ...t.nozzle, [z, inner], [deep, inner * 0.8]])
  w.turn('dark', disc, [[deep, inner * 0.8], [deep, 0]])
  if (t.cone < 1) w.turn('copper', disc, [[deep, inner * 0.66], [deep + 0.02, inner * 0.62], [deep + 0.02, inner * 0.5]])
  w.turn('dark', half(disc), [[deep, inner * 0.5], [z - 0.03, inner * 0.26], [t.cone, 0.08], [t.cone, 0]])
}

/** A box with a painted front, and a round nozzle behind it. */
interface Ion {
  /** How much wider than high it is. */
  wide: number
  /** Where the box, the painted part behind it and the nozzle's floor are. */
  box: number
  neck: number
  floor: number
  /** Widths of the neck at both ends, and of the nozzle. */
  taper: [number, number]
  nozzle: number
  /** The front has two dark stripes instead of a dark edge. */
  stripes?: boolean
}

const ION: Record<string, Ion> = {
  '1 m': { wide: 1, box: 0.5, neck: 0.74, floor: 0.8, taper: [0.94, 0.86], nozzle: 0.82 },
  '1.5 m': { wide: 1.5, box: 0.5, neck: 0.84, floor: 0.86, taper: [0.97, 0.95], nozzle: 0.97 },
  '5 m': { wide: 1, box: 0.5, neck: 0.72, floor: 0.8, taper: [0.97, 0.9], nozzle: 0.89 },
  '7.5 m': { wide: 1.5, box: 0.5, neck: 0.86, floor: 0.88, taper: [0.97, 0.95], nozzle: 0.97, stripes: true },
}

function ion(w: Workpiece, t: Ion) {
  const disc = widen(round(24), t.wide), square = widen(cutSquare(0.001), t.wide), plate = widen(cutSquare(0.16), t.wide)
  // The box has dark edges, and plates on its sides.
  w.turn(t.stripes ? 'paint' : 'dark', square, [[0.006, 0], [0.006, 0.98], [t.box, 0.98], [t.box, 0.6]])
  if (t.stripes) for (const x of [-0.6, 0.48]) w.boxes('dark', [x, -0.98, 0], [x + 0.12, 0.98, 0.01])
  else w.turn('paint', plate, [[0, 0], [0, 0.86], [0.006, 0.86]])
  const from = t.box * 0.1, to = t.box * 0.92
  for (const [r, start] of [[0.986, 0], [0.995, QUARTER]]) w.marks('paint', r, [-0.86, 0.86], [from, to], 2, start)
  // Bent pipes on the left and the right.
  for (const y of [-1, 1]) {
    const path = [[0.64, t.box * 0.2], [0.64, t.box * 0.52], [0.3, t.box * 0.84], [0.3, t.box * 0.99]].map(([a, z]): Point => [a * y, z])
    w.pipe('dark', 0.993, path, 0.11, 2)
    w.pipe('metal', 1, path, 0.06, 2)
  }
  // The neck becomes round.
  const [a, b] = t.taper
  w.turn('paint', widen(cutSquare(0.45), t.wide), [[t.box, a], [t.box + (t.neck - t.box) * 0.6, a], [t.neck, b * 0.97], [t.neck, 0]])
  // The nozzle, open at the back, with a plug in it.
  const rim = t.nozzle, inner = rim - 0.13 / t.wide
  w.turn('dark', disc, [[t.neck, 0], [t.neck, rim * 0.96], [t.neck + 0.03, rim * 0.97]])
  w.turn('metal', disc, [[t.neck + 0.03, rim * 0.97], [t.neck + 0.05, rim], [1, rim], [1, inner], [t.floor, inner * 0.9]])
  w.turn('dark', disc, [[t.floor, inner * 0.9], [t.floor, 0]])
  w.turn('metal', widen(half(round(24)), t.wide), [[t.floor, 0.5], [0.93, 0.48], [0.95, 0.42], [0.95, 0]])
}

/** A base with a round bell behind it. */
interface Hydrogen {
  cut: number
  base: number
  /** What the front looks like, from the edge to the middle. */
  front: [look: Look, r: number][]
  /** From the neck to the rim. */
  bell: Step[]
  /** The rim's colour. */
  rim: Look
  /** Feet at the corners. */
  feet?: boolean
  pipes?: boolean
}

const HYDROGEN: Record<string, Hydrogen> = {
  '0.5 m': { cut: 0.32, base: 0.26, front: [['dark', 1], ['metal', 0.8]], bell: [[0.32, 0.8], [0.6, 0.9], [0.9, 0.93]], rim: 'metal' },
  '2 m': { cut: 0.4, base: 0.27, front: [['dark', 1], ['metal', 0.84]], bell: [[0.42, 0.77], [0.7, 0.89], [0.94, 0.95]], rim: 'metal', pipes: true },
  '2.5 m': { cut: 0.3, base: 0.4, front: [['paint', 1], ['dark', 0.56], ['metal', 0.46]], bell: [[0.48, 0.86], [0.7, 0.92], [0.92, 0.96]], rim: 'metal', feet: true },
  '7.5 m': { cut: 0.36, base: 0.36, front: [['dark', 1], ['paint', 0.94], ['dark', 0.68], ['metal', 0.16]], bell: [[0.42, 0.82], [0.7, 0.92], [0.9, 0.96]], rim: 'dark', feet: true, pipes: true },
}

function hydrogen(w: Workpiece, t: Hydrogen) {
  const disc = round(24), base = cutSquare(t.cut)
  // The feet stand out a little.
  const z = t.feet ? 0.012 : 0
  t.front.forEach(([look, r], i) => w.turn(look, base, [[z, t.front[i + 1]?.[1] ?? 0], [z, r]]))
  // The base: painted, with a dark edge at the front.
  const wide = t.feet ? 0.96 : 1
  w.turn('dark', base, [[z, 1], [t.base * 0.3, 1], [t.base * 0.3, wide * 0.9]])
  w.turn('paint', base, [[t.base * 0.3, wide * 0.97], [t.base * 0.7, wide * 0.97], [t.base, wide * 0.88], [t.base, 0.5]])
  w.marks('metal', wide * 0.975, [-0.3, 0.3], [t.base * 0.36, t.base * 0.66])
  if (t.feet) w.boxes('metal', [0.78, 0.78, 0], [1, 1, t.base * 0.6], 4)
  // The neck, with a copper ring.
  const [start, neck] = t.bell[0]
  w.turn('dark', disc, [[t.base, neck * 0.86], [start, neck * 0.86]])
  w.turn('copper', disc, [[start - 0.05, neck * 0.86], [start - 0.05, neck * 0.94], [start - 0.01, neck * 0.94], [start - 0.01, neck * 0.86]])
  if (t.pipes) {
    const r = Math.min(0.99, neck * 1.12)
    for (const y of [-0.2, 0.14]) w.boxes('copper', [r * 0.93, y, t.base * 0.7], [r, y + 0.06, start + 0.05], 4, QUARTER / 2)
  }
  // The bell, open at the back.
  const [end, wideEnd] = t.bell.at(-1)!, rim = Math.min(0.995, wideEnd + 0.04)
  w.turn('black', disc, [[start, neck * 0.86], [start, neck + 0.03], [start + 0.03, neck + 0.03], [start + 0.03, neck]])
  w.turn('paint', disc, t.bell)
  w.turn(t.rim, disc, [[end, wideEnd], [end + 0.01, rim], [0.985, rim], [1, rim - 0.02], [1, rim - 0.08]])
  w.turn('metal', disc, [[1, rim - 0.08], [start + 0.06, neck * 0.7], [start - 0.02, 0.2], [start - 0.02, 0]])
  w.turn('metal', half(disc), [[start, 0.2], [start + 0.05, 0.16], [start + 0.07, 0]])
}

/** Turns that point z to a side of the block. */
const SIDES = {
  front: new Matrix4().makeRotationY(2 * QUARTER), back: new Matrix4(),
  left: new Matrix4().makeRotationY(-QUARTER), right: new Matrix4().makeRotationY(QUARTER),
  up: new Matrix4().makeRotationX(-QUARTER), down: new Matrix4().makeRotationX(QUARTER),
}
type Side = keyof typeof SIDES

/** Where conveyors connect, by name and for some by size. */
const PORTS: Record<string, Side[]> = {
  'Curved': ['front', 'up'],
  'T-Junction 0.5': ['front', 'left', 'right'],
  'T-Junction 2.5': ['back', 'left', 'right'],
  'Cross Junction': ['front', 'back', 'left', 'right'],
  'Node Junction': ['front', 'back', 'left', 'right', 'up', 'down'],
}
const CONVEYORS = ['Straight', 'Short', 'Slice', 'Sorter', 'Curved', 'T-Junction', 'Cross Junction', 'Node Junction', 'Adaptor End', 'Adaptor Short', 'Adaptor Straight']
/** The small ones and these have a yellow ring around their ports. */
const YELLOW = ['Straight', 'Curved', 'Node Junction', 'Slice', 'Adaptor Straight']

/** Where a pipe ends: a frame, a ring and a cover with two handles. */
function port(w: Workpiece, l: number, outline: Point[], ring: Look, deep = 0.06) {
  const z = l - Math.min(0.03, deep * 0.7)
  w.turn('paint', outline, [[l, 0.985], [l, 0.87], [z, 0.85]])
  w.turn(ring, outline, [[z, 0.85], [z, 0.73], [l - deep, 0.72]])
  w.turn('metal', outline, [[l - deep, 0.72], [l - deep, 0]])
  for (const y of [-0.13, 0.05]) w.boxes('dark', [-0.38, y, l - deep], [0.38, y + 0.08, l - deep * 0.6])
}

/** A small port in the middle of a side. */
function hatch(w: Workpiece, l: number) {
  const outline = cutSquare(0.3)
  w.turn('yellow', outline, [[l - 0.03, 0.28], [l, 0.28], [l, 0.22], [l - 0.01, 0.22]])
  w.turn('metal', outline, [[l - 0.01, 0.22], [l - 0.01, 0]])
}

function conveyor(w: Workpiece, kind: string, size: string, box: number[], insert: boolean) {
  const ports = PORTS[kind] ?? PORTS[`${kind} ${size}`] ?? ['front', 'back']
  const small = size === '0.5', node = kind === 'Node Junction' && !small, curved = kind === 'Curved'
  const straight = ports.length === 2 && !curved
  // A pipe is as wide as the block's narrowest side, but the flat ones lie across it.
  const [dx, dy, dz] = [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
  const s = (straight ? dx : Math.min(dx, dy, dz)) / 2
  // Pipes meet in the middle, or half a pipe from a side without a port.
  const middle = (a: number, low: Side, high: Side) => {
    const [l, h] = [ports.includes(low), ports.includes(high)]
    return l === h ? (box[a] + box[a + 3]) / 2 : l ? box[a + 3] - s : box[a] + s
  }
  const hub = new Vector3(middle(0, 'left', 'right'), middle(1, 'down', 'up'), middle(2, 'front', 'back'))
  // Wall inserts are as wide as their frame, so that they leave no gap.
  const wide = insert ? s / 0.985 : s
  const to = (side: Side) => w.at.makeTranslation(hub).multiply(SIDES[side]).scale(point.set(wide, wide, s))
  const length = (side: Side) => {
    const way = point.set(0, 0, 1).applyMatrix4(SIDES[side]).round()
    const a = [way.x, way.y, way.z].findIndex((v) => v)
    return Math.abs(box[way.getComponent(a) > 0 ? a + 3 : a] - hub.getComponent(a)) / s
  }
  const cut = insert ? 0.03 : 0.22, outline = cutSquare(cut)
  const ring: Look = small || YELLOW.includes(kind) ? 'yellow' : 'metal'
  const chamfer = ((2 - cut) / Math.SQRT2) * 0.99

  if (node) {
    to('back')
    w.boxes('paint', [-0.985, -0.985, -0.985], [0.985, 0.985, 0.985])
  }
  for (const side of ports) {
    const l = length(side)
    to(side)
    if (node) {
      const frame = cutSquare(0.25)
      w.turn('dark', frame, [[0.99, 0.63], [0.99, 0.6]])
      w.turn('paint', frame, [[0.985, 0.6], [1, 0.6], [1, 0.52]])
      w.turn('yellow', frame, [[1, 0.52], [0.991, 0.43]])
      w.turn('metal', frame, [[0.991, 0.43], [0.991, 0]])
      for (const y of [-0.08, 0.03]) w.boxes('dark', [-0.22, y, 0.991], [0.22, y + 0.05, 0.997])
      continue
    }
    if (kind === 'Adaptor End' && side === 'front') {
      w.turn('paint', outline, [[0, 0.985], [l - 0.08, 0.985], [l - 0.02, 0.93], [l - 0.02, 0]])
      hatch(w, l)
      continue
    }
    // Where short arms meet, the covers have to lie outside of each other's walls.
    const tight = !straight && l < 1.2, wall = tight ? 0.97 : 0.985
    port(w, l, outline, ring, tight ? 0.02 : kind === 'Adaptor Short' ? l * 0.7 : 0.06)
    if (insert) {
      w.turn('paint', outline, [[l * 0.35, 0.88], [l * 0.35, 0.985], [l, 0.985]])
      w.turn('dark', outline, [[0, 0.9], [l * 0.35, 0.9]])
    } else if (kind === 'Sorter') {
      // Two ends, and a machine with a screen on each side between them.
      w.turn('paint', outline, [[0.42, 0.86], [0.42, 0.94], [0.48, 0.985], [l, 0.985]])
      w.turn('dark', outline, [[0, 0.87], [0.42, 0.87]])
      w.turn('paint', outline, [[0, 0.94], [0.26, 0.94], [0.26, 0.87]])
    } else {
      const end = tight ? l - 0.12 : l
      if (curved) w.bend('paint', cut, wall, end, side === 'front')
      else w.turn('paint', outline, [[0, wall], [end, wall]])
      if (tight) w.turn('paint', outline, [[end, wall], [end, 0.985], [l, 0.985]])
      // Lights along the cut edges. In a bend, the inner ones are shorter.
      for (let n = 0; n < 4; n++) w.marks('light', chamfer * (wall / 0.985), [-0.02, 0.02], [curved ? (n < 2 ? 0.9 : -0.85) : 0, end], 1, (n + 0.5) * QUARTER)
      if (straight) for (const y of [-0.62, 0.59]) w.marks('dark', 0.995, [y, y + 0.03], [0, l - (small ? 0 : 0.12)])
      if (!small && l > 0.3) w.turn('dark', outline, [[l - 0.12, 0.98], [l - 0.12, 0.995], [l - 0.1, 0.995], [l - 0.1, 0.98]])
    }
  }
  if (kind === 'Sorter') {
    to('back')
    w.boxes('metal', [0.8, -0.42, -0.36], [0.98, 0.42, 0.36], 4)
    w.marks('light', 0.995, [-0.32, 0.32], [-0.26, 0.26])
  }
  if (kind === 'Adaptor Straight') for (const side of ['left', 'right', 'up', 'down'] as const) {
    to(side)
    hatch(w, 1)
  }
}

/** The recipe's model of a block, or nothing if there is none. box is in metres, from
 *  the block's position. */
export function recipe(name: string, box: number[]): Piece[] | undefined {
  const [, thruster, size] = name.match(/^(Atmospheric|Ion|Hydrogen) Thruster (.+)$/) ?? []
  const w = new Workpiece(shares(box))
  if (thruster === 'Atmospheric' && ATMOSPHERIC[size]) atmospheric(w, ATMOSPHERIC[size])
  else if (thruster === 'Ion' && ION[size]) ion(w, ION[size])
  else if (thruster === 'Hydrogen' && HYDROGEN[size]) hydrogen(w, HYDROGEN[size])
  else {
    const [, insert, kind, metres] = name.match(/^(Wall Insert )?Conveyor ?(.*?) ?([\d.]+) m$/) ?? []
    if (!metres || !(insert || CONVEYORS.includes(kind))) return
    conveyor(w, kind, metres, box, !!insert)
  }
  return w.finish()
}
