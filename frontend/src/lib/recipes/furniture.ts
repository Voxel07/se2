// Seats, terminals and what crews live with. See ../recipes.ts.
import type { Recipe } from '../recipes.ts'
import { cutSquare, type Look, type Place, round, type Workpiece } from './workpiece.ts'

/** A side view of z and y, as wide as from x0 to x1. It must bulge outward. */
function prism(w: Workpiece, look: Look, x0: number, x1: number, outline: [number, number][]) {
  w.solid(look, outline.flatMap(([z, y]): Place[] => [[x0, y, z], [x1, y, z]]))
}
/** The same slanted part on the left and the right of the middle. */
const both = (work: (side: -1 | 1) => void) => { work(-1); work(1) }
/** A lathe that stands upright around x and z. Its steps are heights and widths. */
function upright(w: Workpiece, look: Look, [x, z]: [number, number], outline: [number, number][], steps: [number, number][]) {
  w.placed([x, 0, z], 'x', -1, () => w.turn(look, outline, steps))
}

/** A pilot's chair facing the front: shell, dark cushions and a headrest. */
function chair(w: Workpiece, x: number, wide: number, [y0, y1]: [number, number], [z0, z1]: [number, number]) {
  const h = y1 - y0, d = z1 - z0
  const y = (f: number) => y0 + h * f, z = (f: number) => z0 + d * f
  w.box('paint', [x - wide * 0.45, y(0.19), z(0.08)], [x + wide * 0.45, y(0.27), z(0.82)])
  w.box('dark', [x - wide * 0.37, y(0.26), z0], [x + wide * 0.37, y(0.33), z(0.7)])
  // The back leans a little, with the cushion on its front.
  prism(w, 'paint', x - wide / 2, x + wide / 2, [[z(0.65), y(0.21)], [z(0.85), y(0.21)], [z1, y(0.8)], [z(0.83), y(0.8)]])
  prism(w, 'dark', x - wide * 0.36, x + wide * 0.36, [[z(0.55), y(0.32)], [z(0.69), y(0.32)], [z(0.86), y(0.76)], [z(0.72), y(0.76)]])
  w.box('metal', [x - wide * 0.1, y(0.77), z(0.86)], [x + wide * 0.1, y(0.88), z(0.94)])
  w.box('paint', [x - wide * 0.3, y(0.85), z(0.8)], [x + wide * 0.3, y1, z(0.97)])
  w.box('dark', [x - wide * 0.23, y(0.86), z(0.73)], [x + wide * 0.23, y1 - h * 0.02, z(0.81)])
}

/** Flight seat and seat: a chair with armrests. The flight seat has pedals in front. */
function seat(w: Workpiece, from: Place, to: Place, pedals: boolean) {
  const x = (from[0] + to[0]) / 2, half = (to[0] - from[0]) / 2
  const [y0, y1, z1] = [from[1], to[1], to[2]]
  const zf = pedals ? from[2] + 0.3 : from[2], d = z1 - zf, h = y1 - y0
  chair(w, x, half * 1.3, [y0, y1], [zf, z1])
  upright(w, 'paint', [x, zf + d * 0.55], cutSquare(0.55), [[y0, 0], [y0, d * 0.42], [y0 + 0.09, d * 0.42], [y0 + 0.14, d * 0.28], [y0 + h * 0.2, d * 0.28]])
  both((s) => {
    const inner = x + s * (half - 0.17), outer = x + s * half
    const lo = Math.min(inner, outer), hi = Math.max(inner, outer)
    w.box('paint', [lo + 0.05, y0 + h * 0.2, zf + d * 0.5], [hi - 0.05, y0 + h * 0.43, zf + d * 0.66])
    w.box('paint', [lo, y0 + h * 0.43, zf + d * 0.12], [hi, y0 + h * 0.48, zf + d * 0.76])
    w.box('dark', [lo + 0.02, y0 + h * 0.475, zf + d * 0.35], [hi - 0.02, y0 + h * 0.505, zf + d * 0.73])
    if (!pedals) return
    const cx = (lo + hi) / 2
    w.rod('black', [cx, y0 + h * 0.47, zf + d * 0.22], [cx, y0 + h * 0.6, zf + d * 0.18], 0.028)
    w.box('metal', [x + s * 0.2 - 0.04, y0 + 0.03, from[2] + 0.08], [x + s * 0.2 + 0.04, y0 + 0.09, zf + d * 0.3])
    prism(w, 'dark', x + s * 0.2 - 0.11, x + s * 0.2 + 0.11, [[from[2], y0 + 0.02], [from[2] + 0.14, y0 + 0.02], [from[2] + 0.14, y0 + 0.18], [from[2] + 0.1, y0 + 0.18]])
  })
}

/** A console around the front and the sides of the chair, open to the back. */
const controlSeat: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, top = y0 + 0.75, under = y0 + 0.48
  chair(w, x, 0.8, [y0 + 0.22, y1], [-0.25, 0.85])
  // The rail that the chair slides on.
  w.box('dark', [x - 0.2, y0, -0.1], [x + 0.2, y0 + 0.14, z1 - 0.2])
  w.box('metal', [x - 0.28, y0 + 0.02, z1 - 0.2], [x + 0.28, y0 + 0.12, z1])
  w.box('metal', [x - 0.12, y0 + 0.13, 0.15], [x + 0.12, y0 + 0.45, 0.5])
  // The front of the desk, then its corners and sides.
  w.box('paint', [x - 0.65, under, z0 + 0.012], [x + 0.65, top, z0 + 0.42])
  w.box('dark', [x - 0.3, under + 0.06, z0], [x + 0.3, top - 0.08, z0 + 0.1])
  both((s) => {
    const at = (dx: number, y: number, z: number): Place => [x + s * dx, y, z]
    const half = (x1 - x0) / 2
    const corner: [number, number][] = [[0.64, z0 + 0.02], [0.82, z0 + 0.02], [half - 0.03, z0 + 0.62], [half - 0.5, z0 + 0.78], [0.64, z0 + 0.42]]
    w.solid('paint', corner.flatMap(([dx, z]) => [at(dx, under + 0.01, z), at(dx, top - 0.01, z)]))
    w.solid('paint', [under, top].flatMap((y) => [at(half - 0.5, y, z0 + 0.7), at(half, y, z0 + 0.66), at(half, y, 0.45), at(half - 0.42, y, 0.45)]))
    w.solid('paint', [y0, under + 0.02].flatMap((y) => [at(half - 0.4, y, -0.4), at(half - 0.04, y, -0.4), at(half - 0.04, y, 0.3), at(half - 0.4, y, 0.3)]))
    w.solid('dark', [y0 + 0.1, under - 0.08].flatMap((y) => [at(half - 0.1, y, -0.25), at(half - 0.02, y, -0.25), at(half - 0.02, y, 0.15), at(half - 0.1, y, 0.15)]))
    // A screen on each corner, turned to the pilot.
    w.solid('dark', [at(0.55, top, z0 + 0.28), at(0.95, top, z0 + 0.55), at(0.55, top + 0.3, z0 + 0.22), at(0.95, top + 0.3, z0 + 0.49), at(0.6, top, z0 + 0.18), at(1, top, z0 + 0.45)])
    w.solid('light', [at(0.6, top + 0.05, z0 + 0.325), at(0.9, top + 0.05, z0 + 0.528), at(0.6, top + 0.25, z0 + 0.285), at(0.9, top + 0.25, z0 + 0.488), at(0.75, top + 0.15, z0 + 0.36)])
    // Hand rest with a stick.
    w.box('dark', [x + s * 0.72 - 0.14, top - 0.02, -0.05], [x + s * 0.72 + 0.14, top + 0.04, 0.4])
    w.rod('black', at(0.72, top, 0.05), at(0.72, top + 0.18, 0), 0.03)
  })
  // The main screen in front.
  prism(w, 'dark', x - 0.42, x + 0.42, [[z0 + 0.06, top], [z0 + 0.16, top], [z0 + 0.14, top + 0.3], [z0 + 0.08, top + 0.3]])
  prism(w, 'light', x - 0.36, x + 0.36, [[z0 + 0.14, top + 0.04], [z0 + 0.17, top + 0.04], [z0 + 0.155, top + 0.26], [z0 + 0.13, top + 0.26]])
}

