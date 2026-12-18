// A radiator: its box, and its fins as lines across the depth, every 0.05 m
// along it. The back, at the wall, is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, MAX_COUNT, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The spacing of the fins. */
export const FIN_SPACING = 0.05

/** The fin lines along a radiator `w` wide, before the cap: one between each pair of sections. */
export function radiatorFins(w: number): number {
  return Math.max(0, Math.floor(w / FIN_SPACING + 1e-9) - 1)
}

export const radiator = roleFurnitureDefinition('radiator', { width: 1, length: 0.1 }, [], ({ w, x1, x2, y1, y2 }): Primitive[] => {
  const fins = Math.min(MAX_COUNT, radiatorFins(w))
  const out = roleBox(OUTLINE_INSIDE, x1, y1, x2, y2)
  const step = w / (fins + 1)
  for (let i = 1; i <= fins; i++) out.push(roleLine(DETAIL, { x: x1 + step * i, y: y2 }, { x: x1 + step * i, y: y1 }))
  return out
})
