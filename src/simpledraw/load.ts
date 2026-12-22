// Reading a SimpleDraw file as the app loads it: the text parsed, the file refused
// where the app would refuse it, then the format's migrations and the load's
// silent repairs applied to a copy. Forward rules read that copy (the load view);
// the residue is taken against the original, less what the load removes. See
// DESIGN-NOTES.md, "Reading a SimpleDraw file".

import { boundedList } from '../util/bounded.ts'
import { hasLoneSurrogate } from '../util/jcs.ts'
import { NotJsonError, clone, isJsonObject, isTruthy, type Json, type JsonObject } from '../util/json.ts'
import { formatPointer } from '../util/pointer.ts'
import { CSS_COLOURS } from './css-colours.ts'
import { MAX_ELEMENTS, TOO_DEEP, elementCount, tooDeep, tooLarge } from './limits.ts'

// The element arrays of `data`, in the order the format lists them.
export const ELEMENT_ARRAYS = ['points', 'lines', 'curves', 'lineItems', 'items', 'texts', 'ellipses'] as const
export type ElementArray = typeof ELEMENT_ARRAYS[number]
const ARRAY_SET = new Set<string>(ELEMENT_ARRAYS)
export const isElementArray = (k: string): k is ElementArray => ARRAY_SET.has(k)

// The array each element `type` belongs in.
export const ARRAY_OF_TYPE: Readonly<Record<string, ElementArray>> = {
  point: 'points',
  line: 'lines',
  curve: 'curves',
  lineItem: 'lineItems',
  item: 'items',
  text: 'texts',
  ellipse: 'ellipses'
}
const TYPE_OF_ARRAY = Object.fromEntries(Object.entries(ARRAY_OF_TYPE).map(([t, a]) => [a, t])) as Readonly<Record<ElementArray, string>>

// The format version this reader is written for. The load reads a `formatVersion`
// that is not a non-negative integer as 0, and runs no migration for one above this.
export const CURRENT_FORMAT_VERSION = 4

// The version the load migrates from: the declared one when it is a non-negative
// integer, else 0 (absent, null, a string, a fraction or a negative number).
export const loadedFormatVersion = (v: Json | undefined): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0

// A canvas width or height as the load compares it: JavaScript's conversion to a
// number, since the load tests neither's type. The string "100" passes as 100;
// null, "" and "abc" fail.
export const canvasNumber = (v: Json): number => Number(v)

// The canvas size limits: a width or height at or below 0, or above this, makes
// the load fail.
export const MAX_CANVAS = 5000

// SimpleDraw's id characters.
export const ID_CHARACTERS = /^[A-Za-z0-9_-]+$/

// A SimpleDraw file the converter does not convert, with the reasons. The message names
// only the first few, each cut short, so that it does not grow with the file.
export class RefusedError extends Error {
  readonly reasons: string[]
  constructor (message: string, reasons: string[]) {
    super(`${message}: ${boundedList(reasons)}`)
    this.reasons = reasons
  }
}

// SimpleDraw itself would refuse the file.
export class LoadRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('SimpleDraw would not load this file', reasons) }
}

// The file holds more elements than the converter reads, or its OFP file would.
export class SizeRefusedError extends RefusedError {
  constructor (count: number, what?: string) { super('the drawing is too large for this version of the converter', [tooLarge(count, what)]) }
}

// The file's ids cannot key a residue.
export class IdRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('the file\'s ids cannot be converted', reasons) }
}

// An element's `type` is not the one its array holds, so the file and the
// converter's rebuild would put it in different arrays.
export class TypeRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('the file\'s element types cannot be converted', reasons) }
}

// The file holds a value the converter cannot carry: a key that cannot be written
// as a property, a number JSON cannot hold, a string that is not well-formed
// Unicode, values nested too deeply to read, or a canvas too small to write.
export class ValueRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('the file holds values the converter cannot carry', reasons) }
}

const BOM = '﻿'

// The text as JSON. One leading byte order mark is ignored (RFC 8259 lets a
// parser do so, and editors write one); anywhere else it is not JSON. The parser's
// own message is not kept: it quotes the input, and its wording is the runtime's.
export function parseSimpleDraw (text: string): Json {
  const body = text.startsWith(BOM) ? text.slice(1) : text
  try {
    return JSON.parse(body) as Json
  } catch {
    throw new LoadRefusedError(['the text is not JSON'])
  }
}

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isString = (v: Json | undefined): v is string => typeof v === 'string'