/** A low nose that rises to a tall back, with a glass canopy over the pilot. */
const cockpit: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, half = (x1 - x0) / 2, belly = y0 + 0.5, back = z1 - 0.95
  prism(w, 'paint', x - half + 0.02, x + half - 0.02, [[z0 + 0.02, y0 + 0.15], [z0 + 0.3, y0 + 0.008], [back + 0.01, y0 + 0.008], [back + 0.01, belly], [z0 + 0.02, belly]])
  w.box('dark', [x - 0.45, y0, -0.6], [x + 0.45, y0 + 0.05, 0.4])
  w.solid('paint', [-1, 1].flatMap((s): Place[] => [
    [x + s * half * 0.98, y0 + 0.008, back], [x + s * half * 0.98, y0 + 0.008, z1 - 0.02], [x + s * half * 0.98, y1 - 0.4, back], [x + s * half * 0.98, y1 - 0.4, z1 - 0.02],
    [x + s * half * 0.6, y1, back], [x + s * half * 0.6, y1, z1 - 0.3],
  ]))
  // A hatch at the back and lamps at the nose.
  w.box('dark', [x - 0.5, y0 + 0.2, z1 - 0.06], [x + 0.5, y0 + 1.3, z1 - 0.008])
  w.box('metal', [x - 0.25, y0 + 0.75, z1 - 0.02], [x + 0.25, y0 + 0.83, z1])
  w.box('dark', [x - 0.3, y1 - 0.02, back + 0.15], [x + 0.3, y1 - 0.004, back + 0.45])
  both((s) => {
    w.box('light', [x + s * 0.5 - 0.12, y0 + 0.28, z0], [x + s * 0.5 + 0.12, y0 + 0.38, z0 + 0.05])
    // Side walls that climb to the back, with a yellow rail on top.
    const [lo, hi] = [x + s * 0.48, x + s * (half - 0.02)].sort((a, b) => a - b)
    prism(w, 'paint', lo, hi, [[z0 + 0.04, belly - 0.01], [back + 0.01, belly - 0.01], [back + 0.01, y1 - 0.45], [z0 + 0.04, belly + 0.05]])
    prism(w, 'yellow', x + s * 0.56 - 0.05, x + s * 0.56 + 0.05, [[z0 + 0.5, belly + 0.23], [back, y1 - 0.45], [back, y1 - 0.37], [z0 + 0.5, belly + 0.31]])
    w.rod('dark', [x + s * (half - 0.03), y0 + 0.65, 0.2], [x + s * half, y0 + 0.65, 0.2], 0.24, 0.24, 12)
  })
  // Seat, instruments and the canopy over both.
  chair(w, x, 0.55, [belly, y1 - 0.45], [-0.15, back - 0.02])
  prism(w, 'dark', x - 0.45, x + 0.45, [[z0 + 0.35, belly], [-0.5, belly], [-0.55, belly + 0.35], [-0.7, belly + 0.35]])
  w.box('light', [x - 0.2, belly + 0.22, -0.56], [x + 0.2, belly + 0.32, -0.51])
  prism(w, 'glass', x - 0.47, x + 0.47, [[z0 + 0.3, belly + 0.05], [back, belly + 0.05], [back, y1 - 0.08], [-0.1, y1 - 0.2]])
}

/** A bed along x, with the pillow at the right end. */
const bed: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  for (const x of [x0, x1 - 0.1]) {
    prism(w, 'paint', x, x + 0.1, [[z0, y0], [z1, y0], [z1, y1 - 0.07], [z1 - 0.07, y1], [z0 + 0.07, y1], [z0, y1 - 0.07]])
    w.box('dark', [x - 0.006, y1 - 0.15, z0 + 0.2], [x + 0.106, y1 - 0.06, z1 - 0.2])
  }
  w.box('dark', [x0 + 0.095, y0, z0 + 0.06], [x1 - 0.095, y0 + 0.1, z1 - 0.06])
  w.box('paint', [x0 + 0.09, y0 + 0.09, z0 + 0.02], [x1 - 0.09, y0 + 0.24, z1 - 0.02])
  w.box('white', [x0 + 0.1, y0 + 0.23, z0 + 0.07], [x1 - 0.1, y0 + 0.31, z1 - 0.07])
  // Blanket and pillow.
  w.box('metal', [x0 + 0.11, y0 + 0.24, z0 + 0.05], [x1 - 0.65, y0 + 0.335, z1 - 0.05])
  prism(w, 'white', x1 - 0.48, x1 - 0.14, [[z0 + 0.15, y0 + 0.3], [z1 - 0.15, y0 + 0.3], [z1 - 0.22, y0 + 0.42], [z0 + 0.22, y0 + 0.42]])
  w.box('metal', [(x0 + x1) / 2 - 0.3, y0 + 0.02, z0 + 0.03], [(x0 + x1) / 2 + 0.3, y0 + 0.07, z0 + 0.07])
}

/** A reclined bed under a glass hood, the head at the back. Shown until the model from Blender is loaded. */
const cryoPod: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2
  w.box('paint', [x0, y0, z0 + 0.02], [x1, y0 + 0.4, z1 - 0.02])
  w.box('dark', [x0 + 0.15, y0 + 0.39, z0 + 0.15], [x1 - 0.15, y0 + 0.55, z1 - 0.5])
  // The head end is a tall block.
  prism(w, 'paint', x0 + 0.2, x1 - 0.2, [[z1 - 0.7, y0 + 0.39], [z1, y0 + 0.39], [z1, y1 - 0.3], [z1 - 0.3, y1], [z1 - 0.7, y1]])
  w.box('light', [x - 0.5, y1 - 0.3, z1 - 0.72], [x + 0.5, y1 - 0.18, z1 - 0.68])
  prism(w, 'white', x - 0.45, x + 0.45, [[z0 + 0.3, y0 + 0.5], [z1 - 0.69, y0 + 0.5], [z1 - 0.69, y0 + 1.4], [z0 + 0.3, y0 + 0.75]])
  prism(w, 'metal', x - 0.3, x + 0.3, [[z1 - 1.05, y0 + 1.15], [z1 - 0.72, y0 + 1.34], [z1 - 0.72, y0 + 1.5], [z1 - 1.05, y0 + 1.31]])
  prism(w, 'glass', x - 0.65, x + 0.65, [[z0 + 0.2, y0 + 0.56], [z1 - 0.71, y0 + 0.56], [z1 - 0.71, y1 - 0.4], [z1 - 1.1, y1 - 0.45], [z0 + 0.2, y0 + 1.15]])
  both((s) => w.box('paint', [x + s * 0.8 - 0.12, y0 + 0.39, z0 + 0.17], [x + s * 0.8 + 0.12, y0 + 0.8, z1 - 0.6]))
  // Controls at the foot end.
  w.box('dark', [x - 0.45, y0 + 0.07, z0], [x + 0.45, y0 + 0.33, z0 + 0.04])
  w.box('light', [x - 0.3, y0 + 0.13, z0], [x + 0.05, y0 + 0.27, z0 + 0.03])
}

