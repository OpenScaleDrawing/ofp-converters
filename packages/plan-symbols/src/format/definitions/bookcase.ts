// A bookcase: shelving, as `shelves`, with its back panel as a line just in
// front of the back. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleFurnitureDefinition, roleLine } from './role-pieces.ts'
import { shelving } from './shelves.ts'

/** How far in front of the back the back panel's line runs, at most a quarter of the depth. */
const BACK_PANEL = 0.02

export const bookcase = roleFurnitureDefinition('bookcase', { width: 0.8, length: 0.3 }, [], (a): Primitive[] => {
  const back = a.y1 - Math.min(BACK_PANEL, a.l / 4)
  return [...shelving(a, OUTLINE_INSIDE, DETAIL, back), roleLine(DETAIL, { x: a.x1, y: back }, { x: a.x2, y: back })]
})
