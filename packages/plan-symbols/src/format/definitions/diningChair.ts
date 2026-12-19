// A dining chair: the top of its back, a bar across the whole width at the
// back, and in front of it the seat, narrower where it meets the back and
// flaring to the whole width at the front, its front corners slightly rounded.
// The seat is drawn as its sides and front, ending square on the back's front
// edge, so the two meet in one clean line. The back is at +y.

import type { Primitive, PathSegment, Vec } from '../format.ts'
import { OUTLINE_CENTERED, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition } from './role-pieces.ts'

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

export const diningChair = roleFurnitureDefinition('diningChair', { width: 0.45, length: 0.5 }, [], ({ w, l, lw, x1, x2, y1, y2 }): Primitive[] => {
  const back = y1 - Math.min(BACK_DEPTH, l / 5)
  // The seat's stroke is centred on an open line, so its line runs half a pen
  // in from the rectangle at the front and sides, keeping the ink inside.
  const h = Math.min(lw / 2, w / 8, (back - y2) / 8)
  const left = x1 + h
  const right = x2 - h
  const front = y2 + h
  const sx = w * SEAT_BACK_WIDTH / 2
  const r = Math.min(SEAT_RADIUS, (back - front) / 4, w / 4)
  const side = Math.hypot(right - sx, back - front)
  const down = { x: (left + sx) / side, y: (front - back) / side }
  const up = { x: (sx - right) / side, y: (back - front) / side }
  const across = { x: 1, y: 0 }
  const segments: PathSegment[] = [
    ...fillet({ x: left, y: front }, down, across, r),
    ...fillet({ x: right, y: front }, across, up, r),
    { kind: 'line', to: { x: sx, y: back } },
  ]
  return [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, back),
    { kind: 'path', start: { x: -sx, y: back }, segments, closed: false, stroke: OUTLINE_CENTERED },
  ]
})
