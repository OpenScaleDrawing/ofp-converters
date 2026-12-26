// Generates the registry's sample-level entries from each sample's kinds and
// test/kind-steps.json: every per-sample check, the per-kind sweep, and the stage 2
// import fixtures. Every other entry in test/scope.json is written by hand.
//
//   node tools/scope-from-kinds.ts           report whether test/scope.json is current (exit 1 if not)
//   node tools/scope-from-kinds.ts --write   rewrite the generated entries, keeping the hand-written ones

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ofpKinds, simpledrawKinds, type ClassifiedElement } from '../src/simpledraw/kinds.ts'
import type { Entry, Registry } from '../test/lib/registry.ts'

export const SAMPLES_DIR = 'test/fixtures/simpledraw/samples'
export const STAGE2_DIR = 'test/fixtures/stage2'

// The file level (header, file residue, free points) lands at this step; a sample
// with no elements is whole there.
export const FILE_LEVEL_STEP = 4
// The partial export, and so the sweep, exists from this step.
export const SWEEP_FROM = 6

// Per-sample checks, with their floors: a check cannot come into scope before the
// step that builds what it needs.
export const FLOORS: Record<string, number> = {
  report: 5,
  'core-values': 5,
  'stage2-export': 6,
  stacking: 11,
  'stage2-import': 13,
  'edit-isolation': 13
}
// Import fixtures: repairs are compared from step 12, whole files from step 13.
export const IMPORT_REPAIRS_FROM = 12
export const IMPORT_COMPARE_FROM = 13
// Samples whole by this step have expected core values: all of them.
export const CORE_LAST_STEP = 22

// Samples with drawing-order cases (`test/expected/stacking.json`).
export const STACKING_SAMPLES = ['15', '17', '26', '29', '31', '32', '36']
// Samples with pictures, whose report without them is another.
export const IMAGE_SAMPLES = ['24', '30', '37']
// Samples with values finer than the rounding, so rounding must change one.
export const ROUNDING_SAMPLES = ['29', '30', '32']

// How many elements the independently written core values state for each sample beyond
// the core, by hand from those files. Edit isolation deletes and moves at least these.
export const STATED_ELEMENTS: Readonly<Record<string, number>> = {
  '05': 9, 11: 5, 12: 2, 14: 8, 16: 20, 18: 36, 19: 2, 20: 5, 21: 26, 22: 14, 23: 12, 24: 2, 25: 5, 26: 6, 27: 25, 28: 14,
  30: 3, 31: 10, 33: 33, 37: 3
}
// Those that also state values of the file, counted as one more.
export const STATED_FILE_VALUES = ['25', '27', '31', '33']
// The drawing-order cases `test/expected/stacking.json` states for the later samples.
export const STATED_STACKING: Readonly<Record<string, number>> = { 26: 1, 31: 5 }
// The lines of sample 19 and the curves of sample 20, which are all each holds.
export const STATED_SWEEP: Readonly<Record<string, number>> = { 19: 9, 20: 5 }

export const PER_SAMPLE_CHECKS = [
  'round-trip', 'validation', 'report', 'report-no-images', 'reserialise', 'reserialise-rounded', 'rounding-changed',
  'stacking', 'core-values', 'stage2-export', 'stage2-import', 'edit-isolation'
]

export function isGeneratedId (id: string): boolean {
  return new RegExp(`^sample/\\d\\d/(${PER_SAMPLE_CHECKS.join('|')})$`).test(id) ||
    /^sweep\/\d\d$/.test(id) ||
    /^import\/stage2-\d\d\/(repairs|compare)$/.test(id)
}

export interface KindSteps {
  simpledraw: Record<string, number>
  ofp: Record<string, number>
}

export function loadKindSteps (root: string): KindSteps {
  return JSON.parse(fs.readFileSync(path.join(root, 'test/kind-steps.json'), 'utf8'))
}

function readJson (abs: string): unknown {
  return JSON.parse(fs.readFileSync(abs, 'utf8'))
}

function elementStep (el: ClassifiedElement, steps: Record<string, number>, where: string): number {
  let s = 0
  for (const k of el.kinds) {
    const v = steps[k]
    if (v === undefined) throw new Error(`${where}: ${el.list}[${el.index}] (${el.id ?? 'no id'}) has kind "${k}", which test/kind-steps.json does not list`)
    s = Math.max(s, v)
  }
  return s
}

export interface SampleInfo {
  n: string
  base: string
  step: number
  // The first step at which one of its elements is converted, or undefined if it has none.
  firstElementStep: number | undefined
  hasStage2: boolean
}

export function sampleInfo (root: string, ks: KindSteps = loadKindSteps(root)): SampleInfo[] {
  const dir = path.join(root, SAMPLES_DIR)
  const stage2 = new Set(fs.readdirSync(path.join(root, STAGE2_DIR)).filter(f => f.endsWith('.ofp.json')).map(f => f.slice(0, 2)))
  const out: SampleInfo[] = []
  for (const f of fs.readdirSync(dir).filter(f => /^\d\d-.*\.json$/.test(f)).sort()) {
    const els = simpledrawKinds(readJson(path.join(dir, f))).filter(e => e.kinds.length > 0)
    const steps = els.map(e => elementStep(e, ks.simpledraw, f))
    out.push({
      n: f.slice(0, 2),
      base: f.slice(0, -'.json'.length),
      step: Math.max(FILE_LEVEL_STEP, ...steps),
      firstElementStep: steps.length ? Math.min(...steps) : undefined,
      hasStage2: stage2.has(f.slice(0, 2))
    })
  }
  return out
}

