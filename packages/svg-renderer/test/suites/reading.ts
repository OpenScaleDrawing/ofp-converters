// The reading fixtures in test/fixtures/reading: each file holds an OFP file
// and what the reader must make of it. Each is read twice, as text and as a
// frozen parsed object, and both must give the expected outcome.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { read } from '../../src/read/read.ts'
import { check, deepFreeze, type Expect } from '../lib/reading.ts'

type Obj = Record<string, unknown>

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'reading')
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()

test('the reading fixtures are there', () => {
  assert.ok(files.length >= 20, `only ${files.length} reading fixtures`)
})

for (const file of files) {
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as { description?: string, file?: Obj, expect?: Expect }
  test(`reading fixture ${file}`, () => {
    assert.ok(typeof fixture.description === 'string' && fixture.description.length > 0, 'the fixture says what it is for')
    assert.ok(fixture.file && fixture.expect, 'the fixture has a file and an expected outcome')
    check(read(JSON.stringify(fixture.file)), fixture.expect)
    const frozen = deepFreeze(structuredClone(fixture.file))
    check(read(frozen), fixture.expect)
  })
}
