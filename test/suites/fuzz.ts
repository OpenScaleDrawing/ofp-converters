// The hostile-input fuzzer (tools/fuzz.ts), each way, over a fixed seed: every input
// converts or is refused as it may be, and an import loses nothing it does not name.
// A crash, a write-time check that fails, a report bug and an import that reaches the
// guard each fail the check.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { fuzz, type Way } from '../../tools/fuzz.ts'

const INPUTS = 1000
const SEED = 1

// The import seeds whose unchanged file the test of loss finds something missing in, as
// it does not model how SimpleDraw draws it: grids, token texts, plain lines' lengths,
// pictures of SimpleDraw's store. What those elements lose is not judged. A seed that
// joins this list has lost something new, silently, and fails the check until it is
// either fixed or added here with its reason.
const EXCUSED_SEEDS = ['sample 11', 'sample 18', 'sample 21', 'sample 22', 'sample 23', 'sample 24', 'sample 27', 'sample 28', 'sample 30', 'sample 33', 'sample 37'].map(n => `${n}'s export`)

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
      check(run.elements > run.tried / 2, `${run.elements} of ${run.tried} change an element`)
      if (way === 'import') check(JSON.stringify(run.excusedSeeds) === JSON.stringify(EXCUSED_SEEDS), `seeds with what the test of loss does not model: ${JSON.stringify(run.excusedSeeds)}`)
      if (run.findings.length > 0) fail(`${run.findings.length} of ${run.tried} (seed ${SEED}): ${run.findings.slice(0, 5).map(f => `${f.index} (${f.from.slice(0, 120)}): ${f.what}`).join(' | ')}`)
      c.count(run.tried)
    }
  }))
}
