// npm test: runs each file in test/suites with Node's test runner, one process
// per file, and judges it from the TAP it prints. Exit 0 pass, 1 fail, 2 did
// not run.
//
// A file passes only if every leaf test in it passed (a test with subtests is
// not counted: its result is its children's), none was skipped, todo or
// cancelled, Node's summary is present and agrees, the process exited 0, and
// the file ran at least the number of leaf tests test/expected-counts.json
// gives it. Anything else is a failure or did not run, never a pass:
// - a line of output this parser does not recognise: did not run;
// - no summary, a non-zero exit with no failing test, a skip, todo or cancel:
//   did not run;
// - no leaf tests at all (Node reports a file with no tests as one passing
//   test named after the file; that one is not counted): did not run;
// - a file with no entry in the expected counts, or an entry with no file:
//   did not run;
// - a failing test, including a file that fails to load: fail.
//
// Run on the package's own suites, it also checks that the built package
// (this one's dist, and plan-geometry's and plan-symbols', which it imports) is newer than its
// source, and counts a stale build as did not run: the command line suite
// tests the built code. `npm test` builds first (pretest).
//
// Options (for the runner's own tests): --suites <dir> and --expected <file>,
// both relative to the current directory.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { staleBuild } from './lib/stale.ts'

const CHILD_TIMEOUT_MS = 10 * 60_000

type Outcome = 'pass' | 'fail' | 'didnotrun'

interface Leaf {
  ok: boolean
  name: string
  directive: 'SKIP' | 'TODO' | undefined
}

interface Parsed {
  leaves: Leaf[]
  fileTestFailed: boolean
  summary: Map<string, number>
  unparsed: string[]
}

const SUMMARY_KEYS = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'] as const
const TEST_POINT = /^( *)(ok|not ok) \d+ - (.*?)(?: # (SKIP|TODO)\b.*)?$/

function parseTap (text: string, fileNames: Set<string>): Parsed {
  const leaves: Leaf[] = []
  const summary = new Map<string, number>()
  const unparsed: string[] = []
  let fileTestFailed = false
  let inYaml = false
  let previousIndent = -1
  // The leaf just recorded, until its YAML block has been read: a describe()
  // with no tests in it prints as a leaf, and only its YAML says it is a suite.
  let lastLeaf: Leaf | undefined
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    if (inYaml) {
      if (/^ *\.\.\.$/.test(line)) { inYaml = false; lastLeaf = undefined } else if (lastLeaf?.ok && /^ *type: 'suite'$/.test(line)) {
        leaves.splice(leaves.indexOf(lastLeaf), 1)
        lastLeaf = undefined
      }
      continue
    }
    if (/^ *---$/.test(line)) { inYaml = true; continue }
    lastLeaf = undefined
    if (line === '' || line === 'TAP version 13' || /^ *1\.\.\d+$/.test(line)) continue
    const point = TEST_POINT.exec(line)
    if (point) {
      const indent = point[1].length
      const ok = point[2] === 'ok'
      // TAP escapes a backslash and a hash in names.
      const name = point[3].replace(/\\(.)/g, '$1')
      const directive = point[4] as Leaf['directive']
      // Subtests are printed before their parent, so a test whose previous
      // test point is indented deeper is a parent, not a leaf.
      const isParent = previousIndent > indent
      previousIndent = indent
      lastLeaf = undefined
      if (isParent) continue
      if (indent === 0 && fileNames.has(name)) {
        // Node's own test for the file: a file that loads but declares no
        // tests passes it, and a file that fails to load fails it.
        if (!ok) fileTestFailed = true
        continue
      }
      lastLeaf = { ok, name, directive }
      leaves.push(lastLeaf)
      continue
    }
    const s = /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)$/.exec(line)
    if (s) { summary.set(s[1], Number(s[2])); continue }
    if (/^ *#/.test(line)) continue
    unparsed.push(line)
  }
  if (inYaml) unparsed.push('(output ended inside a YAML block)')
  return { leaves, fileTestFailed, summary, unparsed }
}

