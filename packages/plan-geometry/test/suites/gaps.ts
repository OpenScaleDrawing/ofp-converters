// Gaps and edge flags after gaps, with hand-computed answers.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type WallInput } from '../../src/index.ts'
import { edges, noteCodes, points, rings } from '../lib/expect.ts'

// The L of unequal widths: A's mitre with B runs through (3.05, -0.2), (3, 0), (2.85, 0.1).
const L = (bFilled = true): WallInput[] => [
  { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.2, connections: [{ at: 'end', to: 'B', toEnd: 'start' }] },
  { id: 'B', start: [3, 0], end: [3, 2], leftWidth: 0.15, rightWidth: 0.05, filled: bFilled }
]

test('a door gap reaching a joint: cut as given, noted, and B\'s mitre stroked where A no longer covers it', () => {
  const r = computePlanGeometry({ walls: L(), gaps: [{ id: 'd1', wall: 'A', centre: 2.5, width: 0.9 }] })
  // Kept: t <= 2.05, and t >= 2.95 below the mitre (which reaches t = 2.95 at s = 0.1/3).
  rings(r, 'A', [
    [[0, -0.2], [2.05, -0.2], [2.05, 0.1], [0, 0.1]],
    [[2.95, -0.2], [3.05, -0.2], [3, 0], [2.95, 0.033333333]]
  ])
  edges(r, 'A', [
    [[0, -0.2], [2.05, -0.2], null], [[2.05, -0.2], [2.05, 0.1], null], [[2.05, 0.1], [0, 0.1], null], [[0, 0.1], [0, -0.2], null],
    [[2.95, -0.2], [3.05, -0.2], null], [[3.05, -0.2], [3, 0], 'B'], [[3, 0], [2.95, 0.033333333], 'B'], [[2.95, 0.033333333], [2.95, -0.2], null]
  ])
  edges(r, 'B', [
    [[3.05, -0.2], [3.05, 2], null], [[3.05, 2], [2.85, 2], null], [[2.85, 2], [2.85, 0.1], null],
    [[2.85, 0.1], [2.95, 0.033333333], null], [[2.95, 0.033333333], [3, 0], 'A'], [[3, 0], [3.05, -0.2], 'A']
  ])
  assert.deepEqual(noteCodes(r), ['gap-into-join:A:d1'])
  assert.equal(r.gaps.length, 1)
  points([r.gaps[0].centre, r.gaps[0].direction], [[2.5, 0], [1, 0]], 1e-12, 'gap frame')
  assert.equal(r.gaps[0].leftWidth, 0.1)
  assert.equal(r.gaps[0].rightWidth, 0.2)
  // Face ends are the joined face's, not cut by the gap.
  assert.deepEqual(r.walls[0].faceEnds.right, [[0, -0.2], [3.05, -0.2]])
})

test('a door gap at a joint with a face-measured wall: A keeps a sliver, B\'s divider edge is stroked past it', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'B', toEnd: 'start' }] },
      { id: 'B', start: [0, 0], end: [0, 3], leftWidth: 0.3, rightWidth: 0 }
    ],
    gaps: [{ id: 'd', wall: 'A', centre: 0.3, width: 0.8 }]
  })
  // Gap from t = -0.1 to 0.7. A's start runs from (-0.3, -0.1) to P, reaching t = -0.1 at s = -1/30.
  rings(r, 'A', [[[-0.3, -0.1], [-0.1, -0.1], [-0.1, -0.033333333]], [[0.7, -0.1], [3, -0.1], [3, 0.1], [0.7, 0.1]]])
  edges(r, 'A', [
    [[-0.3, -0.1], [-0.1, -0.1], null], [[-0.1, -0.1], [-0.1, -0.033333333], null], [[-0.1, -0.033333333], [-0.3, -0.1], 'B'],
    [[0.7, -0.1], [3, -0.1], null], [[3, -0.1], [3, 0.1], null], [[3, 0.1], [0.7, 0.1], null], [[0.7, 0.1], [0.7, -0.1], null]
  ])
  // B's (0, 0)–(0, 0.1) piece, shared with A without the gap, is now stroked with the rest of that face.
  edges(r, 'B', [
    [[-0.3, -0.1], [-0.1, -0.033333333], 'A'], [[-0.1, -0.033333333], [0, 0], null], [[0, 0], [0, 3], null],
    [[0, 3], [-0.3, 3], null], [[-0.3, 3], [-0.3, -0.1], null]
  ])
  assert.deepEqual(noteCodes(r), ['gap-past-wall-end:A:d'])
})

