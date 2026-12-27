import { expect, test } from 'bun:test'
import { Matrix4, Quaternion, Ray, Box3, Vector3 } from 'three'
import { type Block, type Box, type Cells, cellsOf, type Hit, moved, Ship, TURNS, turnCell } from './edit.ts'
import shapes from './shapes.json'
import type { BlueprintView } from './types.ts'

const CUBE = 'Light Armor Cube 0.5 m', BIG = 'Light Armor Cube 2.5 m'
let seed = 1
/** The same numbers on every run. */
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
const whole = (n: number) => Math.floor(random() * n)

/** Every cell of a box, the slow way. */
function* cells({ lo, hi }: Box) {
  for (let x = lo[0]; x < hi[0]; x++) for (let y = lo[1]; y < hi[1]; y++) for (let z = lo[2]; z < hi[2]; z++) yield `${x},${y},${z}`
}
function shipOf(...blocks: Block[]) {
  const s = new Ship()
  s.kind(CUBE)
  s.kind(BIG)
  TURNS.forEach((t) => s.turn(t))
  blocks.forEach((b) => s.add(b))
  return s
}

test('there are 24 turns, and cells turn like three.js turns them', () => {
  expect(TURNS.length).toBe(24)
  for (const t of TURNS) {
    const q = new Quaternion(...t).normalize()
    const v = new Vector3(1, 2, 3).applyQuaternion(q)
    turnCell([1, 2, 3], t).forEach((n, i) => expect(n).toBeCloseTo(v.toArray()[i], 3))
  }
  expect(new Set(TURNS.map((t) => String(turnCell([1, 2, 3], t)))).size).toBe(24)
})

test('four quarter turns are none, and turns are about the axes of the ship', () => {
  const s = shipOf()
  for (const axis of [0, 1, 2]) for (let t = 0; t < 24; t++) {
    let n = t
    for (let i = 0; i < 4; i++) n = s.turned(n, axis)
    expect(n).toBe(t)
    expect(s.turned(s.turned(t, axis), axis, -1)).toBe(t)
    const about = new Vector3().setComponent(axis, 1)
    const want = new Vector3(...turnCell([1, 2, 3], TURNS[t])).applyAxisAngle(about, Math.PI / 2).round()
    expect(new Vector3(...turnCell([1, 2, 3], TURNS[s.turned(t, axis)])).distanceTo(want)).toBe(0)
  }
  expect(s.turns.length).toBe(24)
})

test('blocks have the size in their name', () => {
  const sizes = (name: string) => { const { lo, hi } = cellsOf(name); return hi.map((v, i) => v - lo[i]) }
  expect(sizes(CUBE)).toEqual([2, 2, 2])
  expect(sizes(BIG)).toEqual([10, 10, 10])
  expect(sizes('Battery 1.5 m')).toEqual([6, 4, 6])
  expect(sizes('Block of a mod')).toEqual([1, 1, 1])
  for (const name of Object.keys(shapes.blocks)) for (const n of sizes(name)) expect(n).toBeGreaterThan(0)
})

/** What the game says about a block, cell by cell and turned by three.js. */
function plain(s: Ship, b: Block) {
  const room = (shapes.rooms as Record<string, { cells: number[]; mounts: number[][] }>)[s.kinds[b[0]]]
  const q = new Quaternion(...s.turns[b[4]]).normalize()
  const turned = (l: number[], move: number[]) => {
    const out: string[] = []
    for (let n = 0; n < l.length; n += 6) {
      for (let x = l[n]; x <= l[n + 3]; x++) for (let y = l[n + 1]; y <= l[n + 4]; y++) for (let z = l[n + 2]; z <= l[n + 5]; z++) {
        const v = new Vector3(x + move[0], y + move[1], z + move[2]).applyQuaternion(q).round()
        out.push([v.x + b[1], v.y + b[2], v.z + b[3]].join())
      }
    }
    return out
  }
  const own = [0, 0, 0], sides = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0]]
  // A mount is the cell it is on, and the one in front of it.
  const mounts = room.mounts.flatMap((l, n) => {
    const out = turned(l, sides[n])
    return turned(l, own).map((c, k) => [c, out[k]])
  })
  return { cells: turned(room.cells, own), mounts }
}
const joins = (a: string[][], b: string[][]) => {
  const all = new Set(b.map(([on, out]) => `${out}>${on}`))
  return a.some(([on, out]) => all.has(`${on}>${out}`))
}

