// Hand-computed joins. Each expected coordinate was worked by hand or by a
// separate throwaway calculation from the definition, never copied from the
// package's output.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type PlanGeometry, type WallInput } from '../../src/index.ts'
import { checkPlan, pointInRings, type JointSpec } from '../lib/check.ts'
import { edges, faceEnds, noteCodes, points, rings, wall } from '../lib/expect.ts'

type At = 'start' | 'end'
const j = (...ends: Array<[string, At]>): JointSpec => ({ ends: ends.map(([w, at]) => ({ wall: w, at })) })
const corner = (at: At, to: string, toEnd: At) => [{ at, to, toEnd }]

function clean (walls: WallInput[], joints: JointSpec[], r: PlanGeometry): void {
  assert.deepEqual(checkPlan(walls, joints, r), [])
}

test('L of unequal widths', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.2, connections: corner('end', 'B', 'start') },
    { id: 'B', start: [3, 0], end: [3, 2], leftWidth: 0.15, rightWidth: 0.05 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.2], [3.05, -0.2], [3, 0], [2.85, 0.1], [0, 0.1]]])
  rings(r, 'B', [[[3.05, -0.2], [3.05, 2], [2.85, 2], [2.85, 0.1], [3, 0]]])
  faceEnds(r, 'A', { left: [[0, 0.1], [2.85, 0.1]], right: [[0, -0.2], [3.05, -0.2]] })
  faceEnds(r, 'B', { left: [[2.85, 0.1], [2.85, 2]], right: [[3.05, -0.2], [3.05, 2]] })
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('L with one wall measured from its face: face ends at the facing pair\'s M', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [0, 3], leftWidth: 0.3, rightWidth: 0 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[-0.3, -0.1], [3, -0.1], [3, 0.1], [0, 0.1], [0, 0]]])
  rings(r, 'B', [[[-0.3, -0.1], [0, 0], [0, 3], [-0.3, 3]]])
  faceEnds(r, 'A', { left: [[0, 0.1], [3, 0.1]], right: [[-0.3, -0.1], [3, -0.1]] })
  // B's right face lies along the divider; it ends at M = (0, 0.1), not at P.
  faceEnds(r, 'B', { left: [[-0.3, -0.1], [-0.3, 3]], right: [[0, 0.1], [0, 3]] })
  edges(r, 'B', [
    [[-0.3, -0.1], [0, 0], 'A'], [[0, 0], [0, 0.1], 'A'], [[0, 0.1], [0, 3], null], [[0, 3], [-0.3, 3], null], [[-0.3, 3], [-0.3, -0.1], null]
  ])
  clean(walls, [j(['A', 'start'], ['B', 'start'])], r)
})

test('cross of four', () => {
  const w = (id: string, end: [number, number], width: number, next?: string): WallInput =>
    ({ id, start: [0, 0], end, leftWidth: width, rightWidth: width, connections: next ? corner('start', next, 'start') : [] })
  const walls = [w('E', [2, 0], 0.1, 'N'), w('N', [0, 2], 0.05, 'W'), w('W', [-2, 0], 0.1, 'S'), w('S', [0, -2], 0.05)]
  const r = computePlanGeometry({ walls })
  rings(r, 'E', [[[0, 0], [0.05, -0.1], [2, -0.1], [2, 0.1], [0.05, 0.1]]])
  rings(r, 'N', [[[0, 0], [0.05, 0.1], [0.05, 2], [-0.05, 2], [-0.05, 0.1]]])
  rings(r, 'W', [[[0, 0], [-0.05, 0.1], [-2, 0.1], [-2, -0.1], [-0.05, -0.1]]])
  rings(r, 'S', [[[0, 0], [-0.05, -0.1], [-0.05, -2], [0.05, -2], [0.05, -0.1]]])
  faceEnds(r, 'E', { left: [[0.05, 0.1], [2, 0.1]], right: [[0.05, -0.1], [2, -0.1]] })
  faceEnds(r, 'N', { left: [[-0.05, 0.1], [-0.05, 2]], right: [[0.05, 0.1], [0.05, 2]] })
  faceEnds(r, 'W', { left: [[-0.05, -0.1], [-2, -0.1]], right: [[-0.05, 0.1], [-2, 0.1]] })
  faceEnds(r, 'S', { left: [[0.05, -0.1], [0.05, -2]], right: [[-0.05, -0.1], [-0.05, -2]] })
  clean(walls, [j(['E', 'start'], ['N', 'start'], ['W', 'start'], ['S', 'start'])], r)
})

