// Time bounds on large plans, so that nothing quadratic creeps in. Each plan
// is at the size the renderer's reader admits (20,000 walls on a level), and
// each bound is several times what a linear pass takes on an ordinary
// machine, and far below what a quadratic one takes. Only the call is timed.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computePlanGeometry, type WallInput } from '../../src/index.ts'

function timed (walls: WallInput[]): { ms: number, result: ReturnType<typeof computePlanGeometry> } {
  const t = performance.now()
  const result = computePlanGeometry({ walls })
  return { ms: performance.now() - t, result }
}

test('20,000 walls in doubled pairs, each joined to its copy at both ends, within 15 s', () => {
  const walls: WallInput[] = []
  for (let i = 0; i < 10_000; i++) {
    const y = i * 2
    walls.push({ id: `a${i}`, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: `b${i}`, toEnd: 'start' }, { at: 'end', to: `b${i}`, toEnd: 'end' }] })
    walls.push({ id: `b${i}`, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1 })
  }
  const { ms, result } = timed(walls)
  assert.ok(ms < 15_000, `took ${Math.round(ms)} ms`)
  // Every copy leaves both its joints, so every wall is drawn free.
  assert.equal(result.notes.filter(n => n.code === 'same-direction').length, 20_000)
  assert.ok(result.walls.every(w => w.status === 'polygon' && w.rings.length === 1 && w.rings[0].points.length === 4))
})

test('a fan of 4,000 walls in one direction at one joint, within 15 s', () => {
  const walls: WallInput[] = []
  for (let i = 0; i < 4_000; i++) {
    walls.push({ id: `w${i}`, start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: i > 0 ? [{ at: 'start', to: 'w0', toEnd: 'start' }] : [] })
  }
  const { ms, result } = timed(walls)
  assert.ok(ms < 15_000, `took ${Math.round(ms)} ms`)
  assert.equal(result.notes.filter(n => n.code === 'same-direction').length, 3_999)
})

test('an ordinary grid of 20,200 walls, joined at every crossing, within 30 s', () => {
  // 100 × 100 cells of 3 m: each lattice point joins the ends of up to four walls.
  const N = 100
  const walls: WallInput[] = []
  const id = (dir: 'h' | 'v', i: number, j: number): string => `${dir}${i}_${j}`
  for (let j = 0; j <= N; j++) for (let i = 0; i < N; i++) walls.push({ id: id('h', i, j), start: [i * 3, j * 3], end: [i * 3 + 3, j * 3], leftWidth: 0.1, rightWidth: 0.1, connections: [] })
  for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) walls.push({ id: id('v', i, j), start: [i * 3, j * 3], end: [i * 3, j * 3 + 3], leftWidth: 0.1, rightWidth: 0.1, connections: [] })
  const byId = new Map(walls.map(w => [w.id, w as WallInput & { connections: Array<{ at: 'start' | 'end', to: string, toEnd: 'start' | 'end' }> }]))
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      const ends: Array<[string, 'start' | 'end']> = []
      if (i > 0) ends.push([id('h', i - 1, j), 'end'])
      if (i < N) ends.push([id('h', i, j), 'start'])
      if (j > 0) ends.push([id('v', i, j - 1), 'end'])
      if (j < N) ends.push([id('v', i, j), 'start'])
      for (let k = 1; k < ends.length; k++) byId.get(ends[k - 1][0])?.connections.push({ at: ends[k - 1][1], to: ends[k][0], toEnd: ends[k][1] })
    }
  }
  assert.equal(walls.length, 20_200)
  const { ms, result } = timed(walls)
  assert.ok(ms < 30_000, `took ${Math.round(ms)} ms`)
  assert.deepEqual(result.notes, [])
  assert.ok(result.walls.every(w => w.status === 'polygon' && w.rings.length === 1))
})
