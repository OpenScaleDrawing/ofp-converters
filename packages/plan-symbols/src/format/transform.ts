// Copied from SimpleDraw src/data/vector-items/transform.ts, taken 2026-12-18. Changes:
// a stroke's width is scaled only when present; literal primitives stay
// literal; see FORMAT-NOTES.md.

// Moving primitives between frames: a rotation, then a uniform scale, then a
// translation. No mirroring, so a counterclockwise polygon stays
// counterclockwise and a signed sweep keeps its sign.

import type { AnyFill, AnyStroke, ClosedShape, LiteralPrimitive, PathSegment, Primitive, Vec } from './format.ts'

export interface Transform {
  rotation?: number
  scale?: number
  translate?: Vec
}

const HALF_PI = Math.PI / 2

export function transformPrimitives(primitives: LiteralPrimitive[], t: Transform): LiteralPrimitive[]
export function transformPrimitives(primitives: Primitive[], t: Transform): Primitive[]
export function transformPrimitives(primitives: Primitive[], t: Transform): Primitive[] {
  return primitives.map(p => transformPrimitive(p, t))
}

/** A rounded rectangle turned by other than a quarter-turn comes back as a closed path. */
export function transformPrimitive(p: LiteralPrimitive, t: Transform): LiteralPrimitive
export function transformPrimitive(p: Primitive, t: Transform): Primitive
export function transformPrimitive(p: Primitive, t: Transform): Primitive {
  const rot = t.rotation ?? 0
  const k = t.scale ?? 1
  const tx = t.translate?.x ?? 0, ty = t.translate?.y ?? 0
  // Quarter turns are exact, so an axis-aligned shape stays exactly axis-aligned.
  const quarter = Math.abs(rot / HALF_PI - Math.round(rot / HALF_PI)) < 1e-12
  const c = quarter ? Math.round(Math.cos(rot)) : Math.cos(rot)
  const s = quarter ? Math.round(Math.sin(rot)) : Math.sin(rot)
  const pt = (q: Vec): Vec => ({ x: (q.x * c - q.y * s) * k + tx, y: (q.x * s + q.y * c) * k + ty })
  const len = (v: number) => v * k
  // A role stroke may carry no width: it keeps none.
  const stroke = (st?: AnyStroke): AnyStroke | undefined =>
    st && (st.width === undefined ? st : { ...st, width: st.width * k })
  const fill = (f?: AnyFill): AnyFill | undefined => f && {
    ...f, ...(f.holes ? { holes: f.holes.map(h => transformPrimitive(h, t) as ClosedShape) } : {}),
  }
  const paint = <Q extends { stroke?: AnyStroke, fill?: AnyFill }>(q: Q): Q => ({
    ...q,
    ...(q.stroke ? { stroke: stroke(q.stroke) } : {}),
    ...(q.fill ? { fill: fill(q.fill) } : {}),
  })

  switch (p.kind) {
    case 'text':
      return {
        ...p, at: pt(p.at), height: len(p.height),
        ...(p.fitWidth !== undefined ? { fitWidth: len(p.fitWidth) } : {}),
      }
    case 'line':
      return paint({ ...p, from: pt(p.from), to: pt(p.to) })
    case 'polyline':
    case 'polygon':
      return paint({ ...p, points: p.points.map(pt) })
    case 'arc':
      return paint({ ...p, center: pt(p.center), radius: len(p.radius), start: p.start + rot })
    case 'circle':
      return paint({ ...p, center: pt(p.center), radius: len(p.radius) })
    case 'ellipseArc':
    case 'ellipse':
      return paint({ ...p, center: pt(p.center), rx: len(p.rx), ry: len(p.ry), rotation: p.rotation + rot })
    case 'cubic':
      return paint({
        ...p, start: pt(p.start),
        segments: p.segments.map(g => ({ c1: pt(g.c1), c2: pt(g.c2), to: pt(g.to) })),
      })
    case 'path':
      return paint({ ...p, start: pt(p.start), segments: p.segments.map(g => segment(g, pt)) })
    case 'roundedRect': {
      // A quarter-turn keeps it axis-aligned; any other angle turns it into the
      // closed path it stands for.
      const turns = rot / HALF_PI
      if (Math.abs(turns - Math.round(turns)) < 1e-12) {
        const a = pt({ x: p.x0, y: p.y0 }), b = pt({ x: p.x1, y: p.y1 })
        return paint({
          ...p, x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y),
          radius: len(p.radius),
        })
      }
      return transformPrimitive(roundedRectAsPath(p), t)
    }
  }
}

function segment(g: PathSegment, pt: (q: Vec) => Vec): PathSegment {
  if (g.kind === 'line') return { kind: 'line', to: pt(g.to) }
  if (g.kind === 'arc') return { kind: 'arc', center: pt(g.center), sweep: g.sweep }
  return { kind: 'cubic', c1: pt(g.c1), c2: pt(g.c2), to: pt(g.to) }
}

/** The closed path of lines and quarter arcs a rounded rectangle stands for, from the bottom of its right side, counterclockwise. */
export function roundedRectAsPath<S = AnyStroke, F = AnyFill>(p: Extract<Primitive<S, F>, { kind: 'roundedRect' }>):
  Extract<Primitive<S, F>, { kind: 'path' }> {
  const { x0, y0, x1, y1 } = p
  const r = Math.max(0, Math.min(p.radius, (x1 - x0) / 2, (y1 - y0) / 2))
  const segments: PathSegment[] = [
    { kind: 'line', to: { x: x1, y: y1 - r } },
    ...(r > 0 ? [{ kind: 'arc', center: { x: x1 - r, y: y1 - r }, sweep: HALF_PI } as const] : []),
    { kind: 'line', to: { x: x0 + r, y: y1 } },
    ...(r > 0 ? [{ kind: 'arc', center: { x: x0 + r, y: y1 - r }, sweep: HALF_PI } as const] : []),
    { kind: 'line', to: { x: x0, y: y0 + r } },
    ...(r > 0 ? [{ kind: 'arc', center: { x: x0 + r, y: y0 + r }, sweep: HALF_PI } as const] : []),
    { kind: 'line', to: { x: x1 - r, y: y0 } },
    ...(r > 0 ? [{ kind: 'arc', center: { x: x1 - r, y: y0 + r }, sweep: HALF_PI } as const] : []),
  ]
  const paint = { stroke: p.stroke, fill: p.fill, drawingOnly: p.drawingOnly, part: p.part }
  return { ...paint, kind: 'path', start: { x: x1, y: y0 + r }, segments, closed: true }
}
