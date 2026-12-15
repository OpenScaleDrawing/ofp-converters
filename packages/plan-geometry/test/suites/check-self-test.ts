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
  assert.ok(problems.some(p => /W0: left face end \(0, 0.2\), by the definition/.test(p)), problems.join('\n'))
})

test('the check rejects a wall dropped at a corner-only joint, though a note explains it', () => {
  const r = computePlanGeometry({ walls: hub })
  const dropped: PlanGeometry = {
    ...r,
    walls: [{ ...r.walls[0], status: 'dropped', rings: [], faceEnds: { left: 'none', right: 'none' } }, r.walls[1], r.walls[2]],
    notes: [{ code: 'wall-empty', wall: 'W0', message: 'dropped' }]
  }
  const problems = checkPlan(hub, joints, dropped)
  assert.ok(problems.some(p => /W0: dropped, though both its ends are joined|W0: dropped, but .* is inside its region/.test(p)), problems.join('\n'))
})

test('the check rejects a dropped wall whose face ends remain', () => {
  const r = computePlanGeometry({ walls: hub })
  const bad: PlanGeometry = { ...r, walls: [{ ...r.walls[0], status: 'dropped', rings: [] }, r.walls[1], r.walls[2]] }
  assert.ok(checkPlan(hub, joints, bad).some(p => /W0: dropped, but its left face has ends/.test(p)))
})

test('the check rejects a face end slid 1 cm along its face at a hub', () => {
  const r = computePlanGeometry({ walls: hub })
  const w0 = r.walls[0]
  const left = w0.faceEnds.left as readonly [V, V]
  const slid: PlanGeometry = { ...r, walls: [{ ...w0, faceEnds: { left: [[left[0][0] + 0.01, left[0][1]], left[1]], right: w0.faceEnds.right } }, r.walls[1], r.walls[2]] }
  const problems = checkPlan(hub, joints, slid)
  assert.ok(problems.some(p => /W0: left face end .* by the definition/.test(p)), problems.join('\n'))
})

test('the check rejects a shared piece flagged unshared, and an exposed piece flagged shared', () => {
  const r = computePlanGeometry({ walls: hub })
  const w0 = r.walls[0]
  const flip = (sharedWith: string | null): string | null => sharedWith === null ? 'W120' : null
  const bad: PlanGeometry = { ...r, walls: [{ ...w0, rings: w0.rings.map(g => ({ ...g, edges: g.edges.map(e => ({ ...e, sharedWith: flip(e.sharedWith) })) })) }, r.walls[1], r.walls[2]] }
  const problems = checkPlan(hub, joints, bad)
  assert.ok(problems.some(p => /is stroked, but lies on W240's boundary/.test(p)), problems.join('\n'))
  assert.ok(problems.some(p => /flagged W120 is not on its boundary/.test(p)), problems.join('\n'))
})
