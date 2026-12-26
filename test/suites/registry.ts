// The registry's own checks: its entries are well formed, its generated entries
// are what the generator writes, and it registers exactly the samples, fixtures
// and inputs there are.

import { isDeepStrictEqual } from 'node:util'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import {
  FORWARD_FIXTURE_COUNT, FORWARD_FIXTURES, IMPORT_FIXTURE_COUNT, IMPORT_FIXTURES, REJECTION_FIXTURES, SAMPLE_NUMBERS
} from '../lib/fixture-ids.ts'
import { entryProblems, loadRegistry, loadRequiredInputs, type Registry } from '../lib/registry.ts'
import { generateEntries, isGeneratedId, sampleInfo } from '../../tools/scope-from-kinds.ts'

// Restated here rather than imported, so a change to the generator's lists fails this
// suite instead of moving both sides together.
const IMAGES = ['24', '30', '37']
const STACKING = ['15', '17', '26', '29', '31', '32', '36']
const EMPTY_SAMPLES = ['34', '35']

const id = (n: string, check: string) => `sample/${n}/${check}`

function samplesOf (reg: Registry): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const k of Object.keys(reg)) {
    const match = /^sample\/(\d\d)\//.exec(k)
    if (match) m.set(match[1], [...(m.get(match[1]) ?? []), k])
  }
  return m
}

interface Corpus { files: Array<{ slug: string, sha256: string, llmFixture?: boolean }> }

