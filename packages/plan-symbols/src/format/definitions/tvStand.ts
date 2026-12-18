// A television on a stand: the stand's box, and the screen as a thin
// rectangle across the back, four-fifths of the stand's width. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL_INSIDE, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

const SCREEN_WIDTH = 0.8
/** The screen's depth, at most a quarter of the stand's. */
const SCREEN_DEPTH = 0.05
/** The screen's gap from the back, at most an eighth of the depth. */
const SCREEN_GAP = 0.04

export const tvStand = roleFurnitureDefinition('tvStand', { width: 1.2, length: 0.4 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const back = y1 - Math.min(SCREEN_GAP, l / 8)
  const half = w * SCREEN_WIDTH / 2
  return [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2),
    ...roleBox(DETAIL_INSIDE, -half, back, half, back - Math.min(SCREEN_DEPTH, l / 4)),
  ]
})
