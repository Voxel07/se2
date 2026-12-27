// The 3D picture of a ship. Only this file, armor.ts, cutaway.ts, inview.ts, recipes.ts and steering.ts use
// three.js. They are loaded when somebody opens a ship, so that the other pages stay small.
import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, DataTexture, DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight,
  InstancedBufferAttribute, InstancedMesh, LineBasicMaterial, LineSegments, EdgesGeometry, LinearFilter,
  LinearMipmapLinearFilter, type Material, Matrix4, Mesh, MOUSE, MeshStandardMaterial, PerspectiveCamera, Points, PointsMaterial, Quaternion, Raycaster,
  Scene, Spherical, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { armor } from './armor.ts'
import { Cutaway } from './cutaway.ts'
import { FrameRate } from './framerate.ts'
import { type Choice, type Crowd, type Drawn, drawn, InView } from './inview.ts'
import { type Block, type Box, type Cells, type Cut, type Hit, moved, Ship } from './edit.ts'
import { type Look, recipe } from './recipes.ts'
import { CLOSEST, steer } from './steering.ts'
import list from './shapes.json'

/** Written by backend/cmd/genmodels, which explains the numbers. */
const shapes = list as { blocks: Record<string, number[]> }

/** Metres. */
const CELL = 0.25
const BARE = '#9aa3a8'
/** Triangles. A shape with fewer costs less to draw than to leave out. */
const SIMPLE = 200

/** All blocks of one name. */
interface Kind extends Crowd {
  name: string
  /** Which block of the ship is in which place of the lists below. */
  ids: number[]
  matrices: InstancedBufferAttribute
  colors: InstancedBufferAttribute
  simple: InstancedMesh
  /** Our own model, a mesh for each material. */
  own?: Group
  /** The game's, and the one with less detail for blocks far away. */
  real: Model
  rough: Model
}
/** What is shown comes from one address. The next one may be on its way already. */
interface Model { group?: Group; shown?: string; next?: string }

/** A piece of a model, in one material. */
interface Part { geometry: BufferGeometry; material: Material; paint: boolean }

/** What the pointer is on: a block that can be edited, one of a docked ship, or the
 *  floor, all in cells. */
export interface Spot {
  hit?: Hit; docked?: number; floor?: Cells
  /** A corner that turns blocks when it is dragged: 1 or -1 for each axis. */
  corner?: Cells
}
/** A point of the page. */
export interface Point { x: number; y: number }
/** What a drag does that does not turn the view. wide says whether Ctrl is held. */
export interface Drag { move(p: Point, wide: boolean): void; end(done: boolean): void }
/** An axis of the ship and the way along it. */
export type Way = [axis: number, way: number]

const trianglesOf = (l: BufferGeometry[]) => l.reduce((n, g) => n + (g.index ?? g.getAttribute('position')).count / 3, 0)
/** How far a shape goes from its zero point. */
function reachOf(g: BufferGeometry) {
  if (!g.boundingSphere) g.computeBoundingSphere()
  return g.boundingSphere!.center.length() + g.boundingSphere!.radius
}

/** White with a darker rim. Boxes that touch would melt into one without it. */
function rim() {
  const size = 64
  const data = new Uint8Array(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const edge = Math.min(x, y, size - 1 - x, size - 1 - y)
    if (edge < 3) data.fill(edge < 2 ? 120 : 190, (y * size + x) * 4, (y * size + x) * 4 + 3)
  }
  const t = new DataTexture(data, size, size)
  t.colorSpace = SRGBColorSpace
  t.generateMipmaps = true
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

/** In metres. Blocks from mods or newer versions of the game are shown as one cell. */
const boxOf = (name: string) => (shapes.blocks[name] ?? [-125, -125, -125, 125, 125, 125]).map((v) => v / 1000)

/** A block's simple shape: armor as it is, a box for the others. */
export function simpleShape(name: string): { geometry: BufferGeometry; box: boolean } {
  const box = boxOf(name), solid = armor(name, box)
  if (solid) return { geometry: solid, box: false }
  const [x0, y0, z0, x1, y1, z1] = box
  return { geometry: new BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), box: true }
}

/** Of our own models. The same as in genmodels, whose colours are linear, too. */
const LOOKS: Record<Look, { color: [number, number, number]; metalness: number; roughness: number; glows?: boolean; opacity?: number }> = {
  paint: { color: [1, 1, 1], metalness: 0.2, roughness: 0.6 },
  dark: { color: [0.085, 0.095, 0.105], metalness: 0.3, roughness: 0.6 },
  metal: { color: [0.42, 0.44, 0.46], metalness: 0.5, roughness: 0.45 },
  black: { color: [0.03, 0.03, 0.035], metalness: 0, roughness: 0.85 },
  copper: { color: [0.6, 0.27, 0.14], metalness: 0.5, roughness: 0.45 },
  yellow: { color: [0.75, 0.42, 0.03], metalness: 0.1, roughness: 0.6 },
  light: { color: [0.35, 0.85, 1], metalness: 0, roughness: 1, glows: true },
  glass: { color: [0.25, 0.5, 0.6], metalness: 0, roughness: 0.1, opacity: 0.35 },
  white: { color: [0.75, 0.75, 0.72], metalness: 0, roughness: 0.7 },
}

/** Models made by genmodels and by hand call the painted material one of these. */
const takesPaint = (m: Material) => /paint|colou?rable/i.test(m.name)

/** Files cannot have a slash in their name. */
export const modelName = (block: string) => block.replaceAll('/', '-')

const bare = new Color(BARE)
const at = new Vector3(), one = new Vector3(1, 1, 1), way = new Quaternion(), matrix = new Matrix4()
function matrixOf(ship: Ship, b: Block, out = matrix) {
  return out.compose(at.set(b[1], b[2], b[3]).multiplyScalar(CELL), way.set(...ship.turns[b[4]]).normalize(), one)
}

/** Puts each block's place and paint into the form the graphics card takes. */
export function placeBlocks(ship: Ship) {
  const kinds = ship.kinds.map(() => [] as number[])
  ship.blocks.forEach((b, i) => { if (b) kinds[b[0]].push(i) })
  const colors = ship.colors.map((c) => new Color(c))
  return kinds.map((ids) => {
    const out = { ids, matrices: new Float32Array(ids.length * 16), colors: new Float32Array(ids.length * 3) }
    ids.forEach((i, n) => {
      const b = ship.blocks[i]!
      matrixOf(ship, b).toArray(out.matrices, n * 16)
      ;(colors[b[5]] ?? bare).toArray(out.colors, n * 3)
    })
    return out
  })
}