export function stage2Steps (root: string, ks: KindSteps = loadKindSteps(root)): Map<string, number> {
  const out = new Map<string, number>()
  const dir = path.join(root, STAGE2_DIR)
  for (const f of fs.readdirSync(dir).filter(f => /^\d\d-.*\.ofp\.json$/.test(f)).sort()) {
    const els = ofpKinds(readJson(path.join(dir, f)))
    out.set(f.slice(0, 2), Math.max(FILE_LEVEL_STEP, ...els.map(e => elementStep(e, ks.ofp, f))))
  }
  return out
}

export function generateEntries (root: string): Registry {
  const ks = loadKindSteps(root)
  const out: Registry = {}
  const put = (id: string, e: Entry) => { out[id] = e }

  for (const s of sampleInfo(root, ks)) {
    const at = (check: string) => Math.max(s.step, FLOORS[check] ?? 0)
    const id = (check: string) => `sample/${s.n}/${check}`
    const hasElements = s.firstElementStep !== undefined
    put(id('round-trip'), { from: at('round-trip') })
    put(id('validation'), { from: at('validation') })
    put(id('report'), { from: at('report'), files: [`test/expected/reports/${s.base}.txt`] })
    if (IMAGE_SAMPLES.includes(s.n)) put(id('report-no-images'), { from: at('report'), files: [`test/expected/reports/${s.base}.no-images.txt`] })
    put(id('reserialise'), { from: at('reserialise') })
    put(id('reserialise-rounded'), { from: at('reserialise-rounded') })
    if (ROUNDING_SAMPLES.includes(s.n)) put(id('rounding-changed'), { from: at('rounding-changed'), min: 1 })
    if (STACKING_SAMPLES.includes(s.n)) put(id('stacking'), { from: at('stacking'), min: STATED_STACKING[s.n] ?? 1, files: ['test/expected/stacking.json'] })
    if (s.step <= CORE_LAST_STEP) {
      const e: Entry = { from: at('core-values'), files: [`test/expected/core-values/${s.n}.json`] }
      if (hasElements) e.min = (STATED_ELEMENTS[s.n] ?? 1) + (STATED_FILE_VALUES.includes(s.n) ? 1 : 0)
      put(id('core-values'), e)
    }
    if (s.hasStage2) {
      put(id('stage2-export'), { from: at('stage2-export'), files: ['test/expected/stage2-differences.json'] })
      put(id('stage2-import'), { from: at('stage2-import'), files: ['test/expected/stage2-differences.json'] })
    }
    if (hasElements) {
      put(id('edit-isolation'), { from: at('edit-isolation'), suite: 'slow', ...(s.n in STATED_ELEMENTS ? { min: 2 * STATED_ELEMENTS[s.n] } : {}) })
      put(`sweep/${s.n}`, { from: Math.max(SWEEP_FROM, s.firstElementStep!), ...(s.n in STATED_SWEEP ? { min: STATED_SWEEP[s.n] } : {}) })
    }
  }

  for (const [n, step] of stage2Steps(root, ks)) {
    const files = [`test/fixtures/import/stage2-${n}/oracle.json`]
    // Repairs need only reading and validity, so any fixture whose kinds land within
    // the core is compared from step 12; whole files need arrangement too.
    const repairs = step <= IMPORT_COMPARE_FROM ? IMPORT_REPAIRS_FROM : step
    put(`import/stage2-${n}/repairs`, { from: repairs, files })
    put(`import/stage2-${n}/compare`, { from: Math.max(step, IMPORT_COMPARE_FROM), files })
  }
  return out
}

export function sortRegistry (r: Registry): Registry {
  const out: Registry = {}
  for (const id of Object.keys(r).sort()) out[id] = r[id]
  return out
}

// A generated entry as it should stand in the registry: the generator's values,
// except a deferral or a lowered `min` someone recorded with its reason, which a
// regeneration must not silently undo.
export function withRecordedChanges (gen: Entry, cur: Entry | undefined): Entry {
  const e: Entry = { ...gen }
  if (cur?.deferred !== undefined && cur.from > gen.from) {
    e.from = cur.from
    e.deferred = cur.deferred
  }
  if (cur?.minReason !== undefined && (cur.min ?? 0) < (gen.min ?? 0)) {
    if (cur.min === undefined) delete e.min
    else e.min = cur.min
    e.minReason = cur.minReason
  }
  return e
}

// test/scope.json with its generated entries replaced by fresh ones.
export function regenerate (root: string, current: Registry): Registry {
  const merged: Registry = {}
  for (const [id, e] of Object.entries(current)) if (!isGeneratedId(id)) merged[id] = e
  for (const [id, e] of Object.entries(generateEntries(root))) {
    if (id in merged) throw new Error(`${id} is both generated and hand-written`)
    merged[id] = withRecordedChanges(e, current[id])
  }
  return sortRegistry(merged)
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const scopePath = path.join(root, 'test/scope.json')
  const current = JSON.parse(fs.readFileSync(scopePath, 'utf8')) as Registry
  const next = regenerate(root, current)
  const text = JSON.stringify(next, null, 2) + '\n'
  if (process.argv.includes('--write')) {
    fs.writeFileSync(scopePath, text)
    console.log(`wrote ${Object.keys(next).length} entries to test/scope.json`)
  } else if (fs.readFileSync(scopePath, 'utf8') === text) {
    console.log('test/scope.json is current')
  } else {
    console.log('test/scope.json differs from what the generator writes; run with --write and review the diff')
    process.exitCode = 1
  }
}
