// Copied from SimpleDraw src/data/vector-items/geometry.ts, taken 2026-12-18. Changes:
// numbersOf keeps a missing width missing; offsetShape added; see FORMAT-NOTES.md.

// Geometry shared by everything that reads primitives: winding, convexity,
// flattening a shape to points, and the bounds of a measured outline.

import { arcGrabBox } from './support.ts'
import { denseCubicPoints } from './cubic.ts'
import type {
  ClosedShape, PathPrimitive, PathSegment, PolygonPrimitive, PolylinePrimitive, Primitive, ShapePrimitive,
  StrokeSide, Vec,
} from './format.ts'
import { honorsSide, isFullSweep, isRoleStroke } from './format.ts'

const TWO_PI = 2 * Math.PI

/** An ellipse-family primitive as one swept ellipse: center, radii, rotation, start and sweep in radians. */
export interface EllipseParts { c: Vec, rx: number, ry: number, rotation: number, start: number, sweep: number }

/** A circle, arc, ellipse or elliptical arc as one swept ellipse; null for any other kind. */
export function ellipseParts(p: ShapePrimitive): EllipseParts | null {
  switch (p.kind) {
    case 'circle': return { c: p.center, rx: p.radius, ry: p.radius, rotation: 0, start: 0, sweep: TWO_PI }
    case 'arc': return { c: p.center, rx: p.radius, ry: p.radius, rotation: 0, start: p.start, sweep: p.sweep }
    case 'ellipse': return { c: p.center, rx: p.rx, ry: p.ry, rotation: p.rotation, start: 0, sweep: TWO_PI }
    case 'ellipseArc': return { c: p.center, rx: p.rx, ry: p.ry, rotation: p.rotation, start: p.start, sweep: p.sweep }
    default: return null
  }
}

/** Signed area: positive for counterclockwise. */
export function signedArea(points: Vec[]): number {
  let a = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const q = points[(i + 1) % points.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

/**
 * The same points, counterclockwise. The first vertex stays first, so for a
 * reversed ring side 0 runs to the old last vertex.
 */
export function counterclockwise(points: Vec[]): Vec[] {
  if (signedArea(points) >= 0) return points
  return [points[0], ...points.slice(1).reverse()]
}

/**
 * The one winding rule: polygons and closed polylines run counterclockwise.
 * Applied by the definition helpers, so every reader sees the same polygon and
 * the same side 0.
 */
export function normalizeWinding<T extends PolygonPrimitive<unknown, unknown> | PolylinePrimitive<unknown, unknown>>(p: T): T {
  if (p.kind === 'polyline' && !p.closed) return p
  const points = counterclockwise(p.points)
  return points === p.points ? p : { ...p, points }
}

/** Convex, with no reflex corner. Collinear corners count as convex. */
export function isConvex(points: Vec[]): boolean {
  const n = points.length
  if (n < 3) return false
  let sign = 0
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n], c = points[(i + 2) % n]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-15) continue
    const s = Math.sign(cross)
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

export function ellipsePoint(c: Vec, rx: number, ry: number, rotation: number, t: number): Vec {
  const x = rx * Math.cos(t), y = ry * Math.sin(t)
  const cr = Math.cos(rotation), sr = Math.sin(rotation)
  return { x: c.x + x * cr - y * sr, y: c.y + x * sr + y * cr }
}

/** Points along an arc, at `perTurn` samples per full turn, both ends included. */
export function arcPoints(c: Vec, rx: number, ry: number, rotation: number,
                          start: number, sweep: number, perTurn = 200): Vec[] {
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / TWO_PI * perTurn))
  const out: Vec[] = []
  for (let i = 0; i <= steps; i++) out.push(ellipsePoint(c, rx, ry, rotation, start + sweep * i / steps))
  return out
}

/** A path as points: arcs at `perTurn` samples per turn, cubics densely. */
export function flattenPath(p: PathPrimitive, perTurn = 200): Vec[] {
  const out: Vec[] = [p.start]
  let cur = p.start
  for (const s of p.segments) {
    if (s.kind === 'line') {
      out.push(s.to)
      cur = s.to
    } else if (s.kind === 'arc') {
      const r = Math.hypot(cur.x - s.center.x, cur.y - s.center.y)
      const a0 = Math.atan2(cur.y - s.center.y, cur.x - s.center.x)
      const pts = arcPoints(s.center, r, r, 0, a0, s.sweep, perTurn)
      out.push(...pts.slice(1))
      cur = pts[pts.length - 1]
    } else {
      const pts = denseCubicPoints(cur, [s])
      out.push(...pts.slice(1))
      cur = s.to
    }
  }
  return out
}

