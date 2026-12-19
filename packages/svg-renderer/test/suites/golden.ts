// The golden renders (test/lib/goldens.ts), compared byte for byte. A missing
// golden fails; this suite never writes one: `npm run update-golden` does.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { GOLDEN_DIR, goldenCases, renderGolden } from '../lib/goldens.ts'

const cases = goldenCases()

test('the golden files are exactly the cases', () => {
  const onDisk = fs.existsSync(GOLDEN_DIR) ? fs.readdirSync(GOLDEN_DIR).filter(n => n.endsWith('.svg')).sort() : []
  assert.deepEqual(onDisk, cases.map(c => c.file).sort())
})

for (const c of cases) {
  test(`golden ${c.file}`, () => {
    const file = path.join(GOLDEN_DIR, c.file)
    assert.ok(fs.existsSync(file), `${c.file} is missing: run npm run update-golden, and look at it before committing`)
    const golden = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(golden, /\r/, 'goldens have LF line ends')
    assert.equal(renderGolden(c), golden)
  })
}