/** A room that is open to the front, with a round stand under a lamp. */
const medicalRoom: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, mid = (z0 + z1) / 2
  w.box('paint', [x0 + 0.02, y0 + 0.01, z1 - 0.6], [x1 - 0.02, y1 - 0.01, z1])
  for (const [lo, hi] of [[y0, y0 + 0.25], [y1 - 0.25, y1]]) {
    w.box('paint', [x0 + 0.04, lo, mid + 0.6], [x1 - 0.04, hi, z1 - 0.04])
  }
  both((s) => {
    const span = (a: number, b: number) => [x + s * a, x + s * b].sort((p, q) => p - q) as [number, number]
    const half = (x1 - x0) / 2
    const [lo, hi] = span(half - 0.6, half - 0.02)
    w.box('paint', [lo, y0, z0 + 0.02], [hi, y1, z1 - 0.58])
    // Rims of dark at floor and ceiling, a window and a hatch outside.
    const [a, b] = span(half - 0.1, half)
    w.box('dark', [a, y1 - 0.14, z0 + 0.1], [b, y1 - 0.04, z1 - 0.1])
    w.box('dark', [a, y0 + 1.15, mid + 0.3], [b, y0 + 1.85, z1 - 0.5])
    w.box('dark', [a, y0 + 0.4, z0 + 0.5], [b, y0 + 1.5, mid - 0.5])
    // Lamps at the entrance.
    const [c, d] = span(half - 0.4, half - 0.2)
    w.box('light', [c, y0 + 0.8, z0], [d, y0 + 1.8, z0 + 0.05])
    const [e, f] = span(0.55, 0.95)
    w.rod('metal', [(e + f) / 2, y0 + 0.2, z1 - 0.8], [(e + f) / 2, y1 - 0.2, z1 - 0.8], 0.17)
    w.rod('white', [(e + f) / 2, y0 + 0.9, z1 - 0.8], [(e + f) / 2, y0 + 1.6, z1 - 0.8], 0.22)
  })
  upright(w, 'metal', [x, mid + 0.4], round(20), [[y0 + 0.02, 0], [y0 + 0.02, 1.25], [y0 + 0.2, 1.25], [y0 + 0.3, 1.05], [y0 + 0.3, 0]])
  upright(w, 'light', [x, mid + 0.4], round(20), [[y0 + 0.29, 0], [y0 + 0.29, 0.75], [y0 + 0.32, 0.75], [y0 + 0.32, 0]])
  upright(w, 'white', [x, mid + 0.4], round(20), [[y1 - 0.55, 0], [y1 - 0.55, 0.8], [y1 - 0.35, 0.95], [y1 - 0.02, 0.95], [y1 - 0.02, 0]])
  w.box('dark', [x - 0.35, y0 + 1, z1 - 0.65], [x + 0.35, y0 + 1.8, z1 - 0.59])
  w.box('light', [x - 0.07, y0 + 1.15, z1 - 0.67], [x + 0.07, y0 + 1.65, z1 - 0.64])
  w.box('light', [x - 0.25, y0 + 1.33, z1 - 0.675], [x + 0.25, y0 + 1.47, z1 - 0.645])
}

/** A tall machine with a screen, a keypad and two bins in front. */
const survivalKit: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.25
  for (const [lo, hi] of [[y0, y0 + 0.2], [y1 - 0.2, y1]]) w.box('paint', [x0 + 0.01, lo, z0 + 0.04], [x1 - 0.01, hi, z1 - 0.01])
  w.box('paint', [x0 + 0.05, y0 + 0.19, face], [x1 - 0.05, y1 - 0.19, z1 - 0.06])
  w.box('dark', [x0 + 0.15, y0 + 0.25, z1 - 0.07], [x1 - 0.15, y0 + 1.05, z1])
  for (const [a, b] of [[x0, x0 + 0.06], [x1 - 0.06, x1]]) w.box('dark', [a, y0 + 0.3, face + 0.15], [b, y0 + 1.1, z1 - 0.3])
  // Screen under a hood.
  w.box('dark', [x - 0.52, y0 + 1.45, face - 0.07], [x + 0.52, y0 + 2.12, face + 0.01])
  w.box('black', [x - 0.44, y0 + 1.53, face - 0.085], [x + 0.44, y0 + 2.04, face - 0.06])
  prism(w, 'dark', x - 0.6, x + 0.6, [[face + 0.01, y0 + 2.14], [face + 0.01, y1 - 0.19], [z0 + 0.05, y1 - 0.19], [z0 + 0.05, y1 - 0.25]])
  prism(w, 'metal', x - 0.55, x + 0.55, [[face + 0.01, y0 + 1.05], [z0 + 0.04, y0 + 1.12], [z0 + 0.04, y0 + 1.2], [face + 0.01, y0 + 1.36]])
  w.box('light', [x - 0.4, y0 + 1.19, z0 + 0.09], [x - 0.15, y0 + 1.25, z0 + 0.14])
  both((s) => prism(w, 'paint', x + s * 0.4 - 0.2, x + s * 0.4 + 0.2, [[face + 0.01, y0 + 0.19], [z0, y0 + 0.19], [z0, y0 + 0.55], [z0 + 0.12, y0 + 0.75], [face + 0.01, y0 + 0.75]]))
  w.box('dark', [x - 0.13, y0 + 0.2, face - 0.04], [x + 0.13, y0 + 0.95, face + 0.01])
}

/** A cabin with a glass door in front, hinged on the right. */
const shower: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, t = 0.09, face = z0 + 0.05, dark = y0 + 0.6
  for (const [a, b] of [[x0, x0 + t], [x1 - t, x1]]) {
    w.box('dark', [a, y0, face], [b, dark, z1])
    w.box('paint', [a, dark, face], [b, y1, z1])
  }
  w.box('dark', [x0 + t, y0, face], [x1 - t, y0 + 0.12, z1 - 0.001])
  w.box('dark', [x0 + t, y0 + 0.11, z1 - t], [x1 - t, dark, z1 - 0.001])
  w.box('paint', [x0 + t, dark, z1 - t], [x1 - t, y1 - 0.001, z1 - 0.001])
  w.box('paint', [x0 + t, y1 - 0.12, face], [x1 - t, y1 - 0.001, z1 - t])
  // The door frame and the pane.
  for (const [a, b] of [[x0 + t, x - 0.4], [x + 0.4, x1 - t]]) w.box('paint', [a, y0 + 0.11, face + 0.005], [b, y1 - 0.11, face + 0.09])
  w.box('paint', [x - 0.4, y0 + 0.11, face + 0.005], [x + 0.4, y0 + 0.24, face + 0.09])
  w.box('paint', [x - 0.4, y1 - 0.3, face + 0.005], [x + 0.4, y1 - 0.11, face + 0.09])
  w.box('glass', [x - 0.41, y0 + 0.23, face + 0.035], [x + 0.41, y1 - 0.29, face + 0.05])
  w.box('metal', [x - 0.36, y0 + 1, z0], [x - 0.3, y0 + 1.6, face + 0.04])
  for (const y of [0.5, 1.95]) w.box('metal', [x + 0.38, y0 + y, z0 + 0.02], [x + 0.45, y0 + y + 0.12, face + 0.04])
  // Shower head and pipe on the back wall.
  w.rod('metal', [x, y0 + 0.9, z1 - 0.12], [x, y1 - 0.4, z1 - 0.12], 0.025)
  w.rod('metal', [x, y1 - 0.4, z1 - 0.12], [x, y1 - 0.48, z1 - 0.35], 0.03, 0.1, 10)
}

