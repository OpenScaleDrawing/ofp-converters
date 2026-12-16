// What each residue entry is, for the report: every key a forward rule can leave
// in the residue is declared under a kind the report lists, or as not listed,
// with the reason it draws the same in other OFP readers. The report's cross-check
// (build.ts) looks every residue entry up here; an entry no row declares, or one
// whose row names a kind that did not count its element, goes to the catch-all.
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
import { isLoadableColour } from '../load.ts'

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
  // the line a door names).
  file: JsonObject
  // The value a forward rule resolved for a path when the element leaves it out
  // (a 3D default by the drawing's units, say); undefined where no rule says.
  defaultOf?: (path: readonly string[]) => Json | undefined
}

export type Verdict = { kind: string } | { notListed: string }

export interface Declaration {
  // A stable name, so a test can withdraw one row.
  id: string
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
const SHAPE_TYPES = ['oblong', 'ellipse', 'grid', 'trapezoid']
const isShape = (e: EntryFacts): boolean => isItem(e, ...SHAPE_TYPES)
const isText = (e: EntryFacts): boolean => e.list === 'texts'
const isElectrical = (e: EntryFacts): boolean => e.list === 'items' && (itemType(e) ?? '').startsWith('electrical')

// ---- Conditions -----------------------------------------------------------------

// Colours compare as SimpleDraw draws them: a CSS name without regard to case, a
// hex value without regard to case.
const colourKey = (v: Json | undefined): Json | undefined =>
  typeof v === 'string' && isLoadableColour(v) ? v.toLowerCase() : v

// Whether SimpleDraw draws the stored value the same as the rebuilt one: the
// value the load reads (with the row's default, or the forward rule's, for an
// absent one) equals the rebuild's (likewise).
function sameValue (e: EntryFacts, defaults: Readonly<Record<string, Json>> = {}): boolean {
  const key = attr(e).join('/')
  const resolve = (v: Json | undefined): Json | undefined => {
    if (v !== undefined) return colourKey(v)
    if (Object.hasOwn(defaults, key)) return colourKey(defaults[key])
    return colourKey(e.defaultOf?.(e.path))
  }
  const a = resolve(loadedAt(e))
  const b = resolve(rebuiltAt(e))
  return a !== undefined && b !== undefined ? jsonEqual(a, b) : a === b
}

// Lengths within half a unit of core's last place (m); angles in radians within
// half of core's last place in degrees.
const LENGTH_ROUNDING = 0.00005
const ANGLE_ROUNDING = (0.0005 * Math.PI) / 180
const ANGLE_KEYS = ['angle', 'angleStart', 'angleEnd']
function withinRounding (e: EntryFacts): boolean {
  const a = stored(e)
  const b = rebuiltAt(e)
  if (typeof a !== 'number' || typeof b !== 'number') return false
  const tol = ANGLE_KEYS.includes(attr(e)[0]) ? ANGLE_ROUNDING : LENGTH_ROUNDING
  return Math.abs(a - b) <= tol + 1e-12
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

const strokeIsDashed = (e: EntryFacts): boolean => {
  const s = attrOf(e.loaded, 'strokeStyle')
  return s !== undefined && s !== 'solid'
}

const POINTS_OF_PLAIN_LINES = (file: JsonObject): Set<string> => {
  const out = new Set<string>()
  const data = isJsonObject(file.data) ? file.data : {}
  for (const l of Array.isArray(data.lines) ? data.lines : []) {
    if (!isJsonObject(l) || lineTypeOf(l) !== 'line') continue
    for (const k of ['start', 'end']) if (typeof l[k] === 'string') out.add(l[k] as string)
  }
  return out
}

const lineOf = (e: EntryFacts): JsonObject | undefined => {
  const data = isJsonObject(e.file.data) ? e.file.data : {}
  const id = e.original.line
  return (Array.isArray(data.lines) ? data.lines : []).find((l): l is JsonObject => isJsonObject(l) && l.id === id)
}

// Whether an item's measurement settings show any of its own dimensions or gaps
// in an export: a setting of `always` anywhere in them.
const showsAlways = (v: Json | undefined): boolean =>
  v === 'always' || (Array.isArray(v) ? v.some(showsAlways) : isJsonObject(v) && Object.values(v).some(showsAlways))

const DOORWAY_KINDS = ['opening', 'arch']
const doorKind = (e: EntryFacts): string | undefined => str(attrOf(e.loaded, 'doorKind'))
const SLIDING_KINDS = ['pocket', 'slidingFront', 'slidingInOpening']

// The 3D colour slot each type's `finish.color` comes from; the others, but for
// the worktop's, are 3D detail.
export const PRIMARY_SLOT: Readonly<Record<string, string>> = {
  bath: 'body', shower: 'body', toilet: 'body', sink: 'body', oven: 'body', fridgeFreezer: 'body', dishwasher: 'body',
  washingMachine: 'body', tumbleDryer: 'body', extractorHood: 'body',
  bed: 'frame',
  sideTable: 'carcass', wardrobe: 'carcass', shelves: 'carcass', cupboard: 'carcass', sideboard: 'carcass', drawers: 'carcass',
  sofa: 'upholstery', armchair: 'upholstery',
  table: 'surface', coffeeTable: 'surface', stovetop: 'surface',
  kitchenCabinet: 'door', wallCabinet: 'door', kitchenSink: 'door'
}

const compassAngles = (file: JsonObject): number[] => {
  const data = isJsonObject(file.data) ? file.data : {}
  return (Array.isArray(data.items) ? data.items : [])
    .filter((i): i is JsonObject => isJsonObject(i) && i.itemType === 'compassRose' && typeof i.angle === 'number')
    .map(i => i.angle as number)
}
// Compasses disagree when two of them point more than half a degree apart.
const COMPASS_AGREEMENT = (0.5 * Math.PI) / 180
const compassesDisagree = (file: JsonObject): boolean => {
  const turn = 2 * Math.PI
  const a = compassAngles(file)
  return a.some(x => a.some(y => {
    const d = Math.abs(((x - y) % turn + turn) % turn)
    return Math.min(d, turn - d) > COMPASS_AGREEMENT
  }))
}

// ---- The header ---------------------------------------------------------------------

const HEADER_EDITOR = ['versionDescription', 'mode', 'drawingOrigin', 'legacyText', 'formatVersion', 'precisionZoomDifference', 'gridOpacity', 'pointSize', 'drawingVR', 'exportSettings']
const HEADER_NOT_READ = ['precision', 'lineWidth']
const DATA_NOT_READ = ['saved', 'measurements', 'alignmentDisplays', 'selection', 'constraint', 'selectBox']
const GUARDED_DEFAULTS: Readonly<Record<string, Json>> = { name: '', description: '', units: 'm' }

const header = (e: EntryFacts): boolean => e.where === 'header'
const headerKey = (e: EntryFacts, ...keys: string[]): boolean => header(e) && keys.includes(e.path[0])

// ---- The rows -----------------------------------------------------------------------

const row = (id: string, declare: Declaration['declare']): Declaration => ({ id, declare })
const when = (cond: (e: EntryFacts) => boolean, v: Verdict | ((e: EntryFacts) => Verdict | undefined)) =>
  (e: EntryFacts): Verdict | undefined => (cond(e) ? (typeof v === 'function' ? v(e) : v) : undefined)

export const DECLARATIONS: readonly Declaration[] = [
  // The file level: the header and the file residue's elements.
  row('header/editor', when(e => headerKey(e, ...HEADER_EDITOR), notListed(EDITOR))),
  row('header/not-read', when(e => headerKey(e, ...HEADER_NOT_READ) || (headerKey(e, 'data') && DATA_NOT_READ.includes(e.path[1])), notListed(NOT_READ))),
  row('header/measurement-settings', when(e => headerKey(e, 'measurementSettings'), notListed(EDITOR))),
  row('header/drawing-style-3d', when(e => headerKey(e, 'drawingStyle3d'), e =>
    e.path.length === 1
      ? (isJsonObject(stored(e)) && Object.hasOwn(stored(e) as JsonObject, 'floorColor') ? kind('3D detail') : notListed(SAME_VALUE))
      : e.path[1] === 'floorColor' && loadedAt(e) !== undefined ? kind('3D detail') : notListed(SAME_VALUE))),
  row('header/guarded-absent', when(e => headerKey(e, 'name', 'description', 'units') && e.path.length === 1, e =>
    stored(e) === undefined && rebuiltAt(e) === GUARDED_DEFAULTS[e.path[0]] ? notListed(SAME_VALUE) : undefined)),
  row('file/free-point', when(e => e.where === 'file-element' && e.list === 'points', notListed(EDITOR))),
  row('file/legacy-ellipse', when(e => e.where === 'file-element' && e.list === 'ellipses', notListed(NOT_READ))),
  row('file/image-placeholder', when(e => e.where === 'file-element' && isItem(e, 'image') && attrOf(e.original, 'imageId') === undefined, kind('image placeholders'))),
  row('file/opening-not-on-a-wall', when(e => e.where === 'file-element' && e.list === 'lineItems', kind('openings'))),

  // Every element.
  row('element/flags', when(e => e.where === 'element' && e.path.length === 1 && ['draft', 'selected', 'highlighted', 'name'].includes(e.path[0]), e =>
    e.path[0] !== 'draft' || stored(e) === false || stored(e) === undefined ? notListed(`${SAME_VALUE}; ${EDITOR}`) : undefined)),
  row('element/load-reads-as-rebuilt', when(e => e.where === 'element' && e.path.length > 0, e => (loadReadsAsRebuilt(e) ? notListed(SAME_VALUE) : undefined))),

  // Points and lines.
  row('chain/offset', when(e => (e.list === 'points' && ['x', 'y'].includes(e.path[0]) && POINTS_OF_PLAIN_LINES(e.file).has(e.id)) ||
    (isPlainLine(e) && keyIs(e, 'outsideWidth', 'insideWidth')), notListed(SAME_ENCODING))),
  row('wall/editor', when(e => isWall(e) && keyIs(e, 'lineType', 'fixedDirection'), notListed(EDITOR))),
  row('wall/not-read', when(e => isWall(e) && keyIs(e, 'strokeStyle', 'dashScale', 'startEnding', 'endEnding', 'endingSize', 'endingAspect'), notListed(NOT_READ))),
  row('line/line-type', when(e => isPlainLine(e) && keyIs(e, 'lineType'), e => (stored(e) === undefined && rebuiltAt(e) === 'line' ? notListed(SAME_VALUE) : undefined))),
  row('line/reversed', when(e => isPlainLine(e) && keyIs(e, 'start', 'end'), notListed(SAME_ENCODING))),
  row('dash-scale', when(e => (isPlainLine(e) || isCurve(e) || isShape(e)) && keyIs(e, 'dashScale'), e =>
    strokeIsDashed(e) && attrOf(e.loaded, 'dashScale') !== 3 ? kind('dash lengths') : sameValue(e, { dashScale: 3 }) || !strokeIsDashed(e) ? notListed(SAME_VALUE) : undefined)),
  row('line-ends', when(e => (isPlainLine(e) || isCurve(e)) && keyIs(e, 'startEnding', 'endEnding', 'endingSize', 'endingAspect'), e =>
    hasEnding(e) ? kind('line ends') : notListed(NOT_READ))),
  row('line/measure-to-line', when(e => isPlainLine(e) && keyIs(e, 'measureToLine'), notListed('it changes only interval and gap figures, which the measurement figures kind tests'))),
  row('curve/smoothing', when(e => isCurve(e) && keyIs(e, 'smoothing'), notListed(SAME_ENCODING))),
  row('curve/widths', when(e => isCurve(e) && keyIs(e, 'outsideWidth', 'insideWidth'), e =>
    !jsonEqual(attrOf(e.loaded, 'outsideWidth'), attrOf(e.loaded, 'insideWidth')) ? kind('centred curves') : sameValue(e) ? notListed(SAME_VALUE) : undefined)),

  // Doors and windows.
  row('opening/not-read', when(e => isLineItem(e) && (keyIs(e, 'width') && e.path[0] === 'itemAttributes'), notListed(NOT_READ))),
  row('opening/anchor-point', when(e => isLineItem(e) && keyIs(e, 'anchorPoint'), e => {
    const line = lineOf(e)
    const a = stored(e)
    return line !== undefined && a !== line.start && a !== line.end ? notListed(NOT_READ) : undefined
  })),
  row('window/hinge-opening', when(e => isLineItem(e, 'window') && keyIs(e, 'hinge', 'opening'), notListed(NOT_READ))),
  row('doorway/leaf-keys', when(e => isLineItem(e, 'door') && DOORWAY_KINDS.includes(doorKind(e) ?? '') &&
    keyIs(e, 'hinge', 'opening', 'offset', 'percentOpen', 'leaves', 'glazed', 'arrows'), notListed(`${NOT_READ}: a doorway draws no leaf`))),
  row('door/same-value', when(e => isLineItem(e, 'door') && keyIs(e, 'percentOpen', 'offset', 'leaves'), e =>
    sameValue(e, { percentOpen: 50, offset: 0, leaves: 1 }) ? notListed(SAME_VALUE) : undefined)),
  row('door/arch-at-full-height', when(e => isLineItem(e, 'door') && keyIs(e, 'doorKind'), e => {
    const h = attrOf(e.loaded, 'height')
    return stored(e) === 'arch' && rebuiltAt(e) === 'opening' && typeof h === 'number' && h >= 2.4 ? notListed(SAME_VALUE) : undefined
  })),
  row('door/arrows', when(e => isLineItem(e, 'door') && keyIs(e, 'arrows'), e =>
    stored(e) === false && SLIDING_KINDS.includes(doorKind(e) ?? '') ? kind('slide arrows') : notListed(NOT_READ))),
  row('3d/same-value', when(e => (isLineItem(e) || isItem(e)) && (keyIs(e, 'colors3d', 'height', 'base') || (isLineItem(e, 'window') && keyIs(e, 'segments'))), e =>
    sameValue(e, { segments: 0 }) ? notListed(SAME_VALUE) : undefined)),

  // Items.
  row('item/measurements', when(e => isItem(e) && keyIs(e, 'measurements'), e =>
    showsAlways(attrOf(e.loaded, 'measurements')) ? kind('measurement figures') : notListed(EDITOR))),
  row('rounding', when(e => (isItem(e) || isText(e)) && keyIs(e, 'x', 'y', 'angle', 'width', 'length', 'angleStart', 'angleEnd'), e =>
    withinRounding(e) ? notListed(ROUNDING) : undefined)),
  row('text/same-encoding', when(e => isText(e) && (keyIs(e, 'fontSize', 'content', 'reference') ||
    (e.path[0] === 'attachment' && ['kind', 'deps', 'follows'].includes(e.path[1]))), notListed(SAME_ENCODING))),
  row('text/colour', when(e => isText(e) && keyIs(e, 'color'), e => (sameValue(e, { color: 'black' }) ? notListed(SAME_VALUE) : undefined))),
  row('item/unknown-type', when(e => isItem(e) && keyIs(e, 'itemType'), kind('unknown items'))),
  row('item/colours-3d', when(e => isItem(e) && attr(e)[0] === 'colors3d', e => {
    const slot = attr(e)[1]
    if (slot === 'worktop') return notListed(`${ELSEWHERE}: the worktop's finish`)
    if (slot === undefined || slot !== PRIMARY_SLOT[itemType(e) ?? '']) return kind('3D detail')
    return undefined
  })),
  row('item/counts-3d', when(e => isItem(e) && keyIs(e, 'drawers', 'boards'), kind('3D detail'))),
  row('unit/hinge-left', when(e => isItem(e) && keyIs(e, 'hinge'), e => (stored(e) === 'left' && rebuiltAt(e) === undefined ? notListed(SAME_VALUE) : undefined))),
  row('unit/fronts', when(e => isItem(e) && keyIs(e, 'doors', 'doorWidth', 'doorType', 'unitType'), e =>
    attrOf(e.loaded, 'doors') === undefined && attrOf(e.loaded, 'unitType') === undefined ? undefined
      : (attrOf(e.loaded, 'unitType') === 'drawers' || (typeof attrOf(e.loaded, 'doors') === 'number' && (attrOf(e.loaded, 'doors') as number) >= 1)) ? kind('unit fronts') : notListed(SAME_VALUE))),
  row('table/chairs', when(e => isItem(e, 'table') && keyIs(e, 'chairsPerEnd', 'chairsPerSide'), e => {
    const n = (k: string): number => { const v = attrOf(e.loaded, k); return typeof v === 'number' && v > 0 ? v : 0 }
    return 2 * n('chairsPerEnd') + 2 * n('chairsPerSide') > 0 ? kind('chairs') : notListed(SAME_VALUE)
  })),
  row('hob/rings', when(e => isItem(e) && keyIs(e, 'rings'), e =>
    isItem(e, 'stovetop') && [2, 4, 5].includes(attrOf(e.loaded, 'rings') as number) ? kind('hob burners') : notListed(NOT_READ))),
  row('appliance/mark', when(e => isItem(e) && keyIs(e, 'applianceId', 'text'), e => {
    const id = attrOf(e.loaded, 'applianceId')
    const text = attrOf(e.loaded, 'text')
    return id === 'icon' || (id === 'text' && typeof text === 'string' && text !== '') ? kind('appliance marks') : notListed(NOT_READ)
  })),

  // Staircases.
  row('stair/treads', when(e => isItem(e, 'staircase') && keyIs(e, 'treads', 'height'), kind('staircases'))),
  row('stair/base', when(e => isItem(e, 'staircase') && keyIs(e, 'base'), e => (sameValue(e, { base: 0 }) ? notListed(SAME_VALUE) : undefined))),

  // Shapes.
  row('shape/no-outline', when(e => isShape(e) && keyIs(e, 'lineWidth'), e => (attrOf(e.loaded, 'lineWidth') === 0 ? kind('no outline') : undefined))),
  row('shape/not-read', when(e => isShape(e) && (
    (keyIs(e, 'strokeColor', 'strokeStyle') && attrOf(e.loaded, 'lineWidth') === 0) ||
    (keyIs(e, 'fillColor') && !((attrOf(e.loaded, 'fillOpacity') as number) > 0)) ||
    (keyIs(e, 'fillOpacity') && (stored(e) as number) > 0 && (stored(e) as number) < 1)), notListed(`${NOT_READ} (fill opacity is a switch)`))),
  row('ellipse/outline', when(e => isItem(e, 'ellipse') && keyIs(e, 'outlinePosition', 'width', 'length'), notListed(SAME_ENCODING))),
  row('shape/corner-radius', when(e => isShape(e) && keyIs(e, 'cornerRadius'), notListed(SAME_ENCODING))),
  row('grid/lines', when(e => isItem(e, 'grid') && keyIs(e, 'columns', 'rows', 'differentInnerLines', 'innerLineWidth', 'innerStrokeColor', 'innerStrokeStyle'), notListed(`${ELSEWHERE}: the grid's lines`))),
  row('grid/inner-dash-scale', when(e => isItem(e, 'grid') && keyIs(e, 'innerDashScale'), kind('dash lengths'))),
  row('arc/fill', when(e => isItem(e, 'ellipse') && keyIs(e, 'fillColor', 'fillOpacity'), notListed(`${ELSEWHERE}: the fill polygon`))),
  row('trapezoid/form', when(e => isItem(e, 'trapezoid') && keyIs(e, 'form', 'topWidth', 'topOffset', 'symmetric'), notListed(SAME_ENCODING))),

  // Compasses, scale bars, electrical symbols.
  row('compass/angle', when(e => isItem(e, 'compassRose') && keyIs(e, 'angle'), e =>
    compassesDisagree(e.file) ? kind('compass directions') : withinRounding(e) ? notListed(ROUNDING) : undefined)),
  row('compass/details', when(e => isItem(e, 'compassRose') && keyIs(e, 'width', 'northLabel'), kind('compass details'))),
  row('scale-bar', when(e => isItem(e, 'scale') && keyIs(e, 'length', 'scaleSize'), kind('scale bars'))),
  row('electrical', when(e => isElectrical(e) && keyIs(e, 'text', 'labelSide'), kind('electrical symbols'))),

  // Images.
  row('image/opacity', when(e => isItem(e, 'image') && keyIs(e, 'opacity'), kind('faded images'))),
  row('image/frame', when(e => isItem(e, 'image') && keyIs(e, 'width', 'length', 'aspectRatio', 'scaleFactor', 'fit'), e =>
    keyIs(e, 'fit') && attrOf(e.loaded, 'fit') === 'cover' ? kind('cropped images') : notListed(SAME_ENCODING))),
  row('image/defaults', when(e => isItem(e, 'image') && keyIs(e, 'background', 'draft', 'fit'), e =>
    (keyIs(e, 'background') && stored(e) === false) || stored(e) === undefined ? notListed(SAME_VALUE) : undefined)),

  // Measurement display, on lines and items.
  row('measurements/length', when(e => e.list === 'lines' && e.path.length >= 1 &&
    (/^show(Primary|Secondary|Tertiary)Length(At)?$/.test(e.path[0]) || /^(primary|secondary|tertiary)LengthOffset$/.test(e.path[0]) ||
      /^show(Primary|Secondary|Tertiary)Measurement(At)?$/.test(e.path[0]) || ['showDimension', 'showXYBox'].includes(e.path[0])),
  notListed(`${ELSEWHERE}: the generated dimension; or ${EDITOR}`))),
  row('measurements/intervals', when(e => e.list === 'lines' && e.path.length >= 1 &&
    (/^show(Primary|Secondary|Tertiary)Intervals(At)?$/.test(e.path[0]) || /^(primary|secondary)IntervalOffset$/.test(e.path[0])), e =>
    lineTracks(e.loaded).intervals ? kind('measurement figures') : notListed(EDITOR))),
  row('measurements/styling', when(e => e.list === 'lines' && /^(primary|secondary|tertiary)Measurement(TextSize|MinDisplayValue)$/.test(e.path[0] ?? ''),
    notListed('reader styling; a dimension hidden by its minimum is tested by the dimensions kind'))),
  row('display-layer', when(e => e.where === 'element' && keyIs(e, 'displayLayer'), notListed('it matters only where elements overlap, and there the drawing order is written as stacking')))
]
