import { expect, test } from 'bun:test'
import { addresses, farAway, OWN, qualities, storedQuality } from './quality.ts'

const files = { '': { 'Bed 2 m': 'x' }, 1: { 'Bed 2 m': 'a', 'O2-H2 Generator 5 m': 'b' }, 3: { 'Bed 2 m': 'c' } }

test('only what is there can be chosen', () => {
  expect(qualities(files).map((q) => q.id)).toEqual(['1', '3', OWN])
  expect(qualities({ '': { 'Bed 2 m': 'x' } })).toEqual([])
  expect(qualities({})).toEqual([])
})

test('starts with level 1, or what is nearest to it', () => {
  expect(storedQuality(files)).toBe('1')
  expect(storedQuality({ 0: {}, 3: {} })).toBe('3')
  expect(storedQuality({})).toBe(OWN)
})

test('files that somebody added win at every quality', () => {
  expect(addresses(files, '1')).toEqual({ 'Bed 2 m': '/models/Bed%202%20m.glb?v=x', 'O2-H2 Generator 5 m': '/models/1/O2-H2%20Generator%205%20m.glb?v=b' })
  expect(addresses(files, OWN)).toEqual({ 'Bed 2 m': '/models/Bed%202%20m.glb?v=x' })
  expect(addresses({}, OWN)).toEqual({})
})

test('less detail far away, where that is worth it', () => {
  const levels = { 0: { 'Bed 2 m': 'a' }, 2: { 'Bed 2 m': 'c' } }
  expect(farAway(levels, '0')).toEqual({ 'Bed 2 m': '/models/2/Bed%202%20m.glb?v=c' })
  for (const id of ['2', '3', OWN]) expect(farAway(levels, id)).toEqual({})
  expect(farAway(files, '1')).toEqual({})
})
