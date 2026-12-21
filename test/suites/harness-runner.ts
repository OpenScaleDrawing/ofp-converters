// Self-tests of the runner: each makes one did-not-run or fail rule fire on a
// throwaway registry and asserts the exact outcome and exit code.

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { check, type Case } from '../lib/case.ts'
import { sha256 } from '../lib/manifest.ts'
import { runChecks } from '../lib/runner.ts'
import { caseImports, expectOutcome, lineOf, makeRoot, remove, repoModule, suiteSource, REPO, type RootSpec } from '../lib/synthetic.ts'

const OK = { from: 1 }

async function withRoot (label: string, spec: RootSpec, body: (root: string) => Promise<void>): Promise<void> {
  const root = makeRoot(label, spec)
  try { await body(root) } finally { remove(root) }
}

function runnerCase (name: string, spec: RootSpec, assert: (r: Awaited<ReturnType<typeof runChecks>>, root: string) => void, slow = false): Case {
  return {
    id: `harness/runner/${name}`,
    run: () => withRoot(name, spec, async root => assert(await runChecks({ root, slow }), root))
  }
}

const manifestSuite = (root: string) => `import { checkManifest } from ${JSON.stringify(repoModule('test/lib/manifest.ts'))}
import { loadRequiredInputs } from ${JSON.stringify(repoModule('test/lib/registry.ts'))}
export default function suite (s) {
  return [{ id: 'manifest/${root}', run (c) { c.count(checkManifest(s.root, '${root}', loadRequiredInputs(s.root))) } }]
}
`

const okSuite = suiteSource({ 'a/ok': '' })

const IN_1 = { 'in-1': { path: 'test/fixtures/llm/in-1.json', source: 'x', imageSha256: '0' } }

// Runs npm test as a child process on a throwaway root, for behaviour that only
// shows at the process level: what is printed, and the exit code.
function npmTestCase (name: string, body: string, assert: (r: { status: number | null, stdout: string }) => void): Case {
  return {
    id: `harness/runner/${name}`,
    run: () => withRoot(name, { scope: { 'a/one': OK, 'a/two': OK }, suites: { 's.ts': suiteSource({ 'a/one': '', 'a/two': body }, caseImports()) } }, async root => {
      const r = spawnSync(process.execPath, [path.join(REPO, 'test/run.ts'), '--root', root], { encoding: 'utf8' })
      assert({ status: r.status, stdout: r.stdout + r.stderr })
    })
  }
}

const SUMMARY = /^ran=\d+ passed=\d+ failed=\d+ didnotrun=\d+ awaiting=\d+ pending=\d+$/
const SUMMARIES = new RegExp(SUMMARY.source, 'gm')

// A suite whose cases are shared among two processes: each result is the case's own,
// and a process that ends takes only the case it was running with it.
const sharedCase: Case = {
  id: 'harness/runner/shared-out',
  run: () => {
    const bodies: Record<string, string> = {
      'a/counts': 'c.count(3)',
      'a/ends': 'process.exit(0)',
      'a/fails': 'fail("no")',
      'a/late': 'setTimeout(() => {}, 5)',
      'a/reads': 'c.readJson("test/none.json")',
      'a/short': 'c.count(1)',
      'a/throws': 'throw new Error("boom")',
      'a/unawaited': 'Promise.reject(new Error("dropped"))',
      'a/where': 'if (process.env.OFPC_CASE_SHARE === undefined) fail("it ran in the runner itself")'
    }
    const cases = Object.entries(bodies).map(([id, body]) => `{ id: ${JSON.stringify(id)}, async run (c) { ${body} } }`).join(',\n')
    const suite = (n: number): string => `${caseImports()}import { sharedOut } from ${JSON.stringify(repoModule('test/lib/shared-out.ts'))}\nexport default () => sharedOut(import.meta.url, [${cases}], ${n})\n`
    const scope = Object.fromEntries(Object.keys(bodies).map(id => [id, id === 'a/short' ? { from: 1, min: 2 } : id === 'a/counts' ? { from: 1, min: 3 } : OK]))
    return withRoot('shared-out', { scope, suites: { 's.ts': suite(3) } }, async root => {
      const r = await runChecks({ root, slow: false })
      const want: Record<string, string> = { 'a/counts': 'pass', 'a/ends': 'didnotrun', 'a/fails': 'fail', 'a/late': 'pass', 'a/reads': 'didnotrun', 'a/short': 'didnotrun', 'a/throws': 'didnotrun', 'a/unawaited': 'didnotrun', 'a/where': 'pass' }
      for (const [id, outcome] of Object.entries(want)) check(lineOf(r, id)?.outcome === outcome, `${id}: ${JSON.stringify(lineOf(r, id))}, expected ${outcome}\n${r.output}`)
      check(r.lines.length === Object.keys(want).length && r.exitCode === 1, `${r.lines.length} lines, exit ${r.exitCode}\n${r.output}`)
    }).then(() => withRoot('shared-out-dead', { scope, suites: { 's.ts': suite(2).replace("setTimeout(() => {}, 5)", 'process.exit(1)').replace('c.count(3)', 'process.exit(1)') } }, async root => {
      // Both processes gone, whatever is left did not run; nothing waits for ever.
      const r = await runChecks({ root, slow: false })
      check(lineOf(r, 'a/where')?.outcome === 'didnotrun' && r.lines.length === Object.keys(bodies).length, `with no process left: ${r.output}`)
    }))
  }
}

