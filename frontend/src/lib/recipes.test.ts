import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { armor } from './armor.ts'
import { type Piece, recipe } from './recipes.ts'
import { furniture } from './recipes/furniture.ts'
import { machines } from './recipes/machines.ts'
import { mechanics } from './recipes/mechanics.ts'
import { panels } from './recipes/panels.ts'
import { structure } from './recipes/structure.ts'
import { windows } from './recipes/windows.ts'
import list from './shapes.json'

const blocks = list.blocks as Record<string, number[]>
const named = Object.keys(blocks).map((name) => ({ name, box: blocks[name].map((v) => v / 1000) }))
const all = named.flatMap(({ name, box }) => { const pieces = recipe(name, box); return pieces ? [{ name, box, pieces }] : [] })

/** One file of recipes each. Run a single one with -t. */
const families = Object.entries({ furniture, machines, mechanics, panels, structure, windows })
const others = new Set(families.flatMap(([, f]) => Object.keys(f)))
const made = all.filter((m) => !others.has(m.name))
const sets = [['thrusters and conveyors', made], ...families.map(([title, f]) => [title, all.filter((m) => m.name in f)])] as [string, typeof all][]

test('all thrusters and conveyors have a recipe', () => {
  expect(made.map((m) => m.name).sort()).toEqual(Object.keys(blocks).filter((n) => /Thruster|Conveyor/.test(n)).sort())
  for (const name of ['Block of a mod', 'Ion Thruster 99 m', 'Conveyor Spiral 0.5 m']) expect(recipe(name, [0, 0, 0, 1, 1, 1])).toBeUndefined()
})

test('no block is shown as a plain box', () => {
  const has = new Set(all.map((m) => m.name))
  expect(named.filter(({ name, box }) => !has.has(name) && !armor(name, box) && !existsSync(`${import.meta.dir}/models/${name.replaceAll('/', '-')}.glb`)).map((b) => b.name)).toEqual([])
})

/** What a ray hits first, and whether that faces the ray. */
const hit = (pieces: Piece[], from: Vector3, way: Vector3) => {
  const ray = new Raycaster(from, way.clone().normalize())
  const [first] = ray.intersectObjects(pieces.map(({ look, geometry }) => { const m = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide })); m.name = look; return m }))
  return first && { look: first.object.name, faces: first.face!.normal.dot(way) < 0 }
}

for (const [title, blocks] of sets) {
  test(`${title}: fill the box of their block, and no more`, () => {
    for (const { name, box, pieces } of blocks) {
      const b = new Box3()
      for (const p of pieces) { p.geometry.computeBoundingBox(); b.union(p.geometry.boundingBox!) }
      // The game's models stick out a little themselves, so 2 cm do not matter.
      ;[...b.min.toArray(), ...b.max.toArray()].forEach((v, i) => expect(Math.abs(v - box[i]), `${name}, side ${i}`).toBeLessThan(0.02))
    }
  })

  test(`${title}: stay simple`, () => {
    for (const { name, pieces } of blocks) {
      const triangles = pieces.reduce((n, p) => n + p.geometry.getAttribute('position').count / 3, 0)
      expect(triangles, name).toBeLessThan(1200)
      expect(pieces.length, name).toBeLessThanOrEqual(6)
    }
  })

  test(`${title}: nothing shows its inside, from any direction`, () => {
    for (const { name, box, pieces } of blocks) {
      const solid = pieces.filter((p) => p.look !== 'glass')
      const lo = new Vector3(...box.slice(0, 3)), size = new Vector3(...box.slice(3)).sub(lo)
      for (const way of [[1, 0.31, 0.23], [-1, 0.27, -0.36], [0.33, 1, 0.21], [-0.28, -1, 0.37], [0.22, -0.35, 1], [0.24, 0.31, -1]].map((v) => new Vector3(...v))) {
        for (let i = 1; i <= (blocks === made ? 400 : 120); i++) {
          // Aimed at points spread over the block, none of them on a seam.
          const aim = new Vector3((i * 0.6180339887) % 1, (i * 0.7548776662) % 1, (i * 0.569840291) % 1).multiply(size).add(lo)
          const seen = hit(solid, aim.addScaledVector(way, -3 * size.length()), way)
          // The blades of a fan have one side only.
          if (seen && !(name.startsWith('Atmospheric') && seen.look === 'metal')) expect(seen.faces, `${name}, ${way.toArray()}, ${i}, ${seen.look}`).toBe(true)
        }
      }
    }
  })
}

test('conveyors have a cover where they connect, and a wall elsewhere', () => {
  const sides = { front: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] }
  for (const [name, open] of [
    ['Straight 0.5', 'front back'], ['Straight 2.5', 'front back'], ['Curved 0.5', 'front up'], ['Curved 2', 'front up'],
    ['T-Junction 0.5', 'front left right'], ['T-Junction 2.5', 'back left right'], ['Cross Junction 0.5', 'front back left right'],
    ['Cross Junction 2.5', 'front back left right'], ['Node Junction 0.5', Object.keys(sides).join(' ')], ['Node Junction 2.5', Object.keys(sides).join(' ')],
  ]) {
    const { box, pieces } = made.find((m) => m.name === `Conveyor ${name} m`)!
    // The middle of a pipe: where the bend's or junction's arms meet.
    const pipe = Math.min(box[3] - box[0], box[4] - box[1], box[5] - box[2]) / 2
    const hub = [0, 1, 2].map((a) => {
      const [low, high] = [['left', 'right'], ['down', 'up'], ['front', 'back']][a].map((side) => open.includes(side))
      return low === high ? (box[a] + box[a + 3]) / 2 : low ? box[a + 3] - pipe : box[a] + pipe
    })
    for (const [side, way] of Object.entries(sides)) {
      const from = new Vector3(...hub).addScaledVector(new Vector3(...way), 10)
      const seen = hit(pieces, from, new Vector3(...way).negate())
      expect(seen?.look, `${name}, ${side}`).toBe(open.split(' ').includes(side) ? 'metal' : 'paint')
    }
  }
})
