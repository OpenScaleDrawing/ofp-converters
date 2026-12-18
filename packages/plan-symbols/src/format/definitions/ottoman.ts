// An ottoman: a rounded box, and a second rounded outline inside it for the
// cushion's seam. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL_INSIDE, OUTLINE_INSIDE, roleFurnitureDefinition, roleRoundedBox } from './role-pieces.ts'

const RADIUS = 0.08
/** The seam's inset, at most a quarter of the shorter side. */
const INSET = 0.05
const SEAM_RADIUS = 0.05

export const ottoman = roleFurnitureDefinition('ottoman', { width: 0.6, length: 0.6 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const inset = Math.min(INSET, Math.min(w, l) / 4)
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, RADIUS),
    ...roleRoundedBox(DETAIL_INSIDE, x1 + inset, y1 - inset, x2 - inset, y2 + inset, SEAM_RADIUS),
  ]
})
