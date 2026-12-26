// Building the loss report from what a conversion found. For an export: the
// elements the load drops, the kinds the forward rules counted, and the
// cross-check of every residue entry against the declarations. For an import:
// what the read, the repairs, the rebuild and the canvas noted, each mapped to its
// kind. See DESIGN-NOTES.md, "The loss report".

import { ELEMENT_DEFS } from '../../ofp/checks.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { parsePointer } from '../../util/pointer.ts'
import type { Entries } from '../../util/diff.ts'
import type { IgnoredEntry } from '../file-residue.ts'
import type { RebuildNotes } from '../import/rebuild.ts'
import type { Refusal } from '../import/read.ts'
import { ELEMENT_ARRAYS, type Removed } from '../load.ts'
import type { ById } from '../residue.ts'
import { namesAView } from '../import/not-carried.ts'
import { canvasViewOf } from '../sections/envelope.ts'
import { DECLARATIONS, chairsOf, type Declaration, type EntryFacts } from './declarations.ts'
import { BEST_EFFORT_SECTION, EXPORT_SECTIONS, IMPORT_SECTIONS, REFUSED_SECTION, baseName, counted, type Report, type ReportLine } from './format.ts'
import { CATCH_ALL, HEADER_ID, KEPT_KEYS, KEPT_KINDS, LOST_ATTACHMENTS, LOST_DROPPED, LOST_KNOTS, LOST_UNDRAWN } from './kinds-export.ts'
import { BEST_EFFORT_CHANGED_KEYS, BEST_EFFORT_KEYS, BEST_EFFORT_KINDS } from './kinds-best-effort.ts'
import { IMPORT_KIND, IMPORT_KINDS, NOUNS, type ImportKind } from './kinds-import.ts'
import { tooLarge, tooManyPoints } from '../limits.ts'

// The kinds the forward rules counted: kind → SimpleDraw ids.
export type Listed = Map<string, Set<string>>

// A conversion found something the report has no line or rule for: a converter
// bug. The conversion stops with a report that says so, rather than leave it out.
export class ReportError extends Error {}

// ---- Source order ---------------------------------------------------------------------

// The order of the lists of each format, which the ids under a line follow, then
// their position in their list: never the order of the file's keys, which JSON
// does not give a meaning. OFP's is the fixed order of OFP 20.2 (which decides which
// of two equal ids is kept), with `worktops`, which that list leaves out, after
// `items`, as OFP's schema lists them. SimpleDraw's is its format's order of `data`.
export const OFP_LIST_ORDER: readonly string[] = [
  'views', 'levels', 'walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings', 'items', 'worktops',
  'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars'
]

// An id the report lists, with where its element sits: its list's place in the
// format's order and its index; or `met`, for an id no list of the file holds (a
// SimpleDraw id from the extension, a list's name), which keeps the order it was
// met in, before the rest. An id with no `at` is looked up in the file.
export interface Ref {
  id: string
  at?: readonly [number, number] | 'met'
}

const usableId = (v: Json | undefined): v is string => typeof v === 'string' && v !== ''

// Where each id sits in the source file, by its first place: lists in `order`,
// then index. An element with no usable id has no place to look up; the note that
// names it carries its place.
function ranks (file: JsonObject, order: readonly string[]): Map<string, [number, number]> {
  const rank = new Map<string, [number, number]>()
  order.forEach((list, a) => {
    const arr = file[list]
    if (!Array.isArray(arr)) return
    arr.forEach((el, i) => {
      if (!isJsonObject(el) || !usableId(el.id)) return
      if (!rank.has(el.id)) rank.set(el.id, [a, i])
    })
  })
  return rank
}

// Sorts refs into source order, stably, and gives their ids.
function sortBy (rank: ReadonlyMap<string, [number, number]>): (refs: Iterable<Ref>) => string[] {
  const place = (r: Ref): readonly [number, number] | undefined => (r.at === 'met' ? undefined : r.at ?? rank.get(r.id))
  return refs => [...refs].map(r => ({ id: r.id, p: place(r) })).sort((x, y) => {
    const a = x.p ?? [-1, -1]
    const b = y.p ?? [-1, -1]
    return a[0] - b[0] || a[1] - b[1]
  }).map(r => r.id)
}

// ---- SimpleDraw → OFP -----------------------------------------------------------------

