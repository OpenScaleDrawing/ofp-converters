// Self-tests of the gate: a throwaway git repository that passes every rule, then
// one change per test, asserting exactly which rules fail (or what is printed)
// and the exit code. The two test runs are stood in for by their output.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { check, type Case } from '../lib/case.ts'
import { runGate, reviewClass, type ChildResult, type RuleId } from '../lib/gate.ts'
import { sha256File } from '../lib/manifest.ts'
import type { Registry } from '../lib/registry.ts'
import { remove, tempRoot, write } from '../lib/synthetic.ts'

const N = 15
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
  'p/later': { from: 16 }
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
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=gate-test', '-c', 'user.email=gate-test@example.invalid', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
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

// Built once per run: main with one commit, then a branch holding the baseline
// commit, the fixture commit (the sitting's records), and the sittings commit.
function buildTemplate (): string {
  if (template && fs.existsSync(template)) return template
  const root = tempRoot('gate-template')
  process.once('exit', () => remove(root))
  git(root, 'init', '-q', '-b', 'main')
  write(root, 'README.md', 'gate self-test\n')
  git(root, 'add', 'README.md')
  git(root, 'commit', '-q', '-m', 'start')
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

interface Scenario {
  change?: (root: string) => void
  children?: (c: { normal: string[], slow: string[] }) => { normal: ChildResult, slow: ChildResult } | void
  git?: string
  failing: RuleId[]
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
        const results = custom ?? {
          normal: { code: 0, stdout: [...lines.normal, summary(lines.normal.length)].join('\n') + '\n' },
          slow: { code: 0, stdout: [...lines.slow, summary(lines.slow.length)].join('\n') + '\n' }
        }
        const r = runGate({ root, through: N, base: 'main', git: s.git, runChild: slow => (slow ? results.slow : results.normal) })
        const failed = r.verdicts.filter(v => !v.ok).map(v => v.rule).sort()
        const want = [...s.failing].sort()
        check(r.verdicts.length === 9, `expected 9 rule verdicts, got ${r.verdicts.length}\n${r.output}`)
        check(isDeepStrictEqual(failed, want), `expected rules ${want.join(', ') || 'none'} to fail; got ${failed.join(', ') || 'none'}\n${r.output}`)
        check(r.exitCode === (want.length ? 1 : 0), `exit ${r.exitCode}\n${r.output}`)
        if (s.printed) check(s.printed.test(r.output), `expected the output to show ${s.printed}\n${r.output}`)
      } finally {
        remove(root)
      }
    }
  }
}

const withLines = (normal: string[], slow: string[], slowCode = 0, slowSummary: string | null = summary(slow.length)) => ({
  normal: { code: 0, stdout: [...normal, summary(normal.length)].join('\n') + '\n' },
  slow: { code: slowCode, stdout: [...slow, ...(slowSummary ? [slowSummary] : [])].join('\n') + '\n' }
})

export default function suite (): Case[] {
  return [
    gateCase('clean-passes', { failing: [], printed: /SITTING 1: [0-9a-f]{12} .* sitting 1 records; \d+ records first appear in it[\s\S]*baseline SHA-256: [0-9a-f]{64}|baseline SHA-256: [0-9a-f]{64}[\s\S]*SITTING 1: / }),
    gateCase('build-step-behind', { change: r => write(r, 'test/build-step.json', { step: 14 }), failing: ['1'] }),
    gateCase('failing-case', { children: c => withLines([...c.normal.filter(l => l !== 'PASS a/one'), 'FAIL a/one: no'], c.slow), failing: ['2'] }),
    gateCase('from-moved-beyond', {
      change: r => editJson(r, 'test/scope.json', v => { v['a/two'] = { from: 16, deferred: 'waits for the next build' } }),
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
    gateCase('pending-no-pattern', { change: r => editJson(r, 'test/scope.json', v => { v['q/later'] = { from: 16 } }), failing: ['4'] }),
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
    gateCase('no-git', { git: 'git-not-installed-for-this-test', failing: ['6', '8'] }),
    gateCase('id-in-two-lines', { children: c => withLines([...c.normal, 'PASS a/one'], c.slow), failing: ['2'] })
  ]
}
