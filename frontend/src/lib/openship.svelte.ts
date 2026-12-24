import { api, ApiError } from './api.ts'
import { emptyPlan } from './calc.ts'
import type { Ship } from './edit.ts'
import { deliver } from './deliver.ts'
import { baseOf, local } from './local.ts'
import { countBlocks, keepDirections, planBlocks, signature } from './shipstats.ts'
import { app, notify } from './state.svelte.ts'
import type { Plan, PlanData } from './types.ts'

const PREFIX = 'se2planner.ship.'
/** Which build belongs to a blueprint, and the blocks that the 3D view gave it. */
interface Link { id: string; blocks: string }
const links = {
  get(key: string): Link | undefined {
    try {
      return JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null') ?? undefined
    } catch { /* Storage is switched off. */ }
  },
  set(key: string, link: Link) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(link))
    } catch { /* Then the blueprint gets a new build the next time. */ }
  },
}

/** A short number for a text. crypto.subtle is only there on https. */
function digest(text: string) {
  let n = 0
  for (let i = 0; i < text.length; i++) n = (Math.imul(n, 31) + text.charCodeAt(i)) | 0
  return (n >>> 0).toString(36)
}
/** The server takes names of up to 190 bytes. */
function short(name: string) {
  let n = name.trim() || 'Imported ship'
  while (new TextEncoder().encode(n).length > 190) n = n.slice(0, -1)
  return n
}

/** The ship in the 3D view. It stays open while other pages are looked at, and its blocks go
 *  into a build, which shows its weight, thrust and flight time. */
class OpenShip {
  ship = $state.raw<Ship>()
  name = $state('')
  file = $state.raw<{ file: File; info?: File }>()
  /** Whether it was being edited when the page was left. */
  editing = false
  /** The UUID of its build, once it has one. */
  build = $state<string>()
  /** The UUID of the build that the ship on the screen was saved with or opened from. */
  stored = $state<string>()
  /** It was saved with someone else's build, so it can only be looked at and copied. */
  locked = $state(false)
  sharing = $state(false)
  private key?: string
  /** For browsers without room for a copy of the build. */
  private data?: PlanData
  private wrote = ''
  private soon?: ReturnType<typeof setTimeout>
  private later?: ReturnType<typeof setTimeout>
  private running?: Promise<void>
  private asking?: Promise<string | undefined>

  open(ship: Ship, name: string, file?: File, info?: File) {
    void this.flush()
    this.ship = ship
    this.name = name
    this.file = file && { file, info }
    this.build = this.stored = undefined
    this.editing = this.locked = false
    // Many files without a name of their own are called the same.
    this.key = file && (name === 'Imported ship' ? `${name} ${digest(signature(this.blocks()))}` : name)
    // A new ship gets its build when someone asks for it, not for every first try.
    if (file) void this.share()
  }
  /** Opens the ship that was saved with a build. */
  openStored(ship: Ship, plan: Plan & { mine: boolean }, file: File) {
    this.open(ship, plan.name)
    this.file = { file }
    this.stored = plan.id
    this.locked = !plan.mine
    if (this.locked) return
    const copy = local.get(plan.id), data = (copy?.unsaved && copy.data) || plan.data
    // If its blocks were changed by hand, the ship gets a build of its own, but only once there
    // is something to put there.
    if (signature(data.blocks) === signature(this.blocks())) this.take(plan.id, data)
  }
  /** Saves the ship with its build. write makes the file. Returns the UUID of the build. */
  async keep(write: () => Promise<File>): Promise<string | undefined> {
    const { ship } = this
    if (!ship || this.locked) return
    // This also finds out whether the build got other blocks by hand.
    this.put()
    const at = ship.last, id = this.build ?? (await this.share())
    if (!id || this.ship !== ship) return
    const file = await write()
    await api.savePlanBlueprint(id, file)
    if (this.ship !== ship) return
    ship.markSaved(at)
    return id
  }
  close() {
    void this.flush()
    this.ship = this.file = this.build = this.stored = this.key = undefined
    this.editing = this.locked = false
  }

  private blocks = () => planBlocks(countBlocks(this.ship!), app.entries).blocks