/** A bowl on a plate with the cistern behind it and a grip on each side. */
const toilet: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, seatTop = y0 + 0.46, bowl = z0 + 0.36
  w.box('paint', [x0, y0, z0], [x1, y0 + 0.07, z1])
  prism(w, 'paint', x - 0.36, x + 0.36, [[z1 - 0.35, y0 + 0.06], [z1 - 0.01, y0 + 0.06], [z1 - 0.01, y1 - 0.18], [z1 - 0.1, y1 - 0.11], [z1 - 0.35, y1 - 0.11]])
  w.box('dark', [x - 0.12, y1 - 0.12, z1 - 0.27], [x + 0.12, y1 - 0.08, z1 - 0.17])
  upright(w, 'paint', [x, bowl], round(14), [[y0 + 0.06, 0.19], [y0 + 0.2, 0.17], [seatTop - 0.05, 0.3]])
  upright(w, 'white', [x, bowl], round(14), [[seatTop - 0.05, 0.3], [seatTop, 0.31], [seatTop, 0.21], [seatTop - 0.12, 0.13]])
  upright(w, 'black', [x, bowl], round(14), [[seatTop - 0.12, 0.13], [seatTop - 0.14, 0]])
  w.box('dark', [x - 0.19, seatTop - 0.04, bowl + 0.24], [x + 0.19, seatTop + 0.04, z1 - 0.34])
  both((s) => {
    const at = x + s * 0.42
    // Cheeks beside the bowl that run back into the cistern.
    prism(w, 'paint', x + s * 0.34 - 0.06, x + s * 0.34 + 0.06, [[bowl - 0.1, y0 + 0.06], [z1 - 0.34, y0 + 0.06], [z1 - 0.34, seatTop + 0.06], [bowl + 0.1, seatTop + 0.06], [bowl - 0.1, seatTop - 0.12]])
    for (const z of [bowl - 0.12, bowl + 0.3]) w.rod('metal', [at, y0 + 0.05, z], [at, y1 - 0.03, z], 0.03)
    w.box('metal', [at - 0.035, y1 - 0.07, bowl - 0.16], [at + 0.035, y1, bowl + 0.34])
  })
}

/** A cabinet with a basin, the tap at the back and a pedal in front. */
const sink: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.07, top = y1 - 0.2
  w.box('dark', [x0 + 0.01, y0, face], [x1 - 0.01, y0 + 0.09, z1 - 0.01])
  w.box('paint', [x0 + 0.02, y0 + 0.09, face], [x1 - 0.02, top - 0.14, z1 - 0.02])
  // Four rims around the hollow.
  for (const [a, b] of [[x0, x0 + 0.15], [x1 - 0.15, x1]]) w.box('paint', [a, top - 0.15, face - 0.02], [b, top, z1])
  w.box('paint', [x0 + 0.15, top - 0.149, face - 0.019], [x1 - 0.15, top - 0.001, face + 0.1])
  w.box('paint', [x0 + 0.15, top - 0.149, z1 - 0.18], [x1 - 0.15, top - 0.001, z1 - 0.001])
  w.box('metal', [x0 + 0.14, top - 0.145, face + 0.09], [x1 - 0.14, top - 0.11, z1 - 0.17])
  w.rod('black', [x, top - 0.115, 0], [x, top - 0.1, 0], 0.04)
  w.rod('metal', [x, top - 0.01, z1 - 0.09], [x, y1 - 0.03, z1 - 0.09], 0.035)
  w.box('metal', [x - 0.035, y1 - 0.06, z1 - 0.34], [x + 0.035, y1, z1 - 0.06])
  w.box('dark', [x - 0.3, y0 + 0.14, face - 0.027], [x + 0.3, y0 + 0.5, face + 0.01])
  w.box('paint', [x - 0.24, y0 + 0.16, face - 0.035], [x + 0.24, y0 + 0.44, face])
  w.box('metal', [x - 0.15, y0 + 0.02, z0], [x + 0.15, y0 + 0.07, face + 0.01])
}

/** A tall oven column on the left as you look at it, then cooktop and sink under a hood. */
const kitchen: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const col = x0 + 0.75, face = z0 + 0.04, counter = y0 + 0.95
  w.box('paint', [x0, y0, face], [col, y1, z1])
  w.box('dark', [x0 + 0.08, y0 + 1.1, face - 0.025], [col - 0.08, y0 + 1.8, face + 0.01])
  w.box('black', [x0 + 0.14, y0 + 1.25, z0], [col - 0.25, y0 + 1.68, face])
  w.box('black', [x0 + 0.14, y0 + 0.55, face - 0.02], [col - 0.14, y0 + 0.9, face - 0.01])
  w.box('dark', [x0 + 0.1, y0 + 0.5, face - 0.008], [col - 0.1, y0 + 0.95, face + 0.01])
  w.box('metal', [x0 + 0.14, y0 + 1.95, face - 0.02], [col - 0.14, y0 + 2.0, face + 0.01])
  // Lower cabinet and worktop.
  w.box('dark', [col, y0, face + 0.06], [x1 - 0.01, y0 + 0.09, z1 - 0.01])
  w.box('paint', [col - 0.01, y0 + 0.09, face + 0.02], [x1 - 0.005, counter, z1 - 0.005])
  w.box('metal', [col - 0.005, counter - 0.01, z0], [x1, counter + 0.07, z1 - 0.002])
  w.box('dark', [col + 0.2, y0 + 0.2, face], [x1 - 0.2, y0 + 0.75, face + 0.03])
  w.box('metal', [col + 0.45, y0 + 0.62, z0 + 0.005], [x1 - 0.45, y0 + 0.68, face + 0.01])
  w.box('black', [x1 - 0.75, counter + 0.06, z0 + 0.08], [x1 - 0.08, counter + 0.085, z1 - 0.2])
  for (const x of [x1 - 0.57, x1 - 0.25]) w.rod('copper', [x, counter + 0.08, 0], [x, counter + 0.095, 0], 0.12, 0.12, 12)
  w.box('dark', [col + 0.15, counter + 0.06, z0 + 0.1], [col + 0.7, counter + 0.08, z1 - 0.25])
  w.rod('metal', [col + 0.42, counter + 0.05, z1 - 0.18], [col + 0.42, counter + 0.33, z1 - 0.18], 0.025)
  w.rod('metal', [col + 0.42, counter + 0.31, z1 - 0.16], [col + 0.42, counter + 0.31, z1 - 0.4], 0.025)
  // Back wall, hood and its light.
  w.box('dark', [col - 0.012, counter, z1 - 0.12], [x1 - 0.005, y1 - 0.6, z1 - 0.004])
  prism(w, 'paint', col - 0.005, x1, [[z1, y1 - 0.65], [z1, y1], [z0 + 0.1, y1], [z0, y1 - 0.1], [z0, y1 - 0.4], [z0 + 0.25, y1 - 0.65]])
  w.box('light', [col + 0.2, y1 - 0.67, z0 + 0.35], [x1 - 0.2, y1 - 0.64, z0 + 0.45])
}

