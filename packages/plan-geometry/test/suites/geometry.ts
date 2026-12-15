import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { distance, version } from '../../src/index.ts'

test('version is the package\'s own', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  assert.equal(version, pkg.version)
})

test('distance of a 3-4-5 triangle', () => {
  assert.equal(distance([1, 1], [4, 5]), 5)
})
