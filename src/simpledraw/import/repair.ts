// Validity and repair: what an import does to another tool's file before anything
// is rebuilt. OFP's reader rules expect such files to be slightly wrong, and no
// fault found here stops the import. Every decision is made element by element and
// by explicit checks (which property is missing, which value is unknown, which
// reference resolves), never by reading the schema validator's messages, so a
// wording change in the validator cannot change what is repaired. In order:
//
// 1. the top level: a list that is not a list is read as absent; an entry that is
//    not an object, or whose id is not a string of at least one character, is
//    dropped; reserved-namespace tags OFP says to ignore are removed;
// 2. ids: characters OFP does not allow become `_`, in the id and every reference,
//    even where that leaves no other character; a later element with an id already
//    used, by the file or by a rename, is noted (references resolve to the first,
//    in OFP's list order);
// 3. each element on its own: unknown values read as OFP says, required properties
//    checked, invalid sub-objects and optional properties removed;
// 4. until nothing changes: references resolved, with OFP's cascades; rings that
//    repeat their first point closed; each element validated again, and one still
//    invalid dropped with the reason; walls and separators of no length dropped;
//    an opening whose head is above its wall's top lowered (one whose own residue
//    applies keeps SimpleDraw's head);
// 5. levels sorted by elevation;
// 6. OFP's own checks on the whole result: anything left is a converter bug, which
//    the report names, and the import still completes.
//
// The working document keeps its elements in their lists; `origin` gives each
// element's place in the file as read, so the report names what was read.

import { ELEMENT_DEFS, checkOfp, ofpSchema, ringIssues, validateAt, validateElement } from '../../ofp/checks.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { roundLength } from '../../util/round.ts'
import { OfpRefusedError } from './read.ts'
import { FIRST_ID_ORDER } from '../../ofp/elements.ts'
import { DRAWING_LAYER } from './arrange.ts'

// What a repair found, for the report: its kind's key in the report's table, the
// elements it names (by their place in the file as read), the OFP list whose noun
// the line takes, and a detail.
export interface RepairFound {
  key: string
  refs: RefAt[]
  list?: string
  detail?: string
}

// An element of the file as read: its list, its place there, and its id as read
// (absent where it has no usable one).
export interface RefAt { list: string, index: number, id?: string }

// An element the repairs dropped, with why, as the report's dropped list names it.
export interface DroppedElement { list: string, index: number, id: string, reason: string }

export interface Repairs {
  found: RepairFound[]
  dropped: DroppedElement[]
  // What OFP's checks still find in the repaired document: a converter bug.
  problems: string[]
  // Each list's elements' places in the file as read, in the working document's order.
  origin: Map<string, number[]>
  // The later elements, levels and views with an id already used, as the working
  // document holds them.
  later: ReadonlySet<JsonObject>
}

// The lists whose entries are repaired: views and levels, then the element lists,
// in the order OFP's reader takes them.
const LISTS: readonly string[] = FIRST_ID_ORDER
const ELEMENT_LISTS: readonly string[] = LISTS.filter(l => l !== 'views' && l !== 'levels')
const DEF_OF: Readonly<Record<string, string>> = { ...ELEMENT_DEFS, views: 'view', levels: 'level' }

// A character an OFP id may not hold.
const BAD_ID_CHARS = /[^A-Za-z0-9_$.-]/g

// Leaf properties: what a doorway may not have, and what an opening read as a
// doorway loses.
const LEAF_PROPERTIES = ['operation', 'leaves', 'glazed', 'leafConstruction', 'hingeEnd', 'swingSide', 'openAngle', 'openFraction']

// The finishes each kind holds, by property.
const FINISHES = ['material', 'leftFinish', 'rightFinish', 'finish', 'revealFinish', 'floorFinish', 'treadFinish']

// Two ends this close are the same point (OFP's own tolerance for a wall's ends).
export const SAME_POINT = 1e-6

// A head this far above the wall's top is above it: the comparison the export's
// rule makes too.
const HEAD_EPSILON = 1e-9

const isString = (v: Json | undefined): v is string => typeof v === 'string'
const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(isNumber)

// What a JSON value that is not an element is, in words.
const whatValue = (v: Json): string => v === null ? 'null' : Array.isArray(v) ? 'a list' : `a ${typeof v}`

// ---- The schema, read as data ----------------------------------------------------

interface KindSchema {
  // The pointer to the kind's own block, whose `required` and `properties` hold.
  block: string
  required: string[]
}

function kindSchema (def: string): KindSchema {
  const d = (ofpSchema().$defs as JsonObject)[def] as JsonObject
  if (Array.isArray(d.allOf)) {
    const own = d.allOf[1] as JsonObject
    return { block: `/$defs/${def}/allOf/1`, required: Array.isArray(own.required) ? own.required as string[] : [] }
  }
  return { block: `/$defs/${def}`, required: Array.isArray(d.required) ? d.required as string[] : [] }
}

