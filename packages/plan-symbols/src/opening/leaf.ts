// How a door leaf looks: solid (filled), glazed (an outline and a glass line
// along its middle) or open, as gate railings (an outline and ticks across
// it). Open wins over glazed.

import { lerp } from '../geometry.ts'
import { INTERIOR_WIDTH, type Paint } from '../paint.ts'
import type { Vec } from '../types.ts'
import { KEEP, type Sketch, type Style } from './sketch.ts'

export interface LeafLook {
  construction: 'solid' | 'open'
  glazed: boolean
}

export const TICK_SPACING = 0.1

export const normalStyle = (p: Paint): Style => ({ color: p.stroke, width: p.width, dash: p.dash })
export const interiorStyle = (p: Paint): Style => ({ color: p.stroke, width: Math.min(p.width, INTERIOR_WIDTH), dash: p.dash })

/** Whether a leaf of this look is drawn filled. */
export const isFilled = (look: LeafLook, paint: Paint): boolean =>
  look.construction === 'solid' && !look.glazed && paint.fill !== null

/** The number of railing ticks across a leaf `length` long. */
export const tickCount = (length: number): number => Math.max(0, Math.ceil(length / TICK_SPACING - 1e-9) - 1)

/** Draws a leaf whose corners run P0 → P1 along its length, P1 → P2 across
 *  its thickness. `clipX`, when given, keeps only the part with x inside it
 *  (an axis-aligned leaf cut at the jambs); `cut[i]` leaves out edge i of
 *  the kept part, an edge the cut made rather than an edge of the leaf. */
export function drawLeaf (sk: Sketch, corners: readonly [Vec, Vec, Vec, Vec], look: LeafLook, paint: Paint, mark: number,
  clip?: { x0: number, x1: number, cut: readonly boolean[] }): void {
  const [p0, p1, p2, p3] = corners
  const inside = (q: Vec): boolean => clip === undefined || (q.x >= clip.x0 - 1e-12 && q.x <= clip.x1 + 1e-12)
  const clipSeg = (a: Vec, b: Vec): [Vec, Vec] | null => {
    if (clip === undefined) return [a, b]
    const lo = Math.max(Math.min(a.x, b.x), clip.x0)
    const hi = Math.min(Math.max(a.x, b.x), clip.x1)
    if (a.x === b.x) return inside(a) ? [a, b] : null
    if (!(hi > lo)) return null
    const at = (x: number): Vec => lerp(a, b, (x - a.x) / (b.x - a.x))
    return a.x < b.x ? [at(lo), at(hi)] : [at(hi), at(lo)]
  }
  let shape: Vec[] = [p0, p1, p2, p3]
  if (clip !== undefined) {
    const xs = shape.map(q => q.x)
    const ys = shape.map(q => q.y)
    const x0 = Math.max(Math.min(...xs), clip.x0)
    const x1 = Math.min(Math.max(...xs), clip.x1)
    const y0 = Math.min(...ys)
    const y1 = Math.max(...ys)
    shape = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  }
  const omit = clip?.cut
  if (look.construction === 'open') {
    const st = interiorStyle(paint)
    sk.outline(shape, KEEP.leaf, 'leaf', mark, st, omit)
    const n = tickCount(Math.hypot(p1.x - p0.x, p1.y - p0.y))
    for (let i = 1; i <= n && !sk.full; i++) {
      const f = i / (n + 1)
      const s = clipSeg(lerp(p0, p1, f), lerp(p3, p2, f))
      if (s !== null) sk.seg(s[0], s[1], KEEP.leaf, 'leaf', mark, st)
    }
    return
  }
  if (look.glazed) {
    const st = interiorStyle(paint)
    sk.outline(shape, KEEP.leaf, 'leaf', mark, st, omit)
    const s = clipSeg(lerp(p0, p3, 0.5), lerp(p1, p2, 0.5))
    if (s !== null) sk.seg(s[0], s[1], KEEP.glass, 'glass', mark, st)
    return
  }
  if (paint.fill !== null) sk.fill(shape, 'leaf', mark, paint.fill)
  else sk.outline(shape, KEEP.leaf, 'leaf', mark, normalStyle(paint), omit)
}
