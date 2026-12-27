// The rules of the ship editor: where blocks are, what fits, undo. No drawing and no
// Svelte in here. Places are cells of 0.25 m, as in BlueprintView.
import list from './shapes.json'
import type { BlueprintChanges, BlueprintView } from './types.ts'

/** The cells a block takes up, and the places on its surface that hold on to others, for
 *  each of the sides in SIDES. Every six numbers are a box from its first to its last cell. */
interface Room {
  cells: number[]; mounts: number[][]
  /** Where conveyors connect, on the same sides. Not all blocks have them. */
  ports?: number[][]
}
const rooms = (list as unknown as { rooms: Record<string, Room> }).rooms

export type Turn = [number, number, number, number]
export type Cells = [number, number, number]
/** Kind, x, y, z, turn and colour (-1 for none), as in BlueprintView. Never changed,
 *  only replaced, so that two can be compared with ===. */
export type Block = readonly [kind: number, x: number, y: number, z: number, turn: number, color: number]
/** The cells from lo up to, but without, hi. */
export interface Box { lo: Cells; hi: Cells }
/** A block that the pointer is on, where on it, and on which side: axis 0 to 2, and 1 or -1. */
export interface Hit {
  i: number; point: Cells; axis: number; side: number; far: number
  /** On the face where the section cuts through the block. */
  cut?: boolean
}
/** A plane through the ship, as in Fusion's section analysis. What is on that side of it, 1 or
 *  -1, is out of sight. It runs between cells: at is counted as in a Box. */
export interface Cut { axis: number; side: number; at: number }
interface Edit { i: number; from: Block | null; to: Block | null }

const AXES = [0, 1, 2] as const
/** The size of the boxes that blocks are looked up in, in cells. */
const ROOM = 8
/** The furthest a block can be from the zero point. The server has the same limit. */
export const FAR = 20_000
/** The most blocks that are placed at once. More would make the pointer lag. */
const MOST = 2500

const h = Math.SQRT1_2
const times = (a: Turn, b: Turn): Turn => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
/** The same turn in the same numbers every time, as the server writes it. */
function tidy(q: Turn): Turn {
  const n = q.map((v) => Math.round((v / Math.hypot(...q)) * 1e4) / 1e4)
  const sign = Math.sign(n.findLast((v) => v) ?? 1)
  return n.map((v) => v * sign + 0) as Turn
}
const quarter = (axis: number, way: number) => AXES.map((a) => (a === axis ? h * way : 0)).concat(h) as Turn

/** The 24 ways a block can stand in the cells. The first is not turned. */
export const TURNS: Turn[] = [[0, 0, 0, 1]]
for (const q of TURNS) {
  for (const a of AXES) {
    const next = tidy(times(quarter(a, 1), q))
    if (!TURNS.some((t) => String(t) === String(next))) TURNS.push(next)
  }
}

/** Turns a cell about the zero point. Only for the 24 turns, whose results are whole. */
export function turnCell([x, y, z]: Cells, [a, b, c, w]: Turn): Cells {
  return [
    Math.round((1 - 2 * (b * b + c * c)) * x + 2 * (a * b - w * c) * y + 2 * (a * c + w * b) * z) + 0,
    Math.round(2 * (a * b + w * c) * x + (1 - 2 * (a * a + c * c)) * y + 2 * (b * c - w * a) * z) + 0,
    Math.round(2 * (a * c - w * b) * x + 2 * (b * c + w * a) * y + (1 - 2 * (a * a + b * b)) * z) + 0,
  ]
}

/** Front, back, left, right, up and down, in the order of the game. The opposite of a
 *  side has its number with the last bit changed. */
const SIDES: Cells[] = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0]]

/** What a kind of block is like when it is turned in one of the ways. */
interface Body { box: Box; cells: Box[]; mounts: Box[][]; ports: Box[][] }

