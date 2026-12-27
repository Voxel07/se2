import { type Block, type Cells, type Hit, moved, type Ship } from './edit.ts'
import type { Drag, Point, Ship3D, Spot } from './ship3d.ts'

export type Tool = 'place' | 'select' | 'paint' | 'remove'

/** What the user is doing in the ship editor. The rules are in edit.ts. */
export class Editor {
  tool = $state<Tool>('place')
  /** The block to place. */
  name = $state('')
  color = $state('#8c9499')
  /** Single cells of 0.25 m, exactly where they are put, instead of steps that suit the
   *  blocks and places near by that hold them. */
  fine = $state(false)
  /** Turns the block to place so that its conveyors connect. */
  guess = $state(true)
  selection = $state.raw<number[]>([])
  /** Whether a drag draws a window around blocks. */
  framing = $state(false)
  /** That window, on the page. */
  frame = $state.raw<{ from: Point; to: Point }>()
  /** The blocks that can be placed. */
  names = $state.raw<string[]>([])
  /** Counts how often the search was asked for. */
  searches = $state(0)
  status = $state('')
  /** Counts the changes. The ship itself is a plain object. */
  private rev = $state(0)
  private turn: number
  /** The user has turned the next block by hand, so it stays like that. */
  private own = false
  /** What was placed last. Its corners turn it while the next block is chosen or placed. */
  private last: number[] = []
  private spot: Spot = {}
  private ghost?: Block
  /** Where the block would be with a turn, for the place that was last pointed at. */
  private at?: (turn: number) => Block
  private copied?: Block
  private carrying = false

  constructor(readonly ship: Ship, private scene: Ship3D) {
    this.turn = ship.turn([0, 0, 0, 1])
    // New blocks look like the most common ones.
    const used = new Map<number, number>()
    for (const b of ship.blocks) if (b && b[5] >= 0) used.set(b[5], (used.get(b[5]) ?? 0) + 1)
    const most = [...used].sort((a, b) => b[1] - a[1])[0]
    if (most) this.color = ship.colors[most[0]]
    this.scene.floor(!ship.count)
    this.scene.onhover = (s) => this.hover(s)
    this.scene.ongrab = (s, p, add, touch) => {
      const drag = this.grab(s, p, add, touch)
      if (!drag) return
      this.carrying = true
      return { ...drag, end: (done) => { this.carrying = false; drag.end(done) } }
    }
  }

  get count() { return this.now(() => this.ship.count) }
  get tally() { return this.now(() => this.ship.tally()) }
  get canUndo() { return this.now(() => this.ship.canUndo) }
  get canRedo() { return this.now(() => this.ship.canRedo) }
  get unsaved() { return this.now(() => this.ship.unsaved) }
  /** The selected block, if it is only one. */
  get block() { return this.now(() => (this.selection.length === 1 ? this.ship.blocks[this.selection[0]] ?? undefined : undefined)) }
  /** The colours on the ship. */
  get colors() {
    return this.now(() => {
      const used = new Set(this.ship.blocks.map((b) => b?.[5]))
      return this.ship.colors.filter((_, i) => used.has(i))
    })
  }
  private now<T>(get: () => T) {
    void this.rev
    return get()
  }
  nameOf = (b: Block) => this.ship.kinds[b[0]] || 'Unknown block'

  private changed(status: string) {
    this.rev++
    this.status = status
    if (this.selection.some((i) => !this.ship.blocks[i])) this.select(this.selection.filter((i) => this.ship.blocks[i]))
    this.last = this.last.filter((i) => this.ship.blocks[i])
    this.handles()
    this.scene.floor(!this.ship.count)
  }
  /** What the corners turn. */
  private get turning() { return this.tool === 'select' ? this.selection : this.tool === 'place' ? this.last : [] }
  private handles() {
    const blocks = this.turning.map((i) => this.ship.blocks[i]).filter((b) => !!b)
    this.scene.handles(blocks.length ? this.ship.boxAll(blocks) : undefined)
  }

