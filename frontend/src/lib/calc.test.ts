import { describe, expect, test } from 'bun:test'
import {
  G, applyPicks, applyUpgrade, assigned, build, byProducer, cargoShare, cheapestMix, defaultSettings, efficiency, endurance, estimate, firstParts, flight, idleThrusters, isGenerator, maxLoad, mismatched, motion, normalizePlan, parts, partsToTake,
  rawMaterials, fuels, recharge, recommend, removeOne, powerUsers, resolve, revert, sameThrusters, setDirection, storageOptions, switchThrusters, takeBack, thrustByDirection, tilts, unitMass, upgrades, weight, type Line,
} from './calc.ts'
import { fromUnit, splitSize, toUnit } from './format.ts'
import type { Catalog, Entry, EntryData, PlanBlock, PlanData, PlanSettings } from './types.ts'

const make = (slug: string, data: Partial<EntryData>, kind: 'block' | 'item' = 'block'): Entry => ({
  slug, kind, name: slug, category: slug, hasIcon: false, origin: 'wiki', data: { mass: 0, ...data },
})
const thruster = (slug: string, cls: string, sizeM: number, mass: number, thrustN: number, consumption: number) =>
  make(slug, {
    mass, sizeM,
    thruster: {
      class: cls, thrustN, consumption, resource: cls === 'Hydrogen' ? 'Hydrogen' : 'Electricity',
      effSpace: cls === 'Atmospheric' ? 0 : 1, effAtmo: cls === 'Ion' ? 0 : 1,
    },
  })

const catalog: Catalog = new Map(
  [
    make('hull', { mass: 1000, components: [{ item: 'plate', name: 'Plate', critical: 4, optional: 3 }] }),
    make('cargo', { mass: 500, inventoryKg: 2000, isCargo: true, components: [{ item: 'plate', name: 'Plate', critical: 2, optional: 0 }, { item: 'motor', name: 'Motor', critical: 1, optional: 0 }] }),
    make('refinery', { mass: 100, inventoryKg: 9999, flows: [{ resource: 'Electricity', maxIn: 50, maxOut: 0 }] }),
    make('battery', { mass: 100, storage: { resource: 'Electricity', capacity: 100, slots: 2, slotMass: 25 }, flows: [{ resource: 'Electricity', maxIn: 500, maxOut: 500 }] }),
    make('reactor', { mass: 100, flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 1000 }] }),
    make('solar panel', { mass: 10, flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 100 }] }),
    make('tank', { mass: 100, storage: { resource: 'Hydrogen', capacity: 3600 }, flows: [{ resource: 'Hydrogen', maxIn: 100, maxOut: 100 }] }),
    thruster('atmo-s', 'Atmospheric', 1, 10, 10_000, 10),
    thruster('atmo-l', 'Atmospheric', 5, 100, 200_000, 100),
    thruster('hydro-l', 'Hydrogen', 2.5, 100, 200_000, 4),
    thruster('ion-s', 'Ion', 1, 10, 5_000, 10),
    make('plate', { mass: 20, recipes: [{ location: 'x', seconds: 1, inputs: [{ item: 'iron', name: 'Iron', amount: 21 }] }] }, 'item'),
    make('motor', { mass: 5, recipes: [{ location: 'x', seconds: 1, inputs: [{ item: 'plate', name: 'Plate', amount: 2 }, { item: 'copper', name: 'Copper', amount: 3 }] }] }, 'item'),
    make('iron', { mass: 1 }, 'item'),
  ].map((e) => [e.slug, e]),
)

const linesOf = (...blocks: PlanBlock[]) => resolve({ blocks, have: {}, fuel: {}, settings: defaultSettings() } as PlanData, catalog).lines
const settings = (s: Partial<PlanSettings> = {}): PlanSettings => ({ ...defaultSettings(), marginPct: 0, otherLoadPct: 0, ...s })
const up = (slug: string, n: number): PlanBlock => ({ slug, count: n, dirs: { up: n } })

describe('weight', () => {
  test('adds blocks, power cells and only real cargo', () => {
    const w = weight(linesOf({ slug: 'hull', count: 2 }, { slug: 'cargo', count: 3 }, { slug: 'battery', count: 1 }, { slug: 'refinery', count: 1 }), 50)
    expect(w).toMatchObject({ empty: 2000 + 1500 + 150 + 100, cargoCapacity: 6000, loaded: 3750 + 3000, full: 9750 })
  })
  test('unknown blocks are reported, not dropped silently', () => {
    expect(resolve({ blocks: [{ slug: 'nope', count: 1 }], have: {}, fuel: {}, settings: defaultSettings() }, catalog).missing).toHaveLength(1)
  })
})