// The `if`/`then` blocks of a kind that apply to an element: those whose `if`
// names a value of the element's property by `const` or `enum`. Each with its
// pointer.
function conditionalBlocks (def: string, el: JsonObject): { at: string, then: JsonObject }[] {
  const d = (ofpSchema().$defs as JsonObject)[def] as JsonObject
  const out: { at: string, then: JsonObject }[] = []
  if (!Array.isArray(d.allOf)) return out
  d.allOf.forEach((part, i) => {
    if (!isJsonObject(part) || !isJsonObject(part.if) || !isJsonObject(part.then)) return
    const props = isJsonObject(part.if.properties) ? part.if.properties : {}
    const matches = Object.entries(props).every(([k, cond]) => {
      if (!isJsonObject(cond)) return false
      if (Object.hasOwn(cond, 'const')) return el[k] === cond.const
      if (Array.isArray(cond.enum)) return cond.enum.includes(el[k] as Json)
      return false
    })
    if (matches) out.push({ at: `/$defs/${def}/allOf/${i}/then`, then: part.then })
  })
  return out
}

// The pointer to the schema of an element's property: a block that applies to the
// element's kind first, then the kind's own block, then what every element may
// carry. Undefined for a property OFP does not define, which a reader ignores.
function propertyPointer (def: string, el: JsonObject, p: string): string | undefined {
  for (const c of conditionalBlocks(def, el)) if (isJsonObject(c.then.properties) && Object.hasOwn(c.then.properties, p)) return `${c.at}/properties/${p}`
  const k = kindSchema(def)
  const own = schemaAt(k.block)
  if (isJsonObject(own.properties) && Object.hasOwn(own.properties, p)) return `${k.block}/properties/${p}`
  const common = (ofpSchema().$defs as JsonObject).element as JsonObject
  if (def === 'view' || def === 'level' || !isJsonObject(common.properties)) return undefined
  return Object.hasOwn(common.properties, p) ? `/$defs/element/properties/${p}` : undefined
}

function schemaAt (pointer: string): JsonObject {
  let node: Json = ofpSchema()
  for (const t of pointer.split('/').slice(1)) node = (node as JsonObject)[t]
  return node as JsonObject
}

// The enumerated values a property's schema allows, when it is an enumeration.
function enumAt (pointer: string): Json[] | undefined {
  const s = schemaAt(pointer)
  return Array.isArray(s.enum) ? s.enum : undefined
}

// The required properties of an element of a kind, the kind's own and those a
// block that applies to the element adds.
function requiredOf (def: string, el: JsonObject): string[] {
  const out = [...kindSchema(def).required]
  for (const c of conditionalBlocks(def, el)) if (Array.isArray(c.then.required)) for (const p of c.then.required) if (isString(p) && !out.includes(p)) out.push(p)
  return out
}

const valid = (pointer: string, v: Json): boolean => validateAt(pointer, v).length === 0

// The repairs whose line counts references, not elements.
const COUNTS_REFERENCES: ReadonlySet<string> = new Set(['reference-wrong-type', 'reference-missing'])

// ---- The repairs ---------------------------------------------------------------------

class Repairer {
  readonly found: RepairFound[] = []
  readonly dropped: DroppedElement[] = []
  readonly origin = new Map<string, number[]>()
  // Later elements with an id already used: OFP gives each a new id, so no
  // reference resolves to one, even once the first is dropped.
  readonly later = new Set<JsonObject>()
  // Each line and element already noted.
  private readonly said = new Set<string>()

  readonly doc: JsonObject
  readonly asRead: JsonObject

  constructor (doc: JsonObject, asRead: JsonObject) {
    this.doc = doc
    this.asRead = asRead
  }

  list (name: string): JsonObject[] {
    const v = this.doc[name]
    return Array.isArray(v) ? v as JsonObject[] : []
  }

  // The element at a place in the working document, as the file as read names it.
  ref (list: string, i: number): RefAt {
    const index = this.origin.get(list)![i]
    const raw = (this.asRead[list] as Json[])[index]
    const id = isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? raw.id : undefined
    return { list, index, ...(id !== undefined ? { id } : {}) }
  }

  // A line counts what its noun names. Where that is the element, an element found
  // twice for the same line is noted once; a line about references counts each.
  note (key: string, refs: RefAt[], extra: { list?: string, detail?: string } = {}): void {
    if (!COUNTS_REFERENCES.has(key)) {
      const said = JSON.stringify([key, extra.detail ?? null, refs.map(r => [r.list, r.index])])
      if (this.said.has(said)) return
      this.said.add(said)
    }
    this.found.push({ key, refs, ...extra })
  }

  // Drops the element at a place, noting why, and the line it is reported on.
  drop (list: string, i: number, key: string, reason: string, extra: { detail?: string, noun?: boolean } = {}): void {
    const r = this.ref(list, i)
    this.note(key, [r], { ...(extra.noun !== false ? { list } : {}), ...(extra.detail !== undefined ? { detail: extra.detail } : {}) })
    this.dropped.push({ list, index: r.index, id: r.id ?? `${list}[${r.index}]`, reason })
    ;(this.doc[list] as Json[]).splice(i, 1)
    this.origin.get(list)!.splice(i, 1)
  }

  // ---- 1. The top level -----------------------------------------------------------------

