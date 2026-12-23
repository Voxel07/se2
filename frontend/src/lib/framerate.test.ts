import { expect, test } from 'bun:test'
import { FrameRate } from './framerate.ts'

const run = (r: FrameRate, gap: number, frames: number, start = 0) => Array.from({ length: frames }, (_, i) => r.tick(start + i * gap)).filter((v) => v !== undefined)

test('steady frames give their rate, about twice a second', () => {
  for (const fps of [2.5, 20, 60, 165]) {
    const seen = run(new FrameRate(), 1000 / fps, Math.ceil(fps * 4))
    expect(seen.length).toBeGreaterThanOrEqual(4)
    for (const v of seen) expect(v).toBeCloseTo(fps, 3)
  }
})

test('one slow frame counts', () => {
  const r = new FrameRate()
  run(r, 10, 20)
  expect(r.tick(190 + 400)).toBeCloseTo((20 * 1000) / 590, 3)
})

test('rest and pauses do not count', () => {
  const r = new FrameRate()
  run(r, 10, 20)
  expect(r.tick(60_000)).toBeUndefined() // the page was in the background
  expect(run(r, 10, 60, 60_010)[0]).toBeCloseTo(100, 3)
  r.stop()
  expect(r.tick(61_500)).toBeUndefined()
  expect(run(r, 20, 60, 61_520)[0]).toBeCloseTo(50, 3)
})