describe('parts', () => {
  const lines = linesOf({ slug: 'hull', count: 2 }, { slug: 'cargo', count: 1 })
  test('sums components with and without optional parts', () => {
    expect(parts(lines, {}, true, catalog).map((p) => [p.slug, p.need])).toEqual([['plate', 16], ['motor', 1]])
    expect(parts(lines, {}, false, catalog)[0].need).toBe(10)
  })
  test('parts to take along come from what is not in a block yet', () => {
    // Built: one hull with 7 plates. 9 were collected, so 2 are left.
    const plan = { have: { plate: 9 }, built: { hull: 1 } }
    const next = partsToTake(lines, plan, { hull: 5, cargo: 1 }, true, catalog)
    expect(next.lines.map((l) => [l.entry.slug, l.block.count])).toEqual([['hull', 1], ['cargo', 1]])
    expect(next.parts).toMatchObject([{ slug: 'plate', need: 9, have: 2, missing: 7 }, { slug: 'motor', need: 1, have: 0, missing: 1 }])
  })
  test('what is built counts as collected, and can be taken back', () => {
    const plan = { have: { plate: 9 }, built: { hull: 1 } }
    const after = build(lines, plan, { hull: 5, cargo: 1 }, true, catalog)
    expect(after).toEqual({ built: { hull: 2, cargo: 1 }, have: { plate: 16, motor: 1 } })
    expect(partsToTake(lines, after, { hull: 1 }, true, catalog).parts).toEqual([])
    // Someone entered a second motor meanwhile. That stays.
    expect(revert({ ...after.have, motor: 2 }, plan.have, after.have)).toEqual({ plate: 9, motor: 2 })
    // More than needed is not lost.
    expect(build(lines, { have: { plate: 50 }, built: {} }, { hull: 1 }, true, catalog).have.plate).toBe(50)
  })
  test('tracks what is already there and ignores surplus', () => {
    const [plate, motor] = parts(lines, { plate: 6, motor: 99 }, true, catalog)
    expect([plate.missing, motor.have, motor.missing, plate.mass]).toEqual([10, 1, 0, 320])
  })
  test('first part: entered ones win, otherwise the top of the list is a guess', () => {
    const own: Catalog = new Map(catalog).set('cargo', make('cargo', { ...catalog.get('cargo')!.data, first: { item: 'motor', count: 2 } }))
    const l = resolve({ blocks: [{ slug: 'hull', count: 2 }, { slug: 'cargo', count: 3 }, { slug: 'battery', count: 1 }], have: {}, fuel: {}, settings: defaultSettings() }, own).lines
    expect(firstParts(l, own).map((f) => [f.entry.slug, f.name, f.count, f.blocks, f.guessed])).toEqual([['hull', 'plate', 1, 2, true], ['cargo', 'motor', 2, 3, false]])
  })
  test('breaks missing parts down to raw materials', () => {
    const raw = Object.fromEntries(rawMaterials(parts(lines, { plate: 6 }, true, catalog), catalog).map((r) => [r.slug, r.amount]))
    expect(raw).toEqual({ iron: 10 * 21 + 2 * 21, copper: 3 })
  })
  test('groups parts by where they can be made, unknown ones last', () => {
    const at = (slug: string, ...places: string[]) => make(slug, { recipes: places.map((location) => ({ location, seconds: 1, inputs: [] })) }, 'item')
    const own: Catalog = new Map([
      make('Smelter_2.5_m', { sizeM: 2.5 }), make('Assembler_5_m', { sizeM: 5 }),
      at('module', 'Assembler 5 m'), at('wire', 'Smelter 2.5 m'), at('tube', 'Smelter 2.5 m', 'Backpack Building'), at('glass', 'Backpack Building', 'Smelter 2.5 m'), at('odd'),
    ].map((e) => [e.slug, e]))
    const list = ['odd', 'module', 'wire', 'tube', 'gone', 'glass'].map((slug) => ({ slug, name: slug, need: 1, have: 0, missing: 1, mass: 0 }))
    expect(byProducer(list, own).map((g) => [g.places, g.parts.map((p) => p.slug)])).toEqual([
      [['Backpack Building', 'Smelter 2.5 m'], ['tube', 'glass']],
      [['Smelter 2.5 m'], ['wire']],
      [['Assembler 5 m'], ['module']],
      [[], ['odd', 'gone']],
    ])
  })
  test('survives recipes that refer to each other', () => {
    const loop: Catalog = new Map([
      ['a', make('a', { recipes: [{ location: '', seconds: 0, inputs: [{ item: 'b', name: 'b', amount: 1 }] }] }, 'item')],
      ['b', make('b', { recipes: [{ location: '', seconds: 0, inputs: [{ item: 'a', name: 'a', amount: 1 }] }] }, 'item')],
    ])
    expect(rawMaterials([{ slug: 'a', name: 'a', need: 1, have: 0, missing: 1, mass: 0 }], loop)).toHaveLength(1)
  })
  test('survives recipes made to branch endlessly', () => {
    const slugs = Array.from({ length: 13 }, (_, i) => `s${i}`)
    const inputs = slugs.map((s) => ({ item: s, name: s, amount: 1 }))
    const web: Catalog = new Map(slugs.map((s) => [s, make(s, { recipes: [{ location: '', seconds: 0, inputs }] }, 'item')]))
    const start = performance.now()
    rawMaterials([{ slug: 's0', name: 's0', need: 1, have: 0, missing: 1, mass: 0 }], web)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('thrust', () => {
  test('efficiency follows the atmosphere', () => {
    const a = catalog.get('atmo-s')!.data.thruster!
    const i = catalog.get('ion-s')!.data.thruster!
    const h = catalog.get('hydro-l')!.data.thruster!
    expect([1, 0.8, 0.5, 0.2, 0].map((d) => +efficiency(a, d).toFixed(6))).toEqual([1, 1, 0.5, 0, 0])
    expect([1, 0.8, 0.5, 0.2, 0].map((d) => +efficiency(i, d).toFixed(6))).toEqual([0, 0, 0.5, 1, 1])
    expect(efficiency(h, 0.3)).toBe(1)
  })
  test('counts only assigned thrusters per direction', () => {
    const t = thrustByDirection(linesOf({ slug: 'atmo-s', count: 5, dirs: { up: 3, left: 1 } }), 1000, settings())
    expect(t.find((d) => d.dir === 'up')).toMatchObject({ thrust: 30_000, count: 3, required: 1000 * G })
    expect(t.find((d) => d.dir === 'left')!.thrust).toBe(10_000)
    expect(t.find((d) => d.dir === 'down')!.thrust).toBe(0)
  })
  test('giving a direction uses up loose thrusters first', () => {
    const b: PlanBlock = { slug: 'atmo-s', count: 5, dirs: { up: 2 } }
    expect(setDirection(b, 'left', 2)).toMatchObject({ count: 5, dirs: { up: 2, left: 2 } })
    expect(setDirection(b, 'left', 4)).toMatchObject({ count: 6 })
    expect(setDirection(b, 'up', 1)).toMatchObject({ count: 4, dirs: { up: 1 } })
  })
  test('taking one away starts with loose thrusters, then those pushing up', () => {
    let b: PlanBlock = { slug: 'atmo-s', count: 4, dirs: { up: 1, left: 2 } }
    const seen = []
    while (b.count) seen.push([(b = removeOne(b)).count, b.dirs?.up, b.dirs?.left])
    expect(seen).toEqual([[3, 1, 2], [2, 0, 2], [1, 0, 1], [0, 0, 0]])
    expect(removeOne({ slug: 'hull', count: 2 })).toEqual({ slug: 'hull', count: 1 })
  })
  test('maximum load shrinks with the margin and can be negative', () => {
    const l = maxLoad(10_000 * G, 4000, settings({ marginPct: 25 }))!
    expect(l.hoverMass).toBeCloseTo(10_000)
    expect(l.hoverCargo).toBeCloseTo(6000)
    expect(l.safeCargo).toBeCloseTo(4000)
    expect(maxLoad(1000 * G, 4000, settings())!.hoverCargo).toBeCloseTo(-3000)
    expect(maxLoad(1000, 4000, settings({ gravity: 0 }))).toBeUndefined()
  })
  test('mix is the cheapest one: matches brute force', () => {
    const opts = [
      { entry: catalog.get('hull')!, thrust: 100, cost: 11 },
      { entry: catalog.get('hull')!, thrust: 30, cost: 3 },
      { entry: catalog.get('hull')!, thrust: 7, cost: 1 },
    ]
    for (let need = 1; need < 700; need += 13) {
      let best = Infinity
      for (let a = 0; a <= 7; a++) for (let b = 0; b <= 24; b++) {
        const c = Math.max(0, Math.ceil((need - a * 100 - b * 30) / 7))
        best = Math.min(best, a * 11 + b * 3 + c)
      }
      const mix = cheapestMix(opts, need)!
      const thrust = [...mix].reduce((n, [o, k]) => n + o.thrust * k, 0)
      const cost = [...mix].reduce((n, [o, k]) => n + o.cost * k, 0)
      expect(thrust).toBeGreaterThanOrEqual(need)
      expect(cost).toBe(best)
    }
  })
})

describe('movement', () => {
  const at = (dirs: PlanBlock['dirs'], mass: number, o: Partial<PlanSettings> = {}) => {
    const s = settings({ topSpeed: 100, ...o })
    return { s, mass, dirs: thrustByDirection(linesOf({ slug: 'atmo-s', count: 0, dirs }), mass, s) }
  }
  test('matches a step by step simulation in every direction', () => {
    const { s, mass, dirs } = at({ up: 4, down: 1, forward: 2, backward: 1 }, 2000)
    const push: Record<string, [number, number, number]> = { // thrust that way, thrust against it, gravity against it
      up: [40_000, 10_000, G], down: [10_000, 40_000, -G], forward: [20_000, 10_000, 0], backward: [10_000, 20_000, 0],
    }
    for (const m of motion(dirs, mass, s)) {
      const p = push[m.dir]
      if (!p) { // no thrusters left or right
        expect([m.toTopSpeed, m.toStop]).toEqual([undefined, undefined])
        continue
      }
      const run = (a: number) => {
        let [t, x, v] = [0, 0, 0]
        for (const dt = 1e-3; v < 100; t += dt) x += (v += a * dt) * dt
        return [t, x]
      }
      const [t1, x1] = run(p[0] / mass - p[2])
      const [t2, x2] = run(p[1] / mass + p[2])
      expect(Math.abs(m.toTopSpeed! / t1 - 1)).toBeLessThan(0.002)
      expect(Math.abs(m.toTopSpeedM! / x1 - 1)).toBeLessThan(0.002)
      expect(Math.abs(m.toStop! / t2 - 1)).toBeLessThan(0.002)
      expect(Math.abs(m.toStopM! / x2 - 1)).toBeLessThan(0.002)
    }
  })
  test('a ship that is too heavy cannot climb or stop a fall', () => {
    const { s, mass, dirs } = at({ up: 1 }, 5000)
    const [upward, down] = motion(dirs, mass, s)
    expect(upward.toTopSpeed).toBeUndefined()
    expect(down.toStop).toBeUndefined()
    expect(tilts(dirs, mass, s)).toBeUndefined()
  })
  test('largest lean angles match a force balance', () => {
    const cases: [PlanBlock['dirs'], number][] = [
      [{ up: 3 }, 1000], [{ up: 3, forward: 1 }, 2000], [{ up: 2, right: 1, left: 2, backward: 5 }, 1000],
      [{ up: 2, down: 1, forward: 3 }, 1500], [{ up: 2, down: 2, right: 2 }, 1000],
    ]
    for (const [d, mass] of cases) {
      const { s, dirs } = at(d, mass)
      const n = (x: keyof NonNullable<PlanBlock['dirs']>) => (d![x] ?? 0) * 10_000
      for (const t of tilts(dirs, mass, s)!) {
        const w = mass * G
        // Lean until the thrusters can no longer cancel gravity completely, or no longer carry the weight.
        const limit = (fails: (rad: number) => boolean) => {
          let a = 0
          while (a < 180 && !fails(((a + 0.01) * Math.PI) / 180)) a += 0.01
          return a
        }
        const hold = limit((r) => w * Math.sin(r) > n(t.against) || w * Math.cos(r) > n('up') || -w * Math.cos(r) > n('down'))
        const height = limit((r) => Math.max(0, Math.cos(r)) * n('up') + Math.sin(r) * n(t.against) + Math.max(0, -Math.cos(r)) * n('down') < w)
        expect(Math.abs(t.hold - hold)).toBeLessThan(0.05)
        expect(Math.abs(t.height - height)).toBeLessThan(0.05)
      }
    }
  })
})

describe('switching thrusters', () => {
  const blocks: PlanBlock[] = [{ slug: 'hull', count: 20 }, { slug: 'atmo-l', count: 5, dirs: { up: 2, left: 1 } }]
  const lines = linesOf(...blocks)
  test('replaces big ones by small ones and keeps the other directions', () => {
    const s = settings({ sizePref: 'small', marginPct: 20 })
    expect(mismatched(lines, s)).toBe(true)
    expect(mismatched(lines, settings())).toBe(false)
    expect(recommend('Atmospheric', lines, catalog, s).picks).toHaveLength(0) // nothing is missing
    const r = recommend('Atmospheric', lines, catalog, s, true)
    expect(r.removed).toMatchObject([{ count: 3 }])
    const next = switchThrusters(lines, blocks, r.picks)
    // Two of the five had no direction. They stay.
    expect(next.find((b) => b.slug === 'atmo-l')).toEqual({ slug: 'atmo-l', count: 2, dirs: {} })
    const after = linesOf(...next)
    const w = weight(after, s.cargoPct)
    const dirs = thrustByDirection(after, w.loaded, s)
    expect(dirs[0].thrust).toBeGreaterThanOrEqual(dirs[0].required)
    expect(dirs.find((d) => d.dir === 'left')!.thrust).toBeGreaterThanOrEqual(200_000)
    expect(w.empty - weight(lines, 0).empty).toBeCloseTo(r.massChange)
    expect(sameThrusters(recommend('Atmospheric', after, catalog, s, true), after)).toBe(true)
  })
  test('switches the type, also when the old one does nothing here', () => {
    const ion = linesOf({ slug: 'hull', count: 2 }, { slug: 'ion-s', count: 5, dirs: { up: 3, forward: 2 } })
    const r = recommend('Hydrogen', ion, catalog, settings(), true)
    expect(r.picks[0].dirs).toEqual({ up: 1, forward: 1 })
    expect(assigned({ slug: '', count: 0, dirs: r.picks[0].dirs })).toBe(2)
  })
})

describe('recommendation', () => {
  const lines = linesOf({ slug: 'hull', count: 50 }, { slug: 'cargo', count: 4 })
  const check = (s: PlanSettings, cls: string) => {
    const r = recommend(cls, lines, catalog, s)
    expect(r.problem).toBeUndefined()
    const plan = { blocks: applyPicks([{ slug: 'hull', count: 50 }, { slug: 'cargo', count: 4 }], r.picks), have: {}, fuel: {}, settings: s }
    const after = resolve(plan, catalog).lines
    const dirs = thrustByDirection(after, weight(after, s.cargoPct).loaded, s)
    for (const d of dirs) if (d.dir === 'up' || s.allDirections) expect(d.thrust).toBeGreaterThanOrEqual(d.required - 1e-3)
    // Nothing is left to add once it has been applied.
    expect(recommend(cls, after, catalog, s).picks).toHaveLength(0)
    return r
  }
  test('lifts the ship including the new thrusters', () => void check(settings({ marginPct: 20 }), 'Atmospheric'))
  test('covers all directions', () => void check(settings({ allDirections: true }), 'Hydrogen'))
  test('works in space', () => void check(settings({ gravity: 0, atmosphere: 0, allDirections: true }), 'Ion'))
  test('prefers a few thrusters over many slightly lighter ones', () => {
    // The game's atmospheric 1 m and 2 m: the small one lifts a little more per kg.
    const thruster = (slug: string, sizeM: number, mass: number, thrustN: number): [string, Entry] => [slug, {
      slug, kind: 'block', name: slug, category: '', hasIcon: false, origin: 'wiki',
      data: { mass, sizeM, thruster: { class: 'Atmospheric', thrustN, effSpace: 0, effAtmo: 1, resource: 'Electricity', consumption: 1 } },
    }]
    const two: Catalog = new Map([...catalog].filter(([, e]) => !e.data.thruster).concat([thruster('1m', 1, 58, 40_000), thruster('2m', 2, 464, 287_136)]))
    const picks = recommend('Atmospheric', linesOf({ slug: 'cargo', count: 400 }), two, settings({ sizePref: 'small' })).picks
    expect(picks[0].entry.slug).toBe('2m')
    expect(picks.find((p) => p.entry.slug === '1m')?.count ?? 0).toBeLessThan(8)
  })
  test('respects the size choice', () => {
    expect(check(settings({ sizePref: 'small' }), 'Atmospheric').picks.map((p) => p.entry.slug)).toEqual(['atmo-s'])
    expect(check(settings({ sizePref: 'large' }), 'Atmospheric').picks.map((p) => p.entry.slug)).toEqual(['atmo-l'])
  })
  test('says why a type does not work', () => {
    expect(recommend('Ion', lines, catalog, settings()).problem).toContain('atmosphere')
    expect(recommend('Atmospheric', lines, catalog, settings({ gravity: 0, atmosphere: 0 })).problem).toContain('without')
    expect(recommend('Atmospheric', lines, catalog, settings({ gravity: 200 })).problem).toBeDefined()
  })
})

describe('flight time', () => {
  test('hovering uses only the throttle it needs', () => {
    // 1000 kg hull + 150 kg battery + 2 × 10 kg thrusters on 20 kN of lift.
    const lines = linesOf({ slug: 'hull', count: 1 }, { slug: 'battery', count: 1 }, up('atmo-s', 2))
    const f = flight(lines, 1170, settings())
    const throttle = (1170 * G) / 20_000
    expect(f.hoverThrottle).toBeCloseTo(throttle)
    expect(f.hoverSeconds!).toBeCloseTo((100 * 3600) / (20 * throttle))
    expect(f.liftSeconds!).toBeCloseTo((100 * 3600) / 20)
  })
  test('too heavy: the times are those at full lift', () => {
    const f = flight(linesOf({ slug: 'battery', count: 1 }, up('atmo-s', 1)), 5000, settings())
    expect(f.canHover).toBe(false)
    expect(f.hoverSeconds).toBeCloseTo((100 * 3600) / 10)
    expect(f.flightSeconds).toBe(f.hoverSeconds)
  })
  test('flying adds the forward thrusters at full power to hovering', () => {
    const f = flight(linesOf({ slug: 'battery', count: 1 }, { slug: 'atmo-s', count: 6, dirs: { up: 2, forward: 1, left: 3 } }), 1000, settings())
    expect(f.mainDir).toBe('forward')
    expect(f.flightSeconds).toBeCloseTo((100 * 3600) / (20 * ((1000 * G) / 20_000) + 10))
    const space = flight(linesOf({ slug: 'battery', count: 1 }, up('ion-s', 3)), 1000, settings({ gravity: 0, atmosphere: 0 }))
    expect([space.hoverSeconds, space.mainDir, space.flightSeconds]).toEqual([Infinity, 'up', (100 * 3600) / 30])
  })
  test('the most that is used: one direction per axis, never two against each other', () => {
    const lines = linesOf({ slug: 'battery', count: 1 }, { slug: 'refinery', count: 1 }, { slug: 'atmo-s', count: 20, dirs: { up: 5, down: 1, forward: 2, backward: 4, left: 3 } })
    const e = flight(lines, 1000, settings({ otherLoadPct: 100 })).supplies[0]
    expect(e.peak.draw).toBe(50 + (5 + 4 + 3) * 10) // Five thrusters have no direction and do not fire.
    expect(e.peak.draw).toBeGreaterThanOrEqual(Math.max(e.lift.draw, e.cruise.draw))
  })
  test('without upward thrusters the suggested ones stand in', () => {
    const lines = linesOf({ slug: 'hull', count: 1 }, { slug: 'battery', count: 1 }, { slug: 'atmo-s', count: 1, dirs: { forward: 1 } })
    const e = estimate(lines, catalog, settings())
    expect(e.assumed!.picks.length).toBeGreaterThan(0)
    expect(e.flight.canHover).toBe(true)
    expect(e.flight.hoverSeconds).toBeGreaterThan(60)
    expect(estimate(linesOf(up('atmo-s', 1), { slug: 'hull', count: 9 }), catalog, settings()).assumed).toBeUndefined()
    expect(estimate(lines, catalog, settings({ thrusterClasses: ['Ion'] })).assumed).toBeUndefined()
  })
  test('without any thrusters only the other blocks use power', () => {
    const lines = linesOf({ slug: 'hull', count: 1 }, { slug: 'battery', count: 1 }, { slug: 'refinery', count: 2 })
    const e = estimate(lines, catalog, settings({ otherLoadPct: 100 }))
    expect(e.assumed).toBeUndefined()
    // 100 kWh for 2 refineries of 50 kW.
    for (const m of ['hover', 'cruise', 'lift', 'peak'] as const) expect(e.flight.supplies[0][m]).toMatchObject({ draw: 100, seconds: 3600 })
  })
  test('thrusters on a stationary build use nothing', () => {
    const lines = linesOf(up('atmo-l', 4), up('hydro-l', 1), { slug: 'battery', count: 1 }, { slug: 'refinery', count: 2 })
    const f = estimate(lines, catalog, settings({ otherLoadPct: 100, stationary: true })).flight
    expect(f.supplies[0].peak.draw).toBe(100)
    expect(f.supplies[1].peak.draw).toBe(0)
    expect(estimate(lines, catalog, settings({ otherLoadPct: 100 })).flight.supplies[0].peak.draw).toBe(500)
  })
  test('hydrogen runs from tanks', () => {
    const f = flight(linesOf({ slug: 'tank', count: 2 }, up('hydro-l', 1)), 1000, settings())
    expect(f.liftSeconds).toBe(7200 / 4)
  })
  test('a hydrogen ship lasts as long as its hydrogen, however much sun it has', () => {
    const f = flight(linesOf({ slug: 'tank', count: 1 }, { slug: 'solar panel', count: 1 }, { slug: 'refinery', count: 1 }, up('hydro-l', 1)), 10_000, settings({ otherLoadPct: 100 }))
    expect(f.supplies[0].hover.seconds).toBe(Infinity)
    expect(f.hoverSeconds).toBeCloseTo(3600 / (4 * ((10_000 * G) / 200_000)))
    expect(f.lasts.hover).toMatchObject({ limit: 'Hydrogen', overload: false })
    expect(f.lasts.hover.outFirst).toBeUndefined()
    // Without electricity the other blocks stop, and with them the ship.
    const dark = flight(linesOf({ slug: 'tank', count: 1 }, { slug: 'refinery', count: 1 }, up('hydro-l', 1)), 10_000, settings({ otherLoadPct: 100 }))
    expect(dark.lasts.hover).toMatchObject({ seconds: 0, limit: 'Electricity' })
  })
  test('mixed thrusters: matches a step by step simulation', () => {
    const rest = { mass: 10_000, battery: 1, tank: 1, atmo: 1, hydro: 1, forward: {} as { atmo?: number; hydro?: number }, sun: 0, refinery: 0 }
    const cases: Partial<typeof rest>[] = [
      {}, // hydrogen first, the electric thruster carries on
      { battery: 4 }, { tank: 6 }, // the hydrogen one carries on
      { mass: 30_000 }, // both are needed, so the first to run out ends it
      { mass: 50_000 }, // too heavy
      { refinery: 1 }, { refinery: 1, tank: 6 }, // without electricity the other blocks stop
      { sun: 1 }, { sun: 1, mass: 18_000 }, { sun: 1, refinery: 2, mass: 18_000 },
      { forward: { atmo: 1 } }, { forward: { hydro: 1 } }, { forward: { atmo: 1, hydro: 2 } },
      { battery: 0 }, { tank: 0 }, { battery: 0, refinery: 1 },
      { atmo: 3, hydro: 1, mass: 45_000 }, { atmo: 1, hydro: 3, mass: 45_000 },
    ]
    for (const c of cases) {
      const x = { ...rest, ...c }
      const lines = linesOf(
        { slug: 'battery', count: x.battery }, { slug: 'tank', count: x.tank }, { slug: 'solar panel', count: x.sun }, { slug: 'refinery', count: x.refinery },
        { slug: 'atmo-l', count: 9, dirs: { up: x.atmo, forward: x.forward.atmo ?? 0 } }, { slug: 'hydro-l', count: 9, dirs: { up: x.hydro, forward: x.forward.hydro ?? 0 } })
      const f = flight(lines, x.mass, settings({ otherLoadPct: 100 }))
      for (const mode of ['hover', 'cruise', 'lift'] as const) {
        const weightN = x.mass * G
        const heavy = weightN > (x.atmo + x.hydro) * 200_000
        const push = (x.forward.atmo ?? 0) + (x.forward.hydro ?? 0) > 0
        let [kj, l, t] = [x.battery * 100 * 3600, x.tank * 3600, 0]
        let [atmo, hydro] = [true, true]
        for (const dt = 1; t < 1e6; t += dt) {
          const thrust = ((atmo ? x.atmo : 0) + (hydro ? x.hydro : 0)) * 200_000
          if (!(atmo && hydro)) {
            const forward = (atmo ? x.forward.atmo ?? 0 : 0) + (hydro ? x.forward.hydro ?? 0 : 0)
            if (heavy || thrust < weightN || (mode === 'cruise' && !forward)) break
          }
          const throttle = mode === 'lift' ? 1 : Math.min(1, weightN / thrust)
          const main = mode === 'cruise' && push ? 1 : 0
          const kw = (atmo ? 100 * (x.atmo * throttle + (x.forward.atmo ?? 0) * main) : 0) + 50 * x.refinery - 100 * x.sun
          const lps = hydro ? 4 * (x.hydro * throttle + (x.forward.hydro ?? 0) * main) : 0
          if (kw > 0 && kj < kw * dt) {
            if (x.refinery || !atmo) break
            atmo = false
            t -= dt
            continue
          }
          if (lps > 0 && l < lps * dt) {
            if (!hydro) break
            hydro = false
            t -= dt
            continue
          }
          kj -= Math.max(0, kw) * dt
          l -= lps * dt
        }
        const got = f.lasts[mode].seconds
        const about = `${JSON.stringify(c)} ${mode}: ${got} and ${t}`
        if (t >= 1e6) expect(got, about).toBe(Infinity)
        else expect(Math.abs(got - t), about).toBeLessThan(5)
      }
    }
  })
  test('mixed thrusters: says what ran out first, and what more storage would do', () => {
    const lines = linesOf({ slug: 'battery', count: 1 }, { slug: 'tank', count: 1 }, up('atmo-l', 1), up('hydro-l', 1))
    const f = flight(lines, 10_000, settings())
    expect(f.lasts.hover).toMatchObject({ outFirst: 'Hydrogen', limit: 'Electricity' })
    expect(f.supplies[1].hover.seconds).toBeLessThan(f.supplies[0].hover.seconds)
    expect(f.supplies[0].hover.seconds).toBeLessThan(f.supplies[0].hover.steady) // Alone it has to work harder.

    // Too heavy for one kind alone, so each resource has to last. Adding both suggestions reaches the time.
    const heavy = [...linesOf({ slug: 'hull', count: 28 }), ...lines]
    const s = settings({ targetMinutes: 180 })
    const add = (['Electricity', 'Hydrogen'] as const).map((r) => storageOptions(r, heavy, catalog, s)[0])
    expect(add.every((o) => o.count > 0)).toBe(true)
    const all = [...heavy, ...add.map((o) => ({ block: { slug: o.entry.slug, count: o.count }, entry: o.entry }))]
    expect(flight(heavy, weight(heavy, 0).loaded, s).hoverSeconds).toBeLessThan(180 * 60)
    expect(flight(all, weight(all, 0).loaded, s).hoverSeconds).toBeGreaterThanOrEqual(180 * 60 * 0.98)
    // One kind alone holds out long enough: nothing to add, though the tank is soon empty.
    expect(storageOptions('Hydrogen', lines, catalog, settings({ targetMinutes: 60 }))[0].count).toBe(0)
  })
  test('ice feeds the hydrogen thrusters, then the tanks do, and it weighs something', () => {
    const own: Catalog = new Map(catalog)
    for (const e of [
      make('Ice', { mass: 1 }, 'item'),
      make('O2_H2_Generator_1.5_m', { mass: 500, inventoryKg: 8400, flows: [{ resource: 'Electricity', maxIn: 50, maxOut: 0 }, { resource: 'Hydrogen', maxIn: 0, maxOut: 100 }] }),
    ]) own.set(e.slug, e)
    const run = (blocks: PlanBlock[], ice: number) => {
      const r = resolve({ blocks, have: {}, fuel: { Ice: ice }, settings: settings() }, own)
      const all = [...r.lines, ...r.fuel]
      return { all, fuels: fuels(r.lines, own), f: flight(all, 10_000, settings({ otherLoadPct: 100 })) }
    }
    const makes = { slug: 'O2_H2_Generator_1.5_m', count: 1 }
    const tank = { slug: 'tank', count: 1 }
    const sun = { slug: 'solar panel', count: 1 }
    const a = run([makes, tank, sun, up('hydro-l', 1)], 8400)
    expect(a.fuels).toMatchObject([{ resource: 'Hydrogen', gives: 4, output: 100, room: 8400 }])
    expect(a.f.supplies[1]).toMatchObject({ generated: 100, fuel: 33_600 })
    // 4 L/s: 33,600 L from the ice, then 3,600 from the tank.
    expect(a.f.supplies[1].lift).toMatchObject({ seconds: 9300, generators: 8400, store: 900 })
    expect(a.f.liftSeconds).toBe(9300)
    expect(weight(a.all, 0).empty - weight(run([makes, tank, sun, up('hydro-l', 1)], 0).all, 0).empty).toBe(8400)
    // It works without a tank, but not without ice, a generator or electricity.
    expect(run([makes, sun, up('hydro-l', 1)], 100).f.liftSeconds).toBe(100)
    expect(run([makes, sun, up('hydro-l', 1)], 0).f.liftSeconds).toBe(0)
    expect(run([sun, up('hydro-l', 1)], 100).f.liftSeconds).toBe(0)
    expect(run([makes, up('hydro-l', 1)], 100).f.liftSeconds).toBe(0)
  })
  test('power for O2/H2 generators is told apart from that for other blocks', () => {
    const maker = make('O2_H2_Generator_1.5_m', { flows: [{ resource: 'Electricity', maxIn: 80, maxOut: 0 }, { resource: 'Hydrogen', maxIn: 0, maxOut: 100 }] })
    const idle = [...linesOf({ slug: 'battery', count: 1 }, { slug: 'refinery', count: 2 }, up('ion-s', 1), up('hydro-l', 1)), { block: { slug: maker.slug, count: 3 }, entry: maker }]
    const supplies = (lines: Line[]) => flight(lines, 1000, settings({ otherLoadPct: 50 })).supplies
    // Without ice they have nothing to do.
    expect(supplies(idle)[0]).toMatchObject({ iceLoad: 0, otherLoad: 50 })
    const [power, gas] = supplies([...idle, { block: { slug: 'Ice', count: 1 }, entry: make('Ice', { mass: 1 }, 'item') }])
    expect(power).toMatchObject({ iceLoad: 120, otherLoad: 170 })
    expect(power.lift.draw).toBe(180)
    expect(gas).toMatchObject({ iceLoad: 0, otherLoad: 0 })
  })
  test('without a tank or battery there is no flight time', () => {
    expect(flight(linesOf(up('hydro-l', 1)), 1000, settings()).hoverSeconds).toBe(0)
  })
  test('reactors and solar panels carry the load, solar panels unless switched off', () => {
    const lines = linesOf({ slug: 'reactor', count: 1 }, up('atmo-l', 1))
    expect(flight(lines, 1000, settings()).liftSeconds).toBe(Infinity)
    const solar = linesOf({ slug: 'solar panel', count: 1 }, up('atmo-l', 1))
    expect(flight(solar, 1000, settings()).liftSeconds).toBe(Infinity)
    expect(flight(solar, 1000, settings({ solarAndWind: false })).liftSeconds).toBe(0)
  })
  test('solar panels count in builds saved with an older setting off, until switched off again', () => {
    const { solarAndWind: _, ...rest } = settings({ gravity: 0.5 })
    for (const name of ['renewables', 'sunAndWind']) {
      const old = normalizePlan({ settings: { ...rest, [name]: false, brakeBoost: 2 } as unknown as PlanSettings }).settings
      expect(old).toEqual(settings({ gravity: 0.5 }))
    }
    expect(normalizePlan({ settings: settings({ solarAndWind: false }) }).settings.solarAndWind).toBe(false)
  })
  test('the reactors run first, then the batteries: matches a step by step simulation', () => {
    const own: Catalog = new Map(catalog)
    for (const e of [
      make('Uranium', { mass: 1 }, 'item'),
      make('Enriched_Uranium', { mass: 75 }, 'item'),
      make('Reactor_2.5_m', { flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 100 }] }),
      make('Reactor_7.5_m', { flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 300 }] }),
    ]) own.set(e.slug, e)
    const run = (blocks: PlanBlock[], fuel: Record<string, number> = {}, o: Partial<PlanSettings> = {}) => {
      const r = resolve({ blocks, have: {}, fuel, settings: settings() }, own)
      return flight([...r.lines, ...r.fuel], 1000, settings(o)).supplies[0].lift
    }
    const small = { slug: 'Reactor_2.5_m', count: 1 }
    const battery = { slug: 'battery', count: 2 } // 200 kWh, 1000 kW
    const sun = { slug: 'solar panel', count: 1 } // 100 kW
    const h = (u: { generators: number; store: number }) => [u.generators, u.store].map((x) => +(x / 3600).toFixed(6))

    // 100 kW: 40 kWh of fuel, then 200 kWh of battery.
    expect(h(run([small, battery, up('atmo-l', 1)], { Uranium: 10 }))).toEqual([0.4, 2])
    // 200 kW: the batteries give half while the reactor runs, 40 kWh, and have 160 left.
    expect(h(run([small, battery, up('atmo-l', 2)], { Uranium: 10 }))).toEqual([0.4, 0.8])
    // The sun takes its share in both parts, or covers it all.
    expect(h(run([small, battery, sun, up('atmo-l', 2)], { Uranium: 10 }))).toEqual([0.4, 2])
    expect(h(run([small, battery, sun, up('atmo-l', 1)], { Uranium: 10 }))).toEqual([Infinity, 0])
    expect(h(run([battery, sun, up('atmo-l', 2)]))).toEqual([0, 2])
    expect(h(run([battery, sun, up('atmo-l', 2)], {}, { solarAndWind: false }))).toEqual([0, 1])
    // No batteries, or no fuel.
    expect(h(run([small, up('atmo-l', 1)], { Uranium: 10 }))).toEqual([0.4, 0])
    expect(h(run([small, battery, up('atmo-l', 1)]))).toEqual([0, 2])
    // The batteries run dry while the reactor still has fuel: nothing is left for afterwards.
    expect(h(run([small, battery, up('atmo-l', 2)], { Uranium: 1000 }))).toEqual([2, 0])
    // Too weak to carry on alone, 1000 of 1100 kW. They help as long as the fuel lasts.
    const weak = run([small, { slug: 'Reactor_7.5_m', count: 1 }, battery, up('atmo-l', 11)], { Uranium: 1000, Enriched_Uranium: 1 })
    expect(weak.overload).toBe(false)
    expect(weak.store).toBe(0)
    expect(weak.generators).toBe(weak.seconds)
  })
  test('other blocks draw power and overload is noticed', () => {
    const lines = linesOf({ slug: 'battery', count: 1 }, { slug: 'refinery', count: 1 }, up('atmo-l', 5))
    const e = flight(lines, 1000, settings({ otherLoadPct: 50 })).supplies[0]
    expect(e.lift.draw).toBe(525)
    expect(e.lift.overload).toBe(true)
    expect(e.hover.overload).toBe(false)
  })
  test('recharging: the batteries limit it at a base, the generators on board', () => {
    const time = (blocks: PlanBlock[], s = settings()) => {
      const l = linesOf(...blocks)
      return recharge(l, flight(l, 1000, s).supplies[0])
    }
    const two = { slug: 'battery', count: 2 } // 200 kWh, takes 1000 kW
    expect(time([two])).toEqual({ intake: 1000, surplus: 0, fastest: 720, alone: Infinity })
    expect(time([two, { slug: 'solar panel', count: 2 }], settings({ solarAndWind: false }))!.alone).toBe(Infinity)
    expect(time([two, { slug: 'solar panel', count: 2 }])!.alone).toBe(3600)
    // Other blocks take their share first. More power than the batteries can take does not help.
    expect(time([two, { slug: 'solar panel', count: 2 }, { slug: 'refinery', count: 2 }], settings({ otherLoadPct: 100 }))!.alone).toBe(7200)
    expect(time([two, { slug: 'reactor', count: 9 }])!.alone).toBe(720)
    expect(time([{ slug: 'reactor', count: 1 }])).toBeUndefined()
  })
  test('sources that run out together: matches a search for the longest time', () => {
    const cases: [number, number][][] = [[[100, 10]], [[100, 10], [100, 1]], [[100, 1], [5, 50], [40, 4]], [[0, 0], [60, 6]], [[30, 3], [30, 3]]]
    for (const c of cases) {
      const sources = c.map(([amount, output]) => ({ amount, output }))
      const most = c.reduce((n, x) => n + x[1], 0)
      for (const use of [0.3, 0.5, 0.9, 1].map((x) => x * most)) {
        // A time is possible when what each can give until then adds up to the use.
        let lo = 0
        let hi = 1e6
        for (let i = 0; i < 80; i++) {
          const t = (lo + hi) / 2
          if (sources.reduce((n, x) => n + Math.min(x.amount, x.output * t), 0) >= use * t * (1 - 1e-12)) lo = t
          else hi = t
        }
        expect(endurance(sources, use)).toBeCloseTo(lo, 5)
      }
    }
    expect(endurance([{ amount: 100, output: 1 }], 10)).toBe(10)
    expect(endurance([], 0)).toBe(Infinity)
  })
  test('reactors run on the fuel on board, and it weighs something', () => {
    const own: Catalog = new Map(catalog)
    for (const e of [
      make('Reactor_2.5_m', { mass: 100, inventoryKg: 12_000, flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 20_000 }] }),
      make('Reactor_7.5_m', { mass: 100, inventoryKg: 64_000, flows: [{ resource: 'Electricity', maxIn: 0, maxOut: 160_000 }] }),
      make('Uranium', { mass: 1 }, 'item'), make('Enriched_Uranium', { mass: 75 }, 'item'),
    ]) own.set(e.slug, e)
    const run = (blocks: PlanBlock[], fuel: Record<string, number>, s = settings()) => {
      const r = resolve({ blocks, have: {}, fuel, settings: s }, own)
      const all = [...r.lines, ...r.fuel]
      const supply = flight(all, 1000, s).supplies[0]
      return { all, supply, charge: recharge(all, supply), fuels: fuels(r.lines, own) }
    }
    const small = { slug: 'Reactor_2.5_m', count: 1 }
    const battery = { slug: 'battery', count: 1 } // 100 kWh, 500 kW

    const dry = run([small, battery, up('atmo-l', 1)], {})
    expect([dry.supply.generated, dry.supply.maxOutput]).toEqual([0, 500])
    expect(dry.supply.lift.seconds).toBeCloseTo(3600) // 100 kW from the battery alone
    expect(dry.fuels.map((f) => [f.entry.slug, f.room])).toEqual([['Uranium', 12_000]])

    // 1000 Uranium hold 4 MWh.
    const full = run([small, battery, up('atmo-l', 1)], { Uranium: 1000 })
    expect([full.supply.generated, full.supply.fuel]).toEqual([20_000, 4000])
    expect(full.supply.lift.seconds).toBeCloseTo(41 * 3600)
    expect(weight(full.all, 0).empty - weight(dry.all, 0).empty).toBe(1000)

    // The wrong fuel, or fuel without a reactor, does nothing and is not on board.
    expect(run([small], { Enriched_Uranium: 5 }).supply.fuel).toBe(0)
    expect(run([battery], { Uranium: 5 }).all).toHaveLength(1)
    // 64 t of Enriched Uranium at full power: 853 pieces of 1200 kWh.
    const big = run([{ slug: 'Reactor_7.5_m', count: 1 }], { Enriched_Uranium: 853 })
    expect([big.fuels[0].room, big.supply.fuel / 160_000]).toEqual([853, 6.3975])

    // Charging 100 kWh takes 25 Uranium. Less is only enough when the sun does the rest.
    expect(run([small, battery], { Uranium: 25 }).charge!.alone).toBe(720)
    expect(run([small, battery], { Uranium: 24 }).charge!.alone).toBe(Infinity)
    expect(run([small, battery, { slug: 'solar panel', count: 1 }], { Uranium: 15 }).charge!.alone).toBe(1440)
  })
  test('windows are not wind turbines', () => {
    expect(['reactor', 'solar panel', 'battery', 'atmo-s'].map((k) => isGenerator(catalog.get(k)!))).toEqual([true, true, false, false])
    expect([make('Wind Turbine 7.5 m', {}), make('Window 1 m', {})].map(isGenerator)).toEqual([true, false])
  })
  test('storage suggestions are the smallest number that works', () => {
    const lines = linesOf({ slug: 'hull', count: 20 }, up('atmo-l', 2))
    const s = settings({ targetMinutes: 240, cargoPct: 0 })
    const [o] = storageOptions('Electricity', lines, catalog, s)
    const time = (n: number) => {
      const l = [...lines, ...linesOf({ slug: 'battery', count: n })]
      return flight(l, weight(l, 0).loaded, s).hoverSeconds!
    }
    expect(o.count).toBeGreaterThan(1)
    expect(time(o.count)).toBeGreaterThanOrEqual(240 * 60)
    expect(time(o.count - 1)).toBeLessThan(240 * 60)
  })
})