export default function suite (): Case[] {
  return [
    sharedCase,
    runnerCase('empty-case-set', { scope: {}, suites: { 'empty.ts': 'export default function () { return [] }\n' } }, r => {
      expectOutcome(r, 'harness/cases', 'didnotrun', 2)
    }),
    runnerCase('thrown-case', { scope: { 'a/one': OK }, suites: { 's.ts': suiteSource({ 'a/one': 'throw new Error("boom")' }) } }, r => {
      expectOutcome(r, 'a/one', 'didnotrun', 2)
    }),
    runnerCase('suite-load-failure', {
      scope: { 'a/ok': OK, 'b/later': { from: 5 } },
      suites: { 'good.ts': okSuite, 'bad.ts': 'throw new Error("cannot load")\nexport default function () { return [{ id: "b/later", run () {} }] }\n' }
    }, r => {
      check(r.summary.pending === 1, `b/later should be pending; ${r.output}`)
      expectOutcome(r, 'suite:bad.ts', 'didnotrun', 2)
    }),
    runnerCase('no-entry', { scope: { 'a/ok': OK }, suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/extra': '' }) } }, r => {
      expectOutcome(r, 'a/extra', 'fail', 1)
    }),
    runnerCase('not-provided', { scope: { 'a/ok': OK, 'a/missing': OK }, suites: { 's.ts': okSuite } }, r => {
      expectOutcome(r, 'a/missing', 'didnotrun', 2)
    }),
    runnerCase('missing-build-fixture', { scope: { 'a/one': OK }, suites: { 's.ts': suiteSource({ 'a/one': 'c.readJson("test/fixtures/none.json")' }) } }, r => {
      expectOutcome(r, 'a/one', 'didnotrun', 2)
    }),
    runnerCase('output-not-json', { scope: { 'a/one': OK }, suites: { 's.ts': suiteSource({ 'a/one': 'c.parseJson("<not json>", "the output")' }) } }, r => {
      expectOutcome(r, 'a/one', 'didnotrun', 2)
    }),
    runnerCase('fewer-than-min', { scope: { 'a/one': { from: 1, min: 3 } }, suites: { 's.ts': suiteSource({ 'a/one': 'c.count(2)' }) } }, r => {
      expectOutcome(r, 'a/one', 'didnotrun', 2)
    }),
    runnerCase('min-without-count', { scope: { 'a/one': { from: 1, min: 1 } }, suites: { 's.ts': suiteSource({ 'a/one': '' }) } }, r => {
      expectOutcome(r, 'a/one', 'didnotrun', 2)
    }),
    runnerCase('nothing-ran', { scope: { 'a/later': { from: 5 } }, suites: { 's.ts': suiteSource({ 'a/later': '' }) } }, r => {
      check(r.summary.ran === 0 && r.summary.pending === 1, r.output)
      check(r.exitCode === 2, `a run in which nothing ran must exit 2, got ${r.exitCode}`)
    }),
    {
      id: 'harness/runner/exit-codes',
      async run () {
        const cases: Array<[string, string, number]> = [['pass', '', 0], ['fail', 'fail("no")', 1], ['didnotrun', 'throw new DidNotRun("no")', 2]]
        for (const [label, body, code] of cases) {
          await withRoot(`exit-${label}`, { scope: { 'a/one': OK }, suites: { 's.ts': suiteSource({ 'a/one': body }, caseImports()) } }, async root => {
            const r = spawnSync(process.execPath, [path.join(REPO, 'test/run.ts'), '--root', root], { encoding: 'utf8' })
            check(r.status === code, `${label}: npm test exited ${r.status}, expected ${code}\n${r.stdout}${r.stderr}`)
            check(/^ran=\d+ passed=\d+ failed=\d+ didnotrun=\d+ awaiting=\d+ pending=\d+$/m.test(r.stdout), `${label}: no summary line`)
          })
        }
      }
    },
    runnerCase('awaiting-does-not-fail', {
      scope: { 'a/ok': OK, 'a/needs': { from: 1, needs: ['in-1'] } },
      inputs: { 'in-1': { path: 'test/fixtures/llm/in-1.json', source: 'x', imageSha256: '0' } },
      suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/needs': '' }) }
    }, r => {
      expectOutcome(r, 'a/needs', 'awaiting', 0)
      check(r.summary.awaiting === 1 && r.summary.passed === 1, r.output)
    }),
    {
      id: 'harness/runner/slow-split',
      run: () => withRoot('slow-split', {
        scope: { 'a/ok': OK, 'a/slow': { from: 1, suite: 'slow' } },
        suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/slow': '' }) }
      }, async root => {
        const fast = await runChecks({ root, slow: false })
        check(!lineOf(fast, 'a/slow') && lineOf(fast, 'a/ok')?.outcome === 'pass' && fast.exitCode === 0, `npm test: ${fast.output}`)
        const slow = await runChecks({ root, slow: true })
        check(!lineOf(slow, 'a/ok') && lineOf(slow, 'a/slow')?.outcome === 'pass' && slow.exitCode === 0, `test:slow: ${slow.output}`)
      })
    },
    runnerCase('slow-none-in-scope', {
      scope: { 'a/ok': OK, 'a/slow': { from: 5, suite: 'slow' } },
      suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/slow': '' }) }
    }, r => {
      check(r.exitCode === 0 && r.summary.ran === 0, `test:slow with no slow entry in scope must exit 0 with ran=0: ${r.output}`)
    }, true),
    runnerCase('awaiting-names-no-input', {
      scope: { 'a/ok': OK, 'a/one': OK },
      suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/one': 'throw new Awaiting("pretend an outside input is missing", [])' }, caseImports()) }
    }, r => {
      expectOutcome(r, 'a/one', 'fail', 1)
    }),
    runnerCase('awaiting-not-an-input', {
      scope: { 'a/ok': OK, 'a/one': OK },
      suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/one': 'throw new Awaiting("a build fixture is missing", ["test/fixtures/made-by-the-build.json"])' }, caseImports()) }
    }, r => {
      expectOutcome(r, 'a/one', 'fail', 1)
    }),
    runnerCase('awaiting-input-present', {
      scope: { 'a/ok': OK, 'a/one': OK },
      inputs: IN_1,
      files: { 'test/fixtures/llm/in-1.json': '{}' },
      suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/one': 'throw new Awaiting("waiting for in-1", ["in-1"])' }, caseImports()) }
    }, r => {
      expectOutcome(r, 'a/one', 'fail', 1)
    }),
    {
      id: 'harness/runner/case-timeout',
      run: () => withRoot('case-timeout', {
        scope: { 'a/ok': OK, 'a/one': OK },
        suites: { 's.ts': suiteSource({ 'a/ok': '', 'a/one': 'await new Promise(resolve => setTimeout(resolve, 5000))' }) }
      }, async root => {
        const r = await runChecks({ root, slow: false, caseTimeoutMs: 200 })
        expectOutcome(r, 'a/one', 'didnotrun', 2)
        check(/did not finish within/.test(lineOf(r, 'a/one')?.reason ?? ''), r.output)
      })
    },
    npmTestCase('process-exit-in-case', 'process.exit(0)', r => {
      check(r.status === 2, `a case that ends the process must make the run did not run (exit 2), got ${r.status}\n${r.stdout}`)
      check(/^DIDNOTRUN harness\/runner: the process exited/m.test(r.stdout), r.stdout)
      const lines = r.stdout.trim().split(/\r?\n/)
      check(SUMMARY.test(lines[lines.length - 1]), `the last line must be a summary line\n${r.stdout}`)
    }),
    npmTestCase('forged-summary-then-exit',
      '(await import("node:fs")).writeSync(1, "PASS a/two\\nran=2 passed=2 failed=0 didnotrun=0 awaiting=0 pending=0\\n"); process.exit(0)',
      r => {
        check(r.status === 2, `exit ${r.status}\n${r.stdout}`)
        check((r.stdout.match(SUMMARIES) ?? []).length === 2, `the runner must add its own summary after the forged one\n${r.stdout}`)
        check(/^DIDNOTRUN harness\/runner/m.test(r.stdout), r.stdout)
      }),
    npmTestCase('floating-async-check', '(async () => { await null; fail("a check nothing awaited") })()', r => {
      check(r.status === 1, `a failing check nothing awaited must fail the run (exit 1), got ${r.status}\n${r.stdout}`)
      check(/^FAIL harness\/unhandled: a rejected promise that nothing awaited \(last case started: a\/two\)/m.test(r.stdout), r.stdout)
      const lines = r.stdout.trim().split(/\r?\n/)
      const last = lines[lines.length - 1]
      check(SUMMARY.test(last) && /failed=1 /.test(last), `the summary must come last and count the failure\n${r.stdout}`)
    }),
    npmTestCase('late-timer-throw', 'setTimeout(() => { throw new Error("thrown by a timer after the run") }, 300)', r => {
      check(r.status === 1, `an error thrown after the summary must still fail the run (exit 1), got ${r.status}\n${r.stdout}`)
      check(/^FAIL harness\/unhandled: an exception that nothing caught/m.test(r.stdout), r.stdout)
      const lines = r.stdout.trim().split(/\r?\n/)
      check(!SUMMARY.test(lines[lines.length - 1]), `the late failure must follow the summary, so the summary is no longer last\n${r.stdout}`)
    }),
    runnerCase('provided-twice', { scope: { 'a/ok': OK }, suites: { 'one.ts': okSuite, 'two.ts': okSuite } }, r => {
      expectOutcome(r, 'a/ok', 'fail', 1)
    }),
    runnerCase('manifest-file-set', {
      scope: { 'manifest/stage2': OK },
      suites: { 'm.ts': manifestSuite('stage2') },
      files: { 'test/fixtures/stage2/a.json': '{}', 'test/fixtures/stage2/manifest.json': { 'b.json': sha256('{}') } }
    }, r => {
      expectOutcome(r, 'manifest/stage2', 'didnotrun', 2)
    }),
    runnerCase('manifest-hash-mismatch', {
      scope: { 'manifest/stage2': OK },
      suites: { 'm.ts': manifestSuite('stage2') },
      files: { 'test/fixtures/stage2/a.json': '{}', 'test/fixtures/stage2/manifest.json': { 'a.json': sha256('{ }') } }
    }, r => {
      expectOutcome(r, 'manifest/stage2', 'fail', 1)
    }),
    runnerCase('manifest-missing', {
      scope: { 'manifest/stage2': OK },
      suites: { 'm.ts': manifestSuite('stage2') },
      files: { 'test/fixtures/stage2/a.json': '{}' }
    }, r => {
      expectOutcome(r, 'manifest/stage2', 'didnotrun', 2)
    }),
    runnerCase('manifest-input-awaiting', {
      scope: { 'a/ok': OK, 'manifest/llm': OK },
      inputs: { 'llm-x': { path: 'test/fixtures/llm/llm-x.ofp.json', source: 'x', imageSha256: '0' } },
      suites: { 's.ts': okSuite, 'm.ts': manifestSuite('llm') },
      files: { 'test/fixtures/llm/corpus.json': '{}', 'test/fixtures/llm/manifest.json': { 'corpus.json': sha256('{}') } }
    }, r => {
      expectOutcome(r, 'manifest/llm', 'awaiting', 0)
    })
  ]
}