export interface ExportFacts {
  // The input as read, before the load: its `data` gives the source order and the
  // tables' chairs.
  original: JsonObject
  removed: readonly Removed[]
  attachmentsRemoved: readonly string[]
  listed: Listed
  entries: readonly EntryFacts[]
  // The drawing's 3D style colours counted under 3D detail (HEADER_DETAIL_COLOURS),
  // when the header is; the floor colour alone if not given.
  headerColours?: readonly string[]
  // A best-effort export, whose report has a third section for what changed where
  // a join to a wall kept whole is left out.
  bestEffort?: boolean
}

// What the report calls each of the drawing's 3D style colours it lists.
const HEADER_COLOUR_WORDS: Readonly<Record<string, string>> = { floorColor: 'floor', carcassColor: 'unit carcass', handleColor: 'unit handle' }

// "floor color", "floor and unit handle colors", "floor, unit carcass and unit
// handle colors".
function headerColourPhrase (keys: readonly string[]): string {
  const words = keys.map(k => HEADER_COLOUR_WORDS[k] ?? k)
  if (words.length <= 1) return `${words[0] ?? 'floor'} color`
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]} colors`
}

// The ids the cross-check puts under the catch-all. A row that holds for an entry
// and names a kind claims it: the entry is excused only if every kind so named
// counted its element. Only an entry no such row claims is excused by a row that
// holds and says "not listed". An entry no row holds for is not excused. The ids the
// forward rules put under the catch-all themselves are there too.
export function crossCheck (entries: readonly EntryFacts[], listed: Listed, declarations: readonly Declaration[] = DECLARATIONS): Set<string> {
  const out = new Set(listed.get(CATCH_ALL))
  for (const e of entries) {
    const kinds: string[] = []
    let notListed = false
    for (const d of declarations) {
      const v = d.declare(e)
      if (v === undefined) continue
      if ('notListed' in v) { notListed = true; continue }
      if (!d.kinds.includes(v.kind) || !KEPT_KEYS.has(v.kind) || v.kind === CATCH_ALL) throw new ReportError(`declaration ${d.id} names the kind ${v.kind}, which it does not list or the report does not have`)
      kinds.push(v.kind)
    }
    const excused = kinds.length > 0 ? kinds.every(k => listed.get(k)?.has(e.id) ?? false) : notListed
    if (!excused) out.add(e.id)
  }
  return out
}

export function exportReport (facts: ExportFacts, names: { input: string, output: string }, declarations: readonly Declaration[] = DECLARATIONS): Report {
  for (const k of facts.listed.keys()) if (!KEPT_KEYS.has(k) && !BEST_EFFORT_KEYS.has(k) && k !== LOST_UNDRAWN.key && k !== LOST_KNOTS.key) throw new ReportError(`a forward rule counted elements under ${k}, which the report does not have`)
  const data = isJsonObject(facts.original.data) ? facts.original.data : {}
  const sorted = sortBy(ranks(data, ELEMENT_ARRAYS))
  const order = (ids: Iterable<string>): string[] => sorted([...new Set(ids)].map(id => ({ id })))
  const items = new Map((Array.isArray(data.items) ? data.items : []).filter(isJsonObject).map(el => [el.id, el]))
  const lost: ReportLine[] = []
  const lostKeys: string[] = []
  if (facts.removed.length > 0) {
    const ids = order(facts.removed.map(r => r.id))
    lost.push({ text: counted(ids.length, LOST_DROPPED.one, LOST_DROPPED.many), ids })
    lostKeys.push(LOST_DROPPED.key)
  }
  if (facts.attachmentsRemoved.length > 0) {
    const ids = order(facts.attachmentsRemoved)
    lost.push({ text: counted(ids.length, LOST_ATTACHMENTS.one, LOST_ATTACHMENTS.many), ids })
    lostKeys.push(LOST_ATTACHMENTS.key)
  }
  for (const k of [LOST_KNOTS, LOST_UNDRAWN]) {
    const ids = order(facts.listed.get(k.key) ?? [])
    if (ids.length === 0) continue
    lost.push({ text: counted(ids.length, k.one, k.many), ids })
    lostKeys.push(k.key)
  }

  const catchAll = crossCheck(facts.entries, facts.listed, declarations)
  const kept: ReportLine[] = []
  const keptKeys: string[] = []
  const keptFileLevel: boolean[] = []
  const changed: ReportLine[] = []
  const changedKeys: string[] = []
  const changedFileLevel: boolean[] = []
  for (const k of [...KEPT_KINDS, ...BEST_EFFORT_KINDS]) {
    const counted_ = k.key === CATCH_ALL ? catchAll : facts.listed.get(k.key) ?? new Set<string>()
    let ids = order(counted_)
    let suffix = ''
    if (k.key === '3D detail' && ids.includes(HEADER_ID)) {
      ids = ids.filter(id => id !== HEADER_ID)
      const phrase = headerColourPhrase(facts.headerColours ?? ['floorColor'])
      if (ids.length === 0) {
        kept.push({ text: `The drawing's ${phrase} (3D detail)` })
        keptKeys.push(k.key)
        keptFileLevel.push(false)
        continue
      }
      suffix = ` and the ${phrase}`
    }
    if (ids.length === 0) continue
    if (k.key === 'chairs') {
      const m = ids.reduce((sum, id) => sum + chairsOf(items.get(id) ?? {}), 0)
      suffix = ` (${counted(m, 'chair', 'chairs')})`
    }
    const [lines, keys, fileLevel] = BEST_EFFORT_CHANGED_KEYS.has(k.key) ? [changed, changedKeys, changedFileLevel] : [kept, keptKeys, keptFileLevel]
    lines.push({ text: counted(ids.length, k.one, k.many) + suffix, ids })
    keys.push(k.key)
    fileLevel.push(k.key === '3D detail' && suffix !== '')
  }
  if (changed.length > 0 && facts.bestEffort !== true) throw new ReportError(`elements were listed under ${changedKeys.join(', ')} outside a best-effort export`)
  return {
    direction: 'export',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [
      { title: EXPORT_SECTIONS[0], lines: lost, keys: lostKeys, fileLevel: lost.map(() => false) },
      { title: EXPORT_SECTIONS[1], lines: kept, keys: keptKeys, fileLevel: keptFileLevel },
      // Only when something is in it, so that on a file the default path converts,
      // best effort writes the default path's report.
      ...(changed.length > 0 ? [{ title: BEST_EFFORT_SECTION, lines: changed, keys: changedKeys, fileLevel: changedFileLevel }] : [])
    ]
  }
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