/** A closed shape's outline as a ring of points (no repeated closing point). */
export function closedShapePoints(s: ClosedShape, perTurn = 200): Vec[] {
  switch (s.kind) {
    case 'polygon':
    case 'polyline':
      return s.points
    case 'circle':
      return arcPoints(s.center, s.radius, s.radius, 0, 0, TWO_PI, perTurn).slice(0, -1)
    case 'ellipse':
      return arcPoints(s.center, s.rx, s.ry, s.rotation, 0, TWO_PI, perTurn).slice(0, -1)
    case 'roundedRect': {
      const { x0, y0, x1, y1 } = s
      const r = Math.max(0, Math.min(s.radius, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2))
      if (r === 0) return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
      const q = (cx: number, cy: number, a: number) =>
        arcPoints({ x: cx, y: cy }, r, r, 0, a, Math.PI / 2, perTurn)
      return [
        ...q(x1 - r, y0 + r, -Math.PI / 2),
        ...q(x1 - r, y1 - r, 0),
        ...q(x0 + r, y1 - r, Math.PI / 2),
        ...q(x0 + r, y0 + r, Math.PI),
      ]
    }
    case 'path': {
      const pts = flattenPath(s, perTurn)
      const first = pts[0], last = pts[pts.length - 1]
      return Math.hypot(first.x - last.x, first.y - last.y) < 1e-12 ? pts.slice(0, -1) : pts
    }
  }
}

export interface Bounds { minX: number, minY: number, maxX: number, maxY: number }

export const EMPTY_BOUNDS: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }

function addPoint(b: Bounds, p: Vec): Bounds {
  return {
    minX: Math.min(b.minX, p.x), minY: Math.min(b.minY, p.y),
    maxX: Math.max(b.maxX, p.x), maxY: Math.max(b.maxY, p.y),
  }
}

export function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
  }
}

function pointsBounds(points: Vec[]): Bounds {
  return points.reduce(addPoint, EMPTY_BOUNDS)
}

// An unrotated elliptical arc, exactly: its ends plus every axis extreme it
// passes, through the shared arc-bounds helper.
function axisArcBounds(c: Vec, rx: number, ry: number, start: number, sweep: number): Bounds {
  if (isFullSweep(sweep)) return { minX: c.x - rx, minY: c.y - ry, maxX: c.x + rx, maxY: c.y + ry }
  const toDeg = 180 / Math.PI
  const box = arcGrabBox(2 * rx, 2 * ry, start * toDeg, (start + sweep) * toDeg, 0, 0)
  const cx = c.x + box.centerOffsetX, cy = c.y + box.centerOffsetY
  return { minX: cx - box.width / 2, minY: cy - box.height / 2, maxX: cx + box.width / 2, maxY: cy + box.height / 2 }
}

/**
 * The bounds of a shape's measured outline (its stored geometry, not its band).
 * Exact for lines, polygons, rounded rects, circles, unrotated arcs and full
 * ellipses; sampled for rotated partial ellipses, paths and cubics.
 */
export function outlineBounds(p: ShapePrimitive): Bounds {
  switch (p.kind) {
    case 'line': return pointsBounds([p.from, p.to])
    case 'polyline': case 'polygon': return pointsBounds(p.points)
    case 'roundedRect': return pointsBounds([{ x: p.x0, y: p.y0 }, { x: p.x1, y: p.y1 }])
    case 'circle': return axisArcBounds(p.center, p.radius, p.radius, 0, TWO_PI)
    case 'arc': return axisArcBounds(p.center, p.radius, p.radius, p.start, p.sweep)
    case 'ellipse': {
      const c = Math.cos(p.rotation), s = Math.sin(p.rotation)
      const hx = Math.hypot(p.rx * c, p.ry * s), hy = Math.hypot(p.rx * s, p.ry * c)
      return { minX: p.center.x - hx, minY: p.center.y - hy, maxX: p.center.x + hx, maxY: p.center.y + hy }
    }
    case 'ellipseArc':
      if (p.rotation === 0) return axisArcBounds(p.center, p.rx, p.ry, p.start, p.sweep)
      return pointsBounds(arcPoints(p.center, p.rx, p.ry, p.rotation, p.start, p.sweep, 3600))
    case 'path': return pointsBounds(flattenPath(p, 3600))
    case 'cubic': return pointsBounds(denseCubicPoints(p.start, p.segments))
  }
}

