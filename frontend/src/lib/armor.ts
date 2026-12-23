// The shapes of armor blocks, worked out from their corners. Only ship3d.ts loads this file.
import { type BufferGeometry, Vector3 } from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

/** Corners in a cube from 0 to 1, as x, y and z: to the right, up and to the back. h is
 *  the middle. All of these shapes bulge outward everywhere, so the corners are enough. */
const FLAT: Record<string, string> = {
  'Cube|Half|Slab Thick|Slab Thin': '000 001 010 011 100 101 110 111',
  'Slope': '000 001 010 100 101 110',
  'Corner': '000 001 010 100',
  'Inverted Corner|Wide Half Corner Base': '000 001 010 100 101 110 111',
  'Half Corner|Wide Half Corner Tip|Long Slope Corner Tip': '001 100 101 111',
  'Half Long Slope|Wide Half Slope': '000 001 011 100 101 111',
  'Half Tall Slope': '001 011 100 101 110 111',
  'Half Slope Inverted': '000 001 0h0 01h 011 100 101 1h0 11h 111',
  'Half Slope Corner Inverted': '000 001 0h0 01h 011 h10 100 101 110 111',
  'Long Slope Corner Base': '00h 001 0h1 100 101 111',
  'Long Slope Inverted Corner Base': '000 001 0h0 01h 011 100 101 110 111',
  'Long Slope Inverted Corner Tip': '000 001 0h0 h10 100 101 110 111',
  'Slope Transition': '000 001 0h1 100 101 111',
  'Slope Transition Mirrored': '000 001 011 100 101 1h1',
  'Slope Transition Base': '000 001 010 011 100 101 1h1',
  'Slope Transition Base Mirrored': '000 001 010 011 100 101 1h0',
  'Slope Transition Tip': '00h 001 011 100 101 111',
  'Slope Transition Tip Mirrored': '000 001 011 10h 101 111',
}

/** Flat pieces of a quarter circle. */
const STEPS = 12
const arc = <T>(point: (sin: number, cos: number) => T) =>
  Array.from({ length: STEPS + 1 }, (_, i) => point(Math.sin((i / STEPS) * Math.PI / 2), Math.cos((i / STEPS) * Math.PI / 2)))

const ROUND: Record<string, () => Vector3[]> = {
  // A quarter of a cylinder around the lower edge on the right.
  'Round Slope': () => arc((s, c) => [new Vector3(1 - c, s, 0), new Vector3(1 - c, s, 1)]).flat().concat(corners('100 101')),
  // An eighth of a ball around a corner.
  'Round Corner': () => arc((up, flat) => arc((s, c) => new Vector3(flat * s, up, 1 - flat * c))).flat().concat(corners('001')),
  // What joins two round slopes: a cube that ends in arcs around one corner.
  'Round Inverted Corner': () => [
    ...arc((s, c) => [new Vector3(0, s, 1 - c), new Vector3(1 - c, s, 0), new Vector3(1 - s, 1, 1 - c)]).flat(),
    ...corners('000 001 100 101 011 110 111'),
  ],
}

const corners = (list: string) => list.split(' ').map((c) => new Vector3(...[...c].map((v) => (v === 'h' ? 0.5 : Number(v)))))

const points = new Map(Object.entries(FLAT).flatMap(([names, list]) => names.split('|').map((name) => [name, () => corners(list)] as const)))
for (const [name, list] of Object.entries(ROUND)) points.set(name, list)

/** An armor block's shape in a box, or nothing for other blocks. The box is in metres. */
export function armor(name: string, [x0, y0, z0, x1, y1, z1]: number[]): BufferGeometry | undefined {
  const list = points.get(name.match(/^(?:(?:Light|Heavy) Armor|Detailing) (.+) [\d.]+ m$/)?.[1] ?? '')
  // Round sides look smooth, edges stay sharp.
  return list && toCreasedNormals(new ConvexGeometry(list()).scale(x1 - x0, y1 - y0, z1 - z0).translate(x0, y0, z0), 0.5)
}