  use(tool: Tool) {
    this.tool = tool
    this.status = ''
    this.last = []
    this.hide()
    this.select(tool === 'select' ? this.selection : [])
  }
  pick(name: string) {
    if (this.tool !== 'place') this.use('place')
    if (name !== this.name) this.own = false
    this.name = name
    // A block that stands somewhere already changes there.
    if (this.ghost) this.aim(this.spot)
    else this.scene.lookAgain()
  }
  search() {
    this.use('place')
    this.searches++
  }
  /** Goes back to the ship with the block that was chosen. */
  toShip() { this.scene.focus() }
  /** Leaves a text field, so that the next key works on the ship. */
  leave() {
    this.toShip()
    this.status = this.tool === 'place' ? 'R, T, F turn the block, J connects it, M selects, S searches' : 'The keys work on the ship now'
  }
  private hide() {
    this.ghost = undefined
    this.spot = {}
    this.scene.show()
  }
  select(ids: number[] = []) {
    this.selection = ids
    this.scene.select(ids)
    this.handles()
  }
  /** The section was moved. What it hides must not be changed by mistake. */
  recut() {
    if (this.ghost) this.hide()
    const seen = this.selection.filter((i) => !this.ship.hidden(this.ship.blocks[i]!))
    if (seen.length < this.selection.length) this.select(seen)
  }
  /** What "3 blocks" or the name of the only one is. */
  private nameAll = (blocks: Block[]) => (blocks.length === 1 ? this.nameOf(blocks[0]) : `${blocks.length} blocks`)

  /** Decides what a drag does: draw a window, move the selected blocks, or turn the view. */
  private grab(s: Spot, from: Point, add: boolean, touch: boolean): Drag | undefined {
    if (s.corner && !add && this.turning.length) return this.swing(s.corner, from)
    // Fingers do not point before they press, so theirs turn the view.
    if (this.tool === 'place' && !touch && !add) return this.line(s, from)
    if (this.tool !== 'select') return
    if (add || this.framing) return {
      move: (to) => (this.frame = { from, to }),
      end: (done) => {
        const f = this.frame
        this.frame = undefined
        if (!done || !f) return
        const found = this.scene.inside(f.from, f.to)
        this.select([...new Set([...(add ? this.selection : []), ...found])])
        this.status = found.length ? '' : 'No blocks in the window'
      },
    }
    if (s.hit && this.selection.includes(s.hit.i)) return this.carry(s.hit)
  }
  /** Turns blocks by one of their corners. */
  private swing(corner: Cells, from: Point): Drag {
    const ids = this.turning, own = new Set(ids), blocks = ids.map((i) => this.ship.blocks[i]!)
    let to = blocks, last = ''
    this.hide()
    this.scene.select(ids)
    return {
      move: (p) => {
        const way = this.scene.swing(corner, from, p)
        if (String(way) === last) return
        last = String(way)
        to = way ? this.ship.turnedToFit(blocks, way[0], way[1], own, 1) ?? this.ship.turnedAll(blocks, way[0], way[1]) : blocks
        const { no, held } = this.ship.fits(to, own)
        this.status = no ?? (held ? this.nameAll(blocks) : 'It fits, but nothing holds it there')
        this.scene.stand(to, no ? 'refused' : held ? 'good' : 'loose')
      },
      end: (done) => {
        this.scene.stand()
        if (this.tool === 'place') this.scene.select()
        if (!done) this.status = ''
        else if (to !== blocks) {
          this.put(ids, to, 'Turned')
          // The next one is likely to go the same way.
          if (this.tool === 'place') this.turn = this.ship.blocks[ids[0]]![4]
        }
      },
    }
  }
  /** Places a line of blocks from where the drag starts, or an area while Ctrl is held. */
  private line(s: Spot, from: Point): Drag | undefined {
    this.aim(s)
    const first = this.ghost, on = s.hit?.point ?? s.floor
    if (!first || !on) return
    const no = this.ship.refuses(first), free = this.guess && !this.fine && !this.own
    // The axis across the side that was pointed at.
    const out = s.hit?.axis ?? 1
    let row = [first], away = false, across: number[] | undefined
    return {
      move: (p, wide) => {
        if (no) return
        let size = ''
        if (wide) {
          // It lies on the side pointed at, or stands on it if the line went away from it.
          across ??= away ? [0, 1, 2].filter((a) => a !== out) : [out]
          const area = this.ship.area(first, this.scene.pulled(on, p, across)), sides = area.across.filter((n) => n > 1)
          row = area.blocks
          if (sides.length > 1) size = `, ${sides.join(' by ')}${area.full ? ', the most at once' : ''}`
        } else {
          const { axis, reach } = this.scene.along(on, from, p)
          row = this.ship.line(first, axis, reach, free)
          away = axis === out && row.length > 1
          across = undefined
        }
        const held = this.ship.carries(row)
        this.status = `${row.length === 1 ? this.name : `${row.length} × ${this.name}`}${size}${held ? '' : ', but nothing holds all of them'}`
        this.scene.show(row[0], held ? 'good' : 'loose', row.slice(1))
      },
      end: (done) => {
        this.scene.show(this.ghost, no ? 'refused' : 'good', [])
        if (done && !no) this.build(row)
        else {
          this.status = no ?? ''
          this.scene.lookAgain()
        }
      },
    }
  }
  private carry(on: Hit): Drag {
    const ids = this.selection, own = new Set(ids), blocks = ids.map((i) => this.ship.blocks[i]!), held = this.ship.blocks[on.i]!
    let by: Cells = [0, 0, 0], fit = this.ship.fits(blocks, own)
    const shift = () => blocks.map((b) => moved(b, by))
    return {
      move: (p) => {
        const { hit } = this.scene.find(p, false, own)
        if (hit && !hit.cut) {
          // Against the block under the pointer, as when it is placed.
          const b = this.ship.against(held[0], held[4], held[5], hit, this.fine)
          by = [b[1] - held[1], b[2] - held[2], b[3] - held[3]]
        } else {
          const step = this.fine ? 1 : 2
          by = this.scene.pulled(on.point, p).map((v) => Math.round(v / step) * step) as Cells
        }
        const near = this.fine ? undefined : this.ship.snap(shift(), own)
        if (near) by = by.map((v, a) => v + near[a]) as Cells
        fit = this.ship.fits(shift(), own)
        this.status = fit.no ?? (fit.held ? this.nameAll(blocks) : blocks.length > 1 ? 'They fit, but nothing holds them there' : 'It fits, but nothing holds it there')
        this.scene.lift(by, fit.no ? 'refused' : fit.held ? 'good' : 'loose')
      },
      end: (done) => {
        this.scene.lift([0, 0, 0])
        if (!done) this.status = ''
        else if (by.some(Boolean)) this.put(ids, shift(), 'Moved')
      },
    }
  }
  /** Changes blocks if they fit there. */
  private put(ids: number[], to: Block[], done: string) {
    const { no, held } = this.ship.fits(to, new Set(ids))
    if (no) {
      this.status = no
      return
    }
    this.ship.apply(ids.map((i, n) => ({ i, to: to[n] })))
    this.changed(`${done} ${this.nameAll(to)}${held ? '' : `, but nothing holds ${to.length > 1 ? 'them' : 'it'} there`}`)
  }