test('cross of four with the +y wall hidden: its neighbours keep their mitres, both V edges stroked', () => {
  const w = (id: string, end: [number, number], width: number, next?: string, filled = true): WallInput =>
    ({ id, start: [0, 0], end, leftWidth: width, rightWidth: width, filled, connections: next ? corner('start', next, 'start') : [] })
  const walls = [w('E', [2, 0], 0.1, 'N'), w('N', [0, 2], 0.05, 'W', false), w('W', [-2, 0], 0.1, 'S'), w('S', [0, -2], 0.05)]
  const r = computePlanGeometry({ walls })
  rings(r, 'E', [[[0, 0], [0.05, -0.1], [2, -0.1], [2, 0.1], [0.05, 0.1]]])
  edges(r, 'E', [
    [[0, 0], [0.05, -0.1], 'S'], [[0.05, -0.1], [2, -0.1], null], [[2, -0.1], [2, 0.1], null], [[2, 0.1], [0.05, 0.1], null], [[0.05, 0.1], [0, 0], null]
  ])
  edges(r, 'W', [
    [[0, 0], [-0.05, 0.1], null], [[-0.05, 0.1], [-2, 0.1], null], [[-2, 0.1], [-2, -0.1], null], [[-2, -0.1], [-0.05, -0.1], null], [[-0.05, -0.1], [0, 0], 'S']
  ])
  clean(walls, [j(['E', 'start'], ['N', 'start'], ['W', 'start'], ['S', 'start'])], r)
})

test('T into a wall with leftWidth 0 and rightWidth 0.3, from its right', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.3 },
    { id: 'B', start: [2, -2], end: [2, 0], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'A' }] }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.3], [4, -0.3], [4, 0], [0, 0]]])
  rings(r, 'B', [[[2.05, -2], [2.05, -0.3], [1.95, -0.3], [1.95, -2]]])
  edges(r, 'A', [
    [[0, -0.3], [1.95, -0.3], null], [[1.95, -0.3], [2.05, -0.3], 'B'], [[2.05, -0.3], [4, -0.3], null],
    [[4, -0.3], [4, 0], null], [[4, 0], [0, 0], null], [[0, 0], [0, -0.3], null]
  ])
  assert.deepEqual(checkPlan(walls, [], r, { tees: [{ wall: 'B', at: 'end', other: 'A' }] }), [])
})

test('collinear step: the faces step on the perpendicular, and only the step is stroked', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('end', 'B', 'start') },
    { id: 'B', start: [2, 0], end: [4, 0], leftWidth: 0.2, rightWidth: 0.05 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.1], [2, -0.1], [2, 0.1], [0, 0.1]]])
  rings(r, 'B', [[[2, -0.05], [4, -0.05], [4, 0.2], [2, 0.2]]])
  edges(r, 'A', [
    [[0, -0.1], [2, -0.1], null], [[2, -0.1], [2, -0.05], null], [[2, -0.05], [2, 0.1], 'B'], [[2, 0.1], [0, 0.1], null], [[0, 0.1], [0, -0.1], null]
  ])
  edges(r, 'B', [
    [[2, -0.05], [4, -0.05], null], [[4, -0.05], [4, 0.2], null], [[4, 0.2], [2, 0.2], null], [[2, 0.2], [2, 0.1], null], [[2, 0.1], [2, -0.05], 'A']
  ])
  faceEnds(r, 'A', { left: [[0, 0.1], [2, 0.1]], right: [[0, -0.1], [2, -0.1]] })
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('a 0.0001 m kink over 0.3 m with unequal widths steps', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [0.3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('end', 'B', 'start') },
    { id: 'B', start: [0.3, 0], end: [0.6, 0.0001], leftWidth: 0.15, rightWidth: 0.05 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.1], [0.300016667, -0.1], [0.299983333, 0.1], [0, 0.1]]], 1e-8)
  rings(r, 'B', [[[0.300008333, -0.05], [0.600016667, -0.049899997], [0.59995, 0.150099992], [0.299975, 0.15]]], 1e-8)
  // Only the overlap of the two end edges is shared; the step either side is stroked.
  edges(r, 'A', [
    [[0, -0.1], [0.300016667, -0.1], null], [[0.300016667, -0.1], [0.300008333, -0.05], null], [[0.300008333, -0.05], [0.299983333, 0.1], 'B'],
    [[0.299983333, 0.1], [0, 0.1], null], [[0, 0.1], [0, -0.1], null]
  ], 1e-8)
  edges(r, 'B', [
    [[0.300008333, -0.05], [0.600016667, -0.049899997], null], [[0.600016667, -0.049899997], [0.59995, 0.150099992], null],
    [[0.59995, 0.150099992], [0.299975, 0.15], null], [[0.299975, 0.15], [0.299983333, 0.1], null], [[0.299983333, 0.1], [0.300008333, -0.05], 'A']
  ], 1e-8)
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

