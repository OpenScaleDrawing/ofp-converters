// Self-tests of the step gate: a throwaway repository whose main holds an earlier
// build's baseline, with one commit of this build's on top of it, in which the
// project owner has done nothing. A fault in the gate's own rules is tried both with
// files of the open batch still to review and with a batch just begun; the others with
// a batch just begun. Each must be named as unexpected, missing or not run, with the exit code to match.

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
const REPORT = 'test/expected/reports/r.txt'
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
  'a/slow': { from: 13, suite: 'slow' },
  // Added after the baseline, which does not hold it.
  'x/late': { from: 2, min: 3 }
}

// `open`: files of the batch still wait for their review. `fresh`: they are stamped,
// and the next batch has just begun.
type State = 'open' | 'fresh'
const STATES: State[] = ['open', 'fresh']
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

  const { 'a/new': _new, 'x/late': _late, ...core } = REGISTRY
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
  write(r, REPORT, 'nothing\n')
  write(r, STATUS, Object.fromEntries([OLD, CHANGED, ...REVIEW_PASS_FILES].map(f => [f, stamp(r, f)])))
  const cut = commit(r, 'the core')
  git(r, 'push', '-q', 'origin', 'main')

  git(r, 'checkout', '-q', '-b', 'feature')
  // A check the build adds with its baseline, after the open batch began.
  write(r, BASELINE, { checks: { ...core, 'a/new': REGISTRY['a/new'], 'z/later': { from: 20, min: 1 } }, inputs: {}, phaseC: [] })
  write(r, 'test/scope.json', { ...REGISTRY, 'z/later': { from: 20, min: 1 } })
  pin(r)
  commit(r, 'extend the baseline')
  write(r, 'test/build-step.json', { step: N })
  write(r, CHANGED, '{ "changed": true }\n')
  write(r, STATE_PATH, { batch: cut })
  commit(r, 'step 16')
  if (state === 'fresh') {
    editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f) })
    write(r, STATE_PATH, { batch: commit(r, 'a review pass') })
    commit(r, 'open the next batch')
  }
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
  // Leave the change out of any commit; otherwise what it leaves is committed.
  uncommitted?: boolean
  // The states to try it in; both unless given.
  states?: readonly State[]
  through?: number
  // The same in both states, unless told apart.
  expect: Expect | Record<State, Expect>
}

