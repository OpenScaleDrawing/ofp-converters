// Reading a file tolerantly (spec section 20.2): limits, parse, version, then
// validity and repair element by element, references, rings, and a final
// check that the repaired document passes OFP's own checks. DESIGN-NOTES.md,
// "Reading", gives the order and the readings it relies on.
//
// The caller's data is never changed: each element is copied (shallowly)
// before anything in it is, and the sub-objects changed are copied in turn.

import { createChecks, ELEMENT_LISTS, referenceIssues, ringIssues, type Checks } from 'openfloorplan-spec/checks-core'
import schema from 'openfloorplan-spec/schema' with { type: 'json' }
import type { OpenFloorPlan001 } from '../schema-types.ts'
import { emptyReport, type Report, type ReportEntry, type Row } from '../report.ts'
import { parseInput, walkDepth, type Input, type WalkBudget } from './input.ts'
import {
  MAX_COORDINATE, MAX_ELEMENTS_PER_LIST, MAX_POINTS_PER_RING, MAX_TOTAL_POINTS, MAX_TOTAL_SUB_ENTRIES
} from './limits.ts'
import { entryFor, hasEntry, LEAF_PROPERTIES, LIST_KIND, POINTERS, type Kind } from './pointers.ts'

type Obj = Record<string, unknown>

/** The version this renderer reads every file as. */
export const OFP_VERSION = '0.0.1'

/** The lists of a file in the order spec section 20.2 resolves duplicate ids: views, levels, then the element lists. */
export const ALL_LISTS: readonly string[] = Object.freeze(['views', 'levels', ...ELEMENT_LISTS])

const FILE_PROPERTIES = Object.freeze(['metadata', 'displayUnits', 'defaultView', 'extensions'])

export type ReservedNamespace = 'status' | 'layer'
const RESERVED: Record<ReservedNamespace, (tag: string) => boolean> = {
  status: t => ['status:existing', 'status:new', 'status:demolish', 'status:temporary'].includes(t),
  layer: t => t.length > 'layer:'.length
}

/** Where an element, level or view came from in the file. */
export interface Origin {
  list: string
  /** Its position in the list as written. */
  index: number
  /** Its id as written. */
  id: string
}

export interface ReadResult {
  report: Report
  /** The repaired file, valid by OFP's checks; absent when the file is rejected. */
  doc?: OpenFloorPlan001
  /** For each id in the repaired file, where its element came from. */
  origin: Map<string, Origin>
  /** Openings whose `operation` was a value this version does not define, by id: the value as written. */
  unknownOperations: Map<string, string>
  /** Items whose `type` was a value this version does not define (now "other"), by id: the value as written. */
  unknownTypes: Map<string, string>
  /**
   * Elements that had a reserved-namespace tag removed as unknown or repeated,
   * by id: the namespaces in which they still block inheritance (spec section 6.1).
   */
  tagBlocks: Map<string, ReadonlySet<ReservedNamespace>>
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

let checksInstance: Checks | undefined
const compiled = new Map<string, (v: unknown) => boolean>()
function checks (): Checks {
  checksInstance ??= createChecks(schema)
  return checksInstance
}
function validatorAt (pointer: string): (v: unknown) => boolean {
  let v = compiled.get(pointer)
  if (!v) {
    const f = checks().compileAt(pointer)
    v = (x: unknown) => f(x) as boolean
    compiled.set(pointer, v)
  }
  return v
}
const isPoint = (v: unknown): boolean => validatorAt('/$defs/point')(v)

const ID_CHAR = /^[A-Za-z0-9_$.-]$/u
function cleanId (id: string): string {
  let out = ''
  for (const ch of id) out += ID_CHAR.test(ch) ? ch : '_'
  return out
}

interface Held {
  list: string
  kind: Kind
  index: number
  idAsWritten: string
  el: Obj
  /** The element as it stood after its id and references were cleaned, before any repair. */
  before: Obj
  dropped: boolean
  ringsDone: boolean
  /** Placed at its derived position or ends after losing its attachment, host or `of`. */
  placedByFallback?: boolean
  /** For a staircase whose segments were dropped: each written segment's new index, or -1. */
  segmentIndex?: number[]
}

interface Note { row: Row, at?: string, message: string }

const KIND_OF_LIST: Record<string, Kind> = LIST_KIND as Record<string, Kind>

const parentPaths = new Map<Kind, Set<string>>()
for (const [kind, entries] of Object.entries(POINTERS) as [Kind, typeof POINTERS[Kind]][]) {
  const s = new Set<string>()
  for (const e of entries) {
    const i = Math.max(e.path.lastIndexOf('.'), e.path.endsWith('[]') ? e.path.length - 2 : -1)
    if (i > 0) s.add(e.path.slice(0, i))
  }
  parentPaths.set(kind, s)
}

/**
 * For the reader's own tests only: a change made to the repaired file just
 * before the final check, standing in for a repair the reader got wrong, so
 * a test can see that the final check runs and its findings are reported.
 */
export const beforeFinalCheck: { change?: (doc: Obj) => void } = {}

/** Reads a file: string, UTF-8 bytes or an already parsed object. */
export function read (input: Input): ReadResult {
  return new Reader().read(input)
}

class Reader {
  report: Report = emptyReport(null)
  lists = new Map<string, Held[]>()
  byId = new Map<string, Held>()
  file: Obj = {}
  origin = new Map<string, Origin>()
  unknownOperations = new Map<string, string>()
  unknownTypes = new Map<string, string>()
  tagBlocks = new Map<string, Set<ReservedNamespace>>()
  dependants = new Map<string, Set<Held>>()
  queue: Held[] = []
  queued = new Set<Held>()

  result (doc?: Obj): ReadResult {
    return {
      report: this.report,
      // The final check has validated it against the schema these types come from.
      doc: doc as OpenFloorPlan001 | undefined,
      origin: this.origin,
      unknownOperations: this.unknownOperations,
      unknownTypes: this.unknownTypes,
      tagBlocks: this.tagBlocks
    }
  }

  reject (row: Row, message: string): ReadResult {
    this.report.rejected = { row, message }
    return this.result()
  }

  repaired (row: Row, id: string | undefined, message: string, at?: string): void {
    this.report.repaired.push(entry(row, id, message, at))
  }