// A from (-3, 0) to P, faces y = 0 and y = -0.3; B leaves P at alpha, 0.1/0.1.
function nearStraight (alpha: number): { walls: WallInput[], r: PlanGeometry } {
  const a = alpha * Math.PI / 180
  const walls: WallInput[] = [
    { id: 'A', start: [-3, 0], end: [0, 0], leftWidth: 0, rightWidth: 0.3, connections: corner('end', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [3 * Math.cos(a), 3 * Math.sin(a)], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  return { walls, r: computePlanGeometry({ walls }) }
}

/** A (faces y = 0 and y = -0.3) and B (0.1/0.1) share only B's end edge below P; the rest of each end edge is a stroked step. */
function steppedEdges (r: PlanGeometry, aStep: readonly [number, number], b: readonly [number, number], bFarR: readonly [number, number], bFarL: readonly [number, number]): void {
  const bLeft: [number, number] = [-b[0], -b[1]]
  edges(r, 'A', [[[-3, -0.3], aStep, null], [aStep, b, null], [b, [0, 0], 'B'], [[0, 0], [-3, 0], null], [[-3, 0], [-3, -0.3], null]], 1e-8)
  edges(r, 'B', [[b, bFarR, null], [bFarR, bFarL, null], [bFarL, bLeft, null], [bLeft, [0, 0], null], [[0, 0], b, 'A']], 1e-8)
}

test('near-collinear corner at 1° of straight steps', () => {
  const { walls, r } = nearStraight(1)
  rings(r, 'A', [[[-3, -0.3], [0.002618060, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.000872687, -0.1], [3.001288326, -0.047627550], [2.997797845, 0.152341989], [-0.000872687, 0.1]]], 1e-8)
  steppedEdges(r, [0.002618060, -0.3], [0.000872687, -0.1], [3.001288326, -0.047627550], [2.997797845, 0.152341989])
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('near-collinear corner at 0.02° of straight steps', () => {
  const { walls, r } = nearStraight(0.02)
  rings(r, 'A', [[[-3, -0.3], [0.000052360, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.000017453, -0.1], [3.000034724, -0.098952796], [2.999964911, 0.101047191], [-0.000017453, 0.1]]], 1e-8)
  steppedEdges(r, [0.000052360, -0.3], [0.000017453, -0.1], [3.000034724, -0.098952796], [2.999964911, 0.101047191])
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('3.5° of straight, with a mitre past the bevel distance, steps rather than bevels', () => {
  const { walls, r } = nearStraight(3.5)
  rings(r, 'A', [[[-3, -0.3], [0.009165829, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.003055276, -0.1], [3.000509249, 0.083332139], [2.988299541, 0.282959098], [-0.003055276, 0.1]]], 1e-8)
  steppedEdges(r, [0.009165829, -0.3], [0.003055276, -0.1], [3.000509249, 0.083332139], [2.988299541, 0.282959098])
  // A keeps its whole length: nothing beyond 3 m from P is cut away.
  assert.ok(pointInRings(wall(r, 'A').rings, [-2.99, -0.15]))
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('5° corner: convex side bevelled at 10 × thickness, concave side mitred', () => {
  const a = 5 * Math.PI / 180
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [4 * Math.cos(a), 4 * Math.sin(a)], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  // P lies on the straight line C–M (both dividers on the 2.5° line), so it is not a vertex.
  rings(r, 'A', [[[-1.997539276, -0.1], [4, -0.1], [4, 0.1], [2.290376555, 0.1], [0, 0], [-1.998096443, -0.087238775]]], 1e-8)
  points(wall(r, 'A').rings[0].points, [[-1.998096443, -0.087238775], [-1.997539276, -0.1], [4, -0.1], [4, 0.1], [2.290376555, 0.1]], 1e-8, 'A as output')
  rings(r, 'B', [[[-1.998096443, -0.087238775], [2.290376555, 0.1], [3.993494367, 0.249003501], [3.976063218, 0.448242441], [-1.998653610, -0.074477549]]], 1e-8)
  faceEnds(r, 'A', { left: [[2.290376555, 0.1], [4, 0.1]], right: [[-1.997539276, -0.1], [4, -0.1]] }, 1e-8)
  edges(r, 'A', [
    [[-1.998096443, -0.087238775], [-1.997539276, -0.1], null], [[-1.997539276, -0.1], [4, -0.1], null], [[4, -0.1], [4, 0.1], null],
    [[4, 0.1], [2.290376555, 0.1], null], [[2.290376555, 0.1], [-1.998096443, -0.087238775], 'B']
  ], 1e-8)
  // The two halves of the cut are each stroked.
  edges(r, 'B', [
    [[-1.998096443, -0.087238775], [2.290376555, 0.1], 'A'], [[2.290376555, 0.1], [3.993494367, 0.249003501], null],
    [[3.993494367, 0.249003501], [3.976063218, 0.448242441], null], [[3.976063218, 0.448242441], [-1.998653610, -0.074477549], null],
    [[-1.998653610, -0.074477549], [-1.998096443, -0.087238775], null]
  ], 1e-8)
  clean(walls, [j(['A', 'start'], ['B', 'start'])], r)
})

test('face-measured internal wall at a corner: the spike is gone and the other wall\'s end is stroked', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0, rightWidth: 0.3, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [0, 3], leftWidth: 0, rightWidth: 0.3 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.3], [3, -0.3], [3, 0], [0, 0]]])
  rings(r, 'B', [[[0.3, 0], [0.3, 3], [0, 3], [0, 0]]])
  faceEnds(r, 'A', { left: [[0.3, 0], [3, 0]], right: [[0, -0.3], [3, -0.3]] })
  faceEnds(r, 'B', { left: [[0, -0.3], [0, 3]], right: [[0.3, 0], [0.3, 3]] })
  edges(r, 'A', [
    [[0, -0.3], [3, -0.3], null], [[3, -0.3], [3, 0], null], [[3, 0], [0.3, 0], null], [[0.3, 0], [0, 0], 'B'], [[0, 0], [0, -0.3], null]
  ])
  edges(r, 'B', [[[0.3, 0], [0.3, 3], null], [[0.3, 3], [0, 3], null], [[0, 3], [0, 0], null], [[0, 0], [0.3, 0], 'A']])
  clean(walls, [j(['A', 'start'], ['B', 'start'])], r)
})

test('nib: a 0.2 m wall against a thicker one stays simple, its swallowed face has no ends', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [0.2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [0, 3], leftWidth: 0.25, rightWidth: 0.25 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[-0.25, -0.1], [0.2, -0.1], [0.2, 0.08]]])
  rings(r, 'B', [[[-0.25, -0.1], [0.25, 0.1], [0.25, 3], [-0.25, 3]]])
  faceEnds(r, 'A', { left: 'none', right: [[-0.25, -0.1], [0.2, -0.1]] })
  faceEnds(r, 'B', { left: [[-0.25, -0.1], [-0.25, 3]], right: [[0.25, 0.1], [0.25, 3]] })
  edges(r, 'A', [[[-0.25, -0.1], [0.2, -0.1], null], [[0.2, -0.1], [0.2, 0.08], null], [[0.2, 0.08], [-0.25, -0.1], 'B']])
  edges(r, 'B', [
    [[-0.25, -0.1], [0.2, 0.08], 'A'], [[0.2, 0.08], [0.25, 0.1], null], [[0.25, 0.1], [0.25, 3], null],
    [[0.25, 3], [-0.25, 3], null], [[-0.25, 3], [-0.25, -0.1], null]
  ])
  clean(walls, [j(['A', 'start'], ['B', 'start'])], r)
})

test('head to head: faces paired by geometry, not by name', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.2, connections: corner('end', 'B', 'end') },
    { id: 'B', start: [2, 2], end: [2, 0], leftWidth: 0.05, rightWidth: 0.15 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.2], [2.05, -0.2], [2, 0], [1.85, 0.1], [0, 0.1]]])
  rings(r, 'B', [[[1.85, 2], [1.85, 0.1], [2, 0], [2.05, -0.2], [2.05, 2]]])
  faceEnds(r, 'B', { left: [[2.05, 2], [2.05, -0.2]], right: [[1.85, 2], [1.85, 0.1]] })
  clean(walls, [j(['A', 'end'], ['B', 'end'])], r)
})

