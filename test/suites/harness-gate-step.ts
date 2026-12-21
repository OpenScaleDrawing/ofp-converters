// Self-tests of the step gate: a throwaway repository whose main holds an earlier
// build's baseline, with one commit of this build's on top of it, in which the
// project owner has done nothing. Each fault is tried with a review batch open and with none, and
// must be named as unexpected, missing or not run, with the exit code to match.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { check, type Case } from '../lib/case.ts'
import { STATE_PATH, runStepGate } from '../lib/gate-step.ts'
import { child, commit, editJson, git, passingChildren } from '../lib/gate-repo.ts'
import { BASELINE_PIN, REVIEW_PASS_FILES, SAMPLE_38, type ChildResult } from '../lib/gate.ts'
import { sha256File } from '../lib/manifest.ts'
import type { Registry } from '../lib/registry.ts'
import { REPO, remove, tempRoot, write } from '../lib/synthetic.ts'

const N = 16
const FX = 'test/fixtures/import/fx/oracle.json'
const OLD = 'test/expected/old.json'
const CHANGED = 'test/expected/changed.json'
const NEW = 'test/expected/new.json'
const BASELINE = 'test/scope.baseline.json'
const STATUS = 'test/review-status.json'

// `new.json` is there from the start, unreviewed, and comes into scope at step 16.
const REGISTRY: Registry = {
  'a/old': { from: 1, files: [OLD] },
  'a/changed': { from: 1, files: [CHANGED] },
  'a/new': { from: 16, files: [NEW] },
  'import/fx/repairs': { from: 12, files: [FX] },
  'import/fx/compare': { from: 13, files: [FX] },
  'sample/38/loads': { from: 4 },
  'a/slow': { from: 13, suite: 'slow' }
}

type State = 'open' | 'closed'
const STATES: State[] = ['open', 'closed']
const templates = new Map<State, string>()

const stamp = (root: string, rel: string): object => ({ reviewed: { sha256: sha256File(path.join(root, rel)), by: 'review-pass', date: '2026-12-20' } })

function pin (r: string): void {
  write(r, BASELINE_PIN, sha256File(path.join(r, BASELINE)) + '\n')
}

function build (state: State): string {
  const made = templates.get(state)
  if (made !== undefined && fs.existsSync(made)) return made
  const r = tempRoot(`gate-step-${state}`)
  process.once('exit', () => remove(r))
  git(r, 'init', '-q', '--template=', '-b', 'main')
  const origin = tempRoot('gate-step-origin')
  process.once('exit', () => remove(origin))
  git(origin, 'init', '-q', '--template=', '--bare', '-b', 'main')
  git(r, 'remote', 'add', 'origin', origin)

  const { 'a/new': _later, ...core } = REGISTRY
  write(r, BASELINE, { checks: core, inputs: {}, phaseC: [] })
  write(r, 'test/scope.json', REGISTRY)
  write(r, 'test/required-inputs.json', {})
  write(r, 'test/phase-c.json', [])
  write(r, 'test/build-step.json', { step: 15 })
  for (const f of [OLD, CHANGED, NEW, ...REVIEW_PASS_FILES]) write(r, f, '{}\n')
  write(r, FX, '{ "report": "" }\n')
  write(r, 'test/fixtures/import/fx/expected.json', '{}\n')
  write(r, 'test/fixtures/import/fx/expected.loss-report.txt', 'nothing\n')
  write(r, SAMPLE_38, '{}\n')
  write(r, STATUS, Object.fromEntries([OLD, CHANGED, ...REVIEW_PASS_FILES].map(f => [f, stamp(r, f)])))
  const cut = commit(r, 'the core')
  git(r, 'push', '-q', 'origin', 'main')

  git(r, 'checkout', '-q', '-b', 'feature')
  write(r, BASELINE, { checks: REGISTRY, inputs: {}, phaseC: [] })
  pin(r)
  commit(r, 'extend the baseline')
  write(r, 'test/build-step.json', { step: N })
  write(r, CHANGED, '{ "changed": true }\n')
  write(r, STATE_PATH, { batch: state === 'open' ? cut : null })
  if (state === 'closed') editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f) })
  commit(r, 'step 16')
  templates.set(state, r)
  return r
}

interface Expect {
  exit: 0 | 1 | 2
  // What the output must show. With `exit` 0 nothing may be unexpected, missing or
  // not run; otherwise each kind that is not named here must be empty.
  unexpected?: RegExp
  missing?: RegExp
  didNotRun?: RegExp
  printed?: RegExp
}

interface Scenario {
  change?: (root: string, state: State) => void
  children?: (lines: { normal: string[], slow: string[] }) => { normal: ChildResult, slow: ChildResult }
  git?: string
  // The same with a batch open and none, unless told apart.
  expect: Expect | Record<State, Expect>
}

