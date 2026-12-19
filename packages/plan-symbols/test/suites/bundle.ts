// The browser bundle check, on the source and on the build, and its refusals.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function bundleCheck (...entries: string[]): { status: number | null, output: string } {
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'bundle-check.ts'), ...entries], { cwd: root, encoding: 'utf8' })
  return { status: r.status, output: r.stdout + r.stderr }
}

function withEntry (contents: string, check: (entry: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-symbols-bundle-'))
  try {
    const entry = path.join(dir, 'entry.js')
    fs.writeFileSync(entry, contents)
    check(entry)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('the source and the build both bundle for the browser', () => {
  const r = bundleCheck()
  assert.equal(r.status, 0, r.output)
  assert.match(r.output, /^bundle-check: src\/index\.ts bundles for the browser$/m)
  assert.match(r.output, /^bundle-check: dist\/index\.js bundles for the browser$/m)
})

test('the bundle check fails an entry that imports a node: module', () => {
  withEntry("import fs from 'node:fs'\nexport const f = fs\n", entry => {
    const r = bundleCheck(entry)
    assert.equal(r.status, 1, r.output)
    assert.match(r.output, /error: /)
  })
})

test('the bundle check fails an entry that bundles with a warning', () => {
  withEntry('export const o = { a: 1, a: 2 }\n', entry => {
    const r = bundleCheck(entry)
    assert.equal(r.status, 1, r.output)
    assert.match(r.output, /warning: /)
  })
})

test('the bundle check does not run on a missing entry', () => {
  const r = bundleCheck(path.join(root, 'test', 'no-such-entry.ts'))
  assert.equal(r.status, 2, r.output)
  assert.match(r.output, /is missing/)
})