test('says how far the cargo space can be filled', () => {
  const w = weight(linesOf({ slug: 'cargo', count: 2 }), 100) // 1 t empty, 4 t cargo
  const s = settings({ marginPct: 25 })
  expect(cargoShare(maxLoad(3000 * G, w.empty, s), w)).toEqual({ most: 50, safe: 35 })
  expect(cargoShare(maxLoad(500 * G, w.empty, s), w)).toEqual({ most: 0, safe: 0 })
  expect(cargoShare(maxLoad(90_000 * G, w.empty, s), w)).toEqual({ most: 100, safe: 100 })
  expect(cargoShare(maxLoad(1, 1, settings({ gravity: 0 })), w)).toBeUndefined()
  expect(cargoShare(maxLoad(1, 1, s), weight(linesOf({ slug: 'hull', count: 1 }), 100))).toBeUndefined()
})

test('names the thrusters that do nothing here', () => {
  const lines = linesOf({ slug: 'atmo-s', count: 2, dirs: {} }, { slug: 'atmo-l', count: 1, dirs: { up: 1 } }, { slug: 'ion-s', count: 1, dirs: { up: 1 } }, { slug: 'hydro-l', count: 1, dirs: { up: 1 } })
  expect(idleThrusters(lines, settings({ gravity: 0, atmosphere: 0 }))).toBe('3 atmospheric thrusters do not work in space and count as 0 N. Use ion or hydrogen thrusters here.')
  expect(idleThrusters(lines, settings({ gravity: 1, atmosphere: 1 }))).toBe('1 ion thruster does not work in an atmosphere and counts as 0 N. Use atmospheric or hydrogen thrusters here.')
  expect(idleThrusters(lines, settings({ atmosphere: 0.5 }))).toBeUndefined()
  expect(idleThrusters(linesOf({ slug: 'hydro-l', count: 1 }), settings({ atmosphere: 0 }))).toBeUndefined()
})

