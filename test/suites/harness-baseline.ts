// Self-tests of the baseline rules: the real baseline suite runs on a throwaway
// registry with exactly one rule broken, and exactly that rule must fail.

import { isDeepStrictEqual } from 'node:util'
import { check, type Case } from '../lib/case.ts'
import { BASELINE_RULES, PHASE_C_FROM, type Registry, type RequiredInputs } from '../lib/registry.ts'
import { runChecks } from '../lib/runner.ts'
import { makeRoot, remove, repoModule, write } from '../lib/synthetic.ts'

const RULE_IDS = BASELINE_RULES.map(r => `registry/baseline/${r}`)

function base (): { scope: Registry, inputs: RequiredInputs, phaseC: string[] } {
  const scope: Registry = {
    'x/core': { from: 3, min: 2, needs: ['in-1'], files: ['test/expected/x.json'] },
    'p/one': { from: PHASE_C_FROM }
  }
  for (const id of RULE_IDS) scope[id] = { from: 1 }
  return {
    scope,
    inputs: {
      'in-1': { path: 'test/fixtures/llm/in-1.json', source: 's-1', imageSha256: '0' },
      'in-2': { path: 'test/fixtures/llm/in-2.json', source: 's-2', imageSha256: '0' }
    },
    phaseC: ['p/*']
  }
}

type Mutation = (b: ReturnType<typeof base>) => void

// What `test/scope-changes.json` holds, if anything, and whether the rule could not be
// checked rather than failed.
interface Ledger { reasons?: unknown, didNotRun?: boolean }

function baselineCase (name: string, mutate: Mutation, failing: string[], { reasons, didNotRun = false }: Ledger = {}): Case {
  return {
    id: `harness/baseline/${name}`,
    async run () {
      const b = base()
      const baseline = { checks: structuredClone(b.scope), inputs: structuredClone(b.inputs), phaseC: [...b.phaseC] }
      mutate(b)
      const root = makeRoot(`baseline-${name}`, {
        scope: b.scope,
        inputs: b.inputs,
        suites: { 'baseline.ts': `export { default } from ${JSON.stringify(repoModule('test/suites/baseline.ts'))}\n` }
      })
      try {
        write(root, 'test/scope.baseline.json', baseline)
        write(root, 'test/phase-c.json', b.phaseC)
        if (reasons !== undefined) write(root, 'test/scope-changes.json', reasons as object | string)
        const r = await runChecks({ root, slow: false })
        const failed = r.lines.filter(l => l.outcome !== 'pass').map(l => l.id).sort()
        const want = failing.map(f => `registry/baseline/${f}`).sort()
        check(isDeepStrictEqual(failed, want), `expected exactly ${want.join(', ') || 'nothing'} to fail; got ${failed.join(', ') || 'nothing'}\n${r.output}`)
        for (const id of want) check(r.lines.find(l => l.id === id)?.outcome === (didNotRun ? 'didnotrun' : 'fail'), `${id} should be ${didNotRun ? 'DIDNOTRUN' : 'FAIL'}\n${r.output}`)
        check(r.exitCode === (want.length ? (didNotRun ? 2 : 1) : 0), `exit ${r.exitCode}\n${r.output}`)
      } finally {
        remove(root)
      }
    }
  }
}

const drop: Mutation = b => { delete b.scope['x/core'] }
const GONE = { entry: 'x/core', what: 'gone', reason: 'it tested what is no longer built' }

