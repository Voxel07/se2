/** Joins what two people did to the same build at the same time. Pure functions only. */
import type { PlanBlock, PlanData } from './types.ts'

export interface Version { name: string; data: PlanData }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Theirs, with everything on top that this side changed since base. The order stays theirs. */
function join<T>(base: Record<string, T>, mine: Record<string, T>, theirs: Record<string, T>): Record<string, T> {
  const out = { ...theirs }
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(base[key], mine[key])) continue
    if (key in mine) out[key] = mine[key]
    else delete out[key]
  }
  return out
}
const bySlug = (blocks: PlanBlock[]) => Object.fromEntries(blocks.map((b) => [b.slug, b]))

/**
 * `mine` and `theirs` both started as `base`. Every kind of block, part count and setting is
 * joined by itself. Where both changed the same one, mine counts, because it is saved last.
 */
export function merge(base: Version, mine: Version, theirs: Version): Version {
  const [b, m, t] = [base.data, mine.data, theirs.data]
  return {
    name: mine.name === base.name ? theirs.name : mine.name,
    data: {
      ...t,
      blocks: Object.values(join(bySlug(b.blocks), bySlug(m.blocks), bySlug(t.blocks))),
      have: join(b.have, m.have, t.have),
      built: join(b.built, m.built, t.built),
      fuel: join(b.fuel, m.fuel, t.fuel),
      settings: join({ ...b.settings }, { ...m.settings }, { ...t.settings }) as unknown as PlanData['settings'],
    },
  }
}
