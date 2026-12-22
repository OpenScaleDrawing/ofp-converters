// What each residue entry is, for the report: every key a forward rule can leave
// in the residue is declared under a kind the report lists, or as not listed,
// with the reason it draws the same in other OFP readers. The report's cross-check
// (build.ts) looks every residue entry up here. An entry that a row naming a kind
// holds for is excused only when each kind so named counted its element; only an
// entry no such row claims can be excused by a "not listed" row; an entry no row
// holds for goes to the catch-all. A row matches only the element types and keys
// the mapping names for it: the same key on another type is not declared.
//
// A row is a matcher and a condition, both code. A row whose reason is "rounding"
// holds only when the stored and rebuilt values differ by no more than the
// rounding; one whose reason is "same value" only when the value SimpleDraw draws
// from the stored form equals the one it draws from the rebuild's. A "same
// encoding" row holds on its matcher alone: what it claims, that core draws the
// same thing in another form, is what the drawn-geometry oracle checks in the
// tests. See DESIGN-NOTES.md, "The loss report".

import { valueAt } from '../../util/diff.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../../util/json.ts'
import { lineTracks } from '../kinds.ts'
import { dashOf, otherDashLength } from '../sections/lines.ts'
import { compassesDisagree, hasOwnLabel, hasOwnProportion } from '../sections/annotations.ts'
import { electricalSymbol } from '../sections/electrical.ts'
import { imageIdOf, isCropped, isFaded, isKnownFit } from '../sections/images.ts'
import { SHAPE_TYPES, arcOf, gridInnerDashes, isFilled } from '../sections/shapes.ts'
import { colourFunction, colourKey, ofpColour, styleStringColour } from '../colour.ts'
import { roundAngle } from '../../util/round.ts'
import { isElementArray } from '../load.ts'
import { atNegativePosition, minLeaves, windowInset } from '../sections/openings.ts'
import { colourStopsDrawing, widthOf } from '../sections/walls.ts'
import { gapTargets, itemFiguresShown } from '../sections/dimensions.ts'
import { curveWidth, widthsDiffer } from '../sections/curves.ts'
import { HOOD_MAX_BASE, PRIMARY_SLOT, UNIT_MIN_HEIGHT, chairsOf, drawnAtFixedHeight, drawnDifferently, isUnknownType, mayBeSlot, unitCoreHeight } from '../sections/items.ts'
import { ITEM_DEFAULT_TOLERANCE, LENGTH_EPSILON } from '../constants.ts'
import { footprintOf, sameFootprint, treadsOf } from '../sections/stairs.ts'
import { HEADER_DETAIL_COLOURS } from '../sections/envelope.ts'

export { colourKey, chairsOf }

// One residue entry, with what the rows read to decide it.
export interface EntryFacts {
  // A header entry, an entry of an element's residue, or a whole element in the
  // file residue's `elements`.
  where: 'header' | 'element' | 'file-element'
  // The SimpleDraw id, or HEADER_ID for a header entry.
  id: string
  // The element's array; none for the header.
  list?: string
  // The tokens of the entry's pointer inside the element or header; empty for a
  // whole element.
  path: readonly string[]
  // The element or header as the original holds it, as SimpleDraw loads it, and as
  // the rebuild wrote it (absent for a whole element with no rebuild).
  original: JsonObject
  loaded: JsonObject
  rebuilt?: JsonObject
  // The original file, for rows that look beyond the element (another compass,
  // the line a door names), and the file as SimpleDraw loads it, for rows that ask
  // what the app draws there (which lines a point ends).
  file: JsonObject
  loadedFile?: JsonObject
  // The value a forward rule resolved for a path when the element leaves it out
  // (a 3D default by the drawing's units, say); undefined where no rule says.
  defaultOf?: (path: readonly string[]) => Json | undefined
  // A kitchen unit core has no worktop over, so that what SimpleDraw draws of its
  // worktop is in core nowhere.
  noWorktop?: boolean
  // For a staircase part, how far its run's rebuild may put its height or base from
  // the stored value by the arithmetic of sharing the rise alone.
  heightDrift?: number
}

export type Verdict = { kind: string } | { notListed: string }

export interface Declaration {
  // A stable name, so a test can withdraw one row.
  id: string
  // The kinds the row may name; a verdict naming another is a converter bug.
  kinds: readonly string[]
  // Undefined when the row does not hold for this entry.
  declare (e: EntryFacts): Verdict | undefined
}

// ---- Reasons --------------------------------------------------------------------

const NAME = 'name: an id, a point name or a key order; draws nothing'
const EDITOR = 'editor: editor state or an app setting, not drawn in the plan or an export'
const NOT_READ = 'not read: the app stores it but does not draw from it'
const SAME_ENCODING = 'same encoding: core draws the same thing in another form'
const SAME_VALUE = 'same value: SimpleDraw draws it the same as the value the rebuild writes'
const ROUNDING = 'rounding: within the rounding of the value core holds'
const ELSEWHERE = 'in core elsewhere: another core element carries what it draws'
const UNDRAWN = 'lost: the app does not draw it, and the report lists it as lost'

const notListed = (reason: string): Verdict => ({ notListed: reason })
const kind = (k: string): Verdict => ({ kind: k })

// ---- What the rows read ---------------------------------------------------------------

const stored = (e: EntryFacts): Json | undefined => valueAt(e.original, e.path)
const loadedAt = (e: EntryFacts, path: readonly string[] = e.path): Json | undefined => valueAt(e.loaded, path)
const rebuiltAt = (e: EntryFacts): Json | undefined => (e.rebuilt === undefined ? undefined : valueAt(e.rebuilt, e.path))

// A key at the element's top level or in its `itemAttributes`: the keys an item
// type stores are in the one or the other.
const attr = (e: EntryFacts, path: readonly string[] = e.path): string[] =>
  path[0] === 'itemAttributes' ? path.slice(1) : [...path]
const keyIs = (e: EntryFacts, ...keys: string[]): boolean => {
  const p = attr(e)
  return p.length >= 1 && keys.includes(p[0])
}
const attrOf = (el: JsonObject, key: string): Json | undefined =>
  Object.hasOwn(el, key) ? el[key] : isJsonObject(el.itemAttributes) ? el.itemAttributes[key] : undefined

const str = (v: Json | undefined): string | undefined => (typeof v === 'string' ? v : undefined)

// ---- Which element ----------------------------------------------------------------

