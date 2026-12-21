// A shelf fixed to a wall: its box, hidden, since it is above the plan's cut.
// The back, at the wall, is at +y.

import type { Primitive } from '../format.ts'
import { HIDDEN_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

export const wallShelf = roleFurnitureDefinition('wallShelf', { width: 0.8, length: 0.25 }, [], ({ x1, x2, y1, y2 }): Primitive[] =>
  roleBox(HIDDEN_INSIDE, x1, y1, x2, y2), HIDDEN_INSIDE)
