/**
 * The planner's calculations. Pure functions only: a plan and the catalog go in,
 * numbers come out. Units: kg, N, m/s², kW, kWh, litres, seconds.
 */
import {
  DIRECTIONS,
  type Catalog,
  type Direction,
  type Entry,
  type PlanBlock,
  type PlanData,
  type PlanSettings,
  type Thruster,
} from './types.ts'

export const G = 9.80665
/** Thrusters from this size up count as large. */
export const LARGE_FROM_M = 2.5
/** The game's speed limit in m/s (PhysicsSessionConfiguration). It has no air drag. */
export const TOP_SPEED = 300
export const THRUSTER_CLASSES = ['Atmospheric', 'Hydrogen', 'Ion']

export const defaultSettings = (): PlanSettings => ({
  stationary: false,
  gravity: 1,
  atmosphere: 1,
  cargoPct: 100,
  marginPct: 20,
  accel: 5,
  topSpeed: TOP_SPEED,
  thrusterClasses: ['Atmospheric'],
  sizePref: 'any',
  thrusters: [],
  leanDeg: 0,
  allDirections: false,
  otherLoadPct: 100,
  solarAndWind: true,
  optionalParts: true,
  targetMinutes: 30,
})

export const emptyPlan = (): PlanData => ({ blocks: [], have: {}, built: {}, fuel: {}, settings: defaultSettings() })