/** A head with a display that juts out over the pot. */
const coffeeMaker: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2
  for (const a of [x0 + 0.01, x1 - 0.05]) for (const b of [z0 + 0.02, z1 - 0.06]) w.box('dark', [a, y0, b], [a + 0.04, y0 + 0.03, b + 0.04])
  w.box('dark', [x0, y0 + 0.025, z0 + 0.005], [x1, y0 + 0.07, z1])
  w.box('paint', [x0 + 0.005, y0 + 0.065, z1 - 0.15], [x1 - 0.005, y1 - 0.18, z1 - 0.002])
  w.box('paint', [x0, y1 - 0.19, z0 + 0.02], [x1, y1 - 0.015, z1 - 0.001])
  w.box('dark', [x0 + 0.02, y1 - 0.02, z0 + 0.05], [x1 - 0.02, y1, z1 - 0.03])
  w.box('black', [x0 + 0.03, y1 - 0.14, z0 + 0.006], [x1 - 0.03, y1 - 0.05, z0 + 0.025])
  w.box('light', [x - 0.05, y1 - 0.11, z0], [x + 0.01, y1 - 0.08, z0 + 0.01])
  const pot: [number, number] = [x, z0 + 0.12]
  upright(w, 'glass', pot, round(10), [[y0 + 0.07, 0], [y0 + 0.07, 0.07], [y0 + 0.23, 0.065], [y0 + 0.23, 0]])
  upright(w, 'metal', pot, round(10), [[y0 + 0.23, 0], [y0 + 0.23, 0.072], [y0 + 0.26, 0.05], [y0 + 0.33, 0.05]])
}

/** A top against a back wall, with a shelf low down. */
const table: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  w.box('paint', [x0, y1 - 0.09, z0], [x1, y1, z1])
  w.box('paint', [x0 + 0.03, y0 + 0.01, z1 - 0.1], [x1 - 0.03, y1 - 0.08, z1 - 0.005])
  w.box('dark', [x0 + 0.02, y0, z0 + 0.08], [x1 - 0.02, y0 + 0.07, z1 - 0.02])
  w.box('paint', [x0 + 0.04, y0 + 0.06, z0 + 0.1], [x1 - 0.04, y0 + 0.24, z1 - 0.09])
  w.rod('dark', [x0 + 0.1, y0 + 0.34, z0 + 0.3], [x1 - 0.1, y0 + 0.34, z0 + 0.3], 0.08)
  for (const [a, b] of [[x0 + 0.01, x0 + 0.09], [x1 - 0.09, x1 - 0.01]]) w.box('dark', [a, y0 + 0.05, z1 - 0.3], [b, y1 - 0.085, z1 - 0.08])
}

/** Two doors with yellow handles over two drawers. */
const locker: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.07
  w.box('paint', [x0 + 0.02, y0, face], [x1 - 0.02, y1, z1 - 0.02])
  w.box('dark', [x0 + 0.08, y0 + 0.05, z1 - 0.03], [x1 - 0.08, y1 - 0.08, z1])
  for (const [a, b] of [[x0, x0 + 0.03], [x1 - 0.03, x1]]) for (const y of [y0 + 0.15, y1 - 0.45]) w.box('dark', [a, y, face + 0.12], [b, y + 0.3, z1 - 0.15])
  for (const [a, b] of [[x0, x0 + 0.13], [x1 - 0.13, x1]]) w.box('paint', [a, y0 + 0.001, z0 + 0.02], [b, y0 + 0.4, face + 0.01])
  both((s) => {
    const at = x + s * 0.19
    w.box('dark', [at - 0.16, y0 + 0.55, face - 0.04], [at + 0.16, y1 - 0.3, face + 0.01])
    w.box('yellow', [at - s * 0.11 - 0.02, y0 + 1.05, z0], [at - s * 0.11 + 0.02, y0 + 1.3, face - 0.03])
    w.box('metal', [at - 0.04, y0 + 1, face - 0.05], [at + 0.04, y0 + 1.07, face - 0.03])
    w.box('dark', [at - 0.16, y0 + 0.14, face - 0.045], [at + 0.16, y0 + 0.4, face + 0.01])
  })
  w.box('dark', [x - 0.3, y1 - 0.22, face - 0.05], [x + 0.3, y1 - 0.14, face + 0.01])
}

/** A chest with rounded edges, two straps and a latch on both long sides. */
const crate: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const chest = (look: Look, a: number, b: number, inset: number) => {
    const [lo, hi, front, back, c] = [y0 + 0.03 + inset, y1 - inset, z0 + 0.03 + inset, z1 - 0.03 - inset, 0.07]
    prism(w, look, a, b, [[front + c, lo], [back - c, lo], [back, lo + c], [back, hi - c], [back - c, hi], [front + c, hi], [front, hi - c], [front, lo + c]])
  }
  chest('paint', x0 + 0.02, x1 - 0.02, 0.012)
  for (const x of [x0 + 0.14, x1 - 0.21]) chest('dark', x, x + 0.07, 0)
  for (const x of [x0 + 0.1, x1 - 0.22]) w.box('dark', [x, y0, z0 + 0.09], [x + 0.12, y0 + 0.06, z1 - 0.09])
  for (const [a, b] of [[x0, x0 + 0.03], [x1 - 0.03, x1]]) w.box('dark', [a, y0 + 0.22, z0 + 0.13], [b, y0 + 0.32, z1 - 0.13])
  const x = (x0 + x1) / 2
  for (const [a, b] of [[z0, z0 + 0.05], [z1 - 0.05, z1]]) w.box('metal', [x - 0.07, y0 + 0.25, a], [x + 0.07, y0 + 0.35, b])
}

/** An upright drum with rims, two bands and a dark lid. */
const barrel: Recipe = (w, [x0, y0], [x1, y1, z1]) => {
  const at: [number, number] = [(x0 + x1) / 2, 0], r = z1, outline = cutSquare(0.5)
  upright(w, 'paint', at, outline, [[y0, 0], [y0, r - 0.03], [y0 + 0.04, r], [y0 + 0.2, r], [y0 + 0.2, r - 0.04]])
  upright(w, 'paint', at, outline, [[y0 + 0.24, r - 0.03], [y1 - 0.24, r - 0.03]])
  upright(w, 'paint', at, outline, [[y1 - 0.2, r - 0.04], [y1 - 0.2, r], [y1 - 0.04, r], [y1, r - 0.03], [y1, r - 0.08]])
  upright(w, 'dark', at, outline, [[y1, r - 0.08], [y1 - 0.03, r - 0.09], [y1 - 0.03, 0]])
  for (const y of [y0 + 0.2, y1 - 0.24]) upright(w, 'dark', at, outline, [[y, r - 0.04], [y, r - 0.012], [y + 0.04, r - 0.012], [y + 0.04, r - 0.04]])
  for (const [a, b] of [[x0 + 0.005, x0 + 0.05], [x1 - 0.05, x1 - 0.005]]) w.box('dark', [a, y0 + 0.2, -0.03], [b, y1 - 0.2, 0.03])
  for (const [a, b] of [[-r + 0.005, -r + 0.05], [r - 0.05, r - 0.005]]) w.box('dark', [at[0] - 0.03, y0 + 0.2, a], [at[0] + 0.03, y1 - 0.2, b])
}