export default function suite (s: SuiteContext): Case[] {
  const reg = (): Registry => loadRegistry(s.root)
  const cases: Case[] = []
  const add = (caseId: string, run: (c: CaseContext) => void) => cases.push({ id: caseId, run })

  add('registry/entries/shape', c => {
    const r = reg()
    const inputs = loadRequiredInputs(s.root)
    const problems = Object.entries(r).flatMap(([k, e]) => entryProblems(k, e, inputs))
    c.count(Object.keys(r).length)
    if (problems.length) fail(problems.slice(0, 20).join('; '))
  })

  add('registry/generated/matches', c => {
    const r = reg()
    const gen = generateEntries(s.root)
    const problems: string[] = []
    for (const [k, g] of Object.entries(gen)) {
      if (!r[k]) problems.push(`${k} is generated but not in the registry`)
      else if (!isDeepStrictEqual(r[k], g)) problems.push(`${k} is ${JSON.stringify(r[k])}, the generator gives ${JSON.stringify(g)}`)
    }
    for (const k of Object.keys(r)) if (isGeneratedId(k) && !(k in gen)) problems.push(`${k} has a generated id but the generator does not write it`)
    c.count(Object.keys(gen).length)
    if (problems.length) fail(`${problems.length} differences (run node tools/scope-from-kinds.ts --write and review): ${problems.slice(0, 10).join('; ')}`)
  })

  add('registry/core-samples/set', c => {
    const bySample = samplesOf(reg())
    check(isDeepStrictEqual([...bySample.keys()].sort(), SAMPLE_NUMBERS), `samples registered: ${[...bySample.keys()].sort().join(' ')}; expected ${SAMPLE_NUMBERS.join(' ')}`)
    const problems: string[] = []
    for (const [n, ids] of bySample) {
      const want = ['round-trip', 'validation', 'reserialise', 'reserialise-rounded', 'report', 'core-values']
      if (n !== '38') want.push('stage2-export', 'stage2-import')
      if (IMAGES.includes(n)) want.push('report-no-images')
      if (STACKING.includes(n)) want.push('stacking')
      for (const k of want) if (!ids.includes(id(n, k))) problems.push(`${id(n, k)} is not registered`)
      c.count(1)
    }
    if (problems.length) fail(problems.join('; '))
  })

  add('registry/llm/inputs', c => {
    const corpus = c.readJson('test/fixtures/llm/corpus.json') as Corpus
    const designated = corpus.files.filter(f => f.llmFixture !== false).map(f => `llm-${f.slug}`).sort()
    const inputs = Object.keys(loadRequiredInputs(s.root)).filter(k => k.startsWith('llm-')).sort()
    check(designated.length > 0, 'the corpus designates no images')
    check(isDeepStrictEqual(inputs, designated), `llm inputs ${inputs.join(' ')} differ from the designated corpus entries ${designated.join(' ')}`)
    const e = reg()['llm/files']
    check(e, 'llm/files is not registered')
    check(e.min === designated.length, `llm/files min is ${e.min}, the designated count is ${designated.length}`)
    check(isDeepStrictEqual([...(e.needs ?? [])].sort(), designated), `llm/files needs ${JSON.stringify(e.needs)}`)
    c.count(designated.length)
  })

  add('registry/required-inputs/image-hashes', c => {
    const corpus = c.readJson('test/fixtures/llm/corpus.json') as Corpus
    const bySlug = new Map(corpus.files.map(f => [f.slug, f]))
    for (const [k, input] of Object.entries(loadRequiredInputs(s.root))) {
      const f = bySlug.get(input.source)
      check(f, `${k}: source "${input.source}" is not in the corpus`)
      check(input.imageSha256 === f.sha256, `${k}: imageSha256 differs from the corpus's sha256`)
      check(input.path === `test/fixtures/llm/${k}.ofp.json`, `${k}: path ${input.path}`)
      check(k === `llm-${input.source}`, `${k}: id does not match its source`)
      c.count(1)
    }
  })

  add('registry/core-values/empty-samples', c => {
    const r = reg()
    for (const n of EMPTY_SAMPLES) {
      const e = r[id(n, 'core-values')]
      check(e, `${id(n, 'core-values')} is not registered`)
      check(e.min === undefined, `${id(n, 'core-values')} has a min; an empty sample's core values assert no elements`)
      check(!r[id(n, 'edit-isolation')] && !r[`sweep/${n}`], `sample ${n} has no elements, so no edit-isolation or sweep entry`)
      c.count(1)
    }
  })

  add('registry/core-values/empty-samples-files', c => {
    for (const n of EMPTY_SAMPLES) {
      const v = c.readJson(`test/expected/core-values/${n}.json`) as { noElements?: unknown, elements?: Record<string, unknown> }
      check(v.noElements === true, `test/expected/core-values/${n}.json lacks "noElements": true`)
      check(!v.elements || Object.keys(v.elements).length === 0, `test/expected/core-values/${n}.json lists elements`)
      c.count(1)
    }
  })

  add('registry/edit-isolation/entries', c => {
    const r = reg()
    for (const info of sampleInfo(s.root)) {
      const e = r[id(info.n, 'edit-isolation')]
      if (EMPTY_SAMPLES.includes(info.n)) continue
      check(e, `${id(info.n, 'edit-isolation')} is not registered`)
      check(e.suite === 'slow', `${id(info.n, 'edit-isolation')} is not in the slow suite`)
      c.count(1)
    }
  })

  add('registry/import/fixture-ids', c => {
    const r = reg()
    const want = Object.values(IMPORT_FIXTURES).flat().sort()
    check(want.length === IMPORT_FIXTURE_COUNT, `the fixture table names ${want.length} import fixtures, not ${IMPORT_FIXTURE_COUNT}`)
    check(new Set(want).size === want.length, 'the fixture table names an import fixture twice')
    const registered = new Set<string>()
    for (const k of Object.keys(r)) {
      const m = /^import\/([^/]+)\//.exec(k)
      if (m) registered.add(m[1])
    }
    const got = [...registered].sort()
    const missing = want.filter(f => !registered.has(f))
    const extra = got.filter(f => !want.includes(f))
    check(!missing.length && !extra.length, `import fixtures registered differ: missing ${missing.join(', ') || 'none'}; not in the table ${extra.join(', ') || 'none'}`)
    for (const f of want) for (const k of ['repairs', 'compare']) check(r[`import/${f}/${k}`], `import/${f}/${k} is not registered`)
    for (const f of REJECTION_FIXTURES) check(want.includes(f), `rejection fixture ${f} is not in the table`)
    c.count(got.length)
  })

  add('registry/forward/fixture-ids', c => {
    const r = reg()
    check(FORWARD_FIXTURES.length === FORWARD_FIXTURE_COUNT && new Set(FORWARD_FIXTURES).size === FORWARD_FIXTURE_COUNT, `the forward table names ${FORWARD_FIXTURES.length} fixtures`)
    for (const f of FORWARD_FIXTURES) {
      for (const k of ['round-trip', 'validation', 'report']) check(r[`forward/${f}/${k}`], `forward/${f}/${k} is not registered`)
      c.count(1)
    }
    const extra = Object.keys(r).map(k => /^forward\/([^/]+)\/round-trip$/.exec(k)?.[1]).filter(f => f !== undefined && !FORWARD_FIXTURES.includes(f))
    check(!extra.length, `forward fixtures registered that the table does not name: ${extra.join(', ')}`)
  })

  add('registry/stage2-fixtures/in-scope', c => {
    const got = Object.keys(generateEntries(s.root)).filter(k => /^import\/stage2-\d\d\/repairs$/.test(k)).map(k => k.split('/')[1]).sort()
    const want = [...IMPORT_FIXTURES['stage 2, stripped']].sort()
    c.count(got.length)
    check(isDeepStrictEqual(got, want), `stage 2 import fixtures the generator registers: ${got.join(' ')}; expected ${want.join(' ')}`)
  })

  return cases
}
