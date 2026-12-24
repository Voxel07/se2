import type { Snippet } from 'svelte'
import { api } from './api.ts'
import { SPEED_UNITS, type SpeedUnit } from './format.ts'
import type { Catalog, Entry, FirstPart, Me } from './types.ts'

const SPEED_KEY = 'se2planner.speedUnit'
function storedSpeedUnit(): SpeedUnit {
  try {
    const u = localStorage.getItem(SPEED_KEY)
    if (u && Object.hasOwn(SPEED_UNITS, u)) return u as SpeedUnit
  } catch { /* Storage is switched off. */ }
  return 'm/s'
}

/** Data every page uses. */
export const app = $state({
  path: location.pathname,
  entries: [] as Entry[],
  catalogReady: false,
  speedUnit: storedSpeedUnit(),
  /** Buttons the open page puts at the right edge of the header. */
  actions: undefined as Snippet | undefined,
  /** UUID of the open build if a ship was saved with it. The menu's 3D view then shows that one. */
  ship: undefined as string | undefined,
  /** Alerts at the top right, oldest first. */
  toasts: [] as { id: number; text: string; bad: boolean; undo?: () => void }[],
  me: { login: false, admin: '', saveSeconds: 10 } as Me,
})

/** The last save of a build that was left, so that the list of builds can wait for it. */
export const leaving = { save: Promise.resolve() }

let catalogMap: Catalog = $derived(new Map(app.entries.map((e) => [e.slug, e])))
export const catalog = () => catalogMap

export function go(path: string) {
  if (path !== location.pathname) history.pushState(null, '', path)
  app.path = path
  scrollTo(0, 0)
}
/** Changes the address of the page that is open, without a step to go back to. */
export function rename(path: string) {
  history.replaceState(null, '', path)
  app.path = path
}
addEventListener('popstate', () => (app.path = location.pathname))

/** Lets plain links navigate without reloading, but leaves new-tab clicks alone. */
export function link(e: MouseEvent) {
  const a = (e.target as Element).closest?.('a')
  if (!a || a.target || a.origin !== location.origin || e.defaultPrevented) return
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  go(a.pathname)
}

/** Remembered in this browser, for all builds. */
export function setSpeedUnit(unit: SpeedUnit) {
  app.speedUnit = unit
  try {
    localStorage.setItem(SPEED_KEY, unit)
  } catch { /* Then it lasts until the page is closed. */ }
}

/** Only needed at the start and after changes made elsewhere; edits use putEntry. */
export async function loadCatalog() {
  app.entries = await api.catalog()
  app.catalogReady = true
}

/** Puts an entry in place of the old one, or removes it, without loading the catalog again. */
export function putEntry(slug: string, entry: Entry | null) {
  if (!entry) app.entries = app.entries.filter((e) => e.slug !== slug)
  else if (app.entries.some((e) => e.slug === slug)) app.entries = app.entries.map((e) => (e.slug === slug ? entry : e))
  else app.entries = [...app.entries, entry]
}

/** Records which part of a block goes in first, or forgets it. */
export async function saveFirst(slug: string, first: FirstPart | undefined) {
  if (first) await api.setFirst(slug, first)
  else await api.clearFirst(slug)
  app.entries = app.entries.map((e) => (e.slug === slug ? { ...e, data: { ...e.data, first } } : e))
}

export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify(done)
  } catch {
    notify('Copying was blocked. Select the text and copy it by hand.', true)
  }
}

let lastToast = 0
/** With undo, the alert has a button for it and stays longer. Close it when undo no longer works. */
export function notify(text: string, bad = false, undo?: () => void): number {
  const id = ++lastToast
  // The same message again replaces the old one. More than four are too many to read.
  app.toasts = [...app.toasts.filter((t) => t.text !== text), { id, text, bad, undo }].slice(-4)
  setTimeout(() => closeToast(id), undo ? 12_000 : bad ? 8000 : 3500)
  return id
}
export function closeToast(id: number) {
  app.toasts = app.toasts.filter((t) => t.id !== id)
}

/** Runs an action and shows its error, if any. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), true)
  }
}
