import type { Entry } from './types.ts'

/** The PCU of blocks, and how many of them have none in the block data. The wiki lacks some. */
export function pcuOf(blocks: ReadonlyMap<string, number>, entries: Entry[]) {
  const each = new Map(entries.filter((e) => e.kind === 'block').map((e) => [e.name, e.data.pcu]))
  let pcu = 0, unknown = 0
  for (const [name, n] of blocks) {
    const one = each.get(name)
    if (one) pcu += one * n
    else unknown += n
  }
  return { pcu, unknown }
}