  topLevel (): void {
    for (const list of LISTS) {
      if (!Object.hasOwn(this.doc, list)) continue
      // A list that is not a list is read as absent; the report's line for it comes
      // from what the import does not carry.
      if (!Array.isArray(this.doc[list])) { delete this.doc[list]; continue }
      this.origin.set(list, (this.doc[list] as Json[]).map((_, i) => i))
      const els = this.doc[list] as Json[]
      for (let i = els.length - 1; i >= 0; i--) {
        const el = els[i]
        if (!isJsonObject(el)) {
          this.dropAt(list, i, 'missing-property', `not an element (${whatValue(el)})`)
          continue
        }
        if (!isString(el.id) || el.id === '') this.dropAt(list, i, 'missing-property', 'missing a required property (id)')
      }
    }
    if (Object.hasOwn(this.doc, 'defaultView') && !isString(this.doc.defaultView)) delete this.doc.defaultView
    for (const k of ['metadata', 'extensions']) if (Object.hasOwn(this.doc, k) && !isJsonObject(this.doc[k])) delete this.doc[k]
    // An extension that is not an object is read as absent. Its line comes from
    // what the import does not carry.
    if (isJsonObject(this.doc.extensions)) for (const [ns, v] of Object.entries(this.doc.extensions)) if (!isJsonObject(v)) delete this.doc.extensions[ns]
    if (isJsonObject(this.doc.metadata)) {
      for (const p of Object.keys(this.doc.metadata)) {
        const at = `/$defs/metadata/properties/${p}`
        if (isJsonObject(schemaAt('/$defs/metadata').properties) && Object.hasOwn(schemaAt('/$defs/metadata').properties as JsonObject, p) && !valid(at, this.doc.metadata[p])) delete this.doc.metadata[p]
      }
    }
    if (Object.hasOwn(this.doc, 'displayUnits') && !valid('/properties/displayUnits', this.doc.displayUnits)) delete this.doc.displayUnits
    // Drops noted in reverse were found last to first; the report lists the file's order.
    this.dropped.sort((a, b) => LISTS.indexOf(a.list) - LISTS.indexOf(b.list) || a.index - b.index)
  }

  private dropAt (list: string, i: number, key: string, reason: string): void {
    this.drop(list, i, key, reason)
  }

  // Tags in a reserved namespace OFP says to ignore: one of unknown value, and every
  // tag of a namespace that has two. Other tags stay; tags are lost on import anyway.
  tags (): void {
    const statuses = enumAt('/$defs/tags/items/allOf/0/then') ?? []
    for (const list of LISTS) {
      this.list(list).forEach((el, i) => {
        if (!Array.isArray(el.tags)) return
        const tags = el.tags
        const ns = (t: Json): string | undefined => isString(t) && /^(status|layer):/.test(t) ? t.slice(0, t.indexOf(':')) : undefined
        const twice = new Set(['status', 'layer'].filter(n => tags.filter(t => ns(t) === n).length > 1))
        const unknown = (t: Json): boolean => isString(t) && ((ns(t) === 'status' && !statuses.includes(t)) || t === 'layer:')
        if (twice.size > 0) this.note('tags-two-in-namespace', [this.ref(list, i)])
        const kept = tags.filter(t => {
          const n = ns(t)
          return n === undefined || (!twice.has(n) && !unknown(t))
        })
        if (tags.some(t => { const n = ns(t); return n !== undefined && !twice.has(n) && unknown(t) })) this.note('tag-unknown-value', [this.ref(list, i)])
        el.tags = kept
      })
    }
  }

  // ---- 2. Ids --------------------------------------------------------------------------

  ids (): void {
    const renamed = new Map<string, string>()
    for (const list of LISTS) {
      this.list(list).forEach((el, i) => {
        const id = el.id as string
        if (!BAD_ID_CHARS.test(id)) return
        BAD_ID_CHARS.lastIndex = 0
        const fixed = id.replace(BAD_ID_CHARS, '_')
        renamed.set(id, fixed)
        el.id = fixed
        this.note('id-characters', [this.ref(list, i)])
      })
      BAD_ID_CHARS.lastIndex = 0
    }
    if (renamed.size > 0) this.renameReferences(renamed)
    // Later elements, levels and views with an id already used. Their ids stay, so
    // the report and the ids SimpleDraw gives them name them as the file does;
    // every reference resolves to the first, in OFP's list order.
    const seen = new Set<string>()
    for (const list of LISTS) {
      this.list(list).forEach((el, i) => {
        const id = el.id as string
        if (seen.has(id)) {
          this.note('duplicate-id', [this.ref(list, i)])
          this.later.add(el)
        }
        seen.add(id)
      })
    }
  }

  private renameReferences (renamed: ReadonlyMap<string, string>): void {
    const fix = (o: JsonObject, k: string): void => {
      const v = o[k]
      if (isString(v) && renamed.has(v)) o[k] = renamed.get(v)!
    }
    fix(this.doc, 'defaultView')
    for (const list of LISTS) {
      for (const el of this.list(list)) {
        fix(el, 'level')
        if (list === 'walls' || list === 'separators') for (const c of Array.isArray(el.connections) ? el.connections : []) if (isJsonObject(c)) fix(c, 'to')
        if (list === 'openings') fix(el, 'wall')
        if (list === 'items' && isJsonObject(el.host)) fix(el.host, 'wall')
        if (list === 'stairs') {
          fix(el, 'from')
          fix(el, 'to')
          if (isJsonObject(el.from)) fix(el.from, 'stair')
        }
        if (list === 'floorOpenings') fix(el, 'stair')
        if (list === 'labels' && isJsonObject(el.attachment)) fix(el.attachment, 'element')
        if (list === 'dimensions' && isJsonObject(el.of)) fix(el.of, 'element')
      }
    }
  }

  // ---- 3. Each element on its own -----------------------------------------------------

