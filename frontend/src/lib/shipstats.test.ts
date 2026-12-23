import { expect, test } from 'bun:test'
import { Ship, TURNS } from './edit.ts'
import { countBlocks, keepDirections, planBlocks, signature } from './shipstats.ts'
import type { Entry } from './types.ts'

const COCKPIT = 'Cockpit 1.5 m', ION = 'Ion Thruster 1 m'
const total = (dirs: object | undefined) => Object.values(dirs ?? {}).reduce((a: number, b) => a + (b as number), 0)

test('thrusters push the way they face, as seen from the seat', () => {
  // Turned with the whole ship, nothing changes for the pilot.
  for (const whole of TURNS) {
    const s = new Ship(), at = s.turn(whole)
    s.add([s.kind(COCKPIT), 0, 0, 0, at, -1])
    s.add([s.kind(ION), 40, 0, 0, at, -1])
    expect(countBlocks(s)).toEqual([{ name: COCKPIT, count: 1 }, { name: ION, count: 1, dirs: { forward: 1 } }])
  }
  // All 24 ways to turn one: four for each direction.
  const s = new Ship()
  s.add([s.kind(COCKPIT), 0, 0, 0, s.turn(TURNS[0]), -1])
  TURNS.forEach((t, n) => s.add([s.kind(ION), 40 + n * 20, 0, 0, s.turn(t), -1]))
  expect(countBlocks(s)[1].dirs).toEqual({ up: 4, down: 4, forward: 4, backward: 4, left: 4, right: 4 })
})

test('without a seat there are no directions, and removed blocks do not count', () => {
  const s = new Ship(), i = s.add([s.kind(COCKPIT), 0, 0, 0, s.turn(TURNS[0]), -1])
  s.add([s.kind(ION), 40, 0, 0, 0, -1])
  s.apply([{ i, to: null }])
  expect(countBlocks(s)).toEqual([{ name: ION, count: 1 }])
  s.undo()
  expect(total(countBlocks(s)[1].dirs)).toBe(1)
})

test('blocks of a build', () => {
  const entries = [{ slug: 'Ion', name: 'ion thruster 1 m', kind: 'block', data: { mass: 1, thruster: {} } }, { slug: 'x', name: 'Laptop 0.5 m', kind: 'item', data: { mass: 1 } }] as unknown as Entry[]
  const { blocks, unmatched } = planBlocks([{ name: ION, count: 3 }, { name: 'Laptop 0.5 m', count: 2 }], entries)
  expect(blocks).toEqual([{ slug: 'Ion', count: 3, dirs: {} }, { slug: 'Laptop_0.5_m', count: 2 }])
  expect(unmatched.map((b) => b.name)).toEqual(['Laptop 0.5 m'])
  // Directions entered by hand stay, as long as there are that many.
  const by = (up: number) => keepDirections(blocks, [{ slug: 'Ion', count: 9, dirs: { up } }])[0].dirs
  expect(by(3)).toEqual({ up: 3 })
  expect(by(4)).toEqual({})
  expect(keepDirections([{ slug: 'Ion', count: 3, dirs: { left: 1 } }], [{ slug: 'Ion', count: 3, dirs: { up: 3 } }])[0].dirs).toEqual({ left: 1 })
  expect(signature([...blocks].reverse())).toBe(signature(blocks))
})