/** Every coordinate and size a primitive carries, for a finiteness check. */
export function numbersOf(p: Primitive): number[] {
  const v = (q: Vec) => [q.x, q.y]
  const paint = p.kind === 'text' ? [] : [
    // A role stroke may carry no width and has no dash: only what is present.
    ...(p.stroke?.width !== undefined ? [p.stroke.width] : []),
    ...(p.stroke && !isRoleStroke(p.stroke) && p.stroke.dash ? [p.stroke.dash.scale] : []),
    ...(p.fill?.holes ?? []).flatMap(numbersOf),
  ]
  switch (p.kind) {
    case 'text': return [...v(p.at), p.height, ...(p.fitWidth !== undefined ? [p.fitWidth] : [])]
    case 'line': return [...v(p.from), ...v(p.to), ...paint]
    case 'polyline': case 'polygon': return [...p.points.flatMap(v), ...paint]
    case 'arc': return [...v(p.center), p.radius, p.start, p.sweep, ...paint]
    case 'circle': return [...v(p.center), p.radius, ...paint]
    case 'ellipseArc': return [...v(p.center), p.rx, p.ry, p.rotation, p.start, p.sweep, ...paint]
    case 'ellipse': return [...v(p.center), p.rx, p.ry, p.rotation, ...paint]
    case 'cubic': return [...v(p.start), ...p.segments.flatMap(s => [...v(s.c1), ...v(s.c2), ...v(s.to)]), ...paint]
    case 'roundedRect': return [p.x0, p.y0, p.x1, p.y1, p.radius, ...paint]
    case 'path': return [...v(p.start), ...p.segments.flatMap(s =>
      s.kind === 'line' ? v(s.to) : s.kind === 'arc' ? [...v(s.center), s.sweep] : [...v(s.c1), ...v(s.c2), ...v(s.to)]),
      ...paint]
  }
}

export function allFinite(primitives: Primitive[]): boolean {
  return primitives.every(p => numbersOf(p).every(Number.isFinite))
}

// --- Placing a stroke on its side ---------------------------------------------
//
// A stroke drawn `inside` or `outside` is a centered stroke on a shape moved in
// or out by half the width drawn. `offsetShape` gives that moved shape, reading
// geometry only, so it serves any paint. It never falls back silently: a shape
// it cannot move exactly is `unsupported`, and one the move would turn inside
// out (a radius or corner radius below 0, a rectangle crossing, an edge
// reversing, the moved outline crossing itself) is `wouldInvert`. The caller
// then draws centered, or does its own. A radius that reaches exactly 0 is a
// square corner, not a refusal.

export type OffsetResult<P> = { shape: P } | { unsupported: string } | { wouldInvert: string }

type AnyShape = ShapePrimitive<unknown, unknown>

/** A radius this close to 0, after a move of `d`, is 0: floating-point noise
 *  must not turn a corner that closes exactly into a refusal. */
const zero = (radius: number, d: number): number => 1e-9 * (Math.abs(radius) + Math.abs(d))

/**
 * The shape whose centered stroke of `width` covers what a stroke on `side` of
 * `shape` covers. Exact for circles and circular arcs (and ellipses and
 * elliptical arcs whose radii are equal), rounded rectangles, polygons and
 * closed polylines (edges moved, mitered corners), and closed paths of lines
 * and circular arcs (corners where two pieces meet at an angle are joined where
 * the two moved pieces meet). The inside of an arc is towards its center.
 * Where moved pieces part on the outer side of a corner and their miter would
 * reach more than 4 times the distance moved from it (SVG's default miter
 * limit), or two moved circles do not meet, a path joins them with an arc
 * about the corner and a polygon with a bevel.
 * Shapes with no inside (lines, open polylines and paths) come back unchanged,
 * as their side is ignored; a cubic, an unequal ellipse and a closed path with
 * a cubic piece are `unsupported`.
 */
