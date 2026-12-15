// src/ofp/defaults.ts against two independent sources: every `default` keyword
// in the pinned schema, and the defaults oracle, test/expected/ofp-defaults.json,
// listed from OFP's prose property tables by someone who had not seen the table.
// A third check makes sure the oracle names every default the canonical form's
// design lists by sub-object, kind and expression (DESIGN-NOTES.md, "OFP defaults").

import fs from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { DidNotRun, check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { ofpSchemaPath } from '../lib/ofp-package.ts'
import { CONTEXT_DEFAULTS, ELEMENT_KINDS, defaultFor, type DefaultContext } from '../../src/ofp/defaults.ts'

export const ORACLE_PATH = 'test/expected/ofp-defaults.json'

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type JsonObject = { [k: string]: Json }
const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)

// Where a default applies: the kind, the pointer within the element (`*` for any
// array index), and the values the property's holder must have.
export interface Site { kind: string, path: string, when: Record<string, Json> }

// The kinds a default may be stated for: the element kinds, levels, and the
// common element definition, which stands for every element kind.
const TOP_KINDS = new Set<string>([...ELEMENT_KINDS, 'level'])
const COMMON = 'element'

export const kindsOf = (kind: string): string[] => (kind === COMMON ? [...ELEMENT_KINDS] : [kind])

// Each kind's own band, from spec section 6.3, written out here rather than
// taken from src/, so a wrong band in the table is caught.
export const OWN_BAND: Record<string, string> = {
  wall: 'walls', separator: 'separators', opening: 'openings', room: 'rooms', area: 'areas', stair: 'stairs',
  floorOpening: 'floorOpenings', item: 'items', worktop: 'worktops', label: 'labels', dimension: 'dimensions',
  image: 'images', compass: 'compasses', scaleBar: 'scaleBars'
}

function tokens (pointer: string): string[] {
  return pointer === '' ? [] : pointer.slice(1).split('/').map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'))
}

function setAt (root: JsonObject, pointer: string, value: Json): void {
  const ts = tokens(pointer)
  let cur: Json = root
  ts.forEach((t, i) => {
    const last = i === ts.length - 1
    const nextIsIndex = !last && /^\d+$/.test(ts[i + 1])
    const container = cur as JsonObject & Json[]
    const key = Array.isArray(cur) ? Number(t) : t
    if (last) { (container as Record<string | number, Json>)[key] = value; return }
    let next = (container as Record<string | number, Json>)[key]
    if (typeof next !== 'object' || next === null) {
      next = nextIsIndex ? [] : {}
      ;(container as Record<string | number, Json>)[key] = next
    }
    cur = next
  })
}

