// Generates the registry's sample-level entries from the samples and the stage 2 files:
// every per-sample check, the per-kind sweep, and the stage 2 import fixtures. Every other entry in test/scope.json is written by hand.
//
//   node tools/scope-from-kinds.ts           report whether test/scope.json is current (exit 1 if not)
//   node tools/scope-from-kinds.ts --write   rewrite the generated entries, keeping the hand-written ones

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { simpledrawKinds } from '../src/simpledraw/kinds.ts'
import type { Entry, Registry } from '../test/lib/registry.ts'

export const SAMPLES_DIR = 'test/fixtures/simpledraw/samples'
export const STAGE2_DIR = 'test/fixtures/stage2'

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

export interface SampleInfo {
  n: string
  hasElements: boolean
  hasStage2: boolean
}

function stage2Numbers (root: string): string[] {
  return fs.readdirSync(path.join(root, STAGE2_DIR)).filter(f => /^\d\d-.*\.ofp\.json$/.test(f)).sort().map(f => f.slice(0, 2))
}

export function sampleInfo (root: string): SampleInfo[] {
  const dir = path.join(root, SAMPLES_DIR)
  const stage2 = new Set(stage2Numbers(root))
  return fs.readdirSync(dir).filter(f => /^\d\d-.*\.json$/.test(f)).sort().map(f => ({
    n: f.slice(0, 2),
    hasElements: simpledrawKinds(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).some(e => e.kinds.length > 0),
    hasStage2: stage2.has(f.slice(0, 2))
  }))
}

export function generateEntries (root: string): Registry {
  const out: Registry = {}
  const put = (id: string, e: Entry = {}) => { out[id] = e }

  for (const { n, hasElements, hasStage2 } of sampleInfo(root)) {
    const id = (check: string) => `sample/${n}/${check}`
    put(id('round-trip'))
    put(id('validation'))
    put(id('report'))
    if (IMAGE_SAMPLES.includes(n)) put(id('report-no-images'))
    put(id('reserialise'))
    put(id('reserialise-rounded'))
    if (ROUNDING_SAMPLES.includes(n)) put(id('rounding-changed'), { min: 1 })
    if (STACKING_SAMPLES.includes(n)) put(id('stacking'), { min: STATED_STACKING[n] ?? 1 })
    put(id('core-values'), hasElements ? { min: (STATED_ELEMENTS[n] ?? 1) + (STATED_FILE_VALUES.includes(n) ? 1 : 0) } : {})
    if (hasStage2) {
      put(id('stage2-export'))
      put(id('stage2-import'))
    }
    if (hasElements) {
      put(id('edit-isolation'), { suite: 'slow', ...(n in STATED_ELEMENTS ? { min: 2 * STATED_ELEMENTS[n] } : {}) })
      put(`sweep/${n}`, n in STATED_SWEEP ? { min: STATED_SWEEP[n] } : {})
    }
  }

  for (const n of stage2Numbers(root)) {
    put(`import/stage2-${n}/repairs`)
    put(`import/stage2-${n}/compare`)
  }
  return out
}

export function sortRegistry (r: Registry): Registry {
  const out: Registry = {}
  for (const id of Object.keys(r).sort()) out[id] = r[id]
  return out
}

// test/scope.json with its generated entries replaced by fresh ones.
export function regenerate (root: string, current: Registry): Registry {
  const merged: Registry = {}
  for (const [id, e] of Object.entries(current)) if (!isGeneratedId(id)) merged[id] = e
  for (const [id, e] of Object.entries(generateEntries(root))) {
    if (id in merged) throw new Error(`${id} is both generated and hand-written`)
    merged[id] = e
  }
  return sortRegistry(merged)
}

// One check per line, so that a change to one shows as one line.
export function formatRegistry (r: Registry): string {
  return `{\n${Object.entries(r).map(([id, e]) => `  ${JSON.stringify(id)}: ${JSON.stringify(e)}`).join(',\n')}\n}\n`
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const scopePath = path.join(root, 'test/scope.json')
  const current = JSON.parse(fs.readFileSync(scopePath, 'utf8')) as Registry
  const next = regenerate(root, current)
  const text = formatRegistry(next)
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
