// Curves: a smooth stroke through a list of points. SimpleDraw stores the points and one
// `smoothing`, and works each span's tangents out from the circles through neighbouring
// points; OFP states them, as handles at each point. So forward, the handles are
// computed; backward, SimpleDraw draws its own curve through the points, which is
// reported where it is not the file's. A residue's `ids` name the points in order, a
// closed curve's first once.

import { add, cross, distance, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { roundLength } from '../../util/round.ts'
import { CURVE_HANDLE_TOLERANCE, CURVE_SAMPLES, LENGTH_EPSILON, POINT_SHARING } from '../constants.ts'
import { rebuildStroke, strokeStyle, wholeWidth } from './lines.ts'
import { inFront, widthOf } from './walls.ts'

// A curve is never drawn narrower than this (m).
const LEAST_WIDTH = 0.0001
// What the curve tool gives each side (m).
const TOOL_WIDTH = 0.005
const DEFAULT_SMOOTHING = 0.5
// A triple of points is in line below this, relative to its longest side squared.
const IN_LINE = 1e-12

// One span of a curve: a cubic Bézier.
export type Span = [Vec, Vec, Vec, Vec]

// ---- SimpleDraw's curve --------------------------------------------------------------

const smoothingOf = (v: Json | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_SMOOTHING)

// The circle through three points, or undefined where they are in line, two neighbours
// at one place included. Where the outer two are at one place, it is the circle with the
// line between the two places as its diameter.
function circle (a: Vec, b: Vec, c: Vec): { centre: Vec, radius: number } | undefined {
  const [ab, ac] = [sub(b, a), sub(c, a)]
  const longest = Math.max(distance(a, b), distance(b, c), distance(a, c))
  if (longest === 0) return undefined
  if (distance(a, c) <= LENGTH_EPSILON) return { centre: scale(add(a, b), 1 / 2), radius: distance(a, b) / 2 }
  const d = 2 * cross(ab, ac)
  if (Math.abs(d) < IN_LINE * longest * longest) return undefined
  const [b2, c2] = [ab[0] * ab[0] + ab[1] * ab[1], ac[0] * ac[0] + ac[1] * ac[1]]
  const from: Vec = [(ac[1] * b2 - ab[1] * c2) / d, (ab[0] * c2 - ac[0] * b2) / d]
  return { centre: add(a, from), radius: Math.hypot(...from) }
}

// The spans SimpleDraw draws through these points, a closed curve's first once.
export function spansThrough (knots: readonly Vec[], closed: boolean, smoothing: number): Span[] {
  const n = knots.length
  const at = (i: number): Vec => knots[(i + n) % n]
  const spans = Array.from({ length: closed ? n : n - 1 }, (_, i) => i)
  const k = 1 - smoothing
  if (k === 0 || (!closed && n === 2)) return spans.map(i => [at(i), at(i), at(i + 1), at(i + 1)])
  // The tangent at knot `i` for a span whose ends are `chord` apart.
  const tangents = knots.map((p, i): ((chord: number) => Vec) => {
    const pivot = closed ? i : Math.min(Math.max(i, 1), n - 2)
    const [a, b, c] = [at(pivot - 1), at(pivot), at(pivot + 1)]
    const round = circle(a, b, c)
    if (round === undefined) {
      const along = !closed && i === n - 1 ? sub(p, at(i - 1)) : sub(at(i + 1), p)
      const d = unit(along) ?? [0, 0]
      return chord => scale(d, chord * k)
    }
    const { centre, radius } = round
    const spoke = unit(sub(p, centre)) ?? [0, 0]
    const turned: Vec = cross(sub(b, a), sub(c, b)) < 0 ? [spoke[1], -spoke[0]] : [-spoke[1], spoke[0]]
    return chord => scale(turned, 4 * radius * Math.tan(Math.asin(Math.min(1, chord / (2 * radius))) / 2) * k)
  })
  return spans.map(i => {
    const [p, q] = [at(i), at(i + 1)]
    const chord = distance(p, q)
    return [p, add(p, scale(tangents[i](chord), 1 / 3)), sub(q, scale(tangents[(i + 1) % n](chord), 1 / 3)), q]
  })
}

// ---- OFP's curve ---------------------------------------------------------------------

const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')
const knotsOf = (core: JsonObject): { at: [number, number], in: Vec, out: Vec }[] =>
  (Array.isArray(core.points) ? core.points : []).filter(isJsonObject).filter(p => isPoint(p.at))
    .map(p => ({ at: p.at as [number, number], in: isPoint(p.in) ? p.in : [0, 0], out: isPoint(p.out) ? p.out : [0, 0] }))

// The points an OFP curve runs through.
export const curveKnots = (core: JsonObject): [number, number][] => knotsOf(core).map(p => [p.at[0], p.at[1]])

// The spans an OFP curve's points and handles state.
export function spansOf (core: JsonObject): Span[] {
  const knots = knotsOf(core)
  return knots.slice(0, core.closed === true ? undefined : -1).map((p, i) => {
    const q = knots[(i + 1) % knots.length]
    return [p.at, add(p.at, p.out), add(q.at, q.in), q.at]
  })
}

const pointOn = ([a, b, c, d]: Span, t: number): Vec => {
  const u = 1 - t
  const on = (k: 0 | 1): number => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]
  return [on(0), on(1)]
}

