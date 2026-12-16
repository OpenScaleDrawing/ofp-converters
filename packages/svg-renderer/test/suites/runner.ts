// The test runner's own guarantees: it passes a good suite and refuses every
// way a suite can look clean without having run.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { staleBuild } from '../lib/stale.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const fixtures = path.join(root, 'test', 'fixtures', 'runner')

function runOn (fixture: string): { status: number | null, summary: string, output: string } {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const dir = path.join(fixtures, fixture)
  const child = spawnSync(process.execPath, [
    path.join(root, 'test', 'run.ts'),
    '--suites', dir,
    '--expected', path.join(dir, 'expected-counts.json')
  ], { cwd: root, env, encoding: 'utf8' })
  const lines = child.stdout.trim().split(/\r?\n/)
  return { status: child.status, summary: lines.at(-1) ?? '', output: child.stdout + child.stderr }
}

const cases: Array<[string, number, RegExp]> = [
  ['pass', 0, /^files=1 passed=1 failed=0 didnotrun=0$/],
  ['fail', 1, /^files=1 passed=0 failed=1 didnotrun=0$/],
  ['load-failure', 1, /^files=1 passed=0 failed=1 didnotrun=0$/],
  ['skip', 2, /^files=1 passed=0 failed=0 didnotrun=1$/],
  ['todo', 2, /^files=1 passed=0 failed=0 didnotrun=1$/],
  ['empty', 2, /^files=1 passed=0 failed=0 didnotrun=1$/],
  ['empty-describe', 2, /^files=1 passed=0 failed=0 didnotrun=1$/],
  ['too-few', 2, /^files=1 passed=0 failed=0 didnotrun=1$/]
]

for (const [fixture, status, summary] of cases) {
  test(`runner exits ${status} on the ${fixture} fixture`, () => {
    const r = runOn(fixture)
    assert.equal(r.status, status, r.output)
    assert.match(r.summary, summary, r.output)
  })
}

test('runner counts only leaf tests', () => {
  const r = runOn('pass')
  assert.match(r.output, /^PASS pass\.ts tests=2$/m, r.output)
})

test('runner refuses an expected count whose file does not exist', () => {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const dir = path.join(fixtures, 'pass')
  const child = spawnSync(process.execPath, [
    path.join(root, 'test', 'run.ts'),
    '--suites', dir,
    '--expected', path.join(fixtures, 'fail', 'expected-counts.json')
  ], { cwd: root, env, encoding: 'utf8' })
  assert.equal(child.status, 2, child.stdout)
})

test('a build older than its source is stale; one newer is not; a missing output is stale', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-stale-'))
  try {
    const src = path.join(d, 'src')
    fs.mkdirSync(path.join(src, 'sub'), { recursive: true })
    const source = path.join(src, 'sub', 'a.ts')
    const out = path.join(d, 'index.js')
    fs.writeFileSync(source, '')
    fs.writeFileSync(out, '')
    const build = { sources: [src], outputs: [out] }
    fs.utimesSync(source, 1000, 1000)
    fs.utimesSync(out, 2000, 2000)
    assert.equal(staleBuild(build), undefined)
    fs.utimesSync(source, 3000, 3000)
    assert.match(staleBuild(build) ?? '', /older than/)
    assert.match(staleBuild({ sources: [src], outputs: [path.join(d, 'none.js')] }) ?? '', /missing/)
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

test('npm test builds first: the package has a pretest that builds this package and plan-geometry', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  assert.equal(pkg.scripts.pretest, 'node tools/build-all.mjs')
})