  elements (): void {
    for (const list of LISTS) {
      const def = DEF_OF[list]
      for (let i = this.list(list).length - 1; i >= 0; i--) {
        const el = this.list(list)[i]
        if (this.validAlone(list, el)) continue
        this.repairElement(list, def, i, el)
      }
    }
  }

  validAlone (list: string, el: JsonObject): boolean {
    return list === 'views' || list === 'levels' ? validateAt(`/$defs/${DEF_OF[list]}`, el).length === 0 : validateElement(list, el).length === 0
  }

  private repairElement (list: string, def: string, i: number, el: JsonObject): void {
    // Unknown values of required enumerations, read as OFP's table says.
    if (list === 'items' && isString(el.type) && !(enumAt(`${kindSchema('item').block}/properties/type`) ?? []).includes(el.type)) {
      el.type = 'other'
      this.note('unknown-item-type', [this.ref(list, i)])
    }
    if (list === 'openings' && isString(el.kind) && !(enumAt(`${kindSchema('opening').block}/properties/kind`) ?? []).includes(el.kind)) {
      el.kind = 'doorway'
      for (const p of LEAF_PROPERTIES) delete el[p]
      this.note('unknown-opening-kind', [this.ref(list, i)])
    }
    if (list === 'shapes' && isString(el.kind) && !(enumAt(`${kindSchema('shape').block}/properties/kind`) ?? []).includes(el.kind)) {
      this.drop(list, i, 'unknown-shape-kind', 'a shape kind OFP 0.0.1 does not define', { noun: false })
      return
    }
    if (list === 'stairs' && Array.isArray(el.segments)) {
      const types = enumAt('/$defs/stairSegment/properties/type') ?? []
      const before = el.segments.length
      el.segments = el.segments.filter(s => !(isJsonObject(s) && isString(s.type) && !types.includes(s.type)))
      if (el.segments.length < before) this.note('unknown-segment-type', [this.ref(list, i)])
    }

    // A required property missing, or invalid on its own, drops the element. A list
    // of sub-objects needs only to be a list here; its entries are checked below.
    const missing: string[] = []
    let unknownValue = false
    for (const p of requiredOf(def, el)) {
      if (p === 'id') continue
      if (!Object.hasOwn(el, p)) { missing.push(p); continue }
      const at = propertyPointer(def, el, p)
      if (at === undefined) continue
      const s = schemaAt(at)
      if (s.type === 'array' && isJsonObject(s.items)) { if (!Array.isArray(el[p])) missing.push(p); continue }
      if (valid(at, el[p])) continue
      const values = enumAt(at)
      if (values !== undefined && values.length > 0 && typeof el[p] === typeof values[0]) unknownValue = true
      missing.push(p)
    }
    if (missing.length > 0) {
      if (unknownValue) this.drop(list, i, 'unknown-value', `a value OFP 0.0.1 does not define (${missing.join(', ')})`)
      else this.drop(list, i, 'missing-property', `missing a required property (${missing.join(', ')})`)
      return
    }

    // An operation outside its own kind's list is unknown: a door's or gate's leaf
    // is drawn closed, with no mark of how it opens; a window's is drawn fixed.
    if (list === 'openings' && Object.hasOwn(el, 'operation') && el.kind !== 'doorway') {
      const at = propertyPointer(def, el, 'operation')
      const known = at !== undefined ? enumAt(at) ?? [] : []
      if (isString(el.operation) && !known.includes(el.operation)) {
        if (el.kind === 'window') delete el.operation
        else {
          el.operation = 'swing'
          el.openAngle = 0
          delete el.openFraction
        }
        this.note('unknown-operation', [this.ref(list, i)])
      }
    }
    // An unknown drawing band: the element's own band, its default.
    if (isJsonObject(el.stacking) && Object.hasOwn(el.stacking, 'band') && !valid('/$defs/element/properties/stacking/properties/band', el.stacking.band)) {
      delete el.stacking.band
      this.note('unknown-band', [this.ref(list, i)])
    }

    // Sub-objects, each on its own.
    const part = (p: string, word: string, pointer: string): void => {
      const v = el[p]
      if (!Array.isArray(v)) return
      const kept = v.filter(x => valid(pointer, x))
      if (kept.length < v.length) {
        el[p] = kept
        this.note('invalid-part', [this.ref(list, i)], { list, detail: word })
      }
    }
    if (list === 'walls' || list === 'separators') part('connections', 'connection', '/$defs/connection')
    if (list === 'views') part('rules', 'rule', '/$defs/viewRule')
    if (list === 'stairs') {
      part('segments', 'segment', '/$defs/stairSegment')
      if (Array.isArray(el.segments) && el.segments.length === 0) {
        this.drop(list, i, 'stair-no-segments', 'no valid segment left', { noun: false })
        return
      }
    }
    const one = (p: string, word: string): void => {
      if (!Object.hasOwn(el, p)) return
      const at = propertyPointer(def, el, p)
      if (at === undefined || valid(at, el[p])) return
      delete el[p]
      this.note('invalid-part', [this.ref(list, i)], { list, detail: word })
    }
    for (const f of FINISHES) one(f, 'finish')
    if (list === 'stairs' && isJsonObject(el.from)) one('from', 'start')
    if (list === 'items') one('host', 'host')
    if (list === 'labels') one('attachment', 'attachment')
    if (list === 'dimensions') one('of', 'measured element')

    // Every other property OFP defines, on its own; one that is invalid is read as
    // absent. A property OFP does not define is not read.
    let wrong = false
    for (const p of Object.keys(el)) {
      if (p === 'id') continue
      const at = propertyPointer(def, el, p)
      if (at === undefined || valid(at, el[p])) continue
      delete el[p]
      wrong = true
    }
    if (wrong) this.note('property-wrong-type', [this.ref(list, i)], { list })
  }

