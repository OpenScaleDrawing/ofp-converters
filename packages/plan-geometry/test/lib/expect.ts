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

/** The wall's rings, each as the given vertex list. */
export function rings (r: PlanGeometry, id: string, expected: ReadonlyArray<readonly V[]>, tol = 1e-6): void {
  const w = wall(r, id)
  assert.equal(w.status, 'polygon', `${id} status`)
  assert.equal(w.rings.length, expected.length, `${id}: ${w.rings.length} rings, expected ${expected.length}: ${w.rings.map(x => show(x.points)).join(' | ')}`)
  w.rings.forEach((ring, i) => points(ring.points, expected[i], tol, `${id} ring ${i}`))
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
