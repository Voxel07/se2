import { expect, test } from 'bun:test'
import { MOUSE, PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { steer } from './steering.ts'

/** As much of a canvas as the controls need. */
class Canvas extends EventTarget {
  style = {}
  clientWidth = 1000
  clientHeight = 800
  ownerDocument = new EventTarget()
  getRootNode() { return new EventTarget() }
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 800 } }
  send(type: string, x: number, y: number, more = {}) {
    const values = { clientX: x, clientY: y, pageX: x, pageY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, deltaY: 0, deltaMode: 0, shiftKey: false, ctrlKey: false, metaKey: false, ...more }
    // The controls listen on the document while a button is down.
    const to = type === 'pointermove' || type === 'pointerup' ? this.ownerDocument : this
    to.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values))
  }
}

/** A wall 40 m away, across the view, while the view turns around a point 10 m away. */
function wall(steered = true) {
  const canvas = new Canvas(), camera = new PerspectiveCamera(45, 1000 / 800, 0.1, 1000), element = canvas as unknown as HTMLElement
  camera.position.set(0, 0, 40)
  const controls = new OrbitControls(camera, element)
  controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN }
  controls.zoomToCursor = true
  controls.minDistance = 0.25
  controls.maxDistance = 500
  controls.target.set(0, 0, 30)
  controls.update()
  const ray = (x: number, y: number) => new Vector3((x / 1000) * 2 - 1, 1 - (y / 800) * 2, 0.5).unproject(camera).sub(camera.position).normalize()
  /** The place on the wall at a point of the page. */
  const on = (x: number, y: number) => { const way = ray(x, y); return camera.position.clone().addScaledVector(way, -camera.position.z / way.z) }
  if (steered) steer(controls, camera, element, ({ x, y }) => {
    camera.updateMatrixWorld()
    const far = on(x, y).sub(camera.position).dot(camera.getWorldDirection(new Vector3()))
    return far > 0 ? far : undefined
  }, new AbortController().signal)
  return { canvas, camera, controls, on }
}

test('zooming goes on up to what is pointed at', () => {
  const plain = wall(false), better = wall()
  for (const { canvas } of [plain, better]) for (let n = 0; n < 60; n++) canvas.send('wheel', 700, 300, { deltaY: -100 })
  // The controls alone get stuck before the wall.
  expect(plain.camera.position.z).toBeGreaterThan(28)
  expect(better.camera.position.z).toBeLessThan(1)
})

test('what is pointed at stays under the pointer while zooming', () => {
  const { canvas, camera, on } = wall(), at = on(700, 300)
  for (let n = 0; n < 20; n++) canvas.send('wheel', 700, 300, { deltaY: n % 5 ? -100 : 100 })
  camera.updateMatrixWorld()
  expect(on(700, 300).distanceTo(at)).toBeLessThan(1e-6)
})

test('moving the view keeps to the pointer at every distance', () => {
  for (const notches of [0, 10, 25]) {
    const { canvas, camera, on } = wall()
    for (let n = 0; n < notches; n++) canvas.send('wheel', 700, 300, { deltaY: -100 })
    camera.updateMatrixWorld()
    const at = on(500, 400)
    canvas.send('pointerdown', 500, 400, { button: 1 })
    canvas.send('pointermove', 650, 480, { button: 1 })
    canvas.send('pointerup', 650, 480, { button: 1 })
    camera.updateMatrixWorld()
    expect(on(650, 480).distanceTo(at)).toBeLessThan(1e-6)
  }
})

test('turning keeps the middle where it is', () => {
  const { canvas, camera, on } = wall()
  for (let n = 0; n < 15; n++) canvas.send('wheel', 700, 300, { deltaY: -100 })
  camera.updateMatrixWorld()
  const at = on(500, 400), from = camera.position.clone()
  canvas.send('pointerdown', 200, 200)
  canvas.send('pointermove', 260, 240)
  canvas.send('pointerup', 260, 240)
  camera.updateMatrixWorld()
  expect(camera.position.distanceTo(from)).toBeGreaterThan(0.5)
  expect(on(500, 400).distanceTo(at)).toBeLessThan(1e-6)
})
