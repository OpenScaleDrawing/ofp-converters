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
//   node tools/compare-stage2.ts <sample number> …            print the export differences
//   node tools/compare-stage2.ts --import <sample number> …   print the import differences

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ELEMENT_DEFS } from '../src/ofp/checks.ts'
import { defaultFor } from '../src/ofp/defaults.ts'
import { STAGE2_ANGLE_TOLERANCE, STAGE2_LENGTH_TOLERANCE, STAGE2_MATCH_DISTANCE } from '../src/simpledraw/constants.ts'
import { toOfp } from '../src/simpledraw/export.ts'
import { importOfp } from '../src/simpledraw/import/index.ts'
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

// ---- Import ----------------------------------------------------------------------------

// The fields compared on each SimpleDraw element, by its `type`: positions, sizes and
// kinds. A line's ends are compared by where they are, not by their point ids.
const SD_FIELDS: Readonly<Record<string, readonly string[]>> = {
  point: ['x', 'y'],
  line: ['lineType', 'outsideWidth', 'insideWidth', 'start', 'end'],
  lineItem: ['itemType', 'line', 'position', 'width'],
  item: ['itemType', 'x', 'y', 'width', 'length', 'angle'],
  text: ['x', 'y', 'content', 'fontSize']
}
const RADIANS = STAGE2_ANGLE_TOLERANCE * Math.PI / 180

// Every difference between a SimpleDraw file the import wrote (`ours`, its move
// `move` taken off) and the original sample (`theirs`): elements matched by id, then
// by kind and a position within STAGE2_MATCH_DISTANCE; one matched by neither is a
// difference ("only in the converter's output", or "only in stage 2's" for one only
// the sample has). Lengths compare within STAGE2_LENGTH_TOLERANCE, angles within
// STAGE2_ANGLE_TOLERANCE, modulo a turn.
export function simpledrawDifferences (sample: string, ours: JsonObject, theirs: JsonObject, move: readonly [number, number]): Difference[] {
  const out: Difference[] = []
  const all = (f: JsonObject): JsonObject[] => Object.values(isJsonObject(f.data) ? f.data : {}).flatMap(v => (Array.isArray(v) ? v.filter(isJsonObject) : []))
  const pointsOf = (f: JsonObject, dx: number, dy: number): Map<string, [number, number]> =>
    new Map(all(f).filter(e => e.type === 'point' && typeof e.x === 'number' && typeof e.y === 'number').map(e => [e.id as string, [(e.x as number) - dx, (e.y as number) - dy]]))
  const ourPoints = pointsOf(ours, move[0], move[1])
  const theirPoints = pointsOf(theirs, 0, 0)
  const kind = (e: JsonObject): string => `${String(e.type)}/${String(e.itemType ?? '')}`
  const value = (e: JsonObject, k: string, points: Map<string, [number, number]>, dx: number, dy: number): Json | undefined => {
    if (e.type === 'line' && (k === 'start' || k === 'end')) return points.get(e[k] as string) ?? null
    if (k === 'x' && typeof e.x === 'number') return e.x - dx
    if (k === 'y' && typeof e.y === 'number') return e.y - dy
    return e[k]
  }
  const where = (e: JsonObject, points: Map<string, [number, number]>, dx: number, dy: number): [number, number] | undefined =>
    typeof e.x === 'number' && typeof e.y === 'number' ? [e.x - dx, e.y - dy] : e.type === 'line' ? points.get(e.start as string) : undefined
  const a = all(ours)
  const b = all(theirs)
  const freeB = new Set(b)
  const pairs: [JsonObject, JsonObject][] = []
  const unmatched: JsonObject[] = []
  for (const x of a) {
    const y = b.find(e => freeB.has(e) && e.id === x.id && e.type === x.type)
    if (y !== undefined) { pairs.push([x, y]); freeB.delete(y) } else unmatched.push(x)
  }
  for (const x of unmatched) {
    const p = where(x, ourPoints, move[0], move[1])
    const y = p === undefined ? undefined : [...freeB].find(e => { const q = where(e, theirPoints, 0, 0); return kind(e) === kind(x) && q !== undefined && Math.hypot(p[0] - q[0], p[1] - q[1]) <= STAGE2_MATCH_DISTANCE })
    if (y !== undefined) { pairs.push([x, y]); freeB.delete(y) } else out.push({ sample, direction: 'import', element: String(x.id), field: ONLY_OURS })
  }
  for (const y of freeB) out.push({ sample, direction: 'import', element: String(y.id), field: ONLY_THEIRS })
  for (const [x, y] of pairs) {
    for (const k of SD_FIELDS[String(x.type)] ?? ['type']) {
      const u = value(x, k, ourPoints, move[0], move[1])
      const v = value(y, k, theirPoints, 0, 0)
      let same: boolean
      if (k === 'angle' && typeof u === 'number' && typeof v === 'number') {
        const d = Math.abs(((u - v) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI))
        same = Math.min(d, 2 * Math.PI - d) <= RADIANS + 1e-12
      } else if (typeof u === 'number' && typeof v === 'number') same = Math.abs(u - v) <= STAGE2_LENGTH_TOLERANCE + 1e-12
      else if (Array.isArray(u) && Array.isArray(v)) same = u.length === v.length && u.every((n, i) => Math.abs((n as number) - (v[i] as number)) <= STAGE2_LENGTH_TOLERANCE + 1e-12)
      else same = JSON.stringify(u) === JSON.stringify(v)
      if (!same) out.push({ sample, direction: 'import', element: String(x.id), field: k })
    }
  }
  return out
}

// The import differences for sample `n`: stage 2's output, stripped of the
// converter's extension, imported and compared with the sample.
export function importDifferences (root: string, n: string): Difference[] {
  const sample = fs.readdirSync(path.join(root, SAMPLES_DIR)).find(f => f.startsWith(`${n}-`) && f.endsWith('.json'))
  const stage2 = fs.readdirSync(path.join(root, STAGE2_DIR)).find(f => f.startsWith(`${n}-`) && f.endsWith('.ofp.json'))
  if (sample === undefined || stage2 === undefined) throw new Error(`sample ${n} has no ${sample === undefined ? 'sample' : 'stage 2 output'}`)
  const theirs = JSON.parse(fs.readFileSync(path.join(root, SAMPLES_DIR, sample), 'utf8')) as JsonObject
  const r = importOfp(stripSimpleDraw(JSON.parse(fs.readFileSync(path.join(root, STAGE2_DIR, stage2), 'utf8')) as Json) as JsonObject)
  if (!r.ok) throw new Error(`sample ${n}: the import of stage 2's output failed: ${r.reason}`)
  return simpledrawDifferences(n, r.simpledraw, theirs, r.notes.canvas.move)
}

// A document without the converter's extension, at the top level and on each element.
export function stripSimpleDraw (v: Json): Json {
  if (Array.isArray(v)) return v.map(stripSimpleDraw)
  if (!isJsonObject(v)) return v
  const out: JsonObject = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === 'extensions' && isJsonObject(x)) {
      const rest: JsonObject = {}
      for (const [ns, y] of Object.entries(x)) if (ns !== 'simpledraw') rest[ns] = stripSimpleDraw(y)
      out[k] = rest
    } else out[k] = stripSimpleDraw(x)
  }
  return out
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const importing = process.argv[2] === '--import'
  for (const n of process.argv.slice(importing ? 3 : 2)) for (const d of (importing ? importDifferences : exportDifferences)(root, n)) console.log(JSON.stringify(d))
}
