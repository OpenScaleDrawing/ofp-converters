// The public API at run time: the names exported and the data constants.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as api from '../../src/index.ts'
import { all } from '../api-types.ts'

const EXPORTS = [
  'DASH_PATTERNS',
  'NOTE_CODES',
  'drawDoor',
  'drawOfpCompass',
  'drawOfpItem',
  'drawOfpOpening',
  'drawOfpScaleBar',
  'drawOfpStair',
  'drawStair',
  'drawWindow',
  'drawingBounds',
  'formatScaleBarLabels',
  'offsetForSide',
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