test('a short wall between two acute corners keeps a small triangle; its inner face has no ends', () => {
  const walls: WallInput[] = [
    { id: 'S', start: [0, 0], end: [0.1, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [...corner('start', 'A', 'start'), ...corner('end', 'B', 'start')] },
    { id: 'A', start: [0, 0], end: [Math.sqrt(3), 1], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'B', start: [0.1, 0], end: [0.1 - Math.sqrt(3), 1], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  // Mitres through P at slope 1/(2 + √3): the left face meets them at ±0.373205.
  rings(r, 'S', [[[-0.373205081, -0.1], [0.473205081, -0.1], [0.05, 0.013397460]]], 1e-8)
  faceEnds(r, 'S', { left: 'none', right: [[-0.373205081, -0.1], [0.473205081, -0.1]] }, 1e-8)
  clean(walls, [j(['S', 'start'], ['A', 'start']), j(['S', 'end'], ['B', 'start'])], r)
})

test('connected ends 0.003 m apart join at their mean', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [-2, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('end', 'B', 'start') },
    { id: 'B', start: [0.003, 0], end: [0.003, 2], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[-2, -0.1], [0.101425028, -0.1], [-0.098425028, 0.1], [-2, 0.1]]], 1e-8)
  rings(r, 'B', [[[0.101425028, -0.1], [0.102999972, 1.999925], [-0.096999972, 2.000075], [-0.098425028, 0.1]]], 1e-8)
  assert.deepEqual(noteCodes(r), ['end-moved:A', 'end-moved:B'])
})