test('a solid wall cornered to an open wall: the solid wall\'s mitre edges are stroked', () => {
  const r = computePlanGeometry({ walls: L(false) })
  edges(r, 'A', [
    [[0, -0.2], [3.05, -0.2], null], [[3.05, -0.2], [3, 0], null], [[3, 0], [2.85, 0.1], null], [[2.85, 0.1], [0, 0.1], null], [[0, 0.1], [0, -0.2], null]
  ])
  edges(r, 'B', [
    [[3.05, -0.2], [3.05, 2], null], [[3.05, 2], [2.85, 2], null], [[2.85, 2], [2.85, 0.1], null], [[2.85, 0.1], [3, 0], 'A'], [[3, 0], [3.05, -0.2], 'A']
  ])
})

const free: WallInput = { id: 'F', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1 }

test('overlapping gaps are cut as their union; each keeps its own frame', () => {
  const r = computePlanGeometry({ walls: [free], gaps: [{ id: 'g1', wall: 'F', centre: 0.5, width: 0.6 }, { id: 'g2', wall: 'F', centre: 0.9, width: 0.6 }] })
  rings(r, 'F', [[[0, -0.1], [0.2, -0.1], [0.2, 0.1], [0, 0.1]], [[1.2, -0.1], [3, -0.1], [3, 0.1], [1.2, 0.1]]])
  points(r.gaps.map(g => g.centre), [[0.5, 0], [0.9, 0]], 1e-12, 'gap centres')
  assert.deepEqual(r.notes, [])
})

test('a gap wholly inside another is cut as their union', () => {
  const r = computePlanGeometry({ walls: [free], gaps: [{ id: 'g1', wall: 'F', centre: 1, width: 1 }, { id: 'g2', wall: 'F', centre: 1, width: 0.2 }] })
  rings(r, 'F', [[[0, -0.1], [0.5, -0.1], [0.5, 0.1], [0, 0.1]], [[1.5, -0.1], [3, -0.1], [3, 0.1], [1.5, 0.1]]])
})

test('a gap past a wall end is cut as given and noted', () => {
  const r = computePlanGeometry({ walls: [free], gaps: [{ id: 'g', wall: 'F', centre: 2.9, width: 0.4 }] })
  rings(r, 'F', [[[0, -0.1], [2.7, -0.1], [2.7, 0.1], [0, 0.1]]])
  assert.deepEqual(noteCodes(r), ['gap-past-wall-end:F:g'])
})

test('a gap anchored on a moved start is placed from the start as given', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [-2, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'B', toEnd: 'start' }] },
      { id: 'B', start: [0, 0.004], end: [0, 2], leftWidth: 0.1, rightWidth: 0.1 }
    ],
    gaps: [{ id: 'g', wall: 'B', centre: 1, width: 0.5 }]
  })
  // B now runs from (0, 0.002) along y; the gap's centre stays at y = 0.004 + 1.
  points([r.gaps[0].centre], [[0, 1.004]], 1e-12, 'gap centre')
})

test('gaps that cannot be placed are noted and ignored', () => {
  const r = computePlanGeometry({
    walls: [free],
    gaps: [{ id: 'g1', wall: 'nope', centre: 1, width: 1 }, { id: 'g2', wall: 'F', centre: 1, width: 0 }, { id: 'g3', wall: 'F', centre: Number.NaN, width: 1 }]
  })
  assert.deepEqual(noteCodes(r), ['gap-wall-missing:nope:g1', 'gap-invalid:F:g2', 'gap-invalid:F:g3'])
  assert.deepEqual(r.gaps, [])
  rings(r, 'F', [[[0, -0.1], [3, -0.1], [3, 0.1], [0, 0.1]]])
})

test('a gap in a zero-width wall cuts its line', () => {
  const r = computePlanGeometry({ walls: [{ id: 'Z', start: [0, 0], end: [3, 0], leftWidth: 0, rightWidth: 0 }], gaps: [{ id: 'g', wall: 'Z', centre: 1, width: 1 }] })
  assert.deepEqual(r.walls[0].lines, [[[0, 0], [0.5, 0]], [[1.5, 0], [3, 0]]])
})