  // ---- 4. References, rings, verdict ----------------------------------------------------

  // The list each id first resolves to, lists in OFP's order.
  private firsts (): Map<string, string> {
    const m = new Map<string, string>()
    for (const list of LISTS) for (const el of this.list(list)) if (!this.later.has(el) && !m.has(el.id as string)) m.set(el.id as string, list)
    return m
  }

  // One pass of references; whether anything changed.
  references (): boolean {
    let changed = false
    const first = this.firsts()
    const resolves = (id: Json | undefined, lists: readonly string[], list: string, i: number): 'ok' | 'missing' => {
      if (!isString(id)) return 'missing'
      const at = first.get(id)
      if (at === undefined) return 'missing'
      if (lists.includes(at)) return 'ok'
      this.note('reference-wrong-type', [this.ref(list, i)])
      return 'missing'
    }
    if (isString(this.doc.defaultView) && first.get(this.doc.defaultView) !== 'views') {
      // The report's line for it comes from what the import does not carry.
      delete this.doc.defaultView
      changed = true
    }
    for (const list of LISTS) {
      const els = this.list(list)
      for (let i = els.length - 1; i >= 0; i--) {
        const el = els[i]
        // Only an element that may name a level has its level resolved: one whose
        // kind forbids it is invalid however the level resolves, and is dropped.
        if (list !== 'views' && list !== 'levels' && Object.hasOwn(el, 'level') && this.validAlone(list, el) && resolves(el.level, ['levels'], list, i) === 'missing') {
          delete el.level
          // OFP reads the level as absent: on the first level for an element of the floor
          // plan, on none for one of the drawing layer.
          this.note(DRAWING_LAYER.includes(list) ? 'level-missing-none' : 'level-missing', [this.ref(list, i)])
          changed = true
        }
        if ((list === 'walls' || list === 'separators') && Array.isArray(el.connections)) {
          // A connection to the element itself joins nothing: it is ignored. Only the
          // first with an id is itself; a later one's names the first.
          const self = (c: Json): boolean => isJsonObject(c) && c.to === el.id && !this.later.has(el)
          const notSelf = el.connections.filter(c => !self(c))
          if (notSelf.length < el.connections.length) {
            el.connections = notSelf
            this.note('connection-to-itself', [this.ref(list, i)], { list })
            changed = true
          }
          const kept = notSelf.filter(c => !isJsonObject(c) || resolves(c.to, ['walls', 'separators'], list, i) === 'ok')
          if (kept.length < notSelf.length) {
            el.connections = kept
            // The line counts references: one for each connection dropped whose wall
            // does not exist. One naming an element of another kind is on its own line.
            const missing = notSelf.filter(c => isJsonObject(c) && (!isString(c.to) || !first.has(c.to))).length
            for (let k = 0; k < missing; k++) this.note('reference-missing', [this.ref(list, i)])
            changed = true
          }
        }
        // A derived list of levels naming one that is not a level is a stale hint:
        // derived values are not read or reported, so it is read as absent, unsaid.
        if (isJsonObject(el.derived) && Array.isArray(el.derived.levels) && el.derived.levels.some(l => !isString(l) || first.get(l) !== 'levels')) {
          delete el.derived.levels
          changed = true
        }
        if (list === 'openings' && resolves(el.wall, ['walls'], list, i) === 'missing') {
          this.drop(list, i, 'opening-no-wall', 'its wall does not exist', { noun: false })
          changed = true
          continue
        }
        if (list === 'items' && isJsonObject(el.host) && resolves(el.host.wall, ['walls'], list, i) === 'missing') {
          delete el.host
          const d = isJsonObject(el.derived) ? el.derived : {}
          if (isPoint(d.position)) {
            el.position = clone(d.position)
            if (isNumber(d.rotation)) el.rotation = d.rotation
            this.note('hosted-item-placed', [this.ref(list, i)])
          } else {
            this.drop(list, i, 'hosted-item-dropped', 'its wall does not exist', { noun: false })
            changed = true
            continue
          }
          changed = true
        }
        if (list === 'stairs') {
          if (isString(el.from) && resolves(el.from, ['levels'], list, i) === 'missing') {
            delete el.from
            this.note('level-missing', [this.ref(list, i)])
            changed = true
          }
          // A staircase arriving at no level rises by its own `rise`, else by none
          // the file states.
          if (Object.hasOwn(el, 'to') && resolves(el.to, ['levels'], list, i) === 'missing') {
            delete el.to
            this.note(isNumber(el.rise) ? 'stair-to-missing-rise' : 'stair-to-missing', [this.ref(list, i)])
            changed = true
          }
        }
        if (list === 'floorOpenings' && Object.hasOwn(el, 'stair') && resolves(el.stair, ['stairs'], list, i) === 'missing') {
          delete el.stair
          this.note('reference-missing', [this.ref(list, i)])
          changed = true
        }
        if (list === 'labels' && isJsonObject(el.attachment) && resolves(el.attachment.element, ELEMENT_LISTS, list, i) === 'missing') {
          delete el.attachment
          const d = isJsonObject(el.derived) ? el.derived : {}
          changed = true
          if (!Object.hasOwn(el, 'position') && isPoint(d.position)) {
            el.position = clone(d.position)
            this.note('label-target-placed', [this.ref(list, i)])
          } else if (!Object.hasOwn(el, 'position')) {
            this.drop(list, i, 'label-target-dropped', 'attached to an element that does not exist, with no derived position', { noun: false })
            continue
          } else this.note('reference-missing', [this.ref(list, i)])
        }
        if (list === 'dimensions' && isJsonObject(el.of) && resolves(el.of.element, ['walls', 'separators'], list, i) === 'missing') {
          delete el.of
          const d = isJsonObject(el.derived) ? el.derived : {}
          changed = true
          if (!Object.hasOwn(el, 'from') && isPoint(d.from) && isPoint(d.to)) {
            el.from = clone(d.from)
            el.to = clone(d.to)
            this.note('dimension-target-derived', [this.ref(list, i)])
          } else if (!Object.hasOwn(el, 'from')) {
            this.drop(list, i, 'dimension-target-dropped', 'measures an element that does not exist, with no derived ends', { noun: false })
            continue
          }
        }
      }
    }
    if (this.stairStarts()) changed = true
    return changed
  }

