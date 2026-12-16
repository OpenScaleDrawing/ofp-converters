// Reading a SimpleDraw file as the app loads it: the text parsed, the file refused
// where the app would refuse it, then the format's migrations and the load's
// silent repairs applied to a copy. Forward rules read that copy (the load view);
// the residue is taken against the original, less what the load removes. See
// DESIGN-NOTES.md, "Reading a SimpleDraw file".

import { clone, isJsonObject, type Json, type JsonObject } from '../util/json.ts'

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

// The format version this reader is written for. A file at a higher version is
// read as it is: the app runs no step on it.
export const CURRENT_FORMAT_VERSION = 4

// The canvas size limits: a width or height at or below 0, or above this, makes
// the load fail.
export const MAX_CANVAS = 5000

// SimpleDraw's id characters.
export const ID_CHARACTERS = /^[A-Za-z0-9_-]+$/

// A SimpleDraw file the converter does not convert, with the reasons.
export class RefusedError extends Error {
  readonly reasons: string[]
  constructor (message: string, reasons: string[]) {
    super(`${message}: ${reasons.join('; ')}`)
    this.reasons = reasons
  }
}

// SimpleDraw itself would refuse the file.
export class LoadRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('SimpleDraw would not load this file', reasons) }
}

// The file's ids cannot key a residue.
export class IdRefusedError extends RefusedError {
  constructor (reasons: string[]) { super('the file\'s ids cannot be converted', reasons) }
}

const BOM = '﻿'

// The text as JSON. One leading byte order mark is ignored (RFC 8259 lets a
// parser do so, and editors write one); anywhere else it is not JSON.
export function parseSimpleDraw (text: string): Json {
  const body = text.startsWith(BOM) ? text.slice(1) : text
  try {
    return JSON.parse(body) as Json
  } catch (e) {
    throw new LoadRefusedError([`the text is not JSON (${(e as Error).message})`])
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
    if (!isNumber(v)) return `${k} is not a number`
    if (v <= 0 || v > MAX_CANVAS) return `${k} ${v} is not in (0, ${MAX_CANVAS}]`
  }
  return undefined
}

// Every reason the app would refuse the file (FR's list of load failures). An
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
      if (!ID_CHARACTERS.test(id)) out.push(`${JSON.stringify(id)} has a character outside A-Z a-z 0-9 _ -`)
      const first = seen.get(id)
      if (first !== undefined) out.push(`${id} is used twice (${first} and ${list}[${i}])`)
      else seen.set(id, `${list}[${i}]`)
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

export interface Repair {
  // The element changed, and what the load did to it.
  id: string
  what: string
}

export interface LoadView {
  // The file as the app holds it once loaded.
  view: JsonObject
  // The original, less the elements and text attachments the load removes: what
  // an exact round trip gives back.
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
const STYLE_HEIGHTS = ['counterHeight', 'wallCabinetBase', 'wallCabinetHeight']
const STYLE_COLOURS = ['carcassColor', 'cabinetDoorColor', 'handleColor', 'worktopColor', 'sanitarywareColor', 'floorColor', 'doorLeafColor', 'windowColor']

const HEX_COLOUR = /^#[0-9A-Fa-f]{3,8}$/
// CSS's named colours (CSS Color 4), compared without regard to case.
const CSS_COLOURS = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue ' +
  'blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue ' +
  'darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
  'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink ' +
  'deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold ' +
  'goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush ' +
  'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey ' +
  'lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime ' +
  'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
  'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
  'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise ' +
  'palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue ' +
  'saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow ' +
  'springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '))

export const isLoadableColour = (v: Json | undefined): boolean =>
  typeof v === 'string' && (HEX_COLOUR.test(v) || CSS_COLOURS.has(v.toLowerCase()))

const TRACKS = ['Primary', 'Secondary', 'Tertiary'] as const

// Reads the file as the app loads it. Throws RefusedError for a file the app
// refuses, and for one whose ids the converter cannot key a residue by.
export function loadSimpleDraw (input: string | Json): LoadView {
  const original = typeof input === 'string' ? parseSimpleDraw(input) : clone(input)
  const refused = refusals(original)
  if (refused.length > 0) throw new LoadRefusedError(refused)
  const file = original as JsonObject
  const ids = idProblems(file)
  if (ids.length > 0) throw new IdRefusedError(ids)
  return loadView(file)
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
          repairs.push({ id: el.id as string, what: 'a draft point a line uses, kept and no longer a draft' })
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
      repairs.push({ id: c.id as string, what: 'missing or repeated points removed' })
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

  // Attachments: the target and every dependency must be an item. The text then
  // sits at the target's centre plus `params`.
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
  const dropped = new Set(attachmentsRemoved)
  for (const t of (Array.isArray(tdata.texts) ? tdata.texts as JsonObject[] : [])) {
    if (dropped.has(t.id as string)) delete t.attachment
  }
  removed.sort((a, b) => ELEMENT_ARRAYS.indexOf(a.list) - ELEMENT_ARRAYS.indexOf(b.list) || a.index - b.index)
  return { view, target, removed, attachmentsRemoved, repairs, migrations }
}

// The format's migrations: each step after the file's version, in order, then the
// two that run on every load. Returns the steps that ran.
function migrate (view: JsonObject, repairs: Repair[]): string[] {
  const data = view.data as JsonObject
  const ran: string[] = []
  const declared = view.formatVersion
  const version = declared === undefined ? 0 : declared
  const lines = Array.isArray(data.lines) ? (data.lines as Json[]).filter(isJsonObject) : []
  if (typeof version === 'number' && version < CURRENT_FORMAT_VERSION) {
    for (let to = Math.floor(version) + 1; to <= CURRENT_FORMAT_VERSION; to++) {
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
            const at = l[`show${t}MeasurementAt`]
            if (at === undefined) continue
            for (const k of [`show${t}LengthAt`, `show${t}IntervalsAt`]) {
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
          if (l.measureToLine !== undefined || !everyTrackHidden(l)) continue
          l.measureToLine = false
          repairs.push({ id: l.id as string, what: 'measureToLine false, as format version 4 sets on hidden plain lines' })
        }
      }
    }
    view.formatVersion = CURRENT_FORMAT_VERSION
  }
  ran.push('always')
  for (const l of lines) {
    if (l.showDimension !== true) continue
    delete l.showDimension
    l.showPrimaryMeasurement = 'length'
    l.showPrimaryMeasurementAt = 'adjacent'
    repairs.push({ id: l.id as string, what: 'showDimension read as a primary length, adjacent' })
  }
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

// Whether a line shows neither a length nor intervals on any track: each track's
// display, read from the current fields where present, else the older ones, is
// "never" for both.
function everyTrackHidden (l: JsonObject): boolean {
  for (const t of TRACKS) {
    const length = l[`show${t}Length`]
    const intervals = l[`show${t}Intervals`]
    if (length !== undefined || intervals !== undefined) {
      if (length !== 'never') return false
      if (t !== 'Tertiary' && intervals !== 'never') return false
      continue
    }
    if (t === 'Primary' && l.showDimension === true) return false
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