export function offsetShape<P extends AnyShape>(shape: P, side: StrokeSide, width: number): OffsetResult<P> {
  const s: AnyShape = shape
  if (side === 'centered') return { shape }
  if (!honorsSide(s)) {
    return s.kind === 'cubic' ? { unsupported: 'a cubic has no inside to offset to' } : { shape }
  }
  if (!(Number.isFinite(width) && width >= 0)) return { unsupported: 'the width is not a finite number of at least 0' }
  // Signed distance, outward positive.
  const d = (side === 'outside' ? 1 : -1) * width / 2
  if (d === 0) return { shape }
  const out = (q: AnyShape): OffsetResult<P> => ({ shape: q as P })
  switch (s.kind) {
    case 'circle':
    case 'arc': {
      if (!(s.radius >= 0)) return { unsupported: 'the radius is not a number of at least 0' }
      const radius = s.radius + d
      return radius < -zero(s.radius, d) ? { wouldInvert: 'the radius would be below 0' } : out({ ...s, radius: Math.max(0, radius) })
    }
    case 'ellipse':
    case 'ellipseArc': {
      if (s.rx !== s.ry) return { unsupported: 'an ellipse with unequal radii has no exact offset here' }
      if (!(s.rx >= 0)) return { unsupported: 'the radius is not a number of at least 0' }
      const r = s.rx + d
      return r < -zero(s.rx, d) ? { wouldInvert: 'the radius would be below 0' } : out({ ...s, rx: Math.max(0, r), ry: Math.max(0, r) })
    }
    case 'roundedRect': {
      const xlo = Math.min(s.x0, s.x1), xhi = Math.max(s.x0, s.x1)
      const ylo = Math.min(s.y0, s.y1), yhi = Math.max(s.y0, s.y1)
      if (xhi - xlo + 2 * d < 0 || yhi - ylo + 2 * d < 0) return { wouldInvert: 'the rectangle would cross itself' }
      const r = Math.max(0, Math.min(s.radius, (xhi - xlo) / 2, (yhi - ylo) / 2))
      // A square corner stays square: the stroke's miter join draws it.
      const radius = r > 0 ? r + d : 0
      if (radius < -zero(r, d)) return { wouldInvert: 'the corner radius would be below 0' }
      return out({ ...s, x0: xlo - d, y0: ylo - d, x1: xhi + d, y1: yhi + d, radius: Math.max(0, radius) })
    }
    case 'polygon':
    case 'polyline': {
      const ring = ringOfPoints(s.points)
      const moved = offsetRing(ring, d, false)
      if (!('ring' in moved)) return moved
      return out({ ...s, points: moved.ring.map(g => g.from) })
    }
    case 'path': {
      const built = ringOfPath(s.start, s.segments)
      if (!('ring' in built)) return built
      const moved = offsetRing(built.ring, d, true)
      if (!('ring' in moved)) return moved
      // The implicit closing edge stays implicit, unless a join follows it.
      const last = moved.ring[moved.ring.length - 1]
      const pieces = built.implicitClose && last.join !== true ? moved.ring.slice(0, -1) : moved.ring
      const segments: PathSegment[] = pieces.map(g =>
        g.kind === 'line' ? { kind: 'line', to: g.to } : { kind: 'arc', center: g.center, sweep: g.sweep })
      return out({ ...s, start: moved.ring[0].from, segments })
    }
    default:
      return { unsupported: 'this shape has no exact offset here' }
  }
}

/** A piece of a closed ring: a line, or a circular arc about `center`.
 *  `join`: added by an offset to close the gap at a corner. */
type Piece =
  | { kind: 'line', from: Vec, to: Vec, join?: true }
  | { kind: 'arc', from: Vec, to: Vec, center: Vec, radius: number, sweep: number, join?: true }

const NEAR = 1e-12

const vsub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
const vadd = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
const vmul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k })
const vdot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y
const vcross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x
const vlen = (a: Vec): number => Math.hypot(a.x, a.y)
const unit = (a: Vec): Vec => vmul(a, 1 / vlen(a))
/** The direction a quarter-turn clockwise from `a`. */
const rightOf = (a: Vec): Vec => ({ x: a.y, y: -a.x })