// Why the app would refuse this one element of `list`, or undefined. Values are
// required to be JSON numbers where the format names a number: a string or null
// in their place is read as missing.
export function elementRefusal (list: string, el: Json): string | undefined {
  if (!isJsonObject(el)) return 'is not an object'
  const id = el.id
  switch (list) {
    case 'points':
      if (!isString(id)) return 'a point has no id'
      if (!id.startsWith('p-') && !id.startsWith('point-')) return `point ${id}'s id does not start "p-" or "point-"`
      if (!isNumber(el.x) || !isNumber(el.y)) return `point ${id} has no x or y`
      return undefined
    case 'lines':
      return isString(id) ? undefined : 'a line has no id'
    case 'lineItems':
      if (!isString(id)) return 'a door or window has no id'
      return isString(el.line) ? undefined : `door or window ${id} has no line`
    case 'texts':
      if (!isString(id)) return 'a text has no id'
      if (!id.startsWith('t-')) return `text ${id}'s id does not start "t-"`
      if (!isNumber(el.x) || !isNumber(el.y) || !isNumber(el.fontSize)) return `text ${id} has no x, y or fontSize`
      return undefined
    case 'ellipses':
      if (!isString(id)) return 'an ellipse has no id'
      if (!isNumber(el.x) || !isNumber(el.y)) return `ellipse ${id} has no x or y`
      if (!isNumber(el.radiusX) || !isNumber(el.radiusY) || el.radiusX <= 0 || el.radiusY <= 0) return `ellipse ${id} has a radius of 0 or less`
      return undefined
    default:
      return undefined
  }
}

// Why the app would refuse the file's top level, or undefined: no `data`, or a
// canvas size out of range. An absent width or height loads as 10.
export function headerRefusal (file: Json): string | undefined {
  if (!isJsonObject(file)) return 'the file is not a JSON object'
  if (!isJsonObject(file.data)) return 'the file has no data'
  for (const k of ['width', 'height']) {
    if (!Object.hasOwn(file, k)) continue
    const v = file[k]
    const n = canvasNumber(v)
    if (!(n > 0 && n <= MAX_CANVAS)) return `${k} ${JSON.stringify(v)} is not in (0, ${MAX_CANVAS}]`
  }
  return undefined
}

// Every reason the app would refuse the file (the format's list of load failures). An
// element array that is not an array is refused too: the app reads it as one.
export function refusals (file: Json): string[] {
  const header = headerRefusal(file)
  if (header !== undefined) return [header]
  const data = (file as JsonObject).data as JsonObject
  const out: string[] = []
  for (const list of ELEMENT_ARRAYS) {
    if (!Object.hasOwn(data, list)) continue
    const arr = data[list]
    if (!Array.isArray(arr)) { out.push(`data.${list} is not an array`); continue }
    arr.forEach((el, i) => {
      const r = elementRefusal(list, el)
      if (r !== undefined) out.push(`${list}[${i}]: ${r}`)
    })
  }
  return out
}

// Ids the converter cannot key a residue by: an element with no id, an id with a
// character outside SimpleDraw's set, and an id used twice (the format has one id
// space across every array). The app loads such files; the converter refuses them,
// naming the ids, because an id is both the OFP id and the residue's pointer key.
export function idProblems (file: JsonObject): string[] {
  const data = file.data as JsonObject
  const seen = new Map<string, string>()
  const out: string[] = []
  for (const list of ELEMENT_ARRAYS) {
    const arr = data[list]
    if (!Array.isArray(arr)) continue
    arr.forEach((el, i) => {
      const id = isJsonObject(el) ? el.id : undefined
      if (!isString(id)) { out.push(`${list}[${i}] has no id`); return }
      if (!ID_CHARACTERS.test(id)) out.push(`"${id}" has a character outside A-Z a-z 0-9 _ -`)
      const first = seen.get(id)
      if (first !== undefined) out.push(`${id} is used twice (${first} and ${list}[${i}])`)
      else seen.set(id, `${list}[${i}]`)
    })
  }
  return out
}

