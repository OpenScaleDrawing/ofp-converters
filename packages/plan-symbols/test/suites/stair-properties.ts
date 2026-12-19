// Properties of seeded random staircases and of fixed hard cases. Within the
// stated ranges (turns of 1° or more, lengths and widths of 0.01 m or more)
// and for walks whose heading stays within 180°, decided from the inputs
// alone, no two lines coincide; every walk keeps the other properties, and
// swapping every turn reflects it in x = 0.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpStair, drawStair } from '../../src/index.ts'
import type { OfpStairSegment, StairDrawing, StairParams } from '../../src/index.ts'
import { noSafetyNet, rng } from '../lib/check.ts'
import {
  belowRangeWalk, inRangeWalk, inScope, mirrorWalk, reflectionProblems, stairProblems, type Walk
} from '../lib/stairs.ts'

const WALKS = 500

const F: OfpStairSegment = { type: 'flight', risers: 7, length: 1.5 }
const L: OfpStairSegment = { type: 'landing', turn: 'left' }
const R: OfpStairSegment = { type: 'landing', turn: 'right' }

function drawWalk (w: Walk): StairDrawing {
  return noSafetyNet(drawOfpStair(w), JSON.stringify(w))
}

/** Every property, the coincidence check and per-segment counts only in
 *  scope; and the reflection. */
function check (w: Walk, coincidence: boolean, draw: (w: Walk) => StairDrawing = drawWalk): string[] {
  const d = draw(w)
  const scope = inScope(w.segments)
  const out = stairProblems(w, d, { coincidence: coincidence && scope, perSegment: scope })
  out.push(...reflectionProblems(d, draw(mirrorWalk(w))).map(m => `reflection: ${m}`))
  return out
}

function assertWalk (w: Walk, label: string, draw?: (w: Walk) => StairDrawing): void {
  const problems = check(w, true, draw)
  assert.deepEqual(problems, [], `${label}: ${JSON.stringify(w)}`)
}

const FIXED: Array<[string, Walk, boolean]> = [
  ['the U stair', { width: 0.9, segments: [F, L, L, F] }, true],
  ['the right-handed U stair', { width: 0.9, segments: [F, R, R, F] }, true],
  ['a 45° landing clamped wide', { width: 0.9, segments: [F, { ...R, angle: 45, width: 1.5 }, F] }, true],
  ['a 45° landing clamped narrow', { width: 0.9, segments: [F, { ...R, angle: 45, width: 0.6 }, F] }, true],
  ['a right winder of 3 risers', { width: 0.9, segments: [F, { type: 'winder', turn: 'right', risers: 3 }, F] }, true],
  ['F L L F with the last flight 1.8 m wide (the travel line on its lines)', { width: 0.9, segments: [F, L, L, { ...F, width: 1.8 }] }, true],
  ['1° left winder of 200 risers', { width: 0.9, segments: [F, { type: 'winder', turn: 'left', risers: 200, angle: 1 }, F] }, true],
  ['1° right winder of 200 risers', { width: 0.9, segments: [F, { type: 'winder', turn: 'right', risers: 200, angle: 1 }, F] }, true],
  ['a flight and four left landings', { width: 0.9, segments: [F, L, L, L, L] }, false],
  ['a two-storey dog-leg', { width: 0.9, segments: [F, L, L, F, L, L, F] }, false],
  ['F L L R R R R F', { width: 0.9, segments: [F, L, L, R, R, R, R, F] }, false]
]

for (const [name, walk, scope] of FIXED) {
  test(`${name}: ${scope ? 'in' : 'out of'} the check's scope, and every property holds`, () => {
    assert.equal(inScope(walk.segments), scope)
    assertWalk(walk, name)
  })
}

test('1° winders of 1000 risers, left and right, through the generic layer', () => {
  const generic = (w: Walk): StairDrawing => noSafetyNet(drawStair(w as unknown as StairParams))
  for (const turn of ['left', 'right']) {
    const walk: Walk = { width: 0.9, segments: [F, { type: 'winder', turn, risers: 1000, angle: 1 }, F] }
    assertWalk(walk, `1000-riser ${turn} winder`, generic)
    const d = generic(walk)
    assert.equal(d.primitives.filter(p => p.kind === 'line' && p.segment === 1 && p.part === 'tread').length, 999)
  }
})

test(`${WALKS} seeded walks within the ranges: at least 450 in scope, and every property holds`, () => {
  const random = rng(7)
  let scoped = 0
  const failures: string[] = []
  for (let i = 0; i < WALKS; i++) {
    const w = inRangeWalk(random)
    if (inScope(w.segments)) scoped++
    const problems = check(w, true)
    if (problems.length > 0) failures.push(`walk ${i} ${JSON.stringify(w)}: ${problems.slice(0, 3).join('; ')}`)
  }
  assert.ok(scoped >= 450, `only ${scoped} of ${WALKS} walks in scope`)
  assert.deepEqual(failures.slice(0, 3), [])
})

test(`${WALKS} seeded walks below the ranges: every property but the coincidence check holds`, () => {
  const random = rng(8)
  const failures: string[] = []
  let empty = 0
  for (let i = 0; i < WALKS; i++) {
    const w = belowRangeWalk(random)
    const problems = check(w, false)
    if (drawWalk(w).primitives.length === 0) empty++
    if (problems.length > 0) failures.push(`walk ${i} ${JSON.stringify(w)}: ${problems.slice(0, 3).join('; ')}`)
  }
  assert.deepEqual(failures.slice(0, 3), [])
  assert.ok(empty > 0, 'no walk drew nothing, so that case went unchecked')
})

test('the check\'s scope is decided from the inputs: spread of the running total of turns, the start\'s 0 included', () => {
  assert.equal(inScope([F, L, L, F]), true)
  assert.equal(inScope([F, { ...L, angle: 45 }, R, R, F]), true)
  assert.equal(inScope([F, { ...L, angle: 45 }, R, R, { ...R, angle: 1 }]), false)
  assert.equal(inScope([F, L, L, { ...L, angle: 0.005 }]), false)
  assert.equal(inScope([F, L, L, { ...R, angle: 0.005 }]), true)
  assert.equal(inScope([F, L, L, { ...L, angle: 0 }]), false)
})
