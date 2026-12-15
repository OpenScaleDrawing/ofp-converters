import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distance, version } from '../../src/index.ts'

test('version is a semver string', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/)
})

test('distance of a 3-4-5 triangle', () => {
  assert.equal(distance([1, 1], [4, 5]), 5)
})