test('room and mounts are as cell by cell', () => {
  const names = [CUBE, BIG, 'Battery 1.5 m', 'Light Armor Slope 2.5 m', 'Cockpit 1.5 m', 'Coffee Maker 0.5 m', 'Interior Turret 1.5 m', 'Ion Thruster 1.5 m']
  const s = shipOf()
  const taken = new Set<string>(), all: ReturnType<typeof plain>[] = []
  let refused = 0, held = 0, lonely = 0
  for (let n = 0; n < 700; n++) {
    const b: Block = [s.kind(names[whole(names.length)]), whole(40) - 20, whole(40) - 20, whole(40) - 20, whole(24), -1]
    const { cells, mounts } = plain(s, b)
    const free = cells.every((c) => !taken.has(c))
    expect(!s.refuses(b)).toBe(free)
    if (!free) {
      refused++
      continue
    }
    const holds = !all.length || all.some((o) => joins(mounts, o.mounts))
    expect(s.holds(b)).toBe(holds)
    if (holds) held++
    else lonely++
    cells.forEach((c) => taken.add(c))
    all.push({ cells, mounts })
    s.add(b)
  }
  expect(Math.min(refused, held, lonely)).toBeGreaterThan(20)
  expect(s.count).toBe(700 - refused)
  expect(s.refuses([0, 30_000, 0, 0, 0, -1])).toContain('far')
  expect(s.overlaps()).toEqual([])

  // The largest part, by painting it from each block.
  const part = all.map((_, i) => i)
  for (let changed = true; changed;) {
    changed = false
    all.forEach((a, i) => all.forEach((b, k) => {
      if (part[k] < part[i] && joins(a.mounts, b.mounts)) [part[i], changed] = [part[k], true]
    }))
  }
  const size = (p: number) => part.filter((o) => o === p).length
  const most = Math.max(...part.map(size))
  expect(s.loose().length).toBe(all.length - most)

  // And so are the blocks a line hits.
  for (let n = 0; n < 500; n++) {
    // Not at whole cells: along an edge, rounding decides what is hit.
    const from = new Vector3().setFromSphericalCoords(90, 0.1 + random() * 2.9, random() * 6), to = new Vector3(random(), random(), random()).multiplyScalar(40).subScalar(20)
    const way = to.sub(from).normalize()
    const ray = new Ray(from, way)
    let best = Infinity, at = -1
    s.blocks.forEach((b, i) => {
      const { lo, hi } = s.box(b!)
      const p = ray.intersectBox(new Box3(new Vector3(...lo), new Vector3(...hi)), new Vector3())
      if (p && p.distanceTo(from) < best) [best, at] = [p.distanceTo(from), i]
    })
    const hit = s.cast(from.toArray() as Cells, way.toArray() as Cells)
    if (at < 0) expect(hit).toBeUndefined()
    else expect(hit!.far).toBeCloseTo(best, 4)
  }
})

test('a line that misses a slope goes on to the block behind it', () => {
  const s = shipOf([1, 0, 0, 0, 0, -1], [1, 0, 0, -10, 0, -1])
  const [from, way]: Cells[] = [[0, 0, 50], [0, 0, -1]]
  expect(s.cast(from, way)).toMatchObject({ i: 0, axis: 2, side: 1 })
  expect(s.cast(from, way, (i, h) => (i ? h : null))).toMatchObject({ i: 1 })
  expect(s.cast(from, way, () => null)).toBeUndefined()
  expect(s.cast([0, 50, 50], way)).toBeUndefined()
  expect(new Ship().cast(from, way)).toBeUndefined()
})

