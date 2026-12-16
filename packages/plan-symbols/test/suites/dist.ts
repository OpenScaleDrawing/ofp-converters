// The built package, imported by its own name as a consumer imports it, has
// the same exports and data as the source.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as built from '@open-scale-drawing/plan-symbols'
import * as source from '../../src/index.ts'

test('the build exports the same names as the source', () => {
  assert.deepEqual(Object.keys(built).sort(), Object.keys(source).sort())
})

test('the build has the same note codes and dash patterns as the source', () => {
  assert.deepEqual(built.NOTE_CODES, source.NOTE_CODES)
  assert.deepEqual(built.DASH_PATTERNS, source.DASH_PATTERNS)
})
