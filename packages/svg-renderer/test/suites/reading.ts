// The reading fixtures in test/fixtures/reading: each file holds an OFP file
// and what the reader must make of it. Each is read twice, as text and as a
// frozen parsed object, and both must give the expected outcome.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { read, type ReadResult } from '../../src/read/read.ts'
import { effectiveReserved } from '../../src/model/tags.ts'
import { stairLevel } from '../../src/model/levels.ts'
import { assertNoRendererFault, comparePairs, deepFreeze, element, ids, pairs, valueAt } from '../lib/reading.ts'

type Obj = Record<string, unknown>

interface Expect {
  version?: string
  repaired: Array<[string, string]>
  dropped: Array<[string, string]>
  limits?: Array<[string, string]>
  kept?: Record<string, string[]>
  values?: Record<string, unknown>
  resolved?: Record<string, [string, number]>
  tagBlocks?: Record<string, string[]>
  effective?: Record<string, Record<string, string>>
  unknownOperations?: Record<string, string>
  unknownTypes?: Record<string, string>
  stairLevels?: Record<string, string>
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'reading')
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()

test('the reading fixtures are there', () => {
  assert.ok(files.length >= 20, `only ${files.length} reading fixtures`)
})

/** Checks a read against a fixture's expectations. Exported shape is shared with the conformance suite. */
function check (result: ReadResult, expect: Expect): void {
  assertNoRendererFault(result)
  assert.equal(result.report.rejected, undefined)
  if (expect.version !== undefined) assert.equal(result.report.version, expect.version)
  assert.deepEqual(pairs(result.report.repaired), [...expect.repaired].sort(comparePairs), 'repaired')
  assert.deepEqual(pairs(result.report.dropped), [...expect.dropped].sort(comparePairs), 'dropped')
  assert.deepEqual(pairs(result.report.limits), [...(expect.limits ?? [])].sort(comparePairs), 'limits')
  for (const [list, kept] of Object.entries(expect.kept ?? {})) assert.deepEqual(ids(result, list), kept, `kept ${list}`)
  for (const [address, value] of Object.entries(expect.values ?? {})) assert.deepEqual(valueAt(result, address), value, address)
  for (const [address, [list, index]] of Object.entries(expect.resolved ?? {})) {
    const target = valueAt(result, address) as string
    const origin = result.origin.get(target)
    assert.ok(origin, `${address} names ${target}, which is not in the file`)
    assert.deepEqual([origin.list, origin.index], [list, index], `${address} resolves to ${target}`)
  }
  if (expect.tagBlocks) {
    assert.deepEqual(Object.fromEntries([...result.tagBlocks].map(([k, v]) => [k, [...v].sort()])), expect.tagBlocks, 'tag blocks')
  }
  const wall = (id: string): Obj | undefined => element(result, 'walls', id)
  for (const [id, want] of Object.entries(expect.effective ?? {})) {
    const origin = result.origin.get(id)
    assert.ok(origin, `${id} is not in the file`)
    const el = element(result, origin.list, id) as Obj
    assert.deepEqual(effectiveReserved(el, wall, result.tagBlocks.get(id)), want, `effective tags of ${id}`)
  }
  if (expect.unknownOperations) assert.deepEqual(Object.fromEntries(result.unknownOperations), expect.unknownOperations)
  else assert.equal(result.unknownOperations.size, 0)
  if (expect.unknownTypes) assert.deepEqual(Object.fromEntries(result.unknownTypes), expect.unknownTypes)
  else assert.equal(result.unknownTypes.size, 0)
  for (const [id, level] of Object.entries(expect.stairLevels ?? {})) {
    const stair = element(result, 'stairs', id) as Obj
    assert.equal(stairLevel(stair, s => element(result, 'stairs', s), ids(result, 'levels')), level, `level of ${id}`)
  }
}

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