// Why an export wrote nothing: the converter's reason for refusing the file (its
// own words, with the file's values in them); a file written that failed the
// converter's own check; or something found that the report has no line for.
export type ExportRefusal = { kind: 'refused', reason: string } | { kind: 'write-check' } | { kind: 'report', reason: string }

export function refusedExportReport (refusal: ExportRefusal, names: { input: string, output: string }): Report {
  let text: string
  switch (refusal.kind) {
    case 'refused': text = capitalise(refusal.reason); break
    case 'write-check': text = 'The converter could not write an OFP file that reads back as this drawing'; break
    case 'report': text = `The converter has no loss report line for something it found (${refusal.reason})`
  }
  return {
    direction: 'export',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [{ title: REFUSED_SECTION, lines: [{ text: `${text}; no OFP file was written` }], keys: [`refused/${refusal.kind}`], fileLevel: [false] }]
  }
}

// The residue entries of the file level: each header entry, and each element of
// the file residue's `elements`. `rebuiltHeader` is the header the rebuild makes
// from core alone, before any entry applies.
export function fileLevelEntries (facts: {
  target: JsonObject
  loaded: JsonObject
  rebuiltHeader: JsonObject
  header: Entries
  elements: readonly JsonObject[]
  listOf: (el: JsonObject) => string | undefined
}): EntryFacts[] {
  const out: EntryFacts[] = []
  for (const pointer of [...Object.keys(facts.header.set), ...facts.header.unset]) {
    out.push({ where: 'header', id: HEADER_ID, path: parsePointer(pointer), original: facts.target, loaded: facts.loaded, rebuilt: facts.rebuiltHeader, file: facts.target, loadedFile: facts.loaded })
  }
  const loadedData = isJsonObject(facts.loaded.data) ? facts.loaded.data : {}
  for (const el of facts.elements) {
    const list = facts.listOf(el)
    const loadedList = list !== undefined && Array.isArray(loadedData[list]) ? loadedData[list] : []
    const loaded = loadedList.find((x): x is JsonObject => isJsonObject(x) && x.id === el.id) ?? el
    out.push({ where: 'file-element', id: String(el.id), list, path: [], original: el, loaded, file: facts.target, loadedFile: facts.loaded })
  }
  return out
}

