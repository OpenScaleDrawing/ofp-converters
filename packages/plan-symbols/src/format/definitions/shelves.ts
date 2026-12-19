// A free-standing shelving unit: its box. Its shelves are stacked under its
// top, so none of them shows in plan. The back is at +y.

import type { Primitive } from '../format.ts'
import { OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

export const shelves = roleFurnitureDefinition('shelves', { width: 0.8, length: 0.3 }, [], ({ x1, x2, y1, y2 }): Primitive[] =>
  roleBox(OUTLINE_INSIDE, x1, y1, x2, y2))
