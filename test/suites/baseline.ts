// The baseline rules: nothing this build owns can be removed, leave scope, lose its `min`,
// gain a `needs` or drop a `files` path without a recorded reason, and the phase C
// boundary holds in both directions.

import { DidNotRun, fail, type Case, type SuiteContext } from '../lib/case.ts'
import {
  BASELINE_RULES, baselineViolations, loadBaseline, loadPhaseC, loadRegistry, loadRequiredInputs, removedForReason, type Violation
} from '../lib/registry.ts'

export default function suite (s: SuiteContext): Case[] {
  let violations: Violation[] | undefined
  let loadError: string | undefined
  // The reasons for removals bear on `ids-kept` alone, so the other rules run without them.
  let reasonsError: string | undefined
  try {
    const [registry, baseline] = [loadRegistry(s.root), loadBaseline(s.root)]
    let reasons: ReturnType<typeof removedForReason> = { removed: new Map(), problems: [] }
    try { reasons = removedForReason(s.root, registry, baseline) } catch (e) { reasonsError = (e as Error).message }
    violations = [
      ...baselineViolations(registry, baseline, loadRequiredInputs(s.root), loadPhaseC(s.root), reasons.removed),
      ...reasons.problems.map((message): Violation => ({ rule: 'ids-kept', message }))
    ]
  } catch (e) {
    loadError = (e as Error).message
  }
  return BASELINE_RULES.map(rule => ({
    id: `registry/baseline/${rule}`,
    run () {
      if (!violations) throw new DidNotRun(`cannot read the registry or its baseline: ${loadError}`)
      if (rule === 'ids-kept' && reasonsError !== undefined) throw new DidNotRun(reasonsError)
      const mine = violations.filter(v => v.rule === rule)
      if (mine.length) fail(mine.map(v => v.message).join('; '))
    }
  }))
}
