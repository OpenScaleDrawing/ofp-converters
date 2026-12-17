// Staircases in the stair frame, OpenFloorPlan's segment model (OFP 17.1)
// followed literally: walk the segments bottom to top carrying the current
// edge, collect each segment's lines, then draw every line once. SimpleDraw
// has no multi-segment stair; `arrow: false` draws its look (a box with
// tread lines and no direction of travel).

import { runStair, type StairBuild } from '../drawing.ts'
import { add, cross, dist, dot, EPS, scale, sub } from '../geometry.ts'
import { optionalEnum, type Report, requireNumber, requireRecord, Unusable } from '../guard.ts'
import { type Paint, resolvePaint, strokeOf } from '../paint.ts'
import type { LinePrimitive, PolylinePrimitive, Primitive, StairDrawing, StairParams, SymbolPaint, Vec } from '../types.ts'
import { mergeLines, type Piece } from './merge.ts'
import { readSegments, type Segment, type TurnSegment } from './read.ts'

/** SimpleDraw's furniture pen. */
export const STAIR_WIDTH = 0.01
/** A flight or straight landing shorter than this is drawn as nothing. */
const SHORTEST = 1e-6
/** An exit width this close to a limit is set to it without a note. */
const SNAP = 1e-4
/** Interior pieces (tread lines past the bottom edge, winder lines) stop
 *  being collected once this many pieces are held. */
const MAX_PIECES = 20_000

const rotate = (a: Vec, angle: number): Vec => {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c }
}
const rightOf = (d: Vec): Vec => ({ x: d.y, y: -d.x })
const midpoint = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** The intersection of the line through p along u with the line through q
 *  along w; null when they are parallel. */
function meet (p: Vec, u: Vec, q: Vec, w: Vec): Vec | null {
  const den = cross(u, w)
  if (den === 0) return null
  return add(p, scale(u, cross(sub(q, p), w) / den))
}

/** One drawn segment, as the walk placed it. */
interface Placed {
  seg: Segment
  /** A flight or straight landing: bottom-left, bottom-right, top-right,
   *  top-left. A turn: inner corner, the entry edge's other end, the outer
   *  corner, the exit edge's other end. */
  corners: Vec[]
  /** Direction of travel leaving it. */
  d: Vec
  /** Its width leaving it (a turn's exit width, limited). */
  width: number
  /** A segment was drawn before it. */
  after: boolean
  /** The current edge's midpoint leaving it. */
  exit: Vec
}

interface Walk {
  placed: Placed[]
  /** The direction-of-travel line before vertices are deduplicated. */
  travel: Vec[]
}

function limitExitWidth (r: Report, seg: TurnSegment, entry: number): number {
  const c = Math.cos(seg.angle * Math.PI / 180)
  if (c < 1e-12) return seg.width
  const lo = entry * c
  const hi = entry / c
  const w = seg.width
  if (w < lo - SNAP - EPS || w > hi + SNAP + EPS) {
    const limit = w < lo ? lo : hi
    r.note('exit-width-clamped', `Segment ${seg.index}'s width ${w} m is outside ${lo} to ${hi} m for its turn, so ${limit} m is used.`)
    return limit
  }
  const dLo = Math.abs(w - lo)
  const dHi = Math.abs(w - hi)
  if (dLo <= SNAP + EPS || dHi <= SNAP + EPS) return dLo <= dHi ? lo : hi
  return w
}

function walk (segments: ReadonlyArray<Segment | null>, r: Report): Walk {
  let C: Vec = { x: 0, y: 0 }
  let d: Vec = { x: 0, y: 1 }
  let entry: number | null = null
  const placed: Placed[] = []
  const travel: Vec[] = [{ x: 0, y: 0 }]
  for (const seg of segments) {
    if (seg === null) continue
    const rt = rightOf(d)
    if (seg.type === 'straight') {
      if (!(seg.length >= SHORTEST)) continue
      const half = seg.width / 2
      const b0 = sub(C, scale(rt, half))
      const b1 = add(C, scale(rt, half))
      const up = scale(d, seg.length)
      const next = add(C, up)
      placed.push({ seg, corners: [b0, b1, add(b1, up), add(b0, up)], d, width: seg.width, after: placed.length > 0, exit: next })
      C = next
      entry = seg.width
      continue
    }
    const we = entry ?? seg.width
    const w = limitExitWidth(r, seg, we)
    const s = seg.left ? 1 : -1
    const inner = sub(C, scale(rt, s * we / 2))
    const p2 = add(C, scale(rt, s * we / 2))
    const d2 = rotate(d, s * seg.angle * Math.PI / 180)
    const r2 = rightOf(d2)
    const p4 = add(inner, scale(r2, s * w))
    // cross(d, d2) is sin(angle), at least sin 0.01°, so these meet.
    const p3 = meet(p2, d, p4, d2) as Vec
    const exit = midpoint(inner, p4)
    travel.push(meet(C, d, exit, d2) as Vec)
    placed.push({ seg, corners: [inner, p2, p3, p4], d: d2, width: w, after: placed.length > 0, exit })
    C = exit
    d = d2
    entry = w
  }
  travel.push(C)
  return { placed, travel }
}