test('takes the size off a block name', () => {
  expect(splitSize('Cargo Container 2.5 m')).toEqual({ name: 'Cargo Container', size: '2.5 m' })
  expect(splitSize('My block', 5)).toEqual({ name: 'My block', size: '5 m' })
  expect(splitSize('My block')).toEqual({ name: 'My block', size: '' })
})

test('speeds survive a change of unit', () => {
  expect(toUnit(300, 'km/h')).toBe(1080)
  expect(toUnit(300, 'm/s')).toBe(300)
  for (const n of [1, 50, 333, 500, 1079]) expect(toUnit(fromUnit(n, 'km/h'), 'km/h')).toBe(n)
})

describe('picking thrusters exactly', () => {
  const lines = linesOf({ slug: 'hull', count: 50 })
  test('only the picked ones are suggested', () => {
    const s = settings({ sizePref: 'exact', thrusters: ['atmo-s'] })
    expect(recommend('Atmospheric', lines, catalog, s).picks.map((p) => p.entry.slug)).toEqual(['atmo-s'])
    expect(recommend('Hydrogen', lines, catalog, s).problem).toContain('selected')
    expect(mismatched(linesOf(up('atmo-l', 1)), s)).toBe(true)
    expect(mismatched(linesOf(up('atmo-s', 1)), s)).toBe(false)
  })
  test('builds from before the setting existed get none', () => {
    expect(normalizePlan({ settings: { gravity: 1 } as PlanSettings }).settings).toMatchObject({ thrusters: [], leanDeg: 0, sizePref: 'any' })
  })
})