// Values the converter cannot carry, each named by its JSON pointer: a key
// `__proto__` (no entry can write it as a property), a number that is not finite
// (JSON.parse reads 1e400 as Infinity, which JSON cannot write back), and a key or
// string holding a lone surrogate (RFC 8785, which the comparison uses, has no
// form for it).
export function valueProblems (file: Json): string[] {
  const out: string[] = []
  const walk = (v: Json, at: string[]): void => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) out.push(`${formatPointer(at)} is ${v}, which JSON cannot hold`)
    } else if (typeof v === 'string') {
      if (hasLoneSurrogate(v)) out.push(`${formatPointer(at)} holds a lone surrogate`)
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, [...at, String(i)]))
    } else if (isJsonObject(v)) {
      for (const k of Object.keys(v)) {
        if (k === '__proto__') out.push(`${formatPointer([...at, k])} is a key the converter cannot write`)
        else if (hasLoneSurrogate(k)) out.push(`a key under ${JSON.stringify(formatPointer(at))} holds a lone surrogate`)
        else walk(v[k], [...at, k])
      }
    }
  }
  walk(file, [])
  return out
}

// Elements whose `type` is not the one their array holds, or that have none. The
// export classifies an element by its array and the import places it by its
// `type`, so the two must agree.
export function typeProblems (file: JsonObject): string[] {
  const data = file.data as JsonObject
  const out: string[] = []
  for (const list of ELEMENT_ARRAYS) {
    const arr = data[list]
    if (!Array.isArray(arr)) continue
    const want = TYPE_OF_ARRAY[list]
    arr.forEach((el, i) => {
      if (!isJsonObject(el) || el.type === want) return
      const which = isString(el.id) ? el.id : `${list}[${i}]`
      out.push(Object.hasOwn(el, 'type') ? `${which} has type ${JSON.stringify(el.type)}, not "${want}"` : `${which} has no type`)
    })
  }
  return out
}

// ---- The load view --------------------------------------------------------------

export interface Removed {
  list: ElementArray
  index: number
  id: string
  // Why the load removes it.
  reason: 'draft' | 'delete' | 'missing point' | 'missing line' | 'line dropped' | 'too few points' | 'unused point of a dropped element'
}

// The two repairs that decide which elements the app shows: a draft point kept for
// a committed line, and a curve's knots.
export const UNDRAFT_REPAIR = 'a draft point a line uses, kept and no longer a draft'
export const KNOT_REPAIR = 'missing or repeated points removed'

export interface Repair {
  // The element changed, and what the load did to it.
  id: string
  what: string
}

export interface LoadView {
  // The file as the app holds it once loaded.
  view: JsonObject
  // The original, less the elements, text attachments and points of curves the load
  // removes: what an exact round trip gives back.
  target: JsonObject
  // Elements the load removes, in source order (arrays as the format lists them).
  removed: Removed[]
  // Texts whose attachment the load removes, because a target or a dependency is
  // not an item.
  attachmentsRemoved: string[]
  // Everything else the load changed silently, element by element.
  repairs: Repair[]
  // The migration steps that ran, by the version they lead to; "always" for the
  // two that run on every load.
  migrations: string[]
}

const DOOR_KINDS: Readonly<Record<string, readonly [number, number] | undefined>> = {
  hinged: [1, 2],
  opening: undefined,
  arch: undefined,
  pocket: [1, 2],
  slidingFront: [1, 2],
  slidingInOpening: [2, 3],
  bifold: [2, 8],
  verticalSliding: undefined
}
const DOOR_VALUES: Readonly<Record<string, readonly Json[]>> = {
  doorKind: Object.keys(DOOR_KINDS),
  hinge: ['left', 'right'],
  opening: ['inward', 'outward'],
  glazed: [true, false],
  arrows: [true, false]
}

// Heights above this (m) are out of range on load.
const MAX_HEIGHT = 1000
// Counts with a range, by item type and key.
const COUNT_RANGES: Readonly<Record<string, Readonly<Record<string, readonly [number, number]>>>> = {
  shelves: { boards: [2, 20] },
  sideTable: { drawers: [1, 6] },
  drawers: { drawers: [1, 8] }
}
const HEIGHT_KEYS = ['height', 'base']
// Whether the load keeps a 3D height, an item's or the drawing style's.
export const isLoadableHeight = (v: Json | undefined): v is number => isNumber(v) && v <= MAX_HEIGHT
const STYLE_HEIGHTS = ['counterHeight', 'wallCabinetBase', 'wallCabinetHeight']
const STYLE_COLOURS = ['carcassColor', 'cabinetDoorColor', 'handleColor', 'worktopColor', 'sanitarywareColor', 'floorColor', 'doorLeafColor', 'windowColor']

