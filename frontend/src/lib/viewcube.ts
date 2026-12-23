// The cube that shows how the ship is turned, and from where a click on it looks. No drawing
// in here.
import type { Cells } from './edit.ts'

/** An axis of the ship and the way along it. */
type Way = readonly [axis: number, way: number]
export interface CubeSide {
  name: string
  axis: number
  /** Where the side looks, and where its right and upper edge are, in the ship. */
  out: Cells; right: Cells; up: Cells
  /** From where each of its nine parts looks at the ship, row by row. The middle one is the
   *  side itself, the others are shared edges and corners. */
  parts: Cells[]
}

const vector = ([axis, way]: Way, by = 1) => [0, 1, 2].map((a) => (a === axis ? way * by : 0)) as Cells
const cross = (a: Cells, b: Cells) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map((v) => v + 0) as Cells

/** The sides of the cube for a ship with its front and right somewhere. */
export function cubeSides({ front, right, top }: { front: Way; right: Way; top: Way }): CubeSide[] {
  const side = (name: string, way: Way, by: number, up: Cells): CubeSide => {
    const out = vector(way, by), beside = cross(up, out)
    const parts = [1, 0, -1].flatMap((y) => [-1, 0, 1].map((x) => out.map((v, a) => v + x * beside[a] + y * up[a]) as Cells))
    return { name, axis: way[0], out, right: beside, up, parts }
  }
  const sky = vector(top)
  return [
    side('Front', front, 1, sky), side('Back', front, -1, sky), side('Left', right, -1, sky), side('Right', right, 1, sky),
    side('Top', top, 1, vector(front, -1)), side('Bottom', top, -1, vector(front)),
  ]
}

/** A direction of the ship as the page counts: right, down and towards the viewer. */
export const onScreen = (v: Cells, [right, up, near]: [Cells, Cells, Cells]): Cells => {
  const along = (w: Cells) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2]
  return [along(right), -along(up), along(near)]
}

/** The place of a side in the cube, whose own axes are those of the ship with y down. */
export function sideStyle({ out, right, up }: CubeSide, half: number) {
  const flip = ([x, y, z]: Cells, by = 1) => [x * by, -y * by, z * by].map((v) => v + 0)
  return `matrix3d(${[...flip(right), 0, ...flip(up, -1), 0, ...flip(out), 0, ...flip(out, half), 1]})`
}
