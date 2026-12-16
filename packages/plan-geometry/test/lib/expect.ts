import assert from 'node:assert/strict'
import type { FaceEnds, PlanGeometry, RingEdge, WallGeometry } from '../../src/index.ts'

type V = readonly [number, number]

export function wall (r: PlanGeometry, id: string): WallGeometry {
  const w = r.walls.find(x => x.id === id)
  assert.ok(w, `no wall ${id}`)
  return w
}

function close (a: V, b: V, tol: number): boolean {
  return Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol
}

function show (ps: readonly V[]): string { return ps.map(p => `(${p[0]}, ${p[1]})`).join(' ') }

/** The points, in order, each within tol on both axes. */
export function points (actual: readonly V[], expected: readonly V[], tol = 1e-6, what = 'ring'): void {
  const ok = actual.length === expected.length && actual.every((p, i) => close(p, expected[i], tol))
  assert.ok(ok, `${what}:\n  got      ${show(actual)}\n  expected ${show(expected)}`)
}

/** Without coincident points and points on a straight run (within tol). */
function simplify (ps: readonly V[], tol: number): V[] {
  const out = ps.slice()
  for (let changed = true; changed && out.length >= 3;) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]
      const b = out[i]
      const c = out[(i + 1) % out.length]
      const l = Math.hypot(c[0] - a[0], c[1] - a[1])
      const off = l === 0 ? Math.hypot(b[0] - a[0], b[1] - a[1]) : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= tol || off <= tol) { out.splice(i, 1); changed = true; break }
    }
  }
  return out
}

/**
 * The same polygon: equal as cyclic counter-clockwise vertex lists, any
 * start, within tol. Only the expected list is cleaned; the actual one must
 * already be free of coincident and collinear points.
 */
function sameCycle (actual: readonly V[], expected: readonly V[], tol: number): boolean {
  const a = actual
  const e = simplify(expected, tol)
  if (a.length !== e.length) return false
  for (let k = 0; k < a.length; k++) if (e.every((p, i) => close(a[(i + k) % a.length], p, tol))) return true
  return false
}

/**
 * The wall's rings, in order, each the given polygon: compared as cyclic
 * counter-clockwise vertex lists, any start, after removing coincident and
 * collinear points.
 */
export function rings (r: PlanGeometry, id: string, expected: ReadonlyArray<readonly V[]>, tol = 1e-6): void {
  const w = wall(r, id)
  assert.equal(w.status, 'polygon', `${id} status`)
  assert.equal(w.rings.length, expected.length, `${id}: ${w.rings.length} rings, expected ${expected.length}: ${w.rings.map(x => show(x.points)).join(' | ')}`)
  w.rings.forEach((ring, i) => assert.equal(simplify(ring.points, 1e-9).length, ring.points.length, `${id} ring ${i} has coincident or collinear points: ${show(ring.points)}`))
  w.rings.forEach((ring, i) => assert.ok(sameCycle(ring.points, expected[i], tol), `${id} ring ${i}:\n  got      ${show(ring.points)}\n  expected ${show(expected[i])}`))
}

export function faceEnds (r: PlanGeometry, id: string, expected: { left: FaceEnds, right: FaceEnds }, tol = 1e-6): void {
  const w = wall(r, id)
  for (const face of ['left', 'right'] as const) {
    const got = w.faceEnds[face]
    const want = expected[face]
    if (want === 'none' || got === 'none') assert.equal(got, want, `${id} ${face} face ends`)
    else points(got, want, tol, `${id} ${face} face ends`)
  }
}

/** The pieces of the wall's boundary that are stroked (shared with nothing), in ring order. */
export function stroked (r: PlanGeometry, id: string): Array<[V, V]> {
  return wall(r, id).rings.flatMap(x => x.edges.filter(e => e.sharedWith === null).map(e => [e.from, e.to] as [V, V]))
}

export function shared (r: PlanGeometry, id: string): RingEdge[] {
  return wall(r, id).rings.flatMap(x => x.edges.filter(e => e.sharedWith !== null))
}

/** Edge pieces as given, in order: [from, to, sharedWith]. */
export function edges (r: PlanGeometry, id: string, expected: ReadonlyArray<readonly [V, V, string | null]>, tol = 1e-6): void {
  const got = wall(r, id).rings.flatMap(x => x.edges)
  const desc = (e: readonly [V, V, string | null]): string => `${show([e[0], e[1]])} ${e[2] ?? '-'}`
  const ok = got.length === expected.length && got.every((e, i) => close(e.from, expected[i][0], tol) && close(e.to, expected[i][1], tol) && e.sharedWith === expected[i][2])
  assert.ok(ok, `${id} edges:\n  got\n    ${got.map(e => desc([e.from, e.to, e.sharedWith])).join('\n    ')}\n  expected\n    ${expected.map(desc).join('\n    ')}`)
}

export function noteCodes (r: PlanGeometry): string[] {
  return r.notes.map(n => `${n.code}${n.wall ? ':' + n.wall : ''}${n.gap ? ':' + n.gap : ''}`)
}
