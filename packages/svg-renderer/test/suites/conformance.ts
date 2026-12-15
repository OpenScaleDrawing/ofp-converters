// The OFP conformance cases against test/conformance-expectations.json. Every
// case in the pinned manifest must have an entry whose `expect` text matches
// the manifest's, so a change to the cases fails here until the expectations
// are reviewed. This test only reads the expectations file; it never writes it.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { read } from '../../src/read/read.ts'
import { render } from '../../src/index.ts'
import { check, deepFreeze, type Expect } from '../lib/reading.ts'

const require = createRequire(import.meta.url)
const caseText = (file: string): string => fs.readFileSync(require.resolve(`openfloorplan-spec/conformance/${file}`), 'utf8')

interface ManifestCase { file: string, reader: 'reject' | 'repair', expect: string }
const manifest = JSON.parse(caseText('manifest.json')) as { cases: ManifestCase[] }

const expectationsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'conformance-expectations.json')
interface CaseExpect extends Partial<Expect> { expect: string, rejected?: string }
interface Later { case: string, stage: 'drawing' | 'opening symbols', check: string }
const expectations = fs.existsSync(expectationsPath)
  ? JSON.parse(fs.readFileSync(expectationsPath, 'utf8')) as { cases: Record<string, CaseExpect>, later: Later[] }
  : undefined

test('the expectations file is there, with an entry for every case in the pinned manifest and no other', () => {
  assert.ok(expectations, `${expectationsPath} is missing`)
  assert.deepEqual(Object.keys(expectations.cases).sort(), manifest.cases.map(c => c.file).sort())
})

test('each case\'s expect text matches the pinned manifest\'s', () => {
  assert.ok(expectations)
  for (const c of manifest.cases) assert.equal(expectations.cases[c.file]?.expect, c.expect, c.file)
})

test('the checks that need a drawing are registered for later, covering every case that is not rejected', () => {
  assert.ok(expectations)
  assert.ok(Array.isArray(expectations.later) && expectations.later.length > 0)
  for (const l of expectations.later) {
    assert.ok(l.case in expectations.cases, `${l.case} is not a case`)
    assert.ok(['drawing', 'opening symbols'].includes(l.stage) && typeof l.check === 'string' && l.check !== '', JSON.stringify(l))
  }
  for (const c of manifest.cases.filter(c => c.reader === 'repair')) {
    assert.ok(expectations.later.some(l => l.case === c.file && l.stage === 'drawing'), `${c.file} has no check that its SVG holds a drawn element`)
  }
})

for (const c of manifest.cases) {
  test(`conformance case ${c.file}`, () => {
    assert.ok(expectations)
    const want = expectations.cases[c.file]
    assert.ok(want, `no expectation for ${c.file}`)
    const text = caseText(c.file)
    for (const result of [read(text), read(deepFreeze(JSON.parse(text) as object))]) {
      if (c.reader === 'reject') {
        assert.equal(result.report.rejected?.row, want.rejected)
        assert.equal(result.doc, undefined)
        assert.deepEqual(result.report.rendererFaults, [])
        continue
      }
      assert.equal(want.rejected, undefined)
      check(result, { repaired: [], dropped: [], ...want })
    }
    const drawn = render(text)
    if (c.reader === 'reject') assert.equal(drawn.svg, undefined)
    else assert.equal(typeof drawn.svg, 'string')
  })
}