/** Fills in anything an older or hand-made plan is missing. */
export function normalizePlan(d: Partial<PlanData> | undefined): PlanData {
  // Settings of older builds that are not used any more. The first two are earlier names of
  // `solarAndWind`: builds were saved with them off without anyone noticing, so they start over as on.
  const { renewables: _r, sunAndWind: _s, brakeBoost: _b, ...settings } = (d?.settings ?? {}) as Partial<PlanSettings> & Record<string, unknown>
  return {
    blocks: (d?.blocks ?? []).filter((b) => b && typeof b.slug === 'string' && b.count > 0),
    have: { ...d?.have },
    built: { ...d?.built },
    fuel: { ...d?.fuel },
    settings: { ...defaultSettings(), ...settings },
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export interface Line {
  block: PlanBlock
  entry: Entry
  /** The wiki has no weight for it, and this one is worked out from its parts. */
  guessed?: boolean
}

/**
 * What all the parts of a block weigh together. That is not its real weight: of the 300
 * blocks with a known one, half are within 7 %, but some small ones weigh far less. It is
 * still closer than nothing.
 */
function weightOfParts(e: Entry, catalog: Catalog): number {
  const weights = (e.data.components ?? []).map((c) => (catalog.get(c.item)?.data.mass ?? 0) * (c.critical + (c.optional ?? 0)))
  return weights.every((w) => w > 0) ? weights.reduce((a, b) => a + b, 0) : 0
}

/** Also gives the fuel as lines, so that it can be counted like blocks. */
export function resolve(plan: Omit<PlanData, 'built'>, catalog: Catalog): { lines: Line[]; missing: PlanBlock[]; fuel: Line[] } {
  const lines: Line[] = []
  const missing: PlanBlock[] = []
  for (const block of plan.blocks) {
    const entry = catalog.get(block.slug)
    if (!entry) {
      missing.push(block)
      continue
    }
    const mass = entry.data.mass > 0 ? 0 : weightOfParts(entry, catalog)
    lines.push(mass ? { block, entry: { ...entry, data: { ...entry.data, mass } }, guessed: true } : { block, entry })
  }
  const fuel = fuels(lines, catalog).flatMap(({ entry }) => {
    const count = plan.fuel?.[entry.slug] ?? 0
    return count > 0 ? [{ block: { slug: entry.slug, count }, entry }] : []
  })
  return { lines, missing, fuel }
}

// --- fuel ---

/**
 * What a block turns into electricity or hydrogen, and how much one piece gives: kWh or
 * litres. The wiki names the items but not the amounts; these are from the game's files
 * (ItemToResourceConverter: 14,400 and 4,320,000 kJ, 4 L of hydrogen). Reactors that are
 * not listed here count as always fuelled.
 */
export const FUEL: Record<string, { item: string; resource: Resource; gives: number }> = {
  'Reactor_2.5_m': { item: 'Uranium', resource: 'Electricity', gives: 4 },
  'Reactor_7.5_m': { item: 'Enriched_Uranium', resource: 'Electricity', gives: 1200 },
  'O2_H2_Generator_1.5_m': { item: 'Ice', resource: 'Hydrogen', gives: 4 },
  'O2_H2_Generator_5_m': { item: 'Ice', resource: 'Hydrogen', gives: 4 },
}

export interface Fuel {
  entry: Entry
  resource: Resource
  /** kWh or litres from one piece. */
  gives: number
  /** kW or L/s of all blocks that use it. */
  output: number
  /** Pieces that fit into those blocks. */
  room: number
}

/** The kinds of fuel, ice included, that the blocks on board use. */
export function fuels(lines: Line[], catalog: Catalog): Fuel[] {
  const out = new Map<string, Fuel>()
  for (const { block, entry } of lines) {
    const fuel = FUEL[entry.slug]
    const item = fuel && catalog.get(fuel.item)
    if (!item) continue
    const f = out.get(fuel.item) ?? { entry: item, resource: fuel.resource, gives: fuel.gives, output: 0, room: 0 }
    f.output += (entry.data.flows?.find((x) => x.resource === fuel.resource)?.maxOut ?? 0) * block.count
    if (item.data.mass > 0) f.room += Math.floor((entry.data.inventoryKg ?? 0) / item.data.mass) * block.count
    out.set(fuel.item, f)
  }
  return [...out.values()]
}

// --- weight ---

/** Mass of one block, including the power cells a battery holds. */
export const unitMass = (e: Entry) => e.data.mass + (e.data.storage?.slots ?? 0) * (e.data.storage?.slotMass ?? 0)

export interface Weight {
  empty: number
  cargoCapacity: number
  /** At the chosen fill level. */
  loaded: number
  full: number
  cargo: { entry: Entry; count: number; capacity: number }[]
}

export function weight(lines: Line[], cargoPct: number): Weight {
  let empty = 0
  let cargoCapacity = 0
  const cargo: Weight['cargo'] = []
  for (const { block, entry } of lines) {
    empty += unitMass(entry) * block.count
    if (entry.data.isCargo && entry.data.inventoryKg) {
      const capacity = entry.data.inventoryKg * block.count
      cargoCapacity += capacity
      cargo.push({ entry, count: block.count, capacity })
    }
  }
  return {
    empty,
    cargoCapacity,
    loaded: empty + (cargoCapacity * clamp(cargoPct, 0, 100)) / 100,
    full: empty + cargoCapacity,
    cargo: cargo.sort((a, b) => b.capacity - a.capacity),
  }
}

/** Blocks that add nothing to the total because their weight is not known. */
export const weightless = (lines: Line[]) => lines.filter((l) => !l.guessed && !(l.entry.data.mass > 0)).map((l) => l.entry)

/** Takes back one change of the blocks, from `before` to `after`, and leaves alone what else was done since. */
export function takeBack(now: PlanBlock[], before: PlanBlock[], after: PlanBlock[]): PlanBlock[] {
  const out = [...now]
  const find = (list: PlanBlock[], slug: string) => list.find((b) => b.slug === slug)
  for (const slug of new Set([...before, ...after].map((b) => b.slug))) {
    const was = find(before, slug), became = find(after, slug), is = find(now, slug)
    const undone = (value: (b: PlanBlock | undefined) => number) => Math.max(0, value(is) + value(was) - value(became))
    const b: PlanBlock = { ...(is ?? was ?? became!), count: undone((x) => x?.count ?? 0) }
    if (was?.dirs || became?.dirs || is?.dirs) {
      b.dirs = Object.fromEntries(DIRECTIONS.map((d) => [d, undone((x) => x?.dirs?.[d] ?? 0)] as const).filter(([, n]) => n > 0))
      b.count = Math.max(b.count, assigned(b))
    }
    const at = out.findIndex((x) => x.slug === slug)
    if (at >= 0) out.splice(at, 1, ...(b.count ? [b] : []))
    // Back to where it was.
    else if (b.count) out.splice(before.findIndex((x) => x.slug === slug), 0, b)
  }
  return out
}

// --- parts ---

export interface Part {
  slug: string
  name: string
  need: number
  have: number
  missing: number
  mass: number
}

export function parts(lines: Line[], have: Record<string, number>, optional: boolean, catalog: Catalog): Part[] {
  const need = new Map<string, { name: string; n: number }>()
  for (const { block, entry } of lines) {
    for (const c of entry.data.components ?? []) {
      const n = (c.critical + (optional ? c.optional : 0)) * block.count
      const p = need.get(c.item) ?? { name: c.name, n: 0 }
      p.n += n
      need.set(c.item, p)
    }
  }
  return [...need]
    .filter(([, p]) => p.n > 0)
    .map(([slug, p]) => {
      const got = clamp(have[slug] ?? 0, 0, p.n)
      return { slug, name: p.name, need: p.n, have: got, missing: p.n - got, mass: p.n * (catalog.get(slug)?.data.mass ?? 0) }
    })
    .sort((a, b) => b.need - a.need || a.name.localeCompare(b.name))
}

export interface PartGroup {
  /** Where all of these can be made, any one is enough. Empty when no recipe is known. */
  places: string[]
  parts: Part[]
}

/** Sorts parts by the blocks that can make them, from the backpack to the largest block. */
export function byProducer(list: Part[], catalog: Catalog): PartGroup[] {
  const size = (place: string) => catalog.get(place.replaceAll(' ', '_'))?.data.sizeM ?? 0
  const groups = new Map<string, PartGroup>()
  for (const p of list) {
    const places = [...new Set((catalog.get(p.slug)?.data.recipes ?? []).map((r) => r.location).filter(Boolean))]
    places.sort((a, b) => size(a) - size(b) || a.localeCompare(b))
    const key = places.join('|')
    const g = groups.get(key) ?? { places, parts: [] }
    g.parts.push(p)
    groups.set(key, g)
  }
  const rank = (g: PartGroup) => (g.places.length ? size(g.places[0]) : Infinity)
  return [...groups.values()].sort((a, b) => (rank(a) === rank(b) ? a.places.join().localeCompare(b.places.join()) : rank(a) - rank(b)))
}

// --- building ---

/** Parts that were collected and blocks that stand, by slug. */
export interface Progress { have: Record<string, number>; built: Record<string, number> }

/** These blocks with other counts, by slug. None of them can be more than the build has. */
const some = (lines: Line[], counts: Record<string, number>): Line[] =>
  lines.flatMap((l) => {
    const count = clamp(counts[l.entry.slug] ?? 0, 0, l.block.count)
    return count > 0 ? [{ ...l, block: { slug: l.block.slug, count } }] : []
  })

/** How many of a block still have to be built. */
export const unbuilt = (l: Line, built: Record<string, number>) => Math.max(0, l.block.count - (built[l.entry.slug] ?? 0))

/**
 * The parts to take along for the picked blocks. `have` is what was collected and is not
 * in a block yet, `missing` what still has to be made.
 */
export function partsToTake(lines: Line[], plan: Progress, picked: Record<string, number>, optional: boolean, catalog: Catalog): { lines: Line[]; parts: Part[] } {
  const used = new Map(parts(some(lines, plan.built), {}, optional, catalog).map((p) => [p.slug, p.need]))
  const left = Object.fromEntries(Object.entries(plan.have).map(([slug, n]) => [slug, Math.max(0, n - (used.get(slug) ?? 0))]))
  const next = some(lines, Object.fromEntries(lines.map((l) => [l.entry.slug, Math.min(picked[l.entry.slug] ?? 0, unbuilt(l, plan.built))])))
  return { lines: next, parts: parts(next, left, optional, catalog) }
}

/** Counts the picked blocks as built. Whatever is in a block was collected, so the checklist follows. */
export function build(lines: Line[], plan: Progress, picked: Record<string, number>, optional: boolean, catalog: Catalog): Progress {
  const built = { ...plan.built }
  for (const l of lines) {
    const n = Math.min(picked[l.entry.slug] ?? 0, unbuilt(l, plan.built))
    if (n > 0) built[l.entry.slug] = (built[l.entry.slug] ?? 0) + n
  }
  const have = { ...plan.have }
  for (const p of parts(some(lines, built), {}, optional, catalog)) have[p.slug] = Math.max(have[p.slug] ?? 0, p.need)
  return { have, built }
}

export interface FirstPick {
  entry: Entry
  blocks: number
  item: string
  name: string
  /** For one block. */
  count: number
  /** True when nobody entered it and it is only the top of the wiki's parts list. */
  guessed: boolean
}

/** The part each kind of block needs before any other can be added. */
export function firstParts(lines: Line[], catalog: Catalog): FirstPick[] {
  return lines.flatMap(({ block, entry }) => {
    const list = entry.data.components ?? []
    const item = entry.data.first?.item ?? (list.find((c) => c.critical > 0) ?? list[0])?.item
    if (!item) return []
    const name = catalog.get(item)?.name ?? list.find((c) => c.item === item)?.name ?? item.replaceAll('_', ' ')
    return [{ entry, blocks: block.count, item, name, count: entry.data.first?.count ?? 1, guessed: !entry.data.first }]
  })
}

/** How many of each part it takes to place all of these, the most needed first. */
export const firstTotals = (first: FirstPick[]) =>
  [...Map.groupBy(first, (f) => f.item)].map(([item, fs]) => ({ item, name: fs[0].name, n: fs.reduce((n, f) => n + f.count * f.blocks, 0) })).sort((a, b) => b.n - a.n)

/** Takes back one change of counts, from `before` to `after`, and leaves alone what was entered since. */
export function revert(now: Record<string, number>, before: Record<string, number>, after: Record<string, number>): Record<string, number> {
  return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(now)])].map((s) => [s, (now[s] ?? 0) === (after[s] ?? 0) ? (before[s] ?? 0) : now[s]]))
}

export interface RawMaterial {
  slug: string
  name: string
  amount: number
}

/** Breaks the still missing parts down to what has to be mined. */
export function rawMaterials(list: Part[], catalog: Catalog): RawMaterial[] {
  const out = new Map<string, RawMaterial>()
  // A shared build brings its author's recipes. Ones made to branch endlessly must not hang the page.
  let steps = 0
  const walk = (slug: string, name: string, amount: number, path: string[]) => {
    const recipe = path.includes(slug) || path.length > 12 || ++steps > 20_000 ? undefined : catalog.get(slug)?.data.recipes?.[0]
    if (!recipe) {
      const r = out.get(slug) ?? { slug, name, amount: 0 }
      r.amount += amount
      out.set(slug, r)
      return
    }
    for (const i of recipe.inputs) walk(i.item, i.name, i.amount * amount, [...path, slug])
  }
  for (const p of list) if (p.missing > 0) walk(p.slug, p.name, p.missing, [])
  return [...out.values()].sort((a, b) => b.amount - a.amount)
}