  private hover(s: Spot) {
    if (this.tool === 'place') return this.aim(s)
    if (this.tool === 'select') return
    this.scene.select(s.hit ? [s.hit.i] : [])
    const b = s.hit && this.ship.blocks[s.hit.i]
    this.status = b ? this.nameOf(b) : ''
  }
  /** Shows the block where it would go. */
  private aim(s: Spot) {
    this.spot = s
    if (!this.name) this.status = 'Choose a block to place'
    else if (s.hit?.cut) this.status = `${this.nameOf(this.ship.blocks[s.hit.i]!)} is cut through here. Point at one of its sides`
    if (!this.name || s.hit?.cut || !(s.hit || (s.floor && !this.ship.count))) {
      if (this.name && !s.hit) this.status = ''
      this.ghost = undefined
      return this.scene.show()
    }
    const kind = this.ship.kind(this.name), color = this.ship.color(this.color)
    this.at = (turn) => (s.hit ? this.ship.against(kind, turn, color, s.hit, this.fine) : this.ship.onFloor(kind, turn, color, s.floor!, this.fine))
    const free = this.guess && !this.own
    this.stand(this.fine ? this.at(this.turn) : this.ship.guess(this.at, free ? this.ship.turnsFrom(this.turn) : [this.turn], free ? s.hit : undefined))
  }
  private stand(b: Block) {
    this.ghost = b
    const no = this.ship.refuses(b)
    const held = !no && this.ship.holds(b)
    this.status = no ?? (held ? this.name : 'It fits, but nothing holds it there. Try to turn it')
    this.scene.show(b, no ? 'refused' : held ? 'good' : 'loose')
  }