function stepCase (name: string, s: Scenario): Case {
  return {
    id: `harness/gate-step/${name}`,
    run (c) {
      for (const state of s.states ?? STATES) {
        const root = tempRoot(`step-${name}`)
        try {
          fs.cpSync(build(state), root, { recursive: true })
          s.change?.(root, state)
          if (s.uncommitted !== true && git(root, 'status', '--porcelain') !== '') commit(root, 'a change')
          const lines = passingChildren(JSON.parse(fs.readFileSync(path.join(root, 'test/scope.json'), 'utf8')) as Registry, N)
          const results = s.children?.(lines) ?? { normal: child(lines.normal), slow: child(lines.slow) }
          const r = runStepGate({ root, through: s.through ?? N, git: s.git, runChild: slow => (slow ? results.slow : results.normal) })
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

const freshCase = (name: string, s: Scenario): Case => stepCase(name, { states: ['fresh'], ...s })

function commitIfAny (r: string, message: string): void {
  if (git(r, 'status', '--porcelain') !== '') commit(r, message)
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
        fresh: { exit: 0, printed: /STAMPED test\/expected\/changed\.json by [0-9a-f]{12} \d{4}-\d\d-\d\d a review pass\n(.*\n)*BATCH set to [0-9a-f]{12} by [0-9a-f]{12} \S+ open the next batch/ }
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
    stepCase('second-baseline-edit', { change: secondBaselineEdit, expect: { exit: 1, unexpected: /rule 8: .*(touched again by [0-9a-f]{12} drop a check|loses what main's holds: a\/changed|differs from its baseline commit)|checks: a\/changed .*is gone|no check or rule needs one there/ } }),
    stepCase('baseline-edit-not-committed', {
      change: r => { editJson(r, BASELINE, v => { delete v.checks['a/changed'] }); editJson(r, 'test/scope.json', v => { delete v['a/changed'] }); pin(r) },
      uncommitted: true,
      expect: { exit: 1, unexpected: /rule 8: .*(loses what main's holds: a\/changed|differs from its baseline commit)|checks: a\/changed .*is gone|files: not committed|no check or rule needs one there/ }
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
        fresh: { exit: 1, unexpected: /rule 6a: test\/expected\/new\.json has no review record/ }
      }
    }),
    stepCase('owner-problem-gone', {
      change: r => editJson(r, 'test/scope.json', v => { delete v['sample/38/loads']; v['sample/39/loads'] = { from: 4 } }),
      children: c => ({ normal: child(c.normal), slow: child(c.slow) }),
      expect: { exit: 1, unexpected: /(rule 3|checks): sample\/38\/loads/ }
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
      expect: { exit: 2, didNotRun: /rule 8: |(reviews|checks): / }
    }),
    stepCase('state-unreadable', {
      change: (r, state) => write(r, STATE_PATH, state === 'open' ? '{ "batch": "HEAD" }' : '{}'),
      expect: { exit: 2, didNotRun: /rule 6a: test\/gate-step\.json: "batch" must be a commit's full hash, or null|expected results: no batch/ }
    }),
    stepCase('batch-from-another-branch', {
      change: r => {
        const start = git(r, 'rev-parse', 'main')
        write(r, STATE_PATH, { batch: git(r, 'commit-tree', `${start}^{tree}`, '-p', start, '-m', 'elsewhere') })
      },
      expect: { exit: 2, didNotRun: /rule 6a: the commit the open batch began at, [0-9a-f]{12}, is not an ancestor of HEAD|checks: cannot read|expected results: / }
    }),
    stepCase('registry-unreadable', {
      change: r => write(r, BASELINE, '{'),
      children: () => ({ normal: child(['PASS a/old']), slow: child(['PASS a/slow']) }),
      expect: { exit: 2, didNotRun: /^the gate$/ }
    }),
    // ---- Checks lost or loosened, inside the baseline or out of it ----
    freshCase('check-gone', { change: r => editJson(r, 'test/scope.json', v => { delete v['x/late'] }), expect: { exit: 1, unexpected: /^checks: x\/late \(from 2\) is gone, against the batch at [0-9a-f]{12}: no reason is given/ } }),
    // One the baseline holds and the batch's start did not, for a step not reached yet.
    stepCase('baseline-check-loosened', {
      states: ['open'],
      change: r => editJson(r, 'test/scope.json', v => { v['z/later'].min = 0 }),
      expect: { exit: 1, unexpected: /^checks: z\/later: min 1 → 0, against the baseline: no reason is given/ }
    }),
    // Moving the batch past the loss does not hide it.
    freshCase('check-gone-in-an-earlier-batch', {
      change: r => {
        editJson(r, 'test/scope.json', v => { delete v['x/late'] })
        write(r, STATE_PATH, { batch: commit(r, 'drop a check') })
        editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f) })
        commitIfAny(r, 'stamps')
      },
      expect: { exit: 1, unexpected: /^checks: x\/late \(from 2\) is gone/ }
    }),
    freshCase('check-loosened', {
      change: r => editJson(r, 'test/scope.json', v => { v['x/late'] = { from: 3, min: 2 }; delete v['a/new'].files }),
      expect: {
        exit: 1,
        unexpected: /^checks: (x\/late: (from 2 → 3|min 3 → 2)|a\/new: lost files path)|test\/expected\/new\.json: has a review record/,
        printed: /(?=[^]*\nUNEXPECTED checks: x\/late: from 2 → 3)(?=[^]*\nUNEXPECTED checks: x\/late: min 3 → 2)(?=[^]*\nUNEXPECTED checks: a\/new: lost files path)/
      }
    }),
    freshCase('check-gone-with-a-reason', {
      change: r => {
        editJson(r, 'test/scope.json', v => { delete v['x/late'] })
        write(r, 'test/scope-changes.json', { 'x/late': { what: ['gone'], reason: 'its cases are now part of a/new' } })
      },
      expect: { exit: 0, printed: /LOOSENED x\/late \(from 2\) is gone, against the batch at [0-9a-f]{12}: its cases are now part of a\/new/ }
    }),
    freshCase('check-gone-reason-too-short', {
      change: r => {
        editJson(r, 'test/scope.json', v => { delete v['x/late'] })
        write(r, 'test/scope-changes.json', { 'x/late': { what: ['gone'], reason: 'moved' } })
      },
      expect: { exit: 1, unexpected: /^checks: x\/late .*its reason has fewer than 20/ }
    }),
    freshCase('reason-with-no-loss', {
      change: r => write(r, 'test/scope-changes.json', { 'x/late': { what: ['gone'], reason: 'its cases are now part of a/new' } }),
      expect: { exit: 1, unexpected: /^checks: test\/scope-changes\.json: x\/late gives a reason for "gone", and nothing of that kind was lost/ }
    }),

    // ---- Expected results changed ----
    ...([['expected-result-changed', {}, /^expected results: test\/fixtures\/import\/fx\/oracle\.json has changed since it was there when the batch began; give the reason/],
      ['expected-result-reason-for-another-version', { sha256: '0'.repeat(64) }, /its entry in test\/expected-changes\.json is for another version/],
      ['expected-result-no-section', { mapping: [] }, /its entry .* names no section of the mapping/],
      ['expected-result-reason-too-short', { reason: 'wrong' }, /its entry .* has a reason that has fewer than 20/],
      ['expected-result-explained', undefined, undefined]] as [string, object | undefined, RegExp | undefined][]).map(([name, wrong, unexpected]) => freshCase(name, {
      change: r => {
        write(r, FX, '{ "report": "", "values": {} }\n')
        if (name !== 'expected-result-changed') write(r, 'test/expected-changes.json', { [FX]: { sha256: sha256File(path.join(r, FX)), mapping: ['5.2'], reason: 'a chain breaks at a change of colour', ...wrong } })
      },
      expect: unexpected === undefined ? { exit: 0, printed: /EXPECTED RESULT CHANGED test\/fixtures\/import\/fx\/oracle\.json: mapping 5\.2: a chain breaks/ } : { exit: 1, unexpected }
    })),
    freshCase('expected-result-gone', { change: r => fs.rmSync(path.join(r, REPORT)), expect: { exit: 1, unexpected: /^expected results: test\/expected\/reports\/r\.txt is gone since it was there/ } }),
    // One the batch itself adds is held to how it was first added.
    freshCase('expected-result-added-then-changed', {
      change: r => {
        write(r, 'test/expected/core-values/05.json', '{ "elements": { "a": { "/x": 1 } } }\n')
        commit(r, 'add expected values')
        write(r, 'test/expected/core-values/05.json', '{ "elements": { "a": {} } }\n')
      },
      expect: { exit: 1, unexpected: /^expected results: test\/expected\/core-values\/05\.json has changed since it was first added/ }
    }),
    freshCase('expected-result-added', { change: r => write(r, 'test/expected/core-values/05.json', '{}\n'), expect: { exit: 0 } }),

    // ---- Stamps and batches ----
    freshCase('file-and-stamp-together', {
      change: r => { write(r, OLD, '{ "emptied": true }\n'); editJson(r, STATUS, v => { v[OLD] = stamp(r, OLD) }) },
      expect: {
        open: { exit: 1, unexpected: /^reviews: test\/expected\/old\.json is changed and stamped by one commit/, missing: /old\.json changed since its review/ },
        fresh: { exit: 1, unexpected: /^reviews: test\/expected\/old\.json is changed and stamped by one commit/, missing: /old\.json changed since its review/ }
      }
    }),
    freshCase('stamp-with-a-note', {
      change: r => editJson(r, STATUS, v => { v[OLD].reviewed.note = 'loaded in SimpleDraw by the project owner' }),
      expect: { exit: 0, printed: /STAMPED test\/expected\/old\.json by [0-9a-f]{12} \S+ a change, its note: "loaded in SimpleDraw by the project owner"/ }
    }),
    // As a builder might review his own file: change, stamp and move the batch.
    freshCase('batch-and-stamp-together', {
      change: r => {
        write(r, OLD, '{ "emptied": true }\n')
        const c = commit(r, 'empty a file')
        editJson(r, STATUS, v => { for (const f of [OLD, CHANGED, NEW]) v[f] = stamp(r, f) })
        write(r, STATE_PATH, { batch: c })
      },
      expect: { exit: 1, unexpected: /^reviews: [0-9a-f]{12} a change both sets the batch and stamps/, printed: /STAMPED test\/expected\/old\.json by [0-9a-f]{12} \S+ a change/ }
    }),
    freshCase('no-batch', {
      change: r => {
        editJson(r, STATUS, v => { for (const f of [CHANGED, NEW]) v[f] = stamp(r, f) })
        commitIfAny(r, 'a review pass')
        write(r, STATE_PATH, { batch: null })
      },
      expect: { exit: 1, unexpected: /^test\/gate-step\.json: no batch is open/, didNotRun: /^expected results: no batch is open/, printed: /BATCH null by [0-9a-f]{12}/ }
    }),
    freshCase('step-not-reached', { through: N - 1, expect: { exit: 1, unexpected: /^test\/build-step\.json is at step 16, and the gate was asked about step 15/, printed: /Step gate --through 15/ } }),
    freshCase('file-left-out-of-the-commit', { change: r => write(r, 'test/fixtures/new.json', '{}\n'), uncommitted: true, expect: { exit: 1, unexpected: /^files: not committed: \?\? test\/fixtures\/new\.json/ } }),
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
