// A shelf fixed to a wall: shelving, as `shelves`, every line hidden, since it
// is above the plan's cut. The back, at the wall, is at +y.

import type { Primitive } from '../format.ts'
import { HIDDEN, HIDDEN_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'
import { shelving } from './shelves.ts'

export const wallShelf = roleFurnitureDefinition('wallShelf', { width: 0.8, length: 0.25 }, [], (a): Primitive[] =>
  shelving(a, HIDDEN_INSIDE, HIDDEN), HIDDEN_INSIDE)
