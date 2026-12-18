// A desk chair: a round seat inscribed in its rectangle, and the back as an
// arc inside the seat at the back. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'

/** How far in from the seat's edge the back runs, as a fraction of its radius. */
const BACK_INSET = 0.15
/** The back's sweep, centred on the back. */
const BACK_SWEEP = 2 * Math.PI / 3

export const deskChair = roleFurnitureDefinition('deskChair', { width: 0.6, length: 0.6 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  const center = { x: 0, y: 0 }
  return [
    { kind: 'circle', center, radius: r, stroke: OUTLINE_INSIDE },
    { kind: 'arc', center, radius: r * (1 - BACK_INSET), start: Math.PI / 2 - BACK_SWEEP / 2, sweep: BACK_SWEEP, stroke: DETAIL },
  ]
})