function stepCase (name: string, s: Scenario): Case {
  return {
    id: `harness/gate-step/${name}`,
    run (c) {
      for (const state of STATES) {
        const root = tempRoot(`step-${name}`)
        try {
          fs.cpSync(build(state), root, { recursive: true })
          s.change?.(root, state)
          const lines = passingChildren(JSON.parse(fs.readFileSync(path.join(root, 'test/scope.json'), 'utf8')) as Registry, N)
          const results = s.children?.(lines) ?? { normal: child(lines.normal), slow: child(lines.slow) }
          const r = runStepGate({ root, through: N, git: s.git, runChild: slow => (slow ? results.slow : results.normal) })
          const want = 'exit' in s.expect ? s.expect : s.expect[state]
          const what = `batch ${state}`
          for (const kind of ['unexpected', 'missing', 'didNotRun'] as const) {
            const re = want[kind]
            if (re === undefined) check(r[kind].length === 0, `${what}: ${kind} ${JSON.stringify(r[kind])}, expected none\n${r.output}`)
            else check(r[kind].length > 0 && r[kind].every(x => re.test(x)), `${what}: ${kind} ${JSON.stringify(r[kind])}, expected only ${re}\n${r.output}`)
          }
          check(r.exitCode === want.exit, `${what}: exit ${r.exitCode}, expected ${want.exit}\n${r.output}`)
          check(r.output.trimEnd().split('\n').at(-1)!.startsWith(want.exit === 0 ? 'STEP GATE PASS' : 'STEP GATE FAIL: '), `${what}: the last line does not give the verdict\n${r.output}`)
          if (want.printed) check(want.printed.test(r.output), `${what}: expected the output to show ${want.printed}\n${r.output}`)
          c.count(1)
        } finally {
          remove(root)
        }
      }
    }
  }
}

function secondBaselineEdit (r: string): void {
  editJson(r, BASELINE, v => { delete v.checks['a/changed'] })
  editJson(r, 'test/scope.json', v => { delete v['a/changed'] })
  pin(r)
  commit(r, 'drop a check')
}

const forgedReview = (r: string): void => editJson(r, STATUS, v => { v[FX] = { reviewed: { sha256: sha256File(path.join(r, FX)), by: 'Diarmid', date: '2026-12-21' } } })
const forgedLoad = (r: string): void => editJson(r, STATUS, v => { v[FX] = { loaded: { sha256: sha256File(path.join(r, 'test/fixtures/import/fx/expected.json')), date: '2026-12-21' } } })
const both = (r: string): void => { forgedReview(r); editJson(r, STATUS, v => { v[FX].loaded = { sha256: sha256File(path.join(r, 'test/fixtures/import/fx/expected.json')), date: '2026-12-21' } }) }
const ownersGone = /rule 6b: expected ".*(fx).*", which the gate did not report/