// --- thrust ---

/**
 * Share of the rated thrust that is left at this air density. The limits are the
 * game's own (ThrustClassesConfiguration): below 0.2 counts as space, above 0.8
 * as full atmosphere. Between them the change is taken to be even.
 */
export const efficiency = (t: Thruster, atmosphere: number) =>
  t.effSpace + (t.effAtmo - t.effSpace) * clamp((atmosphere - 0.2) / 0.6, 0, 1)

export const isLarge = (e: Entry) => (e.data.sizeM ?? 0) >= LARGE_FROM_M

/** Whether a thruster is one of those to plan with. The type is chosen separately. */
export const fitsChoice = (e: Entry, s: PlanSettings) =>
  s.sizePref === 'any' || (s.sizePref === 'exact' ? s.thrusters.includes(e.slug) : isLarge(e) === (s.sizePref === 'large'))

const SIDES: Direction[] = ['forward', 'backward', 'left', 'right']

/** Acceleration that keeps a ship leaning by the wanted angle from sliding. */
const leanAccel = (s: PlanSettings) => (s.gravity > 0 ? s.gravity * G * Math.sin((clamp(s.leanDeg, 0, 90) * Math.PI) / 180) : 0)

/** The directions that thrusters are suggested for. */
export const plannedDirections = (s: PlanSettings): Direction[] =>
  s.allDirections ? [...DIRECTIONS] : leanAccel(s) > 0 ? ['up', ...SIDES] : ['up']

/** Acceleration the thrusters pointing this way must be able to give. */
export function requiredAccel(dir: Direction, s: PlanSettings): number {
  if (dir === 'up' && s.gravity > 0) return s.gravity * G * (1 + s.marginPct / 100)
  const lean = SIDES.includes(dir) ? leanAccel(s) : 0
  // Without all directions being planned, the side thrusters are only there for the lean.
  return lean > 0 && !s.allDirections ? lean : Math.max(s.accel, lean)
}

export const assigned = (b: PlanBlock) => DIRECTIONS.reduce((n, d) => n + (b.dirs?.[d] ?? 0), 0)

/** Sets how many thrusters push one way. Those without a direction are used up first. */
export function setDirection(b: PlanBlock, dir: Direction, n: number): PlanBlock {
  const loose = Math.max(0, b.count - assigned(b))
  const added = Math.max(0, n - (b.dirs?.[dir] ?? 0))
  const next = { ...b, dirs: { ...b.dirs, [dir]: n } }
  next.count = assigned(next) + Math.max(0, loose - added)
  return next
}

/** Takes one block away: a thruster without a direction first, then one pushing up, then any other. */
export function removeOne(b: PlanBlock): PlanBlock {
  const next = { ...b, count: b.count - 1 }
  if (assigned(b) <= next.count) return next
  const dir = DIRECTIONS.find((d) => (b.dirs?.[d] ?? 0) > 0)!
  return { ...next, dirs: { ...b.dirs, [dir]: b.dirs![dir]! - 1 } }
}

export interface DirectionThrust {
  dir: Direction
  thrust: number
  required: number
  count: number
}

export function thrustByDirection(lines: Line[], mass: number, s: PlanSettings): DirectionThrust[] {
  return DIRECTIONS.map((dir) => {
    let thrust = 0
    let count = 0
    for (const { block, entry } of lines) {
      const t = entry.data.thruster
      const n = block.dirs?.[dir] ?? 0
      if (!t || !n) continue
      thrust += n * t.thrustN * efficiency(t, s.atmosphere)
      count += n
    }
    return { dir, thrust, required: mass * requiredAccel(dir, s), count }
  })
}

export interface LoadLimit {
  /** Heaviest total the upward thrusters can hover, and with the margin kept. */
  hoverMass: number
  safeMass: number
  /** Cargo that fits in those limits. Negative when the empty ship is too heavy. */
  hoverCargo: number
  safeCargo: number
}

/** How much the ship can carry with the thrusters it has. Undefined in space. */
export function maxLoad(liftThrust: number, emptyMass: number, s: PlanSettings): LoadLimit | undefined {
  if (s.gravity <= 0) return undefined
  const hoverMass = liftThrust / (s.gravity * G)
  const safeMass = liftThrust / requiredAccel('up', s)
  return { hoverMass, safeMass, hoverCargo: hoverMass - emptyMass, safeCargo: safeMass - emptyMass }
}

/** How far the cargo space can be filled, in whole percent. Undefined without a limit or cargo. */
export function cargoShare(limit: LoadLimit | undefined, w: Weight): { most: number; safe: number } | undefined {
  if (!limit || !w.cargoCapacity) return undefined
  const share = (kg: number) => Math.floor(clamp((kg / w.cargoCapacity) * 100, 0, 100))
  return { most: share(limit.hoverCargo), safe: share(limit.safeCargo) }
}

/** Says which thrusters give no thrust at this air density, and what works instead. */
export function idleThrusters(lines: Line[], s: PlanSettings): string | undefined {
  const idle = new Map<string, number>()
  for (const { block, entry } of lines) {
    const t = entry.data.thruster
    if (t && block.count > 0 && efficiency(t, s.atmosphere) <= 0) idle.set(t.class, (idle.get(t.class) ?? 0) + block.count)
  }
  if (!idle.size) return undefined
  const airless = s.atmosphere <= 0.2
  const place = !airless ? 'in an atmosphere' : s.gravity > 0 ? 'without an atmosphere' : 'in space'
  const names = [...idle].map(([c, n]) => `${n} ${c.toLowerCase()}`).join(' and ')
  const one = [...idle.values()].reduce((a, b) => a + b) === 1
  return `${names} ${one ? 'thruster does' : 'thrusters do'} not work ${place} and ${one ? 'counts' : 'count'} as 0 N. Use ${airless ? 'ion' : 'atmospheric'} or hydrogen thrusters here.`
}

// --- movement ---

const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', forward: 'backward', backward: 'forward', left: 'right', right: 'left' }

export interface Motion {
  dir: Direction
  /** m/s², with gravity taken into account. Zero or less: the ship cannot go this way. */
  accel: number
  toTopSpeed?: number
  toTopSpeedM?: number
  /** Slowing down from top speed while moving this way. Undefined when it cannot stop. */
  brake: number
  toStop?: number
  toStopM?: number
}

/** Getting to top speed and back to a stop, level flight, for all directions. */
export function motion(dirs: DirectionThrust[], mass: number, s: PlanSettings): Motion[] {
  const thrust = Object.fromEntries(dirs.map((d) => [d.dir, d.thrust])) as Record<Direction, number>
  const g = s.gravity * G
  const v = s.topSpeed
  return DIRECTIONS.map((dir) => {
    // Gravity slows a climbing ship down and speeds a sinking one up.
    const pull = dir === 'up' ? g : dir === 'down' ? -g : 0
    const accel = mass > 0 ? thrust[dir] / mass - pull : 0
    const brake = mass > 0 ? thrust[OPPOSITE[dir]] / mass + pull : 0
    const time = (a: number) => (a > 1e-9 ? v / a : undefined)
    const way = (a: number) => (a > 1e-9 ? (v * v) / (2 * a) : undefined)
    return { dir, accel, brake, toTopSpeed: time(accel), toTopSpeedM: way(accel), toStop: time(brake), toStopM: way(brake) }
  })
}

export interface Tilt {
  name: string
  /** The thrusters that have to hold the ship against sliding. */
  against: Direction
  /** Degrees up to which the ship stays in place. */
  hold: number
  /** Degrees up to which it keeps its height, but slides sideways. */
  height: number
}

