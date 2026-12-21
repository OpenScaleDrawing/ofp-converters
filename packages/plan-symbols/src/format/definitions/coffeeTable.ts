// A coffee table: a rounded top, and the shelf below it as a hidden rounded
// outline inside it. The back is at +y.

import type { Primitive } from '../format.ts'
import { HIDDEN_INSIDE, OUTLINE_INSIDE, roleFurnitureDefinition, roleRoundedBox } from './role-pieces.ts'

const TOP_RADIUS = 0.05
/** The inner outline's inset, at most a quarter of the shorter side. */
const INSET = 0.06
const INNER_RADIUS = 0.03

export const coffeeTable = roleFurnitureDefinition('coffeeTable', { width: 1.1, length: 0.6 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const inset = Math.min(INSET, Math.min(w, l) / 4)
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, TOP_RADIUS),
    ...roleRoundedBox(HIDDEN_INSIDE, x1 + inset, y1 - inset, x2 - inset, y2 + inset, INNER_RADIUS),
  ]
})