  read (input: Input): ReadResult {
    const parsed = parseInput(input)
    if (!parsed.ok) {
      if (parsed.row === 'limit') this.report.limits.push({ row: 'limit', message: parsed.message })
      return this.reject(parsed.row, parsed.message)
    }
    const raw = parsed.doc
    const version = hasOwn(raw, 'openfloorplan') ? raw.openfloorplan : undefined
    if (typeof version !== 'string') return this.reject('no-version', 'the file has no openfloorplan version string')
    this.report.version = version
    if (version !== OFP_VERSION) {
      this.repaired('version', undefined, `the file says it follows OFP version "${version}"; it was read as version ${OFP_VERSION}`, 'openfloorplan')
    }

    this.admit(raw, parsed.givenParsed)
    this.cleanIds()
    this.repairTopLevel()
    this.repairEach()
    this.sortLevels()
    this.indexReferences()
    this.breakStairLoops()
    for (const list of ALL_LISTS) for (const h of this.lists.get(list) ?? []) this.enqueue(h)
    this.drain()
    this.fallbackLevels()
    const doc = this.assemble()
    beforeFinalCheck.change?.(doc)
    this.report.rendererFaults.push(...residue(doc))
    return this.result(doc)
  }

  // Step 0: what is read at all. Lists that are not arrays, entries that are
  // not elements, and anything over a limit are left out here.
  admit (raw: Obj, givenParsed: boolean): void {
    const budget: WalkBudget = { nodes: 0 }
    // A property holding undefined (possible only in a parsed object) is
    // absent, as it would be in JSON text.
    const present = (key: string): boolean => hasOwn(raw, key) && raw[key] !== undefined
    for (const key of FILE_PROPERTIES) {
      if (!present(key)) continue
      const verdict = walkDepth(raw[key], 2, budget, givenParsed)
      if (verdict !== 'ok') this.report.limits.push(entry('limit', undefined, `${key} was left out: ${walkMessage(verdict)}`, key))
      else this.file[key] = givenParsed && holdsNonJson(raw[key]) ? asJson(raw[key]) : raw[key]
    }
    let totalPoints = 0
    let totalSub = 0
    for (const list of ALL_LISTS) {
      if (!present(list)) continue
      const value = raw[list]
      const held: Held[] = []
      this.lists.set(list, held)
      if (!Array.isArray(value)) {
        this.repaired('not-a-list', undefined, `${list} is not a list, so it was read as absent`, list)
        continue
      }
      let entries: unknown[] = value
      if (entries.length > MAX_ELEMENTS_PER_LIST) {
        this.report.limits.push(entry('limit', undefined,
          `${list} has ${entries.length} entries; only the first ${MAX_ELEMENTS_PER_LIST} were read`, list))
        entries = entries.slice(0, MAX_ELEMENTS_PER_LIST)
      }
      const kind = KIND_OF_LIST[list]
      entries.forEach((el, index) => {
        const at = `${list}[${index}]`
        if (!isObject(el) || typeof el.id !== 'string' || el.id === '') {
          this.report.dropped.push(entry('not-an-element', undefined, `${at} is not an object with an id, so it was left out`, at))
          return
        }
        const id = el.id
        const limit = (message: string): void => { this.report.limits.push(entry('limit', id, `${list}/${id} was left out: ${message}`, at)) }
        const verdict = walkDepth(el, 3, budget, givenParsed)
        if (verdict !== 'ok') return limit(walkMessage(verdict))
        const stats = pointStats(kind, el)
        if (stats.longest > MAX_POINTS_PER_RING) return limit(`it has an outline or curve of ${stats.longest} points, more than ${MAX_POINTS_PER_RING}`)
        if (totalPoints + stats.points > MAX_TOTAL_POINTS) return limit(`the file has more than ${MAX_TOTAL_POINTS} points in all`)
        if (totalSub + stats.entries > MAX_TOTAL_SUB_ENTRIES) return limit(`the file has more than ${MAX_TOTAL_SUB_ENTRIES} list entries inside elements in all`)
        const far = farNumber(kind, el)
        if (far !== undefined) return limit(`it has a coordinate or length (${far}) further than ${MAX_COORDINATE} m from zero`)
        totalPoints += stats.points
        totalSub += stats.entries
        const copy = givenParsed && holdsNonJson(el) ? asJson(el) as Obj : { ...el }
        held.push({ list, kind, index, idAsWritten: id, el: copy, before: copy, dropped: false, ringsDone: false })
      })
    }
  }