  // A staircase's `from` landing: the first staircase with the id, a segment of it
  // that is a landing, and no loop. Otherwise `from` is read as absent. Each
  // staircase's answer is kept, so a long chain is walked once.
  private stairStarts (): boolean {
    const stairs = this.list('stairs')
    const firstStair = new Map<string, JsonObject>()
    for (const s of stairs) if (!this.later.has(s) && !firstStair.has(s.id as string)) firstStair.set(s.id as string, s)
    let changed = false
    stairs.forEach((s, i) => {
      if (!isJsonObject(s.from)) return
      const host = isString(s.from.stair) ? firstStair.get(s.from.stair) : undefined
      const seg = host !== undefined && Array.isArray(host.segments) && isNumber(s.from.segment) ? host.segments[s.from.segment] : undefined
      if (host === undefined || !isJsonObject(seg) || seg.type !== 'landing') {
        delete s.from
        this.note('stair-from-not-landing', [this.ref('stairs', i)])
        changed = true
      }
    })
    // Loops, with each staircase's answer kept.
    const onLoop = new Map<JsonObject, boolean>()
    const reachesLoop = (start: JsonObject): boolean => {
      const path: JsonObject[] = []
      const onPath = new Set<JsonObject>()
      let cur: JsonObject | undefined = start
      let result = false
      for (;;) {
        if (cur === undefined) { result = false; break }
        if (onLoop.has(cur)) { result = onLoop.get(cur)!; break }
        if (onPath.has(cur)) { result = true; break }
        onPath.add(cur)
        path.push(cur)
        cur = isJsonObject(cur.from) && isString(cur.from.stair) ? firstStair.get(cur.from.stair) : undefined
      }
      for (const n of path) onLoop.set(n, result)
      return result
    }
    const looped = stairs.map((s, i) => [s, i] as const).filter(([s]) => isJsonObject(s.from) && reachesLoop(s))
    for (const [s, i] of looped) {
      delete s.from
      this.note('stair-from-loop', [this.ref('stairs', i)])
      changed = true
    }
    return changed
  }

  // Rings that repeat their first point at the end lose the repeated point, each
  // time it is repeated, while three points remain.
  rings (): boolean {
    let changed = false
    const repeats = (ring: Json[]): boolean => {
      const a = ring[0]
      const b = ring[ring.length - 1]
      return ring.length >= 4 && isPoint(a) && isPoint(b) && a[0] === b[0] && a[1] === b[1]
    }
    const close = (ring: Json | undefined): boolean => {
      if (!Array.isArray(ring) || !repeats(ring)) return false
      while (repeats(ring)) ring.pop()
      return true
    }
    const polygon = (p: Json | undefined): boolean => {
      if (!isJsonObject(p)) return false
      let c = close(p.outer)
      if (Array.isArray(p.holes)) for (const h of p.holes) c = close(h) || c
      return c
    }
    for (const list of LISTS) {
      this.list(list).forEach((el, i) => {
        let c = false
        if (list === 'views') c = close(el.bounds)
        else if (list === 'levels') c = close(el.footprint)
        else if (list === 'shapes' && el.kind === 'polygon') c = polygon(el)
        else if (list === 'rooms') c = polygon(isJsonObject(el.derived) ? el.derived.polygon : undefined)
        else if (list === 'areas' || list === 'floorOpenings' || list === 'worktops') c = polygon(el.polygon)
        if (c) {
          this.note('ring-repeats-first', [this.ref(list, i)])
          changed = true
        }
      })
    }
    return changed
  }

  // Each element validated again, and its rings checked; one still invalid is
  // dropped, with the reason the check that failed gives.
  verdict (): boolean {
    let changed = false
    for (const list of LISTS) {
      const els = this.list(list)
      for (let i = els.length - 1; i >= 0; i--) {
        const el = els[i]
        const ring = ringIssues({ [list]: [el] })
        if (this.validAlone(list, el) && ring.length === 0) continue
        const detail = ring.length > 0 ? RING_REASON[ring[0].issue] ?? 'its outline is not one OFP allows' : combinationReason(list, el)
        this.drop(list, i, 'still-invalid', `still invalid after repair (${detail})`, { detail })
        changed = true
      }
    }
    return changed
  }

