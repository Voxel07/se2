// Windows. See ../recipes.ts.
import { Vector3 } from 'three'
import type { Recipe } from '../recipes.ts'
import { type Place, QUARTER, type Workpiece } from './workpiece.ts'

/** How wide the frame and its gasket are, and how far a window reaches into its box. */
const FRAME = 0.11, GASKET = 0.035, DEPTH = 0.25
/** Curved panes are made of pieces. Thin ones hide the walls between them. */
const THIN = [0.48, 0.52]

/** A line along the edge of a window: inset into it, and from its outer side (0) to the inner one (1). */
type Edge = (inset: number, deep: number) => Place[]

/** The frame along an edge, with a dark gasket between it and the glass. */
function bars(w: Workpiece, edge: Edge, closed = true) {
  for (const [look, a, b, t0, t1] of [['paint', 0, FRAME, 0, 1], ['dark', FRAME, FRAME + GASKET, 0.2, 0.8]] as const) {
    const lines = [edge(a, t0), edge(b, t0), edge(a, t1), edge(b, t1)]
    const count = lines[0].length
    for (let i = 0; i < (closed ? count : count - 1); i++) w.solid(look, lines.flatMap((l) => [l[i], l[(i + 1) % count]]))
  }
}

/** A frame with its pane, for edges that bulge outward and lie in one plane. */
function flat(w: Workpiece, edge: Edge) {
  bars(w, edge)
  w.solid('glass', [...edge(FRAME, 0.4), ...edge(FRAME, 0.6)])
}

/** Moves the sides of a flat polygon inward. */
const inset = (corners: Place[], by: number): Place[] => corners.map((c, i) => {
  const at = new Vector3(...c)
  const [u, v] = [1, corners.length - 1].map((n) => new Vector3(...corners[(i + n) % corners.length]).sub(at).normalize())
  const sine = new Vector3().crossVectors(u, v).length()
  return at.addScaledVector(u.add(v), by / sine).toArray()
})

const lerp = (a: Place, b: Place, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Place

/** A flat window from its outer corners and the matching inner ones. */
const pane = (w: Workpiece, outer: Place[], inner: Place[]) => flat(w, (n, t) => {
  const behind = inset(inner, n)
  return inset(outer, n).map((c, i) => lerp(c, behind[i], t))
})

const moved = (corners: Place[], x: number, y: number, z: number): Place[] => corners.map(([a, b, c]) => [a + x, b + y, c + z])

/** Upright windows that face the front, the right and the top. */
const front = (w: Workpiece, [x0, y0, z0]: number[], [x1, y1]: number[]) => {
  const c: Place[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]
  pane(w, c, moved(c, 0, 0, DEPTH))
}
const right = (w: Workpiece, [, y0, z0]: number[], [x1, y1, z1]: number[]) => {
  const c: Place[] = [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]]
  pane(w, c, moved(c, -DEPTH, 0, 0))
}
const top = (w: Workpiece, [x0, , z0]: number[], [x1, y1, z1]: number[]) => {
  const c: Place[] = [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]
  pane(w, c, moved(c, 0, -DEPTH, 0))
}

/** Rises from the lower front edge to the upper back one. */
const slope: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => pane(w,
  [[x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1]],
  [[x0, y0, z0 + DEPTH], [x1, y0, z0 + DEPTH], [x1, y1 - DEPTH, z1], [x0, y1 - DEPTH, z1]])

/** A slope that is closed on one side: -1 is the left one, 1 the right one. */
const sided = (side: number): Recipe => (w, from, to) => {
  slope(w, from, to)
  const x = side < 0 ? from[0] : to[0]
  const c: Place[] = [[x, from[1], from[2]], [x, to[1], to[2]], [x, from[1], to[2]]]
  pane(w, c, moved(c, -side * DEPTH, 0, 0))
}

/** An upright triangle, with its right angle below on the right or the left. */
const triangle = (side: number): Recipe => (w, [x0, y0, z0], [x1, y1, z1]) => {
  const c: Place[] = [[x0, y0, z0], [x1, y0, z0], [side < 0 ? x0 : x1, y1, z0]]
  pane(w, c, moved(c, 0, 0, z1 - z0))
}

/** Cuts off the lower back left corner of the box. */
const slanted: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => pane(w,
  [[x0, y0, z0], [x1, y0, z1], [x0, y1, z1]],
  [[x0, y0, z0 + DEPTH], [x1 - DEPTH, y0, z1], [x0, y1 - DEPTH, z1]])

/** Cuts off the upper front right corner. */
const inverted: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => pane(w,
  [[x0, y1, z0], [x1, y0, z0], [x1, y1, z1]],
  [[x0 + DEPTH, y1, z0], [x1, y0 + DEPTH, z0], [x1, y1, z1 - DEPTH]])

/** Angles of a quarter circle, evenly spread from one to the other. */
const angles = (steps: number, from = 0, to = QUARTER) => Array.from({ length: steps + 1 }, (_, i) => from + (to - from) * (i / steps))

/** A quarter disc. place takes the way from its middle along the bottom and up. */
function sector(w: Workpiece, r: number, place: (along: number, up: number, deep: number) => Place) {
  flat(w, (n, t) => {
    const round = r - n, a = Math.asin(n / round)
    return [place(n, n, t), ...angles(8, a, QUARTER - a).map((b) => place(Math.cos(b) * round, Math.sin(b) * round, t))]
  })
}

