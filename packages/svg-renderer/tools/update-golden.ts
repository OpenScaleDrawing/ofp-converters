// Writes the golden renders in test/golden. Runs only with --write, which
// `npm run update-golden` passes; the test suite compares and never writes.
// Look at what changed (git diff, the review page) before committing.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { GOLDEN_DIR, goldenCases, renderGolden } from '../test/lib/goldens.ts'

const { values } = parseArgs({ options: { write: { type: 'boolean', default: false } } })
if (!values.write) {
  console.error('update-golden writes test/golden only with --write (npm run update-golden)')
  process.exit(2)
}
fs.mkdirSync(GOLDEN_DIR, { recursive: true })
const cases = goldenCases()
const wanted = new Set(cases.map(c => c.file))
for (const name of fs.readdirSync(GOLDEN_DIR)) {
  if (name.endsWith('.svg') && !wanted.has(name)) {
    fs.rmSync(path.join(GOLDEN_DIR, name))
    console.log(`removed ${name}`)
  }
}
for (const c of cases) {
  const file = path.join(GOLDEN_DIR, c.file)
  const text = renderGolden(c)
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
  if (old === text) continue
  fs.writeFileSync(file, text, 'utf8')
  console.log(`${old === undefined ? 'wrote' : 'updated'} ${c.file}`)
}