  // Step 3.2: ids. Characters outside the allowed set become "_", in ids and
  // in every reference; then later duplicates are renamed. Both before any
  // validity is decided, so a first claimant keeps its id even if it is later
  // dropped as invalid.
  cleanIds (): void {
    const fix = (v: unknown): unknown => typeof v === 'string' ? cleanId(v) : v
    if (typeof this.file.defaultView === 'string') this.file.defaultView = cleanId(this.file.defaultView)
    const charsReplaced = new Set<Held>()
    for (const h of this.allHeld()) {
      const id = cleanId(h.idAsWritten)
      if (id !== h.idAsWritten) charsReplaced.add(h)
      const el = h.el
      el.id = id
      // Only properties the kind defines are references; others are unknown
      // properties, which a reader ignores (spec section 5.5).
      const defines = (path: string): boolean => entryFor(h.kind, path, el) !== undefined
      if (hasOwn(el, 'level') && defines('level')) el.level = fix(el.level)
      if (hasOwn(el, 'wall') && h.kind === 'opening') el.wall = fix(el.wall)
      if (h.kind === 'stair') {
        if (hasOwn(el, 'to')) el.to = fix(el.to)
        if (hasOwn(el, 'from')) el.from = isObject(el.from) ? withKey(el.from, 'stair', fix(el.from.stair)) : fix(el.from)
      }
      if (hasOwn(el, 'stair') && h.kind === 'floorOpening') el.stair = fix(el.stair)
      if (defines('derived.levels') && isObject(el.derived) && Array.isArray(el.derived.levels)) {
        el.derived = { ...el.derived, levels: el.derived.levels.map(fix) }
      }
      if (defines('connections') && Array.isArray(el.connections)) {
        el.connections = el.connections.map(c => isObject(c) && hasOwn(c, 'to') ? { ...c, to: fix(c.to) } : c)
      }
      for (const [key, ref] of [['host', 'wall'], ['attachment', 'element'], ['of', 'element']]) {
        const sub = el[key]
        if (isObject(sub) && defines(`${key}.${ref}`)) el[key] = withKey(sub, ref, fix(sub[ref]))
      }
    }
    // Every id in the file is taken before any is renamed, so a new name never
    // takes an id the file uses. Each base id resumes counting where it
    // stopped, so renaming is linear in the number of duplicates.
    const taken = new Set<string>()
    for (const h of this.allHeld()) taken.add(h.el.id as string)
    const seen = new Set<string>()
    const nextSuffix = new Map<string, number>()
    for (const h of this.allHeld()) {
      const id = h.el.id as string
      if (!seen.has(id)) { seen.add(id); continue }
      let n = nextSuffix.get(id) ?? 2
      while (taken.has(`${id}_${n}`)) n++
      nextSuffix.set(id, n + 1)
      const renamed = `${id}_${n}`
      taken.add(renamed)
      seen.add(renamed)
      h.el.id = renamed
      this.repaired('duplicate-id', renamed, `${h.list}/${id} has the same id as an earlier element, level or view; the later one is read as "${renamed}"`, `${h.list}[${h.index}]`)
    }
    for (const h of charsReplaced) {
      const id = h.el.id as string
      this.repaired('id-characters', id, `id "${h.idAsWritten}" has characters ids may not have; read as "${id}"`, `${h.list}[${h.index}]`)
    }
    for (const h of this.allHeld()) {
      h.before = { ...h.el }
      this.origin.set(h.el.id as string, { list: h.list, index: h.index, id: h.idAsWritten })
    }
  }

  // Step 3.1, the file's own properties: each validated alone.
  repairTopLevel (): void {
    const notes: Note[] = []
    const out = repairObject('file', '', this.file, notes, {})
    for (const n of notes) this.report.repaired.push({ row: n.row, at: n.at, message: n.message })
    this.file = out
  }

  // Step 3.3: each element, level and view in isolation.
  repairEach (): void {
    for (const h of this.allHeld()) {
      const repaired = this.repairOne(h, h.el, true)
      if (repaired) h.el = repaired
    }
    for (const list of ALL_LISTS) {
      const held = this.lists.get(list)
      if (held) this.lists.set(list, held.filter(h => !h.dropped))
    }
    for (const h of this.allHeld()) this.byId.set(h.el.id as string, h)
  }

  /** Validates and repairs one element; returns the element to keep, or drops it and returns undefined. */
  repairOne (h: Held, el: Obj, first: boolean): Obj | undefined {
    const id = el.id as string
    const notes: Note[] = []
    let work = el
    let blocks: Set<ReservedNamespace> | undefined
    if (first && Array.isArray(work.tags) && entryFor(h.kind, 'tags', work)) {
      const cleaned = cleanTags(work.tags, notes)
      if (cleaned.blocks.size > 0) {
        blocks = cleaned.blocks
        work = { ...work, tags: cleaned.tags }
      }
    }
    const validate = validatorAt(`/$defs/${h.kind}`)
    const extra: RepairExtra = {}
    if (!validate(work)) {
      work = repairObject(h.kind, '', work, notes, extra)
      work = this.placementCascade(h, work, notes, 'invalid-sub-object')
    }
    if (!validate(work)) {
      const row: Row = forbidden(h.kind, work) ? 'forbidden-combination'
        : notes.some(n => n.row === 'unknown-value' && n.at === 'kind') ? 'unknown-value' : 'missing-required'
      const why = row === 'forbidden-combination' ? 'it has a combination of properties OFP does not allow'
        : 'it is missing a required property, or has one that is not valid'
      const detail = notes.length ? ` (${notes.map(n => n.message).join('; ')})` : ''
      this.drop(h, row, `${h.list}/${id} was left out: ${why}${detail}`)
      return undefined
    }
    for (const n of notes) this.repaired(n.row, id, `${h.list}/${id}: ${n.message}`, n.at)
    if (blocks) this.tagBlocks.set(id, blocks)
    if (extra.operation !== undefined) this.unknownOperations.set(id, extra.operation)
    if (extra.type !== undefined) this.unknownTypes.set(id, extra.type)
    if (extra.kept?.segments && h.kind === 'stair') {
      const map: number[] = []
      const kept = extra.kept.segments
      const written = Array.isArray(el.segments) ? el.segments.length : 0
      for (let i = 0; i < written; i++) map.push(kept.indexOf(i))
      h.segmentIndex = map
    }
    return work
  }

  // Spec section 20.2, "Cascades": a label, dimension or item that lost what
  // placed it falls back to its derived placement, or is dropped. Applies only
  // when the reader removed the placement; an element that never had one is
  // simply invalid.
  //
  // `row` says why the placement was lost: its reference dangled, or the
  // sub-object itself was invalid (of any type, an object or not).
  placementCascade (h: Held, el: Obj, notes: Note[], row: Row): Obj {
    const lost = (key: string): boolean => hasOwn(h.before, key) && !hasOwn(el, key)
    const derived = isObject(el.derived) ? el.derived : {}
    const placed = (message: string, out: Obj): Obj => {
      h.placedByFallback = true
      notes.push({ row, at: h.kind === 'label' ? 'attachment' : h.kind === 'item' ? 'host' : 'of', message })
      return out
    }
    if (h.kind === 'label' && lost('attachment') && !hasOwn(el, 'position') && isPoint(derived.position)) {
      return placed('placed at its derived.position, having lost its attachment', { ...el, position: derived.position })
    }
    if (h.kind === 'item' && lost('host') && !hasOwn(el, 'position') && isPoint(derived.position)) {
      const out: Obj = { ...el, position: derived.position }
      if (typeof derived.rotation === 'number' && Number.isFinite(derived.rotation)) out.rotation = derived.rotation
      return placed('placed at its derived.position, having lost its host', out)
    }
    if (h.kind === 'dimension' && lost('of') && !hasOwn(el, 'from') && !hasOwn(el, 'to') && isPoint(derived.from) && isPoint(derived.to)) {
      return placed('measured between its derived.from and derived.to, having lost what it measures', { ...el, from: derived.from, to: derived.to })
    }
    return el
  }