function judge (file: string, rel: string, root: string, minimum: number | undefined): { outcome: Outcome, detail: string, output: string } {
  const env = { ...process.env }
  // Set when this runner is itself run under node --test; it would make the
  // child report over the parent's channel instead of printing TAP.
  delete env.NODE_TEST_CONTEXT
  const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap', rel], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: CHILD_TIMEOUT_MS,
    maxBuffer: 256 * 1024 * 1024
  })
  const output = (child.stdout ?? '') + (child.stderr ? `\n[stderr]\n${child.stderr}` : '')
  if (child.error) return { outcome: 'didnotrun', detail: `could not run: ${child.error.message}`, output }
  if (child.status === null) return { outcome: 'didnotrun', detail: `ended by signal ${child.signal}`, output }

  const parsed = parseTap(child.stdout, new Set([rel, rel.replace(/\//g, '\\'), path.basename(file), file]))
  const failed = parsed.leaves.filter(l => !l.ok).length + (parsed.fileTestFailed ? 1 : 0)
  if (failed > 0 || (parsed.summary.get('fail') ?? 0) > 0) {
    const names = parsed.leaves.filter(l => !l.ok).map(l => l.name)
    if (parsed.fileTestFailed) names.unshift('(the file failed to load or exited with an error)')
    return { outcome: 'fail', detail: `failed: ${names.join('; ') || `summary fail=${parsed.summary.get('fail')}`}`, output }
  }
  if (parsed.unparsed.length > 0) return { outcome: 'didnotrun', detail: `unrecognised output: ${JSON.stringify(parsed.unparsed[0])}`, output }
  const missing = SUMMARY_KEYS.filter(k => !parsed.summary.has(k))
  if (missing.length > 0) return { outcome: 'didnotrun', detail: `no summary (${missing.join(', ')} missing)`, output }
  if (child.status !== 0) return { outcome: 'didnotrun', detail: `exited ${child.status} with no failing test`, output }
  const skipped = parsed.leaves.filter(l => l.directive === 'SKIP').length
  const todo = parsed.leaves.filter(l => l.directive === 'TODO').length
  const cancelled = parsed.summary.get('cancelled') ?? 0
  if (skipped || todo || cancelled || parsed.summary.get('skipped') || parsed.summary.get('todo')) {
    return {
      outcome: 'didnotrun',
      detail: `skipped=${Math.max(skipped, parsed.summary.get('skipped') ?? 0)} todo=${Math.max(todo, parsed.summary.get('todo') ?? 0)} cancelled=${cancelled}`,
      output
    }
  }
  const tests = parsed.leaves.length
  if (tests === 0) return { outcome: 'didnotrun', detail: 'no tests', output }
  if (minimum === undefined) return { outcome: 'didnotrun', detail: `tests=${tests}, but the file has no entry in the expected counts`, output }
  if (tests < minimum) return { outcome: 'didnotrun', detail: `tests=${tests}, fewer than the expected ${minimum}`, output }
  return { outcome: 'pass', detail: `tests=${tests}`, output }
}

function readExpected (file: string): Record<string, number> {
  const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file}: not an object`)
  for (const [k, v] of Object.entries(data)) {
    if (!Number.isInteger(v) || (v as number) < 1) throw new Error(`${file}: ${k} must be a whole number of at least 1`)
  }
  return data as Record<string, number>
}

function main (): number {
  const { values } = parseArgs({ options: { suites: { type: 'string' }, expected: { type: 'string' } } })
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const suitesDir = values.suites ? path.resolve(values.suites) : path.join(root, 'test', 'suites')
  const expectedFile = values.expected ? path.resolve(values.expected) : path.join(root, 'test', 'expected-counts.json')

  const expected = readExpected(expectedFile)
  const files = fs.readdirSync(suitesDir).filter(f => /\.(ts|mjs|js)$/.test(f)).sort()
  const counts = { pass: 0, fail: 0, didnotrun: 0 }
  const report = (outcome: Outcome, name: string, detail: string): void => {
    counts[outcome]++
    console.log(`${outcome.toUpperCase()} ${name} ${detail}`)
  }

  for (const f of files) {
    const file = path.join(suitesDir, f)
    const rel = path.relative(root, file).split(path.sep).join('/')
    const result = judge(file, rel, root, expected[f])
    if (result.outcome !== 'pass') console.log(result.output.replace(/^/gm, '    | '))
    report(result.outcome, f, result.detail)
  }
  for (const name of Object.keys(expected)) {
    if (!files.includes(name)) report('didnotrun', name, 'listed in the expected counts, but there is no such file')
  }
  if (files.length === 0) report('didnotrun', '(suites)', `no suite files in ${suitesDir}`)
  if (!values.suites) {
    const geometry = path.join(root, '..', 'plan-geometry')
    const symbols = path.join(root, '..', 'plan-symbols')
    const builds = [
      { sources: [path.join(root, 'src'), path.join(root, 'cli')], outputs: [path.join(root, 'dist', 'index.js'), path.join(root, 'dist', 'cli', 'run.js')] },
      { sources: [path.join(geometry, 'src')], outputs: [path.join(geometry, 'dist', 'index.js')] },
      { sources: [path.join(symbols, 'src')], outputs: [path.join(symbols, 'dist', 'index.js')] }
    ]
    for (const build of builds) {
      const stale = staleBuild(build)
      if (stale !== undefined) report('didnotrun', '(build)', stale)
    }
  }

  console.log(`files=${files.length} passed=${counts.pass} failed=${counts.fail} didnotrun=${counts.didnotrun}`)
  if (counts.fail > 0) return 1
  if (counts.didnotrun > 0) return 2
  return 0
}

let code: number
try {
  code = main()
} catch (e) {
  console.log(`DIDNOTRUN (runner) ${(e as Error).stack ?? String(e)}`)
  console.log('files=0 passed=0 failed=0 didnotrun=1')
  code = 2
}
process.exitCode = code
