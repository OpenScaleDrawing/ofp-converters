// The hostile-input fuzzer (tools/fuzz.ts), each way, over a fixed seed: every input
// converts or is refused as it may be, and an import loses nothing it does not name.
// A crash, a write-time check that fails and a report bug each fail the check.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { fuzz, type Way } from '../../tools/fuzz.ts'

const INPUTS = 1000
const SEED = 1

export default function suite (s: SuiteContext): Case[] {
  return (['export', 'import'] as Way[]).map((way): Case => ({
    id: `fuzz/${way}`,
    run (c) {
      const run = fuzz(s.root, way, INPUTS, SEED)
      check(run.tried === INPUTS, `${run.tried} inputs tried, not ${INPUTS}`)
      // Most inputs must get past the reading, and most imports be judged, or the
      // run says little.
      check(run.refused < run.tried / 2, `${run.refused} of ${run.tried} refused`)
      check(run.judged > run.tried * 0.9, `${run.judged} of ${run.tried} judged`)
      if (run.findings.length > 0) fail(`${run.findings.length} of ${run.tried} (seed ${SEED}): ${run.findings.slice(0, 5).map(f => `${f.index} (${f.from.slice(0, 120)}): ${f.what}`).join(' | ')}`)
      c.count(run.tried)
    }
  }))
}
