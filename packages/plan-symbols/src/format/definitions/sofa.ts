// Copied from SimpleDraw src/data/vector-items/definitions/sofa.ts, taken 2026-12-18. Changes:
// paint by role over role-pieces.ts, and the seat count a parameter; see FORMAT-NOTES.md.

import { num, type ItemDefinition } from '../define.ts'
import type { Primitive } from '../format.ts'
import { MAX_COUNT, OUTLINE_INSIDE, roleFurnitureDefinition, type FurnitureParams } from './role-pieces.ts'

export type SofaParams = FurnitureParams & { seats: number }

// Fixed by the type: no drawing can set them.
export const ARM_WIDTH = 0.15
const BACK_DEPTH = 0.25
const CORNER_RADIUS = 0.05

/** A sofa-shaped type: two arms and `seats` seats, each with its back. */
function sofaLike(type: string, size: { width: number, length: number }, seats: number): ItemDefinition<SofaParams> {
  return roleFurnitureDefinition<SofaParams>(type, size, [{ name: 'seats', unit: 'count', default: seats }], ({ x1: x0, x2: x1, y1, y2: y0 }, p) => {
    const width = x1 - x0, length = y1 - y0
    // A sofa no deeper than its back is all back, with a seat of zero depth
    // rather than a negative one.
    const back = Math.min(BACK_DEPTH, length)
    // A whole number of seats, at least one; a missing or unusable value is the type's own.
    const segments = Math.max(1, Math.floor(Math.min(MAX_COUNT, num(p.seats, seats))))

    const box = (bx0: number, by0: number, bx1: number, by1: number): Primitive => ({
      kind: 'roundedRect', x0: bx0, y0: by0, x1: bx1, y1: by1,
      radius: Math.min(CORNER_RADIUS, (bx1 - bx0) / 2, (by1 - by0) / 2),
      stroke: OUTLINE_INSIDE,
    })

    // Too narrow for its two arms, it has no seat and draws as one box.
    if (width < 2 * ARM_WIDTH) return [box(x0, y0, x1, y1)]

    const primitives: Primitive[] = [box(x0, y0, x0 + ARM_WIDTH, y1), box(x1 - ARM_WIDTH, y0, x1, y1)]
    const segment = (width - 2 * ARM_WIDTH) / segments
    for (let i = 0; i < segments; i++) {
      const sx0 = x0 + ARM_WIDTH + segment * i
      const sx1 = x0 + ARM_WIDTH + segment * (i + 1)
      primitives.push(box(sx0, y1 - back, sx1, y1))
      primitives.push(box(sx0, y0, sx1, y1 - back))
    }
    return primitives
  })
}

export const sofa = sofaLike('sofa', { width: 2, length: 0.9 }, 2)
export const armchair = sofaLike('armchair', { width: 0.9, length: 0.9 }, 1)