test('a block is put against the side that was hit', () => {
  const s = shipOf([1, 3, 4, 5, 0, -1], [0, 3, 20, 5, 0, -1])
  for (let n = 0; n < 2000; n++) {
    const i = whole(2), kind = s.kind([CUBE, BIG, 'Battery 1.5 m', 'Ion Thruster 5 m'][whole(4)]), axis = whole(3), side = whole(2) * 2 - 1
    const target = s.box(s.blocks[i]!)
    const point = [0, 1, 2].map((a) => (a === axis ? (side > 0 ? target.hi[a] : target.lo[a]) : target.lo[a] + random() * (target.hi[a] - target.lo[a]))) as Cells
    for (const fine of [false, true]) {
      const box = s.box(s.against(kind, whole(24), -1, { i, axis, side, point, far: 1 }, fine))
      expect(side > 0 ? box.lo[axis] : box.hi[axis]).toBe(point[axis])
      for (const a of [0, 1, 2]) if (a !== axis) {
        // They share cells, and the pointer is as near to the middle as the steps allow.
        expect(Math.min(box.hi[a], target.hi[a]) - Math.max(box.lo[a], target.lo[a])).toBeGreaterThan(0)
        if (fine) expect(Math.abs((box.lo[a] + box.hi[a]) / 2 - point[a])).toBeLessThanOrEqual(0.5)
      }
    }
  }
  // Cubes of the same size sit exactly on each other, wherever they are pointed at.
  for (const p of [-1, 0.1, 5, 7.9]) {
    const b = s.against(1, 0, -1, { i: 0, axis: 1, side: 1, point: [p, 9, 3], far: 1 }, false)
    expect(b.slice(1, 4)).toEqual([3, 14, 5])
  }
})

test('the first block stands on the floor', () => {
  const s = shipOf()
  for (const [kind, turn] of [[0, 0], [1, 5], [s.kind('Battery 1.5 m'), 7]]) {
    const { lo, hi } = s.box(s.onFloor(kind, turn, -1, [7.3, 0, -12.8], false))
    expect(lo[1]).toBe(0)
    expect(lo[0]).toBeLessThanOrEqual(7.3)
    expect(hi[0]).toBeGreaterThanOrEqual(7.3)
  }
})

test('undo and redo', () => {
  const s = shipOf()
  const drawn = new Map<number, Block>()
  s.onchange = (i, from, to) => {
    expect(drawn.get(i) ?? null).toBe(from)
    if (to) drawn.set(i, to)
    else drawn.delete(i)
  }
  const now = () => JSON.stringify(s.blocks.filter(Boolean))
  const all = [now()]
  for (let n = 0; n < 60; n++) {
    const alive = s.blocks.flatMap((b, i) => (b ? [i] : []))
    const what = alive.length ? whole(3) : 0
    if (what === 0) s.add([whole(2), n * 20, 0, 0, whole(24), -1])
    else if (what === 1) s.apply([{ i: alive[whole(alive.length)], to: null }])
    else s.apply([{ i: alive[0], to: [0, n * 20, 50, 0, 0, 3] }])
    all.push(now())
  }
  const rooms = () => JSON.stringify([-50, 0, 50].map((y) => s.within({ lo: [-9999, y, -99], hi: [9999, y + 50, 99] }).sort((a, b) => a - b)))
  const last = rooms()
  for (let n = 60; n > 0; n--) {
    expect(now()).toBe(all[n])
    s.undo()
  }
  expect([now(), s.count, s.canUndo, s.unsaved, drawn.size]).toEqual([all[0], 0, false, false, 0])
  expect(rooms()).toBe('[[],[],[]]')
  for (let n = 1; n <= 60; n++) {
    s.redo()
    expect(now()).toBe(all[n])
  }
  expect(rooms()).toBe(last)
  expect([...drawn.values()].length).toBe(s.count)
  s.undo()
  s.add([0, 0, 900, 0, 0, -1])
  expect(s.canRedo).toBe(false)
})

const view: BlueprintView = {
  name: 'A', kinds: [CUBE, BIG], turns: [[0, 0, 0, 1], [0, 0.3827, 0, 0.9239]], colors: ['#111111'], main: 3,
  blocks: [0, 0, 0, 0, 0, 0, /**/ 0, 2, 0, 0, 0, 0, /**/ 0, 4, 0, 0, 0, -1, /**/ 1, 0.5, 0, 0, 1, 0],
}

