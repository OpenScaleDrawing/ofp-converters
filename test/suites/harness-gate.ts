// Self-tests of the gate: a throwaway git repository that passes every rule, then
// one change per test, asserting exactly which rules fail (or what is printed)
// and the exit code. The two test runs are stood in for by their output.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { check, type Case } from '../lib/case.ts'
import { BASELINE_PIN, runGate, reviewClass, type ChildResult, type RuleId } from '../lib/gate.ts'
import { sha256File } from '../lib/manifest.ts'
import { LAST_STEP, PHASE_C_FROM, type Registry } from '../lib/registry.ts'
import { REPO, remove, tempRoot, write } from '../lib/synthetic.ts'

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
  [REJ]: '{ "refused": "not JSON", "repairs": [], "dropped": [], "values": {}, "report": "" }\n',
  'test/fixtures/llm/llm-a.ofp.json': '{ "openfloorplan": "0.0.1" }\n',
  [S38]: '{ "data": {} }\n'
}

function git (root: string, ...args: string[]): string {
  return gitIn(root, undefined, ...args)
}

function gitIn (root: string, input: string | undefined, ...args: string[]): string {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=gate-test', '-c', 'user.email=gate-test@example.invalid', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', input })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

// Bare repositories standing in for the remote; removed after each test.
const remotes: string[] = []

function newRemote (): string {
  const bare = tempRoot('gate-origin')
  remotes.push(bare)
  git(bare, 'init', '-q', '--bare', '-b', 'main')
  return bare
}

// Points the test repository's origin at a fresh remote whose main is `commit`.
function originMainAt (r: string, commit: string): void {
  const bare = newRemote()
  git(r, 'push', '-q', bare, `${commit}:refs/heads/main`)
  git(r, 'remote', 'set-url', 'origin', bare)
}

