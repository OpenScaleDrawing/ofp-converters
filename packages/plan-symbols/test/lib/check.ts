// Shared test helpers. Importing this turns on the strict non-finite mode, so
// a builder that produces NaN or Infinity throws (and the entry point reports
// internal-error) instead of having the primitive quietly dropped.

import assert from 'node:assert/strict'
import { setStrictFinite } from '../../src/drawing.ts'
import type { PartName, Primitive, StairDrawing, SymbolDrawing, Vec } from '../../src/index.ts'

setStrictFinite(true)

/** Fails on either safety-net code: the library failed, or produced a
 *  non-finite number. Every drawing a suite makes goes through this. */
export function noSafetyNet<T extends SymbolDrawing | StairDrawing> (d: T, label = 'drawing'): T {
  for (const n of d.notes) {
    assert.ok(n.code !== 'internal-error' && n.code !== 'non-finite-output', `${label}: ${n.code}: ${n.message}`)
  }
  return d
}

export function close (a: number, b: number, tol = 1e-6): boolean {
  return Math.abs(a - b) <= tol
}

export function assertClose (actual: number, expected: number, label: string, tol = 1e-6): void {
  assert.ok(close(actual, expected, tol), `${label}: ${actual} is not ${expected} (to ${tol})`)
}

export function samePoint (a: Vec, b: Vec, tol = 1e-6): boolean {
  return close(a.x, b.x, tol) && close(a.y, b.y, tol)
}

/** mulberry32: a small seeded generator, so random suites repeat. */
export function rng (seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Seg { a: Vec, b: Vec, p: Primitive }

/** Every straight piece of the given primitives: lines, and polyline edges. */
export function segmentsOf (primitives: readonly Primitive[]): Seg[] {
  const out: Seg[] = []
  for (const p of primitives) {
    if (p.kind === 'line') out.push({ a: p.from, b: p.to, p })
    if (p.kind === 'polyline') {
      for (let i = 0; i + 1 < p.points.length; i++) out.push({ a: p.points[i], b: p.points[i + 1], p })
      if (p.closed && p.points.length > 2) out.push({ a: p.points[p.points.length - 1], b: p.points[0], p })
    }
  }
  return out
}

export const byPart = (primitives: readonly Primitive[], ...parts: PartName[]): Primitive[] =>
  primitives.filter(p => parts.includes(p.part))

export type SegSpec = [[number, number], [number, number]]

/** Asserts the straight pieces equal the listed segments as a multiset,
 *  each undirected, to 1e-6. */
export function assertSegments (actual: readonly Seg[], expected: readonly SegSpec[], label: string): void {
  const left = actual.map(s => s)
  const missing: string[] = []
  for (const [[ax, ay], [bx, by]] of expected) {
    const a = { x: ax, y: ay }
    const b = { x: bx, y: by }
    const i = left.findIndex(s => (samePoint(s.a, a) && samePoint(s.b, b)) || (samePoint(s.a, b) && samePoint(s.b, a)))
    if (i < 0) missing.push(`(${ax}, ${ay})–(${bx}, ${by})`)
    else left.splice(i, 1)
  }
  const extra = left.map(s => `(${s.a.x.toFixed(6)}, ${s.a.y.toFixed(6)})–(${s.b.x.toFixed(6)}, ${s.b.y.toFixed(6)}) ${s.p.part}`)
  assert.ok(missing.length === 0 && extra.length === 0, `${label}: missing ${missing.join(', ') || 'none'}; unexpected ${extra.join(', ') || 'none'}`)
}

/** The corners of a closed polyline, as a set, to 1e-6. */
export function assertCorners (p: Primitive | undefined, corners: ReadonlyArray<[number, number]>, label: string): void {
  assert.ok(p !== undefined && p.kind === 'polyline' && p.closed, `${label}: not a closed polyline`)
  assert.equal(p.points.length, corners.length, `${label}: ${p.points.length} corners`)
  for (const [x, y] of corners) {
    assert.ok(p.points.some(q => samePoint(q, { x, y })), `${label}: no corner (${x}, ${y}) in ${JSON.stringify(p.points)}`)
  }
}

/** An arc by centre, radius and its two ends, closed end first. It runs the
 *  short way round from `from` to `to`; an arc of a half turn or more states
 *  its signed sweep in degrees (positive anticlockwise). */
export interface ArcSpec { center: [number, number], radius: number, from: [number, number], to: [number, number], sweepDeg?: number }

/** An arc primitive by centre, radius, its two ends and its sweep: the
 *  sweep's size and direction are checked, not just where it ends. */
export function assertArc (p: Primitive | undefined, spec: ArcSpec, label: string): void {
  assert.ok(p !== undefined && p.kind === 'arc', `${label}: not an arc`)
  assertClose(p.center.x, spec.center[0], `${label} centre x`)
  assertClose(p.center.y, spec.center[1], `${label} centre y`)
  assertClose(p.radius, spec.radius, `${label} radius`)
  const at = (a: number): Vec => ({ x: p.center.x + p.radius * Math.cos(a), y: p.center.y + p.radius * Math.sin(a) })
  const from = at(p.start)
  const to = at(p.start + p.sweep)
  assert.ok(samePoint(from, { x: spec.from[0], y: spec.from[1] }), `${label}: starts at (${from.x}, ${from.y})`)
  assert.ok(samePoint(to, { x: spec.to[0], y: spec.to[1] }), `${label}: ends at (${to.x}, ${to.y})`)
  let sweep: number
  // A stated sweep is exact. One worked out from the hand-worked ends carries
  // their error, up to 1e-6 m, which on a small arc is more than 1e-6 rad: so
  // it is compared to 1e-6 m along the arc, or 1e-6 rad on an arc over 1 m.
  let tol = 1e-6
  if (spec.sweepDeg !== undefined) {
    sweep = spec.sweepDeg * Math.PI / 180
  } else {
    assert.ok(spec.radius > 0, `${label}: an arc of radius 0 must state its sweep`)
    const a0 = Math.atan2(spec.from[1] - spec.center[1], spec.from[0] - spec.center[0])
    const a1 = Math.atan2(spec.to[1] - spec.center[1], spec.to[0] - spec.center[0])
    sweep = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))
    assert.ok(Math.abs(Math.abs(sweep) - Math.PI) > 1e-6, `${label}: a half turn must state its sweep`)
    tol = 1e-6 / Math.min(1, spec.radius)
  }
  assertClose(p.sweep, sweep, `${label} sweep`, tol)
}

export const beyond = (p: Primitive): boolean => p.kind !== 'text' && p.beyondOutline === true
export const flagged = (primitives: readonly Primitive[]): Primitive[] => primitives.filter(beyond)
