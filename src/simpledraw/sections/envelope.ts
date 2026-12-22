// The envelope: a SimpleDraw file's top-level keys. Forward, the few that OFP
// core holds (name, description, units, the canvas); backward, the header a new
// drawing has, with those taken from core. Every other header value comes back
// through the file residue's header entries, which this module computes and
// whose domain it defines. See DESIGN-NOTES.md, "The file level".

import { canonicalElement } from '../fingerprint.ts'
import { canonicalJson } from '../../util/jcs.ts'
import { sha256Hex } from '../../util/hash.ts'
import { diff, type Entries } from '../../util/diff.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { parsePointer, PointerError } from '../../util/pointer.ts'
import { FINGERPRINT_HEX_DIGITS } from '../constants.ts'
import { northAngle } from './annotations.ts'
import { ELEMENT_ARRAYS, MAX_CANVAS, canvasNumber, isElementArray } from '../load.ts'

// The view whose bounds are SimpleDraw's canvas.
export const CANVAS_VIEW_ID = 'simpledraw.canvas'
// The canvas a file with no width or height loads with, and the one an import
// with no canvas view and nothing drawn gets.
export const DEFAULT_CANVAS = 10
// A canvas centre this close to 0 (m) on an axis is taken as 0: the export writes
// the view's ring as exact halves, which another tool rounding to OFP's precision
// can move by half a unit of its last place.
export const CENTRE_ZERO = 0.00005 + 1e-9

// The header of a new drawing, as SimpleDraw saves it, with the description and
// version label it loads empty when absent. Name, description, units, width and
// height are replaced from core.
const NEW_DRAWING: JsonObject = {
  name: '',
  description: '',
  versionDescription: '',
  width: DEFAULT_CANVAS,
  height: DEFAULT_CANVAS,
  precisionZoomDifference: 1.75,
  units: 'm',
  mode: 'floorplan',
  data: {},
  // As a new blank drawing saves it, its three toggles as on a first visit.
  measurementSettings: { textSize: 0.7, minDisplayValue: 0.05, omitUnitsOnMeasurements: false, rotateMeasurementTextToFit: true, omitUnitsToFit: false },
  gridOpacity: 1,
  pointSize: 0.04,
  drawingVR: {},
  drawingStyle3d: {},
  drawingOrigin: { anchor: 'top-left', offsetX: 0, offsetY: 0, yDirection: 'down' },
  legacyText: false,
  formatVersion: 4,
  exportSettings: {
    sizeMode: 'scaleDpi',
    pixelWidth: 2000,
    dpi: 300,
    hairlinePx: 2,
    hairlineMm: 0.35,
    showGrid: false,
    showPoints: false,
    transparent: false,
    includeCredit: true,
    blueprint: false
  }
}

// The header keys the rebuild takes from core. An entry on one of them is
// guarded: it applies only while the core property it was written against is
// unchanged.
export const GUARDED_KEYS: readonly string[] = ['name', 'description', 'units', 'width', 'height']

// SimpleDraw's display units, and OFP's for each.
const UNITS_TO_OFP: Readonly<Record<string, string>> = { m: 'm', cm: 'cm', mm: 'mm', in: 'in', ft: 'ftIn' }
export const UNITS_FROM_OFP: Readonly<Record<string, string>> = { m: 'm', cm: 'cm', mm: 'mm', in: 'in', ftIn: 'ft', ft: 'ft' }
// SimpleDraw's units for OFP's, or undefined for what names none.
export const unitsFrom = (units: Json | undefined): string | undefined => (typeof units === 'string' && Object.hasOwn(UNITS_FROM_OFP, units) ? UNITS_FROM_OFP[units] : undefined)

// ---- Forward --------------------------------------------------------------------

// The OFP top-level properties the header gives, from the file as the app loads
// it: a name and description, the display unit, and the canvas as a view that is
// also the default view. Its ring is written as exact halves, never rounded. North is that
// of the compasses `converts` passes.
export function forwardHeader (view: JsonObject, converts?: (it: JsonObject) => boolean): JsonObject {
  const out: JsonObject = {}
  const metadata: JsonObject = {}
  if (typeof view.name === 'string') metadata.name = view.name
  if (typeof view.description === 'string' && view.description !== '') metadata.description = view.description
  // North is on the drawing's compasses.
  const north = northAngle(view, converts)
  if (north !== undefined) metadata.northAngle = north
  if (Object.keys(metadata).length > 0) out.metadata = metadata
  const units = typeof view.units === 'string' && Object.hasOwn(UNITS_TO_OFP, view.units) ? UNITS_TO_OFP[view.units] : undefined
  if (units !== undefined) out.displayUnits = units
  // A width or height the load accepts as a string, such as "100", is the number it
  // reads as; the string itself comes back through a header entry.
  const w = view.width === undefined ? DEFAULT_CANVAS : canvasNumber(view.width)
  const h = view.height === undefined ? DEFAULT_CANVAS : canvasNumber(view.height)
  out.views = [{ id: CANVAS_VIEW_ID, bounds: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] }]
  out.defaultView = CANVAS_VIEW_ID
  return out
}