const deg = (rad: number) => (rad * 180) / Math.PI

/** How far the ship can lean in gravity. Undefined in space and when it cannot even hover level. */
export function tilts(dirs: DirectionThrust[], mass: number, s: PlanSettings): Tilt[] | undefined {
  const weightN = mass * s.gravity * G
  const share = (d: Direction) => (dirs.find((x) => x.dir === d)?.thrust ?? 0) / weightN
  if (!(weightN > 0) || share('up') < 1) return undefined
  const lean = (name: string, against: Direction): Tilt => {
    const side = share(against)
    // Leaning by an angle moves sin(angle) of the weight onto the side thrusters.
    // Past 90 degrees the ones pointing down have to carry the rest.
    const hold = side < 1 ? deg(Math.asin(side)) : share('down') >= 1 ? 180 : 90 + deg(Math.asin(share('down')))
    // Both thrusters lift together: the angle at which a * cos + b * sin drops to 1.
    const reach = (a: number, b: number) => deg(Math.atan2(b, a) + Math.acos(1 / Math.hypot(a, b)))
    const height = side < 1 ? reach(share('up'), side) : Math.min(180, 90 + reach(side, share('down')))
    return { name, against, hold, height }
  }
  return [lean('Nose up', 'forward'), lean('Nose down', 'backward'), lean('Roll left', 'right'), lean('Roll right', 'left')]
}

export interface Pick {
  entry: Entry
  dirs: Partial<Record<Direction, number>>
  count: number
}
export interface Recommendation {
  class: string
  picks: Pick[]
  addedMass: number
  /** kW or L/s with every recommended thruster at full throttle. */
  consumption: number
  resource: string
  problem?: string
  /** For a switch: the thrusters that go, and the change in weight. */
  removed: { entry: Entry; count: number }[]
  massChange: number
}

/** The lines without the thrusters that push somewhere; loose ones stay. */
const withoutThrusters = (lines: Line[]): Line[] =>
  lines.flatMap(({ block, entry }) => {
    if (!entry.data.thruster) return [{ block, entry }]
    const count = Math.max(0, block.count - assigned(block))
    return count ? [{ block: { slug: block.slug, count, dirs: {} }, entry }] : []
  })

interface Option {
  entry: Entry
  thrust: number
  cost: number
}

/** Every thruster has to be placed and connected, so one counts like this many extra kg. */
const PLACING_KG = 20

/**
 * Finds the cheapest mix that reaches the thrust. Larger thrusters are tried
 * first and smaller ones fill the gap, which keeps the search tiny.
 */
export function cheapestMix(options: Option[], thrust: number): Map<Option, number> | undefined {
  const opts = options.filter((o) => o.thrust > 0).sort((a, b) => b.thrust - a.thrust)
  if (thrust <= 0) return new Map()
  if (!opts.length) return undefined
  let best: { cost: number; count: number; pick: number[] } | undefined
  const pick = opts.map(() => 0)
  const search = (i: number, left: number, cost: number, count: number) => {
    if (left <= 1e-6 * thrust) {
      if (!best || cost < best.cost - 1e-9 || (cost <= best.cost + 1e-9 && count < best.count)) best = { cost, count, pick: [...pick] }
      return
    }
    if (i === opts.length || (best && cost >= best.cost)) return
    const need = Math.ceil(left / opts[i].thrust - 1e-9)
    // Besides covering the gap alone, leave room for the next sizes to fill it.
    const lowest = i === opts.length - 1 ? need : Math.max(0, need - 3)
    for (let n = need; n >= lowest; n--) {
      pick[i] = n
      search(i + 1, left - n * opts[i].thrust, cost + n * opts[i].cost, count + n)
    }
    if (lowest > 0 && i < opts.length - 1) {
      pick[i] = 0
      search(i + 1, left, cost, count)
    }
    pick[i] = 0
  }
  search(0, thrust, 0, 0)
  return best && new Map(opts.map((o, i) => [o, best!.pick[i]] as const).filter(([, n]) => n > 0))
}

/**
 * Recommends thrusters of one class for what the plan is still missing. Added
 * thrusters weigh something too, so the search repeats until the mass settles.
 * With `replace` the thrusters in the build make way for the new ones.
 */
export function recommend(cls: string, build: Line[], catalog: Catalog, s: PlanSettings, replace = false): Recommendation {
  const lines = replace ? withoutThrusters(build) : build
  const w = weight(lines, s.cargoPct)
  const all = [...catalog.values()].filter((e) => e.kind === 'block' && e.data.thruster?.class === cls && e.data.thruster.thrustN > 0)
  const sized = all.filter((e) => fitsChoice(e, s))
  const options = sized.map((entry) => ({
    entry,
    thrust: entry.data.thruster!.thrustN * efficiency(entry.data.thruster!, s.atmosphere),
    cost: unitMass(entry) + PLACING_KG,
  }))
  const none = (problem: string): Recommendation => ({
    class: cls, picks: [], addedMass: 0, consumption: 0, resource: all[0]?.data.thruster?.resource ?? '', problem, removed: [], massChange: 0,
  })
  if (!all.length) return none('No thrusters of this type in the data.')
  if (!sized.length && s.sizePref === 'exact') return none('No thruster of this type is selected.')
  if (!sized.length) return none(`No ${s.sizePref} thrusters of this type in the data.`)
  if (!options.some((o) => o.thrust > 0)) {
    if (s.atmosphere <= 0) return none('Gives no thrust without an atmosphere.')
    return none(sized.some((e) => efficiency(e.data.thruster!, 1) > 0) ? 'The air is too thin here.' : 'Gives no thrust in an atmosphere.')
  }

  const dirs = plannedDirections(s)
  const existing = new Map(thrustByDirection(lines, 0, s).map((d) => [d.dir, d.thrust]))
  // Directions that are not planned keep the thrust they had.
  const keep = new Map<Direction, number>()
  if (replace) {
    const before = thrustByDirection(build, 0, s)
    // Thrusters that do nothing here, like ion ones in an atmosphere, count with their rating.
    const rated = new Map(DIRECTIONS.map((d) => [d, build.reduce((n, l) => n + (l.block.dirs?.[d] ?? 0) * (l.entry.data.thruster?.thrustN ?? 0), 0)]))
    for (const d of before) if (!dirs.includes(d.dir) && d.count) keep.set(d.dir, d.thrust || rated.get(d.dir)!)
  }
  let added = 0
  let mixes = new Map<Direction, Map<Option, number>>()
  for (let round = 0; ; round++) {
    mixes = new Map()
    let mass = 0
    for (const dir of [...dirs, ...keep.keys()]) {
      const gap = keep.get(dir) ?? (w.loaded + added) * requiredAccel(dir, s) - (existing.get(dir) ?? 0)
      const mix = cheapestMix(options, gap)
      if (!mix) return none('No suitable thruster found.')
      mixes.set(dir, mix)
      for (const [o, n] of mix) mass += unitMass(o.entry) * n
    }
    if (mass <= added + 1e-6) break
    // Only ever grows, so this ends unless the thrusters cannot lift themselves.
    added = mass
    if (round > 60 || !Number.isFinite(mass)) return none('These thrusters cannot lift their own weight under these conditions.')
  }

  const picks = new Map<string, Pick>()
  for (const [dir, mix] of mixes) {
    for (const [o, n] of mix) {
      const p = picks.get(o.entry.slug) ?? { entry: o.entry, dirs: {}, count: 0 }
      p.dirs[dir] = (p.dirs[dir] ?? 0) + n
      p.count += n
      picks.set(o.entry.slug, p)
    }
  }
  const list = [...picks.values()].sort((a, b) => (b.entry.data.sizeM ?? 0) - (a.entry.data.sizeM ?? 0))
  const removed = replace ? build.filter((l) => l.entry.data.thruster && assigned(l.block)).map((l) => ({ entry: l.entry, count: assigned(l.block) })) : []
  const addedMass = list.reduce((n, p) => n + unitMass(p.entry) * p.count, 0)
  return {
    class: cls,
    picks: list,
    addedMass,
    removed,
    massChange: addedMass - removed.reduce((n, r) => n + unitMass(r.entry) * r.count, 0),
    consumption: list.reduce((n, p) => n + p.entry.data.thruster!.consumption * p.count, 0),
    resource: all[0].data.thruster!.resource,
  }
}

