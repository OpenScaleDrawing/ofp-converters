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

test('near-collinear corner at 1° of straight steps', () => {
  const { walls, r } = nearStraight(1)
  rings(r, 'A', [[[-3, -0.3], [0.002618060, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.000872687, -0.1], [3.001288326, -0.047627550], [2.997797845, 0.152341989], [-0.000872687, 0.1]]], 1e-8)
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('near-collinear corner at 0.02° of straight steps', () => {
  const { walls, r } = nearStraight(0.02)
  rings(r, 'A', [[[-3, -0.3], [0.000052360, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.000017453, -0.1], [3.000034724, -0.098952796], [2.999964911, 0.101047191], [-0.000017453, 0.1]]], 1e-8)
  clean(walls, [j(['A', 'end'], ['B', 'start'])], r)
})

test('3.5° of straight, with a mitre past the bevel distance, steps rather than bevels', () => {
  const { walls, r } = nearStraight(3.5)
  rings(r, 'A', [[[-3, -0.3], [0.009165829, -0.3], [0, 0], [-3, 0]]], 1e-8)
  rings(r, 'B', [[[0.003055276, -0.1], [3.000509249, 0.083332139], [2.988299541, 0.282959098], [-0.003055276, 0.1]]], 1e-8)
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
  clean(walls, [j(['A', 'start'], ['B', 'start'], ['C', 'start'])], r)
})