  // Drops walls and separators whose ends are the same point, and polylines, curves and
  // dimensions between two points whose points all are.
  zeroLength (): boolean {
    let changed = false
    const pointsOf: Record<string, (el: JsonObject) => Json[]> = {
      walls: el => [el.start, el.end],
      separators: el => [el.start, el.end],
      shapes: el => {
        const points = Array.isArray(el.points) ? el.points : []
        return el.kind === 'polyline' ? points : el.kind === 'curve' ? points.map(p => (isJsonObject(p) ? p.at : null)) : []
      },
      dimensions: el => (el.of === undefined ? [el.from, el.to] : [])
    }
    for (const [list, of] of Object.entries(pointsOf)) {
      const els = this.list(list)
      for (let i = els.length - 1; i >= 0; i--) {
        const at = of(els[i])
        const start = at[0]
        if (isPoint(start) && at.every(p => isPoint(p) && Math.hypot(start[0] - p[0], start[1] - p[1]) <= SAME_POINT)) {
          this.drop(list, i, 'zero-length', 'its ends are the same point')
          changed = true
        }
      }
    }
    return changed
  }

  // An opening whose head is above its wall's top is lowered to it, its sill kept;
  // one whose sill is at or above the top is dropped. Not an opening whose own
  // residue applies: its head is SimpleDraw's, and the round trip gives it back. A
  // later opening with an id already used has no residue that applies. Its wall is
  // the one its reference resolves to: the first with the id.
  heads (residueApplies: (index: number) => boolean): boolean {
    let changed = false
    const walls = new Map<string, JsonObject>()
    for (const w of this.list('walls')) if (!this.later.has(w) && !walls.has(w.id as string)) walls.set(w.id as string, w)
    const els = this.list('openings')
    for (let i = els.length - 1; i >= 0; i--) {
      const o = els[i]
      const wall = walls.get(o.wall as string)
      if (wall === undefined || (!this.later.has(o) && residueApplies(this.origin.get('openings')![i]))) continue
      const top = wallHeight(wall, this.doc)
      const window = o.kind === 'window'
      const sill = isNumber(o.sillHeight) ? o.sillHeight : window ? 0.9 : 0
      const height = isNumber(o.height) ? o.height : window ? 1.2 : o.kind === 'gate' ? Math.min(2.0, top) : 2.0
      if (sill + height <= top + HEAD_EPSILON) continue
      const lowered = loweredHeight(top, sill)
      // A top so high that a step of 0.0001 m is lost in its rounding cannot be
      // reached by lowering: a value the converter cannot carry.
      if (lowered > 0 && sill + lowered > top + HEAD_EPSILON) {
        const id = isString(wall.id) ? wall.id : ''
        throw new OfpRefusedError(`wall ${id}'s top is too high to lower an opening's head to`, { kind: 'value', reason: `wall ${id}'s top, too high to lower an opening's head to` })
      }
      if (lowered <= 0) {
        this.drop('openings', i, 'head-dropped', 'its sill is at or within 0.1 mm of its wall\'s top', { noun: false })
      } else {
        o.height = lowered
        this.note('head-lowered', [this.ref('openings', i)])
      }
      changed = true
    }
    return changed
  }

  // ---- 5. Levels ------------------------------------------------------------------------

  sortLevels (): void {
    const levels = this.list('levels')
    if (levels.length < 2) return
    const at = this.origin.get('levels')!
    const elevation = (l: JsonObject): number => (isNumber(l.elevation) ? l.elevation : 0)
    const order = levels.map((l, k) => k).sort((a, b) => elevation(levels[a]) - elevation(levels[b]) || a - b)
    const moved = order.map((k, pos) => [k, pos] as const).filter(([k, pos]) => k !== pos).map(([k]) => this.ref('levels', k))
    if (moved.length === 0) return
    this.doc.levels = order.map(k => levels[k])
    this.origin.set('levels', order.map(k => at[k]))
    this.note('levels-sorted', moved.sort((a, b) => a.index - b.index))
  }

  // ---- 6. OFP's checks on the result -------------------------------------------------------

  // What OFP's checks still find. Later elements with an id already used keep it
  // (see `ids`), so the check reads a copy in which each is given an unused one.
  problems (): string[] {
    const copy = clone(this.doc)
    const used = new Set<string>()
    for (const list of LISTS) for (const el of Array.isArray(copy[list]) ? copy[list] as JsonObject[] : []) used.add(el.id as string)
    const seen = new Set<string>()
    for (const list of LISTS) {
      for (const el of Array.isArray(copy[list]) ? copy[list] as JsonObject[] : []) {
        const id = el.id as string
        if (!seen.has(id)) { seen.add(id); continue }
        let k = 2
        while (used.has(`${id}_${k}`)) k++
        el.id = `${id}_${k}`
        used.add(el.id)
      }
    }
    const r = checkOfp(copy)
    return [
      ...r.schemaErrors.map(e => e.message),
      ...r.referenceIssues.map(x => x.detail),
      ...r.ringIssues.map(x => x.detail)
    ]
  }
}

