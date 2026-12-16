// The test runner's own guarantees: it passes a good suite and refuses every
// way a suite can look clean without having run. Each case runs the runner on
// one fixture directory of its own (test/fixtures/runner/<case>), never on
// test/suites, so a case can fail only for the property it tests.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const fixtures = path.join(root, 'test', 'fixtures', 'runner')

interface Run { status: number | null, verdict: string, summary: string, output: string }

function runRunner (runner: string, cwd: string, args: string[]): Run {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const child = spawnSync(process.execPath, [runner, ...args], { cwd, env, encoding: 'utf8' })
  const lines = child.stdout.trim().split(/\r?\n/).filter(l => !l.startsWith('    |'))
  return { status: child.status, verdict: lines.at(-2) ?? '', summary: lines.at(-1) ?? '', output: child.stdout + child.stderr }
}

function runOn (dir: string, expected = path.join(dir, 'expected-counts.json')): Run {
  return runRunner(path.join(root, 'test', 'run.ts'), root, ['--suites', dir, '--expected', expected])
}

const PASS = /^files=1 passed=1 failed=0 didnotrun=0$/
const FAIL = /^files=1 passed=0 failed=1 didnotrun=0$/
const DID_NOT_RUN = /^files=1 passed=0 failed=0 didnotrun=1$/

const cases: Array<[fixture: string, status: number, summary: RegExp, verdict: RegExp]> = [
  ['pass', 0, PASS, /^PASS pass\.ts tests=2$/],
  ['fail', 1, FAIL, /^FAIL fail\.ts failed: fails$/],
  ['load-failure', 1, FAIL, /^FAIL load-failure\.ts no TAP written; the file failed to load or exited early with code 1$/],
  ['exit-nonzero', 1, FAIL, /^FAIL exit-nonzero\.ts no TAP written; the file failed to load or exited early with code 3$/],
  ['skip', 2, DID_NOT_RUN, /^DIDNOTRUN skip\.ts skipped=1 todo=0 cancelled=0$/],
  ['todo', 2, DID_NOT_RUN, /^DIDNOTRUN todo\.ts skipped=0 todo=1 cancelled=0$/],
  ['empty', 2, DID_NOT_RUN, /^DIDNOTRUN empty\.ts no TAP written; the file declared nothing$/],
  ['empty-describe', 2, DID_NOT_RUN, /^DIDNOTRUN empty-describe\.ts no tests$/],
  // Whether Node has written the TAP header before the exit depends on timing;
  // either way the file did not run.
  ['exit-early-zero', 2, DID_NOT_RUN, /^DIDNOTRUN exit-early-zero\.ts (no summary |no TAP written; the file declared nothing$)/],
  ['skipped-subtests', 2, DID_NOT_RUN, /^DIDNOTRUN skipped-subtests\.ts skipped=2 todo=0 cancelled=0$/],
  ['too-few', 2, DID_NOT_RUN, /^DIDNOTRUN too-few\.ts tests=1, fewer than the expected 2$/],
  ['too-many', 2, DID_NOT_RUN, /^DIDNOTRUN too-many\.ts tests=2, more than the expected 1$/],
  ['forged-stdout', 0, PASS, /^PASS forged-stdout\.ts tests=1$/],
  ['skip-in-name', 0, PASS, /^PASS skip-in-name\.ts tests=1$/]
]

for (const [fixture, status, summary, verdict] of cases) {
  test(`runner exits ${status} on the ${fixture} fixture`, () => {
    const r = runOn(path.join(fixtures, fixture))
    assert.equal(r.status, status, r.output)
    assert.match(r.summary, summary, r.output)
    assert.match(r.verdict, verdict, r.output)
  })
}

test('runner refuses an expected count whose file does not exist', () => {
  const r = runOn(path.join(fixtures, 'pass'), path.join(fixtures, 'fail', 'expected-counts.json'))
  assert.equal(r.status, 2, r.output)
  assert.match(r.output, /^DIDNOTRUN fail\.ts listed in the expected counts, but there is no such file$/m, r.output)
})

test('runner run twice on one directory never reports the first run for the second', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-symbols-rerun-'))
  try {
    fs.cpSync(path.join(fixtures, 'rerun'), dir, { recursive: true })
    const first = runOn(dir)
    assert.equal(first.status, 0, first.output)
    assert.match(first.verdict, /^PASS rerun\.ts tests=1$/, first.output)
    fs.writeFileSync(path.join(dir, 'rerun.ts'), 'export {}\n')
    const second = runOn(dir)
    assert.equal(second.status, 2, second.output)
    assert.match(second.verdict, /^DIDNOTRUN rerun\.ts no TAP written; the file declared nothing$/, second.output)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// The build check runs only without --suites, so these run a copy of the
// runner in a scratch package holding src, dist and one passing suite.
function stalePackage (dist: 'missing' | 'older' | 'newer'): Run {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-symbols-stale-'))
  try {
    fs.mkdirSync(path.join(dir, 'test', 'lib'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'test', 'suites'), { recursive: true })
    fs.copyFileSync(path.join(root, 'test', 'run.ts'), path.join(dir, 'test', 'run.ts'))
    fs.copyFileSync(path.join(root, 'test', 'lib', 'stale.ts'), path.join(dir, 'test', 'lib', 'stale.ts'))
    fs.cpSync(path.join(fixtures, 'pass', 'pass.ts'), path.join(dir, 'test', 'suites', 'pass.ts'))
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n')
    fs.writeFileSync(path.join(dir, 'test', 'expected-counts.json'), '{ "pass.ts": 2 }\n')
    fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true })
    const sourceTime = 2_000_000_000
    const setTimes = (d: string, t: number): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) setTimes(p, t)
        else fs.utimesSync(p, t, t)
      }
    }
    setTimes(path.join(dir, 'src'), sourceTime)
    if (dist !== 'missing') {
      fs.mkdirSync(path.join(dir, 'dist'))
      for (const f of ['index.js', 'index.d.ts']) {
        const out = path.join(dir, 'dist', f)
        fs.writeFileSync(out, '')
        const t = dist === 'older' ? sourceTime - 10 : sourceTime + 10
        fs.utimesSync(out, t, t)
      }
    }
    return runRunner(path.join(dir, 'test', 'run.ts'), dir, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('a missing build is did not run', () => {
  const r = stalePackage('missing')
  assert.equal(r.status, 2, r.output)
  assert.match(r.output, /^DIDNOTRUN \(build\) .*index\.js is missing; run npm run build, or npm test, which builds first$/m, r.output)
})

test('a build older than its source is did not run', () => {
  const r = stalePackage('older')
  assert.equal(r.status, 2, r.output)
  assert.match(r.output, /^DIDNOTRUN \(build\) .*index\.js is older than .*src; run npm run build, or npm test, which builds first$/m, r.output)
})

test('a build newer than its source passes', () => {
  const r = stalePackage('newer')
  assert.equal(r.status, 0, r.output)
  assert.match(r.summary, PASS, r.output)
})
