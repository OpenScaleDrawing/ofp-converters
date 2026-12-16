// Each golden case drawn and written as an SVG document equals its file in
// test/golden byte for byte. A case with no file fails, and so does a file
// with no case. Files are written only by tools/update-golden.ts.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { GOLDEN_DIR, goldenCases, slug } from '../lib/goldens.ts'

const cases = goldenCases()

// Checked before any test is declared: if the case list and the files do not
// match one-to-one, the file fails to load and the runner reports it.
const files = fs.existsSync(GOLDEN_DIR) ? fs.readdirSync(GOLDEN_DIR).filter(f => f.endsWith('.svg')) : []
const names = cases.map(c => c.file)
if (new Set(names).size !== names.length) throw new Error('two golden cases share a file name')
for (const c of cases) if (!/^[a-z0-9-]{1,89}\.svg$/.test(c.file) || !c.file.startsWith(slug(c.key))) throw new Error(`golden file name ${c.file} does not follow the slug rule`)
const orphans = files.filter(f => !names.includes(f))
if (orphans.length > 0) throw new Error(`golden files with no case: ${orphans.join(', ')} (npm run update-golden removes them)`)

for (const c of cases) {
  test(`golden: ${c.key}`, () => {
    const file = path.join(GOLDEN_DIR, c.file)
    assert.ok(fs.existsSync(file), `${c.file} is missing; write it with npm run update-golden and review it`)
    assert.equal(c.render(), fs.readFileSync(file, 'utf8'), `${c.file} differs`)
  })
}