// The height that brings an opening's head down to its wall's top, at OFP's
// precision and never above the top: rounded to the nearest 0.0001 m, and one step
// lower where that would leave the head above. 0 or less where the sill is less
// than 0.0001 m below the top.
export function loweredHeight (top: number, sill: number): number {
  const h = roundLength(top - sill)
  return sill + h > top + HEAD_EPSILON ? roundLength(h - 0.0001) : h
}

const RING_REASON: Readonly<Record<string, string>> = {
  'ring-self-intersection': 'its outline crosses itself',
  'ring-duplicate-point': 'its outline has two consecutive points at the same place',
  'ring-closed': 'its outline repeats its first point'
}

// Why an element that holds every required property and no invalid one is still
// invalid: a combination of properties its kind does not allow, named where the
// kind names it.
function combinationReason (list: string, el: JsonObject): string {
  const has = (p: string): boolean => Object.hasOwn(el, p)
  switch (list) {
    case 'openings':
      if (has('level')) return 'an opening may not name a level'
      if (el.kind === 'doorway' && LEAF_PROPERTIES.some(has)) return 'a property a doorway may not have'
      if (el.kind === 'window' && has('leafConstruction')) return 'a window may not have a leaf construction'
      break
    case 'items':
      if (has('host') && has('position')) return 'a hosted item may not also have a position'
      if (has('host') && has('level')) return 'a hosted item may not name a level'
      if (!has('host') && !has('position')) return 'an item needs a position or a wall to hang on'
      break
    case 'labels':
      if (has('attachment') && has('position')) return 'a label may not have both a position and an attachment'
      if (has('attachment') && has('level')) return 'an attached label may not name a level'
      if (!has('attachment') && !has('position')) return 'a label needs a position or an element to attach to'
      break
    case 'stairs':
      if (has('level')) return 'a staircase may not name a level'
      break
    case 'dimensions':
      if (has('of') && (has('from') || has('to'))) return 'a dimension may not have both an element and its own ends'
      if (has('of') && has('level')) return 'a dimension of an element may not name a level'
      if (!has('of') && !(has('from') && has('to'))) return 'a dimension needs an element or two ends'
      break
  }
  return 'a combination of properties OFP does not allow'
}

// A wall's top as OFP reads it: its own height; else its level's, the first
// level when it names none or one the file lacks; else OFP's default level
// height, 2.4 m. OFP's first level is the lowest, the first listed among equal
// elevations, so a file whose levels are out of order reads as OFP sorts them.
export function wallHeight (wall: JsonObject, doc: JsonObject): number {
  if (typeof wall.height === 'number') return wall.height
  const levels = (Array.isArray(doc.levels) ? doc.levels : []).filter(isJsonObject)
  const elevation = (l: JsonObject): number => (typeof l.elevation === 'number' ? l.elevation : 0)
  const first = levels.reduce<JsonObject | undefined>((low, l) => (low === undefined || elevation(l) < elevation(low) ? l : low), undefined)
  const named = typeof wall.level === 'string' ? levels.find(l => l.id === wall.level) : undefined
  const level = named ?? first
  return level !== undefined && typeof level.height === 'number' ? level.height : 2.4
}

// The repairs did not settle: a converter bug, which refuses the file rather than
// running on.
export class RepairsUnsettledError extends Error {}

export interface RepairOptions {
  // Test only: the most passes the repairs may make.
  passLimit?: number
  // Test only: run after each pass; whether it changed anything.
  extraPass?: (doc: JsonObject) => boolean
}

// How many values a JSON value holds, itself included.
function sizeOf (v: Json): number {
  let n = 0
  const stack: Json[] = [v]
  while (stack.length > 0) {
    const x = stack.pop()!
    n++
    // One at a time: spreading a long array would pass each value as an argument.
    if (Array.isArray(x)) for (const y of x) stack.push(y)
    else if (isJsonObject(x)) for (const y of Object.values(x)) stack.push(y)
  }
  return n
}

// Repairs the working document `doc` (the file as read, its version rewritten) in
// place. `residueApplies` says, for an opening's place in the file as read, whether
// its own residue's fingerprint matched.
export function repairOfp (doc: JsonObject, asRead: JsonObject, residueApplies: (index: number) => boolean = () => false, options: RepairOptions = {}): Repairs {
  const r = new Repairer(doc, asRead)
  r.topLevel()
  r.tags()
  r.ids()
  r.elements()
  // A pass that finds something to repair changes the document, and the next pass
  // looks again. A pass that says it changed something but left the document as it
  // was, or more passes than the document has values, can only be a converter bug:
  // the file is refused rather than repaired for ever.
  const limit = options.passLimit ?? sizeOf(doc) + 16
  let before = JSON.stringify(doc)
  for (let pass = true, passes = 0; pass; passes++) {
    if (passes >= limit) throw new RepairsUnsettledError(`its repairs were still finding something after ${limit} passes`)
    pass = r.references()
    pass = r.rings() || pass
    pass = r.verdict() || pass
    pass = r.zeroLength() || pass
    pass = r.heads(residueApplies) || pass
    if (options.extraPass !== undefined) pass = options.extraPass(doc) || pass
    if (!pass) break
    const after = JSON.stringify(doc)
    if (after === before) throw new RepairsUnsettledError('a pass of its repairs found the same thing to repair again')
    before = after
  }
  r.sortLevels()
  return { found: r.found, dropped: r.dropped, problems: r.problems(), origin: r.origin, later: r.later }
}