const HEX_COLOUR = /^#[0-9A-Fa-f]{3,8}$/

export const isLoadableColour = (v: Json | undefined): boolean =>
  typeof v === 'string' && (HEX_COLOUR.test(v) || Object.hasOwn(CSS_COLOURS, v.toLowerCase()))

const TRACKS = ['Primary', 'Secondary', 'Tertiary'] as const

// Parsed data given as the input, copied; what JSON cannot hold refuses the file.
function copyOf (input: Json): Json {
  try {
    return clone(input)
  } catch (e) {
    if (e instanceof NotJsonError) throw new ValueRefusedError([e.message])
    throw e
  }
}

// Reads the file as the app loads it. Throws RefusedError for a file the app
// refuses, and for one the converter cannot carry: a value with no JSON or
// canonical form, ids that cannot key a
// residue, or an element whose type is not its array's. Types are checked on
// the target, so an element the load removes is never refused for its type.
export function loadSimpleDraw (input: string | Json): LoadView {
  const given = typeof input === 'string' ? parseSimpleDraw(input) : input
  if (tooDeep(given)) throw new ValueRefusedError([TOO_DEEP])
  const original = typeof input === 'string' ? given : copyOf(given)
  const count = isJsonObject(original) ? elementCount(original.data) : 0
  if (count > MAX_ELEMENTS) throw new SizeRefusedError(count)
  const refused = refusals(original)
  if (refused.length > 0) throw new LoadRefusedError(refused)
  const file = original as JsonObject
  const values = valueProblems(file)
  if (values.length > 0) throw new ValueRefusedError(values)
  const ids = idProblems(file)
  if (ids.length > 0) throw new IdRefusedError(ids)
  const lv = loadView(file)
  const types = typeProblems(lv.target)
  if (types.length > 0) throw new TypeRefusedError(types)
  return lv
}