  /** Finds the build of the ship, or makes one. */
  share(): Promise<string | undefined> {
    return (this.asking ??= this.ask().finally(() => (this.asking = undefined)))
  }
  private async ask(): Promise<string | undefined> {
    const { ship, key } = this
    if (!ship || this.locked) return
    this.sharing = true
    try {
      const link = key ? links.get(key) : undefined, old = link && (await this.current(link.id))
      if (this.ship !== ship) return
      // Once someone has changed its blocks by hand, a build is no longer that of the ship.
      if (old && signature(old.data.blocks) === link!.blocks) {
        this.take(old.id, old.data)
        this.put()
      } else {
        const p = await api.createPlan(short(this.name), { ...emptyPlan(), blocks: this.blocks() })
        local.put({ ...p, mine: true })
        if (this.ship !== ship) return
        this.take(p.id, p.data)
        notify('Added to your builds.')
        this.put() // what changed in the meantime
      }
      return this.build
    } catch (e) {
      notify(`The ship could not be added to your builds: ${(e as Error).message}`, true)
    } finally {
      this.sharing = false
      // Another one was opened meanwhile.
      if (this.ship !== ship && this.file && !this.stored && !this.build) setTimeout(() => void this.share())
    }
  }
  private take(id: string, data: PlanData) {
    this.build = id
    this.data = data
    this.wrote = signature(data.blocks)
    if (this.key) links.set(this.key, { id, blocks: this.wrote })
  }
  private async current(id: string) {
    try {
      const p = await api.plan(id), copy = local.get(p.id)
      if (p.mine) return copy?.unsaved && copy.data ? { id: p.id, data: copy.data } : { id: p.id, data: p.data }
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e
    }
  }

  /** Call it after every change of the ship. */
  changed() {
    if (!this.build) return
    clearTimeout(this.soon)
    this.soon = setTimeout(() => this.put(), 300)
  }
  /** Puts the blocks into the browser's copy of the build at once, where other tabs see them, and
   *  sends it to the server every few seconds, as the page of a build does. */
  private put() {
    clearTimeout(this.soon)
    const { build: id, ship } = this
    if (!id || !ship) return
    const copy = local.get(id), data = copy?.data ?? this.data!
    if (signature(data.blocks) !== this.wrote) {
      this.build = undefined
      notify('The blocks of the build were changed by hand, so the ship gets a new one.')
      return void this.share()
    }
    const blocks = keepDirections(this.blocks(), data.blocks)
    if (JSON.stringify(blocks) === JSON.stringify(data.blocks)) return
    this.take(id, { ...data, blocks })
    local.put({ id, name: copy?.name ?? short(this.name), mine: true, updatedAt: copy?.updatedAt ?? new Date().toISOString(), data: this.data, unsaved: true, base: baseOf(copy) })
    this.later ??= setTimeout(() => void this.send(id), Math.max(0.5, app.me.saveSeconds) * 1000)
  }
  private send(id: string): Promise<void> {
    clearTimeout(this.later)
    this.later = undefined
    const mine = this.data!, name = short(this.name)
    return (this.running = (this.running ?? Promise.resolve()).then(async () => {
      const copy = local.get(id), data = copy?.data ?? mine, sent = JSON.stringify(data)
      try {
        const p = await (copy?.data ? deliver(copy) : api.savePlan(id, name, data)), now = local.get(id)
        if (!now || JSON.stringify(now.data) === sent) local.put({ ...p, mine: true })
      } catch (e) {
        const code = e instanceof ApiError ? e.status : 0
        if (code === 404) {
          // Deleted on the Builds page.
          local.forget(id)
          if (this.build === id) this.build = undefined
        } else if (this.build === id && (!code || code === 429 || code >= 500)) this.later ??= setTimeout(() => void this.send(id), 10_000)
        // Otherwise the copy in the browser is sent when the list of builds is opened.
      }
    }))
  }
  /** Sends what has not been sent yet. */
  flush(): Promise<void> {
    this.put()
    return this.later && this.build ? this.send(this.build) : (this.running ?? Promise.resolve())
  }
}
export const open = new OpenShip()

addEventListener('beforeunload', (e) => { if (open.ship?.unsaved) e.preventDefault() })
addEventListener('pagehide', () => void open.flush())
