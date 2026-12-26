// OFP's own checks, from the pinned openfloorplan-spec package: validation
// against the JSON Schema (whole file, one element, or any part of the schema by
// JSON pointer), and the identity, reference and ring checks the schema cannot
// express. Nothing here re-implements a check: a change to the pinned package
// changes what these functions report. See DESIGN-NOTES.md, "OFP's checks".

import { ELEMENT_LISTS, createChecks, referenceIssues, ringIssues, warnings, type Checks, type Issue } from 'openfloorplan-spec/checks-core'
import schema from 'openfloorplan-spec/schema' with { type: 'json' }

import type { JsonObject } from '../util/json.ts'

export { ELEMENT_LISTS, ringIssues, type Issue }

// Each element list's schema definition under `$defs`. The package names the
// lists (and their order); which definition each list holds is the converter's
// own reading of the schema, checked against ELEMENT_LISTS by the tests.
export const ELEMENT_DEFS: Readonly<Record<string, string>> = {
  walls: 'wall',
  separators: 'separator',
  openings: 'opening',
  rooms: 'room',
  areas: 'area',
  stairs: 'stair',
  floorOpenings: 'floorOpening',
  items: 'item',
  worktops: 'worktop',
  shapes: 'shape',
  labels: 'label',
  dimensions: 'dimension',
  images: 'image',
  compasses: 'compass',
  scaleBars: 'scaleBar'
}

export interface SchemaError {
  // JSON pointer to the failing value, relative to what was validated.
  path: string
  keyword: string
  message: string
}

export interface OfpCheckResult {
  schemaErrors: SchemaError[]
  referenceIssues: Issue[]
  ringIssues: Issue[]
  warnings: string[]
}

// The pinned schema, compiled on first use and then shared. It is imported as data
// rather than read from disk, so the checks run in a browser as well as on Node.
let compiled: Checks | undefined
const checks = (): Checks => (compiled ??= createChecks(schema))

type Validator = ReturnType<Checks['compileAt']>

function errorsOf (validate: Validator, value: unknown): SchemaError[] {
  if (validate(value)) return []
  return (validate.errors ?? []).map(e => ({
    path: e.instancePath,
    keyword: e.keyword,
    message: `${e.instancePath === '' ? 'data' : `data${e.instancePath}`} ${e.message ?? 'is invalid'}`
  }))
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// The whole-file check. The checks beyond the schema run only on a JSON object:
// they read the file's lists, and a file that is not an object has none.
export function checkOfp (doc: unknown): OfpCheckResult {
  const schemaErrors = errorsOf(checks().validate, doc)
  if (!isObject(doc)) return { schemaErrors, referenceIssues: [], ringIssues: [], warnings: [] }
  return {
    schemaErrors,
    referenceIssues: referenceIssues(doc),
    ringIssues: ringIssues(doc),
    warnings: warnings(doc)
  }
}

export function isClean (r: OfpCheckResult): boolean {
  return r.schemaErrors.length === 0 && r.referenceIssues.length === 0 && r.ringIssues.length === 0
}

// The schema itself, as the pinned package compiled it: the import reads which
// properties each kind requires, and where each property's own schema is, from it.
export function ofpSchema (): JsonObject {
  return checks().validate.schema as unknown as JsonObject
}

// The properties OFP defines for an object of a definition under `$defs` (`wall`,
// `level`, `view`), its own and those of the definitions it is made of (`allOf`,
// `anyOf`, `oneOf`, `$ref`, `if`/`then`/`else`), not those of the objects its
// properties hold. A reader ignores any other (OFP §5.5).
const defined = new Map<string, ReadonlySet<string>>()
export function definedProperties (def: string): ReadonlySet<string> {
  const known = defined.get(def)
  if (known !== undefined) return known
  const defs = (schema as { $defs: Record<string, unknown> }).$defs
  const out = new Set<string>()
  const seen = new Set<string>()
  const walk = (s: unknown): void => {
    if (!isObject(s)) return
    if (typeof s.$ref === 'string' && s.$ref.startsWith('#/$defs/')) {
      const name = s.$ref.slice('#/$defs/'.length)
      if (!seen.has(name)) { seen.add(name); walk(defs[name]) }
    }
    if (isObject(s.properties)) for (const k of Object.keys(s.properties)) out.add(k)
    for (const k of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(s[k])) for (const x of s[k] as unknown[]) walk(x)
    for (const k of ['if', 'then', 'else']) walk(s[k])
  }
  if (!Object.hasOwn(defs, def)) throw new Error(`"${def}" is not an OFP definition`)
  seen.add(def)
  walk(defs[def])
  defined.set(def, out)
  return out
}

// Whether an object of a definition under `$defs` may hold a property, as its kind
// stands: the property is defined, and no `if`/`then` of the definition whose `if`
// the object meets (by `const` or `enum`) says `not` `required` of it, alone or in
// an `anyOf`. A doorway may not hold `hingeEnd`; a door may.
export function mayHold (def: string, el: JsonObjectLike, property: string): boolean {
  if (!definedProperties(def).has(property)) return false
  const d = (schema as { $defs: Record<string, unknown> }).$defs[def]
  const parts = isObject(d) && Array.isArray(d.allOf) ? d.allOf as unknown[] : []
  const requires = (s: unknown): boolean => isObject(s) && Array.isArray(s.required) && s.required.includes(property)
  for (const part of parts) {
    if (!isObject(part) || !isObject(part.if) || !isObject(part.then)) continue
    const conds = isObject(part.if.properties) ? Object.entries(part.if.properties) : []
    const meets = conds.length > 0 && conds.every(([k, c]) => isObject(c) && (Object.hasOwn(c, 'const') ? el[k] === c.const : Array.isArray(c.enum) && c.enum.includes(el[k])))
    if (!meets) continue
    const not = part.then.not
    if (requires(not) || (isObject(not) && Array.isArray(not.anyOf) && not.anyOf.some(requires))) return false
  }
  return true
}
type JsonObjectLike = Readonly<Record<string, unknown>>

// One element on its own, against its list's definition. Throws for a list
// name the schema does not have.
export function validateElement (list: string, element: unknown): SchemaError[] {
  const def = ELEMENT_DEFS[list]
  if (def === undefined) throw new Error(`"${list}" is not an OFP element list`)
  return errorsOf(checks().compileElement(def), element)
}

// Any value against the part of the schema at a JSON pointer, written without
// "#": "/$defs/label/allOf/1/properties/attachment". Throws if the schema has
// nothing there.
export function validateAt (pointer: string, value: unknown): SchemaError[] {
  return errorsOf(checks().compileAt(pointer), value)
}