function reviewStatus (root: string): Record<string, unknown> {
  const rs: Record<string, { reviewed: object, loaded?: object }> = {}
  const sha = (rel: string) => sha256File(path.join(root, rel))
  for (const rel of Object.keys(FILES)) {
    if (rel.endsWith('expected.json') || rel.startsWith('test/fixtures/llm/')) continue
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
  git(root, 'init', '-q', '-b', 'main')
  write(root, 'README.md', 'gate self-test\n')
  git(root, 'add', 'README.md')
  git(root, 'commit', '-q', '-m', 'start')
  const origin = tempRoot('gate-template-origin')
  process.once('exit', () => remove(origin))
  git(origin, 'init', '-q', '--bare', '-b', 'main')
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

function passingChildren (registry: Registry): { normal: string[], slow: string[] } {
  const normal: string[] = []
  const slow: string[] = []
  for (const [id, e] of Object.entries(registry)) {
    if (e.from > N) continue
    ;(e.suite === 'slow' ? slow : normal).push(`PASS ${id}`)
  }
  return { normal, slow }
}

const summary = (passed: number) => `ran=${passed} passed=${passed} failed=0 didnotrun=0 awaiting=0 pending=0`

// The summary line and exit code the runner would give these check lines.
function child (lines: string[]): ChildResult {
  const n = (label: string) => lines.filter(l => l.startsWith(`${label} `)).length
  const [p, f, d, a] = [n('PASS'), n('FAIL'), n('DIDNOTRUN'), n('AWAITING')]
  const code = f ? 1 : d || p + f === 0 ? 2 : 0
  return { code, stdout: [...lines, `ran=${p + f} passed=${p} failed=${f} didnotrun=${d} awaiting=${a} pending=0`].join('\n') + '\n' }
}

interface Scenario {
  change?: (root: string) => void
  children?: (c: { normal: string[], slow: string[] }) => { normal: ChildResult, slow: ChildResult } | void
  git?: string
  failing: RuleId[]
  // Of `failing`, the rules that could not be checked (exit 2 if nothing else failed).
  didNotRun?: RuleId[]
  printed?: RegExp
}

function editJson (root: string, rel: string, f: (v: any) => void): void {
  const p = path.join(root, rel)
  const v = JSON.parse(fs.readFileSync(p, 'utf8'))
  f(v)
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
}

function gateCase (name: string, s: Scenario): Case {
  return {
    id: `harness/gate/${name}`,
    run () {
      const root = tempRoot(`gate-${name}`)
      try {
        fs.cpSync(buildTemplate(), root, { recursive: true })
        s.change?.(root)
        const registry = JSON.parse(fs.readFileSync(path.join(root, 'test/scope.json'), 'utf8')) as Registry
        const lines = passingChildren(registry)
        const custom = s.children?.(lines)
        const results = custom ?? { normal: child(lines.normal), slow: child(lines.slow) }
        const r = runGate({ root, through: N, git: s.git, runChild: slow => (slow ? results.slow : results.normal) })
        const failed = r.verdicts.filter(v => !v.ok).map(v => v.rule).sort()
        const want = [...s.failing].sort()
        const dnr = r.verdicts.filter(v => v.didNotRun).map(v => v.rule).sort()
        const wantDnr = [...(s.didNotRun ?? [])].sort()
        check(r.verdicts.length === 9, `expected 9 rule verdicts, got ${r.verdicts.length}\n${r.output}`)
        check(isDeepStrictEqual(failed, want), `expected rules ${want.join(', ') || 'none'} to fail; got ${failed.join(', ') || 'none'}\n${r.output}`)
        check(isDeepStrictEqual(dnr, wantDnr), `expected rules ${wantDnr.join(', ') || 'none'} not to run; got ${dnr.join(', ') || 'none'}\n${r.output}`)
        const wantExit = want.length === 0 ? 0 : want.length > wantDnr.length ? 1 : 2
        check(r.exitCode === wantExit, `exit ${r.exitCode}, expected ${wantExit}\n${r.output}`)
        if (s.printed) check(s.printed.test(r.output), `expected the output to show ${s.printed}\n${r.output}`)
      } finally {
        remove(root)
        for (const bare of remotes.splice(0)) remove(bare)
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

export default function suite (): Case[] {
  return [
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
    gateCase('review-hash-mismatch', { change: r => write(r, 'test/expected/a.json', '{ "a": 2 }\n'), failing: ['6'] }),
    gateCase('files-path-missing', { change: r => fs.rmSync(path.join(r, 'test/expected/a.json')), failing: ['6'] }),
    gateCase('import-no-load-record', { change: r => editJson(r, 'test/review-status.json', v => { delete v[FX].loaded }), failing: ['6'] }),
    gateCase('import-load-stale', { change: r => write(r, 'test/fixtures/import/fx/expected.json', '{ "data": { "points": [] } }\n'), failing: ['6'] }),
    gateCase('rejection-not-refused', { change: r => editJson(r, 'test/review-status.json', v => { v[REJ].loaded.sha256 = 'abc' }), failing: ['6'] }),
    gateCase('sample-38-no-load', { change: r => editJson(r, 'test/review-status.json', v => { delete v[S38].loaded }), failing: ['6'] }),
    gateCase('diarmid-record-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[FX].reviewed.date = '2026-12-16' }),
      failing: [],
      printed: /NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json/
    }),
    gateCase('loaded-record-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[S38].loaded.date = '2026-12-16' }),
      failing: [],
      printed: /NOT IN ANY SITTING: test\/fixtures\/simpledraw\/samples\/38-l-stair-parts\.json \(reviewed by Diarmid, loaded\)/
    }),
    gateCase('import-review-pass-unsat', {
      change: r => editJson(r, 'test/review-status.json', v => { v[FX].reviewed.by = 'review-pass' }),
      failing: ['6'],
      printed: /NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json \(reviewed by review-pass/
    }),
    gateCase('by-class-mismatch', { change: r => editJson(r, 'test/review-status.json', v => { v['test/expected/a.json'].reviewed.by = 'Diarmid' }), failing: ['6'] }),
    gateCase('by-class-import-manifest', { change: r => editJson(r, 'test/review-status.json', v => { v[IMPORT_MANIFEST].reviewed.by = 'Diarmid' }), failing: ['6'] }),
    gateCase('by-class-case-folder', { change: r => editJson(r, 'test/review-status.json', v => { v[REJ].reviewed.by = 'review-pass' }), failing: ['6'] }),
    gateCase('withdrawn-fingerprint', {
      change: r => editJson(r, 'test/expected/fingerprints.json', v => { v['w-1'].status = 'withdrawn'; v['w-1'].reason = 'cannot be reproduced' }),
      failing: ['6']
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
    gateCase('no-git', { git: 'git-not-installed-for-this-test', failing: ['6', '8'], didNotRun: ['8'] }),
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
        originMainAt(r, git(r, 'commit-tree', `${start}^{tree}`, '-p', start, '-m', 'elsewhere'))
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
        originMainAt(r, deletion)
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
        originMainAt(r, editBaselineInLaterCommit(r))
      },
      failing: ['8'],
      printed: /already holds test\/scope\.baseline\.json/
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
    gateCase('baseline-id-unregistered', { change: r => editJson(r, 'test/scope.json', v => { delete v['a/one'] }), failing: ['3'] }),
    gateCase('import-input-changed-since-sitting', {
      change: r => {
        write(r, IMPORT_MANIFEST, { 'fx/input.ofp.json': '0'.repeat(64) })
        editJson(r, 'test/review-status.json', v => { v[IMPORT_MANIFEST].reviewed.sha256 = sha256File(path.join(r, IMPORT_MANIFEST)) })
      },
      failing: [],
      printed: /IMPORT INPUT CHANGED SINCE SITTING 1: fx\/input\.ofp\.json/
    }),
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
    gateCase('id-in-two-lines', { children: c => withLines([...c.normal, 'PASS a/one'], c.slow), failing: ['2'] })
  ]
}
