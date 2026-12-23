import { expect, test } from 'bun:test'
import { Ship } from './edit.ts'
import { pcuOf } from './pcu.ts'
import type { Entry } from './types.ts'

const entry = (name: string, pcu?: number, kind = 'block') => ({ slug: name, name, kind, data: { pcu } }) as unknown as Entry

test('PCU follow the blocks on the ship', () => {
  const entries = [entry('Battery 1.5 m', 25), entry('Light Armor Cube 0.5 m', 1), entry('Laptop 0.5 m'), entry('Coffee Maker 0.5 m', 9, 'item')]
  const s = new Ship()
  s.turn([0, 0, 0, 1])
  const add = (name: string, x: number) => s.add([s.kind(name), x, 0, 0, 0, -1])
  add('Battery 1.5 m', 0)
  add('Battery 1.5 m', 10)
  const last = add('Light Armor Cube 0.5 m', 20)
  expect(pcuOf(s.tally(), entries)).toEqual({ pcu: 51, unknown: 0 })
  s.apply([{ i: last, to: null }])
  // Neither has a number: one lacks it, the other is not a block.
  add('Laptop 0.5 m', 30)
  add('Coffee Maker 0.5 m', 40)
  expect(pcuOf(s.tally(), entries)).toEqual({ pcu: 50, unknown: 2 })
  s.undo()
  expect(pcuOf(s.tally(), entries)).toEqual({ pcu: 50, unknown: 1 })
})
