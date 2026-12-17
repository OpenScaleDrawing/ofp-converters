// The built package, imported by its own name as a consumer imports it, has
// the same exports and data as the source.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as built from '@open-scale-drawing/plan-symbols'
import * as source from '../../src/index.ts'
import { noSafetyNet } from '../lib/check.ts'

test('the build exports the same names as the source', () => {
  assert.deepEqual(Object.keys(built).sort(), Object.keys(source).sort())
})

test('the build has the same note codes and dash patterns as the source', () => {
  assert.deepEqual(built.NOTE_CODES, source.NOTE_CODES)
  assert.deepEqual(built.DASH_PATTERNS, source.DASH_PATTERNS)
})

test('a swing door drawn through the build equals the same door drawn through the source', () => {
  const input = { kind: 'door', width: 0.8, wall: { leftWidth: 0.3, rightWidth: 0, height: 2.4 }, sillHeight: 0, cutHeight: 1.2 }
  const fromBuild = noSafetyNet(built.drawOfpOpening(input))
  assert.ok(fromBuild.primitives.length > 0)
  assert.deepEqual(fromBuild, noSafetyNet(source.drawOfpOpening(input)))
})

test('a U stair drawn through the build equals the same stair drawn through the source', () => {
  const flight = { type: 'flight', risers: 7, length: 1.5 }
  const input = { width: 0.9, segments: [flight, { type: 'landing', turn: 'left' }, { type: 'landing', turn: 'left' }, flight] }
  const fromBuild = noSafetyNet(built.drawOfpStair(input))
  assert.ok(fromBuild.primitives.length > 0)
  assert.deepEqual(fromBuild, noSafetyNet(source.drawOfpStair(input)))
})
