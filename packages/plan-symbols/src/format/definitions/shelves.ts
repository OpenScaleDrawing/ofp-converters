// A free-standing shelving unit: its box, and a line across it for each shelf,
// one per 0.3 m of depth and at least one, evenly spaced from front to back.
// The back is at +y. `bookcase` and `wallShelf` are built from the same pieces.

import type { Primitive, RoleStroke } from '../format.ts'
import { DETAIL, MAX_COUNT, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition, roleLine, type FurnitureArgs } from './role-pieces.ts'

/** Depth of shelving that carries one shelf line. */
export const SHELF_DEPTH = 0.3

/** The shelf lines for a depth, before the cap: one per 0.3 m, at least one. */
export function shelfCount(l: number): number {
  return Math.max(1, Math.floor(l / SHELF_DEPTH + 1e-9))
}

/**
 * A shelving box and its shelf lines, evenly spaced between the front and
 * `back` (the back edge, or a line in front of it).
 */
export function shelving({ l, x1, x2, y1, y2 }: FurnitureArgs, box: RoleStroke, line: RoleStroke, back = y1): Primitive[] {
  const shelves = Math.min(MAX_COUNT, shelfCount(l))
  const out = roleBox(box, x1, y1, x2, y2)
  const step = (back - y2) / (shelves + 1)
  for (let i = 1; i <= shelves; i++) out.push(roleLine(line, { x: x1, y: y2 + step * i }, { x: x2, y: y2 + step * i }))
  return out
}

export const shelves = roleFurnitureDefinition('shelves', { width: 0.8, length: 0.3 }, [], (a): Primitive[] =>
  shelving(a, OUTLINE_INSIDE, DETAIL))