const lineTypeOf = (el: JsonObject): string => str(el.lineType) ?? 'line'
const isWall = (e: EntryFacts): boolean => e.list === 'lines' && ['externalWall', 'internalWall'].includes(lineTypeOf(e.original))
const isPlainLine = (e: EntryFacts): boolean => e.list === 'lines' && lineTypeOf(e.original) === 'line'
const isCurve = (e: EntryFacts): boolean => e.list === 'curves'
const itemType = (e: EntryFacts): string | undefined => str(e.original.itemType)
const isLineItem = (e: EntryFacts, t?: string): boolean => e.list === 'lineItems' && (t === undefined || itemType(e) === t)
const isItem = (e: EntryFacts, ...types: string[]): boolean => e.list === 'items' && (types.length === 0 || types.includes(itemType(e) ?? ''))
const isShape = (e: EntryFacts): boolean => isItem(e, ...SHAPE_TYPES)
const isText = (e: EntryFacts): boolean => e.list === 'texts'
const isElectrical = (e: EntryFacts): boolean => e.list === 'items' && electricalSymbol(itemType(e) ?? '') !== undefined
const hasNo3d = (e: EntryFacts): boolean => isShape(e) || isElectrical(e) || isItem(e, 'compassRose', 'scale', 'image')

// ---- Conditions -----------------------------------------------------------------

// A value with each colour in it as the colour it names: a colour, or an object
// of colours by slot.
const coloursOf = (v: Json | undefined): Json | undefined =>
  isJsonObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, colourKey(x) ?? null])) : colourKey(v)

// Whether SimpleDraw draws the stored value the same as the rebuilt one: the
// value the load reads (with the row's default, or the forward rule's, for an
// absent one) equals the rebuild's (likewise).
function sameValue (e: EntryFacts, defaults: Readonly<Record<string, Json>> = {}): boolean {
  const key = attr(e).join('/')
  const resolve = (v: Json | undefined): Json | undefined => {
    if (v !== undefined) return coloursOf(v)
    if (Object.hasOwn(defaults, key)) return coloursOf(defaults[key])
    return coloursOf(e.defaultOf?.(e.path))
  }
  const a = resolve(loadedAt(e))
  const b = resolve(rebuiltAt(e))
  return a !== undefined && b !== undefined ? jsonEqual(a, b) : a === b
}

// Whether a wall's stored colour is one the app reads that core carries exactly,
// in another form: an `rgb()` or `hsl()` with no alpha, drawn in the colour the
// rebuild writes; or `null`, drawn as no colour is, which the rebuild leaves out.
function wallColourCarried (e: EntryFacts): boolean {
  if (e.path.length !== 1) return false
  const v = stored(e)
  if (v === null) return rebuiltAt(e) === undefined
  if (typeof v !== 'string') return false
  // As the style string reads it: spaces round it, a `;` after it with nothing more, or
  // text after a functional form's `)`, are the same colour.
  const { value, traced } = styleStringColour(v)
  if (value === undefined || !traced) return false
  const read = colourFunction(value)
  if (read !== undefined) return !read.alpha && read.colour === colourKey(rebuiltAt(e))
  return value !== v && ofpColour(value) !== undefined && colourKey(value) === colourKey(ofpColour(value)) && colourKey(value) === colourKey(rebuiltAt(e))
}

// Lengths within half a unit of core's last place (m). An item's `angle` is in
// radians, and compares within half of core's last place in degrees, modulo a full
// turn. An arc's `angleStart` and `angleEnd` are degrees, each within that rounding
// of the rebuilt value plus a whole number of turns, the same number for both: their
// difference is the sweep.
const LENGTH_ROUNDING = 0.00005
const DEGREE_ROUNDING = 0.0005
const RADIAN_ROUNDING = (DEGREE_ROUNDING * Math.PI) / 180
const TURN = 2 * Math.PI
const ARC_ANGLES = ['angleStart', 'angleEnd']

// The whole turns by which a stored arc angle differs from the rebuilt one, when it
// is within the rounding of a whole number of them.
function turnsOff (a: number, b: number): number | undefined {
  const k = Math.round((a - b) / 360)
  return Math.abs(a - b - k * 360) <= DEGREE_ROUNDING + 1e-12 ? k : undefined
}

function withinRounding (e: EntryFacts): boolean {
  // A text with no `angle` is drawn at 0, the format's value for an absent one.
  const a = stored(e) ?? (isText(e) && e.path.length === 1 && e.path[0] === 'angle' ? 0 : undefined)
  const b = rebuiltAt(e)
  if (typeof a !== 'number' || typeof b !== 'number') return false
  const key = attr(e)[0]
  if (key === 'angle') {
    const d = Math.abs((((a - b) % TURN) + TURN) % TURN)
    return Math.min(d, TURN - d) <= RADIAN_ROUNDING + 1e-12
  }
  if (ARC_ANGLES.includes(key)) {
    const k = turnsOff(a, b)
    if (k === 0 || k === undefined) return k === 0
    const other = ARC_ANGLES.find(x => x !== key)!
    const oa = attrOf(e.original, other)
    const ob = e.rebuilt === undefined ? undefined : attrOf(e.rebuilt, other)
    return typeof oa === 'number' && typeof ob === 'number' && turnsOff(oa, ob) === k
  }
  return Math.abs(a - b) <= LENGTH_ROUNDING + 1e-12
}

// The load changed the stored value (read it as absent, or clamped it), and the
// rebuild wrote what the load reads.
const loadReadsAsRebuilt = (e: EntryFacts): boolean =>
  !jsonEqual(stored(e), loadedAt(e)) && jsonEqual(loadedAt(e), rebuiltAt(e))

// Whether a line or curve has an ending other than `none` (absent is none).
const hasEnding = (e: EntryFacts): boolean =>
  ['startEnding', 'endEnding'].some(k => {
    const v = attrOf(e.loaded, k)
    return v !== undefined && v !== 'none'
  })

// A plain line whose two sides differ in width: core draws it as a centred stroke
// on a line offset from the stored one.
const isOffset = (line: JsonObject): boolean => !jsonEqual(attrOf(line, 'outsideWidth'), attrOf(line, 'insideWidth'))

// Whether a point, as SimpleDraw loads the file, ends a plain line that is offset: its
// stored coordinates are then the offset chain's, which core holds as the offset line's.
function inOffsetChain (loadedFile: JsonObject | undefined, id: string): boolean {
  const data = loadedFile !== undefined && isJsonObject(loadedFile.data) ? loadedFile.data : {}
  const lines = (Array.isArray(data.lines) ? data.lines : []).filter((l): l is JsonObject => isJsonObject(l) && (l.start === id || l.end === id))
  return lines.some(l => lineTypeOf(l) === 'line' && isOffset(l))
}

// A plain line the rebuild wrote the other way round.
const isReversed = (e: EntryFacts): boolean =>
  e.rebuilt !== undefined && e.loaded.start !== e.loaded.end && e.loaded.start === e.rebuilt.end && e.loaded.end === e.rebuilt.start