// The most straight pieces a span is taken as.
const MOST_PIECES = 1000

// A curve as straight pieces, no point of it further than `within` from them, and at
// least CURVE_SAMPLES to a span; a closed curve's first point once.
export function flattened (core: JsonObject, within: number): Vec[] {
  const spans = spansOf(core)
  const out: Vec[] = spans.flatMap(s => {
    const bend = Math.max(Math.hypot(s[0][0] - 2 * s[1][0] + s[2][0], s[0][1] - 2 * s[1][1] + s[2][1]), Math.hypot(s[1][0] - 2 * s[2][0] + s[3][0], s[1][1] - 2 * s[2][1] + s[3][1]))
    const n = Math.min(MOST_PIECES, Math.max(CURVE_SAMPLES, Math.ceil(Math.sqrt(0.75 * bend / within))))
    return Array.from({ length: n }, (_, k) => pointOn(s, k / n))
  })
  return core.closed === true || spans.length === 0 ? out : [...out, spans[spans.length - 1][3]]
}

// Points of an OFP curve whose bounding box is the curve's: its knots, and each span's
// turning points along each axis.
export function curveExtremes (core: JsonObject): Vec[] {
  return spansOf(core).flatMap(s => {
    const at = [0, 1]
    for (const k of [0, 1] as const) {
      // The derivative's roots: a t² + 2 b t + c.
      const [p, q, r] = [s[1][k] - s[0][k], s[2][k] - s[1][k], s[3][k] - s[2][k]]
      const [a, b, c] = [p - 2 * q + r, q - p, p]
      const disc = b * b - a * c
      if (a === 0) { if (b !== 0) at.push(-c / (2 * b)) } else if (disc >= 0) at.push((-b + Math.sqrt(disc)) / a, (-b - Math.sqrt(disc)) / a)
    }
    return at.filter(t => t >= 0 && t <= 1).map(t => pointOn(s, t))
  })
}

// ---- Forward --------------------------------------------------------------------------

export interface Knots { ids: string[], at: Vec[], closed: boolean }

// A curve's points as the app loads it, or undefined where one is not there.
export function knotsAt (curve: JsonObject, place: (id: string) => Vec | undefined): Knots | undefined {
  const ids = (Array.isArray(curve.points) ? curve.points : []).filter((p): p is string => typeof p === 'string')
  const closed = ids.length > 2 && ids[0] === ids[ids.length - 1]
  const once = closed ? ids.slice(0, -1) : ids
  const at = once.map(place)
  return at.length >= 2 && at.every(p => p !== undefined) ? { ids: once, at, closed } : undefined
}

// A curve all of whose points are at one place, which no core form can hold.
export const isPointCurve = (k: Knots): boolean => k.at.every(p => distance(p, k.at[0]) <= POINT_SHARING)

