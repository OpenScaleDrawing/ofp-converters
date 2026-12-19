// A bookcase: its box, and its back panel as a line just in front of the back,
// the panel's top edge. Its shelves are under its top, so none shows in plan.
// The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** How far in front of the back the back panel's line runs, at most a quarter of the depth. */
const BACK_PANEL = 0.02

export const bookcase = roleFurnitureDefinition('bookcase', { width: 0.8, length: 0.3 }, [], ({ l, x1, x2, y1, y2 }): Primitive[] => {
  const back = y1 - Math.min(BACK_PANEL, l / 4)
  return [...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2), roleLine(DETAIL, { x: x1, y: back }, { x: x2, y: back })]
})
