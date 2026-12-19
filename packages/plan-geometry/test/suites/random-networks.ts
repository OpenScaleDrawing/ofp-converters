// 1,000 seeded random networks. Each must not throw; every wall must be a
// simple counter-clockwise polygon of positive area, a line (zero width), or
// dropped with a note saying why (and the check rejects a drop the
// definition does not allow); and the independent check must find
// nothing at any joint: polygons agree with the definition at sample points,
// no two overlap, the reference line away from the ends is covered, and
// every face end lies on its face. A failing network is kept as a named
// fixture with a hand-worked answer; the generator is never narrowed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry } from '../../src/index.ts'
import { checkPlan } from '../lib/check.ts'
import { network } from '../lib/networks.ts'

const COUNT = 1000
const BATCH = 100

for (let from = 0; from < COUNT; from += BATCH) {
  test(`random networks ${from + 1}–${from + BATCH}`, () => {
    const failures: string[] = []
    for (let seed = from + 1; seed <= from + BATCH; seed++) {
      const net = network(seed)
      let result
      try {
        result = computePlanGeometry({ walls: net.walls, gaps: net.gaps })
      } catch (e) {
        failures.push(`${net.name}: threw ${(e as Error).message}`)
        continue
      }
      const problems: string[] = []
      for (const w of result.walls) {
        if (w.status !== 'polygon' && !result.notes.some(n => n.wall === w.id && (n.code === 'wall-empty' || n.code === 'zero-width-wall'))) {
          problems.push(`${w.id}: ${w.status} with no note saying why`)
        }
      }
      problems.push(...checkPlan(net.walls, net.joints, result, { seed, tees: net.tees, gaps: net.gaps }))
      if (problems.length > 0) failures.push(`${net.name}:\n    ${problems.slice(0, 6).join('\n    ')}`)
    }
    assert.deepEqual(failures, [], failures.join('\n'))
  })
}

test('the networks are the same on every run', () => {
  assert.deepEqual(network(7), network(7))
  const a = computePlanGeometry({ walls: network(7).walls, gaps: network(7).gaps })
  assert.deepEqual(computePlanGeometry({ walls: network(7).walls, gaps: network(7).gaps }), a)
})