// The drawing's 3D style colours no core element carries: the floor's, and the
// kitchen units' carcasses and handles, neither of which is a unit's finish.
export const HEADER_DETAIL_COLOURS: readonly string[] = ['floorColor', 'carcassColor', 'handleColor']

// Those of them the drawing's 3D style stores, from the file as the app loads it.
export function headerColours (view: JsonObject): string[] {
  const style = view.drawingStyle3d
  return isJsonObject(style) ? HEADER_DETAIL_COLOURS.filter(k => Object.hasOwn(style, k)) : []
}

// The report kinds the header counts: a stored colour of those has no home in OFP,
// so it is 3D detail other tools won't show.
export function headerListed (view: JsonObject): string[] {
  return headerColours(view).length > 0 ? ['3D detail'] : []
}

// ---- The canvas -------------------------------------------------------------------

export interface Canvas {
  width: number
  height: number
  // What every coordinate is moved by: minus the box's centre.
  move: [number, number]
  // The view's ring is not the rectangle of its own box (rotated, or not a rectangle).
  notABox: boolean
  // The size was more than SimpleDraw allows, and was clamped.
  clamped: boolean
}

const isPoint = (p: Json): p is [number, number] =>
  Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v))

// The first view with this id, if the file has one.
function viewById (doc: JsonObject, id: Json | undefined): JsonObject | undefined {
  if (typeof id !== 'string') return undefined
  const views = Array.isArray(doc.views) ? doc.views : []
  return views.find((v): v is JsonObject => isJsonObject(v) && v.id === id)
}

// The view an import takes its canvas from, with the canvas it gives: the default
// view when its bounds give a canvas, else the `simpledraw.canvas` view when its
// bounds do. None when neither does. SimpleDraw's own files name the canvas view as
// the default, so either way it is that view for them.
export function canvasSource (doc: JsonObject): { view: JsonObject, canvas: Canvas } | undefined {
  for (const view of [viewById(doc, doc.defaultView), viewById(doc, CANVAS_VIEW_ID)]) {
    const canvas = view === undefined ? undefined : canvasOfView(view)
    if (view !== undefined && canvas !== undefined) return { view, canvas }
  }
  return undefined
}

// The view the import treats as its canvas, whose id and bounds it carries: the one
// the canvas is taken from, else the `simpledraw.canvas` view, whatever its bounds.
export function canvasViewOf (doc: JsonObject): JsonObject | undefined {
  return canvasSource(doc)?.view ?? viewById(doc, CANVAS_VIEW_ID)
}

// The canvas the file's views give (see canvasSource).
export const canvasFromView = (doc: JsonObject): Canvas | undefined => canvasSource(doc)?.canvas

