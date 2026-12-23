import { expect, test } from 'bun:test'
import { InstancedBufferAttribute, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { type Choice, type Crowd, drawn, InView } from './inview.ts'

/** Blocks at random places, as many as a ship has. */
function crowd(n: number, wide = 200): Crowd {
  const matrices = new Float32Array(n * 16), colors = new Float32Array(n * 3)
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < n; i++) {
    new Matrix4().makeTranslation((random() - 0.5) * wide, (random() - 0.5) * wide, (random() - 0.5) * wide).toArray(matrices, i * 16)
    colors.fill(i, i * 3, i * 3 + 3)
  }
  return { matrices: new InstancedBufferAttribute(matrices, 16), colors: new InstancedBufferAttribute(colors, 3), ids: [...Array(n).keys()], reach: 2, near: drawn(n), far: drawn(n) }
}
const look = (from: [number, number, number], to: [number, number, number]) => {
  const c = new PerspectiveCamera(45, 1.5, 0.1, 5000)
  c.position.set(...from)
  c.lookAt(...to)
  return c
}
const slots = (d: Crowd['near']) => [...d.slots.subarray(0, d.count)]
const HEIGHT = 900

test('every block that touches the picture is drawn once', () => {
  const c = crowd(5000), view = new InView()
  for (const camera of [look([0, 0, 0], [1, 0, 0]), look([90, 40, -20], [0, 0, 0]), look([300, 300, 300], [0, 0, 0])]) {
    for (const how of ['all', 'view', 'split'] as Choice[]) {
      view.update([c], camera, HEIGHT, () => how)
      const near = slots(c.near), far = slots(c.far), all = [...near, ...far]
      expect(new Set(all).size).toBe(all.length)
      const seen = new Set(all)
      const at = new Vector3()
      for (let i = 0; i < 5000; i++) {
        // Its middle is on the screen, so it has to be drawn.
        const p = at.fromArray(c.matrices.array, i * 16 + 12).project(camera)
        if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1) expect(seen.has(i)).toBe(true)
      }
      if (how !== 'split') expect(far).toEqual([])
      if (how === 'all') expect(all.length).toBe(5000)
      // What goes to the graphics card is what belongs to these blocks.
      for (const d of [c.near, c.far]) slots(d).forEach((slot, n) => {
        expect(d.colors.array[n * 3]).toBe(slot)
        expect(d.matrices.array[n * 16 + 12]).toBe(c.matrices.array[slot * 16 + 12])
      })
    }
  }
})

test('leaves out what is behind the camera', () => {
  const c = crowd(5000)
  new InView().update([c], look([0, 0, 0], [1, 0, 0]), HEIGHT, () => 'view')
  expect(c.near.count).toBeGreaterThan(50)
  expect(c.near.count).toBeLessThan(1500)
})

test('only blocks far away get less detail', () => {
  const c = crowd(5000), camera = look([110, 0, 0], [0, 0, 0])
  new InView().update([c], camera, HEIGHT, () => 'split')
  const away = (slot: number) => new Vector3().fromArray(c.matrices.array, slot * 16 + 12).distanceTo(camera.position)
  expect(c.near.count).toBeGreaterThan(0)
  expect(c.far.count).toBeGreaterThan(0)
  // 20 pixels for a metre. An area counts with its nearest corner.
  const limit = HEIGHT / (2 * Math.tan(Math.PI / 8) * 20)
  for (const s of slots(c.far)) expect(away(s)).toBeGreaterThan(limit)
  for (const s of slots(c.near)) expect(away(s)).toBeLessThan(limit + 35)
})

test('does nothing while nothing changes, and sees every change', () => {
  const c = crowd(100, 20), view = new InView(), camera = look([60, 0, 0], [0, 0, 0])
  const update = () => view.update([c], camera, HEIGHT, () => 'view').length
  expect(update()).toBe(1)
  expect(update()).toBe(0)
  // A block moves out of view, one is hidden by the section and one is removed.
  c.matrices.array[12] = 500
  c.matrices.array.fill(0, 16, 32)
  c.ids.pop()
  c.matrices.needsUpdate = true
  expect(update()).toBe(1)
  expect(slots(c.near)).toEqual([...Array(97).keys()].map((i) => i + 2))
  // The camera follows the first one.
  camera.position.x = 560
  camera.lookAt(500, 0, 0)
  expect(update()).toBe(1)
  expect(slots(c.near)).toContain(0)
})