  drop (h: Held, row: Row, message: string): void {
    h.dropped = true
    const id = h.el.id as string
    if (this.byId.get(id) === h) this.byId.delete(id)
    this.origin.delete(id)
    this.report.dropped.push(entry(row, id, message))
    for (const d of this.dependants.get(id) ?? []) this.enqueue(d)
  }

  sortLevels (): void {
    const levels = this.lists.get('levels')
    if (!levels) return
    const elevation = (h: Held): number => typeof h.el.elevation === 'number' ? h.el.elevation : 0
    const sorted = levels.map((h, i) => ({ h, i })).sort((a, b) => elevation(a.h) - elevation(b.h) || a.i - b.i).map(x => x.h)
    if (sorted.some((h, i) => h !== levels[i])) {
      this.repaired('levels-order', undefined, 'levels were not in ascending order of elevation, so they were sorted', 'levels')
      this.lists.set('levels', sorted)
    }
  }

  // Each element's references, indexed by the id they name, so that a drop
  // re-queues only the elements that refer to it.
  indexReferences (): void {
    for (const h of this.allHeld()) {
      for (const target of referencedIds(h.el)) {
        let s = this.dependants.get(target)
        if (!s) this.dependants.set(target, s = new Set())
        s.add(h)
      }
    }
    if (typeof this.file.defaultView === 'string' && this.resolve(this.file.defaultView, ['views']) === undefined) {
      this.repaired('dangling-reference', undefined, `defaultView names "${this.file.defaultView}", which is not a view; read as absent`, 'defaultView')
      const { defaultView: _, ...rest } = this.file
      this.file = rest
    }
  }

  // A staircase on a loop of landings (each starting on the next) has its
  // `from` treated as absent; every staircase on the loop, so the result does
  // not depend on list order. Staircases leading into a loop are not on it.
  breakStairLoops (): void {
    const stairs = this.lists.get('stairs') ?? []
    // Only a link to a landing that exists is followed: a `from` naming
    // anything else is dangling, and is repaired as such, not as a loop.
    const next = (h: Held): Held | undefined => {
      const from = h.el.from
      if (!isObject(from) || this.landing(from) === undefined) return undefined
      return this.resolve(from.stair, ['stairs'])
    }
    // Each staircase has at most one `from`, so the links form a functional
    // graph: one walk per staircase, never revisiting one already finished,
    // finds every loop in linear time.
    const state = new Map<Held, 'path' | 'done'>()
    const onLoop: Held[] = []
    for (const s of stairs) {
      if (state.has(s)) continue
      const path: Held[] = []
      let cur: Held | undefined = s
      while (cur && !state.has(cur)) {
        state.set(cur, 'path')
        path.push(cur)
        cur = next(cur)
      }
      if (cur && state.get(cur) === 'path') onLoop.push(...path.slice(path.indexOf(cur)))
      for (const p of path) state.set(p, 'done')
    }
    for (const s of onLoop) {
      const { from: _, ...rest } = s.el
      s.el = rest
      const id = s.el.id as string
      this.repaired('stair-from', id, `stairs/${id} starts on a loop of landings, so its from was read as absent`, 'from')
    }
  }

  enqueue (h: Held): void {
    if (h.dropped || this.queued.has(h)) return
    this.queued.add(h)
    this.queue.push(h)
  }

  // Steps 3.4 to 3.7, from a worklist: an element is processed once, and again
  // only when something it refers to is dropped. Each pass over an element
  // removes something or leaves it as it is, so this ends.
  drain (): void {
    for (let i = 0; i < this.queue.length; i++) {
      const h = this.queue[i]
      this.queued.delete(h)
      if (!h.dropped) this.process(h)
    }
    this.queue = []
  }

  resolve (id: unknown, lists: readonly string[] | null): Held | undefined {
    if (typeof id !== 'string') return undefined
    const t = this.byId.get(id)
    if (!t || t.dropped) return undefined
    if (lists === null ? !ELEMENT_LISTS.includes(t.list) : !lists.includes(t.list)) return undefined
    return t
  }