/** Where the pilot looks, without up and down. A ship without a pilot's seat points to -z. */
export function frontOf(ship: Ship) {
  const front = new Vector3(0, 0, -1)
  for (const seat of [/Cockpit/, /(Flight|Control) Seat/]) {
    for (const b of ship.blocks) {
      if (!b || !seat.test(ship.kinds[b[0]])) continue
      const way = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...ship.turns[b[4]]))
      way.y = 0
      if (way.length() > 0.5) return way.normalize()
    }
  }
  return front
}

/** How far away the camera has to be, on that side of the middle, to see the whole box. */
export function fitDistance(box: Box3, way: Vector3, camera: PerspectiveCamera) {
  const right = new Vector3().crossVectors(camera.up, way).normalize()
  const up = new Vector3().crossVectors(way, right)
  const tall = Math.tan((camera.fov * Math.PI) / 360)
  const half = box.getSize(new Vector3()).multiplyScalar(0.5)
  let far = CELL
  for (let i = 0; i < 8; i++) {
    const c = new Vector3(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1).multiply(half)
    far = Math.max(far, c.dot(way) + Math.max(Math.abs(c.dot(up)) / tall, Math.abs(c.dot(right)) / (tall * camera.aspect)))
  }
  return far
}

/** Metres to cells. Cell 0 is around the zero point. */
const toCells = (v: Vector3) => v.toArray().map((n) => n / CELL + 0.5) as Cells

/** Whether a block has room where it is shown, and something that holds it. */
export type Fit = 'good' | 'loose' | 'refused'
const MARK = '#ffb300'
/** The corner under the pointer, clear on light and dark. */
const HELD = '#1fa2d6'
const FIT = { good: '#2fbf71', loose: '#e5b52f', refused: '#e5484d' }