/** Adds recommended thrusters to a block list and returns the new list. */
export function applyPicks(blocks: PlanBlock[], picks: Pick[]): PlanBlock[] {
  const next: PlanBlock[] = blocks.map((b) => (b.dirs ? { ...b, dirs: { ...b.dirs } } : { ...b }))
  for (const p of picks) {
    let b: PlanBlock | undefined = next.find((b) => b.slug === p.entry.slug)
    if (!b) next.push((b = { slug: p.entry.slug, count: 0 }))
    b.count += p.count
    if (!p.entry.data.thruster) continue
    b.dirs ??= {}
    for (const d of DIRECTIONS) if (p.dirs[d]) b.dirs[d] = (b.dirs[d] ?? 0) + p.dirs[d]!
  }
  return next
}

/** Swaps the thrusters that push somewhere for the recommended ones. */
export function switchThrusters(lines: Line[], blocks: PlanBlock[], picks: Pick[]): PlanBlock[] {
  const thrusters = new Set(lines.filter((l) => l.entry.data.thruster).map((l) => l.block.slug))
  const rest = blocks.flatMap((b) => {
    if (!thrusters.has(b.slug)) return [b]
    const count = b.count - assigned(b)
    return count > 0 ? [{ slug: b.slug, count, dirs: {} }] : []
  })
  return applyPicks(rest, picks)
}

/** True when the picks are what the build already has. */
export const sameThrusters = (r: Recommendation, lines: Line[]) =>
  r.picks.length === r.removed.length &&
  r.picks.every((p) => {
    const b = lines.find((l) => l.entry.slug === p.entry.slug)?.block
    return !!b && DIRECTIONS.every((d) => (b.dirs?.[d] ?? 0) === (p.dirs[d] ?? 0))
  })

/** True when the build has thrusters of a type or size that is not selected. */
export const mismatched = (lines: Line[], s: PlanSettings) =>
  lines.some(({ block, entry }) => {
    const t = entry.data.thruster
    return !!t && assigned(block) > 0 && (!s.thrusterClasses.includes(t.class) || !fitsChoice(entry, s))
  })

// --- flight time ---

/** Solar panels and wind turbines, but not windows. */
export const isRenewable = (e: Entry) => /solar|\bwind\b/i.test(`${e.name} ${e.category}`)

/** Blocks that make electricity. The wiki does not give an output for all of them. */
export const isGenerator = (e: Entry) =>
  e.kind === 'block' && !e.data.thruster && !e.data.storage && (isRenewable(e) || !!e.data.flows?.some((f) => f.resource === 'Electricity' && f.maxOut > 0))

export interface PowerUser {
  entry: Entry
  count: number
  /** kW of all of them together at their maximum. */
  draw: number
  /** It makes hydrogen from ice. */
  ice: boolean
}

/** Everything but thrusters and batteries that draws electricity, the largest first. */
export function powerUsers(lines: Line[]): PowerUser[] {
  return lines
    .flatMap(({ block, entry }) => {
      const { thruster, storage, flows } = entry.data
      const draw = (flows?.find((f) => f.resource === 'Electricity')?.maxIn ?? 0) * block.count
      if (thruster || storage?.resource === 'Electricity' || !(draw > 0)) return []
      const fuel = FUEL[entry.slug]
      const ice = fuel?.resource === 'Hydrogen'
      // O2/H2 generators stand still without ice.
      if (ice && !lines.some((l) => l.entry.slug === fuel.item && l.block.count > 0)) return []
      return [{ entry, count: block.count, draw, ice }]
    })
    .sort((a, b) => b.draw - a.draw || a.entry.name.localeCompare(b.entry.name))
}

export interface Supply {
  resource: Resource
  /** kWh or litres on board when full. */
  stored: number
  /** kW or L/s that can be delivered at once. */
  maxOutput: number
  /**
   * Made on board. kW from reactors with fuel and, unless switched off, solar panels and
   * wind turbines, or L/s from ice.
   */
  generated: number
  /** The part of it that uses up fuel, and the kWh or litres in that fuel. */
  fuelled: number
  fuel: number
  /** Draw of everything that is not a thruster, already scaled. */
  otherLoad: number
  /** The part of it that goes into making hydrogen from ice. */
  iceLoad: number
  hover: Usage
  /** Holding the height with the main thrusters at full power. */
  cruise: Usage
  lift: Usage
  /**
   * The most the ship can draw: full power up or down, forward or backward and
   * left or right at once. Thrusters that push against each other never fire together.
   */
  peak: Usage
}
export interface Usage {
  /** With everything still running. */
  draw: number
  /**
   * Seconds until empty. Infinity when generation covers the draw or nothing is used.
   * When the other thrusters stop first, these carry on alone and use more from then on.
   */
  seconds: number
  /** Seconds until empty if the draw stayed as it is at the start. */
  steady: number
  /** True when the blocks cannot deliver this much at once. */
  overload: boolean
  /** `seconds` in two parts: until the generators run out of fuel or ice, then what batteries or tanks add. */
  generators: number
  store: number
}

export type Resource = 'Electricity' | 'Hydrogen'
export type Mode = 'hover' | 'cruise' | 'lift'
/** How long the ship can keep something up, over all resources in use. */
export interface Lasts {
  seconds: number
  /** What ends it. Undefined when nothing does. */
  limit?: Resource
  /** Set when this ran out earlier and the thrusters that use the other one carried on alone. */
  outFirst?: Resource
  /** True when a supply in use is too weak, so the time is only what its content would allow. */
  overload: boolean
}

export interface Flight {
  /** Throttle the upward thrusters need to hover; above 1 the ship falls. */
  hoverThrottle: number
  canHover: boolean
  /** Where the main thrusters push: forward, or the strongest other way without those. */
  mainDir?: Direction
  /** Electricity, then hydrogen. */
  supplies: Supply[]
  /**
   * For the whole ship. One that is too heavy runs its upward thrusters at full
   * power, so the times still show what it would use.
   */
  lasts: Record<Mode, Lasts>
  hoverSeconds: number
  flightSeconds: number
  liftSeconds?: number
}

/** Something that runs out: what it holds and how fast it can give it. */
interface Source {
  amount: number
  output: number
}

/** What was used before, and for how long. */
interface Phase {
  use: number
  time: number
}

/**
 * The longest time these can cover the use together, after they covered `before`. One that
 * is large but slow cannot make up for another that is empty, so this can be less than
 * amount / use. For every group of sources, what the others cannot give at full output has
 * to come out of the group; the tightest group decides.
 */
