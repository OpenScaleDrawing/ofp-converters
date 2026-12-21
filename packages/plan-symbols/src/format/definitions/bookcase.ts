// A bookcase: its box, as `shelves`. Its shelves are under its top and its
// back panel too close to its back to show apart from it, so neither is drawn.
// The back is at +y.

import type { Primitive } from '../format.ts'
import { OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

export const bookcase = roleFurnitureDefinition('bookcase', { width: 0.8, length: 0.3 }, [], ({ x1, x2, y1, y2 }): Primitive[] =>
  roleBox(OUTLINE_INSIDE, x1, y1, x2, y2))
