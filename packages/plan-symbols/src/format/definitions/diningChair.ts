// A dining chair: its seat, the whole of its rectangle, with rounded corners,
// and the back rail as a line across the back. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleFurnitureDefinition, roleLine, roleRoundedBox } from './role-pieces.ts'

const SEAT_RADIUS = 0.04
/** How far in from the back the rail's line runs, at most a quarter of the depth. */
const RAIL_DEPTH = 0.08

export const diningChair = roleFurnitureDefinition('diningChair', { width: 0.45, length: 0.5 }, [], ({ l, x1, x2, y1, y2 }): Primitive[] => {
  const rail = y1 - Math.min(RAIL_DEPTH, l / 4)
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, SEAT_RADIUS),
    roleLine(DETAIL, { x: x1, y: rail }, { x: x2, y: rail }),
  ]
})