test('a mean point off a thin wall\'s strip: the ends move to it and both walls keep their bodies', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.025, rightWidth: 0.025, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0.06], end: [0, 3], leftWidth: 0.15, rightWidth: 0.15 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[-0.15, 0.00649875], [2.999750012, -0.02499875], [3.000249988, 0.02499875], [0.15, 0.05350125]]], 1e-8)
  rings(r, 'B', [[[-0.15, 0.00649875], [0.15, 0.05350125], [0.15, 3], [-0.15, 3]]], 1e-8)
  assert.deepEqual(noteCodes(r), ['end-moved:A', 'end-moved:B'])
})

test('link limits', async t => {
  await t.test('corner ends further apart than the limit are not joined', () => {
    const r = computePlanGeometry({
      walls: [
        { id: 'A', start: [-2, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('end', 'B', 'start') },
        { id: 'B', start: [0.25, 0], end: [0.25, 2], leftWidth: 0.1, rightWidth: 0.1 }
      ]
    })
    rings(r, 'A', [[[-2, -0.1], [0, -0.1], [0, 0.1], [-2, 0.1]]])
    rings(r, 'B', [[[0.35, 0], [0.35, 2], [0.15, 2], [0.15, 0]]])
    assert.deepEqual(noteCodes(r), ['link-too-far:A'])
  })
  await t.test('a T end beyond the limit is not joined', () => {
    const r = computePlanGeometry({
      walls: [
        { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.2 },
        { id: 'B', start: [2, 2], end: [2, 0.5], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'A' }] }
      ]
    })
    rings(r, 'B', [[[1.95, 2], [1.95, 0.5], [2.05, 0.5], [2.05, 2]]])
    assert.deepEqual(noteCodes(r), ['link-too-far:B'])
  })
  await t.test('two zero-width walls 0.005 m apart are joined', () => {
    const r = computePlanGeometry({
      walls: [
        { id: 'A', start: [-1, 0], end: [0, 0], leftWidth: 0, rightWidth: 0, connections: corner('end', 'B', 'start') },
        { id: 'B', start: [0, 0.005], end: [0, 1], leftWidth: 0, rightWidth: 0 }
      ]
    })
    assert.equal(wall(r, 'A').status, 'line')
    assert.deepEqual(wall(r, 'A').lines, [[[-1, 0], [0, 0.0025]]])
    assert.deepEqual(wall(r, 'B').lines, [[[0, 0.0025], [0, 1]]])
    assert.deepEqual(noteCodes(r), ['zero-width-wall:A', 'zero-width-wall:B', 'end-moved:A', 'end-moved:B'])
  })
})

