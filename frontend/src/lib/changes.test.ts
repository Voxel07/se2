import { expect, test } from 'bun:test'
import { differences } from './changes.ts'
import type { ChangeRequest, Entry } from './types.ts'

const entry: Entry = {
  slug: 'turbine', kind: 'block', name: 'Turbine', category: 'Power', hasIcon: false, origin: 'wiki',
  data: { mass: 4097.81, pcu: 200, components: [{ item: 'Motor', name: 'Motor', critical: 16, optional: 4 }] },
}
const request = (changes: ChangeRequest['changes']): ChangeRequest => ({
  id: '1', slug: 'turbine', kind: 'block', name: 'Turbine', changes, note: '', state: 'open', createdAt: '', browser: '',
})

test('shows what is there now next to what is wanted', () => {
  const flows = [{ resource: 'Electricity', maxIn: 0, maxOut: 500 }]
  expect(differences(request({ flows, mass: 4097.8, pcu: null }), entry)).toEqual([
    { field: 'mass', label: 'Mass', now: ['4,097.81 kg'], wanted: ['4,097.8 kg'] },
    { field: 'pcu', label: 'PCU', now: ['200'], wanted: [] },
    { field: 'flows', label: 'Connections', now: [], wanted: ['Electricity: takes 0, gives 500 kW'] },
  ])
})

test('covers every kind of field, also of new entries', () => {
  const all = differences(request({
    name: 'New', category: 'Power', mass: 1, health: 2, pcu: 3, sizeM: 2.5, inventoryKg: 9, isCargo: true,
    components: [{ item: 'Motor', name: 'Motor', critical: 1, optional: 0 }], first: { item: 'Steel_Plate', count: 2 },
    thruster: { class: 'Ion', thrustN: 5, effSpace: 1, effAtmo: 0, resource: 'Electricity', consumption: 7 },
    storage: { resource: 'Hydrogen', capacity: 100, slots: 2, slotMass: 3 },
    recipes: [{ location: 'Smelter', seconds: 4, inputs: [{ item: 'Iron', name: 'Iron', amount: 21 }] }],
  }), undefined)
  expect(all).toHaveLength(13)
  expect(all.every((d) => !d.now.length && d.wanted.length)).toBe(true)
  expect(all.flatMap((d) => d.wanted).join()).not.toContain('undefined')
})