// A text whose content holds placeholder tokens: they are live only when the text
// has a reference, and core holds the text they fill in.
const hasTokens = (e: EntryFacts): boolean => {
  const ref = attrOf(e.loaded, 'reference')
  const content = attrOf(e.loaded, 'content')
  return ref !== undefined && ref !== null && ref !== '' && typeof content === 'string' && /[{\\]/.test(content)
}

// A text attachment of the one kind SimpleDraw's format names, `centerOffset`, as loaded:
// the kind core's attachment is. What the app does with another kind is not known.
const centreOffset = (e: EntryFacts): boolean => isJsonObject(e.loaded.attachment) && e.loaded.attachment.kind === 'centerOffset'

const lineIn = (file: JsonObject, id: Json | undefined): JsonObject | undefined => {
  const data = isJsonObject(file.data) ? file.data : {}
  return (Array.isArray(data.lines) ? data.lines : []).find((l): l is JsonObject => isJsonObject(l) && l.id === id)
}
const lineOf = (e: EntryFacts): JsonObject | undefined => lineIn(e.file, e.original.line)
// The line as SimpleDraw loads it, whose widths the forward rule reads.
const loadedLineOf = (e: EntryFacts): JsonObject | undefined => lineIn(e.loadedFile ?? e.file, e.loaded.line)

// A staircase of one riser with some height, which core holds as a landing.
const oneRiser = (el: JsonObject): boolean => {
  const h = attrOf(el, 'height')
  return treadsOf(el) === 1 && (h === undefined || (typeof h === 'number' && h > 0))
}

// Whether a staircase part's stored footprint and its rebuilt one have the same
// corners within the chaining tolerance.
function sameStairFootprint (e: EntryFacts): boolean {
  const a = footprintOf(e.loaded)
  const b = e.rebuilt === undefined ? undefined : footprintOf(e.rebuilt)
  return a !== undefined && b !== undefined && sameFootprint(a, b)
}

// Whether a staircase part's stored height or base and its rebuilt one differ by
// no more than its run's arithmetic can (none, when that is not known).
function heightDrift (e: EntryFacts): boolean {
  const a = loadedAt(e)
  const b = rebuiltAt(e)
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= (e.heightDrift ?? 0)
}

const DOORWAY_KINDS = ['opening', 'arch']
const doorKind = (e: EntryFacts): string | undefined => str(attrOf(e.loaded, 'doorKind'))
const SLIDING_KINDS = ['pocket', 'slidingFront', 'slidingInOpening']
const num = (v: Json | undefined): number | undefined => (typeof v === 'number' ? v : undefined)

// `offset` on a `slidingFront` door, which ignores it: core has nothing to differ.
const slidingFrontOffset = (e: EntryFacts): boolean => keyIs(e, 'offset') && doorKind(e) === 'slidingFront'

// A swinging door's `percentOpen` above 50 with an `offset`: its open angle is
// capped at 90 degrees, which the rebuild writes back as 50.
const cappedPercentOpen = (e: EntryFacts): boolean => {
  const kind = doorKind(e)
  if (!keyIs(e, 'percentOpen') || (kind !== undefined && kind !== 'hinged')) return false
  const p = num(loadedAt(e))
  const offset = num(attrOf(e.loaded, 'offset'))
  const rebuilt = rebuiltAt(e) ?? 50
  return p !== undefined && p > 50 && offset !== undefined && offset > 0 && rebuilt === 50
}

// An item's whole `colors3d`, which the rebuild leaves out, each of whose slots is
// one the drawing gives a default and names that default's colour.
const defaultItemColours = (e: EntryFacts): boolean => {
  const v = loadedAt(e)
  if (!isItem(e) || attr(e).length !== 1 || attr(e)[0] !== 'colors3d' || !isJsonObject(v) || rebuiltAt(e) !== undefined) return false
  const slots = Object.keys(v)
  return slots.length > 0 && slots.every(s => {
    const d = e.defaultOf?.([...e.path, s])
    return d !== undefined && colourKey(v[s]) !== undefined && colourKey(v[s]) === colourKey(d)
  })
}

// What the rebuild resolves a key to: the value it writes, else the default it
// leaves out.
const rebuiltOrDefault = (e: EntryFacts): Json | undefined => rebuiltAt(e) ?? e.defaultOf?.(e.path)

// A kitchen unit's `height` other than the rebuilt one that gives the same core
// height (core's is the height less the slab, at OFP's precision).
const unitHeightWithinRounding = (e: EntryFacts): boolean => {
  const a = loadedAt(e)
  const b = rebuiltOrDefault(e)
  return typeof a === 'number' && typeof b === 'number' && unitCoreHeight(a) === unitCoreHeight(b)
}

// A kitchen unit's `height` below the least it is drawn at, where the rebuild
// resolves to that least.
const unitHeightRaised = (e: EntryFacts): boolean => {
  const a = loadedAt(e)
  const b = rebuiltOrDefault(e)
  const least = UNIT_MIN_HEIGHT[itemType(e) ?? '']
  return least !== undefined && typeof a === 'number' && a < least && typeof b === 'number' && unitCoreHeight(b) === unitCoreHeight(least)
}

// An item's `height` or `base` that the rebuild leaves out as the default, being
// within ITEM_DEFAULT_TOLERANCE of it.
const nearDefault = (e: EntryFacts): boolean => {
  const a = loadedAt(e)
  const d = e.defaultOf?.(e.path)
  return attr(e).length === 1 && typeof a === 'number' && typeof d === 'number' && rebuiltAt(e) === undefined && Math.abs(a - d) <= ITEM_DEFAULT_TOLERANCE + LENGTH_EPSILON
}

// An extractor hood's `base` above the highest the app draws it at, where the
// rebuild resolves to that highest.
const hoodBaseClamped = (e: EntryFacts): boolean => {
  const a = loadedAt(e)
  return typeof a === 'number' && a > HOOD_MAX_BASE && rebuiltOrDefault(e) === HOOD_MAX_BASE
}

// An item's negative `base`, which the rebuild resolves to 0.
const negativeBase = (e: EntryFacts): boolean => {
  const a = loadedAt(e)
  return typeof a === 'number' && a < 0 && rebuiltOrDefault(e) === 0
}

// A door's, window's or item's `colors3d` with no slots in it, which the rebuild
// leaves out: it sets no colour, as an absent one does.
const emptyColours = (e: EntryFacts): boolean => {
  const v = loadedAt(e)
  return (isLineItem(e) || isItem(e)) && attr(e).length === 1 && attr(e)[0] === 'colors3d' && isJsonObject(v) && Object.keys(v).length === 0 && rebuiltAt(e) === undefined
}

// A swinging door's `percentOpen` other than the one the rebuild writes back (the
// shortest percent for core's angle), whose open angle is within the rounding of
// core's.
const percentWithinRounding = (e: EntryFacts): boolean => {
  const kind = doorKind(e)
  if (!keyIs(e, 'percentOpen') || (kind !== undefined && kind !== 'hinged')) return false
  const p = num(loadedAt(e))
  const rebuilt = num(rebuiltAt(e) ?? 50)
  return p !== undefined && rebuilt !== undefined && p !== rebuilt && Math.abs(1.8 * p - roundAngle(1.8 * rebuilt)) <= DEGREE_ROUNDING + 1e-12
}

// A window's stored `offset` other than the one the rebuild writes back (the
// shortest decimal for core's inset), which sits within the rounding of where that
// one puts it in core. In a wall off the 0.0001 m grid, or at an offset with more
// decimals than core keeps, more than one offset gives core's inset.
const offsetWithinRounding = (e: EntryFacts): boolean => {
  if (!isLineItem(e, 'window') || !keyIs(e, 'offset')) return false
  const p = num(loadedAt(e))
  const rebuilt = num(rebuiltAt(e))
  const line = loadedLineOf(e)
  if (p === undefined || rebuilt === undefined || p === rebuilt || line === undefined) return false
  const widths = { outside: widthOf(line.outsideWidth), inside: widthOf(line.insideWidth) }
  const core = windowInset(rebuilt, widths)
  const at = core.face === 'left' ? widths.outside - core.inset : core.inset - widths.inside
  return Math.abs(p - at) <= LENGTH_ROUNDING + 1e-12
}

// The item types the item rows name (mapping 10.3).
const HINGED_UNITS = ['cupboard', 'kitchenCabinet', 'wallCabinet', 'kitchenSink']
const FRONT_TYPES = ['cupboard', 'sideboard', 'wardrobe', 'kitchenCabinet', 'wallCabinet', 'kitchenSink', 'fridgeFreezer']
// The count each type draws: boards on shelves, drawers on the other two.
const COUNT_TYPES: Readonly<Record<string, string>> = { sideTable: 'drawers', drawers: 'drawers', shelves: 'boards' }
const APPLIANCES = ['oven', 'dishwasher', 'washingMachine', 'tumbleDryer', 'fridgeFreezer']

const atLeastZero = (v: Json | undefined): boolean => v === undefined || (typeof v === 'number' && v >= 0)
// A colour core holds whole: one with an alpha loses it.
const carriedColour = (v: Json | undefined): boolean => v === undefined || ofpColour(v) === colourKey(v)

// Whether a grid's key is one its lines in core are drawn from, with a value the app is
// known to read. While it has inner lines of its own, their width is any value (0 or less
// draws none, and one that is not a number is the outline's); what their colour and style
// leave out is taken from the outline, which nobody has said.
function gridKeyDrawn (e: EntryFacts): boolean {
  const v = attrOf(e.loaded, attr(e)[0])
  if (keyIs(e, 'columns', 'rows')) return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 100
  if (keyIs(e, 'differentInnerLines')) return v === undefined || typeof v === 'boolean'
  if (attrOf(e.loaded, 'differentInnerLines') !== true) return false
  if (keyIs(e, 'innerLineWidth')) return true
  if (keyIs(e, 'innerStrokeColor')) return v !== undefined && carriedColour(v)
  return keyIs(e, 'innerStrokeStyle') && (v === 'solid' || (typeof v === 'string' && dashOf(v) === v))
}

// Whether SimpleDraw reads an image's key as it stands: a fit it knows, and a ratio, or a
// scale where the fit is scaled, that is above 0.
const frameIsRead = (e: EntryFacts): boolean => {
  const v = attrOf(e.loaded, attr(e)[0])
  if (keyIs(e, 'fit')) return isKnownFit(v)
  if (keyIs(e, 'width', 'length') || (keyIs(e, 'scaleFactor') && attrOf(e.loaded, 'fit') !== 'scaled')) return true
  return v === undefined || (typeof v === 'number' && Number.isFinite(v) && v > 0)
}

// ---- The header ---------------------------------------------------------------------

const HEADER_EDITOR = ['versionDescription', 'mode', 'drawingOrigin', 'legacyText', 'formatVersion', 'precisionZoomDifference', 'gridOpacity', 'pointSize', 'drawingVR', 'exportSettings']
const HEADER_NOT_READ = ['precision', 'lineWidth']
const DATA_NOT_READ = ['saved', 'measurements', 'alignmentDisplays', 'selection', 'constraint', 'selectBox']
const GUARDED_DEFAULTS: Readonly<Record<string, Json>> = { name: '', description: '', units: 'm' }

const header = (e: EntryFacts): boolean => e.where === 'header'
const headerKey = (e: EntryFacts, ...keys: string[]): boolean => header(e) && keys.includes(e.path[0])

// ---- The rows -----------------------------------------------------------------------

const row = (id: string, declare: Declaration['declare'], ...kinds: string[]): Declaration => ({ id, kinds, declare })
const when = (cond: (e: EntryFacts) => boolean, v: Verdict | ((e: EntryFacts) => Verdict | undefined)) =>
  (e: EntryFacts): Verdict | undefined => (cond(e) ? (typeof v === 'function' ? v(e) : v) : undefined)

export const DECLARATIONS: readonly Declaration[] = [
  // The file level: the header and the file residue's elements.
  row('header/editor', when(e => headerKey(e, ...HEADER_EDITOR), notListed(EDITOR))),
  row('header/not-read', when(e => headerKey(e, ...HEADER_NOT_READ) || (headerKey(e, 'data') && DATA_NOT_READ.includes(e.path[1])), notListed(NOT_READ))),
  row('header/measurement-settings', when(e => headerKey(e, 'measurementSettings'), notListed(EDITOR))),
  // The floor's colour, and the kitchen units' carcass and handle colours, which no
  // core element carries; the other style keys feed core values.
  row('header/drawing-style-3d', when(e => headerKey(e, 'drawingStyle3d'), e =>
    e.path.length === 1
      ? (isJsonObject(stored(e)) && HEADER_DETAIL_COLOURS.some(k => Object.hasOwn(stored(e) as JsonObject, k)) ? kind('3D detail') : notListed(SAME_VALUE))
      : HEADER_DETAIL_COLOURS.includes(e.path[1]) && loadedAt(e) !== undefined ? kind('3D detail') : notListed(SAME_VALUE)), '3D detail'),
  // An element array with nothing in it, as loaded, which the rebuild leaves out:
  // an empty list draws what an absent one does, whether the file held it empty or
  // the load emptied it.
  row('header/empty-list', when(e => header(e) && e.path.length === 2 && e.path[0] === 'data' && isElementArray(e.path[1]), e =>
    jsonEqual(loadedAt(e), []) && rebuiltAt(e) === undefined ? notListed(SAME_VALUE) : undefined)),
  row('header/guarded-absent', when(e => headerKey(e, 'name', 'description', 'units') && e.path.length === 1, e =>
    stored(e) === undefined && rebuiltAt(e) === GUARDED_DEFAULTS[e.path[0]] ? notListed(SAME_VALUE) : undefined)),
  row('file/free-point', when(e => e.where === 'file-element' && e.list === 'points', notListed(EDITOR))),
  row('file/legacy-ellipse', when(e => e.where === 'file-element' && e.list === 'ellipses', notListed(NOT_READ))),
  row('file/image-placeholder', when(e => e.where === 'file-element' && isItem(e, 'image') && imageIdOf(e.loaded) === undefined, kind('image placeholders')), 'image placeholders'),
  row('file/opening-not-on-a-wall', when(e => e.where === 'file-element' && e.list === 'lineItems', e =>
    atNegativePosition(e.original) ? notListed(UNDRAWN) : kind('openings')), 'openings'),
  row('file/item-drawn-differently', when(e => e.where === 'file-element' && e.list === 'items' && drawnDifferently(e.original), kind('items')), 'items'),
  row('file/text-of-no-size', when(e => e.where === 'file-element' && e.list === 'texts' && typeof e.loaded.fontSize === 'number' && e.loaded.fontSize <= 0, kind('texts of no size')), 'texts of no size'),

  // Every element.
  row('element/flags', when(e => e.where === 'element' && e.path.length === 1 && ['draft', 'selected', 'highlighted', 'name'].includes(e.path[0]), e =>
    e.path[0] !== 'draft' || stored(e) === false || stored(e) === undefined ? notListed(`${SAME_VALUE}; ${EDITOR}`) : undefined)),
  row('element/load-reads-as-rebuilt', when(e => e.where === 'element' && e.path.length > 0, e => (loadReadsAsRebuilt(e) ? notListed(SAME_VALUE) : undefined))),

  // Points and lines.
  row('chain/offset', when(e => (e.list === 'points' && ['x', 'y'].includes(e.path[0]) && inOffsetChain(e.loadedFile, e.id)) ||
    (isPlainLine(e) && keyIs(e, 'outsideWidth', 'insideWidth') && isOffset(e.loaded)), notListed(SAME_ENCODING))),
  row('wall/editor', when(e => isWall(e) && keyIs(e, 'lineType', 'fixedDirection'), notListed(EDITOR))),
  row('wall/not-read', when(e => isWall(e) && keyIs(e, 'strokeStyle', 'dashScale'), notListed(NOT_READ))),
  // Any ending squares the wall's end, which core draws by stating no connection there;
  // a wall draws no marker, and reads neither the ending's size nor its aspect.
  row('wall/endings', when(e => isWall(e) && keyIs(e, 'startEnding', 'endEnding', 'endingSize', 'endingAspect'), notListed(SAME_ENCODING))),
  // A width of 0 written out, and a colour naming the rebuilt one in another form.
  row('line/colour-stops-drawing', when(e => (e.list === 'lines' || isCurve(e)) && keyIs(e, 'color') && e.path.length === 1 && colourStopsDrawing(e.loaded), kind('line colours')), 'line colours'),
  row('wall/same-value', when(e => isWall(e) && keyIs(e, 'outsideWidth', 'insideWidth', 'color'), e => (sameValue(e, { outsideWidth: 0, insideWidth: 0 }) || wallColourCarried(e) ? notListed(SAME_VALUE) : undefined))),
  row('line/line-type', when(e => isPlainLine(e) && keyIs(e, 'lineType'), e => (stored(e) === undefined && rebuiltAt(e) === 'line' ? notListed(SAME_VALUE) : undefined))),
  row('line/reversed', when(e => isPlainLine(e) && keyIs(e, 'start', 'end') && isReversed(e), notListed(SAME_ENCODING))),
  // An absent `dashScale` is 3, the default length.
  row('dash-scale', when(e => (isPlainLine(e) || isCurve(e) || (isShape(e) && attrOf(e.loaded, 'lineWidth') !== 0)) && keyIs(e, 'dashScale'), e =>
    otherDashLength(attrOf(e.loaded, 'strokeStyle'), attrOf(e.loaded, 'dashScale')) ? kind('dash lengths') : notListed(SAME_VALUE)), 'dash lengths'),
  // A side with no width, and a solid stroke, written out.
  row('stroke/same-value', when(e => (isPlainLine(e) || isCurve(e)) && keyIs(e, 'outsideWidth', 'insideWidth', 'strokeStyle'), e =>
    sameValue(e, { outsideWidth: 0, insideWidth: 0, strokeStyle: 'solid' }) ? notListed(SAME_VALUE) : undefined)),
  // A colour that names the rebuilt one in another case or form.
  row('colour/same-value', when(e => (isPlainLine(e) || isCurve(e) || isShape(e)) && keyIs(e, 'color', 'strokeColor', 'fillColor'), e =>
    sameValue(e, { strokeColor: '#000000', fillColor: '#888888' }) ? notListed(SAME_VALUE) : undefined)),
  row('line-ends', when(e => (isPlainLine(e) || isCurve(e)) && keyIs(e, 'startEnding', 'endEnding', 'endingSize', 'endingAspect'), e =>
    hasEnding(e) ? kind('line ends') : notListed(NOT_READ)), 'line ends'),
  row('line/measure-to-line', when(e => isPlainLine(e) && keyIs(e, 'measureToLine'), notListed('it changes only interval and gap figures, which the measurement figures kind tests'))),
  row('curve/smoothing', when(e => isCurve(e) && keyIs(e, 'smoothing'), notListed(SAME_ENCODING))),
  // Even widths: none, or a total below the least a curve is drawn at, which core holds.
  row('curve/widths', when(e => isCurve(e) && keyIs(e, 'outsideWidth', 'insideWidth'), e =>
    widthsDiffer(e.loaded) ? kind('centred curves') : e.rebuilt !== undefined && Math.abs(curveWidth(e.loaded) - curveWidth(e.rebuilt)) <= LENGTH_EPSILON ? notListed(SAME_VALUE) : undefined), 'centred curves'),

  // Doors and windows.
  row('opening/not-read', when(e => isLineItem(e) && (keyIs(e, 'width') && e.path[0] === 'itemAttributes'), notListed(NOT_READ))),
  row('opening/anchor-point', when(e => isLineItem(e) && keyIs(e, 'anchorPoint'), e => {
    const line = lineOf(e)
    const a = stored(e)
    return line !== undefined && a !== line.start && a !== line.end ? notListed(NOT_READ) : undefined
  })),
  row('window/hinge-opening', when(e => isLineItem(e, 'window') && keyIs(e, 'hinge', 'opening'), notListed(NOT_READ))),
  // A door stands on the floor: its `base` is no sill.
  row('door/base', when(e => isLineItem(e, 'door') && keyIs(e, 'base'), notListed(`${NOT_READ}: a door has no sill`))),
  row('doorway/leaf-keys', when(e => isLineItem(e, 'door') && DOORWAY_KINDS.includes(doorKind(e) ?? '') &&
    keyIs(e, 'hinge', 'opening', 'offset', 'percentOpen', 'leaves', 'glazed', 'arrows'), notListed(`${NOT_READ}: a doorway draws no leaf`))),
  // A vertical sliding door shows one plain leaf, whatever it stores.
  row('door/vertical-sliding', when(e => isLineItem(e, 'door') && doorKind(e) === 'verticalSliding' && keyIs(e, 'leaves', 'glazed'),
    notListed(`${NOT_READ}: a vertical sliding door shows one plain leaf`))),
  // A door with no keys is hinged on the left, opening inward, unglazed; an absent
  // `leaves` is the kind's fewest.
  row('door/same-value', when(e => isLineItem(e, 'door') && keyIs(e, 'percentOpen', 'offset', 'leaves', 'hinge', 'opening', 'glazed', 'doorKind'), e =>
    sameValue(e, { percentOpen: 50, offset: 0, leaves: minLeaves(doorKind(e) ?? 'hinged'), hinge: 'left', opening: 'inward', glazed: false, doorKind: 'hinged' }) ||
      slidingFrontOffset(e) || cappedPercentOpen(e) ? notListed(SAME_VALUE) : undefined)),
  // A window with no `offset` is on the reference line.
  row('window/same-value', when(e => isLineItem(e, 'window') && keyIs(e, 'offset'), e => (sameValue(e, { offset: 0 }) ? notListed(SAME_VALUE) : undefined))),
  row('door/percent-rounding', when(e => isLineItem(e, 'door') && percentWithinRounding(e), notListed(ROUNDING))),
  row('window/offset-rounding', when(offsetWithinRounding, notListed(ROUNDING))),
  row('door/arch-at-full-height', when(e => isLineItem(e, 'door') && keyIs(e, 'doorKind'), e => {
    const h = attrOf(e.loaded, 'height')
    return stored(e) === 'arch' && rebuiltAt(e) === 'opening' && typeof h === 'number' && h >= 2.4 ? notListed(SAME_VALUE) : undefined
  })),
  row('door/arrows', when(e => isLineItem(e, 'door') && keyIs(e, 'arrows'), e =>
    stored(e) === false && SLIDING_KINDS.includes(doorKind(e) ?? '') ? kind('slide arrows') : notListed(NOT_READ)), 'slide arrows'),
  row('3d/same-value', when(e => (isLineItem(e) || isItem(e)) && (keyIs(e, 'colors3d', 'height', 'base') || (isLineItem(e, 'window') && keyIs(e, 'segments'))), e =>
    sameValue(e, { segments: 0 }) || emptyColours(e) || defaultItemColours(e) ? notListed(SAME_VALUE) : undefined)),
  row('item/fixed-height', when(e => isItem(e) && drawnAtFixedHeight(itemType(e) ?? '') && keyIs(e, 'height'), notListed(NOT_READ))),
  row('hood/base-clamped', when(e => isItem(e, 'extractorHood') && keyIs(e, 'base') && hoodBaseClamped(e), notListed(SAME_VALUE))),
  // A negative `base` is drawn at 0, which is core's elevation.
  row('item/negative-base', when(e => isItem(e) && !isItem(e, 'staircase', 'kitchenCabinet', 'kitchenSink') && keyIs(e, 'base') && negativeBase(e), notListed(SAME_VALUE))),
  row('unit/height-rounding', when(e => isItem(e, 'kitchenCabinet', 'kitchenSink') && keyIs(e, 'height') && unitHeightWithinRounding(e), notListed(ROUNDING))),
  row('unit/height-raised', when(e => isItem(e, 'kitchenCabinet', 'kitchenSink') && keyIs(e, 'height') && unitHeightRaised(e), notListed(SAME_VALUE))),
  row('unit/base', when(e => isItem(e, 'kitchenCabinet', 'kitchenSink') && keyIs(e, 'base'), notListed(NOT_READ))),
  row('item/near-default', when(e => isItem(e) && keyIs(e, 'height', 'base') && nearDefault(e), notListed(ROUNDING))),

  // Items.
  // An item's own sizes and gaps shown in an export; what one that has no measurements
  // stores, and a gap to nothing, are not read.
  row('item/measurements', when(e => isItem(e) && keyIs(e, 'measurements'), e =>
    itemFiguresShown(e.loaded, gapTargets(e.loadedFile ?? e.file)) ? kind('measurement figures') : notListed(`${EDITOR}; or ${NOT_READ}`)), 'measurement figures'),
  row('rounding', when(e => (isItem(e) || isText(e)) && keyIs(e, 'x', 'y', 'angle', 'width', 'length', 'angleStart', 'angleEnd'), e =>
    withinRounding(e) ? notListed(ROUNDING) : undefined)),
  row('text/same-encoding', when(e => isText(e) && (keyIs(e, 'fontSize', 'reference') || (keyIs(e, 'content') && hasTokens(e)) ||
    (e.path[0] === 'attachment' && (['deps', 'follows'].includes(e.path[1]) || (e.path[1] === 'kind' && centreOffset(e))))), notListed(SAME_ENCODING))),
  row('text/attachment-not-read', when(e => isText(e) && e.path[0] === 'attachment' && isJsonObject(e.loaded.attachment) && !centreOffset(e), notListed(NOT_READ))),
  row('text/colour', when(e => isText(e) && keyIs(e, 'color'), e => (sameValue(e, { color: 'black' }) ? notListed(SAME_VALUE) : undefined))),
  row('item/unknown-type', when(e => isItem(e) && keyIs(e, 'itemType') && isUnknownType(itemType(e)), kind('unknown items')), 'unknown items'),
  row('item/colours-3d', when(e => isItem(e) && !hasNo3d(e) && attr(e)[0] === 'colors3d', e => {
    const slot = attr(e)[1]
    // A staircase's treads are its core tread finish, and it draws no other slot.
    if (isItem(e, 'staircase')) {
      if (slot === 'treads') return undefined
      if (slot !== undefined) return notListed(NOT_READ)
      const v = loadedAt(e)
      return isJsonObject(v) && !Object.hasOwn(v, 'treads') ? notListed(NOT_READ) : undefined
    }
    if (slot === 'worktop') return e.noWorktop === true ? kind('3D detail') : notListed(`${ELSEWHERE}: the worktop's finish`)
    // A key that is none of the type's slots is drawn by nothing.
    const t = itemType(e) ?? ''
    if (slot === undefined) {
      if (defaultItemColours(e) || emptyColours(e)) return undefined
      const v = loadedAt(e)
      const keys = isJsonObject(v) ? Object.keys(v) : []
      return keys.length > 0 && keys.every(k => !mayBeSlot(t, k)) ? notListed(NOT_READ) : kind('3D detail')
    }
    if (slot !== PRIMARY_SLOT[t]) return mayBeSlot(t, slot) ? kind('3D detail') : notListed(NOT_READ)
    return undefined
  }), '3D detail'),
  row('item/counts-3d', when(e => isItem(e, ...Object.keys(COUNT_TYPES)) && keyIs(e, 'drawers', 'boards'), e =>
    keyIs(e, COUNT_TYPES[itemType(e) ?? '']) ? kind('3D detail') : notListed(NOT_READ)), '3D detail'),
  row('unit/hinge-left', when(e => isItem(e, ...HINGED_UNITS) && keyIs(e, 'hinge'), e => (stored(e) === 'left' && rebuiltAt(e) === undefined ? notListed(SAME_VALUE) : undefined))),
  // A kitchen cabinet with no unit type it knows draws drawers, whatever its doors.
  row('unit/fronts', when(e => isItem(e, ...FRONT_TYPES) && keyIs(e, 'doors', 'doorWidth', 'doorType', 'unitType'), e =>
    attrOf(e.loaded, 'doors') === undefined && attrOf(e.loaded, 'unitType') === undefined ? undefined
      : (attrOf(e.loaded, 'unitType') === 'drawers' || (isItem(e, 'kitchenCabinet') && attrOf(e.loaded, 'unitType') !== 'hinged door') ||
        (typeof attrOf(e.loaded, 'doors') === 'number' && (attrOf(e.loaded, 'doors') as number) >= 1)) ? kind('unit fronts') : notListed(SAME_VALUE)), 'unit fronts'),
  row('table/chairs', when(e => isItem(e, 'table') && keyIs(e, 'chairsPerEnd', 'chairsPerSide'), e =>
    chairsOf(e.loaded) > 0 ? kind('chairs') : notListed(SAME_VALUE)), 'chairs'),
  row('hob/rings', when(e => isItem(e, 'stovetop', 'extractorHood') && keyIs(e, 'rings'), e =>
    isItem(e, 'stovetop') && [2, 4, 5].includes(attrOf(e.loaded, 'rings') as number) ? kind('hob burners') : notListed(NOT_READ)), 'hob burners'),
  row('appliance/mark', when(e => isItem(e, ...APPLIANCES) && keyIs(e, 'applianceId', 'text'), e => {
    const id = attrOf(e.loaded, 'applianceId')
    const text = attrOf(e.loaded, 'text')
    return id === 'icon' || (id === 'text' && typeof text === 'string' && text !== '') ? kind('appliance marks') : notListed(NOT_READ)
  }), 'appliance marks'),

  // Staircases.
  row('stair/treads', when(e => isItem(e, 'staircase') && (keyIs(e, 'treads') || (keyIs(e, 'height') && oneRiser(e.loaded))), kind('staircases')), 'staircases'),
  row('stair/negative-height', when(e => isItem(e, 'staircase') && keyIs(e, 'height'), e =>
    typeof stored(e) === 'number' && (stored(e) as number) < 0 && rebuiltOrDefault(e) === 0 ? notListed(SAME_VALUE) : undefined)),
  row('stair/base', when(e => isItem(e, 'staircase') && keyIs(e, 'base'), e => (sameValue(e, { base: 0 }) ? notListed(SAME_VALUE) : undefined))),
  // A part of a run placed by the run's segments: drawn on the same footprint, within
  // the chaining tolerance, or at the same height, within the drift of risers equal
  // within their tolerance.
  row('stair/footprint', when(e => isItem(e, 'staircase') && keyIs(e, 'x', 'y', 'angle', 'width', 'length') && e.path.length === 1 && sameStairFootprint(e), notListed(ROUNDING))),
  row('stair/height-drift', when(e => isItem(e, 'staircase') && keyIs(e, 'height', 'base') && heightDrift(e), notListed(ROUNDING))),

  // Shapes.
  row('shape/no-outline', when(e => isShape(e) && keyIs(e, 'lineWidth'), e => (attrOf(e.loaded, 'lineWidth') === 0 ? kind('no outline') : undefined)), 'no outline'),
  // Core's outline is worked out from them, each corner rounded.
  // An `angle` that is not a number is read as 0, as on any other item, and listed.
  row('shape/box', when(e => isShape(e) && !isItem(e, 'ellipse') && (keyIs(e, 'x', 'y', 'width', 'length') || (keyIs(e, 'angle') && ['number', 'undefined'].includes(typeof stored(e)))), notListed(SAME_ENCODING))),
  row('shape/same-value', when(e => isShape(e) && keyIs(e, 'strokeStyle', 'outlinePosition', 'cornerRadius', 'topOffset'), e =>
    sameValue(e, { strokeStyle: 'solid', outlinePosition: 'inside', cornerRadius: 0, topOffset: 0 }) ? notListed(SAME_VALUE) : undefined)),
  row('shape/not-read', when(e => isShape(e) && (
    (keyIs(e, 'strokeColor', 'strokeStyle', 'dashScale') && attrOf(e.loaded, 'lineWidth') === 0) ||
    (keyIs(e, 'fillColor') && !((attrOf(e.loaded, 'fillOpacity') as number) > 0)) ||
    (keyIs(e, 'fillOpacity') && (stored(e) as number) > 0 && (stored(e) as number) < 1)), notListed(`${NOT_READ} (fill opacity is a switch)`))),
  row('ellipse/outline', when(e => isItem(e, 'ellipse') && (keyIs(e, 'width', 'length') ||
    (keyIs(e, 'outlinePosition') && [undefined, 'inside', 'centered', 'outside'].includes(attrOf(e.loaded, 'outlinePosition') as string | undefined))), notListed(SAME_ENCODING))),
  // A sweep of 0, or of a whole turn or more, is the whole ellipse, wherever it starts.
  row('ellipse/whole', when(e => isItem(e, 'ellipse') && keyIs(e, ...ARC_ANGLES), e =>
    ARC_ANGLES.every(k => typeof attrOf(e.loaded, k) === 'number') && arcOf(e.loaded) === undefined ? notListed(SAME_VALUE) : undefined)),
  row('shape/corner-radius', when(e => isItem(e, 'oblong') && keyIs(e, 'cornerRadius') && atLeastZero(attrOf(e.loaded, 'cornerRadius')), notListed(SAME_ENCODING))),
  // The rebuild writes a rectangle, which the grid's lines lie on.
  row('grid/type', when(e => isItem(e, 'grid') && keyIs(e, 'itemType', 'cornerRadius') && e.rebuilt?.itemType === 'oblong', e =>
    e.path[0] === 'itemType' || stored(e) === undefined ? notListed(`${ELSEWHERE}: the grid's lines`) : undefined)),
  row('grid/lines', when(e => isItem(e, 'grid') && gridKeyDrawn(e), notListed(`${ELSEWHERE}: the grid's lines`))),
  // The keys of its own inner lines are not read while it has none.
  row('grid/inner-not-read', when(e => isItem(e, 'grid') && attrOf(e.loaded, 'differentInnerLines') !== true && keyIs(e, 'innerLineWidth', 'innerStrokeColor', 'innerStrokeStyle', 'innerDashScale'), notListed(NOT_READ))),
  // Listed where its own inner lines are drawn dashed; where none are drawn, not read.
  row('grid/inner-dash-scale', when(e => isItem(e, 'grid') && keyIs(e, 'innerDashScale') && attrOf(e.loaded, 'differentInnerLines') === true, e =>
    gridInnerDashes(e.loaded) ? kind('dash lengths') : notListed(otherDashLength(attrOf(e.loaded, 'innerStrokeStyle'), attrOf(e.loaded, 'innerDashScale')) ? NOT_READ : SAME_VALUE)), 'dash lengths'),
  row('arc/fill', when(e => isItem(e, 'ellipse') && arcOf(e.loaded) !== undefined && isFilled(e.loaded) && ofpColour(attrOf(e.loaded, 'fillColor') ?? '#888888') !== undefined &&
    (keyIs(e, 'fillOpacity') || (keyIs(e, 'fillColor') && carriedColour(attrOf(e.loaded, 'fillColor')))), notListed(`${ELSEWHERE}: the fill polygon`))),
  row('trapezoid/form', when(e => isItem(e, 'trapezoid') && ((keyIs(e, 'itemType') && e.rebuilt?.itemType === 'oblong') || (keyIs(e, 'cornerRadius') && stored(e) === undefined) ||
    (keyIs(e, 'form') && stored(e) !== undefined) || keyIs(e, 'topWidth') ||
    (keyIs(e, 'topOffset') && [undefined, 'number'].includes(typeof (stored(e) ?? 0))) || (keyIs(e, 'symmetric') && [undefined, true, false].includes(stored(e) as boolean | undefined))), notListed(SAME_ENCODING))),
  row('item/no-3d', when(e => hasNo3d(e) && keyIs(e, 'height', 'base', 'colors3d', 'boards', 'drawers'), notListed(`${NOT_READ}: it has no 3D`))),

  // Compasses, scale bars, electrical symbols.
  // Compasses that agree are drawn as one north, though not to the last digit the same.
  row('compass/angle', when(e => isItem(e, 'compassRose') && keyIs(e, 'angle') && ['number', 'undefined'].includes(typeof stored(e)), e =>
    compassesDisagree(e.loadedFile ?? e.file) ? kind('compass directions') : notListed(`${SAME_VALUE}: the compasses agree`)), 'compass directions'),
  row('compass/details', when(e => isItem(e, 'compassRose') && keyIs(e, 'width', 'northLabel'), e =>
    (keyIs(e, 'width') ? hasOwnProportion(e.loaded) : hasOwnLabel(e.loaded)) ? kind('compass details') : notListed(keyIs(e, 'width') ? ROUNDING : SAME_VALUE)), 'compass details'),
  row('scale-bar', when(e => isItem(e, 'scale') && keyIs(e, 'length', 'scaleSize', 'angle'), kind('scale bars')), 'scale bars'),
  row('electrical', when(e => isElectrical(e) && keyIs(e, 'text', 'labelSide'), kind('electrical symbols')), 'electrical symbols'),

  // Images.
  row('image/opacity', when(e => isItem(e, 'image') && keyIs(e, 'opacity'), e =>
    isFaded(e.loaded) ? kind('faded images') : attrOf(e.loaded, 'opacity') === 1 ? notListed(SAME_VALUE) : undefined), 'faded images'),
  row('image/frame', when(e => isItem(e, 'image') && keyIs(e, 'width', 'length', 'aspectRatio', 'scaleFactor', 'fit'), e =>
    keyIs(e, 'fit') && isCropped(e.loaded) ? kind('cropped images') : frameIsRead(e) ? notListed(SAME_ENCODING) : undefined), 'cropped images'),
  row('image/background', when(e => isItem(e, 'image') && keyIs(e, 'background') && [false, undefined].includes(stored(e) as boolean | undefined), notListed(SAME_VALUE))),

  // Measurement display, on lines and items.
  row('measurements/length', when(e => e.list === 'lines' && e.path.length >= 1 &&
    (/^show(Primary|Secondary|Tertiary)Length(At)?$/.test(e.path[0]) || /^(primary|secondary|tertiary)LengthOffset$/.test(e.path[0]) ||
      /^show(Primary|Secondary|Tertiary)Measurement(At)?$/.test(e.path[0]) || ['showDimension', 'showXYBox'].includes(e.path[0])),
  notListed(`${ELSEWHERE}: the generated dimension; or ${EDITOR}`))),
  row('measurements/intervals', when(e => e.list === 'lines' && e.path.length >= 1 &&
    (/^show(Primary|Secondary|Tertiary)Intervals(At)?$/.test(e.path[0]) || /^(primary|secondary)IntervalOffset$/.test(e.path[0])), e =>
    lineTracks(e.loaded).intervals ? kind('measurement figures') : notListed(EDITOR)), 'measurement figures'),
  row('measurements/styling', when(e => e.list === 'lines' && /^(primary|secondary|tertiary)Measurement(TextSize|MinDisplayValue)$/.test(e.path[0] ?? ''),
    notListed('reader styling; a dimension hidden by its minimum is tested by the dimensions kind'))),
  row('display-layer', when(e => e.where === 'element' && keyIs(e, 'displayLayer'), notListed('it matters only where elements overlap, and there the drawing order is written as stacking')))
]
