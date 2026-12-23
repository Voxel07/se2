import { expect, test } from 'bun:test'
import { PerspectiveCamera, Vector3 } from 'three'
import type { Cells } from './edit.ts'
import { cubeSides, onScreen, sideStyle } from './viewcube.ts'

const SHIPS = [{ front: [2, -1], right: [0, 1], top: [1, 1] }, { front: [0, 1], right: [2, 1], top: [1, 1] }] as const

test('the cube has a side for each way, with its edges and corners', () => {
  for (const ship of SHIPS) {
    const sides = cubeSides(ship)
    expect(new Set(sides.map((s) => String(s.out))).size).toBe(6)
    // 6 sides, 12 edges and 8 corners.
    expect(new Set(sides.flatMap((s) => s.parts.map(String))).size).toBe(26)
    for (const s of sides) expect(s.parts[4]).toEqual(s.out)
    // Whoever looks at the front sees the ship's right on the left.
    const [front, , left] = sides
    expect(front.right).toEqual(left.out)
  }
})

test('a side is where three.js would show it, and its text can be read', () => {
  const camera = new PerspectiveCamera()
  for (const ship of SHIPS) for (const s of cubeSides(ship)) for (const from of s.parts) {
    camera.position.set(...from).add(new Vector3(1e-4, 0, 2e-4))
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const eye = [0, 1, 2].map((n) => new Vector3().setFromMatrixColumn(camera.matrixWorld, n).toArray()) as [Cells, Cells, Cells]
    const at = new Vector3(...s.out).applyMatrix4(camera.matrixWorldInverse).add(new Vector3(0, 0, camera.position.length())), got = onScreen(s.out, eye)
    expect(got[0]).toBeCloseTo(at.x)
    expect(got[1]).toBeCloseTo(-at.y)
    // It looks at the viewer, and its right edge is on the right unless it is seen from above.
    expect(got[2]).toBeGreaterThan(0.5)
    if (s.axis !== 1) expect(onScreen(s.right, eye)[0]).toBeGreaterThan(0.5)
  }
})

test('the sides keep their size and are not mirrored', () => {
  for (const s of cubeSides(SHIPS[0])) {
    const m = sideStyle(s, 30).slice(9, -1).split(',').map(Number), [x, y, z] = [0, 4, 8].map((n) => new Vector3(...m.slice(n, n + 3)))
    expect(x.clone().cross(y).distanceTo(z)).toBe(0)
    expect(new Vector3(...m.slice(12, 15)).distanceTo(z.multiplyScalar(30))).toBe(0)
  }
})
