// Building the loss report from what a conversion found. For an export: the
// elements the load drops, the kinds the forward rules counted, and the
// cross-check of every residue entry against the declarations. For an import:
// what the read, the repairs, the rebuild and the canvas noted, each mapped to its
// kind. See DESIGN-NOTES.md, "The loss report".

import { ELEMENT_DEFS } from '../../ofp/checks.ts'
import { isJsonObject, type JsonObject } from '../../util/json.ts'
import { parsePointer } from '../../util/pointer.ts'
import type { Entries } from '../../util/diff.ts'
import type { IgnoredEntry } from '../file-residue.ts'
import type { RebuildNotes } from '../import/rebuild.ts'
import type { Refusal } from '../import/read.ts'
import { ELEMENT_ARRAYS, type Removed } from '../load.ts'
import type { ById } from '../residue.ts'
import { CANVAS_VIEW_ID } from '../sections/envelope.ts'
import { DECLARATIONS, type Declaration, type EntryFacts } from './declarations.ts'
import { EXPORT_SECTIONS, IMPORT_SECTIONS, REFUSED_SECTION, baseName, counted, type Report, type ReportLine } from './format.ts'
import { CATCH_ALL, HEADER_ID, KEPT_KINDS, LOST_ATTACHMENTS, LOST_DROPPED } from './kinds-export.ts'
import { IMPORT_KIND, IMPORT_KINDS, NOUNS, type ImportKind } from './kinds-import.ts'

// The kinds the forward rules counted: kind → SimpleDraw ids.
export type Listed = Map<string, Set<string>>

// ---- Source order ---------------------------------------------------------------------

// Where each id sits in the source file: the place of its array among the
// file's keys, then its index. An element with no id is placed by its
// `<list>[<index>]`.
function ranks (file: JsonObject, arrays: readonly string[]): Map<string, [number, number]> {
  const rank = new Map<string, [number, number]>()
  Object.keys(file).filter(k => arrays.includes(k)).forEach((list, a) => {
    const arr = file[list]
    if (!Array.isArray(arr)) return
    arr.forEach((el, i) => {
      const id = isJsonObject(el) && typeof el.id === 'string' ? el.id : `${list}[${i}]`
      if (!rank.has(id)) rank.set(id, [a, i])
    })
  })
  return rank
}

// Sorts ids into source order, stably; ids the file's arrays do not place (the
// header, the names of lists) keep their order, before the rest.
function sortBy (rank: ReadonlyMap<string, [number, number]>): (ids: Iterable<string>) => string[] {
  return ids => [...ids].sort((x, y) => {
    const a = rank.get(x) ?? [-1, -1]
    const b = rank.get(y) ?? [-1, -1]
    return a[0] - b[0] || a[1] - b[1]
  })
}

// ---- SimpleDraw → OFP -----------------------------------------------------------------

export interface ExportFacts {
  // The input as read, before the load: its `data` gives the source order.
  original: JsonObject
  removed: readonly Removed[]
  attachmentsRemoved: readonly string[]
  listed: Listed
  // Chairs drawn with each table the chairs kind counted.
  chairs?: ReadonlyMap<string, number>
  entries: readonly EntryFacts[]
}

// The ids the cross-check puts under the catch-all: those with a residue entry no
// row declares, or whose rows name only kinds that did not count them.
export function crossCheck (entries: readonly EntryFacts[], listed: Listed, declarations: readonly Declaration[] = DECLARATIONS): Set<string> {
  const out = new Set<string>()
  for (const e of entries) {
    const excused = declarations.some(d => {
      const v = d.declare(e)
      if (v === undefined) return false
      return 'notListed' in v || (listed.get(v.kind)?.has(e.id) ?? false)
    })
    if (!excused) out.add(e.id)
  }
  return out
}

