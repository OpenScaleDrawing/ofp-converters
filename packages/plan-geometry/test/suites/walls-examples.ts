// The spec's worked examples for walls, and one corner of OFP example 01.
// Every expected coordinate is worked by hand (DESIGN-NOTES.md, "Fixtures").

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type WallInput } from '../../src/index.ts'
import { checkPlan } from '../lib/check.ts'
import { edges, faceEnds, points, rings } from '../lib/expect.ts'

test('T-junction: B runs to A\'s near face, A is unchanged', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.2 },
    { id: 'B', start: [2, 2], end: [2, 0], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'A' }] }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.2], [4, -0.2], [4, 0.1], [0, 0.1]]])
  rings(r, 'B', [[[1.95, 2], [1.95, 0.1], [2.05, 0.1], [2.05, 2]]])
  // No line crosses B's end; A's top face is stroked either side of it.
  edges(r, 'A', [
    [[0, -0.2], [4, -0.2], null], [[4, -0.2], [4, 0.1], null], [[4, 0.1], [2.05, 0.1], null],
    [[2.05, 0.1], [1.95, 0.1], 'B'], [[1.95, 0.1], [0, 0.1], null], [[0, 0.1], [0, -0.2], null]
  ])
  edges(r, 'B', [
    [[1.95, 2], [1.95, 0.1], null], [[1.95, 0.1], [2.05, 0.1], 'A'], [[2.05, 0.1], [2.05, 2], null], [[2.05, 2], [1.95, 2], null]
  ])
  faceEnds(r, 'B', { left: [[2.05, 2], [2.05, 0.1]], right: [[1.95, 2], [1.95, 0.1]] })
  assert.deepEqual(r.notes, [])
  assert.deepEqual(checkPlan(walls, [], r, { tees: [{ wall: 'B', at: 'end', other: 'A' }] }), [])
})

test('three walls at 120°: mitred on the bisectors, meeting at the centre', () => {
  const c = Math.cos(2 * Math.PI / 3) * 2
  const s = Math.sin(2 * Math.PI / 3) * 2
  const walls: WallInput[] = [
    { id: 'W0', start: [0, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'W120', toEnd: 'start' }] },
    { id: 'W120', start: [0, 0], end: [c, s], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'W240', toEnd: 'start' }] },
    { id: 'W240', start: [0, 0], end: [c, -s], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  // M at 0.1 / sin 60° = 0.115470 from the centre on each bisector.
  rings(r, 'W0', [[[0.057735, -0.1], [2, -0.1], [2, 0.1], [0.057735, 0.1], [0, 0]]])
  // Each ring starts at the vertex least far along its wall; here, the joint's point.
  points(r.walls.map(w => w.rings[0].points[0]), [[0, 0], [0, 0], [0, 0]], 1e-12, 'first vertices')
  rings(r, 'W120', [[[0, 0], [0.057735, 0.1], [-0.913397, 1.782051], [-1.086603, 1.682051], [-0.115470, 0]]])
  rings(r, 'W240', [[[0, 0], [-0.115470, 0], [-1.086603, -1.682051], [-0.913397, -1.782051], [0.057735, -0.1]]])
  edges(r, 'W0', [
    [[0, 0], [0.057735, -0.1], 'W240'], [[0.057735, -0.1], [2, -0.1], null], [[2, -0.1], [2, 0.1], null],
    [[2, 0.1], [0.057735, 0.1], null], [[0.057735, 0.1], [0, 0], 'W120']
  ])
  // Each face ends at the M of the pair it faces.
  faceEnds(r, 'W0', { left: [[0.057735, 0.1], [2, 0.1]], right: [[0.057735, -0.1], [2, -0.1]] })
  faceEnds(r, 'W120', { left: [[-0.115470, 0], [-1.086603, 1.682051]], right: [[0.057735, 0.1], [-0.913397, 1.782051]] })
  faceEnds(r, 'W240', { left: [[0.057735, -0.1], [-0.913397, -1.782051]], right: [[-0.115470, 0], [-1.086603, -1.682051]] })
  assert.deepEqual(checkPlan(walls, [{ ends: [{ wall: 'W0', at: 'start' }, { wall: 'W120', at: 'start' }, { wall: 'W240', at: 'start' }] }], r), [])
})

test('OFP example 01: four face-measured walls, every inner corner on the bisector', () => {
  const ext = (id: string, start: [number, number], end: [number, number], next: string): WallInput =>
    ({ id, start, end, leftWidth: 0, rightWidth: 0.3, connections: [{ at: 'end', to: next, toEnd: 'start' }] })
  const walls = [
    ext('w-south', [0, 0], [4, 0], 'w-east'), ext('w-east', [4, 0], [4, 3], 'w-north'),
    ext('w-north', [4, 3], [0, 3], 'w-west'), ext('w-west', [0, 3], [0, 0], 'w-south')
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'w-south', [[[-0.3, -0.3], [4.3, -0.3], [4, 0], [0, 0]]])
  rings(r, 'w-east', [[[4.3, -0.3], [4.3, 3.3], [4, 3], [4, 0]]])
  rings(r, 'w-north', [[[4.3, 3.3], [-0.3, 3.3], [0, 3], [4, 3]]])
  rings(r, 'w-west', [[[-0.3, 3.3], [-0.3, -0.3], [0, 0], [0, 3]]])
  faceEnds(r, 'w-south', { left: [[0, 0], [4, 0]], right: [[-0.3, -0.3], [4.3, -0.3]] })
  edges(r, 'w-south', [
    [[-0.3, -0.3], [4.3, -0.3], null], [[4.3, -0.3], [4, 0], 'w-east'], [[4, 0], [0, 0], null], [[0, 0], [-0.3, -0.3], 'w-west']
  ])
  assert.deepEqual(r.notes, [])
  const corner = (a: string, b: string) => ({ ends: [{ wall: a, at: 'end' as const }, { wall: b, at: 'start' as const }] })
  assert.deepEqual(checkPlan(walls, [corner('w-south', 'w-east'), corner('w-east', 'w-north'), corner('w-north', 'w-west'), corner('w-west', 'w-south')], r), [])
})
