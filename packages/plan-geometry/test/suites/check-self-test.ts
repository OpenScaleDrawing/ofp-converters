// The independent check must reject wrong geometry, or its passes mean nothing.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type PlanGeometry, type WallGeometry, type WallInput } from '../../src/index.ts'
import { checkPlan, type JointSpec } from '../lib/check.ts'

type V = readonly [number, number]
const c = Math.cos(2 * Math.PI / 3) * 2
const s = Math.sin(2 * Math.PI / 3) * 2
const hub: WallInput[] = [
  { id: 'W0', start: [0, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'W120', toEnd: 'start' }] },
  { id: 'W120', start: [0, 0], end: [c, s], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'W240', toEnd: 'start' }] },
  { id: 'W240', start: [0, 0], end: [c, -s], leftWidth: 0.1, rightWidth: 0.1 }
]
const joints: JointSpec[] = [{ ends: [{ wall: 'W0', at: 'start' }, { wall: 'W120', at: 'start' }, { wall: 'W240', at: 'start' }] }]

function rot (p: V, k: number): V {
  const a = k * 2 * Math.PI / 3
  return [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)]
}

function fake (ringOf: (k: number) => V[]): PlanGeometry {
  const walls: WallGeometry[] = ['W0', 'W120', 'W240'].map((id, k) => ({
    id,
    status: 'polygon',
    rings: [{ points: ringOf(k), edges: [] }],
    lines: [],
    faceEnds: { left: 'none', right: 'none' }
  }))
  return { walls, gaps: [], notes: [] }
}

test('the check passes the computed 120° hub', () => {
  assert.deepEqual(checkPlan(hub, joints, computePlanGeometry({ walls: hub })), [])
})

test('the check rejects a straight M–M end at the 120° hub (a hole at the centre)', () => {
  const m = 0.1 / Math.sin(Math.PI / 3) * Math.cos(Math.PI / 3)
  const bad = fake(k => [rot([m, -0.1], k), rot([2, -0.1], k), rot([2, 0.1], k), rot([m, 0.1], k)])
  const problems = checkPlan(hub, joints, bad)
  assert.ok(problems.some(p => /polygon says outside, the definition inside/.test(p)), problems.join('\n'))
})

test('the check rejects square ends at the hub\'s point (overlap)', () => {
  const bad = fake(k => [rot([0, -0.1], k), rot([2, -0.1], k), rot([2, 0.1], k), rot([0, 0.1], k)])
  const problems = checkPlan(hub, joints, bad)
  assert.ok(problems.some(p => /inside 2 walls' polygons|outside its region|polygon says inside/.test(p)), problems.join('\n'))
})

test('the check rejects a wall that has lost its body (coverage)', () => {
  const m = 0.1 / Math.sin(Math.PI / 3) * Math.cos(Math.PI / 3)
  const bad = fake(k => k === 0
    ? [[0, 0], [m, -0.1], [0.5, -0.1], [0.5, 0.1], [m, 0.1]]
    : [[0, 0], rot([m, -0.1], k), rot([2, -0.1], k), rot([2, 0.1], k), rot([m, 0.1], k)])
  const problems = checkPlan(hub, joints, bad)
  assert.ok(problems.some(p => /is not covered/.test(p)), problems.join('\n'))
})

test('the check rejects a self-intersecting ring and a face end off its face', () => {
  const r = computePlanGeometry({ walls: hub })
  const bowtie: V[] = [[0, -0.1], [2, 0.1], [2, -0.1], [0, 0.1]]
  const w0 = r.walls[0]
  const broken: PlanGeometry = {
    ...r,
    walls: [{ ...w0, rings: [{ points: bowtie, edges: [] }], faceEnds: { left: [[0, 0.2], [2, 0.2]], right: w0.faceEnds.right } }, r.walls[1], r.walls[2]]
  }
  const problems = checkPlan(hub, joints, broken)
  assert.ok(problems.some(p => /edges \d+ and \d+ meet|area/.test(p)), problems.join('\n'))
  assert.ok(problems.some(p => /left face end .* off its face/.test(p)), problems.join('\n'))
})