function ringOfPoints(points: Vec[]): Piece[] {
  const ring: Piece[] = []
  for (let i = 0; i < points.length; i++) {
    const from = points[i], to = points[(i + 1) % points.length]
    if (vlen(vsub(to, from)) > NEAR) ring.push({ kind: 'line', from, to })
  }
  return ring
}

function ringOfPath(start: Vec, segments: PathSegment[]):
  { ring: Piece[], implicitClose: boolean } | { unsupported: string } {
  const ring: Piece[] = []
  let cur = start
  for (const g of segments) {
    if (g.kind === 'cubic') return { unsupported: 'a path with a cubic piece has no exact offset here' }
    if (g.kind === 'line') {
      if (vlen(vsub(g.to, cur)) > NEAR) ring.push({ kind: 'line', from: cur, to: g.to })
      cur = g.to
    } else {
      const radius = vlen(vsub(cur, g.center))
      const a0 = Math.atan2(cur.y - g.center.y, cur.x - g.center.x)
      const to = { x: g.center.x + radius * Math.cos(a0 + g.sweep), y: g.center.y + radius * Math.sin(a0 + g.sweep) }
      if (radius > NEAR && g.sweep !== 0) ring.push({ kind: 'arc', from: cur, to, center: g.center, radius, sweep: g.sweep })
      cur = to
    }
  }
  const implicitClose = vlen(vsub(start, cur)) > NEAR
  if (implicitClose) ring.push({ kind: 'line', from: cur, to: start })
  return { ring, implicitClose }
}

/** The ring's signed area, its arcs sampled: positive counterclockwise. */
function ringArea(ring: Piece[]): number {
  const pts: Vec[] = []
  for (const g of ring) {
    if (g.kind === 'line') pts.push(g.from)
    else pts.push(...arcPoints(g.center, g.radius, g.radius, 0, Math.atan2(g.from.y - g.center.y, g.from.x - g.center.x), g.sweep, 256).slice(0, -1))
  }
  return signedArea(pts)
}

/** The unit tangent, in the direction of travel, at a piece's start or end. */
function tangentAt(g: Piece, end: boolean): Vec {
  if (g.kind === 'line') return unit(vsub(g.to, g.from))
  const radial = vsub(end ? g.to : g.from, g.center)
  const t = { x: -radial.y, y: radial.x }
  return unit(vmul(t, Math.sign(g.sweep)))
}

/** A moved piece as the whole line or circle it lies on. */
type Carrier = { kind: 'line', at: Vec, dir: Vec } | { kind: 'circle', center: Vec, radius: number }

function intersections(a: Carrier, b: Carrier): Vec[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const den = vcross(a.dir, b.dir)
    if (den === 0) return []
    return [vadd(a.at, vmul(a.dir, vcross(vsub(b.at, a.at), b.dir) / den))]
  }
  if (a.kind === 'circle' && b.kind === 'line') return intersections(b, a)
  if (a.kind === 'line' && b.kind === 'circle') {
    const f = vsub(a.at, b.center)
    const bb = vdot(f, a.dir)
    let disc = bb * bb - (vdot(f, f) - b.radius * b.radius)
    if (disc < 0) {
      if (disc < -1e-12 * (vdot(f, f) + b.radius * b.radius)) return []
      disc = 0
    }
    const q = Math.sqrt(disc)
    return [vadd(a.at, vmul(a.dir, -bb + q)), vadd(a.at, vmul(a.dir, -bb - q))]
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    const between = vsub(b.center, a.center)
    const dist = vlen(between)
    if (dist <= NEAR) return []
    const along = (a.radius * a.radius - b.radius * b.radius + dist * dist) / (2 * dist)
    let h2 = a.radius * a.radius - along * along
    if (h2 < 0) {
      if (h2 < -1e-12 * (a.radius * a.radius + b.radius * b.radius)) return []
      h2 = 0
    }
    const u = vmul(between, 1 / dist)
    const mid = vadd(a.center, vmul(u, along))
    const h = Math.sqrt(h2)
    return [vadd(mid, vmul(rightOf(u), h)), vsub(mid, vmul(rightOf(u), h))]
  }
  return []
}

/** Wraps an angle to (−π, π]. */
function wrapAngle(a: number): number {
  let x = a % TWO_PI
  if (x <= -Math.PI) x += TWO_PI
  if (x > Math.PI) x -= TWO_PI
  return x
}

