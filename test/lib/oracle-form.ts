// Whether an import fixture's oracle states anything a wrong import could break. One
// with no values, a key this reader does not know, or an element with no pointers
// passes whatever the converter does, so it is a problem, unless the fixture is listed
// here as one whose import has no element to state.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

export const NO_VALUES: Readonly<Record<string, string>> = {
  'fault-empty-file': 'the file holds only its version',
  'fault-thickness-walls': 'every wall gives a thickness in place of its widths, so none is read',
  'stage2-34': 'the sample is empty',
  'stage2-35': 'the sample is empty'
}

const KEYS = new Set(['refused', 'repairs', 'dropped', 'values', 'move', 'canvas', 'report'])

// Keys SimpleDraw's format has that no SimpleDraw file in the repo writes.
const UNWRITTEN_KEYS = ['primaryLengthOffset', 'tertiaryLengthOffset', 'scaleFactor']

let known: Set<string> | undefined
// The keys SimpleDraw's files use, read from the samples and forward fixtures.
function simpledrawKeys (): Set<string> {
  if (known !== undefined) return known
  const out = new Set(UNWRITTEN_KEYS)
  const walk = (v: Json): void => {
    if (Array.isArray(v)) v.forEach(walk)
    else if (isJsonObject(v)) for (const [k, x] of Object.entries(v)) { out.add(k); walk(x) }
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/simpledraw')
  for (const dir of ['samples', 'forward']) for (const f of fs.readdirSync(path.join(root, dir))) if (f.endsWith('.json') && f !== 'manifest.json') walk(JSON.parse(fs.readFileSync(path.join(root, dir, f), 'utf8')) as Json)
  known = out
  return out
}

export const unknownToken = (pointer: string, keys: ReadonlySet<string>): string | undefined => pointer.split('/').slice(1).find(t => !/^\d+$/.test(t) && !keys.has(t))
export const isAbsent = (v: Json): boolean => isJsonObject(v) && v.absent === true

// The widest tolerance a value may have, in metres or degrees: ten times the widest any
// oracle needs.
export const MOST_TOLERANCE = 0.01

// `imported` is the SimpleDraw file, where the import made one; `whole`, that the build
// converts every kind the fixture holds, so that every element must be stated.
export function oracleFormProblems (oracle: object, noValues: boolean, imported?: JsonObject, whole = true): string[] {
  const o = oracle as JsonObject
  const out = Object.keys(o).filter(k => !KEYS.has(k)).map(k => `the oracle has a key "${k}" nothing reads`)
  if (o.refused !== undefined) return out
  const values = isJsonObject(o.values) ? Object.entries(o.values) : []
  if (noValues) {
    if (values.length > 0) out.push('the oracle states values, but its fixture is listed as having none')
    const data = imported !== undefined && isJsonObject(imported.data) ? Object.values(imported.data) : []
    if (data.some(l => Array.isArray(l) && l.length > 0)) out.push('the import made elements, but the fixture is listed as having none to state')
    return out
  }
  // Every element the import made is one it can be wrong about; its points go with the
  // lines that use them.
  const stated = new Set(values.map(([id]) => id))
  const made = imported !== undefined && whole && isJsonObject(imported.data) ? Object.entries(imported.data).flatMap(([list, els]) => (list === 'points' || !Array.isArray(els) ? [] : els)) : []
  const unstated = made.filter(e => isJsonObject(e) && !stated.has(String(e.id))).map(e => String((e as JsonObject).id))
  if (values.length > 0 && unstated.length > 0) out.push(`the oracle says nothing of ${unstated.length} of the ${made.length} elements the import made (${unstated.slice(0, 3).join(', ')})`)
  if (values.length === 0) out.push('the oracle states no values, so it would hold for any import')
  for (const [id, v] of values) {
    if (!isJsonObject(v) || Object.keys(v).length === 0) { out.push(`the oracle states nothing of ${id}`); continue }
    // A key must exist somewhere for its absence here to say something.
    for (const [pointer, x] of Object.entries(v)) {
      if (isJsonObject(x) && typeof x.tol === 'number' && x.tol > MOST_TOLERANCE) out.push(`the oracle gives ${id}${pointer} a tolerance of ${x.tol}, and none may be over ${MOST_TOLERANCE}`)
      const t = isAbsent(x) ? unknownToken(pointer, simpledrawKeys()) : undefined
      if (t !== undefined) out.push(`the oracle says ${id}${pointer} is absent, and SimpleDraw has no key "${t}"`)
    }
  }
  return out
}