  process (h: Held): void {
    const notes: Note[] = []
    let el = h.el
    const id = el.id as string
    const dangling = (key: string, value: unknown): void => {
      notes.push({ row: 'dangling-reference', at: key, message: `${key} names "${String(value)}", which is missing or of the wrong kind; read as absent` })
    }
    if (hasOwn(el, 'level') && entryFor(h.kind, 'level', el) && !this.resolve(el.level, ['levels'])) {
      dangling('level', el.level)
      el = without(el, 'level')
    }
    if (entryFor(h.kind, 'derived.levels', el) && isObject(el.derived) && Array.isArray(el.derived.levels)) {
      const levels = el.derived.levels.filter(l => this.resolve(l, ['levels']))
      if (levels.length !== el.derived.levels.length) {
        notes.push({ row: 'dangling-reference', at: 'derived.levels', message: 'derived.levels names levels that are missing; those were left out' })
        el = { ...el, derived: { ...el.derived, levels } }
      }
    }
    if ((h.kind === 'wall' || h.kind === 'separator') && Array.isArray(el.connections)) {
      const kept: unknown[] = []
      const gone: string[] = []
      for (const c of el.connections) {
        if (isObject(c) && this.resolve(c.to, ['walls', 'separators'])) kept.push(c)
        else gone.push(String(isObject(c) ? c.to : c))
      }
      if (gone.length > 0) {
        const shown = gone.slice(0, 5).map(t => `"${t}"`).join(', ') + (gone.length > 5 ? ` and ${gone.length - 5} more` : '')
        notes.push({ row: 'dangling-reference', at: 'connections', message: `${gone.length === 1 ? 'a connection names' : `${gone.length} connections name`} ${shown}, not a wall or separator in the file; dropped` })
        el = { ...el, connections: kept }
      }
    }
    switch (h.kind) {
      case 'opening': {
        const wall = this.resolve(el.wall, ['walls'])
        if (!wall) return this.drop(h, 'opening-wall-missing', `openings/${id} was left out: its wall "${String(el.wall)}" is missing`)
        const head = this.lowerHead(el, wall)
        if (head === 'drop') {
          return this.drop(h, 'opening-head', `openings/${id} was left out: its sill is at or above the top of its wall`)
        }
        if (head) {
          notes.push({ row: 'opening-head', at: 'height', message: `its head was above the top of its wall, so its height was lowered to ${head.height as number}` })
          el = head
        }
        break
      }
      case 'item':
        if (isObject(el.host) && !this.resolve(el.host.wall, ['walls'])) {
          notes.push({ row: 'host-wall-missing', at: 'host', message: `its host wall "${String(el.host.wall)}" is missing` })
          el = without(el, 'host')
        }
        break
      case 'stair': {
        if (typeof el.from === 'string' && !this.resolve(el.from, ['levels'])) {
          dangling('from', el.from)
          el = without(el, 'from')
        } else if (isObject(el.from)) {
          const landing = this.landing(el.from)
          if (landing === undefined) {
            notes.push({ row: 'stair-from', at: 'from', message: `from names segment ${String(el.from.segment)} of "${String(el.from.stair)}", which is missing or not a landing; read as absent` })
            el = without(el, 'from')
          } else if (landing !== el.from.segment) {
            el = { ...el, from: { ...el.from, segment: landing } }
          }
        }
        if (hasOwn(el, 'to') && !this.resolve(el.to, ['levels'])) {
          dangling('to', el.to)
          el = without(el, 'to')
        }
        break
      }
      case 'floorOpening':
        if (hasOwn(el, 'stair') && !this.resolve(el.stair, ['stairs'])) {
          dangling('stair', el.stair)
          el = without(el, 'stair')
        }
        break
      case 'label':
        if (isObject(el.attachment) && !this.resolve(el.attachment.element, null)) {
          dangling('attachment.element', el.attachment.element)
          el = without(el, 'attachment')
        }
        break
      case 'dimension':
        if (isObject(el.of) && !this.resolve(el.of.element, ['walls', 'separators'])) {
          dangling('of.element', el.of.element)
          el = without(el, 'of')
        }
        break
    }
    if (!h.ringsDone) el = closeRings(h.kind, el, notes)
    el = this.placementCascade(h, el, notes, h.kind === 'item' ? 'host-wall-missing' : 'dangling-reference')
    if (unplaced(h.kind, el) && !unplaced(h.kind, h.el)) {
      const what = h.kind === 'item' ? 'its host wall is missing' : h.kind === 'label' ? 'what it is attached to is missing' : 'what it measures is missing'
      return this.drop(h, h.kind === 'item' ? 'host-wall-missing' : 'dangling-reference',
        `${h.list}/${id} was left out: ${what}, and it has no derived placement to fall back on`)
    }
    const changed = el !== h.el
    if (changed || !h.ringsDone) {
      const valid = this.repairOne(h, el, false)
      if (!valid) return
      el = valid
    }
    if (!h.ringsDone) {
      h.ringsDone = true
      const verdict = ringVerdict(h, el)
      if (verdict === 'drop') {
        return this.drop(h, 'ring-invalid', `${h.list}/${id} was left out: its outline crosses or touches itself, or has two equal points in a row`)
      }
      if (verdict !== el) {
        notes.push({ row: 'ring-invalid', at: OPTIONAL_RING[h.kind], message: `${OPTIONAL_RING[h.kind] ?? 'a ring'} crosses or touches itself, or has two equal points in a row; read as absent` })
        el = verdict
      }
    }
    for (const n of notes) this.repaired(n.row, id, `${h.list}/${id}: ${n.message}`, n.at)
    h.el = el
  }

  /** The written segment index of a landing, mapped to its index after repair; undefined if it is not a landing. */
  landing (from: Obj): number | undefined {
    const host = this.resolve(from.stair, ['stairs'])
    if (!host || typeof from.segment !== 'number') return undefined
    const index = host.segmentIndex ? (host.segmentIndex[from.segment] ?? -1) : from.segment
    const segments = host.el.segments
    if (!Array.isArray(segments) || index < 0) return undefined
    const seg = segments[index]
    return isObject(seg) && seg.type === 'landing' ? index : undefined
  }

  /** The opening with its head lowered to its wall's top, 'drop', or undefined if its head is not above the top. */
  lowerHead (el: Obj, wall: Held): Obj | 'drop' | undefined {
    const top = typeof wall.el.height === 'number' ? wall.el.height : this.levelHeight(wall.el.level)
    const kind = el.kind
    const sill = typeof el.sillHeight === 'number' ? el.sillHeight : kind === 'window' ? 0.9 : 0
    const height = typeof el.height === 'number' ? el.height
      : kind === 'window' ? 1.2 : kind === 'gate' ? Math.min(2.0, top) : 2.0
    if (sill + height <= top + 1e-9) return undefined
    if (sill >= top) return 'drop'
    // Rounded, so the subtraction's float noise is not written into the plan.
    return { ...el, height: Math.round((top - sill) * 1e9) / 1e9 }
  }

  levelHeight (levelId: unknown): number {
    const levels = this.lists.get('levels') ?? []
    const level = this.resolve(levelId, ['levels']) ?? levels.find(l => !l.dropped)
    return level && typeof level.el.height === 'number' ? level.el.height : 2.4
  }

  // A label or dimension placed by its derived fallback has lost the element
  // that gave it its level. Rather than land on the sheet and be drawn on
  // every plan, it goes on the first level, as a staircase with no level does.
  fallbackLevels (): void {
    const first = this.lists.get('levels')?.find(l => !l.dropped)
    if (!first) return
    for (const list of ['labels', 'dimensions']) {
      for (const h of this.lists.get(list) ?? []) {
        if (h.dropped || !h.placedByFallback || hasOwn(h.el, 'level')) continue
        h.el = { ...h.el, level: first.el.id }
        const id = h.el.id as string
        this.repaired('dangling-reference', id, `${list}/${id}: placed on the first level, "${first.el.id as string}", having lost the element that gave its level`, 'level')
      }
    }
  }

  allHeld (): Held[] {
    const out: Held[] = []
    for (const list of ALL_LISTS) for (const h of this.lists.get(list) ?? []) if (!h.dropped) out.push(h)
    return out
  }

