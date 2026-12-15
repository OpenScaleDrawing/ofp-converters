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
interface Site { kind: string, path: string, when: Record<string, Json> }

// The kinds a default may be stated for: the element kinds, levels, and the
// common element definition, which stands for every element kind.
const TOP_KINDS = new Set<string>([...ELEMENT_KINDS, 'level'])
const COMMON = 'element'

const kindsOf = (kind: string): string[] => (kind === COMMON ? [...ELEMENT_KINDS] : [kind])

// Each kind's own band, from spec section 6.3, written out here rather than
// taken from src/, so a wrong band in the table is caught.
const OWN_BAND: Record<string, string> = {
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
function holderFor (site: Site): { element: JsonObject, pointer: string, holderPointer: string } {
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

interface SchemaDefault { location: string, value: Json, sites: Site[] }

// Every `default` keyword in the schema, with every site it applies to. A
// definition that is not itself a kind applies where kinds reference it: the
// common element definition in every element kind, a stair segment in a stair's
// `segments`.
function schemaDefaults (schema: JsonObject): SchemaDefault[] {
  const defs = schema.$defs
  if (!isObject(defs)) throw new DidNotRun('the schema has no $defs')

  const refs: Array<{ from: string, to: string, steps: string[] }> = []
  const found: Array<{ def: string, steps: string[], value: Json }> = []
  const visit = (def: string, node: Json, steps: string[]): void => {
    if (Array.isArray(node)) { node.forEach((v, i) => visit(def, v, [...steps, String(i)])); return }
    if (!isObject(node)) return
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/$defs/')) refs.push({ from: def, to: node.$ref.slice('#/$defs/'.length), steps })
    for (const [k, v] of Object.entries(node)) {
      if (k === 'default') { found.push({ def, steps, value: v }); continue }
      if (k === 'enum' || k === 'const' || k === 'examples' || k === 'required') continue
      if (k === 'properties' && isObject(v)) {
        for (const [p, sub] of Object.entries(v)) visit(def, sub, [...steps, 'properties', p])
        continue
      }
      visit(def, v, [...steps, k])
    }
  }
  for (const [name, d] of Object.entries(defs)) visit(name, d, [])

  // The sites a definition's root applies at.
  const anchors = (def: string, seen: Set<string> = new Set()): Site[] => {
    if (TOP_KINDS.has(def)) return [{ kind: def, path: '', when: {} }]
    if (seen.has(def)) return []
    const out: Site[] = []
    for (const r of refs.filter(x => x.to === def)) {
      const w = walkPath(defs[r.from], r.steps, false)
      if (!w || Object.keys(w.when).length) continue
      for (const a of anchors(r.from, new Set([...seen, def]))) out.push({ kind: a.kind, path: a.path + w.path, when: {} })
    }
    return out
  }

  return found.map(f => {
    const location = `/$defs/${f.def}/${f.steps.join('/')}/default`
    const w = walkPath(defs[f.def], f.steps, true)
    if (!w) return { location, value: f.value, sites: [] }
    return { location, value: f.value, sites: anchors(f.def).map(a => ({ kind: a.kind, path: a.path + w.path, when: { ...w.when } })) }
  })
}

// ---- The oracle --------------------------------------------------------------

interface OracleEntry { kind: string, path: string, when?: Record<string, Json>, value?: Json, expr?: string }

function loadOracle (c: CaseContext): OracleEntry[] {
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
const CONTEXT_EXPRS = new Set<string>(CONTEXT_DEFAULTS.map(d => d.expr))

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

// The table's answer for one site, and what it should be.
function checkSite (kind: string, site: Site, want: { value: Json } | { expr: string }): string | undefined {
  const { element, pointer } = holderFor({ ...site, kind })
  const ctx: DefaultContext = {}
  let expected: Json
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
  } else {
    return `${kind} ${site.path}: unknown expr "${want.expr}" (known: half-width, own-band, display-units, same-as:<pointer>, and the context defaults ${[...CONTEXT_EXPRS].join(', ')})`
  }
  const got = defaultFor(kind, pointer, element, ctx)
  if (!got) return `${kind} ${site.path}${whenText(site.when)}: the table has no default, expected ${JSON.stringify(expected)}`
  if (!isDeepStrictEqual(got.value, expected)) return `${kind} ${site.path}${whenText(site.when)}: the table gives ${JSON.stringify(got.value)}, expected ${JSON.stringify(expected)}`
  return undefined
}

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
        for (const d of schemaDefaults(schema)) {
          if (d.sites.length === 0) { problems.push(`${d.location}: no element path found for this default`); continue }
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
        const oracle = loadOracle(c)
        const problems: string[] = checkContext(oracle)
        for (const e of oracle) {
          if (e.expr !== undefined && CONTEXT_EXPRS.has(e.expr)) { c.count(1); continue }
          const want = e.expr !== undefined ? { expr: e.expr } : { value: e.value as Json }
          for (const kind of kindsOf(e.kind)) {
            const p = checkSite(kind, { kind, path: e.path, when: e.when ?? {} }, want)
            if (p) problems.push(p)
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
