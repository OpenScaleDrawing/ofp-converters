// Degenerate input: never a throw, each outcome fixed and noted.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type PlanInput, type WallInput } from '../../src/index.ts'
import { noteCodes, rings, wall } from '../lib/expect.ts'

test('two walls leaving a joint in the same direction: the later one\'s end is left square', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'B', toEnd: 'start' }] },
      { id: 'B', start: [0, 0], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'C', toEnd: 'start' }] },
      { id: 'C', start: [0, 0], end: [0, 2], leftWidth: 0.1, rightWidth: 0.1 }
    ]
  })
  rings(r, 'A', [[[-0.1, -0.1], [2, -0.1], [2, 0.1], [0.1, 0.1]]])
  rings(r, 'B', [[[0, -0.1], [3, -0.1], [3, 0.1], [0, 0.1]]])
  assert.deepEqual(noteCodes(r), ['same-direction:B'])
})

test('a wall end with both a corner and a T: the corner is kept', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'B', start: [2, 0], end: [2, 2], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'start', to: 'A' }, { at: 'start', to: 'C', toEnd: 'start' }] },
      { id: 'C', start: [2, 0], end: [2, -2], leftWidth: 0.05, rightWidth: 0.05 }
    ]
  })
  rings(r, 'B', [[[2.05, 0], [2.05, 2], [1.95, 2], [1.95, 0]]])
  rings(r, 'C', [[[1.95, 0], [1.95, -2], [2.05, -2], [2.05, 0]]])
  rings(r, 'A', [[[0, -0.1], [4, -0.1], [4, 0.1], [0, 0.1]]])
  assert.deepEqual(noteCodes(r), ['connection-conflict:B'])
})

test('a T whose joining wall is parallel to the other wall: the end is left square', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'B', start: [-1, 0.05], end: [1, 0.05], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'A' }] }
    ]
  })
  rings(r, 'B', [[[-1, -0.05], [1, -0.05], [1, 0.15], [-1, 0.15]]])
  assert.deepEqual(noteCodes(r), ['t-parallel:B'])
})

test('a T whose joining wall runs toward the other wall: the end is left square', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.3, rightWidth: 0.3 },
      { id: 'B', start: [2, 0.2], end: [2, 0.5], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'A' }] }
    ]
  })
  rings(r, 'B', [[[2.1, 0.2], [2.1, 0.5], [1.9, 0.5], [1.9, 0.2]]])
  assert.deepEqual(noteCodes(r), ['t-toward-wall:B'])
})

test('a wall whose ends leave nothing is dropped and reported', () => {
  const r = computePlanGeometry({
    walls: [
      { id: 'W', start: [0, -1], end: [0, 1], leftWidth: 0.3, rightWidth: 0.3 },
      { id: 'S', start: [0, 0], end: [0.2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'W' }] }
    ]
  })
  assert.equal(wall(r, 'S').status, 'dropped')
  assert.deepEqual(wall(r, 'S').rings, [])
  assert.deepEqual(noteCodes(r), ['wall-empty:S'])
})

test('zero length, zero width, invalid and duplicate walls', () => {
  const walls: WallInput[] = [
    { id: 'Z', start: [1, 1], end: [1, 1], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'A', start: [0, 0], end: [2, 0], leftWidth: 0, rightWidth: 0, connections: [{ at: 'start', to: 'Z', toEnd: 'start' }] },
    { id: 'N', start: [Number.NaN, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'M', start: [0, 0], end: [1, 0], leftWidth: -0.1, rightWidth: 0.1 },
    { id: 'A', start: [0, 5], end: [2, 5], leftWidth: 0.1, rightWidth: 0.1 }
  ]
  const r = computePlanGeometry({ walls })
  assert.deepEqual(r.walls.map(w => w.status), ['dropped', 'line', 'dropped', 'dropped', 'dropped'])
  assert.deepEqual(r.walls[1].lines, [[[0, 0], [2, 0]]])
  assert.deepEqual(r.walls[1].faceEnds, { left: [[0, 0], [2, 0]], right: [[0, 0], [2, 0]] })
  assert.deepEqual(noteCodes(r), ['zero-length-wall:Z', 'zero-width-wall:A', 'invalid-wall:N', 'invalid-wall:M', 'duplicate-id:A'])
})

test('connections to a missing wall, a separator, itself; both ends of one wall at one joint', () => {
  const r = computePlanGeometry({
    separators: ['sep'],
    walls: [
      { id: 'A', start: [-1, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'nope', toEnd: 'end' }, { at: 'start', to: 'sep' }, { at: 'start', to: 'A', toEnd: 'end' }, { at: 'end', to: 'Q', toEnd: 'start' }] },
      { id: 'Q', start: [0, 0], end: [0.005, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'A', toEnd: 'end' }] }
    ]
  })
  rings(r, 'A', [[[-1, -0.1], [0, -0.1], [0, 0.1], [-1, 0.1]]])
  rings(r, 'Q', [[[0, -0.1], [0.005, -0.1], [0.005, 0.1], [0, 0.1]]])
  assert.deepEqual(noteCodes(r), ['connection-target-missing:A', 'connection-to-separator:A', 'connection-to-self:A', 'wall-twice-at-joint:Q'])
})

test('nothing of the declared types throws, and output is deterministic', () => {
  const odd: PlanInput[] = [
    { walls: [] },
    { walls: [{ id: 'A', start: [0, 0], end: [1e300, 1e300], leftWidth: 1e300, rightWidth: 0 }] },
    { walls: [{ id: 'A', start: [0, 0], end: [1, 0], leftWidth: Infinity, rightWidth: 0 }] },
    { walls: [{ id: 'A', start: [0, 0], end: [1e-10, 0], leftWidth: 0.1, rightWidth: 0.1 }] },
    {
      walls: [
        { id: 'A', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'B', toEnd: 'end' }, { at: 'end', to: 'B', toEnd: 'start' }] },
        { id: 'B', start: [1, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 }
      ]
    },
    { walls: [{ id: 'A', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1 }], gaps: [{ id: 'g', wall: 'A', centre: 0.5, width: 1e9 }] }
  ]
  for (const input of odd) {
    const a = computePlanGeometry(input)
    assert.deepEqual(computePlanGeometry(input), a)
  }
})