function bodyOf(name: string, turn: Turn): Body {
  const boxes = (l: number[]) => {
    const out: Box[] = []
    for (let n = 0; n < l.length; n += 6) {
      const one = turnCell(l.slice(n, n + 3) as Cells, turn), two = turnCell(l.slice(n + 3, n + 6) as Cells, turn)
      out.push({ lo: AXES.map((a) => Math.min(one[a], two[a])) as Cells, hi: AXES.map((a) => Math.max(one[a], two[a]) + 1) as Cells })
    }
    return out
  }
  const own = rooms[name], cells = boxes(own?.cells ?? [0, 0, 0, 0, 0, 0])
  const mounts: Box[][] = SIDES.map(() => []), ports: Box[][] = SIDES.map(() => [])
  const sideOf = (side: number) => { const to = String(turnCell(SIDES[side], turn)); return SIDES.findIndex((s) => String(s) === to) }
  // Nothing is known about blocks that are newer than the planner, so they hold on every side.
  if (!own) mounts.forEach((l) => l.push(cells[0]))
  else {
    own.mounts.forEach((l, side) => (mounts[sideOf(side)] = boxes(l)))
    own.ports?.forEach((l, side) => (ports[sideOf(side)] = boxes(l)))
  }
  const box = {
    lo: AXES.map((a) => Math.min(...cells.map((c) => c.lo[a]))) as Cells,
    hi: AXES.map((a) => Math.max(...cells.map((c) => c.hi[a]))) as Cells,
  }
  return { box, cells, mounts, ports }
}
/** The box around a block at the zero point. */
export const cellsOf = (name: string): Box => bodyOf(name, TURNS[0]).box

const meets = (a: Box, b: Box) => AXES.every((k) => a.lo[k] < b.hi[k] && b.lo[k] < a.hi[k])
/** Whether two boxes share cells when b is moved. */
function meetsAt(a: Box, b: Box, x: number, y: number, z: number) {
  return a.lo[0] < b.hi[0] + x && b.lo[0] + x < a.hi[0] && a.lo[1] < b.hi[1] + y && b.lo[1] + y < a.hi[1]
    && a.lo[2] < b.hi[2] + z && b.lo[2] + z < a.hi[2]
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Blocks that are looked past: none, one, or those that move together. */
type Except = number | ReadonlySet<number>

/** All steps of up to three cells, the shortest first. */
const STEPS: Cells[] = []
for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) for (let z = -3; z <= 3; z++) if (x * x + y * y + z * z <= 9) STEPS.push([x, y, z])
const long = (c: Cells) => c[0] ** 2 + c[1] ** 2 + c[2] ** 2
STEPS.sort((a, b) => long(a) - long(b))

export const moved = (b: Block, by: Cells): Block => [b[0], b[1] + by[0], b[2] + by[1], b[3] + by[2], b[4], b[5]]

const shift = ({ lo, hi }: Box, x: number, y: number, z: number): Box => ({ lo: [lo[0] + x, lo[1] + y, lo[2] + z], hi: [hi[0] + x, hi[1] + y, hi[2] + z] })
/** How far a point is from a box along each axis, 0 if it is inside. */
const apart = ({ lo, hi }: Box, p: Cells) => AXES.map((a) => Math.max(lo[a] - p[a], p[a] - hi[a], 0)) as Cells
/** The step that puts one box around the middle of another. Between an odd and an even
 *  number of cells it is half a cell off, first to one side and on the way back to the other,
 *  so that a block that is turned on and on does not wander off. */
const recentre = (from: Box, to: Box) => AXES.map((a) => {
  const half = (from.lo[a] + from.hi[a] - to.lo[a] - to.hi[a]) / 2
  return (from.hi[a] - from.lo[a]) % 2 ? Math.floor(half) : Math.ceil(half)
}) as Cells

/** A way to put a block, and what speaks for it. */
export interface Way { block: Block; links: number; held: boolean }

/** A ship with everything that was done to it. */
export class Ship {
  readonly name: string
  readonly kinds: string[]
  readonly turns: Turn[]
  readonly colors: string[]
  /** null for those that were removed. A block keeps its place in this list. */
  readonly blocks: (Block | null)[] = []
  /** How many blocks the opened file has, and how many of them are the ship. The rest
   *  is docked to it and stays as it is. */
  readonly opened: number
  readonly main: number
  /** How many blocks there are now. */
  count = 0
  /** Blocks behind it cannot be seen, pointed at or built on. */
  cut?: Cut
  /** Sees every change, for drawing it. */
  onchange?: (i: number, from: Block | null, to: Block | null) => void

  private before: (Block | null)[]
  private rooms = new Map<number, number[]>()
  private low: Cells = [Infinity, Infinity, Infinity]
  private high: Cells = [-Infinity, -Infinity, -Infinity]
  private bodies = new Map<number, Body>()
  private done: Edit[][] = []
  private undone: Edit[][] = []
  private saved: Edit[] | undefined