describe('lean target', () => {
  const blocks: PlanBlock[] = [{ slug: 'hull', count: 50 }, { slug: 'atmo-s', count: 3, dirs: { left: 3 } }]
  test('the suggested thrusters hold the ship at every angle asked for, and one less does not', () => {
    for (const leanDeg of [1, 10, 15, 30, 45, 75, 90]) {
      const s = settings({ leanDeg, sizePref: 'small' })
      const r = recommend('Atmospheric', linesOf(...blocks), catalog, s)
      const after = linesOf(...applyPicks(blocks, r.picks))
      const m = weight(after, 100).loaded
      const dirs = thrustByDirection(after, m, s)
      expect(dirs.find((d) => d.dir === 'down')!.count).toBe(0)
      for (const t of tilts(dirs, m, s)!) {
        expect(t.hold).toBeGreaterThanOrEqual(leanDeg - 1e-3)
        const side = dirs.find((d) => d.dir === t.against)!
        // Independent of requiredAccel: the part of the weight that pulls sideways. Three to the left were there already.
        if (side.count > 3) expect(side.thrust - 10_000).toBeLessThan(m * G * Math.sin((leanDeg * Math.PI) / 180))
      }
    }
  })
  test('does nothing in space, and never asks for less than planning all directions', () => {
    expect(recommend('Hydrogen', linesOf(...blocks), catalog, settings({ gravity: 0, leanDeg: 30 })).picks.map((p) => p.dirs)).toEqual([{ up: 2 }])
    const side = (o: Partial<PlanSettings>) => thrustByDirection([], 1000, settings(o)).find((d) => d.dir === 'left')!.required
    expect(side({ leanDeg: 5, allDirections: true })).toBe(5000)
    expect(side({ leanDeg: 5 })).toBeCloseTo(1000 * G * Math.sin((5 * Math.PI) / 180))
  })
})