// A minimal element in which the property at `site` has a holder satisfying
// its `when`. The property itself is not set.
export function holderFor (site: Site): { element: JsonObject, pointer: string, holderPointer: string } {
  const ts = tokens(site.path).map(t => (t === '*' ? '0' : t))
  const holderTokens = ts.slice(0, -1)
  const holderPointer = holderTokens.map(t => '/' + t.replace(/~/g, '~0').replace(/\//g, '~1')).join('')
  const element: JsonObject = {}
  if (holderTokens.length) setAt(element, holderPointer, {})
  for (const [p, v] of Object.entries(site.when)) setAt(element, holderPointer + p, v)
  const pointer = holderPointer + '/' + ts[ts.length - 1].replace(/~/g, '~0').replace(/\//g, '~1')
  return { element, pointer, holderPointer }
}

// ---- The schema's own `default` keywords -----------------------------------

// The JSON-pointer path within the instance that a walk from a definition's
// root down to a node describes, and the conditions on it: an `if` beside a
// `then` the walk enters holds when its properties have their consts, relative
// to the object the `if` applies to. Undefined if the walk passes through
// anything else (a oneOf branch, an else), or if a condition is on an object
// other than the one holding the final property.
function walkPath (root: Json, steps: string[], forProperty: boolean): { path: string, when: Record<string, Json> } | undefined {
  let node: Json = root
  let path = ''
  let when: Record<string, Json> = {}
  let whenAt: string | undefined
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    if (!isObject(node)) return undefined
    if (step === 'properties') {
      const p = steps[++i]
      path += '/' + p.replace(/~/g, '~0').replace(/\//g, '~1')
      node = isObject(node.properties) ? node.properties[p] : undefined as unknown as Json
      continue
    }
    if (step === 'items') { path += '/*'; node = node.items; continue }
    if (step === 'allOf') {
      const all = node.allOf
      node = Array.isArray(all) ? all[Number(steps[++i])] : undefined as unknown as Json
      continue
    }
    if (step === 'then') {
      const cond = node.if
      if (!isObject(cond) || !isObject(cond.properties)) return undefined
      if (whenAt !== undefined && whenAt !== path) return undefined
      for (const [k, v] of Object.entries(cond.properties)) {
        if (!isObject(v) || !('const' in v)) return undefined
        when = { ...when, ['/' + k]: v.const as Json }
      }
      whenAt = path
      node = node.then
      continue
    }
    return undefined
  }
  if (whenAt !== undefined) {
    const holder = forProperty ? path.slice(0, path.lastIndexOf('/')) : path
    if (whenAt !== holder) return undefined
  }
  return { path, when }
}

interface SchemaDefault { location: string, value: Json, sites: Site[], problem?: string }
interface SchemaProperty { location: string, sites: Site[], problem?: string, unanchored?: boolean }

// Everything in the schema that applies to element properties, with every site it
// applies to: each `default` keyword, and each property that is an array that may
// be empty. A definition that is not itself a kind applies where kinds reference
// it: the common element definition in every element kind, a stair segment in a
// stair's `segments`, a polygon in the kinds that hold one (unconditionally, or
// under a condition on the holder, as a shape's polygon is).
function walkSchema (schema: JsonObject): { defaults: SchemaDefault[], arrays: SchemaProperty[] } {
  const defs = schema.$defs
  if (!isObject(defs)) throw new DidNotRun('the schema has no $defs')

  const refs: Array<{ from: string, to: string, steps: string[] }> = []
  const found: Array<{ def: string, steps: string[], value: Json }> = []
  const arrayProps: Array<{ def: string, steps: string[] }> = []
  const resolve = (node: Json): Json => {
    let cur = node
    for (let i = 0; i < 10 && isObject(cur) && typeof cur.$ref === 'string' && cur.$ref.startsWith('#/$defs/'); i++) cur = defs[cur.$ref.slice('#/$defs/'.length)]
    return cur
  }
  // An array a file may leave empty: not a fixed-length tuple, no minimum length.
  const mayBeEmptyArray = (node: Json): boolean => {
    const t = resolve(node)
    return isObject(t) && t.type === 'array' && t.prefixItems === undefined && !(typeof t.minItems === 'number' && t.minItems >= 1)
  }
  // `def` is '' for the file's own properties.
  const visit = (def: string, node: Json, steps: string[]): void => {
    if (Array.isArray(node)) { node.forEach((v, i) => visit(def, v, [...steps, String(i)])); return }
    if (!isObject(node)) return
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/$defs/')) refs.push({ from: def, to: node.$ref.slice('#/$defs/'.length), steps })
    for (const [k, v] of Object.entries(node)) {
      if (k === 'default') { found.push({ def, steps, value: v }); continue }
      if (k === 'enum' || k === 'const' || k === 'examples' || k === 'required') continue
      if (k === 'properties' && isObject(v)) {
        for (const [p, sub] of Object.entries(v)) {
          if (mayBeEmptyArray(sub)) arrayProps.push({ def, steps: [...steps, 'properties', p] })
          visit(def, sub, [...steps, 'properties', p])
        }
        continue
      }
      visit(def, v, [...steps, k])
    }
  }
  for (const [name, d] of Object.entries(defs)) visit(name, d, [])
  // The file's own properties (the file-level table does not exist yet, so a
  // default or an array here is reported, never skipped).
  if (isObject(schema.properties)) {
    for (const [p, sub] of Object.entries(schema.properties)) {
      if (mayBeEmptyArray(sub)) arrayProps.push({ def: '', steps: ['properties', p] })
      visit('', sub, ['properties', p])
    }
  }

  // A site as it is found: where it is, and the conditions found on the way, each
  // on the object at one path.
  interface Anchor { kind: string, path: string, whens: Array<{ at: string, when: Record<string, Json> }> }
  // References that belong to an element but cannot be written as a site (under a
  // condition on an ancestor, say), by the definition they point to.
  const unwritable = new Map<string, string[]>()
  const anchors = (def: string, seen: Set<string> = new Set()): Anchor[] => {
    if (TOP_KINDS.has(def)) return [{ kind: def, path: '', whens: [] }]
    if (seen.has(def)) return []
    const out: Anchor[] = []
    for (const r of refs.filter(x => x.to === def && x.from !== '')) {
      const w = walkPath(defs[r.from], r.steps, false)
      if (!w) {
        // Not the same as belonging to no element: the reference is from a
        // definition that is part of one, by a path the walk cannot follow.
        if (anchors(r.from, new Set([...seen, def])).length > 0) unwritable.set(def, [...(unwritable.get(def) ?? []), `/$defs/${r.from}/${r.steps.join('/')}`])
        continue
      }
      for (const a of anchors(r.from, new Set([...seen, def]))) {
        const at = a.path + w.path
        out.push({ kind: a.kind, path: at, whens: Object.keys(w.when).length ? [...a.whens, { at, when: w.when }] : a.whens })
      }
    }
    return out
  }

  // The sites a property at `steps` in `def` has. A condition on any object other
  // than the property's holder cannot be written as a site, and is reported.
  const sitesOf = (def: string, steps: string[], root: Json): { sites: Site[], problem?: string, unanchored?: boolean } => {
    if (def === '') return { sites: [], unanchored: true, problem: 'a property of the file itself: there is no file-level table to check it against' }
    if (anchors(def).length === 0) {
      const via = unwritable.get(def)
      if (via) return { sites: [], problem: `referenced through ${via.join(', ')}, which cannot be written as a site` }
      return { sites: [], unanchored: true, problem: 'not part of any element or level: no table to check it against' }
    }
    const w = walkPath(root, steps, true)
    if (!w) return { sites: [], problem: 'no element path found for this property' }
    const sites: Site[] = []
    let elsewhere = false
    for (const a of anchors(def)) {
      const holder = a.path + w.path.slice(0, w.path.lastIndexOf('/'))
      if (a.whens.some(x => x.at !== holder)) { elsewhere = true; continue }
      const when: Record<string, Json> = { ...w.when }
      for (const x of a.whens) Object.assign(when, x.when)
      sites.push({ kind: a.kind, path: a.path + w.path, when })
    }
    return { sites, problem: sites.length === 0 ? 'no element path found for this property' : elsewhere ? 'under a condition on an object other than its holder, which cannot be checked' : undefined }
  }

  const at = (def: string, steps: string[], leaf: string): string => (def === '' ? `/${steps.join('/')}${leaf}` : `/$defs/${def}/${steps.join('/')}${leaf}`)
  const root = (def: string): Json => (def === '' ? schema : defs[def])
  return {
    defaults: found.map(f => ({ location: at(f.def, f.steps, '/default'), value: f.value, ...sitesOf(f.def, f.steps, root(f.def)) })),
    arrays: arrayProps.map(a => ({ location: at(a.def, a.steps, ''), ...sitesOf(a.def, a.steps, root(a.def)) }))
  }
}

// ---- The oracle --------------------------------------------------------------

export interface OracleEntry { kind: string, path: string, when?: Record<string, Json>, value?: Json, expr?: string }

export function loadOracle (c: CaseContext): OracleEntry[] {
  const raw = c.readJson(ORACLE_PATH)
  if (!Array.isArray(raw)) throw new DidNotRun(`${ORACLE_PATH} is not a list`)
  return raw.map((e, i) => {
    if (!isObject(e) || typeof e.kind !== 'string' || typeof e.path !== 'string') throw new DidNotRun(`${ORACLE_PATH}[${i}] has no kind or path`)
    if (('value' in e) === ('expr' in e)) throw new DidNotRun(`${ORACLE_PATH}[${i}] must have exactly one of value and expr`)
    if ('when' in e && !isObject(e.when)) throw new DidNotRun(`${ORACLE_PATH}[${i}].when is not an object`)
    if ('expr' in e && typeof e.expr !== 'string') throw new DidNotRun(`${ORACLE_PATH}[${i}].expr is not a string`)
    return e as unknown as OracleEntry
  })
}

// The oracle's entries whose default depends on another element are checked
// against CONTEXT_DEFAULTS, in both directions, and must have no element-local
// default; every other entry is checked against defaultFor.
export const CONTEXT_EXPRS = new Set<string>(CONTEXT_DEFAULTS.map(d => d.expr))

const sameWhen = (a: Readonly<Record<string, unknown>> | undefined, b: Readonly<Record<string, unknown>> | undefined): boolean =>
  isDeepStrictEqual(a ?? {}, b ?? {})

function checkContext (oracle: OracleEntry[]): string[] {
  const problems: string[] = []
  for (const e of oracle.filter(x => x.expr !== undefined && CONTEXT_EXPRS.has(x.expr))) {
    for (const kind of kindsOf(e.kind)) {
      const listed = CONTEXT_DEFAULTS.some(d => d.kinds.includes(kind) && d.path === e.path && sameWhen(d.when, e.when) && d.expr === e.expr)
      if (!listed) problems.push(`${kind} ${e.path}${whenText(e.when ?? {})}: the oracle gives the context default "${e.expr}", which CONTEXT_DEFAULTS does not list`)
      const { element, pointer } = holderFor({ kind, path: e.path, when: e.when ?? {} })
      const local = defaultFor(kind, pointer, element)
      if (local) problems.push(`${kind} ${e.path}${whenText(e.when ?? {})}: a context default, but the element-local table gives ${JSON.stringify(local.value)}`)
    }
  }
  for (const d of CONTEXT_DEFAULTS) {
    for (const kind of d.kinds) {
      const named = oracle.some(e => kindsOf(e.kind).includes(kind) && e.path === d.path && sameWhen(e.when, d.when) && e.expr === d.expr)
      if (!named) problems.push(`${kind} ${d.path}${whenText((d.when ?? {}) as Record<string, Json>)}: CONTEXT_DEFAULTS lists "${d.expr}", which the oracle does not name`)
    }
  }
  return problems
}

// The table's answer for one site, and what it should be. An expression is also
// asked with its input absent (no default), and with a second input value.
function checkSite (kind: string, site: Site, want: { value: Json } | { expr: string }): string | undefined {
  const { element, pointer } = holderFor({ ...site, kind })
  const ctx: DefaultContext = {}
  const label = `${kind} ${site.path}${whenText(site.when)}`
  let expected: Json
  let sourceValue: Json | undefined
  if ('value' in want) {
    expected = want.value
  } else if (want.expr === 'half-width') {
    element.width = 1.6
    expected = 0.8
  } else if (want.expr === 'own-band') {
    if (kind === 'shape') {
      // Unfilled, so in `shapes` whatever its kind; the filled cases are below.
      expected = 'shapes'
    } else {
      expected = OWN_BAND[kind]
    }
  } else if (want.expr === 'display-units') {
    ctx.displayUnits = 'ftIn'
    expected = 'ftIn'
  } else if (want.expr.startsWith('same-as:')) {
    const source = want.expr.slice('same-as:'.length)
    expected = { material: 'wood', color: '#8a6d4b' }
    setAt(element, source, expected)
    sourceValue = expected
  } else {
    return `${kind} ${site.path}: unknown expr "${want.expr}" (known: half-width, own-band, display-units, same-as:<pointer>, and the context defaults ${[...CONTEXT_EXPRS].join(', ')})`
  }
  const got = defaultFor(kind, pointer, element, ctx)
  if (!got) return `${label}: the table has no default, expected ${JSON.stringify(expected)}`
  if (!isDeepStrictEqual(got.value, expected)) return `${label}: the table gives ${JSON.stringify(got.value)}, expected ${JSON.stringify(expected)}`
  // A default that is an object is a copy, not the element's own value.
  if (sourceValue !== undefined && got.value === sourceValue) return `${label}: the table returns the element's own object, not a copy`
  if ('expr' in want) return probeExpr(kind, site, want.expr)
  return undefined
}

// An expression's default follows its input: no default when the input is absent,
// and another answer for another input.
function probeExpr (kind: string, site: Site, expr: string): string | undefined {
  const label = `${kind} ${site.path}${whenText(site.when)}`
  if (expr === 'own-band') return undefined // reads only the element's own kind
  const ask = (setup: (element: JsonObject, ctx: DefaultContext) => void): Json | undefined => {
    const { element, pointer } = holderFor({ ...site, kind })
    const ctx: DefaultContext = {}
    setup(element, ctx)
    return defaultFor(kind, pointer, element, ctx)?.value as Json | undefined
  }
  if (expr === 'half-width') {
    const absent = ask(() => {})
    if (absent !== undefined) return `${label}: with no width the table gives ${JSON.stringify(absent)}, expected no default`
    const other = ask(e => { e.width = 2.4 })
    if (other !== 1.2) return `${label}: with width 2.4 the table gives ${JSON.stringify(other)}, expected 1.2`
  } else if (expr === 'display-units') {
    const absent = ask(() => {})
    if (absent !== undefined) return `${label}: with no displayUnits the table gives ${JSON.stringify(absent)}, expected no default (an explicit value must not be removed)`
    const other = ask((_e, ctx) => { ctx.displayUnits = 'm' })
    if (other !== 'm') return `${label}: with displayUnits "m" the table gives ${JSON.stringify(other)}, expected "m"`
  } else if (expr.startsWith('same-as:')) {
    const source = expr.slice('same-as:'.length)
    const absent = ask(() => {})
    if (absent !== undefined) return `${label}: with no ${source} the table gives ${JSON.stringify(absent)}, expected no default`
    const value = { material: 'stone', color: '#223344' }
    const other = ask(e => setAt(e, source, value))
    if (!isDeepStrictEqual(other, value)) return `${label}: with ${source} ${JSON.stringify(value)} the table gives ${JSON.stringify(other)}, expected the same`
  }
  return undefined
}

// The values a property takes anywhere in the schema (`enum`s and `if` consts),
// and one that no schema names.
function valuesOf (schema: JsonObject, prop: string): Json[] {
  const out: Json[] = ['(a value the schema does not name)']
  const visit = (node: Json): void => {
    if (Array.isArray(node)) { node.forEach(visit); return }
    if (!isObject(node)) return
    const sub = isObject(node.properties) ? node.properties[prop] : undefined
    if (isObject(sub)) {
      if (Array.isArray(sub.enum)) out.push(...sub.enum)
      if ('const' in sub) out.push(sub.const as Json)
    }
    Object.values(node).forEach(visit)
  }
  visit(schema)
  return out.filter((v, i) => out.findIndex(w => isDeepStrictEqual(w, v)) === i)
}

// A curve's points are the only point objects, so a default for one is asked of a
// whole curve shape, not of a bare object standing in for the point.
function checkCurvePoint (kind: string, e: OracleEntry): string | undefined {
  const m = /^\/points\/\*\/(\w+)$/.exec(e.path)
  if (kind !== 'shape' || !m || e.value === undefined) return undefined
  const curve = { kind: 'curve', points: [{ at: [0, 0] }, { at: [1, 0] }, { at: [2, 1] }] }
  const got = defaultFor(kind, `/points/1/${m[1]}`, curve)
  if (!isDeepStrictEqual(got?.value, e.value)) return `a curve's point ${e.path}: the table gives ${JSON.stringify(got?.value)}, expected ${JSON.stringify(e.value)}`
  return undefined
}

// A default with a condition is absent where the condition does not hold, unless
// the oracle has an entry for that other value. Each condition value is replaced
// by every value the schema gives that property.
function checkWhenAbsent (schema: JsonObject, oracle: OracleEntry[], kind: string, e: OracleEntry): string[] {
  const problems: string[] = []
  const when = e.when ?? {}
  for (const [p, v] of Object.entries(when)) {
    const prop = tokens(p).at(-1) ?? ''
    for (const alt of valuesOf(schema, prop)) {
      if (isDeepStrictEqual(alt, v)) continue
      const other = { ...when, [p]: alt }
      const named = oracle.some(o => kindsOf(o.kind).includes(kind) && o.path === e.path &&
        Object.entries(o.when ?? {}).every(([k, val]) => isDeepStrictEqual(other[k], val)))
      if (named) continue
      const { element, pointer } = holderFor({ kind, path: e.path, when: other })
      const got = defaultFor(kind, pointer, element)
      if (got) problems.push(`${kind} ${e.path}${whenText(other)}: the table gives ${JSON.stringify(got.value)}, and the oracle has no default there`)
    }
  }
  return problems
}

// Array-valued properties with no empty default, and why. A property whose array
// cannot be empty (a ring, a point list) is not listed: it is not a candidate.
const NO_EMPTY_DEFAULT: Array<{ suffix: string, reason: string }> = [
  { suffix: '/derived', reason: 'computed values, not a property a file may leave out' }
]

const whenText = (when: Record<string, Json>): string => (Object.keys(when).length ? ` when ${JSON.stringify(when)}` : '')

// The defaults the canonical form's design lists by sub-object, by kind and by
// expression. Each must be named in the oracle, so that an omission there cannot
// hide a missing default in the table.
interface Required { kind: string, path: string, when?: Record<string, Json>, expr?: string }
const REQUIRED: Required[] = [
  { kind: 'stair', path: '/segments/*/turn', when: { '/type': 'landing' } },
  { kind: 'stair', path: '/segments/*/angle', when: { '/type': 'landing' } },
  { kind: 'stair', path: '/segments/*/angle', when: { '/type': 'winder' } },
  { kind: 'label', path: '/attachment/follows' },
  { kind: COMMON, path: '/stacking/order' },
  { kind: 'opening', path: '/sillHeight', when: { '/kind': 'door' } },
  { kind: 'opening', path: '/sillHeight', when: { '/kind': 'window' } },
  { kind: 'opening', path: '/height', when: { '/kind': 'door' } },
  { kind: 'opening', path: '/height', when: { '/kind': 'window' } },
  { kind: 'opening', path: '/operation', when: { '/kind': 'door' } },
  { kind: 'opening', path: '/operation', when: { '/kind': 'window' } },
  { kind: 'opening', path: '/leafConstruction', when: { '/kind': 'door' } },
  { kind: 'opening', path: '/leafConstruction', when: { '/kind': 'gate' } },
  { kind: 'opening', path: '/archRise', expr: 'half-width' },
  { kind: 'stair', path: '/treadFinish', expr: 'same-as:/finish' },
  { kind: COMMON, path: '/stacking/band', expr: 'own-band' },
  { kind: 'scaleBar', path: '/units', expr: 'display-units' }
]

// Does the oracle name this default? An entry for the common element definition
// names it for every element kind; otherwise every element kind needs its own.
function named (oracle: OracleEntry[], r: Required): boolean {
  const matchesEntry = (e: OracleEntry, kind: string): boolean =>
    e.kind === kind && e.path === r.path &&
    Object.entries(r.when ?? {}).every(([p, v]) => isDeepStrictEqual(e.when?.[p], v)) &&
    (r.expr === undefined || e.expr === r.expr)
  if (r.kind !== COMMON) return oracle.some(e => matchesEntry(e, r.kind))
  return oracle.some(e => matchesEntry(e, COMMON)) || ELEMENT_KINDS.every(k => oracle.some(e => matchesEntry(e, k)))
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'defaults/schema',
      run (c) {
        const schema = c.parseJson(fs.readFileSync(ofpSchemaPath(), 'utf8'), 'the OFP schema')
        if (!isObject(schema)) throw new DidNotRun('the OFP schema is not an object')
        const problems: string[] = []
        for (const d of walkSchema(schema).defaults) {
          if (d.problem) problems.push(`${d.location}: ${d.problem}`)
          if (d.sites.length === 0) continue
          for (const site of d.sites) {
            const p = checkSite(site.kind, site, { value: d.value })
            if (p) problems.push(`${d.location}: ${p}`)
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'defaults/oracle',
      run (c) {
        const schema = c.parseJson(fs.readFileSync(ofpSchemaPath(), 'utf8'), 'the OFP schema')
        if (!isObject(schema)) throw new DidNotRun('the OFP schema is not an object')
        const oracle = loadOracle(c)
        const problems: string[] = checkContext(oracle)
        for (const e of oracle) {
          if (e.expr !== undefined && CONTEXT_EXPRS.has(e.expr)) { c.count(1); continue }
          const want = e.expr !== undefined ? { expr: e.expr } : { value: e.value as Json }
          for (const kind of kindsOf(e.kind)) {
            const p = checkSite(kind, { kind, path: e.path, when: e.when ?? {} }, want)
            if (p) problems.push(p)
            problems.push(...checkWhenAbsent(schema, oracle, kind, e))
            const pointProblem = checkCurvePoint(kind, e)
            if (pointProblem) problems.push(pointProblem)
          }
          if (e.expr === 'own-band' && kindsOf(e.kind).includes('shape')) {
            // A closed shape with a fill is in filledShapes; an open one never is.
            const filled = [
              { shape: { kind: 'polygon', style: { fill: '#ffffff' } }, band: 'filledShapes' },
              { shape: { kind: 'ellipse', style: { fill: '#ffffff' } }, band: 'filledShapes' },
              { shape: { kind: 'curve', closed: true, style: { fill: '#ffffff' } }, band: 'filledShapes' },
              { shape: { kind: 'ellipse', startAngle: 0, sweep: 90, style: { fill: '#ffffff' } }, band: 'shapes' },
              { shape: { kind: 'polyline', style: { fill: '#ffffff' } }, band: 'shapes' },
              { shape: { kind: 'polygon' }, band: 'shapes' }
            ]
            for (const f of filled) {
              const { element, pointer } = holderFor({ kind: 'shape', path: e.path, when: e.when ?? {} })
              const got = defaultFor('shape', pointer, { ...element, ...f.shape })
              if (got?.value !== f.band) problems.push(`shape ${JSON.stringify(f.shape)} ${e.path}: the table gives ${JSON.stringify(got?.value)}, expected ${f.band}`)
            }
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'defaults/empty-arrays',
      run (c) {
        // Every optional array-valued element property that may be empty has the
        // default [] (DESIGN-NOTES.md, "OFP defaults"), whether or not the oracle lists it.
        const schema = c.parseJson(fs.readFileSync(ofpSchemaPath(), 'utf8'), 'the OFP schema')
        if (!isObject(schema)) throw new DidNotRun('the OFP schema is not an object')
        const problems: string[] = []
        for (const a of walkSchema(schema).arrays) {
          // The file's own lists and the parts that belong to no element are not element properties.
          if (a.unanchored) continue
          if (NO_EMPTY_DEFAULT.some(x => a.location.endsWith(x.suffix) || a.sites.some(s => s.path.includes(x.suffix)))) continue
          if (a.problem) problems.push(`${a.location}: ${a.problem}`)
          if (a.sites.length === 0) continue
          for (const site of a.sites) {
            const p = checkSite(site.kind, site, { value: [] })
            if (p) problems.push(`${a.location}: ${p}`)
            c.count(1)
          }
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'defaults/oracle-covers-3.3',
      run (c) {
        const oracle = loadOracle(c)
        check(oracle.length > 0, `${ORACLE_PATH} is empty`)
        const missing = REQUIRED.filter(r => !named(oracle, r))
        if (missing.length) fail(`${ORACLE_PATH} does not name: ${missing.map(r => `${r.kind} ${r.path}${whenText(r.when ?? {})}${r.expr ? ` (${r.expr})` : ''}`).join('; ')}`)
      }
    }
  ]
}