test('the notch: a wall continuing an external wall\'s line from the corner leaves the outer corner uncovered', () => {
  const walls: WallInput[] = [
    { id: 'S', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.3, connections: corner('start', 'W', 'start') },
    { id: 'W', start: [0, 0], end: [0, 4], leftWidth: 0.3, rightWidth: 0, connections: corner('start', 'G', 'start') },
    { id: 'G', start: [0, 0], end: [0, -3], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'S', [[[0, 0], [0.1, -0.3], [4, -0.3], [4, 0]]])
  rings(r, 'W', [[[0, 0], [0, 4], [-0.3, 4], [-0.3, 0]]])
  rings(r, 'G', [[[-0.1, 0], [-0.1, -3], [0.1, -3], [0.1, -0.3], [0, 0]]])
  // The uncovered 0.2 × 0.3 rectangle at the outer corner.
  for (const q of [[-0.2, -0.1], [-0.29, -0.29], [-0.11, -0.01]] as const) {
    for (const id of ['S', 'W', 'G']) assert.equal(pointInRings(wall(r, id).rings, q), false, `${id} covers (${q[0]}, ${q[1]})`)
  }
  edges(r, 'W', [
    [[0, 0], [0, 4], null], [[0, 4], [-0.3, 4], null], [[-0.3, 4], [-0.3, 0], null], [[-0.3, 0], [-0.1, 0], null], [[-0.1, 0], [0, 0], 'G']
  ])
  faceEnds(r, 'S', { left: [[0, 0], [4, 0]], right: [[0.1, -0.3], [4, -0.3]] })
  faceEnds(r, 'W', { left: [[-0.3, 0], [-0.3, 4]], right: [[0, 0], [0, 4]] })
  faceEnds(r, 'G', { left: [[0.1, -0.3], [0.1, -3]], right: [[-0.1, 0], [-0.1, -3]] })
  clean(walls, [j(['S', 'start'], ['W', 'start'], ['G', 'start'])], r)
})

test('a straight wall split at a junction, a third wall leaving it: the collinear divider is a ray', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'B', 'start') },
    { id: 'B', start: [0, 0], end: [0, 3], leftWidth: 0.05, rightWidth: 0.05, connections: corner('start', 'C', 'start') },
    { id: 'C', start: [0, 0], end: [-3, 0], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.1], [3, -0.1], [3, 0.1], [0.05, 0.1], [0, 0]]])
  rings(r, 'B', [[[0, 0], [0.05, 0.1], [0.05, 3], [-0.05, 3], [-0.05, 0.1]]])
  rings(r, 'C', [[[0, 0], [-0.05, 0.1], [-3, 0.1], [-3, -0.1], [0, -0.1]]])
  edges(r, 'A', [
    [[0, -0.1], [3, -0.1], null], [[3, -0.1], [3, 0.1], null], [[3, 0.1], [0.05, 0.1], null], [[0.05, 0.1], [0, 0], 'B'], [[0, 0], [0, -0.1], 'C']
  ])
  edges(r, 'B', [
    [[0, 0], [0.05, 0.1], 'A'], [[0.05, 0.1], [0.05, 3], null], [[0.05, 3], [-0.05, 3], null], [[-0.05, 3], [-0.05, 0.1], null], [[-0.05, 0.1], [0, 0], 'C']
  ])
  edges(r, 'C', [
    [[0, 0], [-0.05, 0.1], 'B'], [[-0.05, 0.1], [-3, 0.1], null], [[-3, 0.1], [-3, -0.1], null], [[-3, -0.1], [0, -0.1], null], [[0, -0.1], [0, 0], 'A']
  ])
  faceEnds(r, 'A', { left: [[0.05, 0.1], [3, 0.1]], right: [[0, -0.1], [3, -0.1]] })
  faceEnds(r, 'B', { left: [[-0.05, 0.1], [-0.05, 3]], right: [[0.05, 0.1], [0.05, 3]] })
  faceEnds(r, 'C', { left: [[0, -0.1], [-3, -0.1]], right: [[-0.05, 0.1], [-3, 0.1]] })
  clean(walls, [j(['A', 'start'], ['B', 'start'], ['C', 'start'])], r)
})

test('a zero-width wall from a thick wall\'s corner starts at its near face; each face ends at the pair it faces', () => {
  const walls: WallInput[] = [
    { id: 'W', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'Z', 'start') },
    { id: 'Z', start: [0, 0], end: [0, 2], leftWidth: 0, rightWidth: 0 }
  ]
  const r = computePlanGeometry({ walls })
  assert.deepEqual(wall(r, 'Z').lines, [[[0, 0.1], [0, 2]]])
  faceEnds(r, 'Z', { left: [[0, -0.1], [0, 2]], right: [[0, 0.1], [0, 2]] })
  rings(r, 'W', [[[0, -0.1], [3, -0.1], [3, 0.1], [0, 0.1]]])
})

test('a zero-width wall at an acute angle to a thicker one is dropped, with no face ends', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.5, rightWidth: 0.5 },
      { id: 'Z', start: [0, 0], end: [3, 0.3], leftWidth: 0, rightWidth: 0, connections: corner('start', 'A', 'start') }
    ]
  })
  assert.equal(wall(r, 'Z').status, 'dropped')
  faceEnds(r, 'Z', { left: 'none', right: 'none' })
  assert.deepEqual(noteCodes(r), ['zero-width-wall:Z', 'wall-empty:Z'])
})

test('a doubled wall, joined to its copy at both ends, is drawn as two free outlined walls', () => {
  for (const off of [0, 1e-8, 1e-6, 1e-3]) {
    const r = computePlanGeometry({
      walls: [
        { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [...corner('start', 'B', 'start'), ...corner('end', 'B', 'end')] },
        { id: 'B', start: [0, off], end: [4, 2 * off], leftWidth: 0.1, rightWidth: 0.1 }
      ]
    })
    rings(r, 'A', [[[0, -0.1], [4, -0.1], [4, 0.1], [0, 0.1]]])
    // B is free: its faces 0.1 either side of its own line, square at both ends.
    const l = Math.hypot(4, off)
    const nb: [number, number] = [-off / l * 0.1, 4 / l * 0.1]
    rings(r, 'B', [[[-nb[0], off - nb[1]], [4 - nb[0], 2 * off - nb[1]], [4 + nb[0], 2 * off + nb[1]], [nb[0], off + nb[1]]]], 1e-9)
    assert.ok(r.walls.every(w => w.rings[0].edges.every(e => e.sharedWith === null)), `offset ${off}: an edge is shared`)
    assert.deepEqual(noteCodes(r), ['same-direction:B', 'same-direction:B'], `offset ${off}`)
  }
})

