// Containment written apart from the library's own region code: whether each
// shape of a drawing lies inside a union of boxes. Lines and polyline edges
// by interval cover over the boxes; arcs and circles by their exact extent
// (ends and the axis points their sweep passes) inside one box. No sampling.

import type { Primitive, Vec } from '../../src/index.ts'

export interface Box { x0: number, y0: number, x1: number, y1: number }

const TOL = 1e-9

export const box = (xa: number, ya: number, xb: number, yb: number): Box =>
  ({ x0: Math.min(xa, xb), y0: Math.min(ya, yb), x1: Math.max(xa, xb), y1: Math.max(ya, yb) })

function clip (a: Vec, b: Vec, k: Box): [number, number] | null {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [p, q] of [[-dx, a.x - (k.x0 - TOL)], [dx, k.x1 + TOL - a.x], [-dy, a.y - (k.y0 - TOL)], [dy, k.y1 + TOL - a.y]]) {
    if (p === 0) { if (q < 0) return null; continue }
    const r = q / p
    if (p < 0) { if (r > t1) return null; t0 = Math.max(t0, r) } else { if (r < t0) return null; t1 = Math.min(t1, r) }
  }
  return [t0, t1]
}

export function segmentInside (a: Vec, b: Vec, boxes: readonly Box[]): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const pieces = boxes.map(k => clip(a, b, k)).filter((c): c is [number, number] => c !== null).sort((p, q) => p[0] - q[0])
  if (length <= TOL) return pieces.length > 0
  const slack = TOL / length
  let reached = 0
  for (const [t0, t1] of pieces) {
    if (t0 > reached + slack) return false
    reached = Math.max(reached, t1)
  }
  return reached >= 1 - slack
}

/** The extent of an arc: its ends and the axis points its sweep passes. */
export function arcExtent (c: Vec, r: number, start: number, sweep: number): Box {
  const pts: Vec[] = []
  const at = (a: number): Vec => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })
  const lo = Math.min(start, start + sweep)
  const hi = Math.max(start, start + sweep)
  pts.push(at(lo), at(hi))
  if (hi - lo >= 2 * Math.PI) pts.push(at(0), at(Math.PI / 2), at(Math.PI), at(-Math.PI / 2))
  else for (let k = Math.ceil(lo / (Math.PI / 2)); k * Math.PI / 2 <= hi; k++) pts.push(at(k * Math.PI / 2))
  return box(Math.min(...pts.map(p => p.x)), Math.min(...pts.map(p => p.y)), Math.max(...pts.map(p => p.x)), Math.max(...pts.map(p => p.y)))
}

const boxInside = (k: Box, o: Box): boolean => k.x0 >= o.x0 - TOL && k.x1 <= o.x1 + TOL && k.y0 >= o.y0 - TOL && k.y1 <= o.y1 + TOL

/** Whether a primitive lies wholly inside the union of `boxes`. */
export function primitiveInside (p: Primitive, boxes: readonly Box[]): boolean {
  switch (p.kind) {
    case 'line': return segmentInside(p.from, p.to, boxes)
    case 'polyline': {
      const n = p.points.length
      for (let i = 0; i + 1 < n; i++) if (!segmentInside(p.points[i], p.points[i + 1], boxes)) return false
      if (p.closed && n > 2 && !segmentInside(p.points[n - 1], p.points[0], boxes)) return false
      return n !== 1 || segmentInside(p.points[0], p.points[0], boxes)
    }
    case 'arc': {
      const e = arcExtent(p.center, p.radius, p.start, p.sweep)
      return boxes.some(k => boxInside(e, k))
    }
    case 'circle': {
      const e = box(p.center.x - p.radius, p.center.y - p.radius, p.center.x + p.radius, p.center.y + p.radius)
      return boxes.some(k => boxInside(e, k))
    }
    default: return true
  }
}

/** The straight pieces of a primitive (edges of a polyline, closing edge included). */
export function piecesOf (p: Primitive): Array<[Vec, Vec]> {
  if (p.kind === 'line') return [[p.from, p.to]]
  if (p.kind === 'polyline') {
    const out: Array<[Vec, Vec]> = []
    for (let i = 0; i + 1 < p.points.length; i++) out.push([p.points[i], p.points[i + 1]])
    if (p.closed && p.points.length > 2) out.push([p.points[p.points.length - 1], p.points[0]])
    return out
  }
  return []
}

/** Whether a segment passes through the open box by more than TOL. */
export function segmentCrosses (a: Vec, b: Vec, k: Box): boolean {
  const inner = { x0: k.x0 + 2 * TOL, y0: k.y0 + 2 * TOL, x1: k.x1 - 2 * TOL, y1: k.y1 - 2 * TOL }
  if (!(inner.x1 > inner.x0 && inner.y1 > inner.y0)) return false
  const c = clip(a, b, inner)
  if (c === null) return false
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  return length === 0 ? true : (c[1] - c[0]) * length > TOL
}
