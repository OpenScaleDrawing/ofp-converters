// The baseline rules: nothing this build owns can leave scope, lose its `min`,
// gain a `needs` or drop a `files` path without a recorded reason, and the phase C
// boundary holds in both directions.

import { DidNotRun, fail, type Case, type SuiteContext } from '../lib/case.ts'
import {
  BASELINE_RULES, baselineViolations, loadBaseline, loadPhaseC, loadRegistry, loadRequiredInputs, type Violation
} from '../lib/registry.ts'

export default function suite (s: SuiteContext): Case[] {
  let violations: Violation[] | undefined
  let loadError: string | undefined
  try {
    violations = baselineViolations(loadRegistry(s.root), loadBaseline(s.root), loadRequiredInputs(s.root), loadPhaseC(s.root))
  } catch (e) {
    loadError = (e as Error).message
  }
  return BASELINE_RULES.map(rule => ({
    id: `registry/baseline/${rule}`,
    run () {
      if (!violations) throw new DidNotRun(`cannot read the registry or its baseline: ${loadError}`)
      const mine = violations.filter(v => v.rule === rule)
      if (mine.length) fail(mine.map(v => v.message).join('; '))
    }
  }))
}