  click(s: Spot, add = false) {
    if (s.docked !== undefined) {
      this.status = 'This belongs to a docked ship, which cannot be changed here'
      return
    }
    const i = s.hit?.i, b = i === undefined ? undefined : this.ship.blocks[i]
    if (this.tool === 'place') {
      this.aim(s)
      this.place()
    } else if (this.tool === 'select') {
      const had = this.selection
      if (i === undefined) this.select(add ? had : [])
      else this.select(!add ? [i] : had.includes(i) ? had.filter((o) => o !== i) : [...had, i])
      this.status = this.selection.length ? '' : 'Nothing selected'
    } else if (b && this.tool === 'paint') this.paint([i!])
    else if (b) this.remove([i!])
  }

  place() {
    const b = this.ghost
    if (!b) return
    const no = this.ship.refuses(b)
    if (no) {
      this.status = no
      return
    }
    this.build([b])
  }
  private centered = () => this.ship.centered(this.ship.kind(this.name), this.turn, this.ship.color(this.color))
  /** Places the first block in the middle of the grid. */
  center() {
    if (!this.name || this.ship.count) return
    const b = this.centered(), { lo, hi } = this.ship.box(b)
    this.stand(b)
    this.place()
    if (this.ship.count && (lo[0] + hi[0] || lo[2] + hi[2])) this.status += ', as near to the center as its size allows'
  }
  private build(row: Block[]) {
    const held = this.ship.carries(row), from = this.ship.blocks.length
    this.ship.addAll(row)
    this.last = row.map((_, n) => from + n)
    this.turn = row[0][4]
    this.own = false
    this.hide()
    this.changed(`Placed ${row.length === 1 ? this.name : `${row.length} × ${this.name}`}${held ? '' : row.length > 1 ? ', but nothing holds all of them yet' : ', but nothing holds it yet'}`)
  }
  remove(ids = this.selection) {
    if (!ids.length) return
    const name = this.nameAll(ids.map((i) => this.ship.blocks[i]!))
    this.ship.apply(ids.map((i) => ({ i, to: null })))
    this.changed(`Removed ${name}`)
    if (this.tool === 'remove') this.scene.select()
  }
  paint(ids = this.selection) {
    const color = this.ship.color(this.color)
    const other = ids.filter((i) => this.ship.blocks[i]![5] !== color)
    if (!other.length) return
    const to = other.map((i): Block => [...(this.ship.blocks[i]!.slice(0, 5) as [number, number, number, number, number]), color])
    this.ship.apply(other.map((i, n) => ({ i, to: to[n] })))
    this.changed(`Painted ${this.nameAll(to)}`)
  }
  /** Goes on placing blocks like this one. */
  more(b = this.block) {
    if (!b) return
    this.turn = b[4]
    if (b[5] >= 0) this.color = this.ship.colors[b[5]]
    this.pick(this.nameOf(b))
  }
  copy() {
    const b = this.block
    if (!b) {
      this.status = 'Only one block can be copied at a time'
      return false
    }
    const name = this.nameOf(b), can = this.names.includes(name)
    if (can) this.copied = b
    this.status = can ? `Copied ${name}` : `${name} cannot be copied`
    return can
  }
  undo() {
    this.ship.undo()
    this.hide()
    this.changed('Undone')
  }
  redo() {
    this.ship.redo()
    this.hide()
    this.changed('Done again')
  }