/** How far a mitered corner may reach from the original corner, as a multiple
 *  of the distance moved: SVG's default `stroke-miterlimit`. */
const MITER_LIMIT = 4

/**
 * Where piece i ends and piece i + 1 starts. They are one point where the two
 * moved pieces meet; two where a join closes the gap between them, with the
 * join's arc when it is round (a bevel otherwise).
 */
type Join = { end: Vec, start: Vec, gap: boolean, arc?: { center: Vec, radius: number, sweep: number } }

/** Below this, in the shape's own units, two lengths are the same. */
function toleranceOf(ring: Piece[], d: number): number {
  let extent = Math.abs(d)
  for (const g of ring) extent = Math.max(extent, Math.abs(g.from.x), Math.abs(g.from.y), Math.abs(g.to.x), Math.abs(g.to.y))
  return 1e-9 * extent
}

/**
 * Each piece of a closed ring moved by `d`, outward positive, with its corners
 * joined. A corner on the inner side of its turn joins where the moved pieces
 * meet. On the outer side the moved pieces part, and join where their
 * extensions meet (a miter), unless that point lies more than `MITER_LIMIT`
 * times the distance moved from the corner, or the moved circles do not meet
 * at all: then the gap is closed by an arc of that distance about the corner
 * (`roundJoins`, exact) or by a straight bevel. An arc moved onto its own
 * centre collapses to that point, and its neighbours meet there.
 */
function offsetRing(ring: Piece[], d: number, roundJoins: boolean): { ring: Piece[] } | { unsupported: string } | { wouldInvert: string } {
  if (ring.length === 0) return { unsupported: 'the shape has no extent' }
  const area = ringArea(ring)
  if (!(Math.abs(area) > 1e-18)) return { unsupported: 'the shape encloses no area, so it has no inside' }
  const o = Math.sign(area)
  const tol = toleranceOf(ring, d)
  // Each piece's carrier, and where its own ends move to. `corner` is where the
  // piece before it ended: the centre of an arc collapsed between them.
  type Moved = { g: Piece, carrier: Carrier, from: Vec, to: Vec, corner: Vec }
  const kept: Moved[] = []
  let collapsedAt: Vec | undefined
  for (const g of ring) {
    if (g.kind === 'line') {
      const dir = unit(vsub(g.to, g.from))
      const shift = vmul(rightOf(dir), o * d)
      kept.push({ g, carrier: { kind: 'line', at: vadd(g.from, shift), dir }, from: vadd(g.from, shift), to: vadd(g.to, shift), corner: collapsedAt ?? g.from })
    } else {
      // Travelling counterclockwise about its center, an arc's outward side is
      // away from the center when the ring runs counterclockwise.
      const radius = g.radius + d * o * Math.sign(g.sweep)
      if (radius < -tol) return { wouldInvert: 'an arc\'s radius would be below 0' }
      if (radius <= tol) { collapsedAt = g.center; continue }
      const k = radius / g.radius
      kept.push({
        g, carrier: { kind: 'circle', center: g.center, radius },
        from: vadd(g.center, vmul(vsub(g.from, g.center), k)), to: vadd(g.center, vmul(vsub(g.to, g.center), k)),
        corner: collapsedAt ?? g.from
      })
    }
    collapsedAt = undefined
  }
  if (kept.length === 0) return { wouldInvert: 'the shape would shrink to a point' }
  if (collapsedAt !== undefined) kept[0].corner = collapsedAt
  // joins[i]: where piece i ends and piece i + 1 starts.
  const n = kept.length
  const joins: Join[] = []
  for (let i = 0; i < n; i++) {
    const a = kept[i], b = kept[(i + 1) % n]
    const t1 = tangentAt(a.g, true), t2 = tangentAt(b.g, false)
    const turn = vcross(t1, t2)
    if (Math.abs(turn) < 1e-9) {
      if (vdot(t1, t2) < 0) return { unsupported: 'the shape turns back on itself at a corner' }
      const mid = vmul(vadd(a.to, b.from), 0.5)
      joins.push({ end: mid, start: mid, gap: false })
      continue
    }
    const corner = b.corner
    let best: Vec | undefined
    for (const p of intersections(a.carrier, b.carrier)) {
      if (best === undefined || vlen(vsub(p, corner)) < vlen(vsub(best, corner))) best = p
    }
    const outer = Math.sign(turn) * o * Math.sign(d) > 0
    if (outer && (best === undefined || vlen(vsub(best, corner)) > MITER_LIMIT * Math.abs(d))) {
      if (!roundJoins) { joins.push({ end: a.to, start: b.from, gap: true }); continue }
      const angle = (p: Vec) => Math.atan2(p.y - corner.y, p.x - corner.x)
      const sweep = wrapAngle(angle(b.from) - angle(a.to))
      joins.push({ end: a.to, start: b.from, gap: true, arc: { center: corner, radius: Math.abs(d), sweep } })
      continue
    }
    if (best === undefined) return { wouldInvert: 'two moved pieces no longer meet' }
    joins.push({ end: best, start: best, gap: false })
  }
  const out: Piece[] = []
  for (let i = 0; i < n; i++) {
    const { g, carrier } = kept[i]
    const from = joins[(i + n - 1) % n].start, to = joins[i].end
    if (g.kind === 'line') {
      if (!(vdot(vsub(to, from), vsub(g.to, g.from)) > 0)) return { wouldInvert: 'an edge would reverse its direction' }
      out.push({ kind: 'line', from, to })
    } else {
      const c = carrier as { kind: 'circle', center: Vec, radius: number }
      const angle = (p: Vec) => Math.atan2(p.y - g.center.y, p.x - g.center.x)
      const sweep = g.sweep + wrapAngle(angle(to) - angle(g.to)) - wrapAngle(angle(from) - angle(g.from))
      if (!(Math.sign(sweep) === Math.sign(g.sweep))) return { wouldInvert: 'an arc would reverse its direction' }
      out.push({ kind: 'arc', from, to, center: g.center, radius: c.radius, sweep })
    }
    const j = joins[i]
    if (j.gap) {
      out.push(j.arc !== undefined
        ? { kind: 'arc', from: j.end, to: j.start, ...j.arc, join: true }
        : { kind: 'line', from: j.end, to: j.start, join: true })
    }
  }
  if (crossesItself(out, tol)) return { wouldInvert: 'the moved outline would cross itself' }
  return { ring: out }
}

