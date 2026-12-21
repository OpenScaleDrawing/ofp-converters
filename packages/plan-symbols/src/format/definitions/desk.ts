// A desk: its top, and over 1 m wide a drawer pedestal under the right-hand
// end, hidden, just inside the top. The back is at +y.

import type { Primitive } from '../format.ts'
import { HIDDEN_INSIDE, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

/** Wider than this, a desk has a pedestal. */
export const PEDESTAL_FROM = 1
const PEDESTAL_WIDTH = 0.4
/** The pedestal's inset from the top's edges, at most a quarter of the depth. */
const PEDESTAL_INSET = 0.03

export const desk = roleFurnitureDefinition('desk', { width: 1.2, length: 0.6 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const out = roleBox(OUTLINE_INSIDE, x1, y1, x2, y2)
  if (w > PEDESTAL_FROM) {
    const inset = Math.min(PEDESTAL_INSET, l / 4)
    out.push(...roleBox(HIDDEN_INSIDE, x2 - inset - PEDESTAL_WIDTH, y1 - inset, x2 - inset, y2 + inset))
  }
  return out
})