/** A quarter of a pipe that bulges to the front and top, open or closed at the sides. */
const curved = (...sides: number[]): Recipe => (w, [x0, y0], [x1, y1, z1]) => {
  const r = y1 - y0
  const at = (x: number, a: number, round: number): Place => [x, y0 + Math.sin(a) * round, z1 - Math.cos(a) * round]
  bars(w, (n, t) => {
    const round = r - t * DEPTH, a = angles(8, n / round, QUARTER - n / round)
    return [...a.map((b) => at(x0 + n, b, round)), ...a.reverse().map((b) => at(x1 - n, b, round))]
  })
  const a = angles(8, FRAME / r, QUARTER - FRAME / r)
  for (let i = 1; i < a.length; i++) {
    w.solid('glass', THIN.flatMap((t) => [a[i - 1], a[i]].flatMap((b) => [at(x0 + FRAME, b, r - t * DEPTH), at(x1 - FRAME, b, r - t * DEPTH)])))
  }
  for (const side of sides) sector(w, r, (along, up, t) => [(side < 0 ? x0 : x1) - side * t * DEPTH, y0 + up, z1 - along])
}

/** A curved pane in small triangles. at takes the share of each of its three corners. */
function patch(w: Workpiece, steps: number, at: (a: number, b: number, c: number, deep: number) => Place) {
  const point = (i: number, j: number, t: number) => at(i / steps, j / steps, (steps - i - j) / steps, t)
  const piece = (...p: [number, number][]) => w.solid('glass', THIN.flatMap((t) => p.map(([i, j]) => point(i, j, t))))
  for (let i = 0; i < steps; i++) {
    for (let j = 0; i + j < steps; j++) {
      piece([i, j], [i + 1, j], [i, j + 1])
      if (i + j < steps - 1) piece([i + 1, j], [i + 1, j + 1], [i, j + 1])
    }
  }
}

/** A quarter circle of frame in a side of the box. */
const arc = (w: Workpiece, r: number, place: (cos: number, sin: number, deep: number) => Place) =>
  bars(w, (n, t) => angles(7).map((a) => place(Math.cos(a) * (r - n), Math.sin(a) * (r - n), t)), false)

/** An eighth of a ball around the lower back right corner. */
const sphere: Recipe = (w, [, y0], [x1, y1, z1]) => {
  const r = y1 - y0
  arc(w, r, (c, s, t) => [x1 - t * DEPTH, y0 + s, z1 - c])
  arc(w, r, (c, s, t) => [x1 - c, y0 + t * DEPTH, z1 - s])
  arc(w, r, (c, s, t) => [x1 - c, y0 + s, z1 - t * DEPTH])
  patch(w, 6, (a, b, c, t) => {
    const long = (r - 2 * t * DEPTH) / Math.hypot(a, b, c)
    return [x1 - t * DEPTH - a * long, y0 + t * DEPTH + b * long, z1 - t * DEPTH - c * long]
  })
}

/** Three arcs that bulge toward the upper front left corner, with glass stretched between them. */
const inward: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const r = y1 - y0
  arc(w, r, (c, s, t) => [x0 + t * DEPTH, y0 + s, z1 - c])
  arc(w, r, (c, s, t) => [x1 - c, y1 - t * DEPTH, z1 - s])
  arc(w, r, (c, s, t) => [x1 - c, y0 + s, z0 + t * DEPTH])
  patch(w, 6, (a, b, c, t) => {
    const long = r - t * DEPTH
    return [x1 - Math.sin((a + b) * QUARTER) * long, y0 + Math.sin((b + c) * QUARTER) * long, z1 - Math.sin((a + c) * QUARTER) * long]
  })
}

export const windows: Record<string, Recipe> = {
  'Window Flat 1.25 m': front,
  'Window Flat 2.5 m': front,
  'Window Flat Half 2.5 m': front,
  'Window Corner 2.5 m': (w, from, to) => { front(w, from, to); right(w, from, to) },
  'Window Corner with Side 2.5 m': (w, from, to) => { front(w, from, to); right(w, from, to); top(w, from, to) },
  'Window Slope 1.25 m': slope,
  'Window Slope 2.5 m': slope,
  'Window Slope Half 2.5 m': slope,
  'Window Slope Long 5 m': slope,
  'Window Slope With Side 2.5 m': sided(-1),
  'Window Slope Long with Side Left 5 m': sided(-1),
  'Window Slope Long with Side Right 5 m': sided(1),
  'Window Triangle Side 1.25 m': triangle(1),
  'Window Triangle Side 2.5 m': triangle(1),
  'Window Triangle Side Large 5 m': triangle(-1),
  'Window Slanted Long 5 m': slanted,
  'Window Slanted Long Inverted 5 m': inverted,
  'Window Triangle Slanted 1.25 m': slanted,
  'Window Triangle Slanted 2.5 m': slanted,
  'Window Triangle Slanted Large 5 m': slanted,
  'Window Triangle Slanted Inverted 1.25 m': inverted,
  'Window Triangle Slanted Inverted 2.5 m': inverted,
  'Window Triangle Slanted Large Inverted 5 m': inverted,
  'Window Curved 2.5 m': curved(),
  'Window Curved with Side Left 2.5 m': curved(-1),
  'Window Curved with Side Right 2.5 m': curved(1),
  'Window Round Face 2.5 m': (w, [x0, y0, z0], [x1, , z1]) => sector(w, x1 - x0, (along, up, t) => [x1 - along, y0 + up, z0 + t * (z1 - z0)]),
  'Window Quarter Sphere 2.5 m': sphere,
  'Window Curved Inward Triangle 2.75 m': inward,
}