test('far from the origin the geometry and flags are those of the same plan at the origin', () => {
  const a = 0.5 * Math.PI / 180
  const u: [number, number] = [Math.cos(a), Math.sin(a)]
  const n: [number, number] = [-u[1], u[0]]
  const at = (o: [number, number], t: number, s: number): [number, number] => [o[0] + u[0] * t + n[0] * s, o[1] + u[1] * t + n[1] * s]
  const plan = (o: [number, number]): { walls: WallInput[] } => ({
    walls: [
      { id: 'A', start: at(o, 0, 0), end: at(o, 4, 0), leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'B', start: at(o, 2, 0), end: at(o, 2, 2), leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'start', to: 'A' }] }
    ]
  })
  const near = computePlanGeometry(plan([0, 0]))
  // B's ring runs up its right face, across its far end, down its left face
  // and back along its end on A's face, which is shared: no line crosses the junction.
  assert.deepEqual(wall(near, 'B').rings[0].edges.map(e => e.sharedWith), [null, null, null, 'A'])
  for (const o of [[1e5, -3e5], [1e6, 7e5], [-1e6, 1e6]] as Array<[number, number]>) {
    const far = computePlanGeometry(plan(o))
    for (const id of ['A', 'B']) {
      const ne = wall(near, id).rings[0].edges
      const fe = wall(far, id).rings[0].edges
      assert.deepEqual(fe.map(e => e.sharedWith), ne.map(e => e.sharedWith), `${id} flags at ${o}`)
      points(fe.flatMap(e => [e.from, e.to]), ne.flatMap(e => [[e.from[0] + o[0], e.from[1] + o[1]], [e.to[0] + o[0], e.to[1] + o[1]]] as Array<[number, number]>), 1e-8, `${id} at ${o}`)
    }
  }
})

test('far from the origin a gap\'s sliver at a joint survives, as at the origin', () => {
  // Without plan-local coordinates, the 3-vertex sliver w3's gap leaves at
  // its joint with w4 is lost at (1e6, -1e6), and w4's edge along it is stroked.
  const walls: WallInput[] = [
    { id: 'w0', start: [2.433442558307323, -0.3980260631780126], end: [1.345824247539134, 2.5169359463247796], leftWidth: 0.2, rightWidth: 0.3, connections: corner('end', 'w1', 'start') },
    { id: 'w1', start: [1.345824247539134, 2.5169359463247796], end: [-1.8552584757968917, 0.8146913392031822], leftWidth: 0.1, rightWidth: 0, connections: corner('end', 'w2', 'start') },
    { id: 'w2', start: [-1.8552584757968917, 0.8146913392031822], end: [-1.6408547637313788, -1.7688663190990608], leftWidth: 0, rightWidth: 0.05, connections: corner('end', 'w3', 'start') },
    { id: 'w3', start: [-1.6408547637313788, -1.7688663190990608], end: [0.5000798713737516, -2.7948103743947854], leftWidth: 0.3, rightWidth: 0.29, connections: corner('end', 'w4', 'start') },
    { id: 'w4', start: [0.5000798713737516, -2.7948103743947854], end: [2.433442558307323, -0.3980260631780126], leftWidth: 0.21, rightWidth: 0.46, connections: corner('end', 'w0', 'start') },
    { id: 't', start: [1.8896334029232285, 1.0594549415733834], end: [0.37792668058464574, 0.21189098831467668], leftWidth: 0.25, rightWidth: 0.17, connections: [{ at: 'start', to: 'w0' }] }
  ]
  const gaps = [{ id: 'g1', wall: 'w1', centre: 2.521710991859436, width: 0.5336585760116577 }, { id: 'g3', wall: 'w3', centre: 2.204882461577654, width: 1.1280283451080322 }]
  const o: [number, number] = [1e6, -1e6]
  const near = computePlanGeometry({ walls, gaps })
  const far = computePlanGeometry({ walls: walls.map(w => ({ ...w, start: [w.start[0] + o[0], w.start[1] + o[1]], end: [w.end[0] + o[0], w.end[1] + o[1]] })), gaps })
  assert.equal(wall(near, 'w3').rings.length, 2)
  assert.equal(wall(near, 'w3').rings[1].points.length, 3)
  for (const w of near.walls) {
    const f = wall(far, w.id)
    assert.deepEqual(f.rings.map(r => r.edges.map(e => e.sharedWith)), w.rings.map(r => r.edges.map(e => e.sharedWith)), `${w.id} flags`)
    w.rings.forEach((r, i) => points(f.rings[i].points, r.points.map(p => [p[0] + o[0], p[1] + o[1]] as [number, number]), 1e-8, `${w.id} ring ${i}`))
  }
})

