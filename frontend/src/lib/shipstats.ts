// What a ship in the 3D view is as a build. Pure.
import type { Ship, Turn } from './edit.ts'
import { type BlueprintResult, type Direction, DIRECTIONS, type Entry, type PlanBlock } from './types.ts'

type Counted = BlueprintResult['blocks'][number]
type Vec = [number, number, number]

const rotate = ([x, y, z]: Vec, [a, b, c, w]: Turn): Vec => {
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x)
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx]
}
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const FORWARD: Vec = [0, 0, -1], UP: Vec = [0, 1, 0], RIGHT: Vec = [1, 0, 0]
const WAYS: [Vec, Direction, Direction][] = [[UP, 'up', 'down'], [FORWARD, 'forward', 'backward'], [RIGHT, 'right', 'left']]
/** Seats a ship is flown from, the likeliest first. */
const SEATS = [['Cockpit 1.5 m', 'Fighter Cockpit 3 m'], ['Flight Seat 1.5 m', 'Control Seat 2.5 m']]

/** Counts the blocks of a ship, and which way its thrusters push as seen from the pilot's seat.
 *  The same rules as in backend/internal/blueprint/direction.go, which reads imported files. */
export function countBlocks(ship: Ship): Counted[] {
  const kinds = new Map<string, Map<number, number>>()
  for (const b of ship.blocks) {
    const name = b && ship.kinds[b[0]]
    if (!name) continue
    const turns = kinds.get(name) ?? new Map<number, number>()
    kinds.set(name, turns.set(b[4], (turns.get(b[4]) ?? 0) + 1))
  }
  let seat: Turn | undefined
  for (const names of SEATS) {
    const found = names.flatMap((n) => [...(kinds.get(n) ?? [])])
    let most = 0
    for (const [t] of found) {
      const q = ship.turns[t]
      const votes = found.reduce((n, [o, count]) => n + (dot(rotate(FORWARD, q), rotate(FORWARD, ship.turns[o])) > 0.9 && dot(rotate(UP, q), rotate(UP, ship.turns[o])) > 0.9 ? count : 0), 0)
      if (votes > most) [seat, most] = [q, votes]
    }
    if (seat) break
  }
  return [...kinds].map(([name, turns]) => {
    const out: Counted = { name, count: [...turns.values()].reduce((a, b) => a + b, 0) }
    if (!seat || !name.includes('Thruster')) return out
    for (const [t, count] of turns) {
      // All thrusters push toward their own front.
      const force = rotate(FORWARD, ship.turns[t])
      for (const [axis, one, other] of WAYS) {
        const v = dot(force, rotate(axis, seat)), way = v > 0.9 ? one : v < -0.9 ? other : undefined
        if (way) (out.dirs ??= {})[way] = (out.dirs[way] ?? 0) + count
      }
    }
    return out
  }).sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** The blocks of a blueprint as those of a build, and which of them the catalog lacks. */
export function planBlocks(found: Counted[], entries: Entry[]) {
  const byName = new Map(entries.filter((e) => e.kind === 'block').map((e) => [e.name.toLowerCase(), e]))
  const blocks: PlanBlock[] = [], unmatched: Counted[] = []
  for (const b of found) {
    const e = byName.get(b.name.toLowerCase())
    if (e) blocks.push({ slug: e.slug, count: b.count, ...(e.data.thruster ? { dirs: b.dirs ?? {} } : {}) })
    else {
      // Kept in the build under the name the wiki would use, and counted once the data has it.
      blocks.push({ slug: b.name.replace(/[ /]/g, '_'), count: b.count })
      unmatched.push(b)
    }
  }
  return { blocks, unmatched }
}

/** Tells lists of blocks apart by what is in them, not by the order or the directions. */
export const signature = (blocks: PlanBlock[]) => blocks.map((b) => `${b.slug}:${b.count}`).sort().join()

/** Directions that someone entered by hand stay if the ship has no seat to tell them. */
export function keepDirections(blocks: PlanBlock[], old: PlanBlock[]): PlanBlock[] {
  if (blocks.some((b) => b.dirs && Object.keys(b.dirs).length)) return blocks
  return blocks.map((b) => {
    const dirs = b.dirs && old.find((o) => o.slug === b.slug)?.dirs
    return dirs && DIRECTIONS.reduce((n, d) => n + (dirs[d] ?? 0), 0) <= b.count ? { ...b, dirs } : b
  })
}