export const widthsDiffer = (curve: JsonObject): boolean => Math.abs(widthOf(curve.outsideWidth) - widthOf(curve.insideWidth)) > LENGTH_EPSILON
// The whole width a curve is drawn at.
export const curveWidth = (curve: JsonObject): number => Math.max(LEAST_WIDTH, wholeWidth(widthOf(curve.outsideWidth), widthOf(curve.insideWidth)))

export function forwardCurve (curve: JsonObject, knots: Knots): JsonObject {
  const core: JsonObject = { id: curve.id as string, kind: 'curve' }
  if (typeof curve.name === 'string') core.name = curve.name
  core.style = strokeStyle(curve, curveWidth(curve))!
  const points = knots.at.map((p): JsonObject => ({ at: [p[0], p[1]] }))
  const handle = (of: Vec, from: Vec): [number, number] | undefined => {
    const h: [number, number] = [roundLength(of[0] - from[0]), roundLength(of[1] - from[1])]
    return h[0] === 0 && h[1] === 0 ? undefined : h
  }
  spansThrough(knots.at, knots.closed, smoothingOf(curve.smoothing)).forEach(([p, out, into, q], i) => {
    const [o, n] = [handle(out, p), handle(into, q)]
    if (o !== undefined) points[i].out = o
    if (n !== undefined) points[(i + 1) % points.length].in = n
  })
  core.points = points
  if (knots.closed) core.closed = true
  return core
}

// ---- Backward -------------------------------------------------------------------------

// The `smoothing` an OFP curve comes back with: 1, straight, for one with no handles,
// but for an open curve of two points, which SimpleDraw draws straight whatever it says;
// none, the app's own, for any other, since no value gives back handles in general.
function smoothingFor (core: JsonObject): number | undefined {
  const knots = knotsOf(core)
  const bent = knots.some(p => [...p.in, ...p.out].some(v => v !== 0))
  return bent || (core.closed !== true && knots.length === 2) ? undefined : 1
}

// A curve as the curve tool writes one, through the points of these ids.
export function rebuildCurve (core: JsonObject, id: string, pointIds: readonly string[]): JsonObject {
  const style = isJsonObject(core.style) ? core.style : {}
  const width = widthOf(style.width)
  const side = width > 0 ? width / 2 : TOOL_WIDTH
  const curve: JsonObject = {
    id,
    type: 'curve',
    points: core.closed === true ? [...pointIds, pointIds[0]] : [...pointIds],
    draft: false,
    outsideWidth: side,
    insideWidth: side,
    displayLayer: inFront(core, 'shapes') ? 'front' : 'back'
  }
  rebuildStroke(curve, style)
  const smoothing = smoothingFor(core)
  if (smoothing !== undefined) curve.smoothing = smoothing
  if (typeof core.name === 'string') curve.name = core.name
  return curve
}

// Whether SimpleDraw draws an imported curve in another place than the file does: some
// sample of a span of one lies more than CURVE_HANDLE_TOLERANCE from the line through the
// samples of that span of the other. Where along the span a sample falls does not count.
export function drawnElsewhere (core: JsonObject): boolean {
  const theirs = spansOf(core)
  const ours = spansThrough(curveKnots(core), core.closed === true, smoothingFor(core) ?? DEFAULT_SMOOTHING)
  const samples = (s: Span): Vec[] => Array.from({ length: CURVE_SAMPLES + 1 }, (_, k) => pointOn(s, k / CURVE_SAMPLES))
  const far = (points: readonly Vec[], path: readonly Vec[]): boolean =>
    points.some(p => path.slice(1).every((q, k) => fromSegment(p, path[k], q) > CURVE_HANDLE_TOLERANCE))
  return theirs.some((s, i) => {
    const [a, b] = [samples(s), samples(ours[i])]
    return far(a, b) || far(b, a)
  })
}

function fromSegment (p: Vec, a: Vec, b: Vec): number {
  const d = sub(b, a)
  const l2 = d[0] * d[0] + d[1] * d[1]
  const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2))
  return distance(p, add(a, scale(d, t)))
}