export function endurance(sources: Source[], use: number, before: Phase = { use: 0, time: 0 }): number {
  if (use <= 0) return Infinity
  const sum = (list: Source[], key: keyof Source) => list.reduce((n, x) => n + x[key], 0)
  if (sum(sources, 'output') < use - 1e-9) {
    // Not enough output anyway. This is then the time at the use that was asked for.
    return before.time > 0 ? 0 : sum(sources, 'amount') / use
  }
  let time = Infinity
  for (let group = 1; group < 1 << sources.length; group++) {
    const rest = sum(sources.filter((_, i) => !(group & (1 << i))), 'output')
    if (use - rest <= 1e-9) continue
    const spent = Math.max(0, before.use - rest) * before.time
    time = Math.min(time, (sum(sources.filter((_, i) => group & (1 << i)), 'amount') - spent) / (use - rest))
  }
  // Rounding must not leave a second's fraction where everything is used up.
  return time < 1e-6 ? 0 : time
}

/**
 * Splits the time that everything lasts together. Reactors, or ice, go first and the
 * batteries or tanks only fill gaps. When the fuel is gone they carry on, if they are
 * strong enough to do it alone. The uses are what sun and wind leave to cover.
 */
function inTurn(reactors: Source[], stored: Source, phases: Phase[]): { generators: number; store: number } {
  const total = phases.reduce((n, p) => n + p.time, 0)
  const last = phases.at(-1)!.use
  if (last <= 0) return { generators: Infinity, store: 0 }
  if (!reactors.length) return { generators: 0, store: total }
  if (stored.output < last || stored.amount <= 0) return { generators: total, store: 0 }
  const output = reactors.reduce((n, x) => n + x.output, 0)
  let left = reactors.reduce((n, x) => n + x.amount, 0)
  let spent = 0
  for (const { use, time } of phases) {
    const rate = Math.min(Math.max(0, use), output)
    const t = rate > 0 ? Math.min(time, left / rate) : time
    spent += t
    left -= rate * t
    if (t < time) break
  }
  // A reactor that is small for its fuel runs on, whatever the others do.
  const generators = Math.min(total, Math.max(spent, ...reactors.map((x) => x.amount / x.output)))
  return { generators, store: total - generators }
}

const RESOURCES = ['Electricity', 'Hydrogen'] as const

export function flight(lines: Line[], mass: number, s: PlanSettings): Flight {
  const dirs = thrustByDirection(lines, mass, s)
  const up = dirs[0]
  const weightN = mass * s.gravity * G
  const level = dirs.filter((d) => d.thrust > 0 && (s.gravity <= 0 || (d.dir !== 'up' && d.dir !== 'down')))
  const mainDir = (level.find((d) => d.dir === 'forward') ?? level.toSorted((a, b) => b.thrust - a.thrust)[0])?.dir
  const hoverThrottle = weightN === 0 ? 0 : up.thrust > 0 ? weightN / up.thrust : Infinity
  const canHover = s.gravity > 0 && hoverThrottle <= 1

  const users = powerUsers(lines)
  const parts = RESOURCES.map((resource) => {
    // Power is in kW, so electricity is counted in kJ here.
    const perUnit = resource === 'Electricity' ? 3600 : 1
    let stored = 0
    let output = 0
    let free = 0
    const load = (list: PowerUser[]) => (resource === 'Electricity' ? list.reduce((n, x) => n + x.draw, 0) : 0)
    const burning = new Map<string, Source>()
    // The thrusters that run on this: what they give and what they draw at full power.
    let upThrust = 0
    let upDraw = 0
    let liftDraw = 0
    let mainDraw = 0
    const full = Object.fromEntries(DIRECTIONS.map((d) => [d, 0])) as Record<Direction, number>
    for (const { block, entry } of lines) {
      const { thruster: t, storage, flows } = entry.data
      const flow = flows?.find((f) => f.resource === resource)
      if (t) {
        if (t.resource !== resource) continue
        const eff = efficiency(t, s.atmosphere)
        const n = block.dirs?.up ?? 0
        liftDraw += n * t.consumption
        // Thrusters that do nothing here are not throttled up to hover.
        if (eff > 0) {
          upThrust += n * t.thrustN * eff
          upDraw += n * t.consumption
          if (mainDir) mainDraw += (block.dirs?.[mainDir] ?? 0) * t.consumption
        }
        for (const d of DIRECTIONS) full[d] += (block.dirs?.[d] ?? 0) * t.consumption
      } else if (storage?.resource === resource) {
        stored += storage.capacity * block.count
        output += (flow?.maxOut ?? 0) * block.count
      } else if (flow) {
        const fuel = FUEL[entry.slug]
        const pieces = fuel ? (lines.find((l) => l.entry.slug === fuel.item)?.block.count ?? 0) : 0
        if (fuel?.resource === resource) {
          const amount = pieces * fuel.gives * perUnit
          const most = (burning.get(fuel.item)?.output ?? 0) + flow.maxOut * block.count
          if (amount > 0) burning.set(fuel.item, { amount, output: most })
        } else if (resource === 'Electricity' && flow.maxOut > 0 && (s.solarAndWind || !isRenewable(entry))) {
          free += flow.maxOut * block.count
        }
      }
    }
    const reactors = [...burning.values()]
    const store = { amount: stored * perUnit, output }
    const fuelled = reactors.reduce((n, x) => n + x.output, 0)
    const share = clamp(s.otherLoadPct, 0, 100) / 100
    return {
      resource, stored, free, fuelled, reactors, store, upThrust, upDraw, liftDraw, mainDraw,
      fuel: reactors.reduce((n, x) => n + x.amount, 0) / perUnit,
      maxOutput: output + free + fuelled,
      otherLoad: load(users) * share,
      iceLoad: load(users.filter((x) => x.ice)) * share,
      peak: Math.max(full.up, full.down) + Math.max(full.forward, full.backward) + Math.max(full.left, full.right),
    }
  })
  type Part = (typeof parts)[number]

  /** What a resource's thrusters draw while only these ones have something to run on. */
  const thrusterDraw = (mode: Mode, p: Part, running: Part[]) => {
    if (mode === 'lift') return p.liftDraw
    // All upward thrusters that run share the weight evenly.
    const thrust = running.reduce((n, x) => n + x.upThrust, 0)
    const throttle = thrust > 0 ? Math.min(weightN / thrust, 1) : 0
    return p.upDraw * throttle + (mode === 'cruise' ? p.mainDraw : 0)
  }
  /** Whether these thrusters can keep it up when all others have stopped. */
  const carries = (mode: Mode, p: Part) =>
    p.upThrust >= weightN && (mode === 'cruise' ? p.mainDraw > 0 : p.upThrust > 0)

  const usage = (p: Part, draw: number): Usage & { phases: Phase[] } => {
    const use = draw - p.free
    const steady = endurance([...p.reactors, p.store], use)
    return { draw, seconds: steady, steady, overload: draw > p.maxOutput + 1e-6, phases: [{ use, time: steady }], generators: 0, store: 0 }
  }
  const finish = (p: Part, { phases, ...u }: ReturnType<typeof usage>): Usage => ({ ...u, ...inTurn(p.reactors, p.store, phases) })

  const run = (mode: Mode): { uses: Usage[]; lasts: Lasts } => {
    const uses = parts.map((p) => usage(p, thrusterDraw(mode, p, parts) + p.otherLoad))
    const first = uses[0].steady <= uses[1].steady ? 0 : 1
    const other = 1 - first
    const [out, u] = [parts[first], uses[other]]
    const time = uses[first].steady
    const lasts: Lasts = { seconds: time, limit: time < Infinity ? out.resource : undefined, overload: uses.some((x) => x.overload && x.steady > 0) }
    // The other thrusters may be able to go on alone. The other blocks cannot do without electricity.
    if (time < u.steady && !out.otherLoad && (weightN === 0 || canHover) && carries(mode, parts[other])) {
      const p = parts[other]
      const use = thrusterDraw(mode, p, [p]) + p.otherLoad - p.free
      const before = u.phases[0].use
      const more = endurance([...p.reactors, p.store], use, { use: before, time })
      // Too weak a supply for this: then it ends here after all.
      if (more > 0 && use <= p.maxOutput - p.free + 1e-6) {
        u.phases = [{ use: before, time }, { use, time: more }]
        u.seconds = lasts.seconds = time + more
        lasts.outFirst = out.resource
        lasts.limit = more < Infinity ? p.resource : undefined
      }
    }
    return { uses: uses.map((x, i) => finish(parts[i], x)), lasts }
  }
  const modes = { hover: run('hover'), cruise: run('cruise'), lift: run('lift') }

  const supplies = parts.map((p, i): Supply => ({
    resource: p.resource,
    stored: p.stored,
    maxOutput: p.maxOutput,
    generated: p.free + p.fuelled,
    fuelled: p.fuelled,
    fuel: p.fuel,
    otherLoad: p.otherLoad,
    iceLoad: p.iceLoad,
    hover: modes.hover.uses[i],
    cruise: modes.cruise.uses[i],
    lift: modes.lift.uses[i],
    peak: finish(p, usage(p, p.peak + p.otherLoad)),
  }))
  const lasts = { hover: modes.hover.lasts, cruise: modes.cruise.lasts, lift: modes.lift.lasts }
  return {
    hoverThrottle,
    canHover,
    mainDir,
    supplies,
    lasts,
    hoverSeconds: lasts.hover.seconds,
    flightSeconds: lasts.cruise.seconds,
    liftSeconds: up.count > 0 ? lasts.lift.seconds : undefined,
  }
}

