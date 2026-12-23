// Draws models as a picture without a browser, to compare a recipe with the block in the game:
//
//   bun tools/look.ts picture.png "Reactor 2.5 m" "Battery 0.5 m"
//
// Every block gets a row: the game's model from MODELS_DIR on the left if there is one, our own
// on the right. Each is seen from the front, the right and above, from the back, the left and
// above, and from the front, the left and below. A red line points to the front, a green one up.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { Matrix4, Vector3 } from 'three'
import { type Look, recipe } from '../src/lib/recipes.ts'
import list from '../src/lib/shapes.json'

const SIZE = 300
const COLORS: Record<Look, [number, number, number]> = {
  paint: [205, 210, 215], dark: [82, 87, 91], metal: [150, 153, 156], black: [45, 45, 50], copper: [200, 140, 100],
  yellow: [220, 170, 45], light: [150, 235, 255], glass: [130, 185, 200], white: [235, 235, 230],
}
type Triangles = { look: string; points: ArrayLike<number> }[]
const folder = process.env.MODELS_DIR ?? `${import.meta.dir}/../../models/1`

function game(name: string): Triangles | undefined {
  const file = `${folder}/${name.replaceAll('/', '-')}.glb`
  if (!existsSync(file)) return
  const data = readFileSync(file), end = 20 + data.readUInt32LE(12), g = JSON.parse(data.toString('utf8', 20, end))
  const read = (n: number) => {
    const a = g.accessors[n], v = g.bufferViews[a.bufferView], from = end + 8 + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const wide = { SCALAR: 1, VEC3: 3 }[a.type as string]!, bytes = data.buffer.slice(data.byteOffset + from, data.byteOffset + from + a.count * wide * (a.componentType === 5123 ? 2 : 4))
    return a.componentType === 5126 ? new Float32Array(bytes) : a.componentType === 5123 ? new Uint16Array(bytes) : new Uint32Array(bytes)
  }
  return g.meshes.flatMap((m: any) => m.primitives.map((p: any) => {
    const at = read(p.attributes.POSITION), order = read(p.indices)
    return { look: g.materials[p.material].name, points: [...order].flatMap((i) => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]) }
  }))
}

const [out, ...names] = process.argv.slice(2)
const width = SIZE * 6, height = SIZE * names.length
const pixels = new Uint8Array(width * height * 3).fill(28)

function draw(parts: Triangles, box: number[], from: Vector3, left: number, top: number) {
  const middle = new Vector3((box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2)
  const reach = new Vector3(box[3] - box[0], box[4] - box[1], box[5] - box[2]).length() / 2
  const view = new Matrix4().lookAt(from, new Vector3(), new Vector3(0, 1, 0)).invert()
  const depth = new Float32Array(SIZE * SIZE).fill(-1e9), scale = (SIZE * 0.47) / reach
  const see = (x: number, y: number, z: number) => {
    const v = new Vector3(x, y, z).sub(middle).applyMatrix4(view)
    return [SIZE / 2 + v.x * scale, SIZE / 2 - v.y * scale, v.z]
  }
  const triangle = (p: number[][], color: number[], clear: boolean) => {
    const [a, b, c] = p, area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (Math.abs(area) < 1e-9) return
    const u = new Vector3(b[0] - a[0], a[1] - b[1], (b[2] - a[2]) * scale), v = new Vector3(c[0] - a[0], a[1] - c[1], (c[2] - a[2]) * scale)
    const n = u.cross(v).normalize()
    // Inner sides are pink, so that holes are easy to see.
    const lit = 0.35 + 0.65 * Math.max(0, n.dot(new Vector3(0.35, 0.65, 0.68))), shade = n.z > 0 || clear ? color.map((q) => q * lit) : [255, 0, 160]
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(SIZE - 1, Math.max(a[1], b[1], c[1])); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(SIZE - 1, Math.max(a[0], b[0], c[0])); x++) {
        const s = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area, t = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
        if (s < 0 || t < 0 || s + t > 1) continue
        const z = s * a[2] + t * b[2] + (1 - s - t) * c[2], i = y * SIZE + x
        if (z <= depth[i]) continue
        if (!clear) depth[i] = z
        const o = ((top + y) * width + left + x) * 3
        for (let k = 0; k < 3; k++) pixels[o + k] = clear ? pixels[o + k] * 0.65 + shade[k] * 0.35 : shade[k]
      }
    }
  }
  for (const clear of [false, true]) for (const { look, points } of parts) {
    if ((look === 'glass') !== clear) continue
    for (let i = 0; i < points.length; i += 9) triangle([0, 3, 6].map((o) => see(points[i + o], points[i + o + 1], points[i + o + 2])), COLORS[look as Look] ?? [255, 120, 0], clear)
  }
  const mark = (to: Vector3, color: number[]) => {
    for (let s = 0; s < 1; s += 0.004) {
      const v = to.clone().multiplyScalar(s * 32).applyMatrix4(view), o = ((top + Math.round(SIZE - 36 - v.y)) * width + left + 36 + Math.round(v.x)) * 3
      for (const k of [0, 1, 2]) pixels[o + k] = pixels[o + 3 + k] = color[k]
    }
  }
  mark(new Vector3(0, 0, -1), [255, 60, 60])
  mark(new Vector3(0, 1, 0), [60, 255, 90])
}

names.forEach((name, row) => {
  const whole = (list.blocks as Record<string, number[]>)[name]
  if (!whole) throw new Error(`There is no block called ${name}`)
  const box = whole.map((v) => v / 1000)
  const ours = recipe(name, box)?.map(({ look, geometry }) => ({ look, points: (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position').array }))
  const count = (t?: Triangles) => t?.reduce((n, p) => n + p.points.length / 9, 0) ?? 0
  const real = game(name)
  console.log(`${name}: ${count(real)} triangles in the game's model, ${count(ours)} in ours`)
  ;[real, ours].forEach((parts, side) => [[0.7, 0.6, -1], [-0.7, 0.6, 1], [-0.7, -0.6, -1]].forEach((from, n) => {
    if (parts) draw(parts, box, new Vector3(...from).normalize(), (side * 3 + n) * SIZE, row * SIZE)
  }))
})

// A PNG file by hand: three chunks with their checksums.
const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  sum.writeUInt32BE(Bun.hash.crc32(body))
  return Buffer.concat([size, body, sum])
}
const head = Buffer.alloc(13)
head.writeUInt32BE(width, 0)
head.writeUInt32BE(height, 4)
head.set([8, 2, 0, 0, 0], 8)
const rows = Buffer.alloc((width * 3 + 1) * height)
for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1)
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())]))
