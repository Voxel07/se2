// Keeps the point that the view turns around on what the user points at. OrbitControls zooms
// up to that point and no further, and moves slower the closer it is. Without this, the view
// got stuck in front of everything that was behind it.
import { MOUSE, type PerspectiveCamera, Vector3 } from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'

interface Point { x: number; y: number }

/** The nearest that the view zooms from, in metres. A step is a tenth of the way, so it never
 *  becomes too small to go on, and the view gets through a wall. */
const NEAR = 1
/** The nearest point to turn around or to move with. */
export const CLOSEST = 0.1

/** depthAt says how far ahead something is at a point of the page, in metres. */
export function steer(controls: OrbitControls, camera: PerspectiveCamera, canvas: HTMLElement, depthAt: (p: Point) => number | undefined, signal: AbortSignal) {
  controls.minDistance = CLOSEST
  controls.zoomSpeed = 2
  const ahead = new Vector3()
  const focus = (depth: number | undefined, least: number) => {
    // Beside the ship it goes on as before.
    const far = Math.max(least, depth ?? camera.position.distanceTo(controls.target))
    controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(ahead), Math.min(far, controls.maxDistance))
  }
  const middle = (): Point => {
    const r = canvas.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  // They have to come before those of the controls.
  const early = { signal, capture: true, passive: true }
  canvas.addEventListener('wheel', (e) => {
    if (controls.enabled) focus(depthAt({ x: e.clientX, y: e.clientY }), NEAR)
  }, early)
  canvas.addEventListener('pointerdown', (e) => {
    const p = { x: e.clientX, y: e.clientY }, button = [controls.mouseButtons.LEFT, controls.mouseButtons.MIDDLE, controls.mouseButtons.RIGHT][e.button]
    // Shift swaps moving and turning. The first finger turns, the second one moves and zooms.
    const moves = e.pointerType === 'touch' ? !e.isPrimary : (button === MOUSE.PAN) !== (e.shiftKey || e.ctrlKey || e.metaKey)
    if (moves) focus(depthAt(p), CLOSEST)
    // It turns around the middle, so that this stays where it is.
    else focus(depthAt(middle()) ?? depthAt(p), CLOSEST)
  }, early)
}