test('the server gets only what changed', () => {
  const s = new Ship(view)
  expect(s.changes()).toMatchObject({ remove: [], change: [], add: [] })
  expect([s.editable(2), s.editable(3), s.count]).toEqual([true, false, 4])
  const red = s.color('#ff0000')
  s.apply([{ i: 0, to: null }])
  s.apply([{ i: 1, to: [0, 2, 7, 0, 0, 0] }, { i: 2, to: [0, 4, 0, 0, 0, red] }])
  const gone = s.add([0, 50, 0, 0, 0, red])
  s.add([1, 80, 0, 0, s.turned(0, 1), red])
  s.apply([{ i: gone, to: null }])
  expect(s.changes()).toEqual({
    kinds: [CUBE, BIG], turns: [...view.turns, [0, 0.7071, 0, 0.7071]], colors: ['#111111', '#ff0000'],
    // The paint of the moved block stays as exact as it was.
    remove: [0], change: [1, 2, 7, 0, 0, -1, 2, 4, 0, 0, 0, 1], add: [1, 80, 0, 0, 2, 1],
  })
  expect(s.unsaved).toBe(true)
  s.markSaved()
  expect(s.unsaved).toBe(false)
  s.undo()
  expect(s.unsaved).toBe(true)
  // The view that was opened is not touched.
  expect([view.colors.length, view.turns.length]).toEqual([1, 2])
})

test('blocks hold on only where the game lets them', () => {
  // These two fell off a screen in the game: the coffee maker has no mount at its thin top.
  const s = shipOf()
  const [screen, maker] = [s.kind('LCD Wide 3 m'), s.kind('Coffee Maker 0.5 m')]
  s.add([screen, -7, 85, -14, 0, -1])
  const b: Block = [maker, -7, 89, -14, 0, -1]
  expect([s.refuses(b), s.holds(b)]).toEqual([undefined, false])
  s.add(b)
  s.add([1, -7, 95, -14, 0, -1])
  expect(s.loose().length).toBe(1)
  // On a cube it stands.
  const t = shipOf([1, 0, 0, 0, 0, -1])
  expect(t.holds([t.kind('Coffee Maker 0.5 m'), 0, 6, 0, 0, -1])).toBe(true)
})

test('several blocks move together, past each other but not past the rest', () => {
  const s = shipOf([1, 0, 0, 0, 0, -1], [0, 6, 0, 0, 0, -1], [0, 8, 0, 0, 0, -1], [0, 14, 0, 0, 0, -1])
  const two = [s.blocks[1]!, s.blocks[2]!], own = new Set([1, 2])
  const by = (x: number) => s.fits(two.map((b) => moved(b, [x, 0, 0])), own)
  expect(by(0)).toEqual({ held: true })
  // One step on, the second block is where the first one was.
  expect(by(2)).toEqual({ held: false })
  expect(by(4)).toEqual({ held: true }) // held by the last one
  expect(by(6).no).toContain('No room')
  expect(by(-2).no).toContain('No room')
  // All that there is does not need to be held.
  expect(s.fits(s.blocks.map((b) => moved(b!, [0, 50, 0])), new Set([0, 1, 2, 3]))).toEqual({ held: true })
})

test('blocks snap to the nearest place that holds them', () => {
  const names = [CUBE, 'Battery 1.5 m', 'Coffee Maker 0.5 m', 'Interior Turret 1.5 m']
  let snapped = 0, none = 0
  for (let n = 0; n < 150; n++) {
    const s = shipOf([1, 0, 0, 0, 0, -1], [0, 8, 1, 0, 0, -1])
    const at = () => whole(24) - 12
    const b: Block = [s.kind(names[whole(names.length)]), at(), at(), at(), whole(24), -1]
    const group = [b, moved(b, [0, 9, 0])]
    // Every step up to three cells long, the slow way.
    let best = Infinity
    for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) for (let z = -3; z <= 3; z++) {
      const to = group.map((o) => moved(o, [x, y, z]))
      if (x * x + y * y + z * z <= 9 && to.every((o) => !s.refuses(o)) && to.some((o) => s.holds(o))) best = Math.min(best, Math.hypot(x, y, z))
    }
    const by = s.snap(group)
    expect(by ? Math.hypot(...by) : Infinity).toBe(best)
    if (by) snapped++
    else none++
  }
  expect(Math.min(snapped, none)).toBeGreaterThan(20)
})