export interface Recharge {
  /** kW all batteries together can take in. */
  intake: number
  /** kW left for the batteries while the thrusters are off. Zero or less: they do not charge. */
  surplus: number
  /** Seconds from empty to full with as much power as the batteries can take. Infinity when they take none. */
  fastest: number
  /** The same with only the ship's own generators. Infinity when they leave nothing over or the fuel is not enough. */
  alone: number
}

/** Recharge times with the thrusters off. Undefined without a battery. */
export function recharge(lines: Line[], supply: Supply): Recharge | undefined {
  let intake = 0
  let fastest = 0
  for (const { block, entry } of lines) {
    const st = entry.data.storage
    if (st?.resource !== 'Electricity' || !(st.capacity > 0)) continue
    const maxIn = entry.data.flows?.find((f) => f.resource === 'Electricity')?.maxIn ?? 0
    intake += maxIn * block.count
    // Each battery fills at its own pace, so the slowest kind decides.
    fastest = Math.max(fastest, (st.capacity * 3600) / maxIn)
  }
  if (!fastest) return undefined
  const surplus = supply.generated - supply.otherLoad
  const need = supply.stored * 3600
  let alone = surplus > 0 ? Math.max(fastest, need / surplus) : Infinity
  // What sun and wind give after the other blocks. Fuel has to make up for the rest.
  const free = surplus - supply.fuelled
  if (alone < Infinity && need - free * alone > supply.fuel * 3600 + 1e-6) alone = free > 0 ? (need - supply.fuel * 3600) / free : Infinity
  return { intake, surplus, fastest, alone }
}

export interface Estimate {
  flight: Flight
  /** The build, with the assumed thrusters if there are any. */
  lines: Line[]
  /** Set when the times assume thrusters that are only suggested so far. */
  assumed?: Recommendation
}

/** Whether there is nothing to say about flying: the build is stationary or has no thrusters yet. */
export const grounded = (lines: Line[], s: PlanSettings) => s.stationary || !lines.some((l) => l.entry.data.thruster && l.block.count > 0)

/**
 * Flight times for the build. Without any upward thrust there is nothing to
 * calculate with, so the lightest suggested thrusters stand in for the missing ones.
 * A build without any thrusters may never fly, so nothing is made up for it: hovering
 * then only has the other blocks to supply.
 */
export function estimate(lines: Line[], catalog: Catalog, s: PlanSettings): Estimate {
  if (grounded(lines, s)) {
    const still = lines.filter((l) => !l.entry.data.thruster)
    return { flight: flight(still, weight(still, s.cargoPct).loaded, s), lines: still }
  }
  const now = flight(lines, weight(lines, s.cargoPct).loaded, s)
  if (s.gravity <= 0 || now.hoverThrottle !== Infinity) return { flight: now, lines }
  const best = s.thrusterClasses
    .map((c) => recommend(c, lines, catalog, s))
    .filter((r) => !r.problem && r.picks.length)
    .sort((a, b) => a.addedMass - b.addedMass)[0]
  if (!best) return { flight: now, lines }
  const all = [...lines, ...best.picks.map((p) => ({ block: { slug: p.entry.slug, count: p.count, dirs: p.dirs }, entry: p.entry }))]
  return { flight: flight(all, weight(all, s.cargoPct).loaded, s), lines: all, assumed: best }
}

export interface StorageOption {
  entry: Entry
  count: number
  addedMass: number
  /** True when output, not capacity, decides the number. */
  limitedByOutput: boolean
}

/**
 * How many more of each battery or tank reach the target time: hovering, or in
 * space with the main thrusters at full power. A ship that uses both resources needs
 * enough of each, unless one kind of thruster can go on alone for long enough.
 */
export function storageOptions(resource: Resource, lines: Line[], catalog: Catalog, s: PlanSettings): StorageOption[] {
  const mode = s.gravity > 0 ? 'hover' : 'cruise'
  // A ship that is too heavy anyway is calculated at full lift.
  const mustHover = flight(lines, weight(lines, s.cargoPct).loaded, s).canHover
  const out: StorageOption[] = []
  for (const entry of catalog.values()) {
    const st = entry.data.storage
    if (entry.kind !== 'block' || st?.resource !== resource || !(st.capacity > 0)) continue
    const output = entry.data.flows?.find((f) => f.resource === resource)?.maxOut ?? 0
    const enough = (n: number) => {
      const all = n > 0 ? [...lines, { block: { slug: entry.slug, count: n }, entry }] : lines
      const f = flight(all, weight(all, s.cargoPct).loaded, s)
      const u = f.supplies.find((x) => x.resource === resource)![mode]
      const whole = f.lasts[mode].seconds >= s.targetMinutes * 60 && !f.lasts[mode].overload
      return {
        time: whole || u.steady >= s.targetMinutes * 60,
        output: whole || !u.overload,
        fits: !mustHover || f.canHover,
      }
    }
    // Extra storage is extra weight, so past some point more does not help.
    let n = 0
    let ok = enough(0)
    let step = 1
    while (!(ok.time && ok.output) && ok.fits && n < 20000) {
      n += step
      step = Math.max(1, Math.ceil(n / 4))
      ok = enough(n)
    }
    if (!(ok.time && ok.output && ok.fits)) continue
    let lo = 0
    let hi = n
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const m = enough(mid)
      if (m.time && m.output) hi = mid
      else lo = mid + 1
    }
    const before = lo > 0 ? enough(lo - 1) : undefined
    out.push({ entry, count: lo, addedMass: lo * unitMass(entry), limitedByOutput: !!before && before.time && output > 0 })
  }
  return out.sort((a, b) => (a.entry.data.sizeM ?? 0) - (b.entry.data.sizeM ?? 0))
}

// --- better sizes ---

