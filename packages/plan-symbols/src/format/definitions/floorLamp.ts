// A floor lamp: its shade as a circle inscribed in its rectangle, crossed by
// the drafting sign for a light, two diagonals ending on the circle.

import type { Primitive } from '../format.ts'
import { MARK, OUTLINE_INSIDE, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

export const floorLamp = roleFurnitureDefinition('floorLamp', { width: 0.4, length: 0.4 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  const k = r * Math.SQRT1_2
  return [
    { kind: 'circle', center: { x: 0, y: 0 }, radius: r, stroke: OUTLINE_INSIDE },
    roleLine(MARK, { x: -k, y: -k }, { x: k, y: k }, true),
    roleLine(MARK, { x: -k, y: k }, { x: k, y: -k }, true),
  ]
})
