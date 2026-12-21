// The values an expected core-values file states for an OFP file:
// `{ elements?: { "<OFP id>": { "<pointer>": <value> } }, file?: { "<pointer>": <value> }, noElements?: true }`.
// `file` holds what belongs to no element, its pointers from the top of the file. A
// value is a JSON value, held exactly; `{ "approx": n, "tol": t }`, a number within t
// of n; or `{ "absent": true }`, a property that must not be there. An object that
// uses one of those words in any other way is a form this reader does not know, and
// is refused rather than compared as a value, as is an unknown key in the file. So is
// what would hold for any export: an element with no pointers, a file that states
// nothing at all, and the absence of a property OFP does not have.

import fs from 'node:fs'
import { ofpSchemaPath } from './ofp-package.ts'
import { MOST_TOLERANCE, isAbsent, unknownToken } from './oracle-form.ts'
import { OracleFormError } from './oracle-values.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
import { getAt } from '../../src/util/pointer.ts'

const KEYS = new Set(['elements', 'file', 'noElements'])
const FORM_WORDS = ['absent', 'approx', 'tol']
const show = (v: unknown): string => JSON.stringify(v)

let properties: Set<string> | undefined
// Every property name OFP's schema defines, at any depth.
function ofpProperties (): Set<string> {
  if (properties !== undefined) return properties
  const out = new Set<string>()
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk)
    else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'properties' && typeof x === 'object' && x !== null) for (const p of Object.keys(x)) out.add(p)
        walk(x)
      }
    }
  }
  walk(JSON.parse(fs.readFileSync(ofpSchemaPath(), 'utf8')))
  properties = out
  return out
}

function valueProblem (at: string, got: Json | undefined, want: Json): string | undefined {
  if (isJsonObject(want) && FORM_WORDS.some(w => Object.hasOwn(want, w))) {
    const keys = Object.keys(want).sort().join()
    if (keys === 'absent' && want.absent === true) return got === undefined ? undefined : `${at} is ${show(got)}, and must be absent`
    if (keys !== 'approx,tol' || typeof want.approx !== 'number' || typeof want.tol !== 'number' || !(want.tol >= 0 && want.tol <= MOST_TOLERANCE)) throw new OracleFormError(`${at}: ${show(want)} is not a value form this reader knows`)
    return typeof got === 'number' && Math.abs(got - want.approx) <= want.tol + 1e-12 ? undefined : `${at} is ${show(got)}, not within ${want.tol} of ${want.approx}`
  }
  return got !== undefined && jsonEqual(got, want) ? undefined : `${at} is ${show(got)}, expected ${show(want)}`
}

// Where an OFP file differs from what `want` states. `count` is told of each element
// compared, and of the file's own values as one.
export function coreValueProblems (ofp: JsonObject, want: Json, count: (n: number) => void = () => {}): string[] {
  if (!isJsonObject(want)) throw new OracleFormError('the expected core values are not an object')
  for (const k of Object.keys(want)) if (!KEYS.has(k)) throw new OracleFormError(`the expected core values have a key "${k}" this reader does not know`)
  const entries = (v: Json | undefined, what: string): [string, Json][] => {
    if (v === undefined) return []
    if (!isJsonObject(v)) throw new OracleFormError(`${what} is not an object`)
    return Object.entries(v)
  }
  const statesNothing = (v: Json | undefined): boolean => v === undefined || (isJsonObject(v) && Object.keys(v).length === 0)
  if (want.noElements !== true && statesNothing(want.elements) && statesNothing(want.file)) throw new OracleFormError('the expected core values state nothing')
  const property = (at: string, pointer: string, v: Json): void => {
    const t = isAbsent(v) ? unknownToken(pointer, ofpProperties()) : undefined
    if (t !== undefined) throw new OracleFormError(`${at}${pointer} is stated absent, and OFP has no property "${t}"`)
  }
  const out: string[] = []
  const byId = new Map<string, JsonObject>()
  for (const v of Object.values(ofp)) if (Array.isArray(v)) for (const el of v) if (isJsonObject(el) && typeof el.id === 'string' && !byId.has(el.id)) byId.set(el.id, el)
  if (want.noElements === true) {
    const lists = Object.entries(ofp).filter(([k, v]) => Array.isArray(v) && k !== 'views' && v.length > 0).map(([k]) => k)
    if (lists.length > 0) out.push(`it has no elements, but its OFP holds ${lists.join(', ')}`)
  }
  for (const [id, values] of entries(want.elements, '"elements"')) {
    if (statesNothing(values)) throw new OracleFormError(`nothing is stated of ${id}`)
    for (const [pointer, v] of entries(values, id)) property(id, pointer, v)
    const el = byId.get(id)
    if (el === undefined) { out.push(`no OFP element ${id}`); continue }
    for (const [pointer, v] of entries(values, id)) out.push(...[valueProblem(`${id}${pointer}`, getAt(el, pointer), v)].filter(x => x !== undefined))
    count(1)
  }
  const file = entries(want.file, '"file"')
  for (const [pointer, v] of file) property('', pointer, v)
  for (const [pointer, v] of file) out.push(...[valueProblem(pointer, getAt(ofp, pointer), v)].filter(x => x !== undefined))
  if (file.length > 0) count(1)
  return out
}