test('lists the blocks that draw power, and they add up to the load', () => {
  const lines = linesOf({ slug: 'refinery', count: 3 }, { slug: 'battery', count: 2 }, { slug: 'hull', count: 1 }, up('atmo-s', 1))
  const users = powerUsers(lines)
  expect(users.map((x) => [x.entry.slug, x.count, x.draw])).toEqual([['refinery', 3, 150]])
  expect(flight(lines, 1000, settings({ otherLoadPct: 50 })).supplies[0].otherLoad).toBe(75)
})

describe('better sizes', () => {
  const sized: Catalog = new Map(catalog)
  // The game's batteries, with their cells.
  for (const [slug, sizeM, mass, capacity, kw] of [['b05', 0.5, 81, 50, 200], ['b15', 1.5, 773, 1000, 1600], ['b25', 2.5, 2902, 4000, 9600]] as const) {
    sized.set(slug, make(slug, { mass, sizeM, storage: { resource: 'Electricity', capacity }, flows: [{ resource: 'Electricity', maxIn: kw, maxOut: kw }] }))
  }
  sized.delete('battery')
  const build = (...blocks: PlanBlock[]) => resolve({ blocks, have: {}, fuel: {}, settings: defaultSettings() }, sized).lines
  const many: PlanBlock[] = [{ slug: 'hull', count: 20 }, up('atmo-l', 3), { slug: 'b05', count: 170 }]

  test('many small batteries: as light as brute force finds, and nothing gets worse', () => {
    const s = settings()
    const list = upgrades('storage', build(...many), sized, s)
    expect(list.map((u) => u.goal)).toEqual(['lighter', 'stronger'])
    let best = Infinity
    for (let a = 0; a <= 170; a++) for (let b = 0; b <= 9; b++) for (let c = 0; c <= 3; c++) {
      if (a * 50 + b * 1000 + c * 4000 >= 8500) best = Math.min(best, a * 101 + b * 793 + c * 2922)
    }
    expect(list[0].then.mass + 20 * list[0].then.count).toBe(best)
    for (const u of list) {
      expect(u.then.mass).toBeLessThanOrEqual(u.now.mass)
      expect(u.then.strength).toBeGreaterThanOrEqual(8500)
      expect(u.then.hover!).toBeGreaterThan(u.now.hover!)
      // What was promised is what the build then has.
      const after = build(...applyUpgrade(many, u))
      const w = weight(after, 100)
      expect(w.empty).toBeCloseTo(u.then.empty)
      const f = flight(after, w.loaded, s)
      expect(f.hoverSeconds).toBeCloseTo(u.then.hover!)
      expect(f.supplies[0].stored).toBeCloseTo(u.then.strength)
    }
    expect(list[1].then.strength).toBeGreaterThan(8500 * 1.5)
  })
  test('never leaves the ship with too little output', () => {
    // 20 small ones give 4000 kW. One medium holds as much, but gives only 1600.
    const lines = build({ slug: 'hull', count: 100 }, up('atmo-l', 30), { slug: 'b05', count: 20 })
    const s = settings({ cargoPct: 0 })
    expect(flight(lines, weight(lines, 0).loaded, s).supplies[0].peak).toMatchObject({ draw: 3000, overload: false })
    for (const u of upgrades('storage', lines, sized, s)) expect(u.picks.reduce((n, p) => n + p.count * p.entry.data.flows![0].maxOut, 0)).toBeGreaterThanOrEqual(3000)
  })
  test('thrusters keep their thrust in every direction, loose ones stay', () => {
    const blocks: PlanBlock[] = [{ slug: 'hull', count: 20 }, { slug: 'atmo-s', count: 90, dirs: { up: 60, forward: 21, left: 4 } }]
    const s = settings()
    const [u] = upgrades('thrusters', build(...blocks), sized, s)
    expect([u.goal, u.now.count]).toEqual(['lighter', 85])
    const next = applyUpgrade(blocks, u)
    expect(next.reduce((n, b) => n + (b.slug === 'hull' ? 0 : b.count - assigned(b)), 0)).toBe(5)
    const [was, is] = [blocks, next].map((b) => thrustByDirection(build(...b), 0, s))
    is.forEach((d, i) => expect(d.thrust).toBeGreaterThanOrEqual(was[i].thrust))
    expect(u.then.mass).toBeLessThan(u.now.mass)
  })
  test('says nothing when the sizes are fine, not wanted, or hardly matter', () => {
    const s = settings()
    expect(upgrades('storage', build({ slug: 'hull', count: 20 }, { slug: 'b25', count: 3 }), sized, s)).toEqual([])
    expect(upgrades('storage', build({ slug: 'hull', count: 5000 }, { slug: 'b05', count: 20 }), sized, s)).toEqual([])
    const small = build({ slug: 'hull', count: 5 }, up('atmo-s', 60))
    expect(upgrades('thrusters', small, sized, s)).not.toEqual([])
    expect(upgrades('thrusters', small, sized, settings({ sizePref: 'small' }))).toEqual([])
    expect(upgrades('thrusters', small, sized, settings({ sizePref: 'exact', thrusters: ['atmo-s'] }))).toEqual([])
  })
})