test('several blocks turn as one', () => {
  const s = shipOf([1, 3, 4, 5, 0, -1], [0, 9, 4, 5, 3, -1])
  s.add([s.kind('Battery 1.5 m'), 3, 11, 5, 7, 2])
  const all = s.blocks as Block[]
  const middle = (l: Block[]) => { const { lo, hi } = s.boxAll(l); return new Vector3(...lo).add(new Vector3(...hi)).divideScalar(2) }
  for (const axis of [0, 1, 2]) for (const way of [1, -1]) {
    let now = all
    for (let n = 0; n < 4; n++) {
      const next = s.turnedAll(now, axis, way)
      const q = new Quaternion().setFromAxisAngle(new Vector3().setComponent(axis, 1), (way * Math.PI) / 2)
      next.forEach((b, i) => {
        // The cells of each block go where three.js turns them.
        const { lo, hi } = s.box(now[i])
        const want = new Box3().setFromPoints([lo, hi].map((c) => new Vector3(...(c as Cells)).sub(middle(now)).applyQuaternion(q)))
        const got = s.box(b), to = middle(next)
        expect(want.min.add(to).distanceTo(new Vector3(...got.lo))).toBeCloseTo(0)
        expect(want.max.add(to).distanceTo(new Vector3(...got.hi))).toBeCloseTo(0)
      })
      // The middle stays, or is half a cell off where it cannot.
      for (const d of middle(next).sub(middle(all)).toArray()) expect(Math.abs(d)).toBeLessThanOrEqual(0.5)
      now = next
    }
    expect(now).toEqual(all)
  }
})

const CURVE = 'Conveyor Curved 0.5 m', PIPE = 'Conveyor Straight 0.5 m'
test('a small corner turns between its neighbours', () => {
  const s = shipOf([1, 0, 0, 0, 0, -1])
  const { hi } = s.box(s.blocks[0]!)
  const curve = s.kind(CURVE), pipe = s.kind(PIPE)
  const i = s.add([curve, 0, hi[1], 0, 0, -1])
  s.add([pipe, 0, hi[1], 2, 0, -1])
  s.add([pipe, 2, hi[1], 0, 0, -1])
  for (const axis of [0, 1, 2]) for (const way of [1, -1]) for (let n = 0; n < 4; n++) {
    const was = s.blocks[i]!, [to] = s.turnedToFit([was], axis, way, i)!
    expect(s.box(to)).toEqual(s.box(was))
    expect(to[4]).toBe(s.turned(was[4], axis, way))
    s.apply([{ i, to }])
  }
})

test('turning on and on does not move a block away', () => {
  const s = shipOf()
  for (const name of Object.keys(shapes.blocks)) {
    const first: Block = [s.kind(name), 0, 0, 0, 0, -1]
    let b = first
    for (let n = 0; n < 12; n++) b = s.turnedAll([b], whole(3), whole(2) * 2 - 1)[0]
    expect(s.as(b, 0)).toEqual(first)
  }
})

test('a corner is put so that it connects', () => {
  const s = shipOf(), curve = s.kind(CURVE), pipe = s.kind(PIPE)
  // Two pipes that meet at a right angle, with room for a corner.
  s.add([pipe, 0, 0, 2, 0, -1])
  s.add(s.as([pipe, 0, -2, 0, 0, -1], s.turned(0, 0)))
  for (let t = 0; t < 24; t++) {
    const b = s.guess((turn) => s.as([curve, 0, 0, 0, 0, -1], turn), s.turnsFrom(t))
    expect(s.links(b)).toEqual({ links: 2, blocked: 0 })
    expect(s.box(b).lo).toEqual([0, 0, 0])
  }
  // Pointed at the end of a pipe, it connects to it even if the pointer is beside its middle.
  const hit = { i: 0, axis: 2, side: 1, far: 0, point: [0, 0, 4] as Cells }
  expect(s.links(s.guess((t) => s.against(curve, t, -1, hit, false), s.turnsFrom(0))).links).toBe(1)
  // Without ports near by the block stays as it was turned, if something holds it.
  const far = shipOf([1, 0, 0, 0, 0, -1]), cube = far.kind(CUBE)
  for (let t = 0; t < 24; t++) expect(far.guess((turn) => far.against(cube, turn, -1, { i: 0, axis: 1, side: 1, far: 0, point: [0, 5, 0] }, false), far.turnsFrom(t))[4]).toBe(t)
})