  assemble (): Obj {
    const doc: Obj = { openfloorplan: OFP_VERSION }
    for (const key of FILE_PROPERTIES) if (hasOwn(this.file, key)) doc[key] = this.file[key]
    for (const list of ALL_LISTS) {
      const held = this.lists.get(list)
      if (!held) continue
      doc[list] = held.filter(h => !h.dropped).map(h => {
        // Text is split into lines on "\n" only; a file written on Windows uses "\r\n".
        let el = h.el
        for (const key of ['text', 'name']) {
          const v = el[key]
          if (typeof v === 'string' && v.includes('\r\n')) el = { ...el, [key]: v.replace(/\r\n/g, '\n') }
        }
        return el
      })
    }
    return doc
  }
}

// Step 3.8: the repaired file must pass OFP's own checks. Anything left is a
// fault of this renderer, not of the file.
/** The final check: what OFP's schema, reference and ring checks still find in a repaired file, as report entries. */
export function residue (doc: Obj): ReportEntry[] {
  const c = checks()
  const found: string[] = []
  if (!c.validate(doc)) found.push(`schema: ${c.ajv.errorsText(c.validate.errors)}`)
  for (const i of referenceIssues(doc)) found.push(`${i.issue}: ${i.detail}`)
  for (const i of ringIssues(doc)) found.push(`${i.issue}: ${i.detail}`)
  return found.map(message => ({ row: 'renderer-bug', message: `the renderer found a problem it should have repaired: ${message}` }))
}

function entry (row: Row, id: string | undefined, message: string, at?: string): ReportEntry {
  const e: ReportEntry = { row, message }
  if (id !== undefined) e.id = id
  if (at !== undefined) e.at = at
  return e
}

function walkMessage (verdict: string): string {
  return verdict === 'cycle' ? 'it contains itself'
    : verdict === 'too-deep' ? 'it is nested too deeply'
      : 'the file has too many values in all'
}

function withKey (o: Obj, key: string, value: unknown): Obj {
  return hasOwn(o, key) ? { ...o, [key]: value } : o
}

function without (o: Obj, key: string): Obj {
  const out = { ...o }
  delete out[key]
  return out
}

/** The ids an element refers to, at every reference site spec section 20.2 names. */
function referencedIds (el: Obj): string[] {
  const out: string[] = []
  const add = (v: unknown): void => { if (typeof v === 'string') out.push(v) }
  add(el.level)
  add(el.wall)
  add(el.to)
  add(el.stair)
  if (isObject(el.derived) && Array.isArray(el.derived.levels)) el.derived.levels.forEach(add)
  if (Array.isArray(el.connections)) for (const c of el.connections) if (isObject(c)) add(c.to)
  if (isObject(el.from)) add(el.from.stair)
  else add(el.from)
  if (isObject(el.host)) add(el.host.wall)
  if (isObject(el.attachment)) add(el.attachment.element)
  if (isObject(el.of)) add(el.of.element)
  return out
}

function cleanTags (tags: unknown[], notes: Note[]): { tags: unknown[], blocks: Set<ReservedNamespace> } {
  let kept = tags
  const blocks = new Set<ReservedNamespace>()
  for (const ns of ['status', 'layer'] as const) {
    const inNs = (t: unknown): t is string => typeof t === 'string' && t.startsWith(`${ns}:`)
    const mine = kept.filter(inNs)
    if (mine.length >= 2) {
      kept = kept.filter(t => !inNs(t))
      blocks.add(ns)
      notes.push({ row: 'reserved-tag-repeated', at: 'tags', message: `it has more than one ${ns} tag (${mine.join(', ')}); all were ignored, so it has no ${ns}` })
    } else if (mine.length === 1 && !RESERVED[ns](mine[0])) {
      kept = kept.filter(t => !inNs(t))
      blocks.add(ns)
      notes.push({ row: 'reserved-tag-unknown', at: 'tags', message: `its tag "${mine[0]}" is not a ${ns} this version defines; ignored, so it has no ${ns}` })
    }
  }
  return { tags: kept, blocks }
}

/** Whether a label, item or dimension has nothing that places it. */
function unplaced (kind: Kind, el: Obj): boolean {
  const has = (k: string): boolean => hasOwn(el, k)
  switch (kind) {
    case 'label': return !has('position') && !has('attachment')
    case 'item': return !has('position') && !has('host')
    case 'dimension': return !has('of') && !(has('from') && has('to'))
    default: return false
  }
}

/** Whether an element breaks one of the schema's rules about which properties go together. */
function forbidden (kind: Kind, el: Obj): boolean {
  const has = (k: string): boolean => hasOwn(el, k)
  switch (kind) {
    case 'opening':
      return has('level') || (el.kind === 'doorway' && LEAF_PROPERTIES.some(has)) || (el.kind === 'window' && has('leafConstruction'))
    case 'stair': return has('level')
    case 'label': return (has('position') && has('attachment')) || (has('attachment') && has('level'))
    case 'item': return (has('position') && has('host')) || (has('host') && has('level'))
    case 'dimension': return (has('of') && (has('from') || has('to'))) || (has('of') && has('level'))
    default: return false
  }
}

/** The properties of a view rule that select elements. */
const RULE_SELECTORS = ['tag', 'elementType', 'itemCategory'] as const

interface RepairExtra {
  operation?: string
  type?: string
  /** For arrays of sub-objects that lost entries, by path: the written indexes kept. */
  kept?: Record<string, number[]>
}

/**
 * Repairs one object's properties against the pointer table: unknown values
 * first, then each sub-object and optional property on its own, recursively.
 * Returns a copy if anything changed. Required properties that are invalid are
 * removed too; the caller's validation of the whole object then fails.
 */
function repairObject (kind: Kind, base: string, obj: Obj, notes: Note[], extra: RepairExtra): Obj {
  let out = obj
  const own = (): Obj => (out === obj ? (out = { ...obj }) : out)
  const remove = (key: string, partners: readonly string[] = []): void => {
    const o = own()
    delete o[key]
    for (const p of partners) delete o[p]
  }
  const keys = Object.keys(obj)
  // The discriminator first: it decides which entries apply to the rest.
  keys.sort((a, b) => Number(b === 'kind' || b === 'type') - Number(a === 'kind' || a === 'type'))
  for (const key of keys) {
    if (!hasOwn(out, key)) continue
    const path = base ? `${base}.${key}` : key
    const e = entryFor(kind, path, out)
    if (!e) continue
    const value = out[key]
    const valid = validatorAt(e.pointer)
    if (valid(value)) continue
    if (e.unknown && typeof value === 'string') {
      switch (e.unknown) {
        case 'other':
          own()[key] = 'other'
          if (kind === 'item' && path === 'type') extra.type = value
          notes.push({ row: 'unknown-value', at: path, message: `${path} "${value}" is not one this version defines; read as "other"` })
          continue
        case 'doorway': {
          const o = own()
          o[key] = 'doorway'
          for (const p of LEAF_PROPERTIES) delete o[p]
          notes.push({ row: 'unknown-value', at: path, message: `${path} "${value}" is not one this version defines; read as a doorway, with no leaf` })
          continue
        }
        case 'operation':
          // No report line here: the drawing reports it once, where the leaf
          // is drawn closed with no movement mark.
          remove(key)
          extra.operation = value
          continue
        case 'absent':
          remove(key, e.partners)
          notes.push({ row: 'unknown-value', at: path, message: `${path} "${value}" is not one this version defines; read as absent` })
          continue
        case 'invalid':
          remove(key, e.partners)
          notes.push({ row: 'unknown-value', at: path, message: `${path} "${value}" is not one this version defines` })
          continue
      }
    }
    const mark = notes.length
    if (isObject(value) && parentPaths.get(kind)?.has(path)) {
      const fixed = repairObject(kind, path, value, notes, extra)
      if (valid(fixed)) {
        if (fixed !== value) own()[key] = fixed
        continue
      }
      notes.length = mark
      remove(key, e.partners)
      notes.push({ row: 'invalid-sub-object', at: path, message: `${path} is not valid; dropped` })
      continue
    }
    if (Array.isArray(value) && hasEntry(kind, `${path}[]`)) {
      const itemEntry = entryFor(kind, `${path}[]`, out)
      if (itemEntry) {
        const validItem = validatorAt(itemEntry.pointer)
        const items: unknown[] = []
        const keptIndexes: number[] = []
        value.forEach((item, i) => {
          if (validItem(item)) { items.push(item); keptIndexes.push(i); return }
          const before = notes.length
          if (isObject(item)) {
            const fixed = repairObject(kind, `${path}[]`, item, notes, extra)
            const lost = kind === 'view' && path === 'rules' ? RULE_SELECTORS.filter(k => hasOwn(item, k) && !hasOwn(fixed, k)) : []
            if (lost.length > 0) {
              // A rule with no selector selects every element (spec section
              // 6.2), so reading a selector as absent would turn "hide the
              // ramps" into "hide everything". The rule is dropped instead.
              notes.length = before
              notes.push({ row: 'invalid-sub-object', at: `${path}[${i}]`, message: `${path}[${i}] has a ${lost.join(' and ')} this version does not read; the rule was dropped, not applied to every element` })
              return
            }
            if (validItem(fixed)) { items.push(fixed); keptIndexes.push(i); return }
          }
          notes.length = before
          notes.push({ row: 'invalid-sub-object', at: `${path}[${i}]`, message: `${path}[${i}] is not valid; dropped` })
        })
        if (valid(items)) {
          own()[key] = items
          if (keptIndexes.length !== value.length) (extra.kept ??= {})[path] = keptIndexes
          continue
        }
        notes.length = mark
      }
    }
    remove(key, e.partners)
    notes.push({ row: 'optional-invalid', at: path, message: `${path} is not valid; read as absent` })
  }
  return out
}

/** Where each kind has rings, and which of them are optional (dropped alone when bad). */
const OPTIONAL_RING: Partial<Record<Kind, string>> = { view: 'bounds', level: 'footprint', room: 'derived.polygon' }

function ringHolders (kind: Kind, el: Obj): Array<{ get: () => unknown, set: (o: Obj, ring: unknown[]) => Obj }> {
  const polygonAt = (key: string | null): Array<{ get: () => unknown, set: (o: Obj, ring: unknown[]) => Obj }> => {
    const poly = key === null ? el : el[key]
    if (!isObject(poly)) return []
    const replace = (o: Obj, p: Obj): Obj => key === null ? p : { ...o, [key]: p }
    const current = (o: Obj): Obj => (key === null ? o : o[key]) as Obj
    const out = [{ get: () => poly.outer, set: (o: Obj, ring: unknown[]) => replace(o, { ...current(o), outer: ring }) }]
    if (Array.isArray(poly.holes)) {
      poly.holes.forEach((hole, i) => out.push({
        get: () => hole,
        set: (o: Obj, ring: unknown[]) => {
          const p = current(o)
          const holes = [...(p.holes as unknown[])]
          holes[i] = ring
          return replace(o, { ...p, holes })
        }
      }))
    }
    return out
  }
  switch (kind) {
    case 'view': return [{ get: () => el.bounds, set: (o, ring) => ({ ...o, bounds: ring }) }]
    case 'level': return [{ get: () => el.footprint, set: (o, ring) => ({ ...o, footprint: ring }) }]
    case 'shape': return el.kind === 'polygon' ? polygonAt(null) : []
    case 'area': case 'floorOpening': case 'worktop': return polygonAt('polygon')
    case 'room': {
      if (!isObject(el.derived) || !isObject(el.derived.polygon)) return []
      const poly = el.derived.polygon
      const out: Array<{ get: () => unknown, set: (o: Obj, ring: unknown[]) => Obj }> = []
      const setPoly = (o: Obj, f: (p: Obj) => Obj): Obj => {
        const d = o.derived as Obj
        return { ...o, derived: { ...d, polygon: f(d.polygon as Obj) } }
      }
      out.push({ get: () => poly.outer, set: (o, ring) => setPoly(o, p => ({ ...p, outer: ring })) })
      if (Array.isArray(poly.holes)) {
        poly.holes.forEach((hole, i) => out.push({
          get: () => hole,
          set: (o, ring) => setPoly(o, p => {
            const holes = [...(p.holes as unknown[])]
            holes[i] = ring
            return { ...p, holes }
          })
        }))
      }
      return out
    }
    default: return []
  }
}

// Step 3.5: a ring that repeats its first point at the end loses the repeat.
function closeRings (kind: Kind, el: Obj, notes: Note[]): Obj {
  let out = el
  for (const holder of ringHolders(kind, el)) {
    const ring = holder.get()
    if (!Array.isArray(ring) || ring.length < 2) continue
    const a = ring[0]
    const same = (b: unknown): boolean =>
      Array.isArray(a) && Array.isArray(b) && a.length === 2 && b.length === 2 && a[0] === b[0] && a[1] === b[1]
    let end = ring.length
    while (end > 1 && same(ring[end - 1])) end--
    if (end < ring.length) {
      out = holder.set(out, ring.slice(0, end))
      notes.push({ row: 'ring-closed', message: 'a ring repeated its first point at the end; the repeat was dropped' })
    }
  }
  return out
}

// Step 3.6, rings: OFP's ring check on a file holding only this element. A bad
// optional ring is dropped alone; any other bad ring drops the element.
function ringVerdict (h: Held, el: Obj): Obj | 'drop' {
  if (ringHolders(h.kind, el).length === 0) return el
  if (ringIssues({ [h.list]: [el] }).length === 0) return el
  switch (h.kind) {
    case 'view': return without(el, 'bounds')
    case 'level': return without(el, 'footprint')
    case 'room': return { ...el, derived: without(el.derived as Obj, 'polygon') }
    default: return 'drop'
  }
}

/** The longest ring, polyline or curve, the points in all of them, and the entries of an element's inner arrays. */
function pointStats (kind: Kind, el: Obj): { longest: number, points: number, entries: number } {
  let longest = 0
  let points = 0
  let entries = 0
  const ring = (r: unknown): void => {
    if (!Array.isArray(r)) return
    longest = Math.max(longest, r.length)
    points += r.length
  }
  const polygon = (p: unknown): void => {
    if (!isObject(p)) return
    ring(p.outer)
    if (Array.isArray(p.holes)) { entries += p.holes.length; p.holes.forEach(ring) }
  }
  const count = (a: unknown): void => { if (Array.isArray(a)) entries += a.length }
  count(el.tags)
  count(el.connections)
  count(el.segments)
  count(el.rules)
  if (isObject(el.derived)) count(el.derived.levels)
  if (kind === 'view') ring(el.bounds)
  if (kind === 'level') ring(el.footprint)
  if (kind === 'shape') { polygon(el); ring(el.points); count(el.points) }
  if (kind === 'area' || kind === 'floorOpening' || kind === 'worktop') polygon(el.polygon)
  if (isObject(el.derived)) polygon(el.derived.polygon)
  return { longest, points, entries }
}

/** Properties whose numbers are angles, counts or orders, not lengths or coordinates. */
const NOT_A_LENGTH = new Set(['rotation', 'direction', 'startAngle', 'sweep', 'angle', 'openAngle', 'northAngle',
  'risers', 'leaves', 'divisions', 'segment', 'order', 'latitude', 'longitude'])

/** The derived keys this version defines that hold coordinates, which the renderer uses as hints. */
const DERIVED_GEOMETRY = new Set(['derived.position', 'derived.polygon'])

/**
 * The first coordinate, length or size further from zero than the limit, at
 * a property the element's kind defines (or a derived key holding
 * coordinates). Unknown properties are ignored, as a reader ignores them
 * (spec section 5.5), and so is `extensions`. Angles, counts and orders are
 * not limited here (counts have draw limits). A number that is not finite is
 * left to validation, which reads it as an invalid value.
 */
function farNumber (kind: Kind, el: Obj): number | undefined {
  const defined = (path: string, holder: Obj): boolean =>
    entryFor(kind, path, holder) !== undefined || hasEntry(kind, path) || [...DERIVED_GEOMETRY].some(d => path === d || path.startsWith(`${d}.`))
  const walk = (v: unknown, path: string, key: string): number | undefined => {
    if (typeof v === 'number') return Number.isFinite(v) && !NOT_A_LENGTH.has(key) && Math.abs(v) > MAX_COORDINATE ? v : undefined
    if (Array.isArray(v)) {
      for (const c of v) {
        const far = walk(c, isObject(c) && hasEntry(kind, `${path}[]`) ? `${path}[]` : path, key)
        if (far !== undefined) return far
      }
    } else if (isObject(v)) {
      for (const [k, c] of Object.entries(v)) {
        if (k === 'extensions') continue
        const sub = path === '' ? k : `${path}.${k}`
        if (!defined(sub, v)) continue
        const far = walk(c, sub, k)
        if (far !== undefined) return far
      }
    }
    return undefined
  }
  return walk(el, '', '')
}

/** Whether a number is one JSON text cannot carry, so that a parsed object holding it reads as its JSON text would: null. */
const notJsonNumber = (v: unknown): boolean => typeof v === 'number' && !Number.isFinite(v)

/** Whether a parsed value holds anything JSON text cannot: undefined, a function or a symbol. */
function holdsNonJson (v: unknown): boolean {
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol' || notJsonNumber(v)) return true
  if (Array.isArray(v)) return v.some(holdsNonJson)
  if (isObject(v)) return Object.values(v).some(holdsNonJson)
  return false
}

/**
 * A parsed value as JSON text would give it: properties holding undefined, a
 * function or a symbol left out, array entries holding one read as null, and
 * NaN and ±Infinity read as null wherever they are.
 * Copies only what it changes; used only when holdsNonJson says so.
 */
function asJson (v: unknown): unknown {
  if (notJsonNumber(v)) return null
  if (Array.isArray(v)) return v.map(c => holdsNonJson(c) ? (c === undefined || typeof c === 'function' || typeof c === 'symbol' ? null : asJson(c)) : c)
  if (isObject(v)) {
    const out: Obj = {}
    for (const [k, c] of Object.entries(v)) {
      if (c === undefined || typeof c === 'function' || typeof c === 'symbol') continue
      Object.defineProperty(out, k, { value: holdsNonJson(c) ? asJson(c) : c, enumerable: true, writable: true, configurable: true })
    }
    return out
  }
  return v
}
