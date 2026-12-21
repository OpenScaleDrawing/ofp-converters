// A rug: its body, and a fringe of short ticks at both short ends, between the
// body and the rectangle's edge. Ticks are 0.03 m apart. The back is at +y.

import type { Primitive, Vec } from '../format.ts'
import { DETAIL, MAX_COUNT, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The fringe's length, at most an eighth of the rug's longer side. */
const FRINGE = 0.05
/** The spacing of the ticks. */
export const TICK_SPACING = 0.03

/** The fringe's ticks at each end of a rug `w` × `l`, before the cap. */
export function rugTicks(w: number, l: number): number {
  return Math.max(1, Math.floor(Math.min(w, l) / TICK_SPACING + 1e-9))
}

export const rug = roleFurnitureDefinition('rug', { width: 2, length: 1.4 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const fringe = Math.min(FRINGE, Math.max(w, l) / 8)
  const ticks = Math.min(MAX_COUNT, rugTicks(w, l))
  // The short ends are left and right when the rug is at least as wide as deep.
  const across = w >= l
  const out = across ? roleBox(OUTLINE_INSIDE, x1 + fringe, y1, x2 - fringe, y2) : roleBox(OUTLINE_INSIDE, x1, y1 - fringe, x2, y2 + fringe)
  const tick = (from: Vec, to: Vec): Primitive => roleLine(DETAIL, from, to)
  for (let i = 0; i < ticks; i++) {
    const t = (i + 0.5) / ticks
    if (across) {
      const y = y2 + l * t
      out.push(tick({ x: x1, y }, { x: x1 + fringe, y }), tick({ x: x2 - fringe, y }, { x: x2, y }))
    } else {
      const x = x1 + w * t
      out.push(tick({ x, y: y2 }, { x, y: y2 + fringe }), tick({ x, y: y1 - fringe }, { x, y: y1 }))
    }
  }
  return out
})