export function exportReport (facts: ExportFacts, names: { input: string, output: string }, declarations: readonly Declaration[] = DECLARATIONS): Report {
  const data = isJsonObject(facts.original.data) ? facts.original.data : {}
  const sorted = sortBy(ranks(data, ELEMENT_ARRAYS))
  const order = (ids: Iterable<string>): string[] => sorted(new Set(ids))
  const lost: ReportLine[] = []
  if (facts.removed.length > 0) {
    const ids = order(facts.removed.map(r => r.id))
    lost.push({ text: counted(ids.length, LOST_DROPPED.one, LOST_DROPPED.many), ids })
  }
  if (facts.attachmentsRemoved.length > 0) {
    const ids = order(facts.attachmentsRemoved)
    lost.push({ text: counted(ids.length, LOST_ATTACHMENTS.one, LOST_ATTACHMENTS.many), ids })
  }

  const catchAll = crossCheck(facts.entries, facts.listed, declarations)
  const kept: ReportLine[] = []
  for (const k of KEPT_KINDS) {
    const counted_ = k.key === CATCH_ALL ? catchAll : facts.listed.get(k.key) ?? new Set<string>()
    let ids = order(counted_)
    let suffix = ''
    if (k.key === '3D detail' && ids.includes(HEADER_ID)) {
      ids = ids.filter(id => id !== HEADER_ID)
      if (ids.length === 0) {
        kept.push({ text: 'The drawing\'s floor colour (3D detail)' })
        continue
      }
      suffix = ' and the floor colour'
    }
    if (ids.length === 0) continue
    if (k.key === 'chairs') {
      const m = ids.reduce((sum, id) => sum + (facts.chairs?.get(id) ?? 0), 0)
      suffix = ` (${counted(m, 'chair', 'chairs')})`
    }
    kept.push({ text: counted(ids.length, k.one, k.many) + suffix, ids })
  }
  return {
    direction: 'export',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [{ title: EXPORT_SECTIONS[0], lines: lost }, { title: EXPORT_SECTIONS[1], lines: kept }]
  }
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

export function refusedExportReport (reason: string, names: { input: string, output: string }): Report {
  return {
    direction: 'export',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [{ title: REFUSED_SECTION, lines: [{ text: `${capitalise(reason)}; no OFP file was written` }] }]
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
    out.push({ where: 'header', id: HEADER_ID, path: parsePointer(pointer), original: facts.target, loaded: facts.loaded, rebuilt: facts.rebuiltHeader, file: facts.target })
  }
  const loadedData = isJsonObject(facts.loaded.data) ? facts.loaded.data : {}
  for (const el of facts.elements) {
    const list = facts.listOf(el)
    const loadedList = list !== undefined && Array.isArray(loadedData[list]) ? loadedData[list] : []
    const loaded = loadedList.find((x): x is JsonObject => isJsonObject(x) && x.id === el.id) ?? el
    out.push({ where: 'file-element', id: String(el.id), list, path: [], original: el, loaded, file: facts.target })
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
  listOf: (el: JsonObject) => string | undefined
}): EntryFacts[] {
  const out: EntryFacts[] = []
  for (const pointer of [...Object.keys(facts.entries.set), ...facts.entries.unset]) {
    const [id, ...path] = parsePointer(pointer)
    const original = facts.original[id] ?? facts.rebuilt[id] ?? {}
    out.push({
      where: 'element',
      id,
      list: facts.listOf(original),
      path,
      original,
      loaded: facts.loaded[id] ?? original,
      rebuilt: facts.rebuilt[id],
      file: facts.file
    })
  }
  return out
}

// ---- OFP → SimpleDraw -----------------------------------------------------------------

interface Found {
  key: string
  // OFP ids, or `<list>[<index>]`, in the order they are met.
  ids: string[]
  // A count with no ids (entries of the extension, which are not elements).
  count?: number
  list?: string
  detail?: string
}

const OFP_LISTS = [...Object.keys(ELEMENT_DEFS), 'levels', 'views']

// An OFP element's id for the report: its own, or its place in its list when it
// has no usable one.
export const ofpId = (list: string, index: number, id: string | undefined): string => id ?? `${list}[${index}]`

// The canvas properties the header entries guard, as the report names them.
const GUARDED_NAMES: Readonly<Record<string, string>> = { name: 'name', description: 'description', units: 'units', width: 'canvas', height: 'canvas' }

const formatNumber = (x: number): string => (Object.is(x, -0) ? '0' : String(x))

function joinWords (words: readonly string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

// What the import noted at the file level, as report lines' raw material.
function found (notes: RebuildNotes, asRead: JsonObject): Found[] {
  const out: Found[] = []
  const add = (f: Found): void => { out.push(f) }

  if (notes.otherVersion !== undefined) add({ key: 'version', ids: [], detail: notes.otherVersion })
  if (notes.canvas.notABox) add({ key: 'canvas-not-a-box', ids: [] })
  if (notes.canvas.clamped) add({ key: 'canvas-clamped', ids: [] })
  const [dx, dy] = notes.canvas.move
  if (dx !== 0 || dy !== 0) add({ key: 'moved', ids: [], detail: `${formatNumber(dx)}, ${formatNumber(dy)}` })

  const metadata: string[] = []
  const unknownProperties: string[] = []
  const extensions: string[] = []
  const canvasProperties: string[] = []
  const views = Array.isArray(asRead.views) ? asRead.views : []
  const compasses = Array.isArray(asRead.compasses) ? asRead.compasses : []
  for (const c of notes.notCarried) {
    const t = parsePointer(c.pointer)
    const wrongType = (what: string): void => add({ key: 'file-property-wrong-type', ids: [], detail: what })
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
        if (t.length === 1) add({ key: 'list-not-a-list', ids: ['views'] })
        else if (t.length === 2) {
          const i = Number(t[1])
          const v = views[i]
          add({ key: 'views', ids: [ofpId('views', i, isJsonObject(v) && typeof v.id === 'string' ? v.id : undefined)] })
        } else canvasProperties.push(t[2])
        break
      case 'defaultView': {
        const dv = asRead.defaultView
        if (typeof dv !== 'string') wrongType('defaultView')
        else if (!views.some(v => isJsonObject(v) && v.id === dv)) add({ key: 'default-view-missing', ids: [] })
        // Another view as the default is lost too: SimpleDraw opens on its canvas.
        else if (dv !== CANVAS_VIEW_ID) add({ key: 'default-view', ids: [], detail: dv })
        break
      }
      case 'extensions':
        if (t.length === 1) wrongType('extensions')
        else if (t[1] === 'simpledraw') add({ key: 'entries-ignored', ids: [], count: 1 })
        else extensions.push(t[1])
        break
      default:
        if (t.length === 1 && OFP_LISTS.includes(t[0])) add({ key: 'list-not-a-list', ids: [t[0]] })
        else if (t.length === 1) unknownProperties.push(t[0])
        else throw new Error(`the report has no line for ${c.pointer} (${c.reason})`)
    }
  }
  if (canvasProperties.length > 0) add({ key: 'canvas-view-properties', ids: [], detail: canvasProperties.join(', ') })
  if (metadata.length > 0) add({ key: 'metadata', ids: [], detail: metadata.join(', ') })
  if (unknownProperties.length > 0) add({ key: 'unknown-properties', ids: [], detail: unknownProperties.join(', ') })
  if (extensions.length > 0) add({ key: 'file-extensions', ids: [], detail: extensions.join(', ') })

  for (const n of notes.notConverted) add({ key: 'not-converted', ids: [ofpId(n.list, n.index, n.id)] })

  const restored = [...notes.conflicts.map(c => c.other), ...notes.failed.map(f => f.carrier)]
  if (restored.length > 0) add({ key: 'not-restored', ids: restored })

  const changed = [...new Set(notes.staleGuarded.map(p => GUARDED_NAMES[parsePointer(p)[0]]).filter(Boolean))]
  if (changed.length > 0) add({ key: changed.length === 1 ? 'header-changed' : 'header-changed-several', ids: [], detail: joinWords(changed) })

  // An entry of `elements` the load drops lost what it was on; any other dropped
  // entry is extension data SimpleDraw could not use.
  const onLoad = notes.dropped.filter(d => d.reason.startsWith('SimpleDraw would drop it on loading') && d.id !== undefined)
  if (onLoad.length > 0) add({ key: 'residue-elements-dropped', ids: onLoad.map(d => d.id!) })
  if (notes.attachmentsRemoved.length > 0) add({ key: 'attachments-dropped', ids: [...notes.attachmentsRemoved] })
  const ignored: (IgnoredEntry | { part: string, reason: string })[] = [...notes.ignored, ...notes.ignoredParts]
  const unusable = ignored.length + notes.dropped.length - onLoad.length
  if (unusable > 0) add({ key: 'entries-ignored', ids: [], count: unusable })
  return out
}

function lineOf (kind: ImportKind, f: { ids: string[], count?: number, list?: string, detail?: string }): ReportLine {
  const fill = (s: string, n: number): string => {
    const noun = f.list !== undefined && Object.hasOwn(NOUNS, f.list) ? NOUNS[f.list][n === 1 ? 0 : 1] : n === 1 ? 'element' : 'elements'
    return s.replaceAll('{noun}', noun).replaceAll('{detail}', f.detail ?? '')
  }
  if (kind.line !== undefined) return { text: fill(kind.line, 1) }
  const n = f.count ?? f.ids.length
  const text = fill(counted(n, kind.one!, kind.many!), n)
  return f.ids.length > 0 ? { text, ids: f.ids } : { text }
}

// The report's sections from what was found: one line per kind (and per OFP list
// and detail, for the kinds that name them), in the table's order.
function importSections (all: readonly Found[], order: (ids: Iterable<string>) => string[]): Report['sections'] {
  const sections = new Map<string, ReportLine[]>(IMPORT_SECTIONS.map(s => [s, []]))
  for (const kind of IMPORT_KINDS) {
    if (kind.section === REFUSED_SECTION) continue
    const mine = all.filter(f => f.key === kind.key)
    if (mine.length === 0) continue
    if (kind.line !== undefined) {
      for (const f of mine) sections.get(kind.section)!.push(lineOf(kind, f))
      continue
    }
    const groups = new Map<string, { ids: string[], count: number, list?: string, detail?: string }>()
    for (const f of mine) {
      const g = `${f.list ?? ''}\u0000${f.detail ?? ''}`
      const at = groups.get(g) ?? { ids: [], count: 0, list: f.list, detail: f.detail }
      at.ids.push(...f.ids)
      at.count += f.count ?? f.ids.length
      groups.set(g, at)
    }
    const listRank = (l: string | undefined): number => (l === undefined ? -1 : OFP_LISTS.indexOf(l))
    for (const g of [...groups.values()].sort((a, b) => listRank(a.list) - listRank(b.list))) {
      const ids = order(g.ids)
      sections.get(kind.section)!.push(lineOf(kind, { ids, count: g.ids.length > 0 ? ids.length : g.count, list: g.list, detail: g.detail }))
    }
  }
  return IMPORT_SECTIONS.map(title => ({ title, lines: sections.get(title)! }))
}

export const CANVAS_FROM_VIEW = `Canvas taken from the file's ${CANVAS_VIEW_ID} view`

export function importReport (notes: RebuildNotes, asRead: JsonObject, names: { input: string, output: string }): Report {
  // OFP ids sort by the file's own list order; the SimpleDraw ids of the
  // extension's elements keep the order they were met in.
  const order = sortBy(ranks(asRead, OFP_LISTS))
  return {
    direction: 'import',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: notes.canvas.fromView ? [CANVAS_FROM_VIEW] : [],
    sections: importSections(found(notes, asRead), order)
  }
}

export function refusedImportReport (refusal: Refusal | { kind: 'converter-bug', reason: string }, names: { input: string, output: string }): Report {
  let text: string
  switch (refusal.kind) {
    case 'not-json': text = IMPORT_KIND.get('refused/not-json')!.line!; break
    case 'not-an-object': text = IMPORT_KIND.get('refused/not-an-object')!.line!.replace('{detail}', refusal.is); break
    case 'no-version': text = IMPORT_KIND.get('refused/no-version')!.line!; break
    case 'converter-bug': text = `The converter could not write a file SimpleDraw would load (${refusal.reason}); no SimpleDraw file was written`
  }
  return {
    direction: 'import',
    input: baseName(names.input),
    output: baseName(names.output),
    opening: [],
    sections: [{ title: REFUSED_SECTION, lines: [{ text }] }]
  }
}
