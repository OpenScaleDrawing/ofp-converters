// A wall-mounted television: a thin box, hidden, since it is above the plan's
// cut. The back, at the wall, is at +y.

import type { Primitive } from '../format.ts'
import { HIDDEN_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

export const tv = roleFurnitureDefinition('tv', { width: 1.2, length: 0.08 }, [], ({ x1, x2, y1, y2 }): Primitive[] =>
  roleBox(HIDDEN_INSIDE, x1, y1, x2, y2), HIDDEN_INSIDE)
