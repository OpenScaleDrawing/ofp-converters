// From a definition's drawing to this package's primitives, so callers of the
// item, compass and scale-bar symbols see the same types as for openings and
// stairs. Each primitive's paint is resolved through the mapping first, which
// keeps what each paint was (its role, weight and whether its pen is the
// artwork's); those choose the part and are carried on the output.
//
// | Shared format | Here |
// | line, polyline, arc, circle, path | the same kind |
// | polygon | closed polyline |
// | roundedRect | closed path of lines and arcs |
// | cubic | open path of cubic segments |
// | ellipse, ellipseArc | a circle or arc when the radii are equal; else a path of cubics, four per turn |
// | circle filled with one concentric circular hole | a stroked circle at the ring's middle radius, as wide as the ring |
// | text | text, anchored by its alignment, unturned |
//
// Geometry is never moved for a stroke's side: the side is carried on the
// stroke, and a writer places the ink (`offsetForSide`).

import type { Drawn } from '../format/define.ts'
import {
  effectiveSide,
  type ClosedShape, type Fill, type LiteralPrimitive, type LiteralShapePrimitive, type Primitive as FormatPrimitive,
  type Resolved, type Stroke, type Vec
} from '../format/format.ts'
import { roundedRectAsPath } from '../format/transform.ts'
import type { FillPaint, PartName, PathSegment, Primitive, StrokePaint, TextPrimitive } from '../types.ts'
import type { OfpMapping } from './mapping.ts'

/** Chooses a lowered primitive's part from the definition's primitive and its resolved paint. */
export type PartChooser = (source: FormatPrimitive, resolved: Resolved) => PartName

/**
 * Items: a pictogram's primitives (part 'icon') are `icon`; an `outline`
 * stroke, open or closed, is `body`; everything else (`detail`, `hidden`,
 * `mark`, `ink` fills) is `detail`.
 */
export const itemPart: PartChooser = (source, resolved) => {
  if (source.part === 'icon') return 'icon'
  return resolved.stroke?.role === 'outline' ? 'body' : 'detail'
}

/** Parts by the definition's own part string, for symbols whose definitions
 *  name their parts (the compass rose, the scale bar). */
export function partByName (table: Readonly<Record<string, PartName>>, fallback: PartName): PartChooser {
  return source => {
    const name = source.part
    return name !== undefined && Object.hasOwn(table, name) ? table[name] : fallback
  }
}

const HALF_PI = Math.PI / 2
const TWO_PI = 2 * Math.PI

/** The stroke as written, its side kept only where the lowered shape has an inside.
 *  `fill`: the fill this line draws in place of, when it does. */
function strokeOf (s: Stroke, shape: Geometry, info: Resolved['stroke'], fill?: Resolved['fill']): StrokePaint {
  const side = effectiveSide({ ...shape, stroke: s })
  return {
    color: s.color,
    width: s.width,
    dash: s.dash?.pattern ?? 'solid',
    ...(side !== 'centered' ? { side } : {}),
    ...(info !== undefined ? { role: info.role, weight: info.weight } : {}),
    ...(info?.artwork === true ? { artwork: true as const } : {}),
    ...(fill !== undefined ? { fillRole: fill.role } : {})
  }
}

function fillOf (f: Fill, info: Resolved['fill']): FillPaint {
  return { color: f.color, ...(info !== undefined ? { role: info.role } : {}) }
}

/** Points along an ellipse turned by `rotation`, at parameter t, and its derivative there. */
function ellipseAt (c: Vec, rx: number, ry: number, rotation: number, t: number): { p: Vec, d: Vec } {
  const cr = Math.cos(rotation), sr = Math.sin(rotation)
  const x = rx * Math.cos(t), y = ry * Math.sin(t)
  const dx = -rx * Math.sin(t), dy = ry * Math.cos(t)
  return {
    p: { x: c.x + x * cr - y * sr, y: c.y + x * sr + y * cr },
    d: { x: dx * cr - dy * sr, y: dx * sr + dy * cr }
  }
}

/** An elliptical arc as cubics, at most a quarter turn of parameter each. */
export function ellipseCubics (c: Vec, rx: number, ry: number, rotation: number, start: number, sweep: number): { start: Vec, segments: PathSegment[] } {
  const total = Math.abs(sweep) >= TWO_PI ? Math.sign(sweep) * TWO_PI : sweep
  const pieces = Math.max(1, Math.ceil(Math.abs(total) / HALF_PI - 1e-9))
  const step = total / pieces
  const k = 4 / 3 * Math.tan(step / 4)
  const segments: PathSegment[] = []
  for (let i = 0; i < pieces; i++) {
    const a = ellipseAt(c, rx, ry, rotation, start + step * i)
    const b = ellipseAt(c, rx, ry, rotation, start + step * (i + 1))
    segments.push({
      kind: 'cubic',
      c1: { x: a.p.x + k * a.d.x, y: a.p.y + k * a.d.y },
      c2: { x: b.p.x - k * b.d.x, y: b.p.y - k * b.d.y },
      to: b.p
    })
  }
  return { start: ellipseAt(c, rx, ry, rotation, start).p, segments }
}

