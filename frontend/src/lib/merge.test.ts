import { describe, expect, test } from 'bun:test'
import { emptyPlan } from './calc.ts'
import { merge, type Version } from './merge.ts'
import type { PlanData } from './types.ts'

const version = (data: Partial<PlanData> = {}, name = 'Base'): Version => ({ name, data: { ...emptyPlan(), ...data } })

describe('two people change a build', () => {
  const base = version({ blocks: [{ slug: 'a', count: 1 }, { slug: 'b', count: 2 }, { slug: 'c', count: 3 }], have: { plate: 5, motor: 1 }, built: { a: 1 } })
  test('without own changes theirs is taken as it is, in the same order', () => {
    const theirs = version({ blocks: [{ slug: 'c', count: 3 }, { slug: 'x', count: 1 }], have: { motor: 9 } }, 'New')
    expect(JSON.stringify(merge(base, structuredClone(base), theirs))).toBe(JSON.stringify(theirs))
  })
  test('changes of different things both stay', () => {
    const mine = structuredClone(base), theirs = structuredClone(base)
    mine.name = 'Mine'
    mine.data.blocks = [{ slug: 'a', count: 7 }, { slug: 'c', count: 3 }, { slug: 'new', count: 1 }]
    mine.data.have.plate = 10
    mine.data.settings.stationary = true
    theirs.data.blocks.push({ slug: 'other', count: 4 })
    theirs.data.have.motor = 0
    theirs.data.built = { a: 1, b: 2 }
    theirs.data.settings.gravity = 0
    const out = merge(base, mine, theirs)
    expect(out.name).toBe('Mine')
    expect(out.data.blocks).toEqual([{ slug: 'a', count: 7 }, { slug: 'c', count: 3 }, { slug: 'other', count: 4 }, { slug: 'new', count: 1 }])
    expect(out.data.have).toEqual({ plate: 10, motor: 0 })
    expect(out.data.built).toEqual({ a: 1, b: 2 })
    expect(out.data.settings).toMatchObject({ stationary: true, gravity: 0 })
  })
  test('of two changes of the same thing the later one counts', () => {
    const mine = structuredClone(base), theirs = structuredClone(base)
    mine.data.have.plate = 6
    theirs.data.have.plate = 7
    expect(merge(base, mine, theirs).data.have.plate).toBe(6)
  })
  test('any order of saving ends with everyone seeing the same', () => {
    // A small server with versions, and three people who change random things and save or look now and then.
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let server = structuredClone(base), at = 0
    const people = Array.from({ length: 3 }, () => ({ base: structuredClone(base), now: structuredClone(base), at: 0 }))
    const look = (p: (typeof people)[number]) => {
      p.now = merge(p.base, p.now, server)
      p.base = structuredClone(server)
      p.at = at
    }
    const save = (p: (typeof people)[number]) => {
      if (p.at !== at) look(p)
      server = structuredClone(p.now)
      p.base = structuredClone(server)
      p.at = ++at
    }
    for (let i = 0; i < 3000; i++) {
      const p = people[random(3)]
      if (random(3) === 0) p.now.data.have[`part${random(9)}`] = random(100)
      else if (random(3) === 0) p.now.data.blocks = [...p.now.data.blocks.filter((b) => b.slug !== `b${i % 5}`), ...(random(2) ? [{ slug: `b${i % 5}`, count: 1 + random(9) }] : [])]
      else if (random(2)) save(p)
      else look(p)
    }
    people.forEach(save)
    people.forEach(look)
    for (const p of people) expect(JSON.stringify(p.now)).toBe(JSON.stringify(server))
  })
})
