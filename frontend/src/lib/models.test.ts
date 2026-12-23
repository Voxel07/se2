// Checks the files that Blender exports to models/.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { modelName } from './ship3d.ts'
import list from './shapes.json'

interface Gltf {
  materials: { name: string }[]
  nodes: { mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes: { primitives: { attributes: { POSITION: number }; indices: number }[] }[]
  accessors: { count: number; min: number[]; max: number[] }[]
}

const folder = `${import.meta.dir}/models/`
const boxes = Object.fromEntries(Object.entries(list.blocks as Record<string, number[]>).map(([name, box]) => [modelName(name), box]))

for (const file of readdirSync(folder)) {
  test(`${file} fits its block`, () => {
    const data = readFileSync(folder + file)
    const g: Gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)))
    const box = boxes[file.replace(/\.glb$/, '')]
    expect(box).toBeDefined()
    // One mesh around the block's position, with a part for each material.
    expect(g.nodes).toHaveLength(1)
    expect([g.nodes[0].translation, g.nodes[0].rotation, g.nodes[0].scale]).toEqual([undefined, undefined, undefined])
    const parts = g.meshes[0].primitives
    expect(parts).toHaveLength(g.materials.length)
    for (const m of g.materials) expect(['paint', 'dark', 'metal', 'black', 'glass', 'light', 'copper', 'white', 'yellow']).toContain(m.name)
    for (let a = 0; a < 3; a++) {
      const at = parts.map((p) => g.accessors[p.attributes.POSITION])
      expect(Math.abs(Math.min(...at.map((p) => p.min[a])) * 1000 - box[a])).toBeLessThan(20)
      expect(Math.abs(Math.max(...at.map((p) => p.max[a])) * 1000 - box[a + 3])).toBeLessThan(20)
    }
    expect(parts.reduce((n, p) => n + g.accessors[p.indices].count / 3, 0)).toBeLessThan(2000)
  })
}
