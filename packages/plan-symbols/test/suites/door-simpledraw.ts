// The generic layer with no new setting given draws SimpleDraw's look. Each
// case is SimpleDraw's door (width 0.76, walls 0.05 and 0.05, top 2, its own
// defaults: hinged, 50 percent, hinged left, opening inward, arrows on) with
// one setting changed. The expected corners, arcs, dashes and arrow strokes
// are SimpleDraw's layout formulas evaluated for each case.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawDoor } from '../../src/index.ts'
import type { DoorParams, Primitive } from '../../src/index.ts'
import { assertSegments, byPart, noSafetyNet, samePoint, segmentsOf, type SegSpec } from '../lib/check.ts'

type P = [number, number]
interface Case {
  name: string
  settings: Partial<DoorParams>
  /** Each leaf's corners. */
  leaves: P[][]
  /** [cx, cy, radius, thetaStart, thetaLength]: the arc's lower angle and its extent. */
  arcs: number[][]
  /** [x0, y0, x1, y1] */
  dashes: number[][]
  /** Arrow strokes, [x0, y0, x1, y1]. */
  arrows: number[][]
}

const BASE: DoorParams = {
  width: 0.76, insideWidth: 0.05, outsideWidth: 0.05, kind: 'hinged', leaves: 1, percentOpen: 50,
  offset: 0, hinge: 'left', opening: 'inward', arrows: true
}

