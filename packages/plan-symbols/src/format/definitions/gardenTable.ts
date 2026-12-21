// A garden table: a round top when its width and depth agree within 1%,
// inscribed in its rectangle; otherwise a rounded rectangle. The back is at +y.

import type { Primitive } from '../format.ts'
import { OUTLINE_INSIDE, roleFurnitureDefinition, roleRoundedBox } from './role-pieces.ts'

/** Width and depth within this fraction of the larger make a round table. */
export const ROUND_WITHIN = 0.01
const RADIUS = 0.1

export const gardenTable = roleFurnitureDefinition('gardenTable', { width: 1, length: 1 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  if (Math.abs(w - l) <= ROUND_WITHIN * Math.max(w, l)) {
    return [{ kind: 'circle', center: { x: 0, y: 0 }, radius: Math.min(w, l) / 2, stroke: OUTLINE_INSIDE }]
  }
  return roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, RADIUS)
})
