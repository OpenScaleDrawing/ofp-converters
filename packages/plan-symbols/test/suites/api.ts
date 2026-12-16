// The public API at run time: the names exported, the data constants, and the
// placeholder behaviour of functions whose bodies are not written yet.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as api from '../../src/index.ts'
import { all } from '../api-types.ts'

const EXPORTS = [
  'DASH_PATTERNS',
  'NOTE_CODES',
  'drawDoor',
  'drawOfpOpening',
  'drawOfpStair',
  'drawStair',
  'drawWindow',
  'drawingBounds',
  'writeSvgDocument',
  'writeSvgFragment'
]

test('the entry exports exactly the public names', () => {
  assert.deepEqual(Object.keys(api).sort(), EXPORTS)
})

test('NOTE_CODES lists every note code once, and nothing else', () => {
  assert.equal(new Set(api.NOTE_CODES).size, api.NOTE_CODES.length)
  assert.deepEqual([...api.NOTE_CODES].sort(), Object.keys(all).sort())
})

test('DASH_PATTERNS is the OpenFloorPlan dash table', () => {
  assert.deepEqual(api.DASH_PATTERNS, {
    solid: [],
    dotted: [1, 2],
    dashed: [4, 3],
    longDash: [8, 4],
    dashDot: [6, 3, 1, 3],
    dashDotDot: [6, 3, 1, 3, 1, 3],
    sparseDotted: [1, 5],
    longDashShortDash: [8, 3, 2, 3]
  })
})

test('the data constants cannot be changed by a caller', () => {
  assert.ok(Object.isFrozen(api.NOTE_CODES))
  assert.ok(Object.isFrozen(api.DASH_PATTERNS))
  for (const pattern of Object.values(api.DASH_PATTERNS)) assert.ok(Object.isFrozen(pattern))
})

const placeholderDrawings: Array<[string, () => api.SymbolDrawing]> = [
  ['drawOfpOpening', () => api.drawOfpOpening({ kind: 'door', width: 0.8, wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 }, sillHeight: 0, cutHeight: 1.2 })],
  ['drawDoor', () => api.drawDoor({ width: 0.8, insideWidth: 0.05, outsideWidth: 0.05, kind: 'hinged', leaves: 1, percentOpen: 50, offset: 0, hinge: 'left', opening: 'inward', arrows: true })],
  ['drawWindow', () => api.drawWindow({ width: 1.2, segments: 2 })],
  ['drawOfpStair', () => api.drawOfpStair({ width: 1, segments: [{ type: 'flight', risers: 10, length: 2.5 }] })],
  ['drawStair', () => api.drawStair({ width: 1, segments: [{ type: 'flight', risers: 10, length: 2.5 }] })]
]

for (const [name, draw] of placeholderDrawings) {
  test(`${name} is a placeholder: an empty drawing with one internal-error note`, () => {
    const d = draw()
    assert.deepEqual(d.primitives, [])
    assert.equal(d.bounds, null)
    assert.deepEqual(d.notes, [{ code: 'internal-error', message: 'not implemented' }])
  })
}

test('drawStair and drawOfpStair placeholders have no outlines and no travel line', () => {
  for (const d of [api.drawStair({ width: 1, segments: [] }), api.drawOfpStair({ width: 1, segments: [] })]) {
    assert.deepEqual(d.outlines, [])
    assert.deepEqual(d.travel, [])
  }
})

test('drawingBounds and the writers are placeholders that throw', () => {
  const empty: api.SymbolDrawing = { primitives: [], notes: [], bounds: null }
  assert.throws(() => api.drawingBounds([]), /not implemented/)
  assert.throws(() => api.writeSvgFragment(empty), /not implemented/)
  assert.throws(() => api.writeSvgDocument(empty), /not implemented/)
})