/** Whether a point on a piece's carrier lies on the piece, ends included. */
function onPiece(g: Piece, p: Vec, tol: number): boolean {
  if (g.kind === 'line') {
    const v = vsub(g.to, g.from)
    const len = vlen(v)
    const t = vdot(vsub(p, g.from), v) / len
    return t >= -tol && t <= len + tol
  }
  const angle = (q: Vec) => Math.atan2(q.y - g.center.y, q.x - g.center.x)
  let t = (angle(p) - angle(g.from)) * Math.sign(g.sweep)
  t = ((t % TWO_PI) + TWO_PI) % TWO_PI
  const slack = tol / g.radius
  return t <= Math.abs(g.sweep) + slack || t >= TWO_PI - slack
}

function carrierOf(g: Piece): Carrier {
  return g.kind === 'line' ? { kind: 'line', at: g.from, dir: unit(vsub(g.to, g.from)) } : { kind: 'circle', center: g.center, radius: g.radius }
}

/** Whether two pieces touch or cross. */
function piecesMeet(a: Piece, b: Piece, tol: number): boolean {
  if (a.kind === 'line' && b.kind === 'line') {
    const dir = unit(vsub(a.to, a.from))
    if (Math.abs(vcross(dir, unit(vsub(b.to, b.from)))) < 1e-12) {
      // Parallel: they meet only on one line, where their spans overlap.
      if (Math.abs(vcross(dir, vsub(b.from, a.from))) > tol) return false
      const s0 = vdot(vsub(b.from, a.from), dir), s1 = vdot(vsub(b.to, a.from), dir)
      return Math.max(s0, s1) >= -tol && Math.min(s0, s1) <= vlen(vsub(a.to, a.from)) + tol
    }
  }
  return intersections(carrierOf(a), carrierOf(b)).some(p => onPiece(a, p, tol) && onPiece(b, p, tol))
}

/** Whether any two pieces of a ring that are not neighbours touch or cross. */
function crossesItself(ring: Piece[], tol: number): boolean {
  const n = ring.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (piecesMeet(ring[i], ring[j], tol)) return true
    }
  }
  return false
}