export default function suite (): Case[] {
  return [
    baselineCase('clean-passes', () => {}, []),
    baselineCase('id-removed', drop, ['ids-kept']),
    baselineCase('id-removed-with-reason', drop, [], { reasons: [GONE] }),
    baselineCase('id-removed-reason-missing', drop, ['ids-kept'], { reasons: [{ entry: 'x/core', what: 'gone' }] }),
    baselineCase('id-removed-reason-blank', drop, ['ids-kept'], { reasons: [{ ...GONE, reason: ' ' }] }),
    baselineCase('id-removed-reason-too-short', drop, ['ids-kept'], { reasons: [{ ...GONE, reason: 'moved' }] }),
    baselineCase('id-removed-reason-path', drop, ['ids-kept'], { reasons: [{ ...GONE, reason: 'see claude/plans/the-plan.md for why' }] }),
    baselineCase('id-removed-reason-by-pattern', drop, ['ids-kept'], { reasons: [{ ...GONE, entry: 'x/*' }] }),
    baselineCase('id-removed-reason-for-its-min', drop, ['ids-kept'], { reasons: [{ ...GONE, what: 'min', now: 1 }] }),
    baselineCase('id-removed-reason-twice', drop, ['ids-kept'], { reasons: [GONE, GONE] }),
    baselineCase('ids-removed-one-reason', b => { drop(b); delete b.scope['p/one'] }, ['ids-kept'], { reasons: [{ ...GONE, entry: 'p/one' }] }),
    baselineCase('id-removed-reason-other-case', drop, ['ids-kept'], { reasons: [{ ...GONE, entry: 'X/core' }] }),
    baselineCase('id-removed-reason-spaced-id', drop, ['ids-kept'], { reasons: [{ ...GONE, entry: ' x/core ' }] }),
    baselineCase('id-removed-reason-extra-key', drop, ['ids-kept'], { reasons: [{ ...GONE, now: 1 }], didNotRun: true }),
    baselineCase('id-kept-with-reason', () => {}, ['ids-kept'], { reasons: [GONE] }),
    baselineCase('id-removed-reasons-unreadable', drop, ['ids-kept'], { reasons: '[', didNotRun: true }),
    baselineCase('reasons-not-a-list', () => {}, ['ids-kept'], { reasons: { 'x/core': GONE.reason }, didNotRun: true }),
    baselineCase('reasons-entry-malformed', drop, ['ids-kept'], { reasons: [GONE, 'x/core'], didNotRun: true }),
    // A reason for its removal stands for nothing else about a check.
    baselineCase('min-lowered-gone-reason', b => { b.scope['x/core'].min = 1 }, ['ids-kept', 'min-reason'], { reasons: [GONE] }),
    baselineCase('from-later-no-deferred', b => { b.scope['x/core'].from = 5 }, ['from-deferred']),
    baselineCase('min-lowered-no-reason', b => { b.scope['x/core'].min = 1 }, ['min-reason']),
    baselineCase('min-deleted', b => { delete b.scope['x/core'].min }, ['min-reason']),
    baselineCase('needs-added', b => { b.scope['x/core'].needs = ['in-1', 'in-2'] }, ['needs-not-added']),
    baselineCase('files-path-removed', b => { b.scope['x/core'].files = [] }, ['files-kept']),
    baselineCase('input-removed', b => { delete b.inputs['in-1'] }, ['inputs-kept']),
    baselineCase('from-16-no-pattern', b => { b.scope['x/core'].from = PHASE_C_FROM; b.scope['x/core'].deferred = 'waits for the next build' }, ['phase-c-boundary']),
    baselineCase('pattern-from-12', b => { b.scope['p/one'].from = PHASE_C_FROM - 1 }, ['phase-c-boundary']),
    baselineCase('added-from-16', b => { b.scope['p/new'] = { from: PHASE_C_FROM } }, ['added-from']),
    baselineCase('deferred-with-reason', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'needs the arrangement stage, built later' }, []),
    baselineCase('deferred-reason-too-short', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = '.' }, ['from-deferred']),
    baselineCase('deferred-reason-path', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'see claude/plans/the-plan.md for why' }, ['from-deferred']),
    baselineCase('deferred-reason-finding-id', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'moved as review finding G4-1 asked' }, ['from-deferred']),
    baselineCase('deferred-reason-technical-terms', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'the SHA-256 changes on UTF-8 or ISO-8601 input' }, []),
    baselineCase('deferred-reason-task-lowercase', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'see task 001 for why this waits' }, ['from-deferred']),
    baselineCase('deferred-reason-en-dash-id', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = 'moved as review finding G4\u20131 asked' }, ['from-deferred']),
    baselineCase('deferred-reason-punctuation', b => { b.scope['x/core'].from = 5; b.scope['x/core'].deferred = '.'.repeat(25) }, ['from-deferred']),
    baselineCase('min-reason-too-short', b => { b.scope['x/core'].min = 1; b.scope['x/core'].minReason = 'fewer' }, ['min-reason']),
    baselineCase('input-source-changed', b => { b.inputs['in-1'].source = 's-9' }, ['inputs-kept']),
    baselineCase('phase-c-changed', b => { b.phaseC = ['p/*', 'q/*'] }, ['phase-c-unchanged'])
  ]
}