// The residue entries of elements: each pointer `/<id>/…` of a residue, with the
// element as the original holds it, as loaded, and as the rebuild wrote it.
export function elementEntries (facts: {
  entries: Entries
  original: ById
  loaded: ById
  rebuilt: ById
  file: JsonObject
  loadedFile: JsonObject
  listOf: (el: JsonObject) => string | undefined
  // What an absent key of an element resolves to, as the rebuild resolves it.
  defaultOf?: (el: JsonObject, path: readonly string[]) => Json | undefined
  // The kitchen units core has no worktop over.
  noWorktop?: ReadonlySet<string>
  // Each staircase part's height drift bound.
  heightDrifts?: ReadonlyMap<string, number>
}): EntryFacts[] {
  const out: EntryFacts[] = []
  for (const pointer of [...Object.keys(facts.entries.set), ...facts.entries.unset]) {
    const [id, ...path] = parsePointer(pointer)
    const original = facts.original[id] ?? facts.rebuilt[id] ?? {}
    const defaultOf = facts.defaultOf
    out.push({
      ...(defaultOf !== undefined ? { defaultOf: (p: readonly string[]) => defaultOf(original, p) } : {}),
      where: 'element',
      id,
      list: facts.listOf(original),
      path,
      original,
      loaded: facts.loaded[id] ?? original,
      rebuilt: facts.rebuilt[id],
      file: facts.file,
      loadedFile: facts.loadedFile,
      ...(facts.noWorktop?.has(id) === true ? { noWorktop: true } : {}),
      ...(facts.heightDrifts?.has(id) === true ? { heightDrift: facts.heightDrifts.get(id)! } : {})
    })
  }
  return out
}

// ---- OFP → SimpleDraw -----------------------------------------------------------------

export interface Found {
  key: string
  // The elements the line counts, in the order they are met.
  ids: Ref[]
  // How many the line counts, where that is not its ids: entries of the extension,
  // which are not elements, and places, each listing its walls.
  count?: number
  list?: string
  detail?: string
  // The view a file-level line names.
  view?: string
}

const OFP_LISTS = [...Object.keys(ELEMENT_DEFS), 'levels', 'views']

// An OFP element for the report: its own id, or its place in its list when it has
// no usable one (none, not a string, or empty); either way it sorts by its place.
export function ofpRef (list: string, index: number, id: Json | undefined): Ref {
  const at = OFP_LIST_ORDER.indexOf(list)
  if (at < 0) throw new ReportError(`${list} is not an OFP list`)
  return { id: usableId(id) ? id : `${list}[${index}]`, at: [at, index] }
}

// The canvas properties the header entries guard, as the report names them, in the
// order the report lists them.
const GUARDED_NAMES: Readonly<Record<string, string>> = { name: 'name', description: 'description', units: 'units', width: 'canvas', height: 'canvas' }

const formatNumber = (x: number): string => (Object.is(x, -0) ? '0' : String(x))

// Two strings in Unicode code point order. The names a line lists that are not
// elements (lists, keys) are sorted this way, so the order of the file's keys never
// shows in the report.
export function byCodePoint (a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d !== 0) return d
  }
  return x.length - y.length
}
const sorted = (names: readonly string[]): string[] => [...names].sort(byCodePoint)

