// A dining chair: one outline for the top of its back, a bar across the whole
// width at the back, and the seat in front of it, narrower where it meets the
// back and flaring to the whole width at the front, its front corners slightly
// rounded; and a single line across where the seat meets the back. The back is
// at +y.

import type { Primitive, PathSegment, Vec } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The back's depth, at most a fifth of the chair's. */
const BACK_DEPTH = 0.05
/** The seat's width where it meets the back, as a share of the chair's: at the front it is the whole width. */
const SEAT_BACK_WIDTH = 0.85
/** The seat's front corners, at most a quarter of its depth. */
const SEAT_RADIUS = 0.02

/**
 * The line to a corner's fillet and its arc: the corner at `p`, reached along
 * `d1` and left along `d2` (unit vectors, turning anticlockwise).
 */
function fillet(p: Vec, d1: Vec, d2: Vec, r: number): PathSegment[] {
  const turn = Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.x * d2.x + d1.y * d2.y)
  const t = r * Math.tan(turn / 2)
  const a = { x: p.x - d1.x * t, y: p.y - d1.y * t }
  return [
    { kind: 'line', to: a },
    { kind: 'arc', center: { x: a.x - d1.y * r, y: a.y + d1.x * r }, sweep: turn },
  ]
}

export const diningChair = roleFurnitureDefinition('diningChair', { width: 0.45, length: 0.5 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const back = y1 - Math.min(BACK_DEPTH, l / 5)
  const sx = w * SEAT_BACK_WIDTH / 2
  const r = Math.min(SEAT_RADIUS, (back - y2) / 4, w / 4)
  const side = Math.hypot(x2 - sx, back - y2)
  // Down the left side, out to the front-left corner; up the right side from the front-right.
  const down = { x: (x1 + sx) / side, y: (y2 - back) / side }
  const up = { x: (sx - x2) / side, y: (back - y2) / side }
  const across = { x: 1, y: 0 }
  const segments: PathSegment[] = [
    { kind: 'line', to: { x: x1, y: back } },
    { kind: 'line', to: { x: -sx, y: back } },
    ...fillet({ x: x1, y: y2 }, down, across, r),
    ...fillet({ x: x2, y: y2 }, across, up, r),
    { kind: 'line', to: { x: sx, y: back } },
    { kind: 'line', to: { x: x2, y: back } },
    { kind: 'line', to: { x: x2, y: y1 } },
  ]
  return [
    { kind: 'path', start: { x: x1, y: y1 }, segments, closed: true, stroke: OUTLINE_INSIDE },
    roleLine(DETAIL, { x: -sx, y: back }, { x: sx, y: back }),
  ]
})
