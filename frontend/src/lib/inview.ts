// Draws only what the camera sees, and what is far away in less detail, for ship3d.ts.
// The time for a picture depends on the number of triangles, also of those that end up
// off the screen. Testing each block would take too long, so the ship is split into areas.
import { Box3, Frustum, InstancedBufferAttribute, Matrix4, type PerspectiveCamera, Vector3 } from 'three'

/** Metres. */
const AREA = 12
/** Less detail is enough where a metre has fewer pixels than this. */
const FINE = 20

const HIDDEN = 0, NEAR = 1, FAR = 2

/** What to draw of a kind: everything, for simple shapes that are drawn faster than sorted,
 *  or what is in view, with a model of its own for what is far away or without one. */
export type Choice = 'all' | 'view' | 'split'

/** The blocks that are drawn, as the graphics card gets them. */
export interface Drawn {
  matrices: InstancedBufferAttribute
  colors: InstancedBufferAttribute
  count: number
  /** Which block of the crowd is in which place. */
  slots: Int32Array
}
export const drawn = (room: number): Drawn => ({
  matrices: new InstancedBufferAttribute(new Float32Array(room * 16), 16),
  colors: new InstancedBufferAttribute(new Float32Array(room * 3), 3),
  count: 0,
  slots: new Int32Array(room),
})

/** All blocks of one kind. */
export interface Crowd {
  /** The first of its places that are in use hold a block each. */
  matrices: InstancedBufferAttribute
  colors: InstancedBufferAttribute
  ids: number[]
  /** How far the block goes from its zero point, in metres. */
  reach: number
  near: Drawn
  far: Drawn
  /** What was known when it was sorted the last time. */
  sorted?: { version: number; reach: number; areas: Int32Array; fresh: boolean; turn: number; how?: Choice }
}

export class InView {
  private index = new Map<number, number>()
  private boxes: Box3[] = []
  private states: number[] = []
  /** Counts how often other areas came into view. */
  private turn = 0
  private frustum = new Frustum()

  /** Sorts the blocks that a camera sees into near and far. height is that of the picture in
   *  pixels. Returns the crowds of which others are drawn now. */
  update<C extends Crowd>(crowds: C[], camera: PerspectiveCamera, height: number, how: (c: C) => Choice): C[] {
    for (const c of crowds) if (c.sorted?.version !== c.matrices.version || c.sorted.reach !== c.reach) this.place(c)
    this.look(camera, height)
    return crowds.filter((c) => this.sort(c, how(c)))
  }

  /** Finds the area of each block. Areas only ever grow, which does no harm. */
  private place(c: Crowd) {
    // Only the sorted lists go to the graphics card, so nobody else would clear these.
    c.matrices.clearUpdateRanges()
    c.colors.clearUpdateRanges()
    const m = c.matrices.array, areas = new Int32Array(c.ids.length), at = new Vector3(), corner = new Vector3()
    for (let slot = 0; slot < areas.length; slot++) {
      // This is how the section hides a block.
      if (!m[slot * 16 + 15]) {
        areas[slot] = -1
        continue
      }
      at.fromArray(m, slot * 16 + 12)
      const key = (Math.floor(at.x / AREA) * 65536 + Math.floor(at.y / AREA)) * 65536 + Math.floor(at.z / AREA)
      let i = this.index.get(key)
      if (i === undefined) {
        i = this.boxes.push(new Box3()) - 1
        this.index.set(key, i)
        this.states.push(HIDDEN)
      }
      this.boxes[i].expandByPoint(corner.copy(at).addScalar(c.reach)).expandByPoint(corner.copy(at).subScalar(c.reach))
      areas[slot] = i
    }
    c.sorted = { version: c.matrices.version, reach: c.reach, areas, fresh: true, turn: -1 }
  }

  private look(camera: PerspectiveCamera, height: number) {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld)
    const far = height / (2 * Math.tan((camera.fov * Math.PI) / 360) * FINE)
    let changed = false
    this.boxes.forEach((box, i) => {
      const state = !this.frustum.intersectsBox(box) ? HIDDEN : box.distanceToPoint(eye) > far ? FAR : NEAR
      if (state === this.states[i]) return
      this.states[i] = state
      changed = true
    })
    if (changed) this.turn++
  }

  private sort(c: Crowd, how: Choice) {
    const s = c.sorted!
    if (!s.fresh && s.how === how && (how === 'all' || s.turn === this.turn)) return false
    const { states } = this
    const near = this.fill(c, c.near, (area) => (how === 'all' ? area >= 0 : states[area] === NEAR || (how === 'view' && states[area] === FAR)))
    const far = this.fill(c, c.far, (area) => how === 'split' && states[area] === FAR)
    Object.assign(s, { fresh: false, turn: this.turn, how })
    return near || far
  }

  private fill(c: Crowd, to: Drawn, takes: (area: number) => boolean) {
    const { areas, fresh } = c.sorted!
    let count = 0, same = !fresh
    for (let slot = 0; slot < areas.length; slot++) {
      if (!takes(areas[slot])) continue
      if (to.slots[count] !== slot || count >= to.count) {
        to.slots[count] = slot
        same = false
      }
      count++
    }
    if (same && count === to.count) return false
    to.count = count
    // Fewer than before, but those are still the first ones.
    if (same) return true
    for (const [from, out, size] of [[c.matrices, to.matrices, 16], [c.colors, to.colors, 3]] as const) {
      const a = from.array, b = out.array
      for (let n = 0, at = 0; n < count; n++) for (let i = to.slots[n] * size, end = i + size; i < end;) b[at++] = a[i++]
      out.clearUpdateRanges()
      out.addUpdateRange(0, count * size)
      out.needsUpdate = true
    }
    return true
  }
}