test('a joint an end leaves takes the mean of the ends that remain', () => {
  // B doubles A at both ends; at (4, 0) it shared a joint with C as well.
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.3, connections: [...corner('start', 'B', 'start'), ...corner('end', 'B', 'end'), ...corner('end', 'C', 'start')] },
    { id: 'B', start: [0, 0], end: [4, 0.001], leftWidth: 0, rightWidth: 0.3 },
    { id: 'C', start: [4, 0], end: [4, 3], leftWidth: 0, rightWidth: 0.3 }
  ]
  const r = computePlanGeometry({ walls })
  // A and C keep their own corner (4, 0); nothing moves.
  rings(r, 'A', [[[0, -0.3], [4.3, -0.3], [4, 0], [0, 0]]])
  rings(r, 'C', [[[4.3, -0.3], [4.3, 3], [4, 3], [4, 0]]])
  assert.deepEqual(noteCodes(r), ['same-direction:B', 'same-direction:B'])
})

test('a doubled wall whose other end is also doubled leaves both joints, each noted for what it doubles', () => {
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0], end: [5, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [...corner('start', 'B', 'start'), ...corner('end', 'B', 'end')] },
    { id: 'B', start: [0, 0], end: [5, 0], leftWidth: 0.05, rightWidth: 0.05 }
  ]
  const r = computePlanGeometry({ walls })
  rings(r, 'A', [[[0, -0.1], [5, -0.1], [5, 0.1], [0, 0.1]]])
  rings(r, 'B', [[[0, -0.05], [5, -0.05], [5, 0.05], [0, 0.05]]])
  // At the first joint B leaves A's direction; its other end, also on A, leaves because B doubles A.
  assert.deepEqual(r.notes.map(n => n.message), [
    'wall B: leaves a joint in the same direction as A; its end is left square',
    'wall B: doubles A; its other end is left square too'
  ])
})

test('an end that leaves one joint can move another into line at a second joint, which a second pass removes', () => {
  // The joint of A, B and X is at the mean of (0, 0.1), (0, 0.3) and (0, −0.1): (0, 0.1).
  // There A and B both run to (4, 0), so B leaves, and the joint moves to the
  // mean of A's and X's ends, (0, 0). That turns X, from (−3, −3), to 45°:
  // along Y, which it joins at (−3, −3), so Y leaves that joint in a second pass.
  const walls: WallInput[] = [
    { id: 'A', start: [0, 0.1], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [...corner('start', 'B', 'start'), ...corner('start', 'X', 'end')] },
    { id: 'B', start: [0, 0.3], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'X', start: [-3, -3], end: [0, -0.1], leftWidth: 0.1, rightWidth: 0.1, connections: corner('start', 'Y', 'start') },
    { id: 'Y', start: [-3, -3], end: [1, 1], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  assert.deepEqual(noteCodes(r), ['same-direction:B', 'same-direction:Y', 'end-moved:A', 'end-moved:X'])
  const h = 0.1 / Math.SQRT2
  // X arrives at (0, 0) heading north-east and A leaves east: a 45° corner.
  // X's faces are y = x ± 0.1√2, A's are y = ±0.1; they meet at (∓(0.1√2 − 0.1), ±0.1).
  const m = 0.1 * Math.SQRT2 - 0.1
  rings(r, 'A', [[[m, -0.1], [4, -0.1], [4, 0.1], [-m, 0.1], [0, 0]]], 1e-9)
  // X's start is free again: square across (−3, −3), its faces h either side in x and y.
  rings(r, 'X', [[[-3 + h, -3 - h], [m, -0.1], [0, 0], [-m, 0.1], [-3 - h, -3 + h]]], 1e-9)
  // Y and B are free walls, square at both ends.
  rings(r, 'Y', [[[-3 + h, -3 - h], [1 + h, 1 - h], [1 - h, 1 + h], [-3 - h, -3 + h]]], 1e-9)
  // B runs along (4, −0.3), so its left normal, scaled to its 0.1 width, is (0.3, 4) × 0.1 / |(4, −0.3)|.
  const l = Math.hypot(4, 0.3)
  const nb: [number, number] = [0.3 / l * 0.1, 4 / l * 0.1]
  rings(r, 'B', [[[-nb[0], 0.3 - nb[1]], [4 - nb[0], -nb[1]], [4 + nb[0], nb[1]], [nb[0], 0.3 + nb[1]]]], 1e-9)
})
