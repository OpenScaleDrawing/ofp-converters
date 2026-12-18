// A plant in a pot: the pot as a circle inscribed in its rectangle, and the
// leaves as a scalloped edge just inside it.

import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'
import { scallopedCircle } from './scallop.ts'

/** How far the leaves reach, as a fraction of the pot's radius. */
const LEAVES = 0.85
const LOBES = 8

export const plant = roleFurnitureDefinition('plant', { width: 0.4, length: 0.4 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  const center = { x: 0, y: 0 }
  return [
    { kind: 'circle', center, radius: r, stroke: OUTLINE_INSIDE },
    scallopedCircle(center, r * LEAVES, LOBES, DETAIL),
  ]
})