export class Ship3D {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(45, 1, 0.1, 5000)
  private controls: OrbitControls
  /** By the number of the ship's kind. Pointing at a place with a block already adds its kind to the
   *  ship, so some have no blocks and are not in here. */
  private kinds = new Map<number, Kind>()
  /** Where each block is in the lists of its kind. */
  private slots: number[] = []
  private bounds = new Box3()
  private cutaway = new Cutaway()
  private front: Vector3
  private mark = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: MARK, depthTest: false }))
  private marked = new Set<number>()
  /** The marked blocks as they would be after a turn. */
  private standing?: Map<number, Block>
  private stale = false
  private drag?: Drag
  private dragged?: Point
  private wide = false
  /** The block to place, as it will look, with lines around it that say whether it can. */
  private preview = new Group()
  private outline = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ depthTest: false }))
  private previewed: { block?: Block; how: Fit; key?: string; more: Block[] } = { how: 'good', more: [] }
  /** More of them, for lines and areas: a mesh for each material and the lines around all. */
  private trail = new Group()
  private trailLines = new LineSegments(new BufferGeometry(), this.outline.material)
  /** The corners of what can be turned, to drag. */
  private corners = new Points(new BufferGeometry(), new PointsMaterial({ size: 11, sizeAttenuation: false, depthTest: false, vertexColors: true }))
  private cornersOf?: Box
  private grid?: GridHelper
  private plain = new MeshStandardMaterial({ roughness: 0.65, metalness: 0.1 })
  private boxed = new MeshStandardMaterial({ roughness: 0.65, metalness: 0.1, map: rim() })
  private frame = 0
  private rate = new FrameRate()
  private counting = 0
  private lastDraw = 0
  private gone = false
  /** From where on things are drawn, for a view of the whole ship. */
  private nearest = 0.1
  private sizes: ResizeObserver
  /** The addresses of the game's models, by block, and of those for far away. */
  private models: Record<string, string> = {}
  private roughs: Record<string, string> = {}
  private inView = new InView()
  /** Counts how often the models were changed. The first ones are on their way. */
  private round = 0
  private loading = true
  /** By address, for the ship and the preview. Nothing if the file cannot be read. */
  private parts = new Map<string, Promise<Part[] | undefined>>()
  private stop = new AbortController()
  private pointer?: Point
  private looking = 0

  /** Gets the frames per second while the view moves. */
  onrate?: (fps: number) => void
  /** Gets where right, up and towards the viewer are in the ship, when the view turns. */
  get onlook() { return this.looked }
  set onlook(f: ((eye: [Cells, Cells, Cells]) => void) | undefined) {
    this.looked = f
    this.eye.set(0, 0, 0, 0) // so that it gets the view there is now
    this.draw()
  }
  private looked?: (eye: [Cells, Cells, Cells]) => void
  private eye = new Quaternion()
  private swinging = 0
  /** Sees where the mouse is, if it is set. */
  onhover?: (s: Spot) => void
  /** Can take a drag that starts somewhere. The others turn the view. */
  ongrab?: (s: Spot, p: Point, add: boolean, touch: boolean) => Drag | undefined

  constructor(private canvas: HTMLCanvasElement, private ship: Ship, onclick: (s: Spot, add: boolean) => void,
    /** The addresses of our own model files, by block. */
    private drawn: Record<string, string> = {}) {
    // Clear, so that the page's own background shows in light and dark.
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.localClippingEnabled = true
    this.scene.add(this.cutaway.rim)
    this.scene.add(new HemisphereLight('#ffffff', '#5d6a70', 1.7))
    const sun = new DirectionalLight('#ffffff', 1.8)
    this.camera.add(sun)
    sun.position.set(-1.5, 2, 1)
    this.scene.add(this.camera)

    placeBlocks(ship).forEach((k, i) => {
      k.ids.forEach((id, n) => (this.slots[id] = n))
      this.addKind(i, k.ids, k.matrices, k.colors)
      if (!k.ids.length) return
      const all = this.everyone(this.kinds.get(i)!)
      all.computeBoundingBox()
      this.bounds.union(all.boundingBox!)
    })
    ship.onchange = (i, from, to) => this.change(i, from, to)
    this.front = frontOf(ship)
    this.preview.visible = this.preview.matrixAutoUpdate = this.mark.matrixAutoUpdate = false
    this.outline.renderOrder = this.trailLines.renderOrder = 1
    this.scene.add(this.preview)
    this.mark.visible = false
    this.mark.renderOrder = 1
    this.scene.add(this.mark)
    this.corners.visible = this.trail.visible = this.corners.frustumCulled = this.trailLines.frustumCulled = false
    this.corners.renderOrder = 2
    this.scene.add(this.corners, this.trail)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.addEventListener('change', this.draw)
    this.controls.addEventListener('start', () => cancelAnimationFrame(this.swinging))
    // As in Fusion: the middle button moves, with Shift it turns, and the wheel zooms to
    // the pointer. The left button turns too, for those without a wheel.
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN }
    this.controls.zoomToCursor = true
    steer(this.controls, this.camera, canvas, (p) => this.depthAt(p), this.stop.signal)
    this.sizes = new ResizeObserver(() => this.resize())
    this.sizes.observe(canvas)
    const { signal } = this.stop
    // Browsers scroll with the middle button.
    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 1) return
      e.preventDefault()
      canvas.focus()
    }, { signal })
    // A click picks a block, the end of a drag does not.
    let down = { x: 0, y: 0 }, pulled = false
    const still = (e: MouseEvent) => Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5
    canvas.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY }
      pulled = false
      if (e.button || !e.isPrimary || this.drag || !this.ongrab) return
      const touch = e.pointerType === 'touch', corner = this.cornerAt(down, touch ? 24 : 10)
      this.drag = this.ongrab({ ...this.find(down), corner }, down, e.shiftKey, touch)
      if (!this.drag) return
      this.controls.enabled = false
      canvas.setPointerCapture(e.pointerId)
    }, { signal, capture: true }) // before the controls see it
    const drop = (e: PointerEvent, done: boolean) => {
      if (!this.drag || !e.isPrimary) return
      if (this.pointer) this.pointer = { x: e.clientX, y: e.clientY }
      if (this.dragged && done) this.drag.move({ x: e.clientX, y: e.clientY }, e.ctrlKey || e.metaKey)
      this.stopDrag(done && !!this.dragged)
    }
    canvas.addEventListener('pointerup', (e) => drop(e, true), { signal })
    canvas.addEventListener('pointercancel', (e) => drop(e, false), { signal })
    canvas.addEventListener('click', (e) => { if (still(e) && !pulled) onclick(this.find({ x: e.clientX, y: e.clientY }, true), e.shiftKey || e.ctrlKey || e.metaKey) }, { signal })
    // Fingers only point while they press, and then they turn the ship.
    canvas.addEventListener('pointermove', (e) => {
      if (this.drag) {
        if (!e.isPrimary || (!this.dragged && still(e))) return
        pulled = true
        this.pull({ x: e.clientX, y: e.clientY }, e.ctrlKey || e.metaKey)
      } else if (e.pointerType !== 'touch') this.look(e.buttons ? undefined : { x: e.clientX, y: e.clientY }) }, { signal })
    canvas.addEventListener('pointerleave', () => this.look(), { signal })
    // The key also counts while the mouse stands still.
    const held = (e: KeyboardEvent) => { if (this.dragged) this.pull(this.dragged, e.ctrlKey || e.metaKey) }
    addEventListener('keydown', held, { signal })
    addEventListener('keyup', held, { signal })
    this.resize()
    this.reset()
  }

  private addKind(k: number, ids: number[], matrices: Float32Array, colors: Float32Array) {
    const { geometry, box } = simpleShape(this.ship.kinds[k])
    const room = matrices.length / 16
    const kind = {
      name: this.ship.kinds[k], ids, matrices: new InstancedBufferAttribute(matrices, 16), colors: new InstancedBufferAttribute(colors, 3),
      reach: 0, near: drawn(room), far: drawn(room), real: {}, rough: {},
    }
    // One for each kind, because the section draws the outline of the block with it.
    const material = (box ? this.boxed : this.plain).clone()
    this.cutaway.add(material, boxOf(kind.name))
    const simple = this.instances(kind.near, geometry, material, true)
    const made: Kind = { ...kind, simple, reach: reachOf(geometry) }
    this.kinds.set(k, made)
    this.scene.add(simple)
    void this.partsOf(kind.name)?.then((parts) => {
      if (this.gone || !parts) return
      made.own = this.group(made, parts)
      this.choose(made)
    })
    return made
  }

  private instances(k: Drawn, geometry: BufferGeometry, material: Material, paint: boolean) {
    const mesh = new InstancedMesh(geometry, material, 0)
    mesh.count = k.count
    // The simple shape and the model share these.
    mesh.instanceMatrix = k.matrices
    if (paint) mesh.instanceColor = k.colors
    // Only blocks in view are in the list anyway.
    mesh.frustumCulled = false
    return mesh
  }
  /** All blocks of a kind, also those that are not in view. Not for drawing. */
  private everyone(k: Kind) {
    const mesh = new InstancedMesh(k.simple.geometry, this.plain, 0)
    mesh.instanceMatrix = k.matrices
    mesh.count = k.ids.length
    return mesh
  }

  private meshes = (k: Kind) => [k.simple, ...[k.own, k.real.group, k.rough.group].flatMap((g) => g?.children ?? [])] as InstancedMesh[]

  /** Makes room for more blocks of a kind. The lists on the graphics card cannot grow. */
  private grow(k: Kind) {
    const room = Math.max(16, k.ids.length * 2)
    const old = this.meshes(k)
    const [matrices, colors] = [new Float32Array(room * 16), new Float32Array(room * 3)]
    matrices.set(k.matrices.array)
    colors.set(k.colors.array)
    k.matrices = new InstancedBufferAttribute(matrices, 16)
    k.colors = new InstancedBufferAttribute(colors, 3)
    k.near = drawn(room)
    k.far = drawn(room)
    k.sorted = undefined
    for (const m of old) {
      const next = this.instances(m.parent === k.rough.group ? k.far : k.near, m.geometry, m.material as Material, !!m.instanceColor)
      next.visible = m.visible
      m.parent!.add(next)
      m.removeFromParent()
      m.dispose()
      if (m === k.simple) k.simple = next
    }
  }

  /** Draws what the ship says has changed. */
  private change(i: number, from: Block | null, to: Block | null) {
    if (from && from[0] !== to?.[0]) {
      // The last one takes the place that is free now.
      const k = this.kinds.get(from[0])!, slot = this.slots[i], last = k.ids.pop()!
      if (last !== i) {
        k.ids[slot] = last
        this.slots[last] = slot
        this.write(k, slot)
      }
      this.recount(k)
    }
    if (to) {
      let k = this.kinds.get(to[0])
      if (!k) {
        k = this.addKind(to[0], [], new Float32Array(16 * 16), new Float32Array(16 * 3))
        void this.loadModel(k)
      }
      if (from?.[0] !== to[0]) {
        if (k.ids.length === k.matrices.count) this.grow(k)
        this.slots[i] = k.ids.push(i) - 1
        this.recount(k)
      }
      this.write(k, this.slots[i])
      const { lo, hi } = this.ship.box(to)
      for (const c of [lo, hi]) this.bounds.expandByPoint(at.set(c[0] - 0.5, c[1] - 0.5, c[2] - 0.5).multiplyScalar(CELL))
    }
    if (this.marked.has(i)) this.stale = true
    this.draw()
  }
  private write(k: Kind, slot: number, b = this.ship.blocks[k.ids[slot]]) {
    if (!b) return // It is removed in the same step, too.
    this.put(k, slot, b)
    ;(b[5] < 0 ? bare : new Color(this.ship.colors[b[5]])).toArray(k.colors.array, slot * 3)
    k.matrices.addUpdateRange(slot * 16, 16)
    k.colors.addUpdateRange(slot * 3, 3)
    k.matrices.needsUpdate = k.colors.needsUpdate = true
  }
  /** Blocks that are cut away get no size, so that they are neither drawn nor found. */
  private put(k: Kind, slot: number, b: Block) {
    if (this.hides(k, k.ids[slot], b)) k.matrices.array.fill(0, slot * 16, slot * 16 + 16)
    else matrixOf(this.ship, b).toArray(k.matrices.array, slot * 16)
  }
  private hides(k: Kind, i: number, b: Block) {
    const { cut, main, opened } = this.ship
    if (!cut || i < main || i >= opened) return this.ship.hidden(b)
    // Docked ships do not stand in the cells of this one.
    const g = k.simple.geometry
    if (!g.boundingBox) g.computeBoundingBox()
    const { min, max } = new Box3().copy(g.boundingBox!).applyMatrix4(matrixOf(this.ship, b)), at = (cut.at - 0.5) * CELL
    return cut.side > 0 ? min.getComponent(cut.axis) >= at : max.getComponent(cut.axis) <= at
  }

  /** Cuts the ship open there, or shows all of it again. */
  section(cut?: Cut) {
    this.ship.cut = cut
    this.cutaway.set(cut, CELL, this.bounds)
    for (const k of this.kinds.values()) {
      const { array } = k.matrices
      let changed = false
      k.ids.forEach((i, slot) => {
        const b = this.ship.blocks[i]!
        if (this.hides(k, i, b) === (array[slot * 16 + 15] === 0)) return
        this.put(k, slot, b)
        changed = true
      })
      if (!changed) continue
      k.matrices.addUpdateRange(0, k.ids.length * 16)
      k.matrices.needsUpdate = true
      this.recount(k)
    }
    this.draw()
  }
  /** From where to where the ship goes along an axis, in cells. */
  extent(axis: number): [from: number, to: number] {
    if (this.bounds.isEmpty()) return [0, 1]
    // Models that stick out a little do not take up another cell.
    const [lo, hi] = [this.bounds.min, this.bounds.max].map((c) => c.getComponent(axis) / CELL + 0.5)
    return [Math.floor(lo + 0.1), Math.ceil(hi - 0.1)]
  }
  /** The axes of the ship that point to its front, right and top, as the pilot sees it. */
  sides() {
    const right = new Vector3().crossVectors(this.front, this.camera.up)
    const way = (v: Vector3): Way => (Math.abs(v.x) > Math.abs(v.z) ? [0, Math.sign(v.x)] : [2, Math.sign(v.z)])
    return { front: way(this.front), right: way(right), top: [1, 1] as Way }
  }

  private recount(k: Kind) { k.matrices.needsUpdate = true }

  private howToDraw = (k: Kind): Choice => {
    if (k.real.group && k.rough.group) return 'split'
    const shown = (k.real.group ?? k.own)?.children as InstancedMesh[] | undefined
    return trianglesOf((shown ?? [k.simple]).map((m) => m.geometry)) < SIMPLE ? 'all' : 'view'
  }
  /** Puts only what is in view into the lists that are drawn. */
  private place(height: number) {
    const kinds = this.inView.update([...this.kinds.values()], this.camera, height, this.howToDraw)
    for (const k of kinds) this.arrange(k)
  }

  /** Swaps in the models of the blocks that have one, and takes away those of the others. What
   *  is shown stays until the next one is there. Returns the names whose file could not be read. */
  async loadModels(models: Record<string, string>, roughs: Record<string, string>, progress: (done: number, of: number) => void): Promise<string[]> {
    const round = ++this.round
    this.models = models
    this.roughs = roughs
    this.loading = true
    // A block may be shown already.
    this.show(this.previewed.block, this.previewed.how)
    const todo = [...this.kinds.values()].filter((k) => this.hasModel(k.name) || k.real.next)
    const failed: string[] = []
    let done = 0
    const tell = () => { if (!this.gone && round === this.round) progress(done, todo.length) }
    tell()
    await Promise.all(todo.map(async (kind) => {
      if (!(await this.loadModel(kind))) failed.push(kind.name)
      done++
      tell()
    }))
    if (this.gone || round !== this.round) return []
    this.loading = false
    return failed
  }
  private async loadModel(kind: Kind) {
    const name = modelName(kind.name)
    const url = this.models[name], rough = this.roughs[name]
    // Without the rough one, the other is also drawn far away. Both may use the same file,
    // now or before, and the mark keeps one from throwing away the parts of the other.
    const [ok] = await Promise.all([this.swap(kind, 'real', url), this.swap(kind, 'rough', rough && `${rough}#far`)])
    return ok
  }
  private async swap(kind: Kind, which: 'real' | 'rough', url?: string) {
    const model = kind[which]
    model.next = url
    const parts = url ? await this.partsOf(kind.name, url) : undefined
    // Another one may be wanted by now, or this one is there from an earlier call.
    if (url && model.next !== url && model.shown !== url) this.parts.delete(url)
    if (this.gone || model.next !== url || model.shown === url) return true
    if (model.group) {
      this.scene.remove(model.group)
      // Not the meshes themselves: that would also throw away the places of the blocks,
      // which the other models of this kind use, too.
      for (const { geometry, material } of model.group.children as InstancedMesh[]) {
        geometry.dispose()
        for (const m of [material].flat()) {
          this.cutaway.remove(m)
          m.dispose()
        }
      }
      this.parts.delete(model.shown!)
    }
    model.shown = parts ? url : undefined
    model.group = parts ? this.group(kind, parts, which === 'rough') : undefined
    this.choose(kind)
    return !url || !!parts
  }
  private group(kind: Kind, parts: Part[], far = false) {
    const group = new Group()
    kind.reach = Math.max(kind.reach, ...parts.map((p) => reachOf(p.geometry)))
    for (const p of parts) {
      this.cutaway.add(p.material, boxOf(kind.name))
      group.add(this.instances(far ? kind.far : kind.near, p.geometry, p.material, p.paint))
    }
    this.scene.add(group)
    return group
  }
  private hasModel = (name: string) => this.models[modelName(name)] !== undefined
  /** The parts of the model at an address, or of our own if there is one. */
  private partsOf(name: string, real?: string) {
    const own = this.drawn[modelName(name)], url = real ?? own ?? `recipe:${name}`
    let parts = this.parts.get(url)
    if (!parts) {
      if (real || own) parts = this.readModel(name, url)
      else {
        const pieces = recipe(name, boxOf(name))
        if (!pieces) return
        parts = Promise.resolve(pieces.map(({ look, geometry }) => {
          const { color, glows, ...rest } = LOOKS[look]
          // The section leaves out glass, because it is drawn from both sides.
          const material = new MeshStandardMaterial(rest.opacity ? { ...rest, transparent: true, depthWrite: false, side: DoubleSide } : rest)
          material.color.setRGB(...color)
          if (glows) material.emissive.setRGB(...color)
          return { geometry, material, paint: look === 'paint' }
        }))
      }
      this.parts.set(url, parts)
    }
    return parts
  }
  private async readModel(name: string, url: string): Promise<Part[] | undefined> {
    try {
      const { scene } = await new GLTFLoader().loadAsync(url)
      const parts: Part[] = []
      scene.updateMatrixWorld(true)
      scene.traverse((o) => {
        if (!(o instanceof Mesh)) return
        const material: Material = Array.isArray(o.material) ? o.material[0] : o.material
        const paint = takesPaint(material)
        if (paint && material instanceof MeshStandardMaterial) material.color.set('#ffffff')
        parts.push({ geometry: (o.geometry as BufferGeometry).applyMatrix4(o.matrixWorld), material, paint })
      })
      if (!parts.length) throw new Error('no meshes')
      return parts
    } catch (e) {
      console.warn(`The model of ${name} could not be read.`, e)
    }
  }

  private choose(k: Kind) {
    this.arrange(k)
    this.draw()
  }
  private arrange(k: Kind) {
    const near = k.real.group ?? k.own ?? k.simple
    for (const o of [k.simple, k.own, k.real.group]) if (o) o.visible = o === near && k.near.count > 0
    if (k.rough.group) k.rough.group.visible = k.far.count > 0
    for (const m of this.meshes(k)) m.count = (m.parent === k.rough.group ? k.far : k.near).count
  }

  /** Looks at the whole ship from the front, a little from above. */
  reset() {
    cancelAnimationFrame(this.swinging)
    this.aim()
    this.controls.update()
    this.draw()
  }
  private aim() {
    // A ship that has no blocks yet gets some space.
    const bounds = this.bounds.isEmpty() ? new Box3(new Vector3(-4, 0, -4), new Vector3(4, 3, 4)) : this.bounds
    const size = bounds.getSize(new Vector3()).length()
    const middle = bounds.getCenter(new Vector3())
    this.nearest = size / 1000
    this.camera.far = Math.max(size * 20, 500)
    this.camera.updateProjectionMatrix()
    this.controls.target.copy(middle)
    this.controls.maxDistance = Math.max(size * 8, 100)
    const side = new Vector3().crossVectors(this.front, this.camera.up)
    const way = this.front.clone().addScaledVector(side, -0.75).addScaledVector(this.camera.up, 0.55).normalize()
    this.camera.position.copy(middle).addScaledVector(way, fitDistance(bounds, way, this.camera) * 1.04)
  }

  /** Turns the view around what is in its middle. */
  orbit(theta = 0, phi = 0, zoom = 1) {
    cancelAnimationFrame(this.swinging)
    const s = this.around()
    this.viewFrom(new Spherical(s.radius * zoom, s.phi + phi, s.theta + theta))
  }
  private around() { return new Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target)) }
  private viewFrom(s: Spherical) {
    this.camera.position.setFromSpherical(s.makeSafe()).add(this.controls.target)
    this.controls.update()
  }
  /** Looks at the ship straight from a side, an edge or a corner. */
  lookFrom(way: Cells) {
    cancelAnimationFrame(this.swinging)
    const from = this.around(), to = new Spherical().setFromVector3(new Vector3(...way)), quarter = Math.PI / 2
    // From above or below, the ship also lies straight on the screen.
    if (!way[0] && !way[2]) to.theta = Math.round(from.theta / quarter) * quarter
    // The short way round.
    const theta = to.theta - from.theta, turn = theta - Math.round(theta / (4 * quarter)) * 4 * quarter
    const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300, start = performance.now()
    const step = (now: number) => {
      if (this.gone) return
      const t = time ? Math.min(1, Math.max(0, now - start) / time) : 1, part = t * t * (3 - 2 * t)
      this.viewFrom(new Spherical(from.radius, from.phi + (to.phi - from.phi) * part, from.theta + turn * part))
      if (t < 1) this.swinging = requestAnimationFrame(step)
    }
    step(start)
  }

  focus() { this.canvas.focus({ preventScroll: true }) }

  /** Turns and zooms the view. Returns whether the key means something here. */
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    const turn = { ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[e.key]
    const zoom = { '+': 0.85, '=': 0.85, '-': 1 / 0.85 }[e.key]
    if (e.key === 'Home' || e.key === 'F6') this.reset()
    else if (turn || zoom) {
      this.orbit(turn?.[0], turn?.[1], zoom)
    } else return false
    return true
  }

  private pull(p: Point, wide: boolean) {
    this.dragged = p
    this.wide = wide
    this.looking ||= requestAnimationFrame(() => {
      this.looking = 0
      if (this.dragged) this.drag?.move(this.dragged, this.wide)
    })
  }
  /** Ends a drag from outside, as if it had not been. */
  stopDrag(done = false) {
    const drag = this.drag
    this.drag = this.dragged = undefined
    this.controls.enabled = true
    drag?.end(done)
  }

  private look(p?: Point) {
    this.pointer = p
    this.canvas.classList.toggle('corner', !!p && !!this.cornerAt(p, 10))
    if (!this.onhover) return
    this.looking ||= requestAnimationFrame(() => {
      this.looking = 0
      if (!this.gone) this.onhover?.(this.pointer ? this.find(this.pointer) : {})
    })
  }
  /** Looks again at what is under the mouse, after something changed there. */
  lookAgain() { if (this.pointer) this.look(this.pointer) }

  private ray({ x, y }: Point) {
    const r = this.canvas.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), this.camera)
    return ray
  }
  /** What is at a point of the page. Some blocks can be looked through. */
  find(p: Point, docked = false, through?: ReadonlySet<number>): Spot {
    const ray = this.ray(p)
    const { origin, direction } = ray.ray
    const from = toCells(origin), way = direction.toArray() as Cells
    const seen = this.ship.seen(from, way)
    if (!seen) return {}
    // A little more, for sides that lie in the section.
    ray.near = Math.max(0, seen[0] * CELL - 1e-4)
    ray.far = seen[1] * CELL + 1e-4
    const hit = this.ship.cast(from, way, (i, h) => (through?.has(i) ? null : this.closer(ray, i, h)))
    // Docked ships do not stand in the cells of this one.
    if (docked && this.ship.opened > this.ship.main) {
      const kinds = [...this.kinds.values()], all = kinds.map((k) => this.everyone(k)), found = ray.intersectObjects(all, false)[0]
      const i = kinds[all.findIndex((m) => m === found?.object)]?.ids[found?.instanceId ?? -1]
      if (i !== undefined && i >= this.ship.main && i < this.ship.opened && (!hit || found.distance / CELL < hit.far)) return { docked: i }
    }
    if (hit) return { hit }
    const t = way[1] ? -from[1] / way[1] : -1
    return t > 0 && t < 4000 ? { floor: from.map((v, a) => v + way[a] * t) as Cells } : {}
  }
  /** Armor does not fill its box, so its real sides decide. */
  private closer(ray: Raycaster, i: number, h: Hit): Hit | null {
    const b = this.ship.blocks[i]!
    const { simple } = this.kinds.get(b[0])!
    if ((simple.material as MeshStandardMaterial).map) return h // Only boxes have the rim.
    const mesh = new Mesh(simple.geometry, simple.material)
    matrixOf(this.ship, b, mesh.matrixWorld)
    const [found] = ray.intersectObject(mesh, false)
    if (!found?.face) return null
    const out = found.face.normal.clone().transformDirection(mesh.matrixWorld), n = out.toArray()
    // From the section on, the line was inside the block.
    if (out.dot(ray.ray.direction) > 0) return h.cut ? h : null
    // Straight up wins on a slope of 45 degrees.
    const axis = [1, 0, 2].reduce((best, a) => (Math.abs(n[a]) > Math.abs(n[best]) + 1e-3 ? a : best))
    return { i, axis, side: Math.sign(n[axis]), far: found.distance / CELL, point: toCells(found.point) }
  }

  /** How far ahead something is at a point of the page, in metres. Blocks around the eye do not
   *  count: some take up much more room than their model. */
  private depthAt(p: Point) {
    const cell = toCells(this.camera.position).map(Math.floor) as Cells
    const around = new Set(this.ship.within({ lo: cell, hi: cell.map((v) => v + 1) as Cells })), { hit, floor } = this.find(p, false, around)
    const at = hit?.point ?? (this.grid?.visible ? floor : undefined)
    if (!at) return
    return new Vector3(...at).addScalar(-0.5).multiplyScalar(CELL).sub(this.camera.position).dot(this.camera.getWorldDirection(new Vector3()))
  }
  /** Close up, things right in front of the eye have to be drawn, too. From further away that
   *  would make far sides show through each other. */
  private drawFrom() {
    const near = Math.min(this.nearest, Math.max(CLOSEST / 4, this.camera.position.distanceTo(this.controls.target) / 10))
    if (Math.abs(near / this.camera.near - 1) < 0.1) return
    this.camera.near = near
    this.camera.updateProjectionMatrix()
  }

  /** How far something was pulled that is dragged over the page, in cells. It stays in
   *  the plane of the ship that faces the viewer the most, of those across the given axes. */
  pulled(from: Cells, p: Point, across = [0, 1, 2]): Cells {
    const { origin, direction } = this.ray(p).ray
    const eye = toCells(origin), way = direction.toArray() as Cells
    const looks = this.camera.getWorldDirection(new Vector3()).toArray().map(Math.abs)
    const axis = across.reduce((best, a) => (looks[a] > looks[best] ? a : best))
    const t = (from[axis] - eye[axis]) / way[axis]
    if (!(t > 0 && t < 4000)) return [0, 0, 0]
    return eye.map((v, a) => (a === axis ? 0 : v + way[a] * t - from[a])) as Cells
  }

  /** Where a point of the ship is on the page. */
  private onPage(v: Vector3): Point {
    const r = this.canvas.getBoundingClientRect(), { x, y } = v.clone().project(this.camera)
    return { x: r.left + ((x + 1) / 2) * r.width, y: r.top + ((1 - y) / 2) * r.height }
  }
  /** Along which axis something was dragged that started at a place, and how many cells. */
  along(from: Cells, start: Point, p: Point): { axis: number; reach: number } {
    const at = new Vector3(...from).addScalar(-0.5).multiplyScalar(CELL), { origin, direction } = this.ray(p).ray
    const one = this.onPage(at), ways = [0, 1, 2].map((a) => {
      const to = this.onPage(at.clone().setComponent(a, at.getComponent(a) + CELL))
      return [to.x - one.x, to.y - one.y]
    })
    const sizes = ways.map(([x, y]) => Math.hypot(x, y)), most = Math.max(...sizes)
    // An axis that comes straight at the viewer has no way on the page.
    const fit = ways.map(([x, y], a) => (sizes[a] < most / 5 ? 0 : Math.abs(x * (p.x - start.x) + y * (p.y - start.y)) / sizes[a]))
    const axis = fit.indexOf(Math.max(...fit)), away = at.sub(origin)
    // The place on the axis that is the nearest to the line from the eye.
    const b = direction.getComponent(axis), reach = (b * direction.dot(away) - away.getComponent(axis)) / (1 - b * b) / CELL
    return { axis, reach: Number.isFinite(reach) ? Math.max(-400, Math.min(400, reach)) : 0 }
  }

  /** Shows handles at the corners of a box, or none. */
  handles(box?: Box) {
    this.cornersOf = box
    this.draw()
  }
  /** The corners that can be seen, unless the box is so small that they would cover it. */
  private seenCorners() {
    if (!this.cornersOf) return []
    const { lo, hi } = this.cornersOf, all = []
    for (let n = 0; n < 8; n++) {
      const sign = [0, 1, 2].map((a) => (n & (1 << a) ? 1 : -1)) as Cells
      const at = new Vector3(...sign.map((s, a) => ((s > 0 ? hi[a] : lo[a]) - 0.5) * CELL))
      all.push({ sign, at, far: at.distanceTo(this.camera.position), page: this.onPage(at) })
    }
    const xs = all.map((c) => c.page.x), ys = all.map((c) => c.page.y)
    if (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) < 90) return []
    // The one behind the box would lie on the one in front of it.
    return all.sort((a, b) => a.far - b.far).slice(0, 7).filter((c) => c.at.clone().project(this.camera).z < 1)
  }
  private cornerAt(p: Point, near: number): Cells | undefined {
    const off = (c: Point) => Math.hypot(c.x - p.x, c.y - p.y)
    return this.seenCorners().filter((c) => off(c.page) <= near).sort((a, b) => off(a.page) - off(b.page))[0]?.sign
  }
  private placeCorners() {
    const seen = this.seenCorners()
    this.corners.visible = seen.length > 0
    if (!seen.length) return
    this.corners.geometry.dispose()
    const held = this.pointer && this.cornerAt(this.pointer, 10), on = new Color(HELD), off = new Color(MARK)
    this.corners.geometry = new BufferGeometry().setFromPoints(seen.map((c) => c.at))
      .setAttribute('color', new BufferAttribute(new Float32Array(seen.flatMap((c) => (String(c.sign) === String(held) ? on : off).toArray())), 3))
  }
  /** The quarter turn that takes a corner the way it was dragged, once that is clear. Seen from
   *  the corner, the six of them go in six directions. */
  swing(corner: Cells, start: Point, p: Point): Way | undefined {
    const x = p.x - start.x, y = p.y - start.y
    if (!this.cornersOf || Math.hypot(x, y) < 18) return
    const { lo, hi } = this.cornersOf, middle = new Vector3(...lo).add(new Vector3(...hi)).divideScalar(2).addScalar(-0.5).multiplyScalar(CELL)
    const arm = new Vector3(...corner.map((s, a) => (s * (hi[a] - lo[a]) * CELL) / 2)), from = this.onPage(middle.clone().add(arm))
    const ways = [0, 1, 2].map((a) => {
      const to = this.onPage(arm.clone().applyAxisAngle(new Vector3().setComponent(a, 1), 0.1).add(middle))
      return [to.x - from.x, to.y - from.y]
    })
    const sizes = ways.map(([a, b]) => Math.hypot(a, b)), most = Math.max(...sizes)
    const fit = ways.map(([a, b], n) => (sizes[n] < most / 5 ? 0 : (a * x + b * y) / sizes[n]))
    const axis = fit.map(Math.abs).indexOf(Math.max(...fit.map(Math.abs)))
    return [axis, Math.sign(fit[axis]) || 1]
  }

  /** The blocks in a window on the page: those that are all in it, or, if it was drawn
   *  to the left, those it touches. */
  inside(from: Point, to: Point): number[] {
    const r = this.canvas.getBoundingClientRect(), found: number[] = []
    const [x0, x1] = [from.x, to.x].sort((a, b) => a - b).map((x) => ((x - r.left) / r.width) * 2 - 1)
    const [y1, y0] = [from.y, to.y].sort((a, b) => a - b).map((y) => 1 - ((y - r.top) / r.height) * 2)
    const all = to.x >= from.x
    const screen = new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
    for (const k of this.kinds.values()) {
      const g = k.simple.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      const { min, max } = g.boundingBox!
      k.ids.forEach((i, slot) => {
        if (!this.ship.editable(i)) return
        matrix.fromArray(k.matrices.array, slot * 16).premultiply(screen)
        let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity]
        for (let c = 0; c < 8; c++) {
          at.set(c & 1 ? max.x : min.x, c & 2 ? max.y : min.y, c & 4 ? max.z : min.z)
          const e = matrix.elements
          if (e[3] * at.x + e[7] * at.y + e[11] * at.z + e[15] <= 0) return // behind the viewer
          at.applyMatrix4(matrix)
          a0 = Math.min(a0, at.x), a1 = Math.max(a1, at.x), b0 = Math.min(b0, at.y), b1 = Math.max(b1, at.y)
        }
        if (all ? a0 >= x0 && a1 <= x1 && b0 >= y0 && b1 <= y1 : a0 <= x1 && a1 >= x0 && b0 <= y1 && b1 >= y0) found.push(i)
      })
    }
    return found
  }

  /** Puts lines around blocks. */
  select(ids: number[] = []) {
    this.marked = new Set(ids)
    this.standing = undefined
    this.stale = true
    this.draw()
  }
  private outlineMarked() {
    this.stale = false
    const edges = new Map<number, ArrayLike<number>>(), points: number[] = []
    let left = 20_000 // More lines than that say nothing.
    for (const i of this.marked) {
      const b = this.standing?.get(i) ?? this.ship.blocks[i]
      if (!b || !left--) continue
      let own = edges.get(b[0])
      if (!own) {
        const g = new EdgesGeometry(this.kinds.get(b[0])!.simple.geometry, 30)
        edges.set(b[0], (own = g.getAttribute('position').array))
        g.dispose()
      }
      matrixOf(this.ship, b)
      for (let n = 0; n < own.length; n += 3) {
        at.set(own[n], own[n + 1], own[n + 2]).applyMatrix4(matrix)
        points.push(at.x, at.y, at.z)
      }
    }
    this.mark.geometry.dispose()
    this.mark.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
    this.mark.visible = points.length > 0
    this.mark.matrix.identity()
    this.mark.material.color.set(MARK)
  }
  /** Shows marked blocks somewhere else, until they are changed or put back. */
  lift(by: Cells, how?: Fit) {
    for (const i of this.marked) {
      const b = this.ship.blocks[i]
      if (b) this.write(this.kinds.get(b[0])!, this.slots[i], moved(b, by))
    }
    this.mark.matrix.makeTranslation(at.fromArray(by).multiplyScalar(CELL))
    this.mark.material.color.set(how ? FIT[how] : MARK)
    this.draw()
  }

  /** Shows marked blocks turned, in the order they were marked, or as they are. */
  stand(to?: Block[], how: Fit = 'good') {
    const ids = [...this.marked]
    this.standing = to && new Map(ids.map((i, n) => [i, to[n]]))
    for (const i of ids) {
      const b = this.standing?.get(i) ?? this.ship.blocks[i]
      if (b) this.write(this.kinds.get(b[0])!, this.slots[i], b)
    }
    this.outlineMarked()
    if (to) this.mark.material.color.set(FIT[how])
    this.draw()
  }

  /** Shows where a block would go: whether there is room, and something that holds it. The
   *  others of a line look the same. */
  show(b?: Block, how: Fit = 'good', more: Block[] = this.previewed.more) {
    if (!b) more = []
    this.previewed.more = more
    this.preview.visible = !!b
    this.trail.visible = more.length > 0
    this.previewed.block = b
    this.previewed.how = how
    if (b) {
      const name = this.ship.kinds[b[0]], real = this.models[modelName(name)], key = `${real} ${name}`
      if (key !== this.previewed.key) {
        this.previewed.key = key
        this.fill(name)
        // The simple shape stays until the model is there.
        const swap = (parts?: Part[]) => {
          if (this.gone || !parts || this.previewed.key !== key) return
          this.fill(name, parts)
          this.show(this.previewed.block, this.previewed.how)
        }
        void (async () => {
          const own = this.partsOf(name)
          if (!real) return swap(await own)
          swap((await this.partsOf(name, real)) ?? (await own))
        })()
      }
      this.outline.material.color.set(FIT[how])
      for (const m of this.preview.children) {
        if (!(m instanceof Mesh)) continue
        const material = m.material as MeshStandardMaterial
        if (m.userData.paint) material.color.set(this.ship.colors[b[5]] ?? BARE)
        material.emissive?.set(FIT[how])
      }
      matrixOf(this.ship, b, this.preview.matrix)
      if (more.length) this.follow(more)
    }
    this.draw()
  }
  /** Shows the others. An area can have thousands, so they are not drawn one by one. */
  private follow(more: Block[]) {
    const old = this.trail.children.find((m) => m instanceof InstancedMesh)
    if (!old || old.instanceMatrix.count < more.length) {
      this.clearTrail()
      const places = new InstancedBufferAttribute(new Float32Array(more.length * 2 * 16), 16)
      for (const m of this.preview.children) {
        if (!(m instanceof Mesh)) continue
        const mesh = new InstancedMesh(m.geometry, m.material, 0)
        mesh.instanceMatrix = places
        mesh.frustumCulled = false
        this.trail.add(mesh)
      }
      this.trail.add(this.trailLines)
    }
    const places = (this.trail.children[0] as InstancedMesh).instanceMatrix
    const own = this.outline.geometry.getAttribute('position').array, points = new Float32Array(own.length * more.length)
    more.forEach((b, n) => {
      matrixOf(this.ship, b).toArray(places.array, n * 16)
      for (let i = 0; i < own.length; i += 3) at.set(own[i], own[i + 1], own[i + 2]).applyMatrix4(matrix).toArray(points, n * own.length + i)
    })
    places.needsUpdate = true
    for (const m of this.trail.children) if (m instanceof InstancedMesh) m.count = more.length
    this.trailLines.geometry.dispose()
    this.trailLines.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3))
  }
  private clearTrail() {
    for (const m of this.trail.children) if (m instanceof InstancedMesh) m.dispose()
    this.trail.clear()
  }
  /** Puts a block into the preview. */
  private fill(name: string, parts?: Part[]) {
    for (const m of this.preview.children) if (m instanceof Mesh) {
      m.material.dispose()
      if (m.userData.own) m.geometry.dispose()
    }
    this.preview.clear()
    this.clearTrail() // They share its shapes.
    const { geometry } = simpleShape(name)
    this.outline.geometry.dispose()
    this.outline.geometry = new EdgesGeometry(geometry, 30)
    for (const p of parts ?? [{ geometry, material: this.plain, paint: true }]) {
      // A little of the colour that says whether it fits, so that the model stays clear.
      const material = this.cutaway.whole(p.material)
      if (material instanceof MeshStandardMaterial) {
        material.emissiveMap = null
        material.emissiveIntensity = 0.07
      }
      const mesh = new Mesh(p.geometry, material)
      mesh.userData = { paint: p.paint, own: !parts }
      this.preview.add(mesh)
    }
    if (parts) geometry.dispose()
    this.preview.add(this.outline)
  }

  /** Something to put the first block on. */
  floor(on: boolean) {
    if (on && !this.grid) {
      this.grid = new GridHelper(40, 80, '#6f8890', '#6f8890')
      this.grid.material.transparent = true
      this.grid.material.opacity = 0.35
      this.grid.position.setScalar(-CELL / 2)
      this.scene.add(this.grid)
    }
    if (this.grid) this.grid.visible = on
    this.draw()
  }

  /** The axes of the ship that go to the right and away on the screen. */
  axes(): { right: Way; away: Way } {
    const way = this.camera.getWorldDirection(new Vector3())
    const right = new Vector3().crossVectors(way, this.camera.up)
    const [x, z] = right.toArray().filter((_, a) => a !== 1)
    return Math.abs(x) >= Math.abs(z)
      ? { right: [0, Math.sign(x) || 1], away: [2, -Math.sign(x) || -1] }
      : { right: [2, Math.sign(z)], away: [0, Math.sign(z)] }
  }

  /** A picture of the whole ship, as the game wants it for a blueprint. */
  async picture(size = 200): Promise<Blob | null> {
    const eye = this.camera.position.clone(), target = this.controls.target.clone()
    const { cut } = this.ship
    this.section()
    const extras = [this.mark, this.preview, this.trail, this.corners, this.grid].filter((o) => o?.visible)
    extras.forEach((o) => (o!.visible = false))
    this.renderer.setPixelRatio(1)
    // Drawn larger and made smaller, for smooth edges.
    this.renderer.setSize(size * 2, size * 2, false)
    this.camera.aspect = 1
    this.camera.updateProjectionMatrix()
    this.aim()
    this.camera.lookAt(this.controls.target)
    this.drawFrom()
    this.place(size * 2)
    this.renderer.render(this.scene, this.camera)
    const out = document.createElement('canvas')
    out.width = out.height = size
    const c = out.getContext('2d')!
    c.fillStyle = '#1b3038'
    c.fillRect(0, 0, size, size)
    c.imageSmoothingQuality = 'high'
    c.drawImage(this.canvas, 0, 0, size, size)
    extras.forEach((o) => (o!.visible = true))
    this.section(cut)
    this.camera.position.copy(eye)
    this.controls.target.copy(target)
    this.controls.update()
    this.resize()
    return new Promise((done) => out.toBlob(done, 'image/png'))
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  /** Only when something changed, so that a picture nobody moves takes no power. */
  private draw = () => {
    if (this.gone) return
    this.counting ||= requestAnimationFrame(this.count)
    this.frame ||= requestAnimationFrame((now) => {
      this.frame = 0
      this.lastDraw = now
      if (this.stale) this.outlineMarked()
      this.drawFrom()
      this.placeCorners()
      this.place(this.canvas.height)
      this.renderer.render(this.scene, this.camera)
      if (this.looked && !this.eye.equals(this.camera.quaternion)) {
        this.eye.copy(this.camera.quaternion)
        this.looked([0, 1, 2].map((n) => new Vector3().setFromMatrixColumn(this.camera.matrixWorld, n).toArray()) as [Cells, Cells, Cells])
      }
    })
  }

  /** Counts what the screen gets, not what is drawn: a mouse reports less often than a fast
   *  screen changes. Goes on for a moment after the last change, then rests. */
  private count = (now: number) => {
    this.counting = 0
    // Loading is slow, which says nothing about drawing.
    if (this.loading) this.rate.stop()
    const fps = this.rate.tick(now)
    if (fps) this.onrate?.(fps)
    if (this.frame || now - this.lastDraw < 300) this.counting = requestAnimationFrame(this.count)
    else this.rate.stop()
  }

  dispose() {
    this.gone = true
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.counting)
    this.ship.onchange = undefined
    this.stop.abort()
    this.sizes.disconnect()
    this.controls.dispose()
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh || o instanceof LineSegments)) return // GridHelper is one of these
      o.geometry.dispose()
      for (const m of [o.material].flat()) {
        if (m instanceof MeshStandardMaterial) m.map?.dispose()
        m.dispose()
      }
      if (o instanceof InstancedMesh) o.dispose()
    })
    for (const parts of this.parts.values()) void parts.then((l) => l?.forEach((p) => {
      p.geometry.dispose()
      if (p.material instanceof MeshStandardMaterial) p.material.map?.dispose()
      p.material.dispose()
    }))
    for (const m of [this.plain, this.boxed]) m.dispose()
    this.boxed.map?.dispose()
    this.renderer.dispose()
  }
}
