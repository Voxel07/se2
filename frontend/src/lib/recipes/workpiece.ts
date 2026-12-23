// What recipes are made with: a workpiece that collects triangles by material.
import { BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

/** The same materials that genmodels uses. The view gives "paint" the block's colour. */
export type Look = 'paint' | 'dark' | 'metal' | 'black' | 'copper' | 'yellow' | 'light' | 'glass' | 'white'
export type Piece = { look: Look; geometry: BufferGeometry }

export type Point = [x: number, y: number]
export type Place = [x: number, y: number, z: number]
/** A distance along the axis, and how wide the outline is there. */
export type Step = [z: number, r: number]

export const QUARTER = Math.PI / 2

/** Outlines run counterclockwise and reach from -1 to 1. */
export const round = (corners: number): Point[] => Array.from({ length: corners }, (_, i) => {
  const a = (i / corners) * 4 * QUARTER
  return [Math.cos(a), Math.sin(a)]
})
/** A square without its corners. */
export const cutSquare = (cut: number): Point[] => {
  const c = 1 - cut
  return [[1, -c], [1, c], [c, 1], [-c, 1], [-1, c], [-1, -c], [-c, -1], [c, -1]]
}

/** Makes an outline wider without making its corners or arcs wider. */
export const widen = (outline: Point[], by: number): Point[] => outline.map(([x, y]) => [(x + (Math.abs(x) < 1e-6 ? 0 : Math.sign(x) * (by - 1))) / by, y])
export const half = (outline: Point[]) => outline.filter((_, i) => i % 2 === 0)

const point = new Vector3()

/** Collects triangles by material. at says where parts go and how large they get. */
export class Workpiece {
  private corners = new Map<Look, number[]>()

  constructor(public at = new Matrix4()) {}

  private add(look: Look, points: number[]) {
    const list = this.corners.get(look) ?? []
    this.corners.set(look, list)
    for (let i = 0; i < points.length; i += 3) list.push(...point.fromArray(points, i).applyMatrix4(this.at).toArray())
  }

  /** Follows the steps with an outline, as on a lathe. Outer sides go from the front to
   *  the back and inner ones return, so that all of them face outward. */
  turn(look: Look, outline: Point[], steps: Step[]) {
    for (let s = 1; s < steps.length; s++) {
      const [z0, r0] = steps[s - 1], [z1, r1] = steps[s]
      outline.forEach(([ax, ay], i) => {
        const [bx, by] = outline[(i + 1) % outline.length]
        const a = [ax * r0, ay * r0, z0], b = [bx * r0, by * r0, z0], c = [bx * r1, by * r1, z1], d = [ax * r1, ay * r1, z1]
        if (r0) this.add(look, [...a, ...b, ...c])
        if (r1) this.add(look, [...a, ...c, ...d])
      })
    }
  }

  /** A box, repeated around the axis. */
  boxes(look: Look, [x0, y0, z0]: number[], [x1, y1, z1]: number[], count = 1, start = 0) {
    const c = (i: number) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0]
    const sides = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    for (let n = 0; n < count; n++) {
      const a = start + (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (i: number) => { const [x, y, z] = c(i); return [x * cos - y * sin, x * sin + y * cos, z] }
      for (const [p, q, r, s] of sides) this.add(look, [...at(p), ...at(q), ...at(r), ...at(p), ...at(r), ...at(s)])
    }
  }

  /** Flat markings that face away from the axis at a distance of r, repeated around it. */
  marks(look: Look, r: number, [y0, y1]: Point, [z0, z1]: Point, count = 4, start = 0) {
    for (let n = 0; n < count; n++) {
      const a = start + (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (y: number, z: number) => [r * cos - y * sin, r * sin + y * cos, z]
      const [p, q, s, t] = [at(y0, z0), at(y1, z0), at(y1, z1), at(y0, z1)]
      this.add(look, [...p, ...q, ...s, ...p, ...s, ...t])
    }
  }

  /** A flat pipe on two or four sides, along points of distance from the middle and rising z. */
  pipe(look: Look, r: number, path: Point[], half: number, count: number) {
    for (let n = 0; n < count; n++) {
      const a = (n / count) * 4 * QUARTER, cos = Math.cos(a), sin = Math.sin(a)
      const at = (y: number, z: number) => [r * cos - y * sin, r * sin + y * cos, z]
      for (let i = 1; i < path.length; i++) {
        const [y0, z0] = path[i - 1], [y1, z1] = path[i]
        const [p, q, s, t] = [at(y0 - half, z0), at(y0 + half, z0), at(y1 + half, z1), at(y1 - half, z1)]
        this.add(look, [...p, ...q, ...s, ...p, ...s, ...t])
      }
    }
  }

  /** One arm of a bend whose other arm goes to y. They meet halfway between the two, and
   *  the outer edge is cut off like the others. The first arm closes that. */
  bend(look: Look, cut: number, r: number, end: number, first: boolean) {
    const outline = cutSquare(cut), from = (y: number) => Math.max(y, cut - 1) * r
    outline.forEach(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length]
      const a = [ax * r, ay * r, from(ay)], b = [bx * r, by * r, from(by)], c = [bx * r, by * r, end], d = [ax * r, ay * r, end]
      this.add(look, [...a, ...b, ...c, ...a, ...c, ...d])
      if (!first || Math.max(ay, by) > cut - 1) return
      const [e, f] = [[b[0], b[2], b[1]], [a[0], a[2], a[1]]]
      this.add(look, [...b, ...a, ...f, ...b, ...f, ...e])
    })
  }

  /** Blades of a fan: flat, and pitched like a propeller's. */
  blades(look: Look, count: number, r0: number, r1: number, z0: number, z1: number) {
    for (let n = 0; n < count; n++) {
      const at = (r: number, turn: number, z: number) => {
        const a = ((n + turn) / count) * 4 * QUARTER
        return [Math.cos(a) * r, Math.sin(a) * r, z]
      }
      const [a, b, c, d] = [at(r0, 0, z0), at(r1, 0, z0), at(r1, 0.8, z1), at(r0, 0.8, z1)]
      this.add(look, [...a, ...c, ...b, ...a, ...d, ...c])
    }
  }

  /** A solid that bulges outward everywhere, from its corners. */
  solid(look: Look, corners: Place[]) {
    this.add(look, [...new ConvexGeometry(corners.map((c) => new Vector3(...c))).getAttribute('position').array])
  }

  /** A box between two corners. */
  box = (look: Look, from: Place, to: Place) => this.boxes(look, from, to)

  /** A round bar from one place to another, closed at both ends. It may get narrower. */
  rod(look: Look, from: Place, to: Place, r: number, end = r, sides = 8) {
    const a = new Vector3(...from), way = new Vector3(...to).sub(a), before = this.at, long = way.length()
    const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), way.divideScalar(long))
    this.at = before.clone().multiply(new Matrix4().compose(a, turn, new Vector3(1, 1, 1)))
    this.turn(look, round(sides), [[0, 0], [0, r], [long, end], [long, 0]])
    this.at = before
  }

  /** Does something with the parts moved, and turned by quarters about an axis. */
  placed(to: Place, axis: 'x' | 'y' | 'z', quarters: number, work: () => void) {
    const before = this.at, turn = new Matrix4()[`makeRotation${axis.toUpperCase() as 'X' | 'Y' | 'Z'}`](quarters * QUARTER)
    this.at = before.clone().multiply(turn.setPosition(...to))
    work()
    this.at = before
  }

  finish(): Piece[] {
    return [...this.corners].map(([look, points]) => {
      const flat = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
      // Round sides look smooth, edges stay sharp.
      return { look, geometry: toCreasedNormals(flat, 0.5) }
    })
  }
}

/** The same recipe facing the other way. Some blocks of a family are turned in the game. */
export const reversed = (make: (w: Workpiece, from: Place, to: Place) => void) => (w: Workpiece, from: Place, to: Place) =>
  w.placed([from[0] + to[0], 0, from[2] + to[2]], 'y', 2, () => make(w, from, to))
