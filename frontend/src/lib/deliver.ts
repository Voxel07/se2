import { api, ApiError } from './api.ts'
import { normalizePlan } from './calc.ts'
import type { LocalBuild } from './local.ts'
import { merge, type Version } from './merge.ts'
import type { Plan } from './types.ts'

/** The build was saved by someone else since this browser last saw it. */
export const outdated = (e: unknown) => e instanceof ApiError && e.status === 412
export const versionOf = (p: { name: string; data?: Plan['data'] }): Version => ({ name: p.name, data: normalizePlan(p.data) })

/** Sends the browser's copy of a build. What others saved meanwhile is kept. */
export async function deliver(copy: LocalBuild): Promise<Plan> {
  let { base, updatedAt } = copy
  // Copies from before there was a base just replace what the server has.
  if (!base) return api.savePlan(copy.id, copy.name, copy.data!)
  let mine = versionOf(copy)
  for (let tries = 1; ; tries++) {
    try {
      return await api.savePlan(copy.id, mine.name, mine.data, updatedAt)
    } catch (e) {
      if (!outdated(e) || tries > 4) throw e
    }
    const p = await api.plan(copy.id), theirs = versionOf(p)
    mine = merge(versionOf(base), mine, theirs)
    base = theirs
    updatedAt = p.updatedAt
  }
}