// The load view of a file that passes `refusals` and `idProblems`.
export function loadView (file: JsonObject): LoadView {
  const view = clone(file)
  const target = clone(file)
  const data = view.data as JsonObject
  const removed: Removed[] = []
  const repairs: Repair[] = []
  const attachmentsRemoved: string[] = []
  const migrations = migrate(view, repairs)

  const arr = (list: ElementArray): JsonObject[] => (Array.isArray(data[list]) ? data[list] as JsonObject[] : [])
  const gone = new Set<string>()
  const remove = (list: ElementArray, el: JsonObject, reason: Removed['reason']): void => {
    const id = el.id as string
    if (gone.has(id)) return
    gone.add(id)
    removed.push({ list, index: arr(list).indexOf(el), id, reason })
  }

  // Draft and deleted elements. A draft point a committed line still uses is kept,
  // and is no longer a draft.
  const committedEnds = new Set<string>()
  for (const l of arr('lines')) {
    if (l.draft === true || l.delete === true) continue
    for (const k of ['start', 'end']) if (isString(l[k])) committedEnds.add(l[k] as string)
  }
  for (const list of ELEMENT_ARRAYS) {
    for (const el of arr(list)) {
      if (el.delete === true) remove(list, el, 'delete')
      else if (el.draft === true) {
        if (list === 'points' && committedEnds.has(el.id as string)) {
          el.draft = false
          repairs.push({ id: el.id as string, what: UNDRAFT_REPAIR })
        } else remove(list, el, 'draft')
      }
    }
  }
  const live = (list: ElementArray): JsonObject[] => arr(list).filter(el => !gone.has(el.id as string))
  const pointIds = new Set(live('points').map(p => p.id as string))

  // Lines whose points are missing, and the doors and windows on missing lines.
  const droppedOwners: JsonObject[] = []
  for (const l of live('lines')) {
    if (!isString(l.start) || !isString(l.end) || !pointIds.has(l.start) || !pointIds.has(l.end)) {
      remove('lines', l, 'missing point')
      droppedOwners.push(l)
    }
  }
  const lineIds = new Set(live('lines').map(l => l.id as string))
  for (const li of live('lineItems')) {
    if (!lineIds.has(li.line as string)) remove('lineItems', li, arr('lines').some(l => l.id === li.line) ? 'line dropped' : 'missing line')
  }

  // Curves: missing knots removed, repeated neighbours collapsed, fewer than 2 dropped.
  for (const c of live('curves')) {
    const knots = Array.isArray(c.points) ? c.points : []
    const kept: Json[] = []
    for (const k of knots) {
      if (!isString(k) || !pointIds.has(k)) continue
      if (kept.length > 0 && kept[kept.length - 1] === k) continue
      kept.push(k)
    }
    if (kept.length < 2) {
      remove('curves', c, 'too few points')
      droppedOwners.push(c)
    } else if (kept.length !== knots.length) {
      c.points = kept
      repairs.push({ id: c.id as string, what: KNOT_REPAIR })
    }
  }

  // A point a dropped line or curve used goes with it, if nothing else uses it.
  if (droppedOwners.length > 0) {
    const used = new Set<string>()
    for (const l of live('lines')) for (const k of ['start', 'end']) if (isString(l[k])) used.add(l[k] as string)
    for (const c of live('curves')) for (const k of c.points as Json[]) if (isString(k)) used.add(k)
    const freed = new Set<string>()
    for (const o of droppedOwners) {
      const named = Array.isArray(o.points) ? o.points : [o.start, o.end]
      for (const k of named) if (isString(k) && !used.has(k)) freed.add(k)
    }
    for (const p of live('points')) if (freed.has(p.id as string)) remove('points', p, 'unused point of a dropped element')
  }

  // Attachments: the target and every dependency must be an item. A `centerOffset`
  // attachment then puts the text at the target's centre plus `params`; one of any
  // other kind, or none, is kept and does nothing.
  const items = new Map(live('items').map(i => [i.id as string, i]))
  for (const t of live('texts')) {
    if (!Object.hasOwn(t, 'attachment')) continue
    const a = t.attachment
    const deps = isJsonObject(a) && Array.isArray(a.deps) ? a.deps : []
    const resolves = isJsonObject(a) && isString(a.target) && items.has(a.target) && deps.every(d => isString(d) && items.has(d))
    if (!resolves) {
      delete t.attachment
      attachmentsRemoved.push(t.id as string)
      continue
    }
    if (a.kind !== 'centerOffset') continue
    const item = items.get(a.target as string)!
    const p = a.params
    if (isJsonObject(p) && isNumber(p.x) && isNumber(p.y) && isNumber(item.x) && isNumber(item.y)) {
      const x = item.x + p.x
      const y = item.y + p.y
      if (x !== t.x || y !== t.y) {
        t.x = x
        t.y = y
        repairs.push({ id: t.id as string, what: 'position rewritten from its attachment' })
      }
    }
  }

  // A gap keyed by the item's own id is removed, from the residue too, as the app removes it.
  const selfGaps = new Set<string>()
  for (const it of live('items')) {
    const gaps = isJsonObject(it.measurements) ? it.measurements.gaps : undefined
    if (!isJsonObject(gaps) || !isString(it.id) || !Object.hasOwn(gaps, it.id)) continue
    delete gaps[it.id]
    selfGaps.add(it.id)
    repairs.push({ id: it.id, what: 'gap to the item itself, removed' })
  }

  // A text's `reference` that is not a string, or names a text, is removed: the text
  // then shows as typed.
  const textIds = new Set(live('texts').map(t => t.id as string))
  for (const t of live('texts')) {
    if (!Object.hasOwn(t, 'reference')) continue
    if (isString(t.reference) && !textIds.has(t.reference)) continue
    delete t.reference
    repairs.push({ id: t.id as string, what: 'reference to a text or not a string, removed' })
  }

  for (const d of live('lineItems')) if (d.itemType === 'door') repairDoor(d, repairs)
  for (const el of [...live('lineItems'), ...live('items')]) repair3d(el, repairs)
  if (isJsonObject(view.drawingStyle3d)) repairStyle(view.drawingStyle3d, repairs)

  for (const list of ELEMENT_ARRAYS) {
    if (Array.isArray(data[list])) data[list] = live(list)
  }
  const tdata = target.data as JsonObject
  for (const list of ELEMENT_ARRAYS) {
    const t = tdata[list]
    if (Array.isArray(t)) tdata[list] = (t as JsonObject[]).filter(el => !gone.has(el.id as string))
  }
  const repaired = new Set(repairs.filter(r => r.what === KNOT_REPAIR).map(r => r.id))
  const kept = new Map(live('curves').map(c => [c.id, c.points]))
  for (const c of Array.isArray(tdata.curves) ? tdata.curves as JsonObject[] : []) if (repaired.has(c.id as string)) c.points = clone(kept.get(c.id)!)
  for (const it of Array.isArray(tdata.items) ? tdata.items as JsonObject[] : []) {
    if (!selfGaps.has(it.id as string)) continue
    delete ((it.measurements as JsonObject).gaps as JsonObject)[it.id as string]
  }
  const dropped = new Set(attachmentsRemoved)
  for (const t of (Array.isArray(tdata.texts) ? tdata.texts as JsonObject[] : [])) {
    if (dropped.has(t.id as string)) delete t.attachment
  }
  removed.sort((a, b) => ELEMENT_ARRAYS.indexOf(a.list) - ELEMENT_ARRAYS.indexOf(b.list) || a.index - b.index)
  return { view, target, removed, attachmentsRemoved, repairs, migrations }
}