  /** Turns the block to place, or the selected one, as seen on the screen. */
  rotate(how: 'turn' | 'tilt' | 'roll', back = false) {
    const { right, away } = this.scene.axes()
    const [axis, way] = how === 'turn' ? [1, 1] : how === 'tilt' ? right : away
    const to = back ? -way : way
    if (this.tool === 'select') {
      const own = new Set(this.selection)
      return this.alter((l) => this.ship.turnedToFit(l, axis, to, own) ?? this.ship.turnedAll(l, axis, to), 'Turned')
    }
    this.turn = this.ship.turned(this.ghost?.[4] ?? this.turn, axis, to)
    this.own = true
    if (this.spot.hit || this.spot.floor) this.aim(this.spot)
    else if (this.ghost) this.stand(this.ship.turnedAll([this.ghost], axis, to)[0])
  }
  /** Turns the block to place, or the selected one, to the next way that connects it. */
  connect() {
    const placing = this.tool === 'place', b = placing ? this.ghost : this.block
    if (!b) {
      this.status = placing ? 'Point at the place for the block first' : 'Only one block can be connected at a time'
      return
    }
    const i = placing ? -1 : this.selection[0], pointing = placing && (this.spot.hit || this.spot.floor)
    const ways = this.ship.ways(pointing ? this.at! : (t) => this.ship.as(b, t), this.ship.turnsFrom(0), i, pointing ? this.spot.hit : undefined)
    const good = ways.filter((w) => w.links && w.links === ways[0].links), now = good.findIndex((w) => String(w.block) === String(b))
    const next = good[(now + 1) % good.length]
    if (!next) this.status = 'There is no conveyor port here that it could connect to'
    else if (now >= 0 && good.length === 1) this.status = 'This is the only way to connect it'
    else if (placing) {
      this.turn = next.block[4]
      this.own = true
      this.stand(next.block)
    } else this.put([i], [next.block], 'Connected')
  }
  /** Moves it. Blocks go through others, but cannot stay there. */
  move(to: 'right' | 'away' | 'up', back = false) {
    const [axis, way] = to === 'up' ? [1, 1] : this.scene.axes()[to]
    const step = (this.fine ? 1 : 2) * way * (back ? -1 : 1)
    const by = [0, 1, 2].map((a) => (a === axis ? step : 0)) as Cells
    if (this.tool === 'select') return this.alter((l) => l.map((b) => moved(b, by)), 'Moved')
    if (this.tool !== 'place' || !this.name) return
    if (!this.ghost) return this.start()
    this.spot = {}
    this.stand(moved(this.ghost, by))
  }
  private alter(change: (blocks: Block[]) => Block[], done: string) {
    const ids = this.selection
    if (ids.length) this.put(ids, change(ids.map((i) => this.ship.blocks[i]!)), done)
  }
  /** Shows the block above the ship, for those who do not use a mouse. */
  private start() {
    const i = this.ship.blocks.findIndex((_, i) => this.ship.editable(i))
    if (i < 0) {
      this.spot = {}
      return this.stand(this.centered())
    }
    const { lo, hi } = this.ship.box(this.ship.blocks[i]!)
    const hit: Hit = { i, axis: 1, side: 1, far: 0, point: [(lo[0] + hi[0]) / 2, hi[1], (lo[2] + hi[2]) / 2] }
    this.aim({ hit })
    this.spot = {}
    while (this.ship.refuses(this.ghost!)?.startsWith('No room')) this.ghost = this.ghost!.map((v, n) => (n === 2 ? v + 2 : v)) as unknown as Block
    this.stand(this.ghost!)
  }

  /** Returns whether the key means something here. */
  key(e: KeyboardEvent, onShip: boolean): boolean {
    const k = e.key.toLowerCase(), some = this.selection.length > 0
    if (this.carrying) {
      if (k === 'escape') this.scene.stopDrag()
      return true
    }
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.shiftKey && this.canUndo) this.undo()
      else if ((k === 'y' || (k === 'z' && e.shiftKey)) && this.canRedo) this.redo()
      else if (e.shiftKey || String(getSelection() ?? '')) return false // text of the page
      else if (k === 'c' && some) this.copy()
      else if (k === 'x' && some) { if (this.copy()) this.remove() }
      else if (k === 'v' && this.copied) this.more(this.copied)
      else return false
      return true
    }
    if (e.altKey) return false
    const turn = ({ r: 'turn', t: 'tilt', f: 'roll' } as const)[k]
    const move = ({ arrowup: ['away'], arrowdown: ['away', true], arrowright: ['right'], arrowleft: ['right', true], pageup: ['up'], pagedown: ['up', true] } as const)[k]
    if (turn) this.rotate(turn, e.shiftKey)
    else if (k === 'j' && !e.shiftKey) this.connect()
    else if (e.shiftKey) return false // with the arrow keys it turns the view
    else if (move && (some || this.ghost || (onShip && this.tool === 'place' && this.name))) this.move(move[0], move[1])
    else if (k === 's') this.search()
    else if (k === 'm') this.use('select')
    else if (k === '1') {
      this.use('select')
      this.framing = !this.framing
    }
    else if (k === 'a') this.use('paint')
    else if (k === 'enter' && onShip && this.tool === 'place') this.place()
    else if ((k === 'delete' || k === 'backspace') && some) this.remove()
    else if (k === 'delete') this.use('remove')
    else if (k === 'escape') {
      if (this.tool === 'select') this.select()
      else this.use('select')
      this.status = ''
    } else return false
    return true
  }
}