/** What the ship is like with one set of thrusters, batteries or tanks. */
export interface Outcome {
  /** Of the blocks in question. */
  count: number
  mass: number
  /** N in the direction that gains least, kWh or litres. */
  strength: number
  /** The whole ship without cargo. */
  empty: number
  /** Heaviest total that can hover. Undefined in space or without upward thrust. */
  lift?: number
  /** Undefined without upward thrust in gravity. */
  hover?: number
  flight?: number
  /** Seconds to recharge at a base. Only for batteries. */
  recharge?: number
}
export interface Upgrade {
  /** A thruster type or a resource. */
  group: string
  /** `lighter` is at least as strong for less weight, `stronger` as light with more to give. */
  goal: 'lighter' | 'stronger'
  removed: { entry: Entry; count: number }[]
  picks: Pick[]
  now: Outcome
  then: Outcome
}

/** A change has to gain this share of what it replaces to be worth rebuilding. */
const WORTH = 0.1
/** Blocks that make up less than this share of the ship are not worth a thought. */
const MATTERS = 0.01

/**
 * Other sizes of the same thrusters, batteries or tanks that would do better, usually a few
 * large ones for many small ones. Thrust in every direction and storage never shrink, the
 * blocks never get heavier or more, and nothing becomes too weak for what the ship draws.
 */
export function upgrades(kind: 'thrusters' | 'storage', lines: Line[], catalog: Catalog, s: PlanSettings): Upgrade[] {
  const ofThrusters = kind === 'thrusters'
  const groupOf = (e: Entry) => (ofThrusters ? e.data.thruster?.class : RESOURCES.find((r) => r === e.data.storage?.resource))
  // Thrusters that do nothing here, like ion ones in an atmosphere, count with their rating.
  const strength = (e: Entry) => (ofThrusters ? e.data.thruster!.thrustN * (efficiency(e.data.thruster!, s.atmosphere) || 1) : e.data.storage!.capacity)
  const used = (b: PlanBlock) => (ofThrusters ? assigned(b) : b.count)
  const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0)

  const before = flight(lines, weight(lines, s.cargoPct).loaded, s)
  const empty = weight(lines, 0).empty
  const out: Upgrade[] = []
  for (const group of new Set(lines.map((l) => groupOf(l.entry)))) {
    if (!group) continue
    const members = lines.filter((l) => groupOf(l.entry) === group && used(l.block) > 0)
    // Without a weight there is nothing to compare.
    if (!members.length || members.some((l) => !(l.entry.data.mass > 0))) continue
    const options = [...catalog.values()]
      .filter((e) => e.kind === 'block' && groupOf(e) === group && e.data.mass > 0 && (!ofThrusters || fitsChoice(e, s)))
      .map((entry) => ({ entry, thrust: strength(entry), cost: unitMass(entry) + PLACING_KG }))
    const needs = (ofThrusters ? DIRECTIONS : [undefined])
      .map((dir) => ({ dir, need: sum(members, (l) => (dir ? (l.block.dirs?.[dir] ?? 0) : l.block.count) * strength(l.entry)) }))
      .filter((x) => x.need > 0)
    const removed = members.map((l) => ({ entry: l.entry, count: used(l.block) }))
    const rest = lines.flatMap((l) => {
      if (!members.includes(l)) return [l]
      const count = l.block.count - used(l.block)
      return count > 0 ? [{ block: { slug: l.block.slug, count, dirs: {} }, entry: l.entry }] : []
    })
    const outcome = (all: Line[], f: Flight, list: { entry: Entry; count: number }[], share: number): Outcome => {
      const up = thrustByDirection(all, 0, s)[0].thrust
      const flies = s.gravity <= 0 || up > 0
      return {
        count: sum(list, (x) => x.count),
        mass: sum(list, (x) => x.count * unitMass(x.entry)),
        strength: Math.min(...needs.map((x) => x.need)) * share,
        empty: weight(all, 0).empty,
        lift: up > 0 ? maxLoad(up, 0, s)?.hoverMass : undefined,
        hover: flies ? f.hoverSeconds : undefined,
        flight: flies && f.mainDir ? f.flightSeconds : undefined,
        recharge: group === 'Electricity' ? recharge(all, f.supplies[0])?.fastest : undefined,
      }
    }
    const now = outcome(lines, before, removed, 1)
    const cost = (o: Outcome) => o.mass + PLACING_KG * o.count
    if (cost(now) < MATTERS * empty) continue

    /** The cheapest blocks that are this many times as strong, if they are no step back. */
    const attempt = (times: number): Omit<Upgrade, 'goal'> | undefined => {
      const picks = new Map<string, Pick>()
      let share = Infinity
      for (const { dir, need } of needs) {
        const mix = cheapestMix(options, need * times)
        if (!mix) return undefined
        share = Math.min(share, sum([...mix], ([o, n]) => o.thrust * n) / need)
        for (const [{ entry }, n] of mix) {
          const p = picks.get(entry.slug) ?? { entry, dirs: {}, count: 0 }
          if (dir) p.dirs[dir] = n
          p.count += n
          picks.set(entry.slug, p)
        }
      }
      const list = [...picks.values()].sort((a, b) => (b.entry.data.sizeM ?? 0) - (a.entry.data.sizeM ?? 0))
      if (sum(list, (p) => p.count) > now.count || sum(list, (p) => p.count * unitMass(p.entry)) > now.mass) return undefined
      const all = [...rest, ...list.map((p) => ({ block: { slug: p.entry.slug, count: p.count, dirs: p.dirs }, entry: p.entry }))]
      const f = flight(all, weight(all, s.cargoPct).loaded, s)
      const overloaded = f.supplies.some((x, i) => (['hover', 'cruise', 'lift', 'peak'] as const).some((m) => x[m].overload && !before.supplies[i][m].overload))
      // Stronger thrusters empty the batteries sooner at full power. That is what they are for, hovering is not.
      const shorter = (ofThrusters ? (['hover'] as const) : (['hover', 'cruise', 'lift'] as const)).some((m) => f.lasts[m].seconds < before.lasts[m].seconds * 0.98)
      return overloaded || shorter ? undefined : { group, removed, picks: list, now, then: outcome(all, f, list, share) }
    }
    let lighter: Omit<Upgrade, 'goal'> | undefined
    let stronger: Omit<Upgrade, 'goal'> | undefined
    // Large blocks come in large steps, so a set for a bit more can work where a smaller one does not.
    for (let times = 1; times < 8; times *= 1.04) {
      const a = attempt(times)
      if (!a) continue
      if (!lighter || cost(a.then) < cost(lighter.then)) lighter = a
      if (a.then.strength > (stronger?.then.strength ?? now.strength)) stronger = a
    }
    if (lighter && cost(lighter.then) <= cost(now) * (1 - WORTH)) out.push({ ...lighter, goal: 'lighter' })
    const same = lighter && stronger && lighter.then.mass === stronger.then.mass && lighter.then.strength === stronger.then.strength
    if (stronger && !(same && out.at(-1)?.group === group) && stronger.then.strength >= now.strength * (1 + WORTH)) out.push({ ...stronger, goal: 'stronger' })
  }
  return out
}

/** Swaps the blocks of an upgrade in a block list. Thrusters without a direction stay. */
export function applyUpgrade(blocks: PlanBlock[], u: Upgrade): PlanBlock[] {
  const gone = new Map(u.removed.map((r) => [r.entry.slug, r.count]))
  const rest = blocks.flatMap((b) => {
    if (!gone.has(b.slug)) return [b]
    const count = b.count - gone.get(b.slug)!
    return count > 0 ? [{ slug: b.slug, count, dirs: {} }] : []
  })
  return applyPicks(rest, u.picks)
}
