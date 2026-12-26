// The registry's own checks: its entries are well formed, its generated entries
// are what the generator writes, and it registers exactly the samples, fixtures
// and inputs this build owns.

import { isDeepStrictEqual } from 'node:util'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { ofpKinds } from '../../src/simpledraw/kinds.ts'
import {
  FORWARD_FIXTURE_COUNT, FORWARD_FIXTURES, IMPORT_COMPARE_STEP, IMPORT_FIXTURE_COUNT, IMPORT_FIXTURES, IMPORT_REPAIRS_STEP,
  LATER_IMPORT_FIXTURES, REJECTION_FIXTURES, SAMPLE_STEPS, WHOLE_FROM
} from '../lib/fixture-ids.ts'
import {
  FIRST_STEP, LAST_STEP, MAX_STEP, entryProblems, loadBuildStep, loadRegistry, loadRequiredInputs, type Registry
} from '../lib/registry.ts'
import {
  generateEntries, isGeneratedId, loadKindSteps, sampleInfo, withRecordedChanges
} from '../../tools/scope-from-kinds.ts'

// Floors restated here rather than imported, so a change to the generator's
// floors fails this suite instead of moving both sides together.
const FLOOR = { report: 5, coreValues: 5, stage2Export: 6, stacking: 11, stage2Import: 13, editIsolation: 13 }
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

  add('registry/build-step/valid', () => {
    const step = loadBuildStep(s.root)
    check(step <= MAX_STEP, `build step ${step}`)
  })

  add('registry/kind-steps/valid', c => {
    const ks = loadKindSteps(s.root)
    for (const side of ['simpledraw', 'ofp'] as const) {
      const m = ks[side]
      check(m && typeof m === 'object', `kind-steps.json has no "${side}" table`)
      for (const [k, v] of Object.entries(m)) {
        check(Number.isInteger(v) && v >= 1 && v <= MAX_STEP, `${side} kind "${k}" has step ${v}`)
      }
      c.count(Object.keys(m).length)
    }
  })

  add('registry/generated/matches', c => {
    const r = reg()
    const gen = generateEntries(s.root)
    const problems: string[] = []
    for (const [k, g] of Object.entries(gen)) {
      const want = withRecordedChanges(g, r[k])
      if (!r[k]) problems.push(`${k} is generated but not in the registry`)
      else if (!isDeepStrictEqual(r[k], want)) problems.push(`${k} is ${JSON.stringify(r[k])}, the generator gives ${JSON.stringify(want)}`)
    }
    for (const k of Object.keys(r)) if (isGeneratedId(k) && !(k in gen)) problems.push(`${k} has a generated id but the generator does not write it`)
    c.count(Object.keys(gen).length)
    if (problems.length) fail(`${problems.length} differences (run node tools/scope-from-kinds.ts --write and review): ${problems.slice(0, 10).join('; ')}`)
  })

  add('registry/core-samples/from', c => {
    const gen = generateEntries(s.root)
    const problems: string[] = []
    const expect = (k: string, from: number) => {
      if (!gen[k]) problems.push(`${k} is not generated`)
      else if (gen[k].from !== from) problems.push(`${k}: from ${gen[k].from}, expected ${from}`)
    }
    for (const [n, step] of Object.entries(SAMPLE_STEPS)) {
      for (const k of ['round-trip', 'validation', 'reserialise', 'reserialise-rounded']) expect(id(n, k), step)
      expect(id(n, 'report'), Math.max(step, FLOOR.report))
      expect(id(n, 'core-values'), Math.max(step, FLOOR.coreValues))
      if (n !== '38') {
        expect(id(n, 'stage2-export'), Math.max(step, FLOOR.stage2Export))
        expect(id(n, 'stage2-import'), Math.max(step, FLOOR.stage2Import))
      }
      if (IMAGES.includes(n)) expect(id(n, 'report-no-images'), Math.max(step, FLOOR.report))
      if (STACKING.includes(n)) expect(id(n, 'stacking'), Math.max(step, FLOOR.stacking))
      c.count(1)
    }
    check(Object.keys(SAMPLE_STEPS).length === 38, `the table names ${Object.keys(SAMPLE_STEPS).length} samples, not 38`)
    if (problems.length) fail(problems.join('; '))
  })

  add('registry/core-samples/set', c => {
    const bySample = samplesOf(reg())
    const r = reg()
    const whole = [...bySample.entries()].filter(([, ids]) => ids.every(k => r[k].from <= LAST_STEP)).map(([n]) => n).sort()
    const want = Object.keys(SAMPLE_STEPS).sort()
    c.count(whole.length)
    check(isDeepStrictEqual(whole, want), `samples with every sample-level check ≤ ${LAST_STEP}: ${whole.join(' ')}; expected ${want.join(' ')}`)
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
    check(e.from === 12, `llm/files from is ${e.from}, expected 12`)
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

  add('registry/generated/files', c => {
    const r = reg()
    const bad = Object.keys(r).filter(k => /^sample\/\d\d\/(report|report-no-images|core-values|stacking|stage2-export|stage2-import)$/.test(k))
      .filter(k => { c.count(1); return !(r[k].files?.length) })
    if (bad.length) fail(`no files: ${bad.join(', ')}`)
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
      const want = Math.max(info.step, FLOOR.editIsolation)
      check(e.from === want || (e.deferred !== undefined && e.from > want), `${id(info.n, 'edit-isolation')}: from ${e.from}, expected ${want}`)
      c.count(1)
    }
  })

  // A check that loops over nothing passes unless it must count something, so each one
  // of this build's steps states how much, but those that compare one named file.
  add('registry/later-steps/min', c => {
    const oneFile = /^(sample\/\d\d\/(round-trip|validation|report|report-no-images|reserialise|reserialise-rounded|stage2-export|stage2-import)|forward\/[^/]+\/(round-trip|validation|report)|import\/[^/]+\/(repairs|compare))$/
    const bad = Object.entries(reg()).filter(([k, e]) => e.from >= FIRST_STEP && !oneFile.test(k) && !((e.min ?? 0) >= 1)).map(([k]) => k)
    if (bad.length) fail(`no min: ${bad.join(', ')}`)
    c.count(1)
  })

  add('registry/import/files', c => {
    const r = reg()
    for (const k of Object.keys(r)) {
      const m = /^import\/([^/]+)\/(repairs|compare)$/.exec(k)
      if (!m) continue
      const want = [`test/fixtures/import/${m[1]}/oracle.json`]
      check(isDeepStrictEqual(r[k].files, want), `${k}: files ${JSON.stringify(r[k].files)}, expected ${JSON.stringify(want)}`)
      c.count(1)
    }
  })

  add('registry/import/fixture-ids', c => {
    const r = reg()
    const want = Object.values(IMPORT_FIXTURES).flat().sort()
    check(want.length === IMPORT_FIXTURE_COUNT, `the fixture table names ${want.length} import fixtures, not ${IMPORT_FIXTURE_COUNT}`)
    check(new Set(want).size === want.length, 'the fixture table names an import fixture twice')
    const inScope = new Set<string>()
    for (const k of Object.keys(r)) {
      const m = /^import\/([^/]+)\//.exec(k)
      if (m && r[k].from <= LAST_STEP) inScope.add(m[1])
    }
    const got = [...inScope].sort()
    const missing = want.filter(f => !inScope.has(f))
    const extra = got.filter(f => !want.includes(f))
    check(!missing.length && !extra.length, `import fixtures in scope differ: missing ${missing.join(', ') || 'none'}; not in the table ${extra.join(', ') || 'none'}`)
    const later = new Map(Object.entries(LATER_IMPORT_FIXTURES).flatMap(([step, ids]) => ids.map(f => [f, Number(step)] as const)))
    for (const f of later.keys()) check(want.includes(f), `later import fixture ${f} is not in the table`)
    for (const [f, step] of Object.entries(WHOLE_FROM)) {
      check(want.includes(f), `${f}, whole from step ${step}, is not in the table`)
      check((r[`import/${f}/compare`]?.from ?? Infinity) < step, `${f} is listed as whole from step ${step}, but its compare check is not in scope before then`)
    }
    for (const f of want) {
      for (const [check2, from] of [['repairs', later.get(f) ?? IMPORT_REPAIRS_STEP], ['compare', later.get(f) ?? IMPORT_COMPARE_STEP]] as const) {
        const e = r[`import/${f}/${check2}`]
        check(e, `import/${f}/${check2} is not registered`)
        check(e.from === from || (e.deferred !== undefined && e.from > from), `import/${f}/${check2}: from ${e.from}, expected ${from}`)
      }
    }
    for (const f of REJECTION_FIXTURES) check(want.includes(f), `rejection fixture ${f} is not in the table`)
    c.count(got.length)
  })

  // The LLM-written fixtures hold later kinds, and are compared without them until
  // they are converted: each is whole from the step of its latest kind.
  add('registry/import/whole-from', c => {
    const steps = loadKindSteps(s.root).ofp
    const inputs = loadRequiredInputs(s.root)
    const got: Record<string, number> = {}
    for (const f of IMPORT_FIXTURES['LLM-written']) {
      const last = Math.max(...ofpKinds(c.readJson(inputs[f].path)).flatMap(e => e.kinds.map(k => steps[k])))
      check(Number.isInteger(last), `${f} holds a kind with no step`)
      if (last > IMPORT_COMPARE_STEP) got[f] = last
      c.count(1)
    }
    check(isDeepStrictEqual(got, { ...WHOLE_FROM }), `whole from ${JSON.stringify(got)}, but the table says ${JSON.stringify(WHOLE_FROM)}`)
  })

  add('registry/forward/fixture-ids', c => {
    const r = reg()
    const all = Object.values(FORWARD_FIXTURES).flat()
    check(all.length === FORWARD_FIXTURE_COUNT && new Set(all).size === all.length, `the forward table names ${all.length} fixtures`)
    for (const [step, ids] of Object.entries(FORWARD_FIXTURES)) {
      for (const f of ids) {
        for (const k of ['round-trip', 'validation', 'report']) {
          const e = r[`forward/${f}/${k}`]
          check(e, `forward/${f}/${k} is not registered`)
          check(e.from === Number(step) || (e.deferred !== undefined && e.from > Number(step)), `forward/${f}/${k}: from ${e.from}, expected ${step}`)
        }
        check(isDeepStrictEqual(r[`forward/${f}/report`].files, [`test/expected/reports/forward/${f}.txt`]), `forward/${f}/report has the wrong files`)
        c.count(1)
      }
    }
    const registered = new Set(Object.keys(r).filter(k => r[k].from <= LAST_STEP).map(k => /^forward\/([^/]+)\/round-trip$/.exec(k)?.[1]).filter(Boolean))
    const extra = [...registered].filter(f => !all.includes(f!))
    check(!extra.length, `forward fixtures in scope that the table does not name: ${extra.join(', ')}`)
  })

  add('registry/stage2-fixtures/in-scope', c => {
    const gen = generateEntries(s.root)
    const got = Object.keys(gen).filter(k => /^import\/stage2-\d\d\/repairs$/.test(k) && gen[k].from <= LAST_STEP)
      .map(k => k.split('/')[1]).sort()
    const want = [...IMPORT_FIXTURES['stage 2, stripped']].sort()
    c.count(got.length)
    check(isDeepStrictEqual(got, want), `stage 2 import fixtures the generator puts in scope: ${got.join(' ')}; expected ${want.join(' ')}`)
  })

  return cases
}