/** A bin with a slanted flap on top and a pedal in front. */
const trashBin: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.04
  w.box('dark', [x0 + 0.01, y0, face - 0.01], [x1 - 0.01, y0 + 0.05, z1 - 0.005])
  prism(w, 'paint', x0, x1, [[face, y0 + 0.045], [z1, y0 + 0.045], [z1, y1 - 0.03], [z0 + 0.25, y1 - 0.03], [face, y1 - 0.27]])
  // The flap lies on the slope.
  prism(w, 'dark', x0 + 0.07, x1 - 0.07, [[face + 0.025, y1 - 0.25], [z0 + 0.23, y1 - 0.053], [z0 + 0.2, y1 - 0.03], [face, y1 - 0.22]])
  w.box('dark', [x - 0.08, y1 - 0.035, z0 + 0.28], [x + 0.08, y1, z1 - 0.05])
  w.box('dark', [x - 0.09, y0 + 0.02, face - 0.02], [x + 0.09, y0 + 0.17, face + 0.01])
  w.box('metal', [x - 0.065, y0 + 0.04, z0], [x + 0.065, y0 + 0.07, face])
}

/** An open frame with glowing tubes standing in it. */
const tubeRack: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  w.box('paint', [x0, y0, z0], [x1, y0 + 0.04, z1])
  w.box('paint', [x0 + 0.001, y1 - 0.06, z0 + 0.001], [x1 - 0.001, y1 - 0.03, z1 - 0.001])
  for (const [a, b] of [[x0 + 0.005, x0 + 0.05], [x1 - 0.05, x1 - 0.005]]) w.box('paint', [a, y0 + 0.035, z0 + 0.005], [b, y1 - 0.055, z1 - 0.005])
  for (let i = 0; i < 5; i++) {
    const x = x0 + 0.1 + i * 0.075, z = i % 2 ? 0.045 : -0.045
    w.rod('light', [x, y0 + 0.035, z], [x, y1 - 0.055, z], 0.02, 0.02, 6)
    for (const k of [-0.055, 0.025]) w.box('dark', [x - 0.018, y1 - 0.035, k], [x + 0.018, y1, k + 0.03])
  }
}

/** A bottle on a wall plate, with the lever on top and a hose on the right. */
const extinguisher: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, r = 0.075, z = z0 + r
  w.box('dark', [x0, y0 + 0.04, z1 - 0.035], [x1, y1 - 0.14, z1])
  upright(w, 'dark', [x, z], round(12), [[y0, 0], [y0, r - 0.02], [y0 + 0.035, r]])
  upright(w, 'paint', [x, z], round(12), [[y0 + 0.035, r], [y1 - 0.15, r], [y1 - 0.11, 0.05], [y1 - 0.095, 0.028], [y1 - 0.095, 0]])
  for (const y of [y0 + 0.08, y1 - 0.2]) w.box('metal', [x - 0.04, y, z + 0.05], [x + 0.04, y + 0.03, z1 - 0.03])
  w.box('metal', [x - 0.025, y1 - 0.1, z - 0.025], [x + 0.025, y1 - 0.04, z + 0.025])
  prism(w, 'black', x - 0.015, x + 0.015, [[z - 0.02, y1 - 0.06], [z0, y1 - 0.01], [z0, y1], [z - 0.02, y1 - 0.035]])
  w.box('black', [x - 0.015, y1 - 0.05, z - 0.02], [x + 0.015, y1 - 0.025, z + 0.07])
  w.rod('black', [x, y1 - 0.07, z], [x + 0.093, y1 - 0.14, z], 0.012)
  w.rod('black', [x + 0.093, y1 - 0.14, z], [x + 0.093, y0 + 0.07, z], 0.012)
}

/** An open laptop: the keys in front, the screen leaning back. */
const laptop: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, hinge = z1 - 0.11
  w.box('paint', [x0, y0, z0 + 0.03], [x1, y0 + 0.035, hinge + 0.02])
  w.box('dark', [x0 + 0.04, y0 + 0.03, z0 + 0.19], [x1 - 0.04, y0 + 0.04, hinge - 0.03])
  w.box('black', [x - 0.09, y0 + 0.03, z0 + 0.07], [x + 0.09, y0 + 0.039, z0 + 0.16])
  w.box('dark', [x - 0.09, y0 + 0.004, z0], [x + 0.09, y0 + 0.03, z0 + 0.04])
  prism(w, 'paint', x0 + 0.01, x1 - 0.01, [[hinge - 0.02, y0 + 0.03], [hinge + 0.015, y0 + 0.03], [z1, y1 - 0.01], [z1 - 0.035, y1]])
  prism(w, 'black', x0 + 0.04, x1 - 0.04, [[hinge - 0.02, y0 + 0.065], [hinge, y0 + 0.065], [z1 - 0.03, y1 - 0.03], [z1 - 0.05, y1 - 0.03]])
  w.rod('dark', [x0 + 0.05, y0 + 0.035, hinge], [x1 - 0.05, y0 + 0.035, hinge], 0.018)
}

/** A booth with legs that reach to the front, a screen and a drawer inside, a hatch behind. */
const contractTerminal: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, back = z1 - 0.8
  w.box('paint', [x0 + 0.03, y0 + 0.9, back], [x1 - 0.03, y1 - 0.02, z1 - 0.04])
  w.box('dark', [x0 + 0.03, y0 + 0.008, back + 0.001], [x1 - 0.03, y0 + 0.91, z1 - 0.041])
  w.box('dark', [x - 0.7, y0 + 0.55, z1 - 0.06], [x + 0.7, y0 + 1.9, z1 - 0.01])
  w.box('metal', [x - 0.55, y0 + 0.7, z1 - 0.02], [x + 0.55, y0 + 1.75, z1])
  // Roof over the whole booth.
  w.box('paint', [x0 + 0.05, y1 - 0.35, z0 + 0.45], [x1 - 0.05, y1, back + 0.01])
  w.box('light', [x - 0.5, y1 - 0.28, z0 + 0.43], [x + 0.5, y1 - 0.18, z0 + 0.46])
  both((s) => {
    const [lo, hi] = [x + s * 0.85, x + s * 1.2525].sort((a, b) => a - b)
    // A side with a cross of struts in it, on a slanted leg.
    for (const [a, b] of [[y0, y0 + 0.2], [y1 - 0.55, y1 - 0.34]]) w.box('paint', [lo, a, z0 + 0.6], [hi, b, back + 0.02])
    w.box('paint', [lo + 0.01, y0 + 0.19, z0 + 0.6], [hi - 0.01, y1 - 0.54, z0 + 0.8])
    w.box('dark', [x + s * 0.95 - 0.05, y0 + 0.18, z0 + 0.79], [x + s * 0.95 + 0.05, y1 - 0.54, back + 0.01])
    const at = x + s * 1.19
    w.rod('metal', [at, y0 + 0.2, z0 + 0.75], [at, y1 - 0.55, back], 0.06, 0.06, 4)
    w.rod('metal', [at, y1 - 0.55, z0 + 0.75], [at, y0 + 0.2, back], 0.06, 0.06, 4)
    prism(w, 'paint', lo + 0.05, hi - 0.05, [[z0, y0], [z0 + 0.65, y0], [z0 + 0.65, y0 + 0.9], [z0, y0 + 0.15]])
  })
  w.box('dark', [x - 0.65, y0 + 1.45, back - 0.06], [x + 0.65, y0 + 2.05, back + 0.01])
  w.box('black', [x - 0.55, y0 + 1.53, back - 0.075], [x + 0.55, y0 + 1.97, back - 0.05])
  prism(w, 'metal', x - 0.65, x + 0.65, [[back + 0.01, y0 + 0.9], [back - 0.4, y0 + 1.1], [back - 0.4, y0 + 1.18], [back + 0.01, y0 + 1.4]])
  w.box('yellow', [x - 0.3, y0 + 1.04, back - 0.43], [x + 0.3, y0 + 1.11, back - 0.39])
}

