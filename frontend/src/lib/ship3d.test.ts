import { expect, test } from 'bun:test'
import { Box3, type BufferGeometry, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { fitDistance, frontOf, modelName, placeBlocks, simpleShape } from './ship3d.ts'
import { Ship } from './edit.ts'

/** Adds up the pyramids from the origin to each triangle. Only right if every side faces outward. */
function volume(g: BufferGeometry) {
  const p = (g.index ? g.toNonIndexed() : g).getAttribute('position')
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  let v = 0
  for (let i = 0; i < p.count; i += 3) v += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6
  return v
}

test('armor has the shape it should have', () => {
  const cube = 0.5 ** 3
  for (const [name, part] of [
    ['Cube', 1], ['Slope', 1 / 2], ['Corner', 1 / 6], ['Inverted Corner', 5 / 6], ['Half', 1 / 2],
    ['Round Slope', Math.PI / 4], ['Round Corner', Math.PI / 6],
  ] as const) {
    const { geometry, box } = simpleShape(`Light Armor ${name} 0.5 m`)
    expect(box).toBe(false)
    // Round ones are made of flat pieces, so a little is missing.
    expect(volume(geometry) / cube).toBeCloseTo(part, 2)
  }
})

test('a slope is open towards the top and the back', () => {
  const { geometry } = simpleShape('Light Armor Slope 0.5 m')
  const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal')
  const slanted = Array.from({ length: p.count }, (_, i) => new Vector3().fromBufferAttribute(n, i)).filter((v) => v.y > 0.1 && v.y < 0.9)
  expect(slanted.length).toBeGreaterThan(0)
  for (const v of slanted) expect(v.distanceTo(new Vector3(0, Math.SQRT1_2, Math.SQRT1_2))).toBeLessThan(1e-3)
})

test('unknown blocks are one cell', () => {
  const { geometry, box } = simpleShape('Block of a mod')
  expect(box).toBe(true)
  expect(volume(geometry)).toBeCloseTo(0.25 ** 3, 6)
})

test('blocks get their place, turn and paint', () => {
  const h = Math.SQRT1_2
  const view = {
    name: '', main: 3, kinds: ['A', 'B'], turns: [[0, 0, 0, 1], [0, h, 0, h]], colors: ['#ff0000'],
    blocks: [0, 1, 2, 3, 0, 0, 1, 0, 0, 0, 0, -1, 0, -4, 0, 0, 1, -1],
  }
  const [a, b] = placeBlocks(new Ship({ ...view, turns: [[0, 0, 0, 1], [0, h, 0, h]] }))
  expect([a.matrices.length, b.matrices.length]).toEqual([32, 16])
  expect(new Vector3().applyMatrix4(new Matrix4().fromArray(a.matrices)).toArray()).toEqual([0.25, 0.5, 0.75])
  // A quarter turn about the up axis points the front, -z, to the left.
  const front = new Vector3(0, 0, -1).applyMatrix4(new Matrix4().fromArray(a.matrices, 16))
  expect(front.distanceTo(new Vector3(-2, 0, 0))).toBeLessThan(1e-6)
  expect([...a.colors.slice(0, 3)]).toEqual([1, 0, 0])
  expect(a.colors[3]).toBeGreaterThan(0.2)
})

test('model files have no slash in their name', () => expect(modelName('O2/H2 Generator 5 m')).toBe('O2-H2 Generator 5 m'))

test('the whole ship fits the picture, and touches its edge', () => {
  const box = new Box3(new Vector3(-20, 3, -2), new Vector3(1, 9, 40))
  const middle = box.getCenter(new Vector3())
  for (const aspect of [0.4, 1, 2.5]) for (const way of [new Vector3(-0.75, 0.55, -1), new Vector3(1, 0.1, 0)]) {
    const camera = new PerspectiveCamera(45, aspect, 0.1, 1000)
    way.normalize()
    camera.position.copy(middle).addScaledVector(way, fitDistance(box, way, camera))
    camera.lookAt(middle)
    camera.updateMatrixWorld()
    const edge = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => {
      const p = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera)
      return [Math.abs(p.x), Math.abs(p.y)]
    })
    expect(Math.max(...edge)).toBeCloseTo(1, 5)
  }
})

test('the front is where the pilot looks', () => {
  const h = Math.SQRT1_2
  const view = { name: '', main: 2, kinds: ['Battery 1.5 m', 'Cockpit 1.5 m'], turns: [[0, 0, 0, 1], [0, h, 0, h]] as [number, number, number, number][], colors: [], blocks: [0, 0, 0, 0, 0, -1, 1, 5, 0, 0, 1, -1] }
  expect(frontOf(new Ship(view)).distanceTo(new Vector3(-1, 0, 0))).toBeLessThan(1e-6)
  expect(frontOf(new Ship({ ...view, kinds: ['Battery 1.5 m', 'Battery 2.5 m'] })).z).toBe(-1)
})
