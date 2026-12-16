// The region an opening occupies when closed, and the `beyondOutline` flag.
// The region is the gap together with the box of each shape of the opening's
// closed drawing, so a new kind, count or wall gets its region from what it
// draws; no builder sets the flag.

import { primitiveBox } from '../bounds.ts'
import { BoxIndex, boxInBox, EPS, isEmptyBox, segmentCovered } from '../geometry.ts'
import type { Bounds, Primitive, Vec } from '../types.ts'

/** The boxes of the region: the gap, and every shape of the closed drawing. */
export function regionBoxes (gap: Bounds, closed: readonly Primitive[]): Bounds[] {
  const boxes = [gap]
  for (const p of closed) {
    if (p.kind === 'text') continue
    const b = primitiveBox(p)
    if (!isEmptyBox(b)) boxes.push(b)
  }
  return boxes
}

function edgesOf (p: Primitive): Array<[Vec, Vec]> | null {
  if (p.kind === 'line') return [[p.from, p.to]]
  if (p.kind === 'polyline') {
    const out: Array<[Vec, Vec]> = []
    for (let i = 0; i + 1 < p.points.length; i++) out.push([p.points[i], p.points[i + 1]])
    if (p.closed && p.points.length > 2) out.push([p.points[p.points.length - 1], p.points[0]])
    if (p.points.length === 1) out.push([p.points[0], p.points[0]])
    return out
  }
  return null
}

/** Whether a shape lies wholly inside the region: lines and polyline edges
 *  by interval cover over the boxes, to 1e-9; other shapes by their exact
 *  extent inside one box. */
export function insideRegion (p: Primitive, boxes: readonly Bounds[], index = new BoxIndex(boxes)): boolean {
  const edges = edgesOf(p)
  if (edges !== null) return edges.every(([a, b]) => segmentCovered(a, b, index, EPS))
  const own = primitiveBox(p)
  return index.overlapping(own).some(b => boxInBox(own, b, EPS))
}

/** Sets `beyondOutline` on every shape not wholly inside the region. */
export function flagBeyond (primitives: readonly Primitive[], boxes: readonly Bounds[]): Primitive[] {
  const index = new BoxIndex(boxes)
  return primitives.map(p => {
    if (p.kind === 'text' || insideRegion(p, boxes, index)) return p
    return { ...p, beyondOutline: true as const }
  })
}
