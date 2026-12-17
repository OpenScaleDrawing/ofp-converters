// Stage 2's OFP outputs were written by an LLM from the samples, without this
// converter: a second opinion, with known errors. This lists every element-level
// difference between the converter's OFP output for a sample and stage 2's, so
// that each one can be explained, in test/expected/stage2-differences.json, by a
// mapping rule or a stage 2 error. Elements are matched by id, then by list and a
// position within STAGE2_MATCH_DISTANCE; an element matched by neither is itself a
// difference. Each matched pair is compared property by property, extensions
// aside, numbers within STAGE2_LENGTH_TOLERANCE (STAGE2_ANGLE_TOLERANCE for
// angles, modulo 360 for orientations), a wall's connections as a set. A top-level
// property one side leaves out reads as its OFP default, so writing a default out
// is no difference.
//
//   node tools/compare-stage2.ts <sample number> …   print the export differences

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ELEMENT_DEFS } from '../src/ofp/checks.ts'
import { defaultFor } from '../src/ofp/defaults.ts'
import { STAGE2_ANGLE_TOLERANCE, STAGE2_LENGTH_TOLERANCE, STAGE2_MATCH_DISTANCE } from '../src/simpledraw/constants.ts'
import { toOfp } from '../src/simpledraw/export.ts'
import { isJsonObject, type Json, type JsonObject } from '../src/util/json.ts'
import { mod360 } from '../src/util/round.ts'

export const STAGE2_DIR = 'test/fixtures/stage2'
export const SAMPLES_DIR = 'test/fixtures/simpledraw/samples'

export interface Difference {
  sample: string
  direction: 'export' | 'import'
  // The element's id, or, for one only stage 2 has, its id there.
  element: string
  // The property that differs; "(only in the converter's output)" or "(only in
  // stage 2's)" for an element with no counterpart.
  field: string
}

export const ONLY_OURS = '(only in the converter\'s output)'
export const ONLY_THEIRS = '(only in stage 2\'s)'

const ORIENTATIONS = new Set(['rotation', 'direction', 'startAngle', 'northAngle'])
const ANGLES = new Set([...ORIENTATIONS, 'sweep', 'openAngle', 'angle', 'turn'])

// A point an element is placed by, for matching elements whose ids differ.
function placeOf (el: JsonObject): [number, number] | undefined {
  const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')
  for (const k of ['position', 'start', 'point', 'center']) if (isPoint(el[k])) return el[k]
  const outer = isJsonObject(el.polygon) ? el.polygon.outer : el.outer
  if (Array.isArray(outer) && isPoint(outer[0])) return outer[0]
  if (Array.isArray(el.points) && isPoint(el.points[0])) return el.points[0]
  return undefined
}

function same (a: Json | undefined, b: Json | undefined, key: string | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (key !== undefined && ORIENTATIONS.has(key)) {
      const d = Math.abs(mod360(a) - mod360(b))
      return Math.min(d, 360 - d) <= STAGE2_ANGLE_TOLERANCE + 1e-12
    }
    return Math.abs(a - b) <= (key !== undefined && ANGLES.has(key) ? STAGE2_ANGLE_TOLERANCE : STAGE2_LENGTH_TOLERANCE) + 1e-12
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i], key))
  if (isJsonObject(a) && isJsonObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    return [...keys].every(k => same(a[k], b[k], k))
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

const byEnds = (cs: Json | undefined): Json | undefined =>
  Array.isArray(cs) ? [...cs].sort((x, y) => JSON.stringify(x) < JSON.stringify(y) ? -1 : JSON.stringify(x) > JSON.stringify(y) ? 1 : 0) : cs

// Every difference between the elements of two OFP documents.
export function elementDifferences (sample: string, direction: Difference['direction'], ours: JsonObject, theirs: JsonObject): Difference[] {
  const out: Difference[] = []
  for (const list of Object.keys(ELEMENT_DEFS)) {
    const a = (Array.isArray(ours[list]) ? ours[list] : []).filter(isJsonObject)
    const b = (Array.isArray(theirs[list]) ? theirs[list] : []).filter(isJsonObject)
    const pairs: [JsonObject, JsonObject][] = []
    const freeA = new Set(a)
    const freeB = new Set(b)
    for (const x of a) {
      const y = b.find(e => freeB.has(e) && e.id === x.id)
      if (y !== undefined) { pairs.push([x, y]); freeA.delete(x); freeB.delete(y) }
    }
    for (const x of [...freeA]) {
      const p = placeOf(x)
      const y = p === undefined ? undefined : [...freeB].find(e => { const q = placeOf(e); return q !== undefined && Math.hypot(p[0] - q[0], p[1] - q[1]) <= STAGE2_MATCH_DISTANCE })
      if (y !== undefined) { pairs.push([x, y]); freeA.delete(x); freeB.delete(y) }
    }
    for (const x of freeA) out.push({ sample, direction, element: String(x.id), field: ONLY_OURS })
    for (const y of freeB) out.push({ sample, direction, element: String(y.id), field: ONLY_THEIRS })
    const valueOf = (el: JsonObject, k: string): Json | undefined =>
      Object.hasOwn(el, k) ? el[k] : defaultFor(ELEMENT_DEFS[list], `/${k}`, el)?.value as Json | undefined
    for (const [x, y] of pairs) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)].filter(k => k !== 'extensions'))
      for (const k of keys) {
        const u = k === 'connections' ? byEnds(valueOf(x, k)) : valueOf(x, k)
        const v = k === 'connections' ? byEnds(valueOf(y, k)) : valueOf(y, k)
        if (!same(u, v, k)) out.push({ sample, direction, element: String(x.id), field: k })
      }
    }
  }
  return out
}

// The export differences for sample `n`, reading from `root`.
export function exportDifferences (root: string, n: string): Difference[] {
  const sample = fs.readdirSync(path.join(root, SAMPLES_DIR)).find(f => f.startsWith(`${n}-`) && f.endsWith('.json'))
  const stage2 = fs.readdirSync(path.join(root, STAGE2_DIR)).find(f => f.startsWith(`${n}-`) && f.endsWith('.ofp.json'))
  if (sample === undefined || stage2 === undefined) throw new Error(`sample ${n} has no ${sample === undefined ? 'sample' : 'stage 2 output'}`)
  const ours = toOfp(fs.readFileSync(path.join(root, SAMPLES_DIR, sample), 'utf8')).ofp
  const theirs = JSON.parse(fs.readFileSync(path.join(root, STAGE2_DIR, stage2), 'utf8')) as JsonObject
  return elementDifferences(n, 'export', ours, theirs)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  for (const n of process.argv.slice(2)) for (const d of exportDifferences(root, n)) console.log(JSON.stringify(d))
}
