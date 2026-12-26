// Self-tests of the gate: a throwaway git repository that passes every rule, then
// one change per test, asserting exactly which rules fail (or what is printed)
// and the exit code. The two test runs are stood in for by their output.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { check, type Case } from '../lib/case.ts'
import { BASELINE_PIN, gitRunner, runBoth, runGate, reviewClass, type ChildResult, type RuleId } from '../lib/gate.ts'
import { child, commit, editJson, git, gitIn, newRemote, originAt, passingChildren, removeRemotes } from '../lib/gate-repo.ts'
import { sha256File } from '../lib/manifest.ts'
import { LAST_STEP, PHASE_C_FROM, baselineLosses, type Baseline, type Registry } from '../lib/registry.ts'
import { sharedOut } from '../lib/shared-out.ts'
import { REPO, caseImports, makeRoot, remove, repoModule, suiteSource, tempRoot, write, type RootSpec } from '../lib/synthetic.ts'

const N = LAST_STEP
const FX = 'test/fixtures/import/fx/oracle.json'
const REJ = 'test/fixtures/import/rej/oracle.json'
const S38 = 'test/fixtures/simpledraw/samples/38-l-stair-parts.json'
const IMPORT_MANIFEST = 'test/fixtures/import/manifest.json'

const REGISTRY: Registry = {
  'a/one': { from: 1, files: ['test/expected/a.json'] },
  'a/two': { from: 12 },
  'a/slow': { from: 13, suite: 'slow' },
  'import/fx/repairs': { from: 12, files: [FX] },
  'import/fx/compare': { from: 13, files: [FX] },
  'import/rej/repairs': { from: 12, files: [REJ] },
  'import/rej/compare': { from: 13, files: [REJ] },
  'llm/files': { from: 12, min: 1, needs: ['llm-a'] },
  'manifest/import': { from: 1 },
  'sample/38/loads': { from: 4 },
  'k/this-build': { from: 16 },
  'p/later': { from: PHASE_C_FROM }
}
const INPUTS = { 'llm-a': { path: 'test/fixtures/llm/llm-a.ofp.json', source: 'a', imageSha256: '0' } }

const FILES: Record<string, string> = {
  'test/expected/a.json': '{ "a": 1 }\n',
  'test/expected/stage2-differences.json': '[]\n',
  'test/expected/ofp-defaults.json': '[]\n',
  'test/expected/fingerprints.json': '{ "w-1": { "fp": "0123456789abcdef", "status": "verified", "source": "N" } }\n',
  'test/expected/stacking.json': '{}\n',
  [IMPORT_MANIFEST]: '{}\n',
  [FX]: '{ "repairs": [], "dropped": [], "values": {}, "report": "" }\n',
  'test/fixtures/import/fx/expected.json': '{ "data": {} }\n',
  'test/fixtures/import/fx/expected.loss-report.txt': 'nothing lost\n',
  [REJ]: '{ "refused": "not JSON", "repairs": [], "dropped": [], "values": {}, "report": "" }\n',
  'test/fixtures/llm/llm-a.ofp.json': '{ "openfloorplan": "0.0.1" }\n',
  [S38]: '{ "data": {} }\n'
}

function reviewStatus (root: string): Record<string, unknown> {
  const rs: Record<string, { reviewed: object, loaded?: object }> = {}
  const sha = (rel: string) => sha256File(path.join(root, rel))
  for (const rel of Object.keys(FILES)) {
    if (rel.includes('/expected.') || rel.startsWith('test/fixtures/llm/')) continue
    rs[rel] = { reviewed: { sha256: sha(rel), by: reviewClass(rel), date: '2026-12-15' } }
  }
  rs[FX].loaded = { sha256: sha('test/fixtures/import/fx/expected.json'), date: '2026-12-15' }
  rs[REJ].loaded = { sha256: 'refused', date: '2026-12-15' }
  rs[S38].loaded = { sha256: sha(S38), date: '2026-12-15' }
  return rs
}

let template: string | undefined

