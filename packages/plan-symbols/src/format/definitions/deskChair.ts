// A desk chair, drawn in the square of its shorter side at the centre of its
// rectangle: a seat with well-rounded corners, an arm either side of it, and
// behind it the back, a curved band hugging the seat. The back is at +y.
//
// Sizes are shares of the square's side, measured on a 0.6 m chair.

import type { Primitive, PathSegment } from '../format.ts'
import { OUTLINE_INSIDE, roleFurnitureDefinition, roleRoundedBox } from './role-pieces.ts'

/** The seat: half its width, its front and back, and its corners' radius. */
const SEAT = { half: 0.22 / 0.6, front: -0.28 / 0.6, back: 0.16 / 0.6, radius: 0.12 / 0.6 }
/** Each arm: its inner and outer edges, its front and back, and its corners' radius. */
const ARM = { inner: 0.24 / 0.6, outer: 0.3 / 0.6, front: -0.14 / 0.6, back: 0.1 / 0.6, radius: 0.03 / 0.6 }
/** The back: the outer edge's radius (reaching the back of the square), its thickness, and the half-width of its ends. */
const BACK = { radius: 0.45 / 0.6, thickness: 0.06 / 0.6, half: 0.27 / 0.6 }

export const deskChair = roleFurnitureDefinition('deskChair', { width: 0.6, length: 0.6 }, [], ({ w, l }): Primitive[] => {
  const s = Math.min(w, l)
  const outer = BACK.radius * s
  const inner = outer - BACK.thickness * s
  const center = { x: 0, y: s / 2 - outer }
  const half = Math.asin(BACK.half * s / outer)
  const at = (r: number, t: number) => ({ x: center.x + r * Math.cos(t), y: center.y + r * Math.sin(t) })
  const left = Math.PI / 2 + half
  const right = Math.PI / 2 - half
  const segments: PathSegment[] = [
    { kind: 'arc', center, sweep: -2 * half },
    { kind: 'line', to: at(inner, right) },
    { kind: 'arc', center, sweep: 2 * half },
  ]
  const arm = (side: 1 | -1): Primitive[] => {
    const a = side * ARM.inner * s
    const b = side * ARM.outer * s
    return roleRoundedBox(OUTLINE_INSIDE, Math.min(a, b), ARM.back * s, Math.max(a, b), ARM.front * s, ARM.radius * s)
  }
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, -SEAT.half * s, SEAT.back * s, SEAT.half * s, SEAT.front * s, SEAT.radius * s),
    ...arm(-1),
    ...arm(1),
    { kind: 'path', start: at(outer, left), segments, closed: true, stroke: OUTLINE_INSIDE },
  ]
})
