// The generated OFP types: current with the pinned schema, and not collapsed.
// A generator upgrade or a schema change that loses the element types' named
// properties fails here, rather than leaving every property `unknown`. This
// test only reads; `npm run gen-types` is the only thing that writes the file.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { TYPES_PATH, generateSchemaTypes } from '../../tools/gen-types.ts'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const committedPath = path.join(packageDir, TYPES_PATH)

test('the committed schema types are what npm run gen-types writes from the pinned schema', async () => {
  assert.ok(fs.existsSync(committedPath), `${TYPES_PATH} is missing; run npm run gen-types`)
  const committed = fs.readFileSync(committedPath, 'utf8')
  const fresh = await generateSchemaTypes()
  if (committed !== fresh) {
    const a = committed.split('\n')
    const b = fresh.split('\n')
    const i = a.findIndex((l, n) => l !== b[n])
    assert.fail(`${TYPES_PATH} is stale (first difference at line ${i + 1}); run npm run gen-types and review the change`)
  }
})

// The lines of a top-level `export type <name> = …;` or `export interface <name> {…}`.
function bodyOf (text: string, name: string): string[] | undefined {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.startsWith(`export type ${name} = `) || l.startsWith(`export interface ${name} `))
  if (start < 0) return undefined
  const end = lines.findIndex((l, i) => i > start && /^(export |\/\*\*|\/\/)/.test(l))
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

test('the element types keep their named properties', () => {
  const text = fs.readFileSync(committedPath, 'utf8')
  for (const name of ['Wall', 'Opening', 'Item', 'Label', 'Dimension', 'Stair']) {
    const body = bodyOf(text, name)
    assert.ok(body, `${name} is not declared`)
    assert.ok(body.some(l => /^ {2}[A-Za-z_$][\w$]*\??: /.test(l)), `${name} has no named property`)
  }
})
