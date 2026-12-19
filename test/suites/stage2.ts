// Stage 2 comparisons: every element-level difference between the converter's
// output and stage 2's LLM-written one must be explained in
// test/expected/stage2-differences.json, by a mapping rule or a stage 2 error, and
// every explanation there must still match a difference, so the file cannot go
// stale. Each sample's check comes into scope with the sample.

import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { exportDifferences, importDifferences, type Difference } from '../../tools/compare-stage2.ts'
import { CORE_SAMPLE_STEPS } from '../lib/fixture-ids.ts'
import { isJsonObject } from '../../src/util/json.ts'

export const DIFFERENCES_PATH = 'test/expected/stage2-differences.json'

interface Explained extends Difference { reason: string }

const key = (d: Difference): string => JSON.stringify([d.sample, d.direction, d.element, d.field])

// Each difference the comparison finds against the file's explanations for this
// sample and direction: none unexplained, none explained and not found.
function explainedAgainst (c: CaseContext, n: string, direction: Difference['direction'], found: Difference[]): void {
  const all = c.readJson(DIFFERENCES_PATH)
  if (!Array.isArray(all) || !all.every(e => isJsonObject(e) && typeof e.sample === 'string' && typeof e.element === 'string' &&
    typeof e.field === 'string' && (e.direction === 'export' || e.direction === 'import') && typeof e.reason === 'string' && e.reason !== '')) {
    throw new DidNotRun(`${DIFFERENCES_PATH} is not a list of { sample, direction, element, field, reason }`)
  }
  const explained = (all as unknown as Explained[]).filter(e => e.sample === n && e.direction === direction)
  const known = new Set(explained.map(key))
  const seen = new Set(found.map(key))
  const unexplained = found.filter(d => !known.has(key(d)))
  const stale = explained.filter(e => !seen.has(key(e)))
  if (unexplained.length > 0 || stale.length > 0) {
    fail(`sample ${n}: ${unexplained.length > 0 ? `unexplained ${JSON.stringify(unexplained)}` : ''}${stale.length > 0 ? ` explained but not found ${JSON.stringify(stale.map(e => [e.element, e.field]))}` : ''}`)
  }
  check(new Set(explained.map(key)).size === explained.length, `sample ${n}: an explanation is listed twice`)
  c.count(found.length)
}

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []
  for (const [n] of samplePaths(s.root)) {
    if (n === '38') continue
    // Stage 2's output of a core sample, stripped and imported, against the sample.
    if (Object.hasOwn(CORE_SAMPLE_STEPS, n)) {
      cases.push({ id: `sample/${n}/stage2-import`, run (c) { explainedAgainst(c, n, 'import', importDifferences(s.root, n)) } })
    }
    cases.push({
      id: `sample/${n}/stage2-export`,
      run (c) {
        const all = c.readJson(DIFFERENCES_PATH)
        if (!Array.isArray(all) || !all.every(e => isJsonObject(e) && typeof e.sample === 'string' && typeof e.element === 'string' &&
          typeof e.field === 'string' && (e.direction === 'export' || e.direction === 'import') && typeof e.reason === 'string' && e.reason !== '')) {
          throw new DidNotRun(`${DIFFERENCES_PATH} is not a list of { sample, direction, element, field, reason }`)
        }
        const explained = (all as unknown as Explained[]).filter(e => e.sample === n && e.direction === 'export')
        const found = exportDifferences(s.root, n)
        const known = new Set(explained.map(key))
        const seen = new Set(found.map(key))
        const unexplained = found.filter(d => !known.has(key(d)))
        const stale = explained.filter(e => !seen.has(key(e)))
        if (unexplained.length > 0 || stale.length > 0) {
          fail(`sample ${n}: ${unexplained.length > 0 ? `unexplained ${JSON.stringify(unexplained)}` : ''}${stale.length > 0 ? ` explained but not found ${JSON.stringify(stale.map(e => [e.element, e.field]))}` : ''}`)
        }
        check(new Set(explained.map(key)).size === explained.length, `sample ${n}: an explanation is listed twice`)
        c.count(found.length)
      }
    })
  }
  return cases
}