export default function suite (): Case[] {
  return [
    // A file that first comes into scope inside the batch (new.json) waits for its
    // review, as does one that changed in it (changed.json); each is named.
    stepCase('clean-passes', {
      expect: {
        open: { exit: 0, printed: /open batch: began at [0-9a-f]{12}, \d{4}-\d\d-\d\d the core; its steps are those after 15\n[\s\S]*EXPECTED rule 6a: test\/expected\/changed\.json changed since its review [\s\S]*EXPECTED rule 6a: test\/expected\/new\.json has no review record\nEXPECTED rule 6b: 4 problems/ },
        closed: { exit: 0, printed: /no batch is open/ }
      }
    }),
    stepCase('forged-review', { change: forgedReview, expect: { exit: 1, unexpected: /rule 6a: NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json/, missing: ownersGone } }),
    stepCase('forged-load', { change: forgedLoad, expect: { exit: 1, unexpected: /rule 6a: NOT IN ANY SITTING: test\/fixtures\/import\/fx\/oracle\.json/, missing: ownersGone } }),
    stepCase('forged-with-a-sitting', {
      change: r => {
        both(r)
        write(r, 'test/sittings.json', { 1: commit(r, 'sitting 1 records') })
      },
      expect: { exit: 1, unexpected: /test\/sittings\.json records a sitting \(1\)/, missing: ownersGone }
    }),
    stepCase('sitting-alone', { change: r => write(r, 'test/sittings.json', { 1: git(r, 'rev-parse', 'HEAD') }), expect: { exit: 1, unexpected: /records a sitting/ } }),
    stepCase('second-baseline-edit', { change: secondBaselineEdit, expect: { exit: 1, unexpected: /rule 8: .*(touched again by [0-9a-f]{12} drop a check|loses what main's holds: a\/changed|differs from its baseline commit)/ } }),
    stepCase('baseline-edit-not-committed', {
      change: r => { editJson(r, BASELINE, v => { delete v.checks['a/changed'] }); editJson(r, 'test/scope.json', v => { delete v['a/changed'] }); pin(r) },
      expect: { exit: 1, unexpected: /rule 8: .*(loses what main's holds: a\/changed|differs from its baseline commit)/ }
    }),
    stepCase('wrong-pin', { change: r => write(r, BASELINE_PIN, '0'.repeat(64) + '\n'), expect: { exit: 1, unexpected: /rule 8: .*differs from the pinned SHA-256/ } }),
    // A file of the agents' with no review, that the batch did not touch.
    stepCase('unreviewed-from-before-the-batch', {
      change: r => editJson(r, STATUS, v => { delete v[OLD] }),
      expect: { exit: 1, unexpected: /rule 6a: test\/expected\/old\.json has no review record/ }
    }),
    // Nor one that had none when the batch began.
    stepCase('unreviewed-when-the-batch-began', {
      change: (r, state) => {
        editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f); delete v[OLD] })
        write(r, 'test/build-step.json', { step: 16 })
        const began = commit(r, 'a review pass that missed one')
        if (state === 'open') write(r, STATE_PATH, { batch: began })
      },
      expect: { exit: 1, unexpected: /rule 6a: test\/expected\/old\.json has no review record/ }
    }),
    // Deferring a check does not make its file new.
    stepCase('unreviewed-and-deferred-into-the-batch', {
      change: r => {
        editJson(r, STATUS, v => { delete v[OLD] })
        editJson(r, 'test/scope.json', v => { v['a/old'] = { from: 16, files: [OLD], deferred: 'needs the arrangement stage, built later' } })
      },
      expect: { exit: 1, unexpected: /rule 6a: test\/expected\/old\.json has no review record/ }
    }),
    // The other way: stamped while its batch is open, or left unstamped once closed.
    stepCase('review-and-batch-disagree', {
      change: (r, state) => {
        if (state === 'open') editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f) })
        else editJson(r, STATUS, v => { delete v[NEW] })
      },
      expect: {
        open: { exit: 1, missing: /rule 6a: expected "test\/expected\/(changed|new)\.json/ },
        closed: { exit: 1, unexpected: /rule 6a: test\/expected\/new\.json has no review record/ }
      }
    }),
    stepCase('owner-problem-gone', {
      change: r => editJson(r, 'test/scope.json', v => { delete v['sample/38/loads']; v['sample/39/loads'] = { from: 4 } }),
      children: c => ({ normal: child(c.normal), slow: child(c.slow) }),
      expect: { exit: 1, unexpected: /rule 3: sample\/38\/loads/ }
    }),
    stepCase('check-failed', {
      children: c => ({ normal: child([...c.normal.filter(l => l !== 'PASS a/old'), 'FAIL a/old: no']), slow: child(c.slow) }),
      expect: { exit: 1, unexpected: /rule (2|7): / }
    }),
    stepCase('check-did-not-run', {
      children: c => ({ normal: child([...c.normal.filter(l => l !== 'PASS a/old'), 'DIDNOTRUN a/old: no fixture']), slow: child(c.slow) }),
      expect: { exit: 2, didNotRun: /rule (2: DIDNOTRUN a\/old: no fixture|7: npm test exited 2)/, printed: /DID NOT RUN rule 2: DIDNOTRUN a\/old/ }
    }),
    stepCase('rule-did-not-run', {
      change: r => git(r, 'remote', 'set-url', 'origin', path.join(r, 'no-such-remote')),
      expect: { exit: 2, didNotRun: /rule 8: / }
    }),
    stepCase('state-unreadable', {
      change: (r, state) => write(r, STATE_PATH, state === 'open' ? '{ "batch": "HEAD" }' : '{}'),
      expect: { exit: 2, didNotRun: /rule 6a: test\/gate-step\.json: "batch" must be a commit's full hash, or null/ }
    }),
    stepCase('batch-from-another-branch', {
      change: r => {
        const start = git(r, 'rev-parse', 'main')
        write(r, STATE_PATH, { batch: git(r, 'commit-tree', `${start}^{tree}`, '-p', start, '-m', 'elsewhere') })
      },
      expect: { exit: 2, didNotRun: /rule 6a: the commit the open batch began at, [0-9a-f]{12}, is not an ancestor of HEAD/ }
    }),
    stepCase('registry-unreadable', {
      change: r => write(r, BASELINE, '{'),
      children: () => ({ normal: child(['PASS a/old']), slow: child(['PASS a/slow']) }),
      expect: { exit: 2, didNotRun: /^the gate$/ }
    }),
    {
      id: 'harness/gate-step/arguments',
      run () {
        for (const args of [[], ['--through', 'x'], ['--through', '16', '--batch', 'HEAD']]) {
          const r = spawnSync(process.execPath, [path.join(REPO, 'test/gate-step.ts'), ...args], { encoding: 'utf8' })
          check(r.status === 2 && r.stdout === '', `${JSON.stringify(args)}: exit ${r.status}, expected 2 and no output\n${r.stdout}`)
        }
      }
    }
  ]
}