/** A booth with a shutter beside a screen and keys, and a yellow framed hatch behind. */
const tradeTerminal: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.55
  w.box('paint', [x0 + 0.04, y0 + 0.9, face], [x1 - 0.04, y1 - 0.02, z1 - 0.04])
  w.box('dark', [x0 + 0.04, y0, face + 0.001], [x1 - 0.04, y0 + 0.91, z1 - 0.041])
  w.box('paint', [x0 + 0.01, y1 - 0.2, face - 0.15], [x1 - 0.01, y1, z1 - 0.06])
  // The hatch behind.
  w.box('yellow', [x - 0.65, y0 + 0.6, z1 - 0.06], [x + 0.65, y0 + 1.9, z1 - 0.01])
  w.box('metal', [x - 0.55, y0 + 0.7, z1 - 0.02], [x + 0.55, y0 + 1.8, z1])
  for (const [a, b] of [[x0, x0 + 0.05], [x1 - 0.05, x1]]) w.box('dark', [a, y0 + 0.7, face + 0.25], [b, y0 + 1.9, z1 - 0.35])
  // Shutter on the right of the block.
  w.box('dark', [x + 0.05, y0 + 0.55, face - 0.05], [x1 - 0.2, y0 + 1.95, face + 0.01])
  w.box('metal', [x + 0.12, y0 + 0.65, face - 0.08], [x1 - 0.27, y0 + 1.82, face - 0.04])
  w.box('dark', [x + 0.11, y0 + 1, face - 0.095], [x1 - 0.26, y0 + 1.06, face - 0.07])
  // Screen and keys on the left of the block.
  const [a, b] = [x0 + 0.2, x - 0.15]
  prism(w, 'paint', a, b, [[face + 0.01, y0 + 0.4], [face - 0.3, y0 + 0.65], [face - 0.3, y1 - 0.2], [face + 0.01, y1 - 0.19]])
  w.box('dark', [a + 0.07, y0 + 1.45, face - 0.4], [b - 0.07, y0 + 2, face - 0.29])
  w.box('black', [a + 0.14, y0 + 1.52, face - 0.415], [b - 0.14, y0 + 1.93, face - 0.39])
  prism(w, 'metal', a + 0.1, b - 0.1, [[face - 0.29, y0 + 0.95], [z0, y0 + 1.05], [z0, y0 + 1.12], [face - 0.29, y0 + 1.3]])
}

/** A round button on a small plate. */
const button: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, r = (x1 - x0) / 2
  w.placed([x, y, 0], 'z', 0, () => {
    w.turn('paint', cutSquare(0.25), [[z0 + 0.04, 0], [z0 + 0.04, r - 0.02], [z0 + 0.055, r - 0.005], [z1, r - 0.005], [z1, 0]])
    w.turn('metal', round(12), [[z0 + 0.025, 0.056], [z0 + 0.015, 0.056], [z0 + 0.015, 0.085], [z0 + 0.045, 0.085]])
    w.turn('dark', round(12), [[z0 + 0.025, 0], [z0 + 0.025, 0.056]])
    w.turn('yellow', round(12), [[z0, 0], [z0, 0.035], [z0 + 0.03, 0.035]])
  })
  for (const [a, b] of [[y0, y0 + 0.025], [y1 - 0.025, y1]]) w.box('dark', [x - 0.05, a, z0 + 0.035], [x + 0.05, b, z0 + 0.07])
}

/** A wall panel with four buttons on a slope above a lattice. */
const buttonPanel: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const low = y1 - 0.38
  w.box('paint', [x0, y0, z1 - 0.1], [x1, y1, z1])
  w.box('dark', [x0 + 0.3, y0 + 0.08, z1 - 0.13], [x1 - 0.3, low - 0.04, z1 - 0.09])
  for (const [a, b] of [[x0 + 0.01, x0 + 0.28], [x1 - 0.28, x1 - 0.01]]) prism(w, 'paint', a, b, [[z0, y0 + 0.01], [z1 - 0.085, y0 + 0.01], [z1 - 0.085, y1 - 0.01], [z0 + 0.12, y1 - 0.01], [z0, y1 - 0.2]])
  const x = (x0 + x1) / 2
  for (const dx of [-0.55, 0, 0.55]) w.rod('paint', [x + dx - 0.2, y0 + 0.1, z1 - 0.15], [x + dx + 0.2, low - 0.06, z1 - 0.15], 0.035, 0.035, 4)
  // The slope faces up and to the front.
  prism(w, 'metal', x0 + 0.27, x1 - 0.27, [[z1 - 0.09, low], [z0 + 0.01, low], [z0 + 0.12, y1 - 0.02], [z1 - 0.09, y1 - 0.02]])
  const z = (y: number) => z0 + 0.01 + ((y - low) / 0.36) * 0.11, y = low + 0.18
  for (let i = 0; i < 4; i++) {
    const at = x - 0.45 + i * 0.4
    w.rod('dark', [at, y, z(y) + 0.02], [at, y + 0.01, z(y) - 0.025], 0.09, 0.09, 10)
    w.rod('yellow', [at, y + 0.005, z(y)], [at, y + 0.018, z(y) - 0.05], 0.045)
  }
  prism(w, 'black', x0 + 0.34, x0 + 0.56, [[z(low + 0.07) - 0.008, low + 0.07], [z(low + 0.28) - 0.008, low + 0.28], [z(low + 0.28) + 0.02, low + 0.28], [z(low + 0.07) + 0.02, low + 0.07]])
}

/** A flat plate with a small screen. */
const controlPanel: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  prism(w, 'paint', x0, x1, [[z1, y0], [z1, y1], [z0 + 0.012, y1], [z0 + 0.012, y0]])
  w.box('black', [x0 + 0.02, y0 + 0.09, z0], [x1 - 0.02, y1 - 0.02, z0 + 0.016])
  w.box('light', [x0 + 0.035, y0 + 0.035, z0 + 0.003], [x0 + 0.065, y0 + 0.06, z0 + 0.016])
}