function joinWords (words: readonly string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

// The element lines whose wording takes the element's noun.
const NOUN_LINES: Readonly<Record<string, true>> = Object.fromEntries(IMPORT_KINDS.filter(k => (k.one ?? '').includes('{noun}')).map(k => [k.key, true]))

// What the import noted at the file level, as report lines' raw material.
function found (notes: RebuildNotes, asRead: JsonObject): Found[] {
  const out: Found[] = []
  const add = (f: Found): void => { out.push(f) }
  const met = (id: string): Ref => ({ id, at: 'met' })

  if (notes.otherVersion !== undefined) add({ key: 'version', ids: [], detail: notes.otherVersion })
  if (notes.canvas.notABox) add({ key: 'canvas-not-a-box', ids: [], view: notes.canvas.fromView })
  if (notes.canvas.clamped) add({ key: 'canvas-clamped', ids: [] })
  const [dx, dy] = notes.canvas.move
  if (dx !== 0 || dy !== 0) add({ key: 'moved', ids: [], detail: `${formatNumber(dx)}, ${formatNumber(dy)}` })
  // SimpleDraw's feet are feet and inches; it has no decimal feet.
  if (asRead.displayUnits === 'ft') add({ key: 'decimal-feet', ids: [] })

  const metadata: string[] = []
  const unknownProperties: string[] = []
  const extensions: string[] = []
  const canvasProperties: string[] = []
  let canvasId = false
  const notLists: string[] = []
  const views = Array.isArray(asRead.views) ? asRead.views : []
  const canvasView = canvasViewOf(asRead)
  const compasses = Array.isArray(asRead.compasses) ? asRead.compasses : []
  for (const c of notes.notCarried) {
    const t = parsePointer(c.pointer)
    const wrongType = (what: string): void => add({ key: 'file-property-wrong-type', ids: [], detail: what })
    const noLine = (): never => { throw new ReportError(`the report has no line for ${c.pointer} (${c.reason})`) }
    switch (t[0]) {
      case 'metadata':
        if (t.length === 1) wrongType('metadata')
        else if (t[1] === 'name' || t[1] === 'description') wrongType(`metadata.${t[1]}`)
        // North is kept on a compass; with none, it is lost.
        else if (t[1] === 'northAngle') { if (compasses.length === 0) add({ key: 'north-angle', ids: [] }) }
        else metadata.push(t[1])
        break
      case 'displayUnits':
        wrongType('displayUnits')
        break
      case 'views':
        if (t.length === 1) notLists.push('views')
        else if (t.length === 2) {
          const i = Number(t[1])
          const v = views[i]
          add({ key: 'views', ids: [ofpRef('views', i, isJsonObject(v) ? v.id : undefined)] })
        } else if (t[2] === 'id') canvasId = true
        else canvasProperties.push(t[2])
        break
      case 'defaultView': {
        const dv = asRead.defaultView
        if (typeof dv !== 'string') wrongType('defaultView')
        else if (!namesAView(asRead.views, dv)) add({ key: 'default-view-missing', ids: [] })
        else noLine()
        break
      }
      case 'extensions':
        if (t.length === 1) wrongType('extensions')
        else if (t[1] === 'simpledraw') add({ key: 'entries-ignored', ids: [], count: 1 })
        // A namespace that is not one plain name (`x.y`) is quoted, so it cannot be
        // read as two keys.
        else if (!isJsonObject((asRead.extensions as JsonObject)[t[1]])) wrongType(/^[A-Za-z0-9_-]+$/.test(t[1]) ? `extensions.${t[1]}` : `extensions[${JSON.stringify(t[1])}]`)
        else extensions.push(t[1])
        break
      default:
        if (t.length === 1 && OFP_LISTS.includes(t[0])) notLists.push(t[0])
        else if (t.length === 1) unknownProperties.push(t[0])
        else noLine()
    }
  }
  if (notLists.length > 0) add({ key: 'list-not-a-list', ids: sorted(notLists).map(met) })
  if (canvasId || canvasProperties.length > 0) {
    const key = !canvasId ? 'canvas-view-properties' : canvasProperties.length > 0 ? 'canvas-view-id-and-properties' : 'canvas-view-id'
    add({ key, ids: [], view: canvasView?.id as string, detail: sorted(canvasProperties).join(', ') })
  }
  if (metadata.length > 0) add({ key: 'metadata', ids: [], detail: sorted(metadata).join(', ') })
  if (unknownProperties.length > 0) add({ key: 'unknown-properties', ids: [], detail: sorted(unknownProperties).join(', ') })
  if (extensions.length > 0) add({ key: 'file-extensions', ids: [], detail: sorted(extensions).join(', ') })

  for (const r of notes.repairs) add({ key: r.key, ids: r.refs.map(x => ofpRef(x.list, x.index, x.id)), ...(r.list !== undefined ? { list: r.list } : {}), ...(r.detail !== undefined ? { detail: r.detail } : {}) })
  for (const p of notes.problems) add({ key: 'converter-problem', ids: [], detail: p })
  for (const l of notes.lines) add({ key: l.key, ids: [ofpRef(l.list, l.index, l.id)], ...(Object.hasOwn(NOUN_LINES, l.key) ? { list: l.list } : {}), ...(l.detail !== undefined ? { detail: l.detail } : {}), ...(l.count !== undefined ? { count: l.count } : {}) })
  // One line, naming the kinds of element it counts.
  const notConvertedKinds = [...new Set(notes.notConverted.map(n => n.list))].sort((a, b) => OFP_LIST_ORDER.indexOf(a) - OFP_LIST_ORDER.indexOf(b)).map(l => NOUNS[l]?.[1] ?? l).join(', ')
  for (const n of notes.notConverted) add({ key: 'not-converted', ids: [ofpRef(n.list, n.index, n.id)], detail: notConvertedKinds })
  for (const n of notes.rotationsTooLarge) add({ key: 'rotation-too-large', ids: [ofpRef(n.list, n.index, n.id)], list: n.list })
  for (const n of notes.treadsClamped) add({ key: 'stair-treads-clamped', ids: [ofpRef(n.list, n.index, n.id)] })
  for (const n of notes.order) add({ key: 'order', ids: [ofpRef(n.list, n.index, n.id)] })

  // Carriers are OFP elements, named by id.
  if (notes.changed.length > 0) add({ key: 'changed-by-another-tool', ids: notes.changed.map(id => ({ id })) })
  const restored = [...notes.conflicts.map(c => c.other), ...notes.failed.map(f => f.carrier)]
  if (restored.length > 0) add({ key: 'not-restored', ids: restored.map(id => ({ id })) })
  if (notes.sizesFixed.length > 0) add({ key: 'sizes-fixed', ids: notes.sizesFixed.map(id => ({ id })) })

  const stale = new Set(notes.staleGuarded.map(p => {
    const key = parsePointer(p)[0]
    const name = Object.hasOwn(GUARDED_NAMES, key) ? GUARDED_NAMES[key] : undefined
    if (name === undefined) throw new ReportError(`the report has no name for the guarded property ${p}`)
    return name
  }))
  const changed = [...new Set(Object.values(GUARDED_NAMES))].filter(n => stale.has(n))
  if (changed.length > 0) add({ key: changed.length === 1 ? 'header-changed' : 'header-changed-several', ids: [], detail: joinWords(changed) })

  // An entry of `elements` the load drops lost what it was on; any other dropped
  // entry is one SimpleDraw could not use. Their ids are SimpleDraw's.
  const onLoad = notes.dropped.filter(d => d.byLoad)
  const unusableElements = notes.dropped.filter(d => !d.byLoad)
  if (onLoad.length > 0) add({ key: 'residue-elements-dropped', ids: onLoad.map(d => met(d.id ?? `elements[${d.index}]`)) })
  if (notes.keptOnChanged.length > 0) add({ key: 'residue-elements-host-changed', ids: notes.keptOnChanged.map(id => ({ id })) })
  if (unusableElements.length > 0) add({ key: 'residue-elements-unusable', ids: unusableElements.map(d => met(d.id ?? `elements[${d.index}]`)) })
  if (notes.attachmentsRemoved.length > 0) add({ key: 'attachments-dropped', ids: notes.attachmentsRemoved.map(met) })
  if (notes.textsMoved.length > 0) add({ key: 'attachment-dropped-moved', ids: notes.textsMoved.map(id => ({ id })) })
  // A wall's length settings that a dimension another tool added replaced, by wall.
  const replaced = [...new Set(notes.ignored.flatMap(i => (i.replacedOn !== undefined ? [i.replacedOn] : [])))]
  if (replaced.length > 0) add({ key: 'settings-replaced', ids: replaced.map(id => ({ id })) })
  const ignored: (IgnoredEntry | { part: string, reason: string })[] = [...notes.ignored.filter(i => i.replacedOn === undefined), ...notes.ignoredParts]
  if (ignored.length > 0) add({ key: 'entries-ignored', ids: [], count: ignored.length })
  return out
}

function lineOf (kind: ImportKind, f: { ids: string[], count?: number, list?: string, detail?: string, view?: string }): ReportLine {
  const fill = (s: string, n: number): string => {
    const noun = f.list !== undefined && Object.hasOwn(NOUNS, f.list) ? NOUNS[f.list][n === 1 ? 0 : 1] : n === 1 ? 'element' : 'elements'
    // One pass, so a value from the file is never read as a placeholder.
    const values: Record<string, string> = { noun, view: f.view ?? '', detail: f.detail ?? '' }
    return s.replace(/\{(noun|view|detail)\}/g, (_, k: string) => values[k])
  }
  if (kind.line !== undefined) return { text: fill(kind.line, 1) }
  const n = f.count ?? f.ids.length
  const text = fill(counted(n, kind.one!, kind.many!), n)
  return f.ids.length > 0 ? { text, ids: f.ids } : { text }
}

// The report's sections from what was found: one line per kind (and per OFP list
// and detail, for the kinds that name them), in the table's order. Something found
// that the table has no line for is a converter bug, never left out.
export function importSections (all: readonly Found[], order: (refs: Iterable<Ref>) => string[]): Report['sections'] {
  for (const f of all) {
    const kind = IMPORT_KIND.get(f.key)
    if (kind === undefined || kind.section === REFUSED_SECTION) throw new ReportError(`the report has no line for ${f.key}`)
  }
  const sections = new Map<string, { lines: ReportLine[], keys: string[] }>(IMPORT_SECTIONS.map(s => [s, { lines: [], keys: [] }]))
  const push = (kind: ImportKind, line: ReportLine): void => {
    const s = sections.get(kind.section)!
    s.lines.push(line)
    s.keys.push(kind.key)
  }
  for (const kind of IMPORT_KINDS) {
    if (kind.section === REFUSED_SECTION) continue
    const mine = all.filter(f => f.key === kind.key)
    if (mine.length === 0) continue
    if (kind.line !== undefined) {
      for (const f of mine) push(kind, lineOf(kind, { ...f, ids: f.ids.map(r => r.id) }))
      continue
    }
    const groups = new Map<string, { ids: Ref[], count: number, list?: string, detail?: string }>()
    for (const f of mine) {
      const g = `${f.list ?? ''}\u0000${f.detail ?? ''}`
      const at = groups.get(g) ?? { ids: [], count: 0, list: f.list, detail: f.detail }
      at.ids.push(...f.ids)
      at.count += f.count ?? f.ids.length
      groups.set(g, at)
    }
    const listRank = (l: string | undefined): number => (l === undefined ? -1 : OFP_LIST_ORDER.indexOf(l))
    for (const g of [...groups.values()].sort((a, b) => listRank(a.list) - listRank(b.list))) {
      const ids = order(g.ids)
      push(kind, lineOf(kind, { ids, count: g.count, list: g.list, detail: g.detail }))
    }
  }
  return IMPORT_SECTIONS.map(title => ({ title, ...sections.get(title)! }))
}

export const canvasFromViewLine = (view: string): string => `Canvas taken from the file's ${view} view`

// Throws ReportError for a note the report has no line for.
export function importReport (notes: RebuildNotes, asRead: JsonObject, names: { input: string, output: string }): Report {
  return {
    direction: 'import',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: notes.canvas.fromView !== undefined ? [canvasFromViewLine(notes.canvas.fromView)] : [],
    sections: importSections(found(notes, asRead), sortBy(ranks(asRead, OFP_LIST_ORDER)))
  }
}

// Why an import wrote nothing: a refusal OFP's reader rules require, a file the
// converter wrote that SimpleDraw would not load, something found that the report
// has no line for, or a value the arithmetic cannot carry.
export type ImportRefusal = Refusal | { kind: 'converter-bug', reason: string } | { kind: 'report', reason: string } | { kind: 'value', reason: string } | { kind: 'unsettled', reason: string }

export function refusedImportReport (refusal: ImportRefusal, names: { input: string, output: string }): Report {
  let text: string
  switch (refusal.kind) {
    case 'not-json': text = IMPORT_KIND.get('refused/not-json')!.line!; break
    case 'not-an-object': text = IMPORT_KIND.get('refused/not-an-object')!.line!.replace('{detail}', refusal.is); break
    case 'no-version': text = IMPORT_KIND.get('refused/no-version')!.line!; break
    case 'too-large': text = IMPORT_KIND.get('refused/too-large')!.line!.replace('{detail}', tooLarge(refusal.count)); break
    case 'too-many-points': text = IMPORT_KIND.get('refused/too-large')!.line!.replace('{detail}', tooManyPoints(refusal.what, refusal.count)); break
    case 'converter-bug': text = `The converter could not write a file SimpleDraw would load (${refusal.reason}); no SimpleDraw file was written`; break
    case 'report': text = `The converter has no loss report line for something it found (${refusal.reason}); no SimpleDraw file was written`; break
    case 'value': text = `The file holds a value the converter cannot carry (${refusal.reason}); no SimpleDraw file was written`; break
    case 'unsettled': text = `The converter could not finish repairing the file (${refusal.reason}); no SimpleDraw file was written`
  }
  return {
    direction: 'import',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [{ title: REFUSED_SECTION, lines: [{ text }], keys: [`refused/${refusal.kind}`] }]
  }
}