test('a conveyor connects when one points beside the end of a pipe', () => {
  // A wall with a pipe along it. Its ends are at z 0 and 2.
  const s = shipOf(), wall = s.kind('Light Armor Cube 2.5 m'), curve = s.kind(CURVE), pipe = s.kind(PIPE)
  s.add([wall, 0, -s.box([wall, 0, 0, 0, 0, -1]).hi[1], 0, 0, -1])
  s.add([pipe, 0, 0, 0, 0, -1])
  const put = (kind: number, hit: Hit, from = 0) => s.guess((t) => s.against(kind, t, -1, hit, false), s.turnsFrom(from), hit)
  const onWall = (x: number, z: number): Hit => ({ i: 0, axis: 1, side: 1, far: 0, point: [x, 0, z] })
  for (let t = 0; t < 24; t++) {
    for (const kind of [curve, pipe]) {
      // The wall in front of the end, and the pipe's own side near it.
      for (const hit of [onWall(1, 2.5), onWall(1.5, 3.5), { i: 1, axis: 0, side: 1, far: 0, point: [2, 1, 1.6] } as Hit]) {
        const b = put(kind, hit, t)
        expect(s.links(b)).toEqual({ links: 1, blocked: 0 })
        expect(s.box(b).lo).toEqual([0, 0, 2])
      }
    }
    // Far from the pipe nothing changes, and other blocks do not jump to it.
    expect(put(pipe, onWall(1, -4), t)[4]).toBe(t)
    expect(s.links(put(s.kind(CUBE), onWall(1, 2.5), t)).links).toBe(0)
  }
  // A corner goes on to the side one points at.
  const exit = (b: Block) => { s.add(b); const to = [[-1, 0], [1, 0]].map(([x]) => s.links(s.as([pipe, x * 2, 0, 2, 0, -1], s.turned(0, 1))).links); s.undo(); return to }
  for (let t = 0; t < 24; t++) {
    expect(exit(put(curve, onWall(0.2, 3), t))).toEqual([1, 0])
    expect(exit(put(curve, onWall(1.8, 3), t))).toEqual([0, 1])
  }
})

test('ports that meet are on both blocks', () => {
  const s = shipOf(), names = Object.entries(shapes.rooms).filter(([, r]) => 'ports' in r).map(([n]) => n)
  expect(names.length).toBeGreaterThan(60)
  let linked = 0
  for (let n = 0; n < 200; n++) {
    const ship = shipOf(), a = ship.kind(names[whole(names.length)]), b = ship.kind(names[whole(names.length)])
    ship.add([a, 0, 0, 0, whole(24), -1])
    const best = ship.ways((t) => ship.against(b, t, -1, { i: 0, axis: whole(3), side: whole(2) * 2 - 1, far: 0, point: [0, 0, 0] }, false), s.turnsFrom(0))[0]
    if (!best?.links) continue
    linked++
    const i = ship.add(best.block)
    expect(ship.links(ship.blocks[0]!, 0).links).toBe(best.links)
    expect(ship.refuses(ship.blocks[i]!, i)).toBeUndefined()
  }
  expect(linked).toBeGreaterThan(50)
})

test('a line of blocks', () => {
  const s = shipOf([0, 0, 0, 0, 0, -1], [0, 20, 0, 0, 0, -1])
  const pipe = s.kind(PIPE), from: Block = [pipe, 2, 0, 0, 0, -1]
  // Pipes turn to run along the line, unless the user has turned them.
  const free = s.line(from, 0, 8, true), kept = s.line(from, 0, 8, false)
  expect(free.map((b) => s.box(b).lo[0])).toEqual([2, 4, 6, 8, 10])
  expect(kept.map((b) => b[4])).toEqual([0, 0, 0, 0, 0])
  // It ends at what is in the way.
  expect(s.line(from, 0, 100, true).length).toBe(9)
  expect(s.line(from, 0, -100, true).length).toBe(1)
  s.addAll(free)
  expect(free.map((_, n) => s.links(s.blocks[n + 2]!, n + 2).links)).toEqual([1, 2, 2, 2, 1])
  s.undo()
  expect(s.count).toBe(2)
})

