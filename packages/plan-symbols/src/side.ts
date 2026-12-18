// Placing a stroke on its side, for writers. A primitive's geometry is the
// measured shape; a stroke with `side` 'inside' or 'outside' is drawn centred
// on that shape moved in or out by half the width the writer actually draws.

import { offsetShape } from './format/geometry.ts'
import type { Primitive } from './types.ts'

/**
 * The primitive to draw, centred, for a stroke drawn `width` wide: moved by
 * half `width` to its stroke's `side`. Unchanged when it has no side, is
 * centred, is text, has no inside (a line, an open polyline or path), when
 * `width` is not a finite number of at least 0, and when the move cannot be
 * made exactly or would turn the shape inside out: the stroke is then drawn
 * centred. The moved primitive is for drawing: its stroke no longer carries a
 * side, so passing it in again leaves it where it is. Never throws.
 */
export function offsetForSide (primitive: Primitive, width: number): Primitive {
  try {
    if (primitive.kind === 'text') return primitive
    const side = primitive.stroke?.side
    if (side !== 'inside' && side !== 'outside') return primitive
    const result = offsetShape(primitive, side, width)
    if (!('shape' in result)) return primitive
    const { side: _side, ...stroke } = result.shape.stroke ?? {}
    return { ...result.shape, stroke } as Primitive
  } catch {
    return primitive
  }
}
