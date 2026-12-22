import type { ChangeRequest, Entry, EntryData } from './types.ts'

export type Field = keyof ChangeRequest['changes']

export const FIELDS: Record<Field, string> = {
  name: 'Name', category: 'Category', mass: 'Mass', health: 'Health', pcu: 'PCU', sizeM: 'Size', components: 'Parts', first: 'Goes in first',
  thruster: 'Thruster', flows: 'Connections', storage: 'Stores', inventoryKg: 'Inventory', isCargo: 'Counts as cargo', recipes: 'Recipes',
}

// Not rounded, or a small change would look like none.
const exact = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 6 })
const units = (resource: string) => (resource === 'Electricity' ? { flow: 'kW', stored: 'kWh' } : { flow: 'L/s', stored: 'L' })

/** The value of a field in words, one line for each thing in it. */
export function lines(field: Field, value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const as = <K extends keyof EntryData>(_: K) => value as NonNullable<EntryData[K]>
  switch (field) {
    case 'name':
    case 'category':
      return [String(value)]
    case 'mass':
    case 'inventoryKg':
      return [`${exact(value as number)} kg`]
    case 'sizeM':
      return [`${exact(value as number)} m`]
    case 'health':
    case 'pcu':
      return [exact(value as number)]
    case 'isCargo':
      return [value ? 'Yes' : 'No']
    case 'components':
      return as(field).map((c) => `${exact(c.critical)} × ${c.name || c.item}${c.optional ? `, ${exact(c.optional)} more for full integrity` : ''}`)
    case 'first':
      return [`${exact(as(field).count)} × ${as(field).item.replaceAll('_', ' ')}`]
    case 'flows':
      return as(field).map((f) => `${f.resource}: takes ${exact(f.maxIn)}, gives ${exact(f.maxOut)} ${units(f.resource).flow}`)
    case 'storage': {
      const s = as(field)
      return [`${exact(s.capacity)} ${units(s.resource).stored} ${s.resource}`, ...(s.slots ? [`${exact(s.slots)} slots, ${exact(s.slotMass ?? 0)} kg each`] : [])]
    }
    case 'thruster': {
      const t = as(field)
      return [t.class, `${exact(t.thrustN)} N`, `${exact(t.effSpace)} in space, ${exact(t.effAtmo)} in atmosphere`, `uses ${exact(t.consumption)} ${units(t.resource).flow} ${t.resource}`]
    }
    case 'recipes':
      return as(field).map((r) => `${r.location || 'Anywhere'}, ${exact(r.seconds)} s: ${r.inputs.map((i) => `${exact(i.amount)} × ${i.name || i.item}`).join(', ')}`)
  }
}

export interface Difference {
  field: Field
  label: string
  now: string[]
  wanted: string[]
}

/** What a request would change, next to what the catalog says now. */
export const differences = (q: ChangeRequest, entry: Entry | undefined): Difference[] =>
  (Object.keys(FIELDS) as Field[])
    .filter((f) => f in q.changes)
    .map((field) => ({
      field,
      label: FIELDS[field],
      now: lines(field, !entry ? undefined : field === 'name' || field === 'category' ? entry[field] : entry.data[field]),
      wanted: lines(field, q.changes[field]),
    }))