/** The one hole lowering draws: a single concentric circle inside a circle. */
export function ringOf (p: LiteralShapePrimitive): { outer: number, inner: number } | undefined {
  if (p.kind !== 'circle' || p.fill?.holes === undefined || p.fill.holes.length !== 1) return undefined
  const h: ClosedShape = p.fill.holes[0]
  if (h.kind !== 'circle' || h.center.x !== p.center.x || h.center.y !== p.center.y) return undefined
  if (!(h.radius >= 0 && h.radius < p.radius)) return undefined
  return { outer: p.radius, inner: h.radius }
}

/** Whether a primitive's fill has holes lowering does not draw. A test keeps
 *  every definition here free of them. */
export function hasUnhandledHoles (p: LiteralPrimitive): boolean {
  if (p.kind === 'text' || p.fill?.holes === undefined || p.fill.holes.length === 0) return false
  return ringOf(p) === undefined
}

type Geometry =
  | { kind: 'line', from: Vec, to: Vec }
  | { kind: 'polyline', points: Vec[], closed: boolean }
  | { kind: 'arc', center: Vec, radius: number, start: number, sweep: number }
  | { kind: 'circle', center: Vec, radius: number }
  | { kind: 'path', start: Vec, segments: PathSegment[], closed: boolean }

function geometryOf (p: LiteralShapePrimitive): Geometry {
  switch (p.kind) {
    case 'line': return { kind: 'line', from: p.from, to: p.to }
    case 'polyline': return { kind: 'polyline', points: p.points, closed: p.closed }
    case 'polygon': return { kind: 'polyline', points: p.points, closed: true }
    case 'arc': return { kind: 'arc', center: p.center, radius: p.radius, start: p.start, sweep: p.sweep }
    case 'circle': return { kind: 'circle', center: p.center, radius: p.radius }
    case 'path': return { kind: 'path', start: p.start, segments: p.segments, closed: p.closed }
    case 'roundedRect': {
      const q = roundedRectAsPath(p)
      return { kind: 'path', start: q.start, segments: q.segments, closed: true }
    }
    case 'cubic':
      return { kind: 'path', start: p.start, segments: p.segments.map(g => ({ kind: 'cubic' as const, ...g })), closed: false }
    case 'ellipse':
      if (p.rx === p.ry) return { kind: 'circle', center: p.center, radius: p.rx }
      return { kind: 'path', ...ellipseCubics(p.center, p.rx, p.ry, p.rotation, 0, TWO_PI), closed: true }
    case 'ellipseArc':
      if (p.rx === p.ry) return { kind: 'arc', center: p.center, radius: p.rx, start: p.start + p.rotation, sweep: p.sweep }
      return { kind: 'path', ...ellipseCubics(p.center, p.rx, p.ry, p.rotation, p.start, p.sweep), closed: false }
  }
}

const ANCHOR = { left: 'start', center: 'middle', right: 'end' } as const

/**
 * A definition's drawing as this package's primitives, in order, one `mark`
 * per definition primitive. A primitive the mapping leaves with no paint is
 * left out. `fitWidth` is ignored and `height` used, as a renderer that
 * cannot measure text does; `upright` is not honoured (text turns with the
 * placement).
 */
export function lowerDrawn (drawn: Drawn, mapping: OfpMapping, partFor: PartChooser): Primitive[] {
  const out: Primitive[] = []
  drawn.primitives.forEach((source, mark) => {
    const resolved = mapping.resolve(source)
    if (resolved === null) return
    const part = partFor(source, resolved)
    const q = resolved.primitive
    if (q.kind === 'text') {
      const t: TextPrimitive = {
        kind: 'text', mark, part, text: q.text, at: q.at, height: q.height,
        anchor: ANCHOR[q.align] ?? 'middle', rotation: 0, color: q.color,
        ...(resolved.text !== undefined ? { role: 'label' as const } : {})
      }
      out.push(t)
      return
    }
    const ring = q.kind === 'circle' && q.fill !== undefined ? ringOf(q) : undefined
    if (ring !== undefined && q.kind === 'circle' && q.fill !== undefined) {
      // A filled ring: one stroke along its middle, as wide as the ring. The
      // ring is the artwork's, so it is solid whatever the paint's dash says.
      out.push({
        kind: 'circle', mark, part, center: q.center, radius: (ring.outer + ring.inner) / 2,
        stroke: {
          color: q.fill.color, width: ring.outer - ring.inner, dash: 'solid', artwork: true,
          ...(resolved.fill !== undefined ? { fillRole: resolved.fill.role } : {})
        }
      })
      if (q.stroke !== undefined) {
        const outline: Geometry = { kind: 'circle', center: q.center, radius: q.radius }
        out.push({ ...outline, mark, part, stroke: strokeOf(q.stroke, outline, resolved.stroke) })
      }
      return
    }
    const geometry = geometryOf(q)
    out.push({
      ...geometry,
      mark,
      part,
      // A stroke with no role of its own, on a shape whose fill was dropped, draws that fill.
      ...(q.stroke !== undefined
        ? { stroke: strokeOf(q.stroke, geometry, resolved.stroke, q.fill === undefined && resolved.stroke === undefined ? resolved.fill : undefined) }
        : {}),
      ...(q.fill !== undefined ? { fill: fillOf(q.fill, resolved.fill) } : {})
    })
  })
  return out
}