// The canvas a view gives: the axis-aligned box of its ring. A view with no
// bounds, bounds that are not a ring of points, or a box of zero width or height
// gives none.
function canvasOfView (view: JsonObject): Canvas | undefined {
  const bounds = view.bounds
  if (!Array.isArray(bounds) || bounds.length < 3 || !bounds.every(isPoint)) return undefined
  const ring = bounds as [number, number][]
  const xs = ring.map(p => p[0])
  const ys = ring.map(p => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const width = x1 - x0
  const height = y1 - y0
  if (!(width > 0) || !(height > 0)) return undefined
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  const isCorner = (p: [number, number]): boolean => (p[0] === x0 || p[0] === x1) && (p[1] === y0 || p[1] === y1)
  const notABox = !ring.every(isCorner) || !corners.every(c => ring.some(p => p[0] === c[0] && p[1] === c[1]))
  // Halved before adding, so corners near the largest number cannot overflow.
  const centre = (a: number, b: number): number => {
    const c = a / 2 + b / 2
    return Math.abs(c) <= CENTRE_ZERO ? 0 : -c
  }
  return {
    width: Math.min(width, MAX_CANVAS),
    height: Math.min(height, MAX_CANVAS),
    move: [centre(x0, x1), centre(y0, y1)],
    notABox,
    clamped: width > MAX_CANVAS || height > MAX_CANVAS
  }
}

// ---- Backward ---------------------------------------------------------------------

// The header the header residue is the difference from, which never changes, so that an
// export reads back as it was written by whichever version wrote it: a new drawing's as the
// converter first rebuilt it, before SimpleDraw's maker said what a new drawing saves.
const RESIDUE_BASE: JsonObject = { ...NEW_DRAWING, measurementSettings: { textSize: 0.7, minDisplayValue: 0.1, maxContextualItemGap: 2 } }

// The header rebuilt from core, with the name, description and display unit from core and
// the canvas given: a new drawing's (`new`), as a drawing made from OFP gets, or the header
// residue's base (`residue`), which the export diffs against and the import of a file
// carrying SimpleDraw's residue starts from. It never holds an element array.
export function rebuildHeader (doc: JsonObject, canvas: { width: number, height: number }, from: 'new' | 'residue'): JsonObject {
  const h = clone(from === 'new' ? NEW_DRAWING : RESIDUE_BASE)
  const metadata = isJsonObject(doc.metadata) ? doc.metadata : {}
  if (typeof metadata.name === 'string') h.name = metadata.name
  if (typeof metadata.description === 'string') h.description = metadata.description
  h.units = unitsFrom(doc.displayUnits) ?? h.units
  h.width = canvas.width
  h.height = canvas.height
  return h
}

// ---- Header entries -------------------------------------------------------------------

// A file's header: the file with the element arrays that hold elements taken out
// of `data`. An empty element array stays, as a header value.
export function headerOf (file: JsonObject): JsonObject {
  const h = clone(file)
  if (isJsonObject(h.data)) {
    for (const k of ELEMENT_ARRAYS) {
      const v = h.data[k]
      if (Array.isArray(v) && v.length > 0) delete h.data[k]
    }
  }
  return h
}

// Why a header entry is outside the domain header entries may touch, or
// undefined. Inside: a pointer whose first token is not `data`, at any depth;
// `/data/<k>` for a `k` that is not an element array, at any depth; and setting
// an element array to `[]`. Never the whole document, `/data` itself, or inside an
// element array.
export function outsideHeaderDomain (pointer: string, op: 'set' | 'unset', value?: Json): string | undefined {
  let tokens: string[]
  try {
    tokens = parsePointer(pointer)
  } catch (e) {
    if (e instanceof PointerError) return e.message
    throw e
  }
  if (tokens.length === 0) return 'it names the whole file'
  if (tokens[0] !== 'data') return undefined
  if (tokens.length === 1) return 'it names data itself'
  if (!isElementArray(tokens[1])) return undefined
  if (op === 'set' && tokens.length === 2 && Array.isArray(value) && value.length === 0) return undefined
  return 'it names an element array'
}

// The fingerprint of the one core property a guarded key is rebuilt from, on the
// file as read. Absent counts as a value (as does null, which reads as absent).
// Its canonical form is the fingerprint's: numbers rounded, so another tool
// rounding the canvas ring to OFP's precision does not break the guard.
export function guardFingerprint (key: string, doc: JsonObject): string {
  const metadata = isJsonObject(doc.metadata) ? doc.metadata : {}
  let value: Json | undefined
  switch (key) {
    case 'name': value = metadata.name; break
    case 'description': value = metadata.description; break
    case 'units': value = doc.displayUnits; break
    case 'width':
    case 'height': value = canvasViewOf(doc)?.bounds; break
    default: throw new Error(`${key} is not a guarded header key`)
  }
  const canonical = canonicalElement('metadata', value === undefined ? {} : { value })
  const form: JsonObject = { guard: key, value: Object.hasOwn(canonical, 'value') ? canonical.value : null }
  return sha256Hex(canonicalJson(form)).slice(0, FINGERPRINT_HEX_DIGITS)
}

// The header key an entry is on: its pointer's first token.
export const entryKey = (pointer: string): string | undefined => {
  try {
    return parsePointer(pointer)[0]
  } catch {
    return undefined
  }
}

export interface HeaderEntries extends Entries {
  guard: Record<string, string>
}

// The header entries that turn the header rebuilt from `core` into `target`'s,
// each on a guarded key with its guard.
export function headerEntries (target: JsonObject, core: JsonObject, canvas: { width: number, height: number }): HeaderEntries {
  const e = diff(headerOf(rebuildHeader(core, canvas, 'residue')), headerOf(target))
  const guard: Record<string, string> = {}
  for (const p of [...Object.keys(e.set), ...e.unset]) {
    const k = entryKey(p)
    if (k !== undefined && GUARDED_KEYS.includes(k)) guard[p] = guardFingerprint(k, core)
  }
  return { ...e, guard }
}
