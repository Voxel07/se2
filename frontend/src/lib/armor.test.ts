import { expect, test } from 'bun:test'
import { type BufferGeometry, Vector3 } from 'three'
import { armor } from './armor.ts'
import list from './shapes.json'

const cube = [0, 0, 0, 1, 1, 1]
const names = Object.keys(list.blocks).filter((n) => /^(Light|Heavy) Armor |^Detailing /.test(n))
const kindOf = (name: string) => name.replace(/^((Light|Heavy) Armor|Detailing) | [\d.]+ m$/g, '')

/** The sides as planes: their direction and how far out they are. */
function planes(g: BufferGeometry) {
  const p = g.getAttribute('position'), at = (i: number) => new Vector3().fromBufferAttribute(p, i)
  return Array.from({ length: p.count / 3 }, (_, i) => {
    const [a, b, c] = [at(3 * i), at(3 * i + 1), at(3 * i + 2)]
    const cross = b.sub(a).cross(c.sub(a))
    return { a, n: cross.clone().normalize(), pyramid: a.dot(cross) / 6 }
  })
}
const holds = (sides: ReturnType<typeof planes>, x: number, y: number, z: number) => sides.every(({ a, n }) => n.dot(new Vector3(x, y, z).sub(a)) < 1e-6)

test('every armor block has a shape, and others have none', () => {
  expect(names.length).toBeGreaterThan(100)
  for (const name of names) expect(armor(name, cube), name).toBeDefined()
  for (const name of ['Cockpit 1.5 m', 'Light Armor Spiral 0.5 m']) expect(armor(name, cube)).toBeUndefined()
})

// What each shape fills of its box, as in the game.
const FILLS: Record<string, number> = {
  'Cube': 1, 'Half': 1, 'Slab Thick': 1, 'Slab Thin': 1, 'Slope': 1 / 2, 'Corner': 1 / 6, 'Inverted Corner': 5 / 6, 'Wide Half Corner Base': 5 / 6,
  'Half Corner': 1 / 6, 'Wide Half Corner Tip': 1 / 6, 'Long Slope Corner Tip': 1 / 6, 'Half Long Slope': 1 / 2, 'Wide Half Slope': 1 / 2,
  'Half Tall Slope': 1 / 2, 'Half Slope Inverted': 7 / 8, 'Half Slope Corner Inverted': 47 / 48, 'Long Slope Corner Base': 7 / 24,
  'Long Slope Inverted Corner Base': 23 / 24, 'Long Slope Inverted Corner Tip': 17 / 24, 'Slope Transition': 5 / 12, 'Slope Transition Mirrored': 5 / 12,
  'Slope Transition Base': 2 / 3, 'Slope Transition Base Mirrored': 2 / 3, 'Slope Transition Tip': 5 / 12, 'Slope Transition Tip Mirrored': 5 / 12,
  'Round Slope': Math.PI / 4, 'Round Corner': Math.PI / 6, 'Round Inverted Corner': 0.9625,
}

test('shapes fill as much of their box as in the game', () => {
  for (const name of names) {
    expect(FILLS[kindOf(name)], name).toBeDefined()
    expect(planes(armor(name, cube)!).reduce((v, s) => v + s.pyramid, 0), name).toBeCloseTo(FILLS[kindOf(name)], 2)
  }
})

test('slanted and round sides are where the game has them', () => {
  // A corner of the box that is empty, and one that is not.
  for (const [kind, empty, full] of [
    ['Slope', [0, 1, 1], [1, 0, 0]], ['Corner', [1, 1, 1], [0, 0, 0]], ['Inverted Corner', [0, 1, 1], [1, 0, 0]],
    ['Round Slope', [0, 1, 0], [1, 0, 1]], ['Round Slope', [0, 1, 1], [1, 0, 0]], ['Round Corner', [1, 1, 0], [0, 0, 1]], ['Round Inverted Corner', [0, 1, 0], [1, 0, 1]],
  ] as const) {
    const sides = planes(armor(`Light Armor ${kind} 0.5 m`, cube)!)
    const near = ([x, y, z]: readonly number[]) => [x, y, z].map((v) => (v ? 0.98 : 0.02)) as [number, number, number]
    expect(holds(sides, ...near(empty)), `${kind} at ${empty}`).toBe(false)
    expect(holds(sides, ...near(full)), `${kind} at ${full}`).toBe(true)
  }
})
