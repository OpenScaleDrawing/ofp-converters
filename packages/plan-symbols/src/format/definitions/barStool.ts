// A bar stool: a round footrest inscribed in its rectangle, and the seat as a
// smaller circle at its centre.

import type { Primitive } from '../format.ts'
import { DETAIL_INSIDE, OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'

/** The seat's radius, as a fraction of the footrest's. */
const SEAT = 0.6

export const barStool = roleFurnitureDefinition('barStool', { width: 0.4, length: 0.4 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  const center = { x: 0, y: 0 }
  return [
    { kind: 'circle', center, radius: r, stroke: OUTLINE_INSIDE },
    { kind: 'circle', center, radius: r * SEAT, stroke: DETAIL_INSIDE },
  ]
})
