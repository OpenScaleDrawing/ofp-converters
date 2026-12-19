// A dining chair: the top of its back as a bar across the whole width at the
// back, and in front of it the seat, narrower than the back, its front corners
// rounded and its back corners square. The back is at +y.

import type { Primitive, PathSegment } from '../format.ts'
import { OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

/** The back's depth, at most a fifth of the chair's. */
const BACK_DEPTH = 0.05
/** The seat's width, as a share of the back's: SimpleDraw's chairs at a table (0.4 of 0.5). */
const SEAT_WIDTH = 0.8
/** The seat's front corners, at most a quarter of its shorter side. */
const SEAT_RADIUS = 0.04

export const diningChair = roleFurnitureDefinition('diningChair', { width: 0.45, length: 0.5 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const back = y1 - Math.min(BACK_DEPTH, l / 5)
  const sx1 = -w * SEAT_WIDTH / 2
  const sx2 = w * SEAT_WIDTH / 2
  const r = Math.min(SEAT_RADIUS, (sx2 - sx1) / 4, (back - y2) / 4)
  const segments: PathSegment[] = [
    { kind: 'line', to: { x: sx1, y: y2 + r } },
    { kind: 'arc', center: { x: sx1 + r, y: y2 + r }, sweep: Math.PI / 2 },
    { kind: 'line', to: { x: sx2 - r, y: y2 } },
    { kind: 'arc', center: { x: sx2 - r, y: y2 + r }, sweep: Math.PI / 2 },
    { kind: 'line', to: { x: sx2, y: back } },
  ]
  return [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, back),
    { kind: 'path', start: { x: sx1, y: back }, segments, closed: true, stroke: OUTLINE_INSIDE },
  ]
})