test('ships that the game does not load are found', () => {
  const s = new Ship({ name: 'A', kinds: [CUBE], turns: [[0, 0, 0, 1]], colors: [], main: 3, blocks: [0, 0, 0, 0, 0, -1, /**/ 0, 1, 0, 0, 0, -1, /**/ 0, 3, 0, 0, 0, -1] })
  expect(s.overlaps()).toEqual([0, 1])
})

test('loose blocks are found', () => {
  const s = shipOf([1, 0, 0, 0, 0, -1], [0, 6, 0, 0, 0, -1], [0, 8, 0, 0, 0, -1], [0, 8, 2, 2, 0, -1], [0, 40, 0, 0, 0, -1])
  // The fourth only meets the third at an edge.
  expect(s.loose()).toEqual([3, 4])
  s.add([0, 8, 2, 0, 0, -1])
  expect(s.loose()).toEqual([4])
  expect(shipOf().loose()).toEqual([])
})

test('three.js puts a turned block where its cells are', () => {
  const s = shipOf()
  for (const name of ['Ion Thruster 5 m', 'Battery 1.5 m', 'Light Armor Slope 2.5 m']) for (let t = 0; t < 24; t++) {
    const b: Block = [s.kind(name), 5, -3, 2, t, -1]
    const { lo, hi } = cellsOf(name)
    // Cell 0 is around the zero point, so its corner is half a cell away.
    const drawn = new Box3(new Vector3(...lo).addScalar(-0.5), new Vector3(...hi).addScalar(-0.5))
      .applyMatrix4(new Matrix4().compose(new Vector3(5, -3, 2), new Quaternion(...TURNS[t]).normalize(), new Vector3(1, 1, 1)))
    const box = s.box(b)
    drawn.min.toArray().forEach((v, i) => expect(v).toBeCloseTo(box.lo[i] - 0.5, 4))
    drawn.max.toArray().forEach((v, i) => expect(v).toBeCloseTo(box.hi[i] - 0.5, 4))
  }
})

test('with a section, a line hits what is left of the ship, as if the rest were not there', () => {
  const blocks: Block[] = []
  const s = shipOf()
  for (let n = 0; n < 150; n++) {
    const b: Block = [whole(2), whole(24) - 12, whole(24) - 12, whole(24) - 12, whole(24), -1]
    if (s.refuses(b)) continue
    s.add(b)
    blocks.push(b)
  }
  let cuts = 0, hits = 0
  for (let n = 0; n < 3000; n++) {
    const axis = whole(3), side = whole(2) ? 1 : -1, at = whole(20) - 10
    s.cut = { axis, side, at }
    const from = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize().multiplyScalar(60)
    const way = new Vector3(random() * 20 - 10, random() * 20 - 10, random() * 20 - 10).sub(from).normalize()
    const ray = new Ray(from, way)
    let want: { i: number; far: number } | undefined
    blocks.forEach((b, i) => {
      const { lo, hi } = s.box(b)
      if (side > 0) hi[axis] = Math.min(hi[axis], at)
      else lo[axis] = Math.max(lo[axis], at)
      expect(s.hidden(b)).toBe(lo[axis] >= hi[axis])
      if (lo[axis] >= hi[axis]) return
      const p = ray.intersectBox(new Box3(new Vector3(...lo), new Vector3(...hi)), new Vector3())
      const far = p?.distanceTo(from) ?? Infinity
      if (far < (want?.far ?? Infinity)) want = { i, far }
    })
    const hit = s.cast(from.toArray() as Cells, way.toArray() as Cells)
    expect(hit?.i).toBe(want?.i)
    if (!hit) continue
    hits++
    expect(hit.far).toBeCloseTo(want!.far, 4)
    if (!hit.cut) continue
    cuts++
    expect([hit.axis, hit.side]).toEqual([axis, side])
    expect(hit.point[axis]).toBeCloseTo(at, 4)
  }
  expect(hits).toBeGreaterThan(500)
  expect(cuts).toBeGreaterThan(100)
})

