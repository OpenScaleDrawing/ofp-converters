// A tree: its canopy as a circle inscribed in its rectangle (OFP gives a
// tree's width and depth as its canopy's), and its trunk as a small circle at
// the centre.

import type { Primitive } from '../format.ts'
import { DETAIL_INSIDE, OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'

/** The trunk's radius, at most a quarter of the canopy's. */
const TRUNK = 0.15

export const tree = roleFurnitureDefinition('tree', { width: 3, length: 3 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  const center = { x: 0, y: 0 }
  return [
    { kind: 'circle', center, radius: r, stroke: OUTLINE_INSIDE },
    { kind: 'circle', center, radius: Math.min(TRUNK, r / 4), stroke: DETAIL_INSIDE },
  ]
})