  constructor(view: BlueprintView = { name: 'New ship', kinds: [], turns: [], colors: [], blocks: [], main: 0 }) {
    this.name = view.name
    this.kinds = [...view.kinds]
    this.turns = view.turns.map((t) => [...t])
    this.colors = [...view.colors]
    this.main = view.main
    for (let n = 0; n < view.blocks.length; n += 6) this.blocks.push(view.blocks.slice(n, n + 6) as unknown as Block)
    this.opened = this.count = this.blocks.length
    this.before = [...this.blocks]
    for (let i = 0; i < this.main; i++) this.file(i, this.blocks[i]!, true)
  }

  /** How many blocks there are of each kind, by name. */
  tally() {
    const n = new Map<string, number>()
    for (const b of this.blocks) if (b) n.set(this.kinds[b[0]], (n.get(this.kinds[b[0]]) ?? 0) + 1)
    return n
  }
  kind = (name: string) => place(this.kinds, name)
  color = (hex: string) => place(this.colors, hex)
  turn(t: Turn) {
    const n = this.turns.findIndex((o) => String(o) === String(t))
    return n < 0 ? this.turns.push(t) - 1 : n
  }
  /** That turn and a quarter more, about an axis of the ship. */
  turned = (turn: number, axis: number, way = 1) => this.turn(tidy(times(quarter(axis, way), this.turns[turn])))

  /** Docked ships and removed blocks cannot be changed. */
  editable = (i: number) => !!this.blocks[i] && (i < this.main || i >= this.opened)

  private body(b: Block) {
    const key = b[0] * 4096 + b[4]
    let own = this.bodies.get(key)
    if (!own) this.bodies.set(key, own = bodyOf(this.kinds[b[0]], this.turns[b[4]]))
    return own
  }
  /** The box around a block. Slopes and turrets do not take up all of it. */
  box(b: Block): Box {
    const own = this.body(b).box
    return { lo: [own.lo[0] + b[1], own.lo[1] + b[2], own.lo[2] + b[3]], hi: [own.hi[0] + b[1], own.hi[1] + b[2], own.hi[2] + b[3]] }
  }

  /** Whether all of a block is cut away. One that the section goes through is not. */
  hidden(b: Block) {
    if (!this.cut) return false
    const { axis, side, at } = this.cut, { lo, hi } = this.box(b)
    return side > 0 ? lo[axis] >= at : hi[axis] <= at
  }
  /** The part of a line that is not cut away, or undefined if there is none. */
  seen(from: Cells, way: Cells): [start: number, end: number] | undefined {
    if (!this.cut) return [0, Infinity]
    const { axis, side, at } = this.cut
    const inside = side * (at - from[axis]), leaves = side * way[axis], t = inside / leaves
    if (inside >= 0) return [0, leaves > 0 ? t : Infinity]
    return leaves < 0 ? [t, Infinity] : undefined
  }