test('nothing can be built where the ship is cut away', () => {
  const s = shipOf([0, 0, 0, 0, 0, -1])
  const { hi } = s.box(s.blocks[0]!), above: Block = [0, 0, 2, 0, 0, -1], beside: Block = [0, 2, 0, 0, 0, -1]
  s.cut = { axis: 1, side: 1, at: hi[1] }
  expect(s.refuses(above)).toContain('cut away')
  expect(s.fits([beside])).toEqual({ held: true })
  expect(s.fits([beside, above]).no).toContain('cut away')
  // One that sticks out of the section is still in sight.
  s.cut = { axis: 1, side: 1, at: hi[1] + 1 }
  expect(s.refuses(above)).toBeUndefined()
  s.cut = undefined
  expect(s.refuses(above)).toBeUndefined()
})

test('an area of blocks', () => {
  const s = shipOf([0, 0, 0, 0, 0, -1], [0, 4, 2, 2, 0, -1]), first: Block = [0, 0, 2, 0, 0, -1]
  const { blocks, across } = s.area(first, [7, 0, -5])
  expect(across).toEqual([5, 1, 4])
  expect(blocks.length).toBe(20)
  expect(blocks[0]).toEqual(first)
  expect(new Set(blocks.map((b) => `${b[1]} ${b[2]} ${b[3]}`))).toEqual(new Set([0, 2, 4, 6, 8].flatMap((x) => [0, -2, -4, -6].map((z) => `${x} 2 ${z}`))))
  // What is in the way is left out, and the blocks behind it are still placed.
  expect(s.area(first, [8, 0, 4]).blocks.length).toBe(14)
  s.addAll(blocks)
  expect(s.overlaps()).toEqual([])
  expect(s.loose()).toEqual([])
})

test('an area has a largest size', () => {
  const s = shipOf([0, 0, 0, 0, 0, -1]), first: Block = [0, 0, 2, 0, 0, -1]
  for (const reach of [[4000, 0, 4000], [8000, 0, 0], [8000, 0, -20], [0, 300, 4000]] as [number, number, number][]) {
    const { blocks, across, full } = s.area(first, reach)
    expect(full).toBe(true)
    expect(blocks.length).toBeLessThanOrEqual(2500)
    expect(blocks.length).toBeGreaterThan(1000)
    expect(across.filter((n) => n > 1).length).toBe(reach.filter(Boolean).length)
  }
})

test('blocks placed together hold each other', () => {
  const s = shipOf([0, 0, 0, 0, 0, -1])
  expect(s.carries(s.area([0, 0, 2, 0, 0, -1], [6, 0, 6]).blocks)).toBe(true)
  expect(s.carries(s.area([0, 0, 4, 0, 0, -1], [6, 0, 6]).blocks)).toBe(false)
  // Only the far end of this line stands on the ship.
  expect(s.carries(s.line([0, 6, 2, 0, 0, -1], 0, -6, false))).toBe(true)
  // Two separate parts, of which one has nothing to hold on to.
  expect(s.carries([[0, 0, 2, 0, 0, -1], [0, 8, 2, 0, 0, -1]])).toBe(false)
  expect(shipOf().carries([[0, 0, 0, 0, 0, -1], [0, 2, 0, 0, 0, -1]])).toBe(true)
})

test('the first block goes to the center of the grid', () => {
  const s = new Ship()
  for (const name of Object.keys(shapes.rooms)) for (const t of s.turnsFrom(s.turn([0, 0, 0, 1]))) {
    const { lo, hi } = s.box(s.centered(s.kind(name), t, -1))
    expect(lo[1]).toBe(0)
    for (const a of [0, 2]) {
      // Blocks stand in whole cells, so half a cell is the best for an odd number of them.
      expect(lo[a] + hi[a]).toBe((hi[a] - lo[a]) % 2)
    }
  }
})