/** A frame with four levers on the right and a cover on the left. */
const circuitBreaker: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.045
  w.box('dark', [x0 + 0.02, y0 + 0.02, face + 0.02], [x1 - 0.02, y1 - 0.02, z1])
  for (const [a, b] of [[y0, y0 + 0.07], [y1 - 0.07, y1]]) w.box('paint', [x0, a, face], [x1, b, z1 - 0.004])
  for (const [a, b] of [[x0 + 0.001, x0 + 0.08], [x1 - 0.08, x1 - 0.001]]) w.box('paint', [a, y0 + 0.069, face + 0.001], [b, y1 - 0.069, z1 - 0.003])
  w.box('paint', [x0 + 0.12, y0 + 0.1, face - 0.005], [x - 0.04, y1 - 0.1, face + 0.03])
  w.box('black', [x0 + 0.18, y0 + 0.19, face - 0.012], [x0 + 0.24, y1 - 0.19, face])
  w.box('metal', [x + 0.03, y0 + 0.16, face - 0.01], [x1 - 0.1, y0 + 0.26, face + 0.035])
  for (let i = 0; i < 4; i++) {
    const at = x + 0.08 + i * 0.09
    prism(w, 'paint', at - 0.025, at + 0.025, [[face + 0.03, y0 + 0.23], [face + 0.03, y0 + 0.3], [z0, y1 - 0.09], [z0, y1 - 0.15]])
    w.rod('black', [at, y0 + 0.12, face + 0.03], [at, y0 + 0.12, z0 + 0.01], 0.025)
  }
}

/** A case between two end grips, with two screens in front. */
const eventController: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, face = z0 + 0.04
  w.box('paint', [x0 + 0.09, y0 + 0.02, face], [x1 - 0.09, y1 - 0.02, z1 - 0.01])
  for (const [a, b] of [[x0, x0 + 0.1], [x1 - 0.1, x1]]) {
    w.box('dark', [a + 0.005, y0 + 0.04, z0 + 0.02], [b - 0.005, y1 - 0.04, z1])
    for (const y of [y0 + 0.09, y1 - 0.16]) w.box('paint', [a, y, z0], [b, y + 0.07, z0 + 0.1])
  }
  for (const [a, b] of [[y0, y0 + 0.03], [y1 - 0.03, y1]]) for (const dx of [-0.25, 0.25]) w.box('dark', [x + dx - 0.07, a, z0 + 0.15], [x + dx + 0.07, b, z1 - 0.15])
  w.box('dark', [x - 0.3, y0 + 0.08, face - 0.02], [x + 0.3, y1 - 0.08, face + 0.01])
  for (const y of [y0 + 0.13, y0 + 0.27]) w.box('light', [x + 0.07, y, face - 0.03], [x + 0.25, y + 0.1, face])
  w.box('black', [x - 0.2, y0 + 0.12, face - 0.028], [x + 0.01, y1 - 0.12, face])
}

/** A cube with a window in front and behind and grips on the sides. */
const timer: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2
  w.box('paint', [x0 + 0.05, y0 + 0.025, z0 + 0.02], [x1 - 0.05, y1 - 0.025, z1 - 0.02])
  for (const [a, b] of [[z0, z0 + 0.03], [z1 - 0.03, z1]]) w.box('black', [x - 0.09, y0 + 0.11, a], [x + 0.09, y1 - 0.11, b])
  for (const [a, b] of [[x0, x0 + 0.06], [x1 - 0.06, x1]]) for (const y of [y0 + 0.1, y1 - 0.18]) w.box('dark', [a, y, z0 + 0.05], [b, y + 0.08, z1 - 0.05])
  for (const [a, b] of [[y0, y0 + 0.035], [y1 - 0.035, y1]]) for (const dx of [-0.12, 0.12]) w.box('dark', [x + dx - 0.05, a, z - 0.14], [x + dx + 0.05, b, z + 0.14])
}

/** A lens above a small display, on a wall case. */
const sensor: Recipe = (w, [x0, y0, z0], [x1, y1, z1]) => {
  w.box('paint', [x0, y0 + 0.02, z0 + 0.025], [x1, y1 - 0.02, z1])
  w.box('dark', [x0 + 0.01, y0, z0 + 0.04], [x1 - 0.01, y0 + 0.025, z1 - 0.005])
  for (const x of [-0.065, 0.065]) w.rod('dark', [x, y1 - 0.025, 0.07], [x, y1, 0.07], 0.045, 0.045, 10)
  w.rod('dark', [0, 0.04, z0 + 0.03], [0, 0.04, z0 + 0.01], 0.04, 0.035, 12)
  w.rod('black', [0, 0.04, z0 + 0.012], [0, 0.04, z0], 0.022, 0.018, 10)
  w.box('black', [x0 + 0.05, y0 + 0.045, z0 + 0.012], [x1 - 0.05, y0 + 0.1, z0 + 0.03])
}

/** A speaker in front, a dark cross behind. */
const soundBlock: Recipe = (w, [x0, y0, z0], [x1, , z1]) => {
  const r = (x1 - x0) / 2, y = y0 + r
  w.placed([x0 + r, y, 0], 'z', 0, () => {
    const eight = cutSquare(0.45)
    w.turn('paint', eight, [[z0 + 0.06, 0], [z0 + 0.06, 0.095], [z0 + 0.02, 0.1], [z0 + 0.02, r - 0.02], [z0 + 0.04, r], [z1 - 0.02, r], [z1 - 0.008, r - 0.01]])
    w.turn('dark', eight, [[z1 - 0.008, r - 0.01], [z1 - 0.008, 0]])
    w.turn('dark', round(14), [[z0 + 0.05, 0.035], [z0 + 0.007, 0.075], [z0 + 0.007, 0.09], [z0 + 0.04, 0.095]])
    w.turn('black', round(14), [[z0, 0], [z0, 0.028], [z0 + 0.05, 0.035]])
  })
  // Light wedges between the arms of the cross.
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const at = (out: number, side: number, z: number): Place => [x0 + r + ax * out - ay * side, y + ay * out + ax * side, z]
    w.solid('paint', [z1 - 0.012, z1].flatMap((z) => [at(0.03, 0, z), at(0.09, 0.055, z), at(0.09, -0.055, z)]))
  }
}

export const furniture: Record<string, Recipe> = {
  'Fighter Cockpit 3 m': cockpit,
  'Control Seat 2.5 m': controlSeat,
  'Flight Seat 1.5 m': (w, from, to) => seat(w, from, to, true),
  'Seat 1.5 m': (w, from, to) => seat(w, from, to, false),
  'Bed 2 m': bed,
  'Cryo Pod 2.5 m': cryoPod,
  'Medical Room 5 m': medicalRoom,
  'Survival Kit 2.5 m': survivalKit,
  'Shower 2.5 m': shower,
  'Toilet 1 m': toilet,
  'Sink 1 m': sink,
  'Kitchen 2.5 m': kitchen,
  'Coffee Maker 0.5 m': coffeeMaker,
  'Table 2.5 m': table,
  'Locker 2 m': locker,
  'Crate 1 m': crate,
  'Barrel 1.25 m': barrel,
  'Trash Bin 0.75 m': trashBin,
  'Tube Rack 0.5 m': tubeRack,
  'Fire Extinguisher 0.5 m': extinguisher,
  'Laptop 0.5 m': laptop,
  'Contract Terminal 2.5 m': contractTerminal,
  'Trade Terminal 2.5 m': tradeTerminal,
  'Button 0.25 m': button,
  'Button Panel 2.5 m': buttonPanel,
  'Control Panel 0.25 m': controlPanel,
  'Circuit Breaker 1 m': circuitBreaker,
  'Event Controller 1 m': eventController,
  'Timer 0.5 m': timer,
  'Sensor 0.25 m': sensor,
  'Sound Block 0.25 m': soundBlock,
}