describe('takeBack', () => {
  const cube = { slug: 'Cube', count: 5 }, small = { slug: 'Small', count: 10, dirs: { up: 6, down: 4 } }, large = { slug: 'Large', count: 2, dirs: { up: 1, down: 1 } }

  test('undoes a change completely when nothing else happened', () => {
    expect(takeBack([cube, large], [small, cube], [cube, large])).toEqual([small, cube])
  })
  test('keeps what was done since', () => {
    // Three more cubes, a battery, and another large thruster that pushes left.
    const now = [{ ...cube, count: 8 }, { slug: 'Large', count: 3, dirs: { up: 1, down: 1, left: 1 } }, { slug: 'Battery', count: 1 }]
    expect(takeBack(now, [small, cube], [cube, large])).toEqual([small, { ...cube, count: 8 }, { slug: 'Large', count: 1, dirs: { left: 1 } }, { slug: 'Battery', count: 1 }])
  })
  test('never goes below nothing', () => {
    expect(takeBack([cube], [small, cube], [cube, large])).toEqual([small, cube])
    expect(takeBack([], [cube], [{ ...cube, count: 9 }])).toEqual([])
  })
})

test('a block without a weight gets that of its parts, and is marked', () => {
  const part = (item: string, critical: number, optional = 0) => ({ item, name: item, critical, optional })
  const catalog: Catalog = new Map([
    make('Plate', { mass: 20 }, 'item'), make('Tube', { mass: 5 }, 'item'), make('Dust', {}, 'item'),
    make('Known', { mass: 7, components: [part('Plate', 1)] }), make('Unknown', { components: [part('Plate', 3, 1), part('Tube', 2)] }),
    make('Hopeless', { components: [part('Plate', 1), part('Dust', 1)] }), make('Bare', {}),
  ].map((e) => [e.slug, e]))
  const { lines } = resolve({ blocks: ['Known', 'Unknown', 'Hopeless', 'Bare'].map((slug) => ({ slug, count: 2 })), have: {}, fuel: {}, settings: defaultSettings() }, catalog)
  expect(lines.map((l) => [l.entry.data.mass, !!l.guessed])).toEqual([[7, false], [90, true], [0, false], [0, false]])
  expect(weight(lines, 0).empty).toBe(194)
  expect(catalog.get('Unknown')!.data.mass).toBe(0)
})

test('thin air is not the same as no air', () => {
  const catalog: Catalog = new Map([thruster('Atmo', 'Atmospheric', 1, 100, 40_000, 50), thruster('Ion', 'Ion', 1, 100, 40_000, 50)].map((e) => [e.slug, e]))
  const build: Line[] = [{ block: { slug: 'Cube', count: 1 }, entry: make('Cube', { mass: 500 }) }]
  const problem = (cls: string, atmosphere: number) => recommend(cls, build, catalog, { ...defaultSettings(), gravity: 1, atmosphere }).problem
  expect(problem('Atmospheric', 0)).toBe('Gives no thrust without an atmosphere.')
  expect(problem('Atmospheric', 0.2)).toBe('The air is too thin here.')
  expect(problem('Atmospheric', 1)).toBeUndefined()
  expect(problem('Ion', 1)).toBe('Gives no thrust in an atmosphere.')
})