// The format's migrations: the `showDimension` rewrite, then each step after the
// version the load reads, in order, then the one that runs on every load. Returns
// the steps that ran.
function migrate (view: JsonObject, repairs: Repair[]): string[] {
  const data = view.data as JsonObject
  const ran: string[] = []
  const version = loadedFormatVersion(view.formatVersion)
  const lines = Array.isArray(data.lines) ? (data.lines as Json[]).filter(isJsonObject) : []
  // Before the format steps, as the app's file and cloud loads run it. A truthy
  // `showDimension` becomes the older primary fields, overwriting what they stored;
  // the current fields, where present, still decide the track.
  for (const l of lines) {
    if (!isTruthy(l.showDimension)) continue
    l.showPrimaryMeasurement = 'length'
    l.showPrimaryMeasurementAt = 'adjacent'
    l.showDimension = false
    repairs.push({ id: l.id as string, what: 'showDimension read as a primary length, adjacent' })
  }
  if (version < CURRENT_FORMAT_VERSION) {
    for (let to = version + 1; to <= CURRENT_FORMAT_VERSION; to++) {
      ran.push(String(to))
      if (to === 2) {
        const items = Array.isArray(data.items) ? (data.items as Json[]).filter(isJsonObject) : []
        for (const i of items) {
          if (i.itemType !== 'ellipse') continue
          const attrs = isJsonObject(i.itemAttributes) ? i.itemAttributes : (i.itemAttributes = {})
          if (attrs.outlinePosition === undefined) {
            attrs.outlinePosition = 'centered'
            repairs.push({ id: i.id as string, what: 'circle drawn centred, as before format version 2' })
          }
        }
      } else if (to === 3) {
        for (const l of lines) {
          for (const t of TRACKS) {
            // Only these two are copied; any other value reads as adjacent.
            const at = l[`show${t}MeasurementAt`]
            if (at !== 'adjacent' && at !== 'edges') continue
            // The tertiary track has a length but no intervals.
            const kinds = t === 'Tertiary' ? ['Length'] : ['Length', 'Intervals']
            for (const k of kinds.map(kind => `show${t}${kind}At`)) {
              if (l[k] === undefined) {
                l[k] = at
                repairs.push({ id: l.id as string, what: `${k} from show${t}MeasurementAt` })
              }
            }
          }
        }
      } else if (to === 4) {
        for (const l of lines) {
          if (l.lineType === 'externalWall' || l.lineType === 'internalWall') continue
          if (typeof l.measureToLine === 'boolean' || !everyTrackHidden(l)) continue
          l.measureToLine = false
          repairs.push({ id: l.id as string, what: 'measureToLine false, as format version 4 sets on hidden plain lines' })
        }
      }
    }
    view.formatVersion = CURRENT_FORMAT_VERSION
  }
  ran.push('always')
  for (const list of ELEMENT_ARRAYS) {
    const arr = data[list]
    if (!Array.isArray(arr)) continue
    for (const el of arr) {
      if (!isJsonObject(el)) continue
      delete el.selected
      delete el.highlighted
    }
  }
  return ran
}

