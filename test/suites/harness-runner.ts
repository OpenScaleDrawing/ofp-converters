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

export default function suite (): Case[] {
  return [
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