  /** The number of the room that has a cell. */
  private room = (x: number, y: number, z: number) => (x + 8192) * 2 ** 28 + (y + 8192) * 2 ** 14 + z + 8192
  private *roomsOf({ lo, hi }: Box) {
    const [a, b] = [lo, hi].map((c, n) => c.map((v) => clamp(Math.floor((v - n) / ROOM), -8000, 8000)))
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) yield this.room(x, y, z)
  }
  private file(i: number, b: Block, there: boolean) {
    const box = this.box(b)
    for (const r of this.roomsOf(box)) {
      const list = this.rooms.get(r)
      if (!there) list!.splice(list!.indexOf(i), 1)
      else if (list) list.push(i)
      else this.rooms.set(r, [i])
    }
    if (there) for (const a of AXES) {
      this.low[a] = Math.min(this.low[a], box.lo[a])
      this.high[a] = Math.max(this.high[a], box.hi[a])
    }
  }

  /** Whether two blocks take up the same cells. The game does not load such a ship. */
  private overlap(a: Block, b: Block) {
    const [x, y, z] = [b[1] - a[1], b[2] - a[2], b[3] - a[3]], other = this.body(b).cells
    return this.body(a).cells.some((p) => other.some((q) => meetsAt(p, q, x, y, z)))
  }
  /** Whether two blocks hold on to each other: both need a mount at the same place. */
  private joined(a: Block, b: Block) {
    const [x, y, z] = [b[1] - a[1], b[2] - a[2], b[3] - a[3]], one = this.body(a).mounts, two = this.body(b).mounts
    return SIDES.some((s, n) => one[n].some((p) => two[n ^ 1].some((q) => meetsAt(p, q, x - s[0], y - s[1], z - s[2]))))
  }
  /** The blocks whose boxes are next to a block's own one or share cells with it. */
  private around(b: Block, except: Except) {
    const { lo, hi } = this.box(b)
    return this.within({ lo: lo.map((v) => v - 1) as Cells, hi: hi.map((v) => v + 1) as Cells }, except)
  }
  /** Whether a block would hold on to the ship there. The first one always does. */
  holds = (b: Block, except: Except = -1) =>
    this.count <= (typeof except === 'number' ? Number(except >= 0) : except.size) || this.around(b, except).some((i) => this.joined(b, this.blocks[i]!))

  /** The blocks whose boxes share cells with a box. */
  within(box: Box, except: Except = -1) {
    const found = new Set<number>()
    const skip = typeof except === 'number' ? (i: number) => i === except : (i: number) => except.has(i)
    for (const r of this.roomsOf(box)) {
      for (const i of this.rooms.get(r) ?? []) if (!skip(i) && !found.has(i) && meets(box, this.box(this.blocks[i]!))) found.add(i)
    }
    return [...found]
  }

  /** Why a block cannot be there, or undefined if it can. */
  refuses(b: Block, except: Except = -1): string | undefined {
    if (b.slice(1, 4).some((v) => Math.abs(v) > FAR)) return 'Too far away from the ship'
    if (this.hidden(b)) return 'This place is cut away. Move the section to build there'
    const other = this.within(this.box(b), except).find((i) => this.overlap(b, this.blocks[i]!))
    if (other !== undefined) return `No room: ${this.kinds[this.blocks[other]![0]] || 'an unknown block'} is there`
  }

  /** The same for blocks that stay together, and whether something holds them. */
  fits(blocks: Block[], except: Except = -1): { no?: string; held: boolean } {
    for (const b of blocks) {
      const no = this.refuses(b, except)
      if (no) return { no, held: false }
    }
    return { held: blocks.some((b) => this.holds(b, except)) }
  }
  /** The shortest step to a place near by where blocks have room and are held. */
  snap(blocks: Block[], except: Except = -1): Cells | undefined {
    // Large groups look less far, so that they still follow the pointer.
    return STEPS.slice(0, Math.ceil(20_000 / blocks.length)).find((by) => {
      const f = this.fits(blocks.map((b) => moved(b, by)), except)
      return !f.no && f.held
    })
  }
  /** The box around several blocks. */
  boxAll(blocks: Block[]): Box {
    const lo: Cells = [Infinity, Infinity, Infinity], hi: Cells = [-Infinity, -Infinity, -Infinity]
    for (const b of blocks) {
      const box = this.box(b)
      for (const a of AXES) lo[a] = Math.min(lo[a], box.lo[a]), hi[a] = Math.max(hi[a], box.hi[a])
    }
    return { lo, hi }
  }
  /** Blocks after a quarter turn about their middle. A cube stays in the same cells. */
  turnedAll(blocks: Block[], axis: number, way = 1): Block[] {
    const q = quarter(axis, way), [, ...from] = blocks[0]
    const out = blocks.map((b): Block => {
      const at = turnCell([b[1] - from[0], b[2] - from[1], b[3] - from[2]], q)
      return [b[0], from[0] + at[0], from[1] + at[1], from[2] + at[2], this.turned(b[4], axis, way), b[5]]
    })
    const by = recentre(this.boxAll(blocks), this.boxAll(out))
    return out.map((b) => moved(b, by))
  }
  /** Turns blocks to the next way that has room, where they are or right beside. */
  turnedToFit(blocks: Block[], axis: number, way = 1, except: Except = -1, tries = 3): Block[] | undefined {
    let next = blocks
    for (let n = 0; n < tries; n++) {
      next = this.turnedAll(next, axis, way)
      if (!this.fits(next, except).no) return next
      const by = this.snap(next, except)
      if (by) return next.map((b) => moved(b, by))
    }
  }
  /** The block with its middle in the same place, turned another way. */
  as(b: Block, turn: number): Block {
    const to: Block = [b[0], b[1], b[2], b[3], turn, b[5]]
    return moved(to, recentre(this.box(b), this.box(to)))
  }
  /** All ways to turn a block, those first that are the least different from one. */
  turnsFrom(turn: number): number[] {
    const like = (t: Turn) => Math.abs(t.reduce((sum, v, n) => sum + v * this.turns[turn][n], 0))
    return [...TURNS].sort((a, b) => like(b) - like(a)).map((t) => this.turn(t))
  }

  /** The conveyor ports of a block: their side and the cells in front of them. */
  private ports(b: Block) {
    return this.body(b).ports.flatMap((l, side) => l.map((p) => ({ side, to: shift(p, b[1] + SIDES[side][0], b[2] + SIDES[side][1], b[3] + SIDES[side][2]) })))
  }
  hasPorts = (kind: number) => !!rooms[this.kinds[kind]]?.ports
  /** How many ports of a block connect to others, and how many end at something else. */
  links(b: Block, except: Except = -1) {
    let links = 0, blocked = 0
    for (const { side, to } of this.ports(b)) {
      const there = this.within(to, except).map((i) => this.blocks[i]!)
      if (there.some((o) => this.body(o).ports[side ^ 1].some((p) => String(shift(p, o[1], o[2], o[3]).lo) === String(to.lo) && String(shift(p, o[1], o[2], o[3]).hi) === String(to.hi)))) links++
      else if (there.length) blocked++
    }
    return { links, blocked }
  }
  /** How many ports of a block look straight at another one up to 10 m away. */
  private ahead(b: Block, except: Except) {
    return this.ports(b).filter(({ side, to }) => {
      const s = SIDES[side], axis = s.findIndex(Boolean)
      const far: Box = { lo: AXES.map((a) => to.lo[a] + Math.min(0, s[a] * 40)) as Cells, hi: AXES.map((a) => to.hi[a] + Math.max(0, s[a] * 40)) as Cells }
      return this.within(far, except).some((i) => this.ports(this.blocks[i]!).some((p) => p.side === (side ^ 1) && meets(p.to, far)
        && AXES.every((a) => a === axis || (p.to.lo[a] === to.lo[a] && p.to.hi[a] === to.hi[a]))))
    }).length
  }
  /** The ways to put a block near a place, the best first: what connects the most conveyor
   *  ports, then what is held, what ends at no wall, what looks at another port, and what is
   *  the nearest. at says where the block would be with each of the turns, of which the first
   *  ones are the most welcome.
   *  With on, the place pointed at, conveyors also go to a port beside it. The end of a pipe is
   *  small and often on its far side, so people point at the pipe or at the wall next to it. */
  ways(at: (turn: number) => Block, turns: number[], except: Except = -1, pointed?: Hit): Way[] {
    const on = this.kinds[at(turns[0])[0]].includes('Conveyor') ? pointed : undefined
    const aimed = on && this.ports(this.blocks[on.i]!).find(({ side, to }) => SIDES[side][on.axis] === on.side && AXES.every((a) => a === on.axis || (on.point[a] >= to.lo[a] && on.point[a] <= to.hi[a])))
    const found = new Map<string, Way & { blocked: number; off: number; turn: number; there: number; lean: number }>()
    const add = (block: Block, off: number, turn: number) => {
      const key = String(block)
      if (found.has(key) || this.refuses(block, except)) return
      const links = this.links(block, except), aims = !!aimed && this.ports(block).some((p) => p.side === (aimed.side ^ 1) && AXES.every((a) => p.to.lo[a] - SIDES[p.side][a] === aimed.to.lo[a] && p.to.hi[a] - SIDES[p.side][a] === aimed.to.hi[a]))
      // At the port pointed at, else connected and right where one points, else close by.
      const there = aims ? 2 : Number(!!on && links.links > 0 && !long(apart(this.box(block), on.point)))
      found.set(key, { block, off, turn, there, lean: on ? this.lean(block, on.point, except) : 0, held: this.holds(block, except), ...links })
    }
    turns.forEach((t, turn) => {
      const b = at(t), own = this.ports(b)
      if (!on || !own.length) add(b, 0, turn)
      if (!own.length) return
      const { lo, hi } = this.box(b), size = Math.max(...AXES.map((a) => hi[a] - lo[a]))
      const near = this.portsIn(on
        ? { lo: on.point.map((v) => Math.floor(v - size * 1.5)) as Cells, hi: on.point.map((v) => Math.ceil(v + size * 1.5)) as Cells }
        : { lo: lo.map((v) => v - 4) as Cells, hi: hi.map((v) => v + 4) as Cells }, except)
      for (const mine of own) for (const port of near) {
        if (mine.side !== (port.side ^ 1)) continue
        // Both name the cells in front of them, which are those behind the other one.
        const s = SIDES[port.side], by = AXES.map((a) => port.to.lo[a] - s[a] - mine.to.lo[a]) as Cells
        const wide = Math.max(...AXES.map((a) => mine.to.hi[a] - mine.to.lo[a]))
        if (!AXES.every((a) => port.to.hi[a] - port.to.lo[a] === mine.to.hi[a] - mine.to.lo[a])) continue
        // Any further, and it would jump to a port that nobody pointed at.
        const to = moved(b, by), off = on ? apart(this.box(to), on.point) : by
        if (off.every((v) => Math.abs(v) <= wide / 2)) add(to, long(on ? apart(port.to, on.point) : by), turn)
      }
      // Last, so that a place at a port counts as such.
      if (on) add(b, 0, turn)
    })
    const all = [...found.values()].sort((a, b) => b.there - a.there || b.links - a.links), best = all[0]
    const ahead = new Map(all.map((w) => [w, best.links && w.links === best.links && w.there === best.there ? this.ahead(w.block, except) : 0]))
    return all.sort((a, b) => b.there - a.there || b.links - a.links || Number(b.held) - Number(a.held) || a.blocked - b.blocked
      || ahead.get(b)! - ahead.get(a)! || a.off - b.off || b.lean - a.lean || a.turn - b.turn)
  }
  private portsIn = (box: Box, except: Except) => this.within(box, except).flatMap((i) => this.ports(this.blocks[i]!))
  /** How far a free port of a block is on the side that a point is on, up to 1. A corner goes on
   *  to where one points. Near the middle that says nothing. */
  private lean(b: Block, point: Cells, except: Except) {
    const { lo, hi } = this.box(b)
    const most = Math.max(0, ...this.ports(b).filter(({ to }) => !this.within(to, except).length).map(({ side }) => {
      const a = SIDES[side].findIndex(Boolean)
      return Math.min(1, SIDES[side][a] * (2 * point[a] - lo[a] - hi[a]) / (hi[a] - lo[a]))
    }))
    return most > 0.25 ? most : 0
  }
  /** The best guess of how a block should stand near a place. It keeps the first of the turns
   *  unless another one connects it, or is the only one that something holds. */
  guess(at: (turn: number) => Block, turns: number[], on?: Hit): Block {
    const all = this.ways(at, turns, -1, on)
    if (all[0]?.links) return all[0].block
    const b = at(turns[0]), by = this.snap([b])
    return by ? moved(b, by) : (all.find((w) => w.held)?.block ?? b)
  }
  /** Blocks in a line, each against the last one, up to where there is no room. If the block
   *  can turn freely and its ports then connect to the next one, it does. reach is in cells. */
  line(first: Block, axis: number, reach: number, free: boolean): Block[] {
    const way = Math.sign(reach) || 1
    const count = (b: Block) => Math.round(Math.abs(reach) / Math.abs(steps(b)[axis]))
    const steps = (b: Block) => { const { lo, hi } = this.box(b); return AXES.map((a) => (a === axis ? (hi[a] - lo[a]) * way : 0)) as Cells }
    // Ports that lie on each other when the block is moved by its own length.
    const runs = (b: Block) => {
      const by = steps(b), all = this.ports(b)
      return all.some((p) => all.some((q) => p.side === (q.side ^ 1) && AXES.every((a) => p.to.lo[a] - SIDES[p.side][a] === q.to.lo[a] + by[a])))
    }
    if (free && count(first) && this.hasPorts(first[0]) && !runs(first)) {
      first = this.turnsFrom(first[4]).map((t) => this.as(first, t)).find((b) => runs(b) && !this.refuses(b)) ?? first
    }
    const by = steps(first), out: Block[] = []
    for (let n = 0; n <= count(first); n++) {
      const b = moved(first, by.map((v) => v * n) as Cells)
      if (this.refuses(b)) break
      out.push(b)
    }
    return out
  }
  /** Blocks side by side, from the first one as far as reach says along each axis, in cells. Places
   *  without room stay free. across is how many places there are along each axis. */
  area(first: Block, reach: Cells): { blocks: Block[]; across: Cells; full: boolean } {
    const { lo, hi } = this.box(first), size = AXES.map((a) => hi[a] - lo[a])
    let across = AXES.map((a) => Math.round(Math.abs(reach[a]) / size[a]) + 1) as Cells
    const full = across[0] * across[1] * across[2] > MOST
    // Smaller, but as long and wide as before. Far away, a step of the pointer is a long way.
    if (full) {
      let left = MOST
      const long = across.filter((n) => n > 1).length, part = (MOST / (across[0] * across[1] * across[2])) ** (1 / long)
      across = across.map((n) => {
        const fits = Math.min(left, Math.max(1, Math.floor(n * part)))
        left = Math.floor(left / fits)
        return fits
      }) as Cells
    }
    const blocks: Block[] = []
    for (let x = 0; x < across[0]; x++) for (let y = 0; y < across[1]; y++) for (let z = 0; z < across[2]; z++) {
      const b = moved(first, [x, y, z].map((n, a) => n * size[a] * (Math.sign(reach[a]) || 1)) as Cells)
      if (!this.refuses(b)) blocks.push(b)
    }
    return { blocks, across, full }
  }
  /** Whether each block of a line or an area is held, by the ship or by others of them that are. */
  carries(blocks: Block[]) {
    const { lo, hi } = this.box(blocks[0]), key = (b: Block) => `${b[1]},${b[2]},${b[3]}`
    const free = new Map(blocks.map((b) => [key(b), b]))
    // Something has to be the first on an empty ship.
    const held = this.count ? blocks.filter((b) => this.holds(b)) : [blocks[0]]
    for (const b of held) free.delete(key(b))
    for (const b of held) for (const a of AXES) for (const way of [-1, 1]) {
      const next = free.get(key(moved(b, AXES.map((o) => (o === a ? (hi[a] - lo[a]) * way : 0)) as Cells)))
      if (!next || !this.joined(b, next)) continue
      free.delete(key(next))
      held.push(next)
    }
    return !free.size
  }

  /** Changes blocks in one step that can be undone. */
  apply(edits: { i: number; to: Block | null }[]) {
    const step = edits.map(({ i, to }) => ({ i, from: this.blocks[i] ?? null, to })).filter((e) => e.from !== e.to)
    if (!step.length) return
    this.done.push(step)
    this.undone = []
    this.run(step)
  }
  addAll(blocks: Block[]) { this.apply(blocks.map((to, n) => ({ i: this.blocks.length + n, to }))) }
  /** Returns the block's place in the list. */
  add(b: Block) {
    const i = this.blocks.length
    this.apply([{ i, to: b }])
    return i
  }
  private run(step: Edit[]) {
    for (const { i, from, to } of step) {
      if (from) this.file(i, from, false)
      this.blocks[i] = to
      if (to) this.file(i, to, true)
      this.count += Number(!!to) - Number(!!from)
      this.onchange?.(i, from, to)
    }
  }
  undo() {
    const step = this.done.pop()
    if (!step) return
    this.undone.push(step)
    this.run(step.map(({ i, from, to }) => ({ i, from: to, to: from })).reverse())
  }
  redo() {
    const step = this.undone.pop()
    if (!step) return
    this.done.push(step)
    this.run(step)
  }
  get canUndo() { return this.done.length > 0 }
  get canRedo() { return this.undone.length > 0 }
  /** Whether something would be lost. */
  get unsaved() { return this.done.at(-1) !== this.saved }
  /** What to give markSaved() if more may change while the ship is being written. */
  get last() { return this.done.at(-1) }
  markSaved(at = this.last) { this.saved = at }

  /** Puts a block against the side of another one. It lines up with that block's edges
   *  as far as both sizes allow, or stands on any cell if fine is set. */
  against(kind: number, turn: number, color: number, on: Hit, fine: boolean): Block {
    const target = this.box(this.blocks[on.i]!), own = this.box([kind, 0, 0, 0, turn, -1])
    const at = AXES.map((a) => {
      if (a === on.axis) return on.side > 0 ? target.hi[a] - own.lo[a] : target.lo[a] - own.hi[a]
      const size = own.hi[a] - own.lo[a], other = target.hi[a] - target.lo[a]
      const step = fine ? 1 : gcd(size, other)
      const lo = target.lo[a] + Math.round((on.point[a] - size / 2 - target.lo[a]) / step) * step
      return clamp(lo, target.lo[a] - size + step, target.hi[a] - step) - own.lo[a]
    })
    return [kind, at[0], at[1], at[2], turn, color]
  }
  /** Puts a block on the floor, for ships that have none yet. */
  onFloor(kind: number, turn: number, color: number, point: Cells, fine: boolean): Block {
    const { lo, hi } = this.box([kind, 0, 0, 0, turn, -1])
    const at = AXES.map((a) => {
      const size = hi[a] - lo[a], step = fine ? 1 : size
      return (a === 1 ? 0 : clamp(Math.round((point[a] - size / 2) / step) * step, -FAR, FAR)) - lo[a]
    })
    return [kind, at[0], at[1], at[2], turn, color]
  }
  /** Puts a block on the floor with its middle on that of the grid. One that is an odd number of
   *  cells long is half a cell off, because blocks stand in whole cells. */
  centered(kind: number, turn: number, color: number): Block {
    const { lo, hi } = this.box([kind, 0, 0, 0, turn, -1])
    const at = AXES.map((a) => (a === 1 ? 0 : Math.ceil((lo[a] - hi[a]) / 2)) - lo[a] + 0)
    return [kind, at[0], at[1], at[2], turn, color]
  }

  /** The first block on a line. exact can look closer at blocks that do not fill their
   *  box, and returns null if the line misses them. */
  cast(from: Cells, way: Cells, exact?: (i: number, box: Hit) => Hit | null): Hit | undefined {
    if (this.low[0] > this.high[0]) return // no blocks yet
    // Only the part of the line that is inside the ship's box is searched.
    const whole = cross(from, way, { lo: this.low, hi: this.high }), part = this.seen(from, way)
    if (!whole || !part) return
    const [start, end] = part
    let t = Math.max(start, whole.near)
    const cell = AXES.map((a) => Math.floor((from[a] + way[a] * (t + 1e-6)) / ROOM))
    const next = AXES.map((a) => (way[a] ? ((cell[a] + Number(way[a] > 0)) * ROOM - from[a]) / way[a] : Infinity))
    const seen = new Set<number>()
    let best: Hit | undefined
    while (t <= whole.far && t < end && !(best && best.far <= t)) {
      for (const i of this.rooms.get(this.room(cell[0], cell[1], cell[2])) ?? []) {
        if (seen.has(i)) continue
        seen.add(i)
        const c = cross(from, way, this.box(this.blocks[i]!))
        // Blocks that only touch the section are on one side of it. Rounding must not change that.
        if (!c || c.near < 0 || c.far < start + 1e-6 || c.near > end - 1e-6) continue
        const cut = c.near < start - 1e-6, far = cut ? start : c.near
        if (best && far >= best.far) continue
        const point = AXES.map((a) => from[a] + way[a] * far) as Cells
        let hit: Hit | null = cut ? { i, axis: this.cut!.axis, side: this.cut!.side, far, point, cut } : { i, axis: c.axis, side: -Math.sign(way[c.axis]), far, point }
        if (exact) hit = exact(i, hit)
        if (hit && (!best || hit.far < best.far)) best = hit
      }
      const a = next[0] <= next[1] && next[0] <= next[2] ? 0 : next[1] <= next[2] ? 1 : 2
      t = next[a]
      cell[a] += Math.sign(way[a])
      next[a] += ROOM / Math.abs(way[a])
    }
    return best
  }

  /** The blocks that do not hang together with the largest part of the ship. */
  loose(): number[] {
    const part = new Map<number, number>()
    let largest = -1, size = 0
    for (let start = 0; start < this.blocks.length; start++) {
      if (part.has(start) || !this.editable(start)) continue
      const todo = [start]
      part.set(start, start)
      for (const i of todo) {
        const b = this.blocks[i]!
        for (const n of this.around(b, i)) {
          if (part.has(n) || !this.joined(b, this.blocks[n]!)) continue
          part.set(n, start)
          todo.push(n)
        }
      }
      if (todo.length > size) [largest, size] = [start, todo.length]
    }
    return [...part].filter(([, p]) => p !== largest).map(([i]) => i)
  }

  /** The blocks that take up cells of another one. */
  overlaps(): number[] {
    const found: number[] = []
    this.blocks.forEach((b, i) => {
      if (b && this.editable(i) && this.within(this.box(b), i).some((n) => this.overlap(b, this.blocks[n]!))) found.push(i)
    })
    return found
  }

  /** What the server has to do to the opened file. */
  changes(): BlueprintChanges {
    const out: BlueprintChanges = { kinds: this.kinds, turns: this.turns, colors: this.colors, remove: [], change: [], add: [] }
    this.blocks.forEach((b, i) => {
      if (i >= this.opened) {
        if (b) out.add.push(...b)
      } else if (!b) out.remove.push(i)
      else if (b !== this.before[i]) out.change.push(i, b[1], b[2], b[3], b[4], b[5] === this.before[i]![5] ? -1 : b[5])
    })
    return out
  }
}

function place(list: string[], v: string) {
  const n = list.indexOf(v)
  return n < 0 ? list.push(v) - 1 : n
}

/** Where a line goes into a box and out of it, and through which side. */
function cross(from: Cells, way: Cells, { lo, hi }: Box) {
  let near = -Infinity, far = Infinity, axis = 0
  for (const a of AXES) {
    if (!way[a]) {
      if (from[a] < lo[a] || from[a] > hi[a]) return
      continue
    }
    const one = (lo[a] - from[a]) / way[a], two = (hi[a] - from[a]) / way[a]
    if (Math.min(one, two) > near) [near, axis] = [Math.min(one, two), a]
    far = Math.min(far, Math.max(one, two))
  }
  if (near > far || far < 0) return
  return { near, far, axis }
}
