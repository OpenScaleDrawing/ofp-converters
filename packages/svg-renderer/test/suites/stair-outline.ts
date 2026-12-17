// Stair segment outlines (spec section 17.1), against outlines worked out by
// hand in the comments.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stairBox, stairOutlines } from '../../src/model/stair-outline.ts'
import { stairFootprint } from '../../src/plan-symbols.ts'
import { near } from '../lib/model.ts'

type Pts = ReadonlyArray<readonly number[]>

function sameOutline (actual: Pts | null, expected: Pts, what: string): void {
  assert.ok(actual, `${what}: no outline`)
  assert.equal(actual.length, expected.length, what)
  actual.forEach((p, i) => near(p, expected[i], `${what}, point ${i}`))
}

test('example 03\'s straight flight: 0.9 wide centred on [0.45, 0.2], 3.25 long, northwards', () => {
  const stair = { start: [0.45, 0.2], direction: 0, width: 0.9, segments: [{ type: 'flight', risers: 14, length: 3.25 }] }
  const [o] = stairOutlines(stair)
  sameOutline(o, [[0.9, 0.2], [0.9, 3.45], [0, 3.45], [0, 0.2]], 'flight')
  assert.deepEqual(stairBox(stair, true), { minX: 0, minY: 0.2, maxX: 0.9, maxY: 3.45 })
})

test('a flight, a right-turning landing and a flight', () => {
  // Flight 1: x −0.5 to 0.5, y 0 to 2. The landing turns right (to east)
  // about the right end of its entry edge, [0.5, 2]: its exit edge runs
  // north from there, 1 long, so it is the square x −0.5 to 0.5, y 2 to 3.
  // Flight 2 is centred on the exit edge's midpoint [0.5, 2.5], running east 3.
  const o = stairOutlines({
    start: [0, 0], direction: 0, width: 1,
    segments: [{ type: 'flight', risers: 10, length: 2 }, { type: 'landing', turn: 'right' }, { type: 'flight', risers: 12, length: 3 }]
  })
  sameOutline(o[0], [[0.5, 0], [0.5, 2], [-0.5, 2], [-0.5, 0]], 'flight 1')
  sameOutline(o[1], [[0.5, 2], [-0.5, 2], [-0.5, 3], [0.5, 3]], 'landing')
  sameOutline(o[2], [[0.5, 2], [3.5, 2], [3.5, 3], [0.5, 3]], 'flight 2')
})

test('a turn as the first segment starts from an edge as wide as the turn', () => {
  // Entry edge 1.2 wide centred on the origin; turning right to east about
  // [0.6, 0]; the exit edge runs north 1.2: a 1.2 square.
  const [o] = stairOutlines({ start: [0, 0], direction: 0, width: 0.9, segments: [{ type: 'winder', turn: 'right', risers: 3, width: 1.2 }] })
  sameOutline(o, [[0.6, 0], [-0.6, 0], [-0.6, 1.2], [0.6, 1.2]], 'winder')
})

test('a 45° left turn, and an exit width past the allowed range moved to its limit', () => {
  // After a 1 m flight north the entry edge is [−0.5, 1] to [0.5, 1]. Turning
  // left 45° about [−0.5, 1], the new direction is (−√½, √½), and the exit
  // edge runs from the inner corner towards the outer side, (√½, √½).
  // Exit 1.2: its outer end is [−0.5 + 1.2√½, 1 + 1.2√½]; the outer line in the
  // new direction (x + y = 0.5 + 2.4√½) meets x = 0.5 at y = 2.4√½.
  const k = Math.SQRT1_2
  const flight = { type: 'flight', risers: 4, length: 1, width: 1 }
  const [, turn] = stairOutlines({ start: [0, 0], direction: 0, width: 1, segments: [flight, { type: 'winder', turn: 'left', angle: 45, risers: 2, width: 1.2 }] })
  sameOutline(turn, [[-0.5, 1], [0.5, 1], [0.5, 2.4 * k], [-0.5 + 1.2 * k, 1 + 1.2 * k]], 'exit 1.2')
  // Exit 2 is past entry ÷ cos 45 = √2, so √2 is used: the outer end is
  // [0.5, 2], which is also where the outer lines meet.
  const [, clamped] = stairOutlines({ start: [0, 0], direction: 0, width: 1, segments: [flight, { type: 'winder', turn: 'left', angle: 45, risers: 2, width: 2 }] })
  sameOutline(clamped, [[-0.5, 1], [0.5, 1], [0.5, 2], [0.5, 2]], 'exit 2, moved to √2')
})

test('a stair with no usable start gives no outlines', () => {
  assert.deepEqual(stairOutlines({ start: 'x', direction: 0, width: 1, segments: [{ type: 'flight', risers: 2, length: 1 }] }), [null])
})

test('these outlines, the fallback\'s, match the stair symbol\'s footprint on these fixtures, placed and turned', () => {
  // Compared as each outline's distinct corners, to 1e-6 m: the symbol leaves out repeated vertices, and may start elsewhere.
  const corners = (o: Pts): string[] => [...new Set(o.map(p => p.map(x => x.toFixed(6)).join(',')))].sort()
  const fixtures = [
    { start: [0.45, 0.2], direction: 0, width: 0.9, segments: [{ type: 'flight', risers: 14, length: 3.25 }] },
    { start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 10, length: 2 }, { type: 'landing', turn: 'right' }, { type: 'flight', risers: 12, length: 3 }] },
    { start: [0, 0], direction: 0, width: 0.9, segments: [{ type: 'winder', turn: 'right', risers: 3, width: 1.2 }] },
    { start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 4, length: 1, width: 1 }, { type: 'winder', turn: 'left', angle: 45, risers: 2, width: 1.2 }] },
    { start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 4, length: 1, width: 1 }, { type: 'winder', turn: 'left', angle: 45, risers: 2, width: 2 }] },
    { start: [2, 1], direction: 90, width: 1, segments: [{ type: 'flight', risers: 7, length: 1.5 }, { type: 'landing', turn: 'left' }, { type: 'flight', risers: 7, length: 1.5 }] }
  ]
  for (const [i, f] of fixtures.entries()) {
    const own = stairOutlines(f).map(o => { assert.ok(o, `fixture ${i}`); return corners(o) })
    const symbol = stairFootprint(f, true)
    assert.ok(symbol, `fixture ${i}: no footprint`)
    assert.deepEqual(own, symbol.map(corners), `fixture ${i}`)
  }
})