// A width as the format's version 4 step reads it: a missing one is 0.
const widthOrZero = (v: Json | undefined): number => (typeof v === 'number' ? v : 0)

// Whether a line shows neither a length nor intervals on any track it has: each
// track's display, read from the current fields where present, else the older ones,
// is "never" for both. The primary track always counts; the secondary only when the
// two widths sum to more than 0, and the tertiary only when both are more than 0.
function everyTrackHidden (l: JsonObject): boolean {
  const inside = widthOrZero(l.insideWidth)
  const outside = widthOrZero(l.outsideWidth)
  const has = { Primary: true, Secondary: inside + outside > 0, Tertiary: inside > 0 && outside > 0 }
  for (const t of TRACKS) {
    if (!has[t]) continue
    const length = l[`show${t}Length`]
    const intervals = l[`show${t}Intervals`]
    if (length !== undefined || intervals !== undefined) {
      if (length !== 'never') return false
      if (t !== 'Tertiary' && intervals !== 'never') return false
      continue
    }
    if (l[`show${t}Measurement`] !== 'never') return false
  }
  return true
}

function repairDoor (d: JsonObject, repairs: Repair[]): void {
  const a = d.itemAttributes
  if (!isJsonObject(a)) return
  const id = d.id as string
  const drop = (k: string, why: string): void => {
    delete a[k]
    repairs.push({ id, what: `${k} ${why}, removed` })
  }
  for (const [k, values] of Object.entries(DOOR_VALUES)) {
    if (Object.hasOwn(a, k) && !values.includes(a[k])) drop(k, 'not a known value')
  }
  if (Object.hasOwn(a, 'offset') && !(isNumber(a.offset) && a.offset >= 0)) drop('offset', 'negative or not a number')
  for (const k of ['percentOpen', 'leaves']) if (Object.hasOwn(a, k) && !isNumber(a[k])) drop(k, 'not a number')
  if (isNumber(a.percentOpen) && (a.percentOpen < 0 || a.percentOpen > 100)) {
    a.percentOpen = Math.min(100, Math.max(0, a.percentOpen))
    repairs.push({ id, what: 'percentOpen clamped to 0-100' })
  }
  const range = DOOR_KINDS[isString(a.doorKind) ? a.doorKind : 'hinged']
  if (range !== undefined && isNumber(a.leaves) && (a.leaves < range[0] || a.leaves > range[1])) {
    a.leaves = Math.min(range[1], Math.max(range[0], a.leaves))
    repairs.push({ id, what: `leaves clamped to ${range[0]}-${range[1]}` })
  }
}

function repair3d (el: JsonObject, repairs: Repair[]): void {
  const a = el.itemAttributes
  if (!isJsonObject(a)) return
  const id = el.id as string
  for (const k of HEIGHT_KEYS) {
    if (Object.hasOwn(a, k) && !(isNumber(a[k]) && a[k] <= MAX_HEIGHT)) {
      delete a[k]
      repairs.push({ id, what: `3D ${k} out of range, removed` })
    }
  }
  const ranges = isString(el.itemType) ? COUNT_RANGES[el.itemType] : undefined
  for (const [k, [lo, hi]] of Object.entries(ranges ?? {})) {
    if (Object.hasOwn(a, k) && !(isNumber(a[k]) && a[k] >= lo && a[k] <= hi)) {
      delete a[k]
      repairs.push({ id, what: `3D ${k} out of range, removed` })
    }
  }
  if (isJsonObject(a.colors3d)) {
    for (const [slot, c] of Object.entries(a.colors3d)) {
      if (!isLoadableColour(c)) {
        delete a.colors3d[slot]
        repairs.push({ id, what: `3D colour ${slot} not a colour, removed` })
      }
    }
  }
}

function repairStyle (style: JsonObject, repairs: Repair[]): void {
  for (const k of STYLE_HEIGHTS) {
    if (Object.hasOwn(style, k) && !(isNumber(style[k]) && style[k] <= MAX_HEIGHT)) {
      delete style[k]
      repairs.push({ id: 'drawingStyle3d', what: `${k} out of range, removed` })
    }
  }
  for (const k of STYLE_COLOURS) {
    if (Object.hasOwn(style, k) && !isLoadableColour(style[k])) {
      delete style[k]
      repairs.push({ id: 'drawingStyle3d', what: `${k} not a colour, removed` })
    }
  }
}