const CASES: Case[] = [
  {
    name: "SimpleDraw's defaults: one hinged leaf at 90\u00b0, hinged left, opening inward",
    settings: {  },
    leaves: [[[-0.38, -0.05], [-0.38, -0.81], [-0.35, -0.81], [-0.35, -0.05]]],
    arcs: [[-0.38, -0.05, 0.76, -1.570796327, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a pocket door, half open",
    settings: { kind: "pocket" },
    leaves: [[[-0.76, -0.05], [0, -0.05], [0, -0.02], [-0.76, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: [[0.05, -0.035, 0.33, -0.035], [0.33, -0.035, 0.3, -0.02], [0.33, -0.035, 0.3, -0.05]]
  },
  {
    name: "a barn door, half open",
    settings: { kind: "slidingFront" },
    leaves: [[[-0.76, -0.08], [0, -0.08], [0, -0.11], [-0.76, -0.11]]],
    arcs: [],
    dashes: [],
    arrows: [[0.05, -0.095, 0.33, -0.095], [0.33, -0.095, 0.3, -0.08], [0.33, -0.095, 0.3, -0.11]]
  },
  {
    name: "two sliding panels, half open",
    settings: { kind: "slidingInOpening", leaves: 2 },
    leaves: [[[-0.38, -0.02], [0, -0.02], [0, 0.01], [-0.38, 0.01]], [[-0.19, -0.05], [0.19, -0.05], [0.19, -0.02], [-0.19, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: [[0.24, -0.035, 0.33, -0.035], [0.33, -0.035, 0.3, -0.02], [0.33, -0.035, 0.3, -0.05]]
  },
  {
    name: "a two-leaf bifold, half open",
    settings: { kind: "bifold", leaves: 2 },
    leaves: [[[-0.38, -0.05], [-0.111299423, -0.318700577], [-0.09008622, -0.297487373], [-0.358786797, -0.028786797]], [[0.199827561, -0.05], [-0.068873016, -0.318700577], [-0.09008622, -0.297487373], [0.178614357, -0.028786797]]],
    arcs: [],
    dashes: [],
    arrows: []
  },
  {
    name: "a vertical sliding door with its overhead tracks, half open",
    settings: { kind: "verticalSliding" },
    leaves: [[[-0.38, -0.05], [0.38, -0.05], [0.38, -0.02], [-0.38, -0.02]]],
    arcs: [],
    dashes: [[-0.375, -0.05, -0.375, -2.05], [0.375, -0.05, 0.375, -2.05], [-0.38, -1.05, 0.38, -1.05]],
    arrows: []
  },
  {
    name: "a double hinged door",
    settings: { leaves: 2 },
    leaves: [[[0.38, -0.05], [0.38, -0.43], [0.35, -0.43], [0.35, -0.05]], [[-0.38, -0.05], [-0.38, -0.43], [-0.35, -0.43], [-0.35, -0.05]]],
    arcs: [[0.38, -0.05, 0.38, 3.141592654, 1.570796327], [-0.38, -0.05, 0.38, -1.570796327, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a double pocket door, half open",
    settings: { kind: "pocket", leaves: 2 },
    leaves: [[[-0.57, -0.05], [-0.19, -0.05], [-0.19, -0.02], [-0.57, -0.02]], [[0.19, -0.05], [0.57, -0.05], [0.57, -0.02], [0.19, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: [[-0.14, -0.035, -0.05, -0.035], [-0.05, -0.035, -0.08, -0.02], [-0.05, -0.035, -0.08, -0.05], [0.14, -0.035, 0.05, -0.035], [0.05, -0.035, 0.08, -0.05], [0.05, -0.035, 0.08, -0.02]]
  },
  {
    name: "a hinged leaf at 25 percent",
    settings: { percentOpen: 25 },
    leaves: [[[-0.38, -0.05], [0.157401154, -0.587401154], [0.178614357, -0.56618795], [-0.358786797, -0.028786797]]],
    arcs: [[-0.38, -0.05, 0.76, -0.785398163, 0.785398163]],
    dashes: [],
    arrows: []
  },
  {
    name: "a hinged leaf at 100 percent, flat on the face",
    settings: { percentOpen: 100 },
    leaves: [[[-0.38, -0.05], [-1.14, -0.05], [-1.14, -0.08], [-0.38, -0.08]]],
    arcs: [[-0.38, -0.05, 0.76, -3.141592654, 3.141592654]],
    dashes: [],
    arrows: []
  },
  {
    name: "a hinged leaf set back 0.02 m",
    settings: { offset: 0.02 },
    leaves: [[[-0.38, -0.03], [-0.38, -0.79], [-0.35, -0.79], [-0.35, -0.03]]],
    arcs: [[-0.38, -0.030000000000000002, 0.76, -1.570796327, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a set-back hinged leaf asked past 90\u00b0, held at 90\u00b0",
    settings: { offset: 0.02, percentOpen: 80 },
    leaves: [[[-0.38, -0.03], [-0.38, -0.79], [-0.35, -0.79], [-0.35, -0.03]]],
    arcs: [[-0.38, -0.030000000000000002, 0.76, -1.570796327, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a hinged leaf hinged right",
    settings: { hinge: "right" },
    leaves: [[[0.38, -0.05], [0.38, -0.81], [0.35, -0.81], [0.35, -0.05]]],
    arcs: [[0.38, -0.05, 0.76, 3.141592654, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a hinged leaf opening outward",
    settings: { opening: "outward" },
    leaves: [[[0.38, 0.05], [0.38, 0.81], [0.35, 0.81], [0.35, 0.05]]],
    arcs: [[0.38, 0.05, 0.76, 1.570796327, 1.570796327]],
    dashes: [],
    arrows: []
  },
  {
    name: "a pocket door with arrows off",
    settings: { kind: "pocket", arrows: false },
    leaves: [[[-0.76, -0.05], [0, -0.05], [0, -0.02], [-0.76, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: []
  },
  {
    name: "a pocket door at 30 percent, its arrow showing the way it opens",
    settings: { kind: "pocket", percentOpen: 30 },
    leaves: [[[-0.608, -0.05], [0.152, -0.05], [0.152, -0.02], [-0.608, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: [[-0.658, -0.035, -1.09, -0.035], [-1.09, -0.035, -1.06, -0.05], [-1.09, -0.035, -1.06, -0.02]]
  },
  {
    name: "three sliding panels at 40 percent",
    settings: { kind: "slidingInOpening", leaves: 3, percentOpen: 40 },
    leaves: [[[-0.38, 0.01], [-0.126666667, 0.01], [-0.126666667, 0.04], [-0.38, 0.04]], [[-0.228, -0.02], [0.025333333, -0.02], [0.025333333, 0.01], [-0.228, 0.01]], [[-0.076, -0.05], [0.177333333, -0.05], [0.177333333, -0.02], [-0.076, -0.02]]],
    arcs: [],
    dashes: [],
    arrows: [[-0.278, -0.005, -0.33, -0.005], [-0.33, -0.005, -0.3, -0.02], [-0.33, -0.005, -0.3, 0.01], [-0.126, -0.035, -0.33, -0.035], [-0.33, -0.035, -0.3, -0.05], [-0.33, -0.035, -0.3, -0.02]]
  },
  {
    name: "a four-leaf bifold at 60 percent",
    settings: { kind: "bifold", leaves: 4, percentOpen: 60 },
    leaves: [[[-0.38, -0.05], [-0.268320802, -0.203713229], [-0.244050292, -0.186079671], [-0.35572949, -0.032366442]], [[-0.108100584, -0.05], [-0.219779782, -0.203713229], [-0.244050292, -0.186079671], [-0.132371094, -0.032366442]], [[-0.108100584, -0.05], [0.003578613, -0.203713229], [0.027849123, -0.186079671], [-0.083830075, -0.032366442]], [[0.163798831, -0.05], [0.052119633, -0.203713229], [0.027849123, -0.186079671], [0.139528321, -0.032366442]]],
    arcs: [],
    dashes: [],
    arrows: []
  },
  {
    name: "a closed vertical sliding door: tracks, no raised edge",
    settings: { kind: "verticalSliding", percentOpen: 0 },
    leaves: [[[-0.38, -0.05], [0.38, -0.05], [0.38, -0.02], [-0.38, -0.02]]],
    arcs: [],
    dashes: [[-0.375, -0.05, -0.375, -2.05], [0.375, -0.05, 0.375, -2.05]],
    arrows: []
  },
  {
    name: "two closed sliding panels in a wall thinner than their stack, centred in it",
    settings: { kind: 'slidingInOpening', leaves: 2, percentOpen: 0, insideWidth: 0.01, outsideWidth: 0.01 },
    leaves: [[[-0.38, 0], [0, 0], [0, 0.03], [-0.38, 0.03]], [[0, -0.03], [0.38, -0.03], [0.38, 0], [0, 0]]],
    arcs: [],
    dashes: [],
    arrows: [[-0.05, -0.015, -0.33, -0.015], [-0.33, -0.015, -0.3, 0], [-0.33, -0.015, -0.3, -0.03]]
  }
]

const seg = (q: number[]): SegSpec => [[q[0], q[1]], [q[2], q[3]]]

function leafCorners (p: Primitive): P[] {
  assert.ok(p.kind === 'polyline' && p.closed)
  return p.points.map(q => [q.x, q.y])
}

for (const c of CASES) {
  test(c.name, () => {
    const d = noSafetyNet(drawDoor({ ...BASE, ...c.settings }), c.name)
    const leaves = byPart(d.primitives, 'leaf')
    assert.equal(leaves.length, c.leaves.length, 'leaf count')
    for (const expected of c.leaves) {
      const found = leaves.some(l => {
        const got = leafCorners(l)
        return got.length === expected.length && expected.every(e => got.some(g => samePoint({ x: g[0], y: g[1] }, { x: e[0], y: e[1] })))
      })
      assert.ok(found, `no leaf with corners ${JSON.stringify(expected)} in ${JSON.stringify(leaves.map(leafCorners))}`)
    }
    for (const l of leaves) assert.ok(l.kind === 'polyline' && l.fill !== undefined && l.stroke === undefined, 'a solid leaf is filled, not stroked')
    const arcs = byPart(d.primitives, 'swing')
    assert.equal(arcs.length, c.arcs.length, 'arc count')
    for (const [cx, cy, r, start, length] of c.arcs) {
      const found = arcs.some(a => a.kind === 'arc' && samePoint(a.center, { x: cx, y: cy }) && Math.abs(a.radius - r) < 1e-6 &&
        Math.abs(Math.min(a.start, a.start + a.sweep) - start) < 1e-6 && Math.abs(Math.abs(a.sweep) - length) < 1e-6)
      assert.ok(found, `no arc ${JSON.stringify([cx, cy, r, start, length])}`)
    }
    assertSegments(segmentsOf(byPart(d.primitives, 'track')), c.dashes.map(seg), 'dashes')
    assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), c.arrows.map(seg), 'arrows')
    assert.deepEqual(d.primitives.filter(p => !['leaf', 'swing', 'track', 'slideArrow'].includes(p.part)), [], 'nothing else')
  })
}

test("a doorway's dashed heads sit 0.02 m inside the faces (SimpleDraw put them half its pen inside), and none with no wall above", () => {
  const d = noSafetyNet(drawDoor({ ...BASE, kind: 'opening' }))
  assertSegments(segmentsOf(byPart(d.primitives, 'head')), [[[-0.38, 0.03], [0.38, 0.03]], [[-0.38, -0.03], [0.38, -0.03]]], 'heads')
  for (const p of d.primitives) assert.equal(p.kind !== 'text' && p.stroke?.dash, 'dashed')
  assert.deepEqual(noSafetyNet(drawDoor({ ...BASE, kind: 'arch', top: 2.4 })).primitives, [])
  assert.equal(noSafetyNet(drawDoor({ ...BASE, kind: 'arch' })).primitives.length, 2)
})

test('SimpleDraw strokes: swing arcs at the default 0.01 m width, solid; slide arrows at the interior width', () => {
  const d = noSafetyNet(drawDoor({ ...BASE, kind: 'pocket' }))
  for (const p of byPart(d.primitives, 'slideArrow')) assert.equal(p.kind !== 'text' && p.stroke?.width, 0.004)
  const s = noSafetyNet(drawDoor(BASE))
  for (const p of byPart(s.primitives, 'swing')) assert.deepEqual(p.kind !== 'text' && p.stroke, { color: '#000000', width: 0.01, dash: 'solid' })
})
