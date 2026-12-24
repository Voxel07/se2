/**
 * Builds kept in this browser's local storage, one entry per UUID. The server
 * has the real ones; this is the list of what was made or opened here, plus a
 * copy in case the server loses one.
 */
import type { PlanData } from './types.ts'

export interface LocalBuild {
  id: string
  name: string
  mine: boolean
  updatedAt: string
  /** Missing when the browser had no room for it. */
  data?: PlanData
  /** Has changes the server did not get yet. */
  unsaved?: boolean
  /** With unsaved changes: what the server had at updatedAt, to tell them from those of others. */
  base?: { name: string; data?: PlanData }
}

/** What to keep as base when the copy is changed. */
export const baseOf = (b: LocalBuild | undefined): LocalBuild['base'] => (b?.unsaved ? b.base : b?.data && { name: b.name, data: b.data })

const PREFIX = 'se2planner.build.'
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Finds the UUID in a pasted link or text. */
export const findUuid = (text: string) => text.match(UUID)?.[0].toLowerCase()

export const local = {
  /** Tells whether the content was stored too. */
  put(b: LocalBuild): boolean {
    const { id, name, mine, updatedAt, data, unsaved, base } = b
    try {
      localStorage.setItem(PREFIX + id, JSON.stringify({ id, name, mine, updatedAt, data, unsaved, base: unsaved ? base : undefined }))
      return true
    } catch {
      try {
        localStorage.setItem(PREFIX + id, JSON.stringify({ id, name, mine, updatedAt }))
      } catch { /* Storage is full or switched off. The server still has the build. */ }
      return false
    }
  },
  get(id: string): LocalBuild | undefined {
    try {
      return JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') ?? undefined
    } catch {
      return undefined
    }
  },
  /** Whether another tab changed the copy of this build. */
  changed: (e: StorageEvent, id: string) => e.key === PREFIX + id,
  forget(id: string) {
    try {
      localStorage.removeItem(PREFIX + id)
    } catch { /* Nothing stored, nothing to forget. */ }
  },
  list(): LocalBuild[] {
    try {
      return Object.keys(localStorage)
        .filter((k) => k.startsWith(PREFIX))
        .flatMap((k) => local.get(k.slice(PREFIX.length)) ?? [])
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } catch {
      return []
    }
  },
}