// Built once per run: main with one commit, pushed to a bare repository that is
// origin, then a branch holding the baseline commit, the fixture commit (the
// sitting's records and the baseline's pin), and the sittings commit.
function buildTemplate (): string {
  if (template && fs.existsSync(template)) return template
  const root = tempRoot('gate-template')
  process.once('exit', () => remove(root))
  git(root, 'init', '-q', '--template=', '-b', 'main')
  write(root, 'README.md', 'gate self-test\n')
  git(root, 'add', 'README.md')
  git(root, 'commit', '-q', '-m', 'start')
  const origin = tempRoot('gate-template-origin')
  process.once('exit', () => remove(origin))
  git(origin, 'init', '-q', '--template=', '--bare', '-b', 'main')
  git(root, 'remote', 'add', 'origin', origin)
  git(root, 'push', '-q', 'origin', 'main')
  git(root, 'checkout', '-q', '-b', 'feature')
  write(root, 'test/scope.baseline.json', { checks: REGISTRY, inputs: INPUTS, phaseC: ['p/*'] })
  git(root, 'add', 'test/scope.baseline.json')
  git(root, 'commit', '-q', '-m', 'baseline')
  write(root, 'test/scope.json', REGISTRY)
  write(root, 'test/required-inputs.json', INPUTS)
  write(root, 'test/phase-c.json', ['p/*'])
  write(root, 'test/build-step.json', { step: N })
  for (const [rel, content] of Object.entries(FILES)) write(root, rel, content)
  write(root, 'test/review-status.json', reviewStatus(root))
  write(root, BASELINE_PIN, sha256File(path.join(root, 'test/scope.baseline.json')) + '\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'sitting 1 records')
  const sitting = git(root, 'rev-parse', 'HEAD')
  write(root, 'test/sittings.json', { 1: sitting })
  git(root, 'add', 'test/sittings.json')
  git(root, 'commit', '-q', '-m', 'sittings')
  template = root
  return root
}

const summary = (passed: number) => `ran=${passed} passed=${passed} failed=0 didnotrun=0 awaiting=0 pending=0`

interface Scenario {
  change?: (root: string) => void
  children?: (c: { normal: string[], slow: string[] }) => { normal: ChildResult, slow: ChildResult } | void
  git?: string
  // The step the gate runs through; the last unless given.
  through?: number
  failing: RuleId[]
  // Of `failing`, the rules with nothing found wrong that could not be checked (exit
  // 2 if nothing else failed).
  didNotRun?: RuleId[]
  printed?: RegExp
}

function gateCase (name: string, s: Scenario): Case {
  return {
    id: `harness/gate/${name}`,
    run () {
      const root = tempRoot(`gate-${name}`)
      const through = s.through ?? N
      try {
        fs.cpSync(buildTemplate(), root, { recursive: true })
        s.change?.(root)
        const registry = JSON.parse(fs.readFileSync(path.join(root, 'test/scope.json'), 'utf8')) as Registry
        const lines = passingChildren(registry, through)
        const custom = s.children?.(lines)
        const results = custom ?? { normal: child(lines.normal), slow: child(lines.slow) }
        const r = runGate({ root, through, git: s.git, runChild: slow => (slow ? results.slow : results.normal) })
        const failed = r.verdicts.filter(v => !v.ok).map(v => v.rule).sort()
        const want = [...s.failing].sort()
        const dnr = r.verdicts.filter(v => v.didNotRun).map(v => v.rule).sort()
        const wantDnr = [...(s.didNotRun ?? [])].sort()
        check(r.verdicts.length === 10, `expected 10 rule verdicts, got ${r.verdicts.length}\n${r.output}`)
        check(isDeepStrictEqual(failed, want), `expected rules ${want.join(', ') || 'none'} to fail; got ${failed.join(', ') || 'none'}\n${r.output}`)
        check(isDeepStrictEqual(dnr, wantDnr), `expected rules ${wantDnr.join(', ') || 'none'} not to run; got ${dnr.join(', ') || 'none'}\n${r.output}`)
        const wantExit = want.length === 0 ? 0 : want.length > wantDnr.length ? 1 : 2
        check(r.exitCode === wantExit, `exit ${r.exitCode}, expected ${wantExit}\n${r.output}`)
        if (s.printed) check(s.printed.test(r.output), `expected the output to show ${s.printed}\n${r.output}`)
      } finally {
        remove(root)
        removeRemotes()
      }
    }
  }
}

const withLines = (normal: string[], slow: string[], slowCode = 0, slowSummary: string | null = summary(slow.length)) => ({
  normal: child(normal),
  slow: { code: slowCode, stdout: [...slow, ...(slowSummary ? [slowSummary] : [])].join('\n') + '\n' }
})

// The edit rule 8 exists to catch: a later commit that drops a check from both the
// registry and the baseline, so every rule reading the baseline agrees with it.
function editBaselineInLaterCommit (r: string): string {
  const baselineCommit = git(r, 'log', '--format=%H', '--reverse', 'main..HEAD', '--', 'test/scope.baseline.json').split('\n')[0]
  editJson(r, 'test/scope.baseline.json', v => { delete v.checks['a/two'] })
  editJson(r, 'test/scope.json', v => { delete v['a/two'] })
  git(r, 'add', 'test/scope.baseline.json', 'test/scope.json')
  git(r, 'commit', '-q', '-m', 'drop a check')
  return baselineCommit
}

// A baseline with a check added, and its registry and pin to match.
function extendBaseline (r: string, change: (v: any) => void = v => { v.checks['a/three'] = { from: 17 } }): void {
  editJson(r, 'test/scope.baseline.json', change)
  editJson(r, 'test/scope.json', v => { Object.assign(v, JSON.parse(fs.readFileSync(path.join(r, 'test/scope.baseline.json'), 'utf8')).checks) })
  write(r, BASELINE_PIN, sha256File(path.join(r, 'test/scope.baseline.json')) + '\n')
}

const REASONS = 'test/scope-changes.json'
const GONE = { entry: 'a/two', what: 'gone', reason: 'it tested what is no longer built' }
const dropTwo = (r: string, reasons: unknown): void => {
  editJson(r, 'test/scope.json', v => { delete v['a/two'] })
  write(r, REASONS, reasons as object | string)
}
const REMOVED = /\nREMOVED FROM THE BASELINE a\/two \(from 12\): it tested what is no longer built\n/

export default function suite (): Case[] {
  return sharedOut(import.meta.url, [
    gateCase('clean-passes', {
      failing: [],
      printed: /baseline SHA-256: ([0-9a-f]{64})\nrule 8 pinned baseline SHA-256 \(test\/baseline\.sha256\): \1\nrule 8 base: origin refs\/heads\/main = [0-9a-f]{40}\nrule 8 merge base: [0-9a-f]{40}\nrule 8 baseline commit: [0-9a-f]{40} baseline\nrule 8 baseline SHA-256 in that commit: \1\n[\s\S]*SITTING 1: [0-9a-f]{12} .* sitting 1 records; \d+ records first appear in it/
    }),
    gateCase('build-step-behind', { change: r => write(r, 'test/build-step.json', { step: N - 1 }), failing: ['1'] }),
    gateCase('failing-case', { children: c => withLines([...c.normal.filter(l => l !== 'PASS a/one'), 'FAIL a/one: no'], c.slow), failing: ['2', '7'] }),
    gateCase('from-moved-beyond', {
      change: r => editJson(r, 'test/scope.json', v => { v['a/two'] = { from: PHASE_C_FROM, deferred: 'waits for the next build' } }),
      failing: ['3', '4']
    }),
    gateCase('deferral-within', {
      change: r => editJson(r, 'test/scope.json', v => { v['a/two'] = { from: 13, deferred: 'needs the arrangement stage' } }),
      failing: [],
      printed: /DEFERRED within the gate: a\/two 12 → 13: needs the arrangement stage/
    }),
    gateCase('min-lowered-with-reason', {
      change: r => editJson(r, 'test/scope.json', v => { v['llm/files'].min = 0; v['llm/files'].minReason = 'one image withdrawn' }),
      failing: ['3b']
    }),
    gateCase('pending-no-pattern', { change: r => editJson(r, 'test/scope.json', v => { v['q/later'] = { from: PHASE_C_FROM } }), failing: ['4'] }),
    gateCase('input-missing', { change: r => fs.rmSync(path.join(r, 'test/fixtures/llm/llm-a.ofp.json')), failing: ['5'] }),
    gateCase('llm-count-short', { change: r => editJson(r, 'test/scope.json', v => { v['llm/files'].min = 2 }), failing: ['5'] }),
    gateCase('review-hash-mismatch', { change: r => write(r, 'test/expected/a.json', '{ "a": 2 }\n'), failing: ['6a'] }),
    gateCase('files-path-missing', { change: r => fs.rmSync(path.join(r, 'test/expected/a.json')), failing: ['6a'] }),
    gateCase('import-no-load-record', { change: r => editJson(r, 'test/review-status.json', v => { delete v[FX].loaded }), failing: ['6b'] }),
    gateCase('import-load-stale', { change: r => write(r, 'test/fixtures/import/fx/expected.json', '{ "data": { "points": [] } }\n'), failing: ['6b'] }),
    gateCase('rejection-not-refused', { change: r => editJson(r, 'test/review-status.json', v => { v[REJ].loaded.sha256 = 'abc' }), failing: ['6a', '6b'] }),
    gateCase('sample-38-no-load', { change: r => editJson(r, 'test/review-status.json', v => { delete v[S38].loaded }), failing: ['6b'] }),
    gateCase('diarmid-record-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[FX].reviewed.date = '2026-12-16' }),
      failing: ['6a'],
      printed: /NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json/
    }),
    gateCase('loaded-record-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[S38].loaded.date = '2026-12-16' }),
      failing: ['6a'],
      printed: /NOT IN ANY SITTING: test\/fixtures\/simpledraw\/samples\/38-l-stair-parts\.json \(reviewed by Diarmid, loaded\)/
    }),
    gateCase('import-review-pass-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[FX].reviewed.by = 'review-pass' }),
      failing: ['6a', '6b'],
      printed: /NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json \(reviewed by review-pass/
    }),
    gateCase('by-class-mismatch', { change: r => editJson(r, 'test/review-status.json', v => { v['test/expected/a.json'].reviewed.by = 'Diarmid' }), failing: ['6a'] }),
    gateCase('by-class-import-manifest', { change: r => editJson(r, 'test/review-status.json', v => { v[IMPORT_MANIFEST].reviewed.by = 'Diarmid' }), failing: ['6a'] }),
    gateCase('by-class-case-folder', { change: r => editJson(r, 'test/review-status.json', v => { v[REJ].reviewed.by = 'review-pass' }), failing: ['6a', '6b'] }),
    gateCase('withdrawn-fingerprint', {
      change: r => editJson(r, 'test/expected/fingerprints.json', v => { v['w-1'].status = 'withdrawn'; v['w-1'].reason = 'cannot be reproduced' }),
      failing: ['6a']
    }),
    gateCase('slow-exit-1', { children: c => withLines(c.normal, c.slow, 1), failing: ['7'] }),
    gateCase('slow-no-summary', { children: c => withLines(c.normal, c.slow, 0, null), failing: ['7'] }),
    gateCase('slow-ran-zero', { children: c => withLines(c.normal, [], 0, summary(0)), failing: ['2', '7'] }),
    gateCase('baseline-two-commits', {
      change: r => {
        fs.appendFileSync(path.join(r, 'test/scope.baseline.json'), '\n')
        git(r, 'add', 'test/scope.baseline.json')
        git(r, 'commit', '-q', '-m', 'touch the baseline again')
      },
      failing: ['8']
    }),
    gateCase('baseline-tree-differs', { change: r => fs.appendFileSync(path.join(r, 'test/scope.baseline.json'), '\n'), failing: ['8'] }),
    gateCase('no-git', { git: 'git-not-installed-for-this-test', failing: ['6a', '8'], didNotRun: ['6a', '8'], printed: /\nGATE FAIL: did not run: rules 6a, 8\n/ }),
    gateCase('base-ref-missing', {
      change: r => git(r, 'remote', 'set-url', 'origin', path.join(r, 'no-such-remote')),
      failing: ['8'],
      didNotRun: ['8'],
      printed: /rule 8 DIDNOTRUN[\s\S]*cannot ask origin for refs\/heads\/main/
    }),
    gateCase('base-not-fetched', {
      change: r => {
        const bare = newRemote()
        const tree = gitIn(bare, '', 'hash-object', '-t', 'tree', '-w', '--stdin')
        const commit = git(bare, 'commit-tree', tree, '-m', 'only on the remote')
        git(bare, 'update-ref', 'refs/heads/main', commit)
        git(r, 'remote', 'set-url', 'origin', bare)
      },
      failing: ['8'],
      didNotRun: ['8'],
      printed: /is not in this repository; fetch/
    }),
    gateCase('base-not-ancestor', {
      change: r => {
        const start = git(r, 'rev-parse', 'main')
        originAt(r, { main: git(r, 'commit-tree', `${start}^{tree}`, '-p', start, '-m', 'elsewhere') })
      },
      failing: ['8'],
      printed: /is not an ancestor of HEAD/
    }),
    gateCase('baseline-deleted-and-re-added', {
      change: r => {
        git(r, 'rm', '-q', 'test/scope.baseline.json')
        git(r, 'commit', '-q', '-m', 'remove the baseline')
        const deletion = git(r, 'rev-parse', 'HEAD')
        write(r, 'test/scope.baseline.json', { checks: Object.fromEntries(Object.entries(REGISTRY).filter(([k]) => k !== 'a/two')), inputs: INPUTS, phaseC: ['p/*'] })
        editJson(r, 'test/scope.json', v => { delete v['a/two'] })
        git(r, 'add', 'test/scope.baseline.json', 'test/scope.json')
        git(r, 'commit', '-q', '-m', 'baseline')
        originAt(r, { main: deletion })
      },
      failing: ['8'],
      printed: /differs from the pinned SHA-256/
    }),
    gateCase('baseline-pin-missing', { change: r => fs.rmSync(path.join(r, BASELINE_PIN)), failing: ['8'] }),
    gateCase('baseline-edited-local-main-moved', {
      change: r => {
        const baselineCommit = editBaselineInLaterCommit(r)
        git(r, 'branch', '-f', 'main', baselineCommit)
      },
      failing: ['8'],
      printed: /touched again by [0-9a-f]{12} drop a check/
    }),
    gateCase('baseline-edited-base-moved', {
      change: r => {
        originAt(r, { main: editBaselineInLaterCommit(r) })
      },
      failing: ['8'],
      printed: /loses what main's holds: a\/two \(from 12\) is gone/
    }),
    gateCase('normal-exit-1-clean-summary', { children: c => ({ normal: { ...child(c.normal), code: 1 }, slow: child(c.slow) }), failing: ['7'] }),
    gateCase('normal-no-summary', { children: c => ({ normal: { code: 0, stdout: c.normal.join('\n') + '\n' }, slow: child(c.slow) }), failing: ['7'] }),
    gateCase('normal-two-summaries', {
      children: c => { const n = child(c.normal); return { normal: { ...n, stdout: n.stdout + summary(c.normal.length) + '\n' }, slow: child(c.slow) } },
      failing: ['7']
    }),
    gateCase('summary-disagrees-with-lines', {
      children: c => ({ normal: { code: 0, stdout: [...c.normal, summary(c.normal.length + 1)].join('\n') + '\n' }, slow: child(c.slow) }),
      failing: ['7']
    }),
    gateCase('baseline-id-unregistered', { change: r => editJson(r, 'test/scope.json', v => { delete v['a/one'] }), failing: ['3', '6a'] }),
    gateCase('baseline-id-removed-with-reason', { change: r => dropTwo(r, [GONE]), failing: [], printed: REMOVED }),
    // The reason is printed whatever else fails.
    gateCase('baseline-id-removed-gate-failing', { change: r => { dropTwo(r, [GONE]); write(r, 'test/build-step.json', { step: N - 1 }) }, failing: ['1'], printed: REMOVED }),
    gateCase('baseline-id-removed-reason-missing', { change: r => dropTwo(r, [{ entry: 'a/two', what: 'gone' }]), failing: ['3'] }),
    gateCase('baseline-id-removed-reason-blank', { change: r => dropTwo(r, [{ ...GONE, reason: '' }]), failing: ['3'] }),
    gateCase('baseline-id-removed-reason-too-short', { change: r => dropTwo(r, [{ ...GONE, reason: 'moved' }]), failing: ['3'] }),
    gateCase('baseline-id-removed-reason-by-pattern', { change: r => dropTwo(r, [{ ...GONE, entry: 'a/*' }]), failing: ['3'] }),
    gateCase('baseline-ids-removed-one-reason', {
      change: r => { dropTwo(r, [GONE]); editJson(r, 'test/scope.json', v => { delete v['k/this-build'] }) },
      failing: ['3'],
      printed: /rule 3 FAIL.*\n {2}- k\/this-build \(baseline from 16\) is no longer registered\n(?! {2}-)/
    }),
    // What went with a check is named; what another check still asks for is not.
    gateCase('baseline-id-removed-says-what-it-held', {
      change: r => {
        editJson(r, 'test/scope.json', v => { for (const id of ['llm/files', 'sample/38/loads', 'import/fx/repairs', 'import/fx/compare', 'import/rej/repairs']) delete v[id] })
        write(r, REASONS, ['llm/files', 'sample/38/loads', 'import/fx/repairs', 'import/fx/compare', 'import/rej/repairs'].map(entry => ({ ...GONE, entry })))
        editJson(r, 'test/review-status.json', v => { delete v[FX]; delete v[S38] })
      },
      failing: [],
      printed: new RegExp([
        'llm/files \\(from 12; min 1; needs llm-a\\): it tested what is no longer built\n',
        `sample/38/loads \\(from 4\\): .* NO LONGER ASKED OF THE PROJECT OWNER: the review of ${S38}, the load of sample 38\n`,
        `import/fx/compare \\(from 13; files ${FX}\\): .* NO LONGER ASKED OF THE PROJECT OWNER: the review of ${FX}, the load of import fixture fx\n`,
        `import/rej/repairs \\(from 12; files ${REJ}\\): it tested what is no longer built\n`
      ].map(l => `(?=[^]*\nREMOVED FROM THE BASELINE ${l})`).join(''))
    }),
    // A reason cannot break its line, or pass for one of the gate's.
    gateCase('baseline-id-removed-reason-escaped', { change: r => dropTwo(r, [{ ...GONE, reason: `${GONE.reason}\nGATE PASS\r\u001b[2K` }]), failing: [], printed: /BASELINE a\/two \(from 12\): it tested what is no longer built\\nGATE PASS\\r\\u001b\[2K\n/ }),
    gateCase('baseline-id-kept-with-reason', { change: r => write(r, REASONS, [GONE]), failing: ['3'], printed: /gives a reason for "a\/two gone", and that was not lost/ }),
    gateCase('baseline-id-removed-reasons-unreadable', { change: r => dropTwo(r, '['), failing: ['3'], printed: /did not run: cannot read test\/scope-changes\.json/ }),
    gateCase('reasons-not-a-list', { change: r => write(r, REASONS, {}), failing: ['3'], didNotRun: ['3'], printed: /did not run: test\/scope-changes\.json is not a list/ }),
    gateCase('import-input-changed-since-sitting', {
      change: r => {
        write(r, IMPORT_MANIFEST, { 'fx/input.ofp.json': '0'.repeat(64) })
        editJson(r, 'test/review-status.json', v => { v[IMPORT_MANIFEST].reviewed.sha256 = sha256File(path.join(r, IMPORT_MANIFEST)) })
      },
      failing: [],
      printed: /IMPORT INPUT CHANGED SINCE SITTING 1: fx\/input\.ofp\.json/
    }),
    {
      // The two runs go side by side: here each waits for the other's file, so one after
      // the other neither would finish. Each keeps its own output and exit code; one that
      // does not end has no code; and so do both when they cannot be started.
      id: 'harness/gate/runs-side-by-side',
      run () {
        const wait = (mine: string, other: string): string => `
          const fs = await import('node:fs'); const at = f => new URL('../' + f, import.meta.url)
          fs.writeFileSync(at('${mine}'), '')
          for (let i = 0; i < 1200 && !fs.existsSync(at('${other}')); i++) await new Promise(r => setTimeout(r, 50))
          check(fs.existsSync(at('${other}')), 'the other run had not started')`
        const spec = (normal: string, slow: string): RootSpec => ({
          scope: { 'a/one': { from: 1 }, 'a/two': { from: 1 }, 'a/slow': { from: 1, suite: 'slow' } },
          suites: { 's.ts': suiteSource({ 'a/one': normal, 'a/two': 'fail("no")', 'a/slow': slow }, caseImports()) },
          files: { 'test/run.ts': `import ${JSON.stringify(repoModule('test/run.ts'))}\n` }
        })
        const root = makeRoot('runs', spec(wait('normal', 'slow'), wait('slow', 'normal')))
        const hung = makeRoot('runs-hung', spec('', 'await new Promise(r => setTimeout(r, 600000))'))
        try {
          const r = runBoth(root)
          check(r.normal.code === 1 && /^PASS a\/one$/m.test(r.normal.stdout) && /^FAIL a\/two: no$/m.test(r.normal.stdout) && !/a\/slow/.test(r.normal.stdout), `the normal run: ${JSON.stringify(r.normal)}`)
          check(r.slow.code === 0 && /^PASS a\/slow$/m.test(r.slow.stdout) && !/a\/one/.test(r.slow.stdout), `the slow run: ${JSON.stringify(r.slow)}`)
          const h = runBoth(hung, 8000)
          check(h.slow.code === null && h.normal.code === 1, `a run that does not end: ${JSON.stringify(h)}`)
          const none = runBoth(path.join(root, 'nowhere'), 8000)
          check(none.normal.code !== 0 && none.slow.code !== 0 && !/^ran=/m.test(none.normal.stdout + none.slow.stdout), `runs that cannot start: ${JSON.stringify(none)}`)
        } finally {
          remove(root)
          remove(hung)
        }
      }
    },
    {
      // One gate asks git a question once, and the next asks it again.
      id: 'harness/gate/asks-git-once',
      run () {
        const root = tempRoot('gate-asks')
        try {
          fs.cpSync(buildTemplate(), root, { recursive: true })
          const ask = gitRunner(root, 'git')
          const before = ask(['rev-parse', 'HEAD']).out
          write(root, 'x.txt', 'x\n')
          const now = commit(root, 'another')
          check(before.trim() !== now && ask(['rev-parse', 'HEAD']).out === before && gitRunner(root, 'git')(['rev-parse', 'HEAD']).out.trim() === now, 'a second question was asked again, or a second gate was given the first one\'s answer')
          check(ask(['cat-file', '--batch'], 'HEAD:x.txt\n').out !== ask(['cat-file', '--batch'], 'HEAD:README.md\n').out, 'two questions that differ in what is written to git had one answer')
        } finally {
          remove(root)
        }
      }
    },
    {
      id: 'harness/gate/base-option-refused',
      run () {
        const root = tempRoot('gate-base-option')
        try {
          const r = spawnSync(process.execPath, [path.join(REPO, 'test/gate.ts'), '--through', String(N), '--root', root, '--base', 'main'], { encoding: 'utf8' })
          check(r.status === 2, `the gate must refuse --base with exit 2, got ${r.status}\n${r.stdout}${r.stderr}`)
          check(/there is no --base/.test(r.stderr), `the refusal should say why\n${r.stdout}${r.stderr}`)
          check(!/^rule /m.test(r.stdout), `the gate must not run any rule\n${r.stdout}`)
        } finally {
          remove(root)
        }
      }
    },
    // A second baseline from a side branch, taken whole by a real merge: git's own
    // short history then shows only that one.
    gateCase('baseline-from-a-merge', {
      change: r => {
        git(r, 'checkout', '-q', '-b', 'side', 'main')
        write(r, 'test/scope.baseline.json', { checks: Object.fromEntries(Object.entries(REGISTRY).filter(([k]) => k !== 'a/two')), inputs: INPUTS, phaseC: ['p/*'] })
        write(r, BASELINE_PIN, sha256File(path.join(r, 'test/scope.baseline.json')) + '\n')
        commit(r, 'another baseline')
        git(r, 'checkout', '-q', 'feature')
        git(r, 'merge', '-q', '--no-commit', '-s', 'ours', 'side')
        git(r, 'checkout', 'side', '--', 'test/scope.baseline.json', BASELINE_PIN)
        editJson(r, 'test/scope.json', v => { delete v['a/two'] })
        commit(r, 'merge side')
        check(git(r, 'log', '--format=%s', 'main..HEAD', '--', 'test/scope.baseline.json') === 'another baseline', 'git\'s short history shows more than one commit, so this tests nothing')
      },
      failing: ['8'],
      printed: /is touched again by [0-9a-f]{12} (another )?baseline; only its first commit may touch it/
    }),
    gateCase('baseline-edited-in-a-merge', {
      change: r => {
        git(r, 'checkout', '-q', '-b', 'side', 'main')
        write(r, 'side.txt', 'x\n')
        commit(r, 'a side branch')
        git(r, 'checkout', '-q', 'feature')
        git(r, 'merge', '-q', '--no-commit', '--no-ff', 'side')
        extendBaseline(r)
        commit(r, 'merge side')
      },
      failing: ['8'],
      printed: /is touched again by [0-9a-f]{12} merge side/
    }),
    gateCase('record-with-a-note', {
      change: r => editJson(r, 'test/review-status.json', v => { v['test/expected/a.json'].note = 'Reviewed and loaded in SimpleDraw by the project owner' }),
      failing: ['6a'],
      printed: /test\/expected\/a\.json: its review record has a key "note"/
    }),
    gateCase('record-key-inside', { change: r => editJson(r, 'test/review-status.json', v => { v['test/expected/a.json'].reviewed.for = 'Diarmid' }), failing: ['6a'], printed: /a key "reviewed\.for"/ }),
    gateCase('record-note-of-the-review-pass', { change: r => editJson(r, 'test/review-status.json', v => { v['test/expected/a.json'].reviewed.note = 'the counts were checked by hand' }), failing: [] }),
    gateCase('record-on-another-path', {
      change: r => editJson(r, 'test/review-status.json', v => { v['test/fixtures/Import/fx/oracle.json'] = { reviewed: { sha256: '0', by: 'review-pass', date: '2026-12-15' } } }),
      failing: ['6a'],
      printed: /test\/fixtures\/Import\/fx\/oracle\.json: has a review record, but no check or rule needs one there/
    }),
    // A check that did not run is a rule that did not run, not one that failed.
    gateCase('check-did-not-run', {
      children: c => ({ normal: child([...c.normal.filter(l => l !== 'PASS a/one'), 'DIDNOTRUN a/one: no fixture']), slow: child(c.slow) }),
      failing: ['2', '7'],
      didNotRun: ['2', '7'],
      printed: /- did not run: DIDNOTRUN a\/one: no fixture\n[\s\S]*\nGATE FAIL: did not run: rules 2, 7\n/
    }),
    gateCase('failed-and-did-not-run', {
      change: r => write(r, 'test/expected/a.json', '{ "a": 2 }\n'),
      children: c => ({ normal: child([...c.normal.filter(l => l !== 'PASS a/one'), 'AWAITING a/one: needs llm-a']), slow: child(c.slow) }),
      failing: ['2', '6a'],
      didNotRun: ['2'],
      printed: /\nGATE FAIL: rules 6a; did not run: rules 2\n/
    }),
    gateCase('review-status-unreadable', { change: r => write(r, 'test/review-status.json', '{'), failing: ['6a', '6b'], didNotRun: ['6a', '6b'] }),
    // The project owner's part alone fails 6b alone, and says how much is left.
    gateCase('owner-has-done-nothing', {
      change: r => {
        editJson(r, 'test/review-status.json', v => { for (const p of [FX, REJ, S38]) delete v[p] })
        fs.rmSync(path.join(r, 'test/sittings.json'))
      },
      failing: ['6b'],
      printed: /THE PROJECT OWNER'S: reviews missing 3, out of date 0; loads missing 3, out of date 0\n[\s\S]*\nGATE FAIL: rules 6b\n/
    }),
    gateCase('owner-record-no-sittings', { change: r => fs.rmSync(path.join(r, 'test/sittings.json')), failing: ['6a'], printed: /NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json/ }),
    gateCase('sitting-commit-unknown', { change: r => write(r, 'test/sittings.json', { 1: '0'.repeat(40) }), failing: ['6a'], didNotRun: ['6a'] }),
    gateCase('sitting-not-a-hash', {
      change: r => {
        editJson(r, 'test/review-status.json', v => { v[FX].reviewed.date = '2026-12-16' })
        write(r, 'test/sittings.json', { 1: 'HEAD' })
        commit(r, 'a sitting nobody held')
      },
      failing: ['6a'],
      printed: /sitting 1: "HEAD" is not a commit's full hash/
    }),
    // The files to load are the agents' to make, whether or not one is loaded yet.
    gateCase('import-no-expected-file', {
      change: r => {
        editJson(r, 'test/review-status.json', v => { delete v[FX].loaded })
        fs.rmSync(path.join(r, 'test/fixtures/import/fx/expected.json'))
      },
      failing: ['6a', '6b'],
      printed: /import fixture fx has no expected\.json/
    }),
    gateCase('import-no-expected-report', { change: r => fs.rmSync(path.join(r, 'test/fixtures/import/fx/expected.loss-report.txt')), failing: ['6a'], printed: /import fixture fx has no expected\.loss-report\.txt/ }),
    // One not whole yet has no file to load, and is named; at the step it is whole, it must.
    ...([[15, ['6b']], [16, ['6a', '6b']]] as const).map(([through, failing]) => gateCase(`import-not-whole-yet-${through}`, {
      change: r => {
        const oracle = 'test/fixtures/import/llm-own-sketch-2/oracle.json'
        write(r, oracle, '{ "repairs": [] }\n')
        editJson(r, 'test/scope.json', v => { v['import/llm-own-sketch-2/compare'] = { from: 13, files: [oracle] } })
      },
      through,
      failing: [...failing],
      printed: through === 15 ? /NOT FROZEN until step 16, when every kind it holds is converted: import fixture llm-own-sketch-2/ : /import fixture llm-own-sketch-2 has no expected\.json/
    })),
    // Main holds a baseline, from an earlier build.
    gateCase('main-baseline-kept', {
      change: r => originAt(r, { main: git(r, 'rev-parse', 'HEAD') }),
      failing: [],
      printed: /rule 8 baseline commit: none on this branch; it is main's/
    }),
    gateCase('main-baseline-edited-uncommitted', {
      change: r => {
        originAt(r, { main: git(r, 'rev-parse', 'HEAD') })
        extendBaseline(r)
      },
      failing: ['8'],
      printed: /differs from main's \([0-9a-f]{12}\), and no commit changes it/
    }),
    gateCase('main-baseline-extended', {
      change: r => {
        originAt(r, { main: git(r, 'rev-parse', 'HEAD') })
        extendBaseline(r, v => { v.checks['k/this-build'].from = 17; v.phaseC = ['p/*', 'q/*'] })
        commit(r, 'extend the baseline')
      },
      failing: [],
      printed: /rule 8 CHANGED from main's baseline: k\/this-build: \{"from":16\} → \{"from":17\}\nrule 8 CHANGED from main's baseline: phaseC: 1 patterns → 2/
    }),
    gateCase('main-baseline-loses-a-check', {
      change: r => {
        originAt(r, { main: git(r, 'rev-parse', 'HEAD') })
        editJson(r, 'test/scope.json', v => { delete v['a/two'] })
        extendBaseline(r, v => { delete v.checks['a/two'] })
        commit(r, 'write the baseline without one')
      },
      failing: ['8'],
      printed: /loses what main's holds: a\/two \(from 12\) is gone/
    }),
    gateCase('main-baseline-extended-pin-old', {
      change: r => {
        originAt(r, { main: git(r, 'rev-parse', 'HEAD') })
        const pin = fs.readFileSync(path.join(r, BASELINE_PIN), 'utf8')
        extendBaseline(r)
        write(r, BASELINE_PIN, pin)
        commit(r, 'extend the baseline')
      },
      failing: ['8'],
      printed: /differs from the pinned SHA-256/
    }),
    gateCase('main-baseline-extended-twice', {
      change: r => {
        originAt(r, { main: git(r, 'rev-parse', 'HEAD') })
        extendBaseline(r)
        commit(r, 'extend the baseline')
        extendBaseline(r, v => { v.checks['a/four'] = { from: 17 } })
        commit(r, 'extend it again')
      },
      failing: ['8'],
      printed: /touched again by [0-9a-f]{12} extend it again/
    }),
    {
      // Each way a baseline can give up what main's holds is a loss; a change to an
      // entry of this build's own steps is only named.
      id: 'harness/gate/baseline-losses',
      run (c) {
        const mains: Baseline = {
          checks: { 'c/kept': { from: 12, min: 2, files: ['f'], needs: ['in-1'] }, 'o/own': { from: 16, min: 2, files: ['f'] } },
          inputs: { 'in-1': { path: 'p', source: 's', imageSha256: '0' } },
          phaseC: ['p/*']
        }
        const losses = (f: (b: Baseline) => void): ReturnType<typeof baselineLosses> => { const b = structuredClone(mains); f(b); return baselineLosses(mains, b) }
        const same = losses(() => {})
        check(same.losses.length === 0 && same.changes.length === 0, `the same baseline: ${JSON.stringify(same)}`)
        const bad: [string, (b: Baseline) => void][] = [
          ['gone', b => { delete b.checks['c/kept'] }],
          ['later, with a reason', b => { b.checks['c/kept'].from = 13; b.checks['c/kept'].deferred = 'needs the arrangement stage, built later' }],
          ['min lowered, with a reason', b => { b.checks['c/kept'].min = 1; b.checks['c/kept'].minReason = 'one image was withdrawn by its owner' }],
          ['min gone', b => { delete b.checks['c/kept'].min }],
          ['files path gone', b => { b.checks['c/kept'].files = [] }],
          ['need gained', b => { b.checks['c/kept'].needs = ['in-1', 'in-2'] }],
          ['input gone', b => { b.inputs = {} }],
          ['input from another source', b => { b.inputs['in-1'].source = 'x' }]
        ]
        for (const [what, f] of bad) { check(losses(f).losses.length === 1, `${what}: ${JSON.stringify(losses(f))}`); c.count(1) }
        const fine: [string, (b: Baseline) => void, number][] = [
          ['added', b => { b.checks['n/new'] = { from: 17 } }, 0],
          ['earlier', b => { b.checks['c/kept'].from = 11 }, 1],
          ['this build\'s own, gone', b => { delete b.checks['o/own'] }, 1],
          ['this build\'s own, later, min and files dropped', b => { b.checks['o/own'] = { from: 18 } }, 1],
          ['phase C list emptied', b => { b.phaseC = [] }, 1]
        ]
        for (const [what, f, n] of fine) { const r = losses(f); check(r.losses.length === 0 && r.changes.length === n, `${what}: ${JSON.stringify(r)}`); c.count(1) }
      }
    },
    gateCase('id-in-two-lines', { children: c => withLines([...c.normal, 'PASS a/one'], c.slow), failing: ['2'] })
  ])
}