/** Points with any within `tol` of its predecessor dropped, and, closed, a
 *  last point within `tol` of the first. */
function dedupe (points: readonly Vec[], tol: number, closed: boolean): Vec[] {
  const out: Vec[] = []
  for (const p of points) if (out.length === 0 || dist(p, out[out.length - 1]) > tol) out.push(p)
  if (closed) while (out.length > 1 && dist(out[out.length - 1], out[0]) <= tol) out.pop()
  return out
}

/** Whether p lies inside the polygon or within `tol` of its boundary. */
function inside (p: Vec, poly: readonly Vec[], tol: number): boolean {
  let odd = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]
    const b = poly[i]
    const ab = sub(b, a)
    const l = Math.hypot(ab.x, ab.y)
    if (l > 0) {
      const t = dot(sub(p, a), ab) / (l * l)
      if (t * l >= -tol && t * l <= l + tol && Math.abs(cross(ab, sub(p, a))) / l <= tol) return true
    }
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) odd = !odd
  }
  return odd
}

/** How far a ray from p along u runs before it leaves the polygon. */
function depthAlong (p: Vec, u: Vec, poly: readonly Vec[]): number {
  let far = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]
    const e = sub(poly[i], a)
    const den = cross(u, e)
    if (den === 0) continue
    const t = cross(sub(a, p), e) / den
    const q = cross(sub(a, p), u) / den
    if (q >= -1e-9 && q <= 1 + 1e-9 && t > far) far = t
  }
  return far
}

/** Where a ray from p along u first meets one of the edges, past `tol`. */
function rayEnd (p: Vec, u: Vec, edges: ReadonlyArray<[Vec, Vec]>, tol: number): Vec | null {
  let best = Infinity
  for (const [a, b] of edges) {
    const e = sub(b, a)
    if (Math.hypot(e.x, e.y) <= tol) continue
    const den = cross(u, e)
    if (den === 0) continue
    const t = cross(sub(a, p), e) / den
    const q = cross(sub(a, p), u) / den
    if (q >= -1e-9 && q <= 1 + 1e-9 && t > tol && t < best) best = t
  }
  return Number.isFinite(best) ? add(p, scale(u, best)) : null
}

/** The open arrowhead at the end of the travel line, sized from the last
 *  segment with an outline and shrunk until it fits inside it. */
function arrowhead (tip: Vec, last: Placed, outline: readonly Vec[], tol: number): Vec[] | null {
  const w = last.width
  const depth = last.seg.type === 'straight' ? last.seg.length : depthAlong(last.exit, scale(last.d, -1), outline)
  let h = Math.min(0.2, Math.max(Math.min(0.05, 0.5 * w), Math.min(0.25 * w, 0.5 * depth)), depth)
  const back = scale(last.d, -1)
  const side = rightOf(last.d)
  for (let tries = 0; tries <= 100; tries++) {
    if (!(h > tol)) return null
    const base = add(tip, scale(back, h))
    const left = sub(base, scale(side, h / 2))
    const right = add(base, scale(side, h / 2))
    if (inside(tip, outline, tol) && inside(left, outline, tol) && inside(right, outline, tol)) return [left, tip, right]
    h *= 0.95
  }
  return null
}

interface Collector { pieces: Piece[], interiorStopped: boolean }

function collect (c: Collector, a: Vec, b: Vec, tol: number, piece: Omit<Piece, 'a' | 'b' | 'order'>): void {
  if (dist(a, b) <= tol) return
  c.pieces.push({ a, b, ...piece, order: c.pieces.length })
}

function interiorRoom (c: Collector): boolean {
  if (c.pieces.length < MAX_PIECES) return true
  c.interiorStopped = true
  return false
}

/** The extent past which the walk's tolerance stops growing. */
const TOLERANCE_EXTENT = 1e6

/** Draws a walked staircase. */
export function stairPrimitives (segments: ReadonlyArray<Segment | null>, count: number, arrow: boolean, paint: Paint, r: Report): StairBuild {
  const { placed, travel: rawTravel } = walk(segments, r)
  if (placed.length === 0) {
    r.note('not-drawn', 'No segment of the staircase could be drawn, so nothing is drawn.')
    throw new Unusable('segments')
  }
  let largest = 1
  for (const p of placed) for (const q of p.corners) largest = Math.max(largest, Math.abs(q.x), Math.abs(q.y))
  for (const q of rawTravel) largest = Math.max(largest, Math.abs(q.x), Math.abs(q.y))
  // Points this close count as one. It grows with the walk's extent, so the
  // tolerance stays above double precision, up to 1e6 m (one segment's
  // length limit); past that it holds at 1 mm, so a walk of many long
  // segments does not swallow its own lines.
  const tol = EPS * Math.min(largest, TOLERANCE_EXTENT)

  const outlines: Array<Vec[] | null> = new Array<Vec[] | null>(count).fill(null)
  const c: Collector = { pieces: [], interiorStopped: false }
  let fit: { placed: Placed, outline: Vec[] } | null = null
  for (const p of placed) {
    const i = p.seg.index
    const outline = dedupe(p.corners, tol, true)
    const drawn = outline.length >= 3 ? outline : null
    outlines[i] = drawn
    if (drawn !== null) fit = { placed: p, outline: drawn }
    const edge = { part: 'outline' as const, segment: i, join: false, edge: true }
    if (p.seg.type === 'straight') {
      const [b0, b1, t1, t0] = p.corners
      collect(c, b0, b1, tol, edge)
      collect(c, b1, t1, tol, edge)
      collect(c, t1, t0, tol, edge)
      collect(c, t0, b0, tol, edge)
      const n = p.seg.risers
      if (p.seg.flight && n >= 2) {
        collect(c, b0, b1, tol, { part: 'tread', segment: i, join: p.after, edge: true })
        for (let k = 1; k <= n - 2 && interiorRoom(c); k++) {
          const up = scale(p.d, k * p.seg.length / (n - 1))
          collect(c, add(b0, up), add(b1, up), tol, { part: 'tread', segment: i, join: false, edge: false })
        }
      }
      continue
    }
    if (outline.length >= 2) {
      const edges = outline.length === 2 ? 1 : outline.length
      for (let k = 0; k < edges; k++) collect(c, outline[k], outline[(k + 1) % outline.length], tol, edge)
    }
    const k = p.seg.risers
    if (p.seg.winder && k >= 2) {
      const [inner, p2, p3, p4] = p.corners
      const s = p.seg.left ? 1 : -1
      const along = sub(p2, inner)
      const l = Math.hypot(along.x, along.y)
      if (l > 0) {
        const u0 = scale(along, 1 / l)
        const edges: Array<[Vec, Vec]> = [[p2, p3], [p3, p4]]
        for (let j = 1; j <= k - 1 && interiorRoom(c); j++) {
          const end = rayEnd(inner, rotate(u0, s * j * p.seg.angle * Math.PI / 180 / k), edges, tol)
          if (end !== null) collect(c, inner, end, tol, { part: 'tread', segment: i, join: false, edge: false })
        }
      }
    }
  }
  if (c.interiorStopped) r.capped(`tread and winder lines past ${MAX_PIECES} pieces left out`)

  const stroke = strokeOf(paint.stroke, paint.width, paint.dash)
  const lines = mergeLines(c.pieces, tol)
  const phase = (l: { edge: boolean }): number => l.edge ? 0 : 2
  lines.sort((p, q) => phase(p) - phase(q) || p.order - q.order || p.s - q.s)
  const travel = dedupe(rawTravel, tol, false)
  const head = arrow && fit !== null && travel.length >= 2 ? arrowhead(travel[travel.length - 1], fit.placed, fit.outline, tol) : null

  const primitives: Primitive[] = []
  let mark = 0
  const line = (l: typeof lines[number]): LinePrimitive => {
    const p: LinePrimitive = { kind: 'line', mark: mark++, part: l.part, stroke, from: l.a, to: l.b }
    if (l.segment !== undefined) p.segment = l.segment
    if (l.join) p.join = true
    return p
  }
  let k = 0
  for (; k < lines.length && lines[k].edge; k++) primitives.push(line(lines[k]))
  if (arrow && travel.length >= 2) {
    const m = mark++
    const shaft: PolylinePrimitive = { kind: 'polyline', mark: m, part: 'travel', stroke, points: travel, closed: false }
    primitives.push(shaft)
    if (head !== null) primitives.push({ kind: 'polyline', mark: m, part: 'travel', stroke, points: head, closed: false })
  }
  for (; k < lines.length; k++) primitives.push(line(lines[k]))
  if (primitives.length === 0) {
    // Every drawn segment was too small to leave a line.
    r.note('not-drawn', 'The staircase is too small to draw a line, so nothing is drawn.')
    throw new Unusable('segments')
  }
  return { primitives, outlines, travel: arrow && travel.length >= 2 ? travel : [] }
}

/** Draws a staircase from OpenFloorPlan's segment model, in the stair frame. */
export function drawStair (params: StairParams, paint?: SymbolPaint): StairDrawing {
  return runStair(report => {
    const x = requireRecord(report, params, 'The staircase')
    const width = requireNumber(report, x.width, 'width', { positive: true, length: true })
    if (!Array.isArray(x.segments)) {
      report.note('invalid-value', 'segments is not a list, so nothing is drawn.')
      throw new Unusable('segments')
    }
    const arrow = optionalEnum(report, x.arrow, 'arrow', [true, false], true)
    const p = resolvePaint(report, paint, STAIR_WIDTH)
    const segments = readSegments(report, x.segments, width, { zeroLength: true })
    return stairPrimitives(segments, segments.length, arrow, p, report)
  })
}

