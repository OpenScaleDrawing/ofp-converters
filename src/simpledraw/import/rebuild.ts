// The whole-file rebuild: an OFP document back to a SimpleDraw file. It is the one
// path both directions use: an import runs it on another tool's file, and an
// export runs it on the file it has just written, to find the residue and to check
// that file. In order: the header, and the file residue's header entries; the
// elements, in that header's context, and their residues; the file residue's
// `elements`, with what the load would drop or repair in them dropped or repaired
// here; text attachments checked as the load checks them; `order`; and last,
// the move that centres the drawing on SimpleDraw's canvas. See DESIGN-NOTES.md,
// "The file level".

import { applyInPlace, ApplyError } from '../../util/diff.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../util/json.ts'
import { formatPointer, parsePointer, PointerError } from '../../util/pointer.ts'
import { roundLength } from '../../util/round.ts'
import { applyCarriers, asResidue, holdsOnlyEvidence, isMalformed, PointIds, type ById, type Carrier, type Conflict, type ReadResidue, type Residue, type Validate } from '../residue.ts'
import { sha256Hex } from '../../util/hash.ts'
import { ELEMENT_DEFS, definedProperties, validateElement } from '../../ofp/checks.ts'
import { ALSO_COVERS, METADATA_KEY, CanonicalError, fingerprint, type ElementKind, type Read, type ReadElement, type Relation } from '../fingerprint.ts'
import { ANGLE_EPSILON, ITEM_TYPE_LABEL_SIZE, LEVEL_LABEL_SIZE, OUTLINE_LINE_WIDTH, POINT_SHARING, ROOM_NAME_EM, SHAPE_POINT_DISTANCE } from '../constants.ts'
import { add, cross, distance, dot, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { isZeroLength, rebuildPoint, rebuildRailing, rebuildSeparator, rebuildWall, widthOf } from '../sections/walls.ts'
import { wallJoins, type Joins, type Line, type WallBody } from '../sections/joins.ts'
import { curveKnots, rebuildCurve } from '../sections/curves.ts'
import { chainNamesProblem, outlineOf, leftAt, rebuildPlainLine, squaredInChains } from '../sections/lines.ts'
import { rebuildCompass, rebuildScaleBar } from '../sections/annotations.ts'
import { imageIdFrom, isAssetSrc, rebuildImage, type AssetSource } from '../sections/images.ts'
import { centreOff, forwardShape, namePlace, isShape, shapeItem } from '../sections/shapes.ts'
import { angleOf, fontSizeFor, longestLine, rebuildText, rotationTooLarge } from '../sections/text.ts'
import { hasReference, shownContent, tokenContext, tokensShownAsTyped } from '../sections/tokens.ts'
import { openingContext, rebuildOpening, rebuiltOpeningListed, type RebuiltHost } from '../sections/openings.ts'
import { UNIT_TYPES, hasCoreForm, itemContext, rebuildItem, retyped, sdTypeOf, type ItemContext } from '../sections/items.ts'
import { absorbedColour, OFP_THICKNESS, ofpUnit, worktopOver, worktopRuns, type OfpUnit } from '../sections/worktops.ts'
import { forwardStairs, landingHeight, landingThickened, lengthened, MAX_TREADS, partOf, rebuildStairPart, risersOf, stairParts } from '../sections/stairs.ts'
import { freeDimensionLine, measured, showLengthOn, measuredLength, measurementContext, rebuildDimension, trackLengthKeys, trackOf, type Edge } from '../sections/dimensions.ts'
import { joinedWalls, type JoinedWall } from '../sections/faces.ts'
import { ofpColour } from '../colour.ts'
import { Ids, PREFIX_OF, hasForm, prefixOf, type Prefix } from './ids.ts'
import {
  ARRAY_OF_TYPE, ELEMENT_ARRAYS, ID_CHARACTERS, KNOT_REPAIR, MAX_CANVAS, UNDRAFT_REPAIR, elementRefusal, headerRefusal, isElementArray, loadView,
  refusals, type ElementArray
} from '../load.ts'
import {
  DEFAULT_CANVAS, GUARDED_KEYS, canvasSource, canvasViewOf, entryKey, outsideHeaderDomain, rebuildHeader, type Canvas
} from '../sections/envelope.ts'
import { FIRST_ID_ORDER, elementsById, type ElementsById } from '../../ofp/elements.ts'
import { convertedOfpElements, unconvertedOfpElements } from './unconverted.ts'
import { disagreeing, drawnOf, outlinesOverFills, overlappingPairs, ofpDrawnFirst, placesOf, type DrawnSource, type Ranked } from '../stacking.ts'
import { carriesElementResidue, type IgnoredEntry } from '../file-residue.ts'
import { notCarried, type NotCarried } from './not-carried.ts'
import { OfpRefusedError, type ReadOfp } from './read.ts'
import { boundedList } from '../../util/bounded.ts'
import { overlargeValues } from '../limits.ts'
import { ofpRef } from '../report/build.ts'
import { NOUNS } from '../report/kinds-import.ts'
import { repairOfp, wallHeight, type DroppedElement, type RepairFound, type RepairOptions } from './repair.ts'
import { dividedOtherwise, lossesOf } from './losses.ts'
import { doorsOf, fitItems, setIntoWorktop, standOnFloor } from './fitted.ts'
import { arrange, beyond, contentCanvas, neighbours, ownWallIds, wallEndLookups, type Arranged } from './arrange.ts'

export type { IgnoredEntry }

export interface DroppedEntry {
  // The entry's place in the file residue's `elements`, and its id if it has one.
  index: number
  id?: string
  reason: string
  // Dropped because SimpleDraw's load would drop it from the file written: what it
  // was on is not there. Otherwise it could not be placed at all.
  byLoad: boolean
}

// A report line's element: an OFP element, by its place in the file as read.
// `count`, where given, is how many the line counts for this element instead of one:
// a line that counts places lists each wall once, and counts each place once.
export interface ElementLine { key: string, list: string, index: number, id?: string, detail?: string, count?: number }

export interface RebuildNotes {
  // Header entries, guards and `order` keys SimpleDraw could not use.
  ignored: IgnoredEntry[]
  // Parts of the file residue that were not what that part holds.
  ignoredParts: { part: string, reason: string }[]
  // Header entries whose guard no longer matches: the edit in core wins.
  staleGuarded: string[]
  // File-residue `elements` entries that could not be placed, or that the load
  // would drop.
  dropped: DroppedEntry[]
  // File-residue `elements` entries written as the load would repair them: a
  // curve's knots, or a draft point the load keeps, no longer a draft.
  repaired: { index: number, id: string, what: string }[]
  // Elements whose residue was not applied because their fingerprint no longer
  // matches: another tool changed their core, and its edit wins.
  changed: string[]
  // Residues not applied: a conflict with an earlier carrier, or a failure.
  conflicts: Conflict[]
  failed: { carrier: string, reason: string }[]
  // Texts whose attachment was removed, as the load would remove it.
  attachmentsRemoved: string[]
  // Labels whose text attachment the load removes, leaving the text where SimpleDraw
  // last stored it rather than where the label is drawn, by OFP id.
  textsMoved: string[]
  // Labels whose template did not come back, because SimpleDraw would then show
  // other tokens as typed than the label does: their sizes are now fixed text.
  sizesFixed: string[]
  // Doors, windows and other line items kept whole on a line rebuilt from what another tool
  // wrote, whose points they hang on: they may now lie elsewhere along it. SimpleDraw's ids.
  keptOnChanged: string[]
  // OFP elements no rule of the converter takes (`unconverted.ts`).
  notConverted: { list: string, index: number, id: string | undefined, kind: string }[]
  // Labels whose rotation is too large to reduce to one turn, read as 0.
  rotationsTooLarge: { list: string, index: number, id: string }[]
  // Staircases with a part of more treads than SimpleDraw's plan draws.
  treadsClamped: { list: string, index: number, id: string }[]
  // Elements SimpleDraw draws in another order than OFP where they overlap another.
  order: { list: string, index: number, id: string | undefined }[]
  // Other OFP content SimpleDraw has no place for.
  notCarried: NotCarried[]
  // The id of the view the canvas came from, if one did, and the move.
  canvas: { fromView: string | undefined, notABox: boolean, clamped: boolean, move: [number, number] }
  // The version the file declared, when it was read as another.
  otherVersion?: string
  // What the file got wrong and the repairs put right, or dropped; and what OFP's
  // checks still find after them, which is a converter bug.
  repairs: RepairFound[]
  // What an element loses on the way, or holds in another form, by the report's key.
  lines: ElementLine[]
  droppedElements: DroppedElement[]
  problems: string[]
}

// The SimpleDraw elements rebuilt from core, before any residue: each with the
// array it belongs in and the OFP elements whose rebuild made it (a point several
// walls share has several).
export interface Rebuilt {
  elements: ById
  owners: Map<string, Set<string>>
  carriers: Carrier[]
}

// The OFP element a SimpleDraw element was rebuilt from (for a point several walls
// share, the first), with the OFP property each of its numbers that arithmetic
// makes comes from, so that a value too large to write is named as the OFP file
// holds it.
export interface MadeFrom {
  list: string
  index: number
  id: string
  fields: Readonly<Record<string, string>>
}

// Checks a carrier's SimpleDraw elements once its residue applies: each must be
// one the load accepts, in the array its `type` names, under its own id; and the
// carrier may not take an id another element was placed under. A point that the
// rebuild gave to several carriers (a joined corner) is one claim, shared by all.
// `owners` grows as carriers are kept, so a later carrier cannot take an id an
// earlier one placed.
export function placementValidator (owners: Map<string, Set<string>>): Validate {
  return (elements, touched, carrier, before) => {
    for (const id of touched) {
      const el = Object.hasOwn(elements, id) ? elements[id] : undefined
      if (el === undefined) continue
      const list = typeof el.type === 'string' && Object.hasOwn(ARRAY_OF_TYPE, el.type) ? ARRAY_OF_TYPE[el.type] : undefined
      if (list === undefined) return `${id} has no element type SimpleDraw knows`
      if (el.id !== id) return `${id} would be given the id ${JSON.stringify(el.id)}`
      const refused = elementRefusal(list, el)
      if (refused !== undefined) return refused
      const by = owners.get(id)
      if (by !== undefined && !by.has(carrier.id)) return `${id} is already placed by ${[...by].join(', ')}`
      if (by === undefined && before[id] !== undefined) return `${id} is already placed`
    }
    for (const id of touched) {
      if (!Object.hasOwn(elements, id)) continue
      const by = owners.get(id)
      if (by === undefined) owners.set(id, new Set([carrier.id]))
    }
    return undefined
  }
}

const isString = (v: Json | undefined): v is string => typeof v === 'string'

// The first of `xs` with each key, by that key: as a reference in OFP names the first of
// several elements with one id.
function firstByKey<T> (xs: Iterable<T>, keyOf: (x: T) => string): Map<string, T> {
  const out = new Map<string, T>()
  for (const x of xs) {
    const key = keyOf(x)
    if (!out.has(key)) out.set(key, x)
  }
  return out
}

// A pointer's tokens, or undefined for one that is no JSON pointer, as an edited file may hold.
function tokensOf (pointer: string): string[] | undefined {
  try { return parsePointer(pointer) } catch (e) {
    if (e instanceof PointerError) return undefined
    throw e
  }
}

const connectionsOf = (el: JsonObject): JsonObject[] => (Array.isArray(el.connections) ? el.connections : []).filter(isJsonObject)

// The residue an element carries, or undefined with none.
const residueOf = (el: JsonObject): ReadResidue | undefined => asResidue(isJsonObject(el.extensions) ? el.extensions.simpledraw : undefined)

// Where the element at this place in the repaired document lies in the file as read, with
// the id it has there: how a report line names it.
function placeAsRead (read: ReadOfp, list: string, repairedIndex: number): Omit<ElementLine, 'key'> {
  const index = read.origin?.get(list)?.[repairedIndex] ?? repairedIndex
  const raw = (read.asRead[list] as Json[])[index]
  return { list, index, ...(isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? { id: raw.id } : {}) }
}

// Outlines drawn as an ellipse rather than a rectangle.
const ROUND_TYPES: ReadonlySet<string> = new Set(['tree', 'shrub', 'plant'])

// The text a room's or an area's name becomes.
const nameText = (id: string, x: number, y: number, content: string): JsonObject =>
  ({ id, type: 'text', x, y, draft: false, content, fontSize: fontSizeFor(ROOM_NAME_EM, longestLine(content)), angle: 0, color: '#000000' })

// The outline an item of a type SimpleDraw has none for is drawn as: a rectangle,
// or for a plant an ellipse, of its footprint, outlined as the shape tools draw
// one, unfilled.
function labelledOutline (o: JsonObject, id: string): JsonObject {
  const [x, y] = o.position as [number, number]
  return {
    id,
    type: 'item',
    itemType: ROUND_TYPES.has(o.type as string) ? 'ellipse' : 'oblong',
    x,
    y,
    angle: angleOf(typeof o.rotation === 'number' ? o.rotation : 0),
    draft: false,
    width: o.width as number,
    length: o.depth as number,
    itemAttributes: { lineWidth: OUTLINE_LINE_WIDTH, strokeColor: '#000000', fillOpacity: 0 }
  }
}

// A file-residue `elements` entry kept so far: its place in `elements`, and its array.
export interface Kept { index: number, list: ElementArray, el: JsonObject }

// How far a text may lie from where its label is drawn before it counts as moved:
// half of OFP's 0.0001 m precision.
const MOVED_TEXT = 0.00005

// The arrays whose elements hold absolute positions, which the centring move changes.
const MOVED: ReadonlySet<string> = new Set(['points', 'items', 'texts'])

// A moved coordinate at OFP's length precision. One too large to scale for
// rounding has no digits after the point, and is kept as it is.
const roundMoved = (x: number): number => (Number.isFinite(x * 1e4) ? roundLength(x) : x)

// The canvas an import uses, and the id of the view it came from: the box of the
// view canvasSource picks; with none, a new drawing's, with nothing moved.
function canvasOf (doc: JsonObject): { canvas: Canvas, fromView: string | undefined } {
  const source = canvasSource(doc)
  if (source) return { canvas: source.canvas, fromView: source.view.id as string }
  return { canvas: { width: DEFAULT_CANVAS, height: DEFAULT_CANVAS, move: [0, 0], notABox: false, clamped: false }, fromView: undefined }
}

// The header, with the file residue's header entries that apply: each inside the header
// domain, each on a guarded key only with a guard that matched, and each leaving a header the
// load accepts. An entry that fails is ignored and noted. A file from SimpleDraw's export,
// which holds a file residue or an element's residue, starts from the header its entries were
// written against; any other is a drawing made from OFP, and gets a new drawing's header.
function header (read: ReadOfp, canvas: Canvas, notes: Pick<RebuildNotes, 'ignored' | 'staleGuarded'>): JsonObject {
  const h = rebuildHeader(read.doc, canvas, read.fileResidue !== undefined || carriesElementResidue(read.doc) ? 'residue' : 'new')
  const r = read.fileResidue
  if (!r) return h
  const entries: { op: 'set' | 'unset', pointer: string, value?: Json }[] = [
    ...Object.entries(r.set ?? {}).map(([pointer, value]) => ({ op: 'set' as const, pointer, value })),
    ...(r.unset ?? []).map(pointer => ({ op: 'unset' as const, pointer }))
  ]
  for (const e of entries) {
    const ignore = (reason: string): void => { notes.ignored.push({ part: e.op, pointer: e.pointer, reason }) }
    const outside = outsideHeaderDomain(e.pointer, e.op, e.value)
    if (outside !== undefined) { ignore(outside); continue }
    const key = entryKey(e.pointer)!
    if (GUARDED_KEYS.includes(key)) {
      const matched = read.guards.get(e.pointer)
      if (matched === undefined) { ignore(`${key} is taken from core, and the entry has no guard`); continue }
      if (!matched) { notes.staleGuarded.push(e.pointer); continue }
    }
    const next = clone(h)
    try {
      applyInPlace(next, e.op === 'set' ? { set: { [e.pointer]: e.value! } } : { unset: [e.pointer] })
    } catch (err) {
      if (!(err instanceof ApplyError) && !(err instanceof PointerError)) throw err
      ignore(err.message)
      continue
    }
    const refused = headerRefusal(next)
    if (refused !== undefined) { ignore(`SimpleDraw would not load the result: ${refused}`); continue }
    for (const k of Object.keys(h)) delete h[k]
    Object.assign(h, next)
  }
  return h
}

// The names the export gives the rebuild of the core it has just written, before
// any residue is in it: each OFP element's residue `ids`, by its OFP id. Every
// element is then treated as one whose residue applies.
export type Names = ReadonlyMap<string, readonly string[]>

// An OFP element that converts, with its residue, if it has one, and whether its
// fingerprint matched the element as read.
interface Source {
  list: string
  index: number
  id: string
  // Who claims ids for it: its list and place, unique even when ids are not.
  by: string
  el: JsonObject
  residue?: ReadResidue
  matched: boolean
  // Its extension holds an `fp` and nothing else.
  onlyFp: boolean
  // The names its residue gives the elements its rebuild makes; none where a name
  // was set aside.
  names?: readonly (string | undefined)[]
  // A later element with an id already used, whose extension holds more than an
  // `fp`: that residue was written for the first with the id, and is not applied.
  laterResidue?: boolean
  // For a grid's line or an arc's fill whose group is as its export wrote it: the shape it
  // is part of, with which it is restored.
  partOf?: Source
}

// The fingerprint of an element as read, over what its rebuild also reads: for an
// opening, its wall's widths (the first wall with its id, as read); for a kitchen
// unit, its worktop, in the drawing's context (`ctx`).
function fingerprintOf (list: string, el: JsonObject, read: ReadOfp, ctx: ItemContext, residue: ReadResidue | undefined): string | undefined {
  read.asReadById ??= elementsById(read.asRead)
  try {
    let target: string | undefined
    if (residue !== undefined && list === 'labels') target = attachmentTargetOf(residue, el.id as string)
    if (residue !== undefined && list === 'dimensions') target = measuredLineOf(residue)
    const named = target === undefined ? undefined : { target, namesOf: residueNamesOf }
    const siblings = list === 'shapes' && residue !== undefined ? siblingsOf(el, residue) : []
    return fingerprint(ELEMENT_DEFS[list] as ElementKind, el, readsOf(list, el, read.asRead, ctx, named, read.asReadById, siblings))
  } catch (e) {
    if (e instanceof CanonicalError) return undefined
    throw e
  }
}

// Where a shape's residue has an entry that can make a grid or a filled arc of it. One with
// none of these makes neither, and need not be rebuilt to find out.
const MAKES_GROUP = [[], ['itemType'], ['itemAttributes'], ['itemAttributes', 'fillOpacity']]

// The ids of the shapes the export writes beside a shape, worked out from the SimpleDraw
// shape its residue gives back: a grid's lines or an arc's fill.
function siblingsOf (el: JsonObject, r: ReadResidue): string[] {
  if (isMalformed(r) || r.ids !== undefined || r.set === undefined || !isString(el.id)) return []
  const id = el.id
  if (!MAKES_GROUP.some(t => Object.hasOwn(r.set!, formatPointer([id, ...t]))) || validateElement('shapes', el).length > 0) return []
  const made = shapeItem('shapes', el, id)
  if (made === undefined) return []
  const of: JsonObject = { [id]: made }
  try { applyInPlace(of, { set: r.set, unset: r.unset ?? [] }) } catch (e) {
    if (e instanceof ApplyError || e instanceof PointerError) return []
    throw e
  }
  const it = of[id]
  return isJsonObject(it) && isShape(it) && hasCoreForm(it) ? forwardShape(it)?.siblings.map(s => s.core.id as string) ?? [] : []
}

// Settles each group, a grid with its lines or an arc with its fill: it is restored whole,
// or not at all. Where any part of it is not as the export wrote it, its shape's residue
// does not apply, and what is left of it is another tool's. Returns the ids of the shapes
// that are gone from a group whose lines or fill are left.
function settleGroups (sources: readonly Source[]): string[] {
  const shapes = firstByKey(sources.filter(s => s.list === 'shapes'), s => s.id)
  const isPart = (s: Source | undefined): s is Source => s !== undefined && s.matched && s.residue !== undefined && !isMalformed(s.residue) && s.residue.drop === true
  for (const s of shapes.values()) {
    if (!s.matched || s.residue === undefined) continue
    const parts = siblingsOf(s.el, s.residue).map(id => shapes.get(id))
    if (parts.every(isPart)) for (const p of parts) p.partOf = s
    else s.matched = false
  }
  const gone = new Set<string>()
  for (const s of sources) {
    if (s.list !== 'shapes' || s.residue === undefined || isMalformed(s.residue) || s.residue.drop !== true) continue
    const whole = s.id.slice(0, s.id.lastIndexOf('.'))
    if (s.partOf === undefined && !shapes.has(whole)) gone.add(whole)
    delete s.residue
    s.matched = false
  }
  return [...gone]
}

// The `reads` key of a kitchen unit's worktop when no worktop lies over it. `#`
// cannot occur in an OFP id.
export const NO_WORKTOP_KEY = '#worktop'

// The risers SimpleDraw's parts can hold: those of the flights of two risers or more, and of
// the winders.
const partRisers = (stair: JsonObject): number => (stair.segments as Json[]).filter(isJsonObject)
  .reduce((n, g) => n + ((g.type === 'flight' && (g.risers as number) >= 2) || g.type === 'winder' ? (g.risers as number) : 0), 0)

// What a staircase's segments lose in SimpleDraw's parts, by report key: a flight of one
// riser, a landing that turns by other than 90°, a winder's tapered steps.
function stairSegmentLines (stair: JsonObject): string[] {
  const segments = (stair.segments as Json[]).filter(isJsonObject)
  return [
    ...(segments.some(g => g.type === 'flight' && (g.risers as number) < 2) ? ['stair-one-riser'] : []),
    ...(segments.some(g => g.type === 'landing' && g.turn !== undefined && g.turn !== 'none' && typeof g.angle === 'number' && g.angle !== 90) ? ['stair-landing-angle'] : []),
    ...(segments.some(g => g.type === 'winder') ? ['stair-winder'] : [])
  ]
}

const stairsOf = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.stairs) ? doc.stairs : []).filter(isJsonObject)

// A SimpleDraw element only a residue names: the item a label's attaches its text to,
// when the label has no core attachment (a staircase part), or the plain line a
// dimension's gives its fields back to. The fingerprint reads the OFP element it was
// rebuilt from, the staircase or the shape.
export interface NamedByResidue {
  target: string
  // The SimpleDraw ids an OFP element's residue names.
  namesOf: (el: JsonObject) => readonly string[]
}

// The names an element's residue, as read, gives what its rebuild makes.
export const residueNamesOf = (el: JsonObject): readonly string[] => {
  const r = residueOf(el)
  return r !== undefined && !isMalformed(r) && r.ids !== undefined ? r.ids : []
}

// The item a residue's entries attach a text to: the `target` of a whole
// attachment it sets, or the target it sets alone.
export function attachmentTargetOf (r: ReadResidue, id: string): string | undefined {
  if (isMalformed(r)) return undefined
  const set = r.set ?? {}
  const whole = set[formatPointer([id, 'attachment'])]
  if (isJsonObject(whole) && isString(whole.target)) return whole.target
  const alone = set[formatPointer([id, 'attachment', 'target'])]
  return isString(alone) ? alone : undefined
}

// The plain line a dimension's residue gives its track's fields back to.
function measuredLineOf (r: ReadResidue): string | undefined {
  if (isMalformed(r) || r.drop !== true) return undefined
  for (const p of [...Object.keys(r.set ?? {}), ...(r.unset ?? [])]) {
    const tokens = tokensOf(p)
    if (tokens !== undefined) return tokens[0]
  }
  return undefined
}

// The fingerprints of a document's shapes, each taken once, by the document's index.
const shapeFingerprints = new WeakMap<ElementsById, Map<JsonObject, string>>()
function shapeFingerprint (shape: JsonObject, first: ElementsById): string {
  const known = shapeFingerprints.get(first) ?? new Map<JsonObject, string>()
  shapeFingerprints.set(first, known)
  const fp = known.get(shape) ?? fingerprint('shape', shape)
  known.set(shape, fp)
  return fp
}

// What a relation reads of the element it finds (ALSO_COVERS).
const readBy = (relation: Relation): Read => ALSO_COVERS.find(r => r.relation === relation)!.read

// The staircase a label's text is attached to, read whole, or the shape a dimension's line
// is in, read by its fingerprint. It is the one with the target's id, or whose residue names
// the target; of several, the one with the smallest id. With none, the target's own id is
// read as absent.
function readNamed (relation: 'attached-stair' | 'measured-line', by: NamedByResidue, first: ElementsById): ReadElement {
  const el = first.naming(relation === 'attached-stair' ? 'stairs' : 'shapes', by.target, by.namesOf)
  const read = readBy(relation)
  return {
    id: el !== undefined ? el.id as string : by.target,
    kind: relation === 'attached-stair' ? 'stair' : 'shape',
    element: el,
    read,
    ...(read === 'fingerprint' && el !== undefined ? { own: shapeFingerprint(el, first) } : {})
  }
}

// The other elements an element's rebuild reads, for its fingerprint, each found in `doc`
// and absent if it is not there:
// - an opening, or a dimension of a wall: that wall's widths;
// - a kitchen unit: the first worktop that rests on it, its top being worked out in the
//   drawing's context (`ctx`);
// - an attached label: what the centre of the element it is attached to is computed from,
//   less an item's position;
// - a staircase starting on another: that staircase;
// - a compass: the file's north;
// - a shape: its `siblings`, the lines of its grid or the fill of its arc;
// - a label or dimension whose residue names a SimpleDraw element: what holds it (`named`).
// `first` finds elements of `doc` by id; a caller asking for many elements of one document
// gives the same one each time.
export function readsOf (list: string, el: JsonObject, doc: JsonObject, ctx: ItemContext, named?: NamedByResidue, first: ElementsById = elementsById(doc), siblings: readonly string[] = []): ReadElement[] {
  switch (list) {
    case 'compasses':
      return [{ id: METADATA_KEY, kind: 'metadata', element: isJsonObject(doc.metadata) ? doc.metadata : undefined, read: readBy('file-metadata') }]
    case 'shapes':
      return siblings.map(id => ({ id, kind: 'shape', element: first.inList('shapes', id)?.el, read: 'core' }))
    case 'stairs': {
      const from = el.from
      if (!isJsonObject(from) || !isString(from.stair)) return []
      return [{ id: from.stair, kind: 'stair', element: first.inList('stairs', from.stair)?.el, read: readBy('from-stair') }]
    }
    case 'labels': {
      const a = el.attachment
      if (!isJsonObject(a) && named !== undefined) return [readNamed('attached-stair', named, first)]
      if (!isJsonObject(a) || !isString(a.element)) return []
      const target = first.named(a.element)
      // A level or a view has no centre, which reading it refuses.
      const kind = target === undefined ? 'item' : Object.hasOwn(ELEMENT_DEFS, target.list) ? ELEMENT_DEFS[target.list] as ElementKind : 'level'
      return [{ id: a.element, kind, element: target?.el, read: readBy('attachment-target') }]
    }
    case 'items': {
      const type = sdTypeOf(el)
      if (type === undefined || !UNIT_TYPES.has(type.itemType)) return []
      const w = worktopOver(el, Array.isArray(doc.worktops) ? doc.worktops : [], ctx)
      return [{ id: w !== undefined && typeof w.id === 'string' ? w.id : NO_WORKTOP_KEY, kind: 'worktop', element: w, read: readBy('run-worktop') }]
    }
    case 'dimensions': {
      const of = el.of
      if (!isJsonObject(of)) return named === undefined ? [] : [readNamed('measured-line', named, first)]
      return [{ id: isString(of.element) ? of.element : '', kind: 'wall', element: first.inList('walls', of.element)?.el, read: readBy('measured-wall') }]
    }
    case 'openings':
      return [{ id: isString(el.wall) ? el.wall : '', kind: 'wall', element: first.inList('walls', el.wall)?.el, read: readBy('host-wall') }]
    default:
      return []
  }
}

// A staircase's starting height: the height of the landing it starts on, else its
// `baseHeight`. The staircases that convert start on no loop. Each height is
// worked out once (`known`), down the chain of starts and back up it without
// recursion, so a long chain costs no more than its length. `firstById` holds the
// first staircase with each id, the one a start names.
function startHeight (stair: JsonObject, firstById: ReadonlyMap<string, JsonObject>, known: Map<JsonObject, number>): number {
  const startsOn = (s: JsonObject): { other: JsonObject, segment: number } | undefined => {
    const f = s.from
    const other = isJsonObject(f) && isString(f.stair) ? firstById.get(f.stair) : undefined
    return other !== undefined && isJsonObject(f) && typeof f.segment === 'number' ? { other, segment: f.segment } : undefined
  }
  const chain: JsonObject[] = []
  const seen = new Set<JsonObject>()
  for (let at: JsonObject | undefined = stair; at !== undefined && !known.has(at) && !seen.has(at); at = startsOn(at)?.other) {
    seen.add(at)
    chain.push(at)
  }
  for (const s of chain.reverse()) {
    const on = startsOn(s)
    known.set(s, on !== undefined && known.has(on.other) ? landingHeight(on.other, known.get(on.other)!, on.segment) : typeof s.baseHeight === 'number' ? s.baseHeight : 0)
  }
  return known.get(stair)!
}

type HeldIds = Pick<ReadonlySet<string>, 'has'>

// Why a wall residue's `ids` cannot name its points, or undefined: each name must
// be an id SimpleDraw loads a point under, and not an id another element is
// rebuilt under (`others`).
function pointNamesProblem (ids: readonly string[], others: HeldIds): string | undefined {
  const bad = ids.find(n => !ID_CHARACTERS.test(n) || elementRefusal('points', { id: n, type: 'point', x: 0, y: 0 }) !== undefined || others.has(n))
  return bad === undefined ? undefined : `ids names ${JSON.stringify(bad)}, which is not a point id`
}

// Why a shape residue's `ids` cannot name what it rebuilds, or undefined. `own` is the
// shape's id, and `set` the residue's entries, which can give a point its own place.
function shapeNamesProblem (shape: JsonObject, ids: readonly string[], own: string, others: HeldIds, set: Readonly<Record<string, Json>>): string | undefined {
  if (shape.kind === 'ellipse') return 'ids names lines or points, and an ellipse makes none'
  if (shape.kind !== 'curve') return chainProblem(shape, ids, own, others, set)
  const knots = curveKnots(shape).length
  return ids.length === knots ? pointNamesProblem(ids, others) : `ids names ${ids.length} points, and the curve has ${knots}`
}

// Why a chain residue's `ids` cannot name its lines and points, or undefined: as many
// as the outline has, each named once; the lines ids SimpleDraw loads a line under, the
// first the shape's own; and the points as a wall's are.
function chainProblem (shape: JsonObject, ids: readonly string[], own: string, others: HeldIds, set: Readonly<Record<string, Json>>): string | undefined {
  const { lines } = outlineOf(shape, ids)
  const problem = chainNamesProblem(shape, ids, id => ['x', 'y'].every(axis => typeof set[formatPointer([id, axis])] === 'number'))
  if (problem !== undefined) return problem
  const bad = ids.slice(0, lines).find((n, k) => !ID_CHARACTERS.test(n) || elementRefusal('lines', { id: n, type: 'line', start: 'p-a', end: 'p-b' }) !== undefined || (k === 0 ? n !== own : others.has(n)))
  return bad === undefined ? pointNamesProblem(ids.slice(lines), others) : `ids names ${JSON.stringify(bad)}, which cannot name a line of this outline`
}

// Why a staircase residue's `ids` cannot name its later parts, or undefined: each
// name must be an id SimpleDraw loads a staircase under, named once, and not the
// staircase's own id. A name another element holds is set aside, not this.
function partNamesProblem (ids: readonly string[], own: string): string | undefined {
  const part = (n: string): JsonObject => ({ id: n, type: 'item', itemType: 'staircase', x: 0, y: 0, width: 1, length: 1 })
  const bad = ids.find((n, i) => !ID_CHARACTERS.test(n) || elementRefusal('items', part(n)) !== undefined || n === own || ids.indexOf(n) !== i)
  return bad === undefined ? undefined : `ids names ${JSON.stringify(bad)}, which cannot name a staircase part`
}

// Why a residue's `ids` cannot name what its element rebuilds, or undefined. `others` are
// the ids other elements are rebuilt under, and `linesNamed` the lines the shapes before
// this one name.
function namesProblem (list: string, el: JsonObject, own: string, r: Residue, others: ReadonlySet<string>, linesNamed: ReadonlySet<string>): string | undefined {
  if (r.ids === undefined) return undefined
  switch (list) {
    case 'walls': return pointNamesProblem(r.ids, others)
    case 'stairs': return partNamesProblem(r.ids, own)
    case 'shapes': return shapeNamesProblem(el, r.ids, own, { has: n => others.has(n) || linesNamed.has(n) }, r.set ?? {})
    default: return undefined
  }
}

// A residue less its entries on the pointers `on` picks, each of which is given to `ignore`.
function withoutEntries (r: Residue, on: (pointer: string) => boolean, ignore: (part: 'set' | 'unset', pointer: string) => void): Residue {
  const kept: Residue = { ...r }
  if (r.set !== undefined) {
    kept.set = Object.fromEntries(Object.entries(r.set).filter(([p]) => !on(p)))
    for (const p of Object.keys(r.set)) if (on(p)) ignore('set', p)
  }
  if (r.unset !== undefined) {
    kept.unset = r.unset.filter(p => !on(p))
    for (const p of r.unset) if (on(p)) ignore('unset', p)
  }
  return kept
}

// Sets aside each name a staircase's residue gives a later part when another element holds
// that id: one another element is rebuilt under (`others`), a point (of a wall's or shape's
// residue, or of the file residue), or a part an earlier staircase names, in OFP's order. The
// part takes a new id, and the residue's entries on the name are reported as ignored; the
// rest of the residue applies.
function setAsideNames (sources: Source[], others: ReadonlySet<string>, filePoints: readonly string[]): IgnoredEntry[] {
  const held = new Set<string>([...others, ...filePoints])
  for (const s of sources) if (s.list === 'walls' || s.list === 'shapes') for (const n of s.names ?? []) if (n !== undefined) held.add(n)
  const ignored: IgnoredEntry[] = []
  for (const s of sources) {
    if (s.list !== 'stairs' || s.names === undefined) continue
    const aside = new Set(s.names.filter((n): n is string => n !== undefined && held.has(n)))
    for (const n of s.names) if (n !== undefined && !aside.has(n)) held.add(n)
    if (aside.size === 0) continue
    s.names.forEach((n, k) => {
      if (n !== undefined && aside.has(n)) ignored.push({ part: 'ids', pointer: n, reason: `${s.id}'s residue names part ${k + 2} ${n}, which another element holds; the part takes a new id` })
    })
    s.names = s.names.map(n => (n !== undefined && aside.has(n) ? undefined : n))
    const on = (p: string): boolean => aside.has(tokensOf(p)?.[0] ?? '')
    s.residue = withoutEntries(s.residue as Residue, on, (part, pointer) => { ignored.push({ part, pointer, reason: `it is on a name of ${s.id}'s residue that was set aside` }) })
  }
  return ignored
}

// Takes out of each wall residue that applies its entries on the length fields of a track
// that an OFP dimension of the wall names. A residue the export wrote holds no such entry,
// since its dimensions carry their own, so another tool added the dimension or moved it to
// that track, and its edit wins. Each entry is noted as ignored, by wall.
function yieldToDimensions (sources: Source[]): IgnoredEntry[] {
  const ignored: IgnoredEntry[] = []
  const walls = firstByKey(sources.filter(s => s.list === 'walls'), s => s.id)
  const keys = new Map<string, Set<string>>()
  for (const s of sources) {
    if (s.list !== 'dimensions' || !isJsonObject(s.el.of)) continue
    const w = walls.get((s.el.of as JsonObject).element as string)
    if (w === undefined) continue
    const edge = ((s.el.of as JsonObject).edge ?? 'reference') as Edge
    const t = trackOf(edge, widthOf(w.el.leftWidth), widthOf(w.el.rightWidth))
    keys.set(w.id, new Set([...(keys.get(w.id) ?? []), ...trackLengthKeys(t)]))
  }
  for (const [id, ks] of keys) {
    const w = walls.get(id)!
    if (w.residue === undefined || isMalformed(w.residue) || !w.matched) continue
    const on = (p: string): boolean => {
      const t = tokensOf(p)
      return t !== undefined && t.length > 1 && t[0] === id && ks.has(t[1])
    }
    w.residue = withoutEntries(w.residue, on, (part, pointer) => { ignored.push({ part, pointer, reason: `a dimension of ${id} in core sets that track`, replacedOn: id }) })
  }
  return ignored
}

// The OFP elements that convert, with what their residues give. With `names`, the export's
// rebuild of its own core, there are no residues to read and every element is its own.
// `setAside` lists the residue entries not applied, and `partsGone` the shapes missing from a
// group whose other parts are there.
function sourcesOf (read: ReadOfp, names: Names | undefined, ctx: ItemContext): { sources: Source[], setAside: IgnoredEntry[], partsGone: string[] } {
  // In OFP's list order, never the order of the file's keys, which JSON gives no
  // meaning: the arrays are rebuilt in this order.
  const rank = (list: string): number => FIRST_ID_ORDER.indexOf(list)
  const refs = convertedOfpElements(read.doc, read.collapsed).sort((a, b) => rank(a.list) - rank(b.list) || a.index - b.index)
  const seen = refs.map(ref => {
    const el = (read.doc[ref.list] as JsonObject[])[ref.index]
    const asRead = (read.asRead[ref.list] as JsonObject[])[read.origin?.get(ref.list)?.[ref.index] ?? ref.index]
    // A worktop makes no SimpleDraw element, so it carries no residue.
    const ext = ref.list !== 'worktops' && isJsonObject(asRead.extensions) ? asRead.extensions.simpledraw : undefined
    const residue = names === undefined ? asResidue(ext) : undefined
    // An item another tool gave a new type is that tool's: its type wins, and its
    // residue does not apply.
    const matched = residue !== undefined && !(ref.list === 'items' && retyped(el)) && fingerprintOf(ref.list, asRead, read, ctx, residue) === residue.fp
    return { ref, el, id: read.fileIds?.get(el) ?? el.id as string, ext, residue, matched }
  })
  // The ids other elements are rebuilt under: an OFP id with SimpleDraw's form for
  // its kind, the id of an element whose residue applies, and the id of a
  // file-residue element that is not a point. Any other OFP id is given a new one,
  // so a point name equal to it cannot clash.
  const others = new Set<string>()
  for (const r of seen) {
    const prefix = prefixOf(r.ref.list, r.el, read.chains?.has(r.el))
    if (prefix === undefined || hasForm(r.id, prefix) || (r.matched && !isMalformed(r.residue!))) others.add(r.id)
  }
  for (const e of read.fileResidue?.elements ?? []) if (isJsonObject(e) && isString(e.id) && e.type !== 'point') others.add(e.id)
  // The lines the shapes so far name: a later one cannot name them again.
  const linesNamed = new Set<string>()
  const sources: Source[] = seen.map(({ ref, el, id, ext, residue: found, matched }) => {
    const by = `${ref.list}[${ref.index}]`
    if (names !== undefined) return { list: ref.list, index: ref.index, id, by, el, matched: true, onlyFp: false, names: names.get(id) }
    let residue = found
    if (residue === undefined) return { list: ref.list, index: ref.index, id, by, el, matched: false, onlyFp: false }
    // A later element with an id already used is given a new id; its residue names
    // the first's, so it is another tool's element.
    if (read.later?.has(el) === true) {
      const onlyFp = holdsOnlyEvidence(ext)
      return { list: ref.list, index: ref.index, id, by, el, matched: false, onlyFp: false, ...(onlyFp ? {} : { laterResidue: true }) }
    }
    const problem = isMalformed(residue) ? undefined : namesProblem(ref.list, el, id, residue, others, linesNamed)
    if (problem !== undefined) residue = { fp: residue.fp, malformed: problem }
    const onlyFp = holdsOnlyEvidence(ext)
    const given = matched && !isMalformed(residue) ? residue.ids : undefined
    if (given !== undefined && ref.list === 'shapes' && el.kind !== 'curve') for (const n of given.slice(0, outlineOf(el, given).lines)) linesNamed.add(n)
    return { list: ref.list, index: ref.index, id, by, el, residue, matched, onlyFp, ...(given !== undefined ? { names: given } : {}) }
  })
  if (names !== undefined) return { sources, setAside: [], partsGone: [] }
  const partsGone = settleGroups(sources)
  const filePoints = (read.fileResidue?.elements ?? []).filter((e): e is JsonObject => isJsonObject(e) && isString(e.id) && e.type === 'point').map(e => e.id as string)
  return { sources, setAside: [...setAsideNames(sources, others, filePoints), ...yieldToDimensions(sources)], partsGone }
}

// The ids a residue that applies gives back: its element's own, the names in its `ids`, and
// the element each of its entries names. An entry that removes a whole element gives nothing
// back: the element it removes is one the rebuild makes, under a new id.
function residueClaims (s: Source): string[] {
  const out = [s.id, ...(s.names ?? []).filter((n): n is string => n !== undefined)]
  // A dimension's entries are on its line, which its wall or shape names.
  if (s.list === 'dimensions') return out
  if (s.residue !== undefined && !isMalformed(s.residue)) {
    const unset = new Set(s.residue.unset ?? [])
    for (const p of [...Object.keys(s.residue.set ?? {}), ...unset]) {
      const t = tokensOf(p)
      if (t !== undefined && (t.length > 1 || (t.length === 1 && !unset.has(p)))) out.push(t[0])
    }
  }
  return out
}

type End = 'start' | 'end'
interface WallEnd { s: Source, end: End, at: [number, number], name?: string, point?: string, group: number }

// A report line for an OFP element: its key, the element, and how many it counts, where that
// is not one.
type SourceLine = [key: string, s: Source, count?: number]

// The places the file's corners link wall ends to, however far apart the ends lie: the place
// an end is at, and how many ends, of which walls, are at each.
function linkedPlaces (walls: readonly Source[], firstById: ReadonlyMap<string, Source>): { placeOf: (s: Source, end: End) => string, atPlace: ReadonlyMap<string, { ends: number, walls: Source[] }> } {
  const link = new Map<string, string>()
  const placeOf = (s: Source, end: End): string => {
    let k = `${s.by}:${end}`
    while (link.has(k)) k = link.get(k)!
    return k
  }
  for (const s of walls) {
    for (const c of connectionsOf(s.el)) {
      if ((c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end') || !isString(c.to)) continue
      const other = firstById.get(c.to)
      if (other === undefined || other === s) continue
      const [x, y] = [placeOf(s, c.at), placeOf(other, c.toEnd)]
      if (x !== y) link.set(x, y)
    }
  }
  const atPlace = new Map<string, { ends: number, walls: Source[] }>()
  for (const s of walls) {
    for (const end of ['start', 'end'] as const) {
      const at = atPlace.get(placeOf(s, end)) ?? { ends: 0, walls: [] }
      at.ends++
      if (!at.walls.includes(s)) at.walls.push(s)
      atPlace.set(placeOf(s, end), at)
    }
  }
  return { placeOf, atPlace }
}

// The report lines for each wall connection of the file that SimpleDraw does not draw as OFP
// joins it, found by comparing them with SimpleDraw's own joins of the walls as rebuilt
// (`joins`). A corner is counted once however many of its walls state it, on the first that
// does. By key:
// - `corner-too-far`: its ends were too far apart to be brought to one point.
// - `three-ends-unjoined`: the same, where corners link three or more ends. Each place is
//   counted once, and each of its walls listed once.
// - `three-walls`: three or more walls meet there, and are cut square. Each is listed once.
// - `twist-kept`: the walls run head to head or tail to tail, and are drawn with a notch. Not
//   listed where both are SimpleDraw's own, which drew that notch before.
// - `corner-ending`: a wall's own residue gives its end there a cap or arrowhead, and
//   SimpleDraw then cuts the corner square.
// - `corner-unstated`: a corner the arrangement added (`unstated`). Each wall is listed once.
//   Where SimpleDraw cuts both ends square, its mitre being too long, the walls are drawn as
//   the file draws them, and there is no line.
// - `t-unjoined`: a T whose end SimpleDraw does not join to the wall it names, and which it
//   draws otherwise for that.
// A corner or T the arrangement left as too short to join (`tooShort`) has its line there.
function connectionLines (sources: readonly Source[], joins: Joins, lineOf: ReadonlyMap<Source, string>, ends: readonly WallEnd[], foreign: (s: Source) => boolean, own: (s: Source) => boolean, tooShort: ReadonlySet<string>, unstated: ReadonlySet<JsonObject>): SourceLine[] {
  const walls = sources.filter(s => s.list === 'walls')
  if (!walls.some(s => Array.isArray(s.el.connections) && s.el.connections.length > 0)) return []
  const corner = (a: string, ae: End, b: string, be: End): string => [`${a}:${ae}`, `${b}:${be}`].sort().join('|')
  const drawn = new Set<string>()
  for (const [w, cs] of joins.connections) for (const c of cs) drawn.add(c.toEnd !== undefined ? corner(w, c.at, c.to, c.toEnd) : `${w}:${c.at}>${c.to}`)
  const firstById = firstByKey(walls, s => s.el.id as string)
  const capped = new Set(joins.table.lines.flatMap(l => (['start', 'end'] as const).filter(e => l.ending[e]).map(e => `${l.id}:${e}`)))
  const byEnd = new Map(ends.map(e => [`${e.s.by}:${e.end}`, e]))
  const endOf = (s: Source, end: End): WallEnd => byEnd.get(`${s.by}:${end}`)!
  const { placeOf, atPlace } = linkedPlaces(walls, firstById)
  const unjoined = new Set<string>()
  // The walls with an end in each group of ends.
  const meeting = new Map<number, Set<Source>>()
  for (const e of ends) if (e.s.list === 'walls') meeting.set(e.group, (meeting.get(e.group) ?? new Set()).add(e.s))
  const out: SourceLine[] = []
  const seen = new Set<string>()
  const cutSquare = new Set<Source>()
  const added = new Map<Source, number>()
  for (const s of walls) {
    for (const c of connectionsOf(s.el)) {
      if ((c.at !== 'start' && c.at !== 'end') || !isString(c.to)) continue
      const other = firstById.get(c.to)
      if (other === undefined || other === s) continue
      const [a, b] = [lineOf.get(s)!, lineOf.get(other)!]
      if (c.toEnd !== 'start' && c.toEnd !== 'end') {
        const key = `${a}:${c.at}>${b}`
        if (seen.has(key)) continue
        seen.add(key)
        if (tooShort.has(`${s.index}:${c.at}`)) continue
        // SimpleDraw mitres an end with another within NEAR_END of it, which `apart` allows
        // for. Between two walls of its own, its export has already listed what that draws.
        const cut = own(s) && own(other) ? {} : { apart: true }
        if (!drawn.has(key) && !outlineKept(joins.body(a, cut), joins.body(b, cut), c.at)) out.push(['t-unjoined', s])
        continue
      }
      const key = corner(a, c.at, b, c.toEnd)
      if (seen.has(key)) continue
      seen.add(key)
      if (drawn.has(key)) {
        if (unstated.has(c)) added.set(s, (added.get(s) ?? 0) + 1)
        if (c.at === c.toEnd && (foreign(s) || foreign(other))) out.push(['twist-kept', s])
        continue
      }
      const group = endOf(s, c.at).group
      if (tooShort.has(`${s.index}:${c.at}`) && tooShort.has(`${other.index}:${c.toEnd}`)) continue
      if (group !== endOf(other, c.toEnd).group) {
        const place = placeOf(s, c.at)
        if (atPlace.get(place)!.ends >= 3) unjoined.add(place)
        else out.push(['corner-too-far', s])
        continue
      }
      const met = meeting.get(group) ?? new Set<Source>()
      if (met.size < 3 && (capped.has(`${a}:${c.at}`) || capped.has(`${b}:${c.toEnd}`))) { out.push(['corner-ending', s]); continue }
      if (met.size >= 3) for (const w of met) if (!cutSquare.has(w)) { cutSquare.add(w); out.push(['three-walls', w]) }
    }
  }
  for (const [s, count] of added) out.push(['corner-unstated', s, count])
  // A wall's two ends may both be at such places, and it is still listed once.
  const listed = new Map<Source, [string, Source, number]>()
  for (const place of unjoined) {
    const { walls: at } = atPlace.get(place)!
    for (const w of at) {
      if (listed.has(w)) continue
      const line: [string, Source, number] = ['three-ends-unjoined', w, 0]
      listed.set(w, line)
      out.push(line)
    }
    listed.get(at[0])![2]++
  }
  return out
}

// Whether a T SimpleDraw does not join still fills the outline OFP draws: the
// joining wall's body as SimpleDraw draws it (its end square, or mitred where it
// shares a corner), from the host's near face to that end, lies within the host's
// body, so the two bodies overlap exactly where OFP trims one to the other. The
// near face is the host's face on the side of the joining wall's other end; for a
// host parallel to the joining wall, the host's end nearer that other end.
function outlineKept (joining: WallBody | undefined, host: WallBody | undefined, at: End): boolean {
  if (joining === undefined || host === undefined) return false
  const dir = unit(sub(host.end, host.start))
  const own = unit(sub(joining.end, joining.start))
  if (dir === undefined || own === undefined) return false
  const length = distance(host.start, host.end)
  const u = (p: Vec): number => dot(sub(p, host.start), dir)
  const d = (p: Vec): number => cross(dir, sub(p, host.start))
  const far = at === 'end' ? joining.start : joining.end
  let outside: (p: Vec) => number
  if (Math.abs(cross(dir, own)) > ANGLE_EPSILON) {
    const side = d(far) >= 0 ? 1 : -1
    const near = side > 0 ? host.left : host.right
    outside = p => side * d(p) - near
  } else {
    const uf = u(far)
    outside = uf < 0 ? p => -u(p) : uf > length ? p => u(p) - length : () => -1
  }
  const kept = clipped(joining.corners, outside)
  const e = POINT_SHARING
  return kept.length > 0 && kept.every(p => u(p) >= -e && u(p) <= length + e && d(p) <= host.left + e && d(p) >= -host.right - e)
}

// The part of a convex polygon where `outside` is at most 0.
function clipped (poly: readonly Vec[], outside: (p: Vec) => number): Vec[] {
  const out: Vec[] = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const [fp, fq] = [outside(p), outside(q)]
    if (fp <= 0) out.push(p)
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) out.push(add(p, scale(sub(q, p), fp / (fp - fq))))
  }
  return out
}

export { wallEndLookups }

// What an element makes that its residue may discard, with the report lines for it.
interface Discarded { elements: string[], lines: ElementLine[] }

export interface RebuildOptions {
  // Test only: the stair-pattern tolerance, so a test can show what the residue absorbs when
  // it is 0.
  stairPattern?: number
  // `false` leaves out the report of elements drawn in another order, for a rebuild whose
  // arrays are not yet in the file's order.
  drawingOrder?: boolean
  // The export's check of the file it has just written: every element is SimpleDraw's, with
  // or without a residue.
  own?: boolean
  repairs?: RepairOptions
  arranged?: Arranged
  // OFP elements the arrangement found no place for.
  unplaced?: ReadonlySet<JsonObject>
  // The files of the package the document came in.
  assets?: AssetSource
}

export interface RebuiltElements extends Rebuilt {
  changed: string[]
  rotationsTooLarge: RebuildNotes['rotationsTooLarge']
  treadsClamped: RebuildNotes['treadsClamped']
  madeFrom: Map<string, MadeFrom>
  parts: GroupPart[]
  worktopsUnmatched: Source[]
  namesSetAside: IgnoredEntry[]
  lines: ElementLine[]
  unapplied: { carrier: string, reason: string }[]
  // Each shape's points as it alone rebuilds them, by the shape's id.
  ownPoints: Map<string, ById>
  // What a dimension between two points, a grid's line or an arc's fill makes, by its id.
  discarded: Map<string, Discarded>
  // The report lines that depend on how SimpleDraw joins (`joins`) or measures (`dimensions`)
  // the lines as they finally stand: `finished`, with every residue that applies (`applied`,
  // by OFP id) in it, and what those discard out of it.
  asDrawn: (finished: ById, applied: ReadonlySet<string>, what: 'joins' | 'dimensions') => ElementLine[]
}

// The ids of the walls something hangs on: an opening, a hosted item or a dimension.
function hungOnWalls (doc: JsonObject): Set<string> {
  const out = new Set<string>()
  const each = (list: string, on: (el: JsonObject) => Json | undefined): void => {
    for (const el of Array.isArray(doc[list]) ? doc[list] as Json[] : []) {
      const id = isJsonObject(el) ? on(el) : undefined
      if (isString(id)) out.add(id)
    }
  }
  each('openings', el => el.wall)
  each('items', el => (isJsonObject(el.host) ? el.host.wall : undefined))
  each('dimensions', el => (isJsonObject(el.of) ? el.of.element : undefined))
  return out
}

// The ends of walls and separators, in groups: two ends a corner joins, within POINT_SHARING
// of each other, are in one group and share a point. A separator shares points only with
// other separators, and an open wall drawn as a plain line (`railings`) only with others drawn
// so.
function groupedEnds (walls: readonly Source[], railings: ReadonlySet<Source>): { ends: WallEnd[], endsOfWall: (s: Source) => WallEnd[], endsInGroup: (group: number) => WallEnd[] } {
  const ends: WallEnd[] = walls.flatMap(s => (['start', 'end'] as const).map((end, k) => {
    const at = s.el[end] as [number, number]
    const name = s.names?.[k]
    return { s, end, at: [at[0], at[1]] as [number, number], ...(isString(name) ? { name } : {}), group: -1 }
  }))
  const parent = ends.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const endOf = new Map(ends.map((e, i) => [`${e.s.by}:${e.end}`, i]))
  const firstById = firstByKey(walls, s => `${s.list}:${s.el.id as string}`)
  for (const s of walls) {
    for (const c of connectionsOf(s.el)) {
      if ((c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end') || !isString(c.to)) continue
      const other = firstById.get(`${s.list}:${c.to}`)
      if (other === undefined || other === s || railings.has(other) !== railings.has(s)) continue
      const a = endOf.get(`${s.by}:${c.at}`)!
      const b = endOf.get(`${other.by}:${c.toEnd}`)!
      if (Math.hypot(ends[a].at[0] - ends[b].at[0], ends[a].at[1] - ends[b].at[1]) <= POINT_SHARING) parent[find(a)] = find(b)
    }
  }
  ends.forEach((e, i) => { e.group = find(i) })
  const byWall = new Map<Source, WallEnd[]>()
  const byGroup = new Map<number, WallEnd[]>()
  for (const e of ends) {
    const own = byWall.get(e.s)
    if (own === undefined) byWall.set(e.s, [e])
    else own.push(e)
    const group = byGroup.get(e.group)
    if (group === undefined) byGroup.set(e.group, [e])
    else group.push(e)
  }
  // Each lookup counts the ends it hands over, for the test that they grow with the walls.
  const counted = (found: WallEnd[]): WallEnd[] => {
    wallEndLookups.ends += found.length
    return found
  }
  return { ends, endsOfWall: s => counted(byWall.get(s) ?? []), endsInGroup: group => counted(byGroup.get(group)!) }
}

// The elements rebuilt from core, before any residue, in the drawing's context (`header`).
// A residue that applies names its elements; every other element is named by ids.ts. Each
// OFP list has a rule below. Openings and dimensions, which hang on walls, and worktops,
// which are absorbed into kitchen units, come after the lists they need.
export function rebuildElements (read: ReadOfp, header: JsonObject, names?: Names, options: RebuildOptions = {}): RebuiltElements {
  const ctx = openingContext(header)
  const ictx = itemContext(header)
  const found = sourcesOf(read, names, ictx)
  const sources = found.sources.filter(s => options.unplaced?.has(s.el) !== true)
  const setAside = found.setAside
  const usable = (s: Source): boolean => s.matched && (s.residue === undefined || !isMalformed(s.residue))
  // Another tool's element, as far as the import can tell. Where SimpleDraw draws one
  // otherwise than it says, that is reported; SimpleDraw's own, read back, draw as they did.
  const foreign = (s: Source): boolean => names === undefined && options.own !== true && !(usable(s) && s.residue !== undefined)
  // Whether the package holds another file than the export put there, or one that could not be
  // read to tell. With no file, or no hash to compare it with, the answer is no.
  const hashes = new Map<string, string | undefined>()
  const pictureReplaced = (s: Source): boolean => {
    const wrote = s.residue !== undefined && !isMalformed(s.residue) ? s.residue.picture : undefined
    if (wrote === undefined) return false
    const src = s.el.src as string
    if (!hashes.has(src)) {
      const held = options.assets?.(src)
      hashes.set(src, held === undefined || held === 'unread' ? held : sha256Hex(held))
    }
    return hashes.get(src) !== undefined && hashes.get(src) !== wrote
  }
  const ids = new Ids()
  for (const s of sources) if (usable(s)) for (const id of residueClaims(s)) ids.claim(id, s.by)
  for (const s of sources) ids.claim(s.id, s.by)
  for (const e of read.fileResidue?.elements ?? []) if (isJsonObject(e) && isString(e.id)) ids.claim(e.id, 'elements')
  // A text naming each level, named before the elements, as levels are listed first.
  const levelTexts = (options.arranged?.levelTexts ?? []).map(t => ({ ...t, sdId: ids.fresh('t', t.id) }))

  // Another tool's open walls (railings and balustrades) that nothing hangs on are drawn as
  // plain lines: SimpleDraw's walls are all full height and solid.
  const hung = hungOnWalls(read.doc)
  const railings = new Set(sources.filter(s => s.list === 'walls' && s.el.construction === 'open' && foreign(s) && !(isString(s.el.id) && hung.has(s.el.id))))
  const { ends, endsOfWall, endsInGroup } = groupedEnds(sources.filter(s => s.list === 'walls' || s.list === 'separators'), railings)

  // Another tool's furniture SimpleDraw draws as parts of one another (fitted.ts).
  const itemSources = sources.filter(s => s.list === 'items')
  const fitIndex = new Map(itemSources.map((s, i) => [s, i]))
  const labelled = new Set((Array.isArray(read.doc.labels) ? read.doc.labels : []).flatMap(l => (isJsonObject(l) && isJsonObject(l.attachment) && isString(l.attachment.element) ? [l.attachment.element] : [])))
  // An item SimpleDraw wrote (its vendor) keeps what SimpleDraw stored, residue or not.
  const fitted = (s: Source): boolean => foreign(s) && s.el.vendor !== 'simpledraw'
  const fitting = fitItems(itemSources.map((s, index) => ({ index, el: s.el, sdType: sdTypeOf(s.el)?.itemType, foreign: fitted(s), attached: isString(s.el.id) && labelled.has(s.el.id) })), ictx,
    (o, itemType) => rebuildItem(o, '', { itemType, extra: sdTypeOf(o)?.extra ?? {} }, ictx))
  const worktopEls = sources.filter(s => s.list === 'worktops').map(s => s.el)
  const unitEls = itemSources.filter(s => UNIT_TYPES.has(sdTypeOf(s.el)?.itemType ?? '')).map(s => s.el)

  // A wall end takes the point its residue names, if no earlier end has claimed that name
  // from another place. Named ends come first, so that an end with no name can take the point
  // of a named one it is joined to.
  const claims = new PointIds()
  const pointAt = new Map<string, [number, number]>()
  for (const e of ends) {
    if (e.name === undefined || !claims.claim(e.name, e.at)) continue
    e.point = e.name
    if (!pointAt.has(e.name)) pointAt.set(e.name, e.at)
  }

  const elements: ById = {}
  const owners = new Map<string, Set<string>>()
  const madeFrom = new Map<string, MadeFrom>()
  const made = (sdId: string, s: Source, fields: Record<string, string>): void => {
    if (!madeFrom.has(sdId)) madeFrom.set(sdId, { list: s.list, index: s.index, id: s.id, fields })
  }
  const own = (sdId: string, by: string): void => {
    const set = owners.get(sdId)
    if (set) set.add(by)
    else owners.set(sdId, new Set([by]))
  }
  const groupPoint = new Map<number, string>()
  // Each wall's and separator's line, as rebuilt.
  const lineOf = new Map<Source, string>()
  const ownPoints = new Map<string, ById>()
  const discarded = new Map<string, Discarded>()
  const units: OfpUnit[] = []
  const unitSource = new Map<string, Source>()
  // The first wall with each OFP id, as rebuilt: the wall an opening names.
  const hosts = new Map<string, RebuiltHost>()
  const inDoc = elementsById(read.doc)
  // Each attached text, with the element it is attached to; the SimpleDraw item each
  // item, shape or area is, both by its list and place in it.
  const attachedTo = new Map<string, string>()
  const itemIds = new Map<string, string>()
  const treadsClamped: RebuildNotes['treadsClamped'] = []
  // Each staircase's parts as rebuilt, and the id of each one's first part.
  const partsBuilt = new Map<Source, JsonObject[]>()
  const firstStairById = firstByKey(stairsOf(read.doc).filter(st => isString(st.id)), st => st.id as string)
  const startHeights = new Map<JsonObject, number>()
  const firstPartOf = new Map<Source, string>()
  // Report lines for what an element loses, or holds in another form.
  const lines: ElementLine[] = []
  const placeOf = (s: Source): Omit<ElementLine, 'key'> => placeAsRead(read, s.list, s.index)
  const note = (key: string, s: Source): void => { lines.push({ key, ...placeOf(s) }) }
  // The id of the SimpleDraw element an OFP element comes back as: its own where its residue
  // applies, else as ids.ts gives it, a new one being hashed from `name`.
  const mainId = (s: Source, prefix: Prefix, name = s.id): string => (usable(s) ? ids.take(s.id) : ids.own(s.id, prefix, s.by, name))
  // Records an element an OFP element makes, and the OFP property each of its numbers that
  // arithmetic makes comes from.
  const put = (el: JsonObject, s: Source, fields: Record<string, string>): void => {
    const id = el.id as string
    elements[id] = el
    own(id, s.id)
    made(id, s, fields)
  }

  // The point of a wall end with no name: that of a named end it is joined to, else its
  // group's, which is given a new id.
  const pointFor = (e: WallEnd): string => {
    const group = endsInGroup(e.group)
    const named = group.find(o => o.point !== undefined && o.name === o.point)
    if (named !== undefined) return named.point!
    let id = groupPoint.get(e.group)
    if (id === undefined) {
      const name = group.filter(o => o.point === undefined).map(o => `${o.s.id}:${o.end}`).sort()[0]
      id = ids.fresh('p', name)
      groupPoint.set(e.group, id)
      pointAt.set(id, e.at)
    }
    return id
  }

  const wallOrSeparator = (s: Source): void => {
    const lineId = mainId(s, PREFIX_OF.walls)
    const mine = endsOfWall(s)
    for (const e of mine) e.point ??= pointFor(e)
    const [start, end] = mine
    lineOf.set(s, lineId)
    const railing = railings.has(s)
    put(railing ? rebuildRailing(lineId, start.point!, end.point!) : s.list === 'walls' ? rebuildWall(s.el, lineId, start.point!, end.point!) : rebuildSeparator(lineId, start.point!, end.point!), s, {})
    if (s.list === 'separators') note('separator', s)
    if (railing) note('wall-open-line', s)
    if (s.list === 'walls' && !railing && !hosts.has(s.id)) hosts.set(s.id, { line: lineId, start: start.point!, end: end.point!, wall: s.el, height: wallHeight(s.el, read.doc) })
    for (const e of mine) {
      if (!Object.hasOwn(elements, e.point!)) elements[e.point!] = rebuildPoint(e.point!, pointAt.get(e.point!)!)
      own(e.point!, s.id)
      made(e.point!, s, { x: e.end, y: e.end })
    }
  }

  // A room is a text with its name, else its use, at its point: how SimpleDraw users name
  // rooms. A room with neither writes nothing.
  const room = (s: Source): void => {
    const content = isString(s.el.name) ? s.el.name : isString(s.el.use) ? s.el.use : undefined
    if (isString(s.el.use)) note('room-use', s)
    if (isJsonObject(s.el.floorFinish)) note('room-finish', s)
    if (content === undefined) { note('room-unnamed', s); return }
    const [x, y] = s.el.point as [number, number]
    put(nameText(mainId(s, PREFIX_OF.rooms), x, y, content), s, { x: 'point', y: 'point' })
    note('room-text', s)
  }

  // A floor opening's outline is a closed chain of plain lines: line k joins points k and
  // k + 1 of its ring, the last back to the first.
  const floorOpening = (s: Source): void => {
    const polygon = s.el.polygon as JsonObject
    const ring = polygon.outer as [number, number][]
    const lineIds = ring.map((_, k) => (k === 0 ? mainId(s, PREFIX_OF.floorOpenings, `${s.id}:1`) : ids.fresh('l', `${s.id}:${k + 1}`)))
    const pointIds = ring.map((_, k) => ids.fresh('p', `${s.id}:p${k + 1}`))
    ring.forEach((at, k) => { put(rebuildPoint(pointIds[k], at), s, { x: 'polygon', y: 'polygon' }) })
    lineIds.forEach((id, k) => {
      put({ id, type: 'line', start: pointIds[k], end: pointIds[(k + 1) % ring.length], draft: false, lineType: 'line', displayLayer: 'back' }, s, {})
    })
    note('floor-opening-outline', s)
    if (Array.isArray(polygon.holes) && polygon.holes.length > 0) note('shape-holes', s)
    if (isString(s.el.stair)) note('floor-opening-stair', s)
  }

  // A shape or area comes back as one of SimpleDraw's shapes where it is one, else as a curve
  // or as plain lines. An area's name is a text inside it. What a part of a group makes, with
  // its report lines, is noted as what its residue may discard.
  const shapeOrArea = (s: Source): void => {
    const from = lines.length
    const area = s.list === 'areas'
    if (area && isString(s.el.name) && s.el.name !== '') {
      const [x, y] = namePlace(s.el.polygon as JsonObject).map(roundLength)
      put(nameText(ids.fresh('t', `${s.id}.label`), x, y, s.el.name), s, { x: 'polygon', y: 'polygon' })
      note('area-name', s)
    }
    const isItem = read.chains?.has(s.el) !== true && shapeItem(s.list, s.el, '') !== undefined
    const elementIds = isItem ? [shapeAsItem(s)] : shapeAsLines(s)
    if (s.partOf !== undefined) discarded.set(s.id, { elements: elementIds, lines: lines.slice(from) })
  }

  const shapeAsItem = (s: Source): string => {
    const itemId = mainId(s, 'i')
    itemIds.set(s.by, itemId)
    const place = s.list === 'areas' ? 'polygon' : s.el.kind === 'ellipse' ? 'center' : 'outer'
    const [width, length] = s.el.kind === 'ellipse' ? ['radiusX', 'radiusY'] : [place, place]
    put(shapeItem(s.list, s.el, itemId)!, s, { x: place, y: place, width, length })
    if (s.list === 'areas') note('area-shape', s)
    return itemId
  }

  // The segments of a polyline or polygon, each a plain line sharing its points with the next,
  // or a curve through its points. A residue names the lines, then the points. Returns the ids
  // of the points and lines made, which the export's own parts of groups are made of; none of
  // those is a curve.
  const shapeAsLines = (s: Source): string[] => {
    const area = s.list === 'areas'
    if (area) note('area-lines', s)
    const curve = s.el.kind === 'curve'
    const outer = area ? { kind: 'polygon', outer: (s.el.polygon as JsonObject).outer } : s.el
    const outline = curve ? { at: curveKnots(s.el), lines: 0 } : outlineOf(outer, s.names?.filter(isString))
    const curveId = curve ? mainId(s, 'c') : undefined
    const lineIds = Array.from({ length: outline.lines }, (_, k) => {
      const name = s.names?.[k]
      if (name !== undefined) return ids.take(name)
      return k === 0 ? ids.own(s.id, PREFIX_OF.shapes, s.by, `${s.id}:1`) : ids.fresh('l', `${s.id}:${k + 1}`)
    })
    const set = s.residue !== undefined && !isMalformed(s.residue) ? s.residue.set ?? {} : {}
    const mine: ById = {}
    const pointIds = outline.at.map((at, k) => {
      const name = s.names?.[outline.lines + k]
      // A residue puts a point of a line with uneven sides back from the middle of the line to
      // its own place, by which its name is claimed: another line's end elsewhere can hold it.
      const stored = (axis: 'x' | 'y', v: number): number => {
        const x = name === undefined ? undefined : set[formatPointer([name, axis])]
        return typeof x === 'number' ? x : v
      }
      const claimed = name !== undefined && (claims.claim(name, [stored('x', at[0]), stored('y', at[1])], SHAPE_POINT_DISTANCE) || names !== undefined)
      const pointId = claimed ? ids.take(name) : ids.fresh('p', `${s.id}:p${k + 1}`)
      // The two ends of a loop that something else keeps open are one point. With uneven sides
      // core has them at two places, neither of them the point's, which its residue holds.
      const before = mine[pointId]
      mine[pointId] = rebuildPoint(pointId, at)
      if (before !== undefined && (before.x !== at[0] || before.y !== at[1])) { delete mine[pointId].x; delete mine[pointId].y }
      if (!Object.hasOwn(elements, pointId)) elements[pointId] = rebuildPoint(pointId, at)
      own(pointId, s.id)
      made(pointId, s, area ? { x: 'polygon', y: 'polygon' } : { x: 'points', y: 'points' })
      return pointId
    })
    ownPoints.set(s.id, mine)
    if (curveId !== undefined) {
      put(rebuildCurve(s.el, curveId, pointIds), s, {})
      return pointIds
    }
    lineIds.forEach((id, k) => { put(rebuildPlainLine(s.el, id, pointIds[k], pointIds[(k + 1) % pointIds.length], s.list), s, {}) })
    if (!area && isString(s.el.name) && lineIds.length > 0) elements[lineIds[0]].name = s.el.name
    return [...pointIds, ...lineIds]
  }

  const image = (s: Source): void => {
    const imageId = imageIdFrom(s.el.src)
    if (imageId === undefined) { note('image-outside', s); return }
    const itemId = mainId(s, PREFIX_OF.images)
    itemIds.set(s.by, itemId)
    put(rebuildImage(s.el, itemId, imageId), s, { x: 'position', y: 'position', width: 'width', length: 'height' })
    if (isAssetSrc(s.el.src) && (foreign(s) || pictureReplaced(s))) note('image-assets', s)
  }

  const compass = (s: Source): void => {
    const itemId = mainId(s, PREFIX_OF.compasses)
    itemIds.set(s.by, itemId)
    const north = isJsonObject(read.doc.metadata) ? read.doc.metadata.northAngle : undefined
    put(rebuildCompass(s.el, itemId, north), s, { x: 'position', y: 'position', width: 'size', length: 'size' })
  }

  const scaleBar = (s: Source): void => {
    const itemId = mainId(s, PREFIX_OF.scaleBars)
    itemIds.set(s.by, itemId)
    put(rebuildScaleBar(s.el, itemId, header.units), s, { x: 'position', y: 'position', width: 'length', length: 'length' })
  }

  const label = (s: Source): void => {
    const textId = mainId(s, PREFIX_OF.labels)
    // A text its residue attaches to a staircase part that several staircases name goes on the
    // one with the smallest id; the others' claim is not kept.
    const stairTarget = usable(s) && s.residue !== undefined && !isJsonObject(s.el.attachment) ? attachmentTargetOf(s.residue, s.id) : undefined
    if (stairTarget !== undefined && stairsOf(read.asRead).filter(st => st.id === stairTarget || residueNamesOf(st).includes(stairTarget)).length > 1) note('label-stair-ambiguous', s)
    // An attached label is placed at the centre of its item plus its offset, less how far
    // OFP's centre of a shape lies from its item's. The item's SimpleDraw id is put in once
    // every item is rebuilt.
    const target = isJsonObject(s.el.attachment) ? inDoc.named(s.el.attachment.element) : undefined
    if (target !== undefined) {
      const by = `${target.list}[${target.index}]`
      const shape = ['shapes', 'areas'].includes(target.list) ? elements[itemIds.get(by)!] : undefined
      const centre = (shape === undefined ? target.el.position : [shape.x, shape.y]) as [number, number]
      const off = shape === undefined ? undefined : centreOff(shape, target.list === 'areas' ? { kind: 'polygon', outer: (target.el.polygon as JsonObject).outer } : target.el)
      elements[textId] = rebuildText(s.el, textId, { id: '', centre, ...(off !== undefined ? { off } : {}) })
      attachedTo.set(textId, by)
    } else elements[textId] = rebuildText(s.el, textId)
    // A label another tool attached to a staircase, placed at its derived position, is
    // attached to the staircase's first part, where it stays.
    const onStair = options.arranged?.stairLabels.get(s.el)
    const stairSource = onStair === undefined ? undefined : sources.find(o => o.list === 'stairs' && o.el === onStair)
    const part = stairSource === undefined ? undefined : firstPartOf.get(stairSource)
    if (part !== undefined) {
      const t = elements[textId]
      const p = elements[part]
      t.attachment = { target: part, kind: 'centerOffset', params: { x: (t.x as number) - (p.x as number), y: (t.y as number) - (p.y as number) }, deps: [part] }
    } else if (onStair !== undefined) note('label-attachment', s)
    own(textId, s.id)
    const place = target !== undefined ? 'attachment' : 'position'
    made(textId, s, { x: place, y: place, fontSize: 'size' })
  }

  // Each part a staircase gives back, the first under the staircase's id, the later ones under
  // its residue's names or new ids.
  const staircase = (s: Source): void => {
    const parts = stairParts(s.el, options.stairPattern)
    const all = risersOf(s.el)
    const rise = typeof s.el.rise === 'number' ? s.el.rise : 0
    const colour = isJsonObject(s.el.treadFinish) ? ofpColour(s.el.treadFinish.color) : undefined
    const start = startHeight(s.el, firstStairById, startHeights)
    // The plan draws at most MAX_TREADS treads; the part keeps the flight's count.
    if (parts.some(p => p.treads > MAX_TREADS)) treadsClamped.push({ list: s.list, index: s.index, id: s.id })
    if (parts.some(lengthened)) note('stair-going-lengthened', s)
    // A flight with no landing one going after it is a part of one riser fewer: its top riser,
    // at the flight's top edge, SimpleDraw's 3D view does not draw.
    if (foreign(s) && parts.reduce((n, p) => n + p.rises, 0) < partRisers(s.el)) note('stair-top-riser', s)
    for (const key of stairSegmentLines(s.el)) note(key, s)
    // Another tool's landings are drawn one riser thick, as a flat part SimpleDraw draws as
    // a box of no height.
    const thick = foreign(s)
    if (thick && parts.some(p => landingThickened(p, rise, all))) note('stair-landing-thick', s)
    parts.forEach((p, k) => {
      const name = k === 0 ? undefined : s.names?.[k - 1]
      const partId = k === 0
        ? mainId(s, PREFIX_OF.stairs)
        : usable(s) && isString(name) ? ids.take(name) : ids.fresh(PREFIX_OF.stairs, `${s.id}#${k + 1}`)
      const part = rebuildStairPart(p, partId, start, rise, all, colour, thick)
      if (k === 0 && isString(s.el.name)) part.name = s.el.name
      if (k === 0) firstPartOf.set(s, partId)
      partsBuilt.set(s, [...(partsBuilt.get(s) ?? []), part])
      put(part, s, { x: 'start', y: 'start' })
    })
  }

  // A line noted once for an element, however many SimpleDraw elements it gives.
  const noted = new Set<string>()
  const noteOnce = (key: string, s: Source): void => {
    if (noted.has(`${key}\u0000${s.by}`)) return
    noted.add(`${key}\u0000${s.by}`)
    note(key, s)
  }
  // Another tool's unit or wardrobe gets its doors from its width, or none where its front
  // faces another unit.
  const fitDoors = (el: JsonObject, o: JsonObject, itemType: string, s: Source): void => {
    if (!fitted(s)) return
    const doors = doorsOf(o, itemType, unitEls)
    if (doors === undefined) return
    const a = el.itemAttributes as JsonObject
    if (doors === 0) noteOnce('unit-no-doors', s)
    else if (doors !== a.doors) noteOnce('unit-doors', s)
    a.doors = doors
  }
  const asUnit = (itemId: string, o: JsonObject, s: Source): void => {
    const u = ofpUnit(itemId, o, ictx)
    if (u !== undefined) { units.push(u); unitSource.set(u.key, s) }
  }

  const furniture = (s: Source): void => {
    const at = fitIndex.get(s)!
    if (fitting.chairAt.has(at)) { note('chair-at-table', s); return }
    const itemId = mainId(s, PREFIX_OF.items)
    itemIds.set(s.by, itemId)
    const type = sdTypeOf(s.el)
    if (type === undefined) { itemOfNoType(s, itemId); return }
    const pieces = fitting.pieces.get(at)
    if (pieces !== undefined) {
      note('unit-split', s)
      pieces.forEach((p, k) => {
        const id = k === 0 ? itemId : ids.fresh(PREFIX_OF.items, `${s.id}#${k + 1}`)
        const pieceType = sdTypeOf(p)!
        const el = rebuildItem(p, id, pieceType, ictx)
        if (k > 0) delete el.name
        fitDoors(el, p, pieceType.itemType, s)
        put(el, s, { x: 'position', y: 'position' })
        asUnit(id, p, s)
      })
      return
    }
    const flush = fitting.flush.get(at)
    const placed = flush === undefined ? s.el : { ...s.el, ...flush }
    if (flush !== undefined) note(fitting.inFront.has(at) ? 'oven-in-front' : 'item-flush', s)
    const inWorktop = type.itemType === 'kitchenSink' && fitted(s) ? setIntoWorktop(placed, worktopEls) : undefined
    const o = inWorktop ?? (fitting.toFloor.has(at) ? standOnFloor(placed, type.itemType, ictx) : placed)
    if (fitting.toFloor.has(at)) note('item-on-floor', s)
    const el = rebuildItem(o, itemId, type, ictx)
    fitDoors(el, o, type.itemType, s)
    const chairs = fitting.tableChairs.get(at)
    if (chairs !== undefined) {
      const a = el.itemAttributes as JsonObject
      a.chairsPerEnd = chairs.perEnd
      a.chairsPerSide = chairs.perSide
    }
    put(el, s, { x: 'position', y: 'position' })
    asUnit(itemId, o, s)
  }

  // An item of a type SimpleDraw has none for: an outline of its footprint, with a text naming
  // it, centred on it and attached.
  const itemOfNoType = (s: Source, itemId: string): void => {
    const raw = (read.asRead.items as Json[])[placeOf(s).index]
    const name = isString(s.el.name) ? s.el.name : isJsonObject(raw) && isString(raw.type) ? raw.type : String(s.el.type)
    const outline = labelledOutline(s.el, itemId)
    if (isString(s.el.name)) outline.name = s.el.name
    put(outline, s, { x: 'position', y: 'position' })
    const [x, y] = s.el.position as [number, number]
    put({
      id: ids.fresh('t', `${s.id}.label`), type: 'text', x, y, draft: false, content: name, fontSize: ITEM_TYPE_LABEL_SIZE, angle: 0, color: '#000000',
      attachment: { target: itemId, kind: 'centerOffset', params: { x: 0, y: 0 }, deps: [itemId] }
    }, s, { x: 'position', y: 'position' })
    lines.push({ key: 'item-no-type', ...placeOf(s), detail: isJsonObject(raw) && isString(raw.type) ? raw.type : String(s.el.type) })
  }

  const rules: Readonly<Record<string, (s: Source) => void>> = {
    walls: wallOrSeparator,
    separators: wallOrSeparator,
    rooms: room,
    floorOpenings: floorOpening,
    shapes: shapeOrArea,
    areas: shapeOrArea,
    images: image,
    compasses: compass,
    scaleBars: scaleBar,
    labels: label,
    stairs: staircase,
    items: furniture
  }
  for (const s of sources) if (Object.hasOwn(rules, s.list)) rules[s.list](s)

  // What the arrangement did, on the elements as read.
  const converted = new Set(sources.map(s => s.el))
  for (const l of options.arranged?.lines ?? []) {
    // A staircase or item another line lists as not converted has no line here.
    if ((l.key === 'stair-no-rise' || l.key === 'stair-to-not-above-rise' || l.key === 'item-host') && !converted.has((read.doc[l.list] as JsonObject[])[l.index])) continue
    lines.push({ key: l.key, ...placeAsRead(read, l.list, l.index), ...(l.detail !== undefined ? { detail: l.detail } : {}) })
  }
  for (const t of levelTexts) {
    elements[t.sdId] = { id: t.sdId, type: 'text', x: t.at[0], y: t.at[1], draft: false, content: t.content, fontSize: LEVEL_LABEL_SIZE, angle: 0, color: '#000000' }
    own(t.sdId, t.id)
  }
  for (const s of sources) if (s.laterResidue === true) note('duplicate-residue', s)

  // SimpleDraw has no link between staircases: the export finds one again from where the
  // parts lie. So another tool's staircase that starts on a landing keeps that start only if
  // exporting its parts and its host's as rebuilt would start it there. The two are exported
  // alone, so that a long chain costs its length.
  const linked = sources.filter(s => s.list === 'stairs' && isJsonObject(s.el.from) && foreign(s))
  const firstStair = firstByKey(sources.filter(s => s.list === 'stairs'), s => s.id)
  for (const s of linked) {
    const f = s.el.from as JsonObject
    const host = firstStair.get(f.stair as string)
    const want: Json = host === undefined || !firstPartOf.has(host) ? null : { stair: firstPartOf.get(host)!, segment: f.segment as Json }
    const pair = [...(host === undefined ? [] : partsBuilt.get(host) ?? []), ...partsBuilt.get(s)!]
    const refound = forwardStairs(pair.map((it, i) => partOf(it, i, ictx.imperial))).find(st => st.core.id === firstPartOf.get(s))?.core.from
    if (!jsonEqual(refound ?? null, want)) note('stair-from-landing', s)
  }

  // Attachments, once every item is rebuilt: each to the item's SimpleDraw id.
  for (const [textId, by] of attachedTo) {
    const a = elements[textId].attachment as JsonObject
    const itemId = itemIds.get(by)!
    a.target = itemId
    a.deps = [itemId]
  }

  // Worktops, once every item is rebuilt: each that is a run of kitchen units gives
  // them its colour; the others are listed as not matching one.
  const worktops = sources.filter(s => s.list === 'worktops')
  const runs = worktopRuns(worktops.map(s => s.el), units)
  const worktopsUnmatched: Source[] = []
  const absorbed = new Set<string>()
  runs.forEach((run, i) => {
    if (run === undefined) { worktopsUnmatched.push(worktops[i]); note('worktop-unmatched', worktops[i]); return }
    for (const u of run) absorbed.add(u.key)
    // SimpleDraw draws its own 0.03 m slab in the units' colour: nothing else of the
    // worktop is kept.
    const w = worktops[i].el
    if ((isJsonObject(w.finish) && Object.hasOwn(w.finish, 'material')) || (typeof w.thickness === 'number' && Math.abs(w.thickness - OFP_THICKNESS) > 0.00005)) note('worktop-absorbed', worktops[i])
    const colour = absorbedColour(w, ictx)
    if (colour === undefined) return
    for (const u of run) {
      const a = elements[u.key].itemAttributes as JsonObject
      a.colors3d = { ...(isJsonObject(a.colors3d) ? a.colors3d : {}), worktop: colour }
    }
  })

  // A unit no worktop is absorbed into is drawn with SimpleDraw's own slab.
  for (const u of units) {
    const s = unitSource.get(u.key)!
    if (!absorbed.has(u.key) && foreign(s)) noteOnce(worktops.length === 0 ? 'units-no-worktop-in-file' : 'units-no-worktop', s)
  }

  // Openings, once every wall is rebuilt: each on the first wall with its id.
  for (const s of sources) {
    if (s.list !== 'openings') continue
    const host = hosts.get(s.el.wall as string)!
    const opening = rebuildOpening(s.el, mainId(s, PREFIX_OF.openings), host, ctx)
    put(opening, s, { position: 'position', width: 'width', offset: 'inset' })
    if (foreign(s)) for (const key of rebuiltOpeningListed(s.el, opening, host.wall, ctx)) note(key, s)
  }

  // Dimensions, once every wall is rebuilt. SimpleDraw shows one length per track of a line,
  // so the first dimension of a wall's track sets it, on the first wall with the id named.
  // Each later one is written as a plain line showing its length, along the edge it measures
  // as OFP joins that wall. It is reported, and its residue, which would set the track, is
  // not applied. A separator has one track here, its dashed line's: its first dimension
  // shows its length there, whatever edge it names, and a later one is a line from the
  // separator's start to its end. A dimension between two points is always such a line.
  const tracks = new Set<string>()
  const offTrack = new Set<Source>()
  const setsTrack = new Map<Source, { line: string, edge: Edge }>()
  let joined: Map<string, JoinedWall> | undefined
  // A dimension written as a plain line showing its length, between `ends`, whose points are
  // named by `names` and come from the OFP properties `from`.
  const asLine = (s: Source, ends: readonly [Vec, Vec], names: readonly [string, string], from: readonly [string, string]): Discarded => {
    const lineId = ids.own(s.id, 'l', s.by, s.id)
    const pointIds = names.map((k, i) => {
      const p = ids.fresh('p', `${s.id}:${k}`)
      put(rebuildPoint(p, ends[i]), s, { x: from[i], y: from[i] })
      return p
    })
    put(freeDimensionLine(lineId, pointIds[0], pointIds[1], s.el), s, {})
    lineOf.set(s, lineId)
    const line = { key: 'dimension-free', ...placeOf(s) }
    lines.push(line)
    return { elements: [lineId, ...pointIds], lines: [line] }
  }
  for (const s of sources) {
    if (s.list !== 'dimensions') continue
    if (!isJsonObject(s.el.of)) {
      const line = asLine(s, [s.el.from as [number, number], s.el.to as [number, number]], ['start', 'end'], ['from', 'to'])
      if (usable(s) && s.residue !== undefined) discarded.set(s.id, line)
      // Its residue may write to the line it gives fields back to only where the shape its
      // fingerprint reads made that line: any other line is another element's.
      const measuredId = usable(s) && s.residue !== undefined ? measuredLineOf(s.residue) : undefined
      const from = measuredId === undefined ? undefined : madeFrom.get(measuredId)
      if (from?.list === 'shapes' && from.id === read.asReadById?.naming('shapes', measuredId!, residueNamesOf)?.id) own(measuredId!, s.id)
      continue
    }
    const of = s.el.of
    const host = hosts.get(of.element as string)
    if (host === undefined) {
      const separator = inDoc.inList('separators', of.element)!.el
      const first = sources.find(x => x.list === 'separators' && x.el === separator)
      const line = first === undefined ? undefined : lineOf.get(first)
      const track = `${of.element as string}\u0000separator`
      if (line !== undefined && !tracks.has(track)) {
        tracks.add(track)
        showLengthOn(elements[line], s.el)
        setsTrack.set(s, { line, edge: 'reference' })
        own(line, s.id)
        continue
      }
      asLine(s, [separator.start as [number, number], separator.end as [number, number]], ['from', 'to'], ['of', 'of'])
      continue
    }
    const edge = (isString(of.edge) ? of.edge : 'reference') as Edge
    const track = `${of.element as string}\u0000${trackOf(edge, widthOf(host.wall.leftWidth), widthOf(host.wall.rightWidth))}`
    if (!tracks.has(track)) {
      tracks.add(track)
      rebuildDimension(elements[host.line], s.el, host.wall)
      setsTrack.set(s, { line: host.line, edge })
      own(host.line, s.id)
      continue
    }
    offTrack.add(s)
    joined ??= joinedWalls(Array.isArray(read.doc.walls) ? read.doc.walls : [])
    const ends = measured(edge, host.wall, joined.get(of.element as string))
    asLine(s, ends, ['from', 'to'], ['of', 'of'])
  }

  const sourceByPlace = new Map(sources.map(s => [`${s.list}[${s.index}]`, s]))
  // The OFP element a SimpleDraw one was made from.
  const sourceOf = (id: string): Source | undefined => {
    const m = madeFrom.get(id)
    return m === undefined ? undefined : sourceByPlace.get(`${m.list}[${m.index}]`)
  }
  // The ids of the points a line kept whole in the file residue ends at.
  const heldAt = new Set((read.fileResidue?.elements ?? []).flatMap(e => (isJsonObject(e) && e.type === 'line' ? [e.start, e.end] : [])))

  // Dimensions whose figure SimpleDraw hides, being too short. `restored` says whether an
  // element is SimpleDraw's own as finished, here and below.
  const shortDimensions = (joins: Joins, restored: (s: Source | undefined) => boolean): SourceLine[] => {
    const { minDisplay } = measurementContext(header)
    return sources.filter(s => {
      if (s.list !== 'dimensions' || restored(s)) return false
      const on = setsTrack.get(s)
      const body = joins.body(on?.line ?? lineOf.get(s)!, { apart: true })
      return body !== undefined && measuredLength(on?.edge ?? 'reference', body) <= minDisplay
    }).map(s => ['dimension-short', s])
  }

  // Ends of walls and plain lines that meet another line, where SimpleDraw may cut or extend
  // them and OFP does not, each element once for each key with how many of its ends do.
  // Where every line concerned is SimpleDraw's own, its export has listed it.
  const metEnds = (joins: Joins, restored: (s: Source | undefined) => boolean): SourceLine[] => {
    // A point a line kept whole still ends at has as many lines as before, so nothing there
    // is cut anew.
    const crowded = (id: string): readonly string[] => {
      const s = sourceOf(id)
      if (s?.residue === undefined || !restored(s) || isMalformed(s.residue)) return []
      return (s.residue.crowded ?? []).filter(p => !heldAt.has(p))
    }
    const met: { key: string, line: Line, by?: Line[] }[] = [
      ...joins.met.map(m => ({ key: m.line.wall && m.why === 'end' ? 'wall-end-line' : 'line-end-met', line: m.line, by: m.by })),
      ...squaredInChains(joins.table).map(m => ({ key: 'line-end-met', ...m })),
      ...leftAt(joins.table, l => crowded(l.id)).map(line => ({ key: line.wall ? 'wall-end-line' : 'line-end-met', line }))
    ]
    const counted = new Map<string, Map<Source, number>>()
    for (const { key, line, by } of met) {
      const s = sourceOf(line.id)
      if (s === undefined || (by !== undefined && [s, ...by.map(l => sourceOf(l.id))].every(restored))) continue
      const of = counted.get(key) ?? new Map<Source, number>()
      of.set(s, (of.get(s) ?? 0) + 1)
      counted.set(key, of)
    }
    return [...counted].flatMap(([key, of]) => [...of].map(([s, n]): SourceLine => [key, s, n]))
  }

  // Corners SimpleDraw draws that the file does not state.
  const cornersNotStated = (finished: ById, joins: Joins, restored: (s: Source | undefined) => boolean): SourceLine[] => {
    const corner = (id: string, e: Json, to: string, toEnd: Json): string => [`${id}:${String(e)}`, `${to}:${String(toEnd)}`].sort().join('|')
    const stated = new Set<string>()
    const wallNamed = firstByKey(sources.filter(s => s.list === 'walls'), s => s.el.id as string)
    for (const s of wallNamed.values()) {
      for (const c of connectionsOf(s.el)) {
        const other = wallNamed.get(c.to as string)
        if (other !== undefined) stated.add(corner(lineOf.get(s)!, c.at, lineOf.get(other)!, c.toEnd ?? null))
      }
    }
    const out: SourceLine[] = []
    for (const [id, cs] of joins.connections) {
      for (const c of cs) {
        const s = sourceOf(id)
        if (c.toEnd === undefined || s === undefined || stated.has(corner(id, c.at, c.to, c.toEnd))) continue
        const bothRestored = restored(s) && restored(sourceOf(c.to))
        const point = finished[id][c.at]
        if (point !== finished[c.to][c.toEnd]) {
          // Two ends on points of their own, near enough for SimpleDraw to join them. Between
          // two walls of its own, its export listed that corner.
          if (bothRestored) continue
        } else if (!bothRestored || heldAt.has(point)) continue
        // On one point, the walls are both SimpleDraw's own: its export states every corner it
        // draws, so another line met them there and is gone.
        out.push(['corner-unstated', s])
        if (c.at === c.toEnd) out.push(['twist-kept', s])
      }
    }
    return out
  }

  const asDrawn: RebuiltElements['asDrawn'] = (finished, applied, what) => {
    const all = Object.values(finished)
    const joins = wallJoins({ data: { points: all.filter(e => e.type === 'point'), lines: all.filter(e => e.type === 'line') } })
    const restored = (s: Source | undefined): boolean => s !== undefined && !foreign(s) && (options.own === true || applied.has(s.id))
    const out = what === 'dimensions'
      ? shortDimensions(joins, restored)
      : [
          ...connectionLines(sources.filter(s => !railings.has(s)), joins, lineOf, ends, foreign, restored, options.arranged?.tooShort ?? new Set(), options.arranged?.unstated ?? new Set()),
          ...metEnds(joins, restored),
          ...cornersNotStated(finished, joins, restored)
        ]
    return out.map(([key, s, count]) => ({ key, ...placeOf(s), ...(count !== undefined ? { count } : {}) }))
  }

  // What each element loses beyond what its own rebuild reports. An element whose residue
  // applies is SimpleDraw's own and loses nothing, except that SimpleDraw works out a scale
  // bar's divisions in the drawing's units, which another tool may have changed.
  for (const s of sources) {
    if (usable(s) && s.residue !== undefined) {
      if (s.list === 'scaleBars' && dividedOtherwise(s.el, header.units)) note('scale-divisions', s)
      continue
    }
    const replaced = (key: string): boolean => (key === 'wall-open' && railings.has(s)) ||
      ((key === 'unit-on-floor' || key === 'sink-raised' || key === 'unit-raised') && s.list === 'items' && fitting.toFloor.has(fitIndex.get(s)!))
    const lost = lossesOf(s.list, s.el, read.doc, itemIds.has(s.by), header.units).filter(key => !replaced(key)).map(key => ({ key, ...placeOf(s) }))
    lines.push(...lost)
    if (s.partOf !== undefined) discarded.get(s.id)!.lines.push(...lost)
  }

  const carriers: Carrier[] = sources.filter(s => s.residue !== undefined && !offTrack.has(s)).map(s => ({ id: s.id, residue: s.residue!, matched: s.matched }))
  // A part of a group is discarded where the shape it is part of is restored.
  for (const s of sources) if (s.partOf !== undefined) carriers.push({ id: s.id, residue: { fp: '', drop: true }, matched: true, parent: s.partOf.id })
  const changed = [...found.partsGone, ...sources.filter(s => (s.residue !== undefined && !s.matched && !s.onlyFp) || (s.list === 'items' && retyped(s.el))).map(s => s.id)]
  const unapplied = sources.filter(s => offTrack.has(s) && usable(s) && s.residue !== undefined && !s.onlyFp)
    .map(s => ({ carrier: s.id, reason: 'a dimension on a track an earlier dimension sets, written as a line' }))
  // Every element drawn turned by its rotation: a label, an item, an image, an ellipse.
  const turned = (s: Source): boolean => ['labels', 'items', 'images'].includes(s.list) || (s.list === 'shapes' && s.el.kind === 'ellipse')
  const rotationsTooLarge = sources.filter(s => turned(s) && rotationTooLarge(s.el.rotation)).map(s => ({ list: s.list, index: s.index, id: s.id }))
  const parts = sources.filter(s => s.partOf !== undefined).map(s => ({ list: s.list, index: s.index, id: s.id, of: { list: s.partOf!.list, index: s.partOf!.index, id: s.partOf!.id } }))
  return { elements, owners, carriers, changed, rotationsTooLarge, treadsClamped, madeFrom, parts, worktopsUnmatched, namesSetAside: setAside, lines, unapplied, ownPoints, discarded, asDrawn }
}

// The file residue's `elements`: each goes in the array its `type` names, if the
// load accepts it and its id is not already placed. An entry the centring move would
// carry beyond the largest number is dropped too. References (a door's `line`, a
// line's `start` and `end`, a curve's knots) are left to the load, in
// `settleEntries`: what the app does with an entry whose reference is not there
// depends on the rest of the file, as the app loads it whole.
function placeEntries (entries: readonly Json[], placed: ById, [dx, dy]: [number, number], notes: RebuildNotes): Kept[] {
  const kept: Kept[] = []
  const ids = new Set(Object.keys(placed))
  entries.forEach((el, index) => {
    const drop = (reason: string, id?: string): void => { notes.dropped.push({ index, ...(id !== undefined ? { id } : {}), reason, byLoad: false }) }
    if (!isJsonObject(el)) return drop('it is not an object')
    const id = isString(el.id) ? el.id : undefined
    const list = isString(el.type) && Object.hasOwn(ARRAY_OF_TYPE, el.type) ? ARRAY_OF_TYPE[el.type] : undefined
    if (list === undefined) return drop('it has no element type SimpleDraw knows', id)
    const refused = elementRefusal(list, el)
    if (refused !== undefined) return drop(`SimpleDraw would not load it: ${refused}`, id)
    if (id === undefined) return drop('it has no id')
    const beyond = (v: Json | undefined, d: number): boolean => typeof v === 'number' && !Number.isFinite(v + d)
    if (MOVED.has(list) && (beyond(el.x, dx) || beyond(el.y, dy))) return drop('moving it onto the canvas takes it beyond the largest number', id)
    if (ids.has(id)) return drop(`its id ${id} is already placed`, id)
    ids.add(id)
    kept.push({ index, list, el: clone(el) })
  })
  return kept
}

// The ids of the drafts and deleted entries the app removes from the input's entries
// as the input holds them: the file as assembled, with each kept entry put back as
// the input wrote it, loaded once. The import writes these as they were, and the app
// removes them again; the load check counts any other draft or deleted element the
// load removes as a loss.
export function removedAsWritten (file: JsonObject, kept: Kept[], entries: readonly Json[]): Set<string> {
  const data = file.data as JsonObject
  const at = kept.map(k => (data[k.list] as Json[]).indexOf(k.el))
  const input = clone(file)
  kept.forEach((k, i) => { ((input.data as JsonObject)[k.list] as Json[])[at[i]] = clone(entries[k.index]) })
  const out = new Set<string>()
  if (refusals(input).length > 0) return out
  const ids = new Set(kept.map(k => k.el.id as string))
  for (const r of loadView(input).removed) if ((r.reason === 'draft' || r.reason === 'delete') && ids.has(r.id)) out.add(r.id)
  return out
}

// Writes the kept entries as the app's load leaves them, so that what SimpleDraw then loads
// is what the import wrote. The load (`loadView`) runs on the candidate file. Each entry it
// drops is dropped here, but for drafts and deleted entries, which stay as written: the app
// removes them again. Each curve entry whose knots it changes is written with the knots it
// keeps. Dropping entries can take away the committed line for which the load kept a draft
// point, so the file is loaded again, and a point that load would remove is written as the
// app holds it, no longer a draft. An array the header did not hold, left empty, is removed
// again. What the load would do to elements rebuilt from core is left for the load check.
function settleEntries (file: JsonObject, kept: Kept[], hadList: ReadonlySet<string>, notes: RebuildNotes): void {
  if (refusals(file).length > 0) return
  const data = file.data as JsonObject
  const entryOf = new Map(kept.map(k => [k.el.id as string, k]))
  const first = loadView(file)
  for (const r of first.removed) {
    const k = entryOf.get(r.id)
    if (k === undefined) continue
    if (r.reason === 'draft' || r.reason === 'delete') continue
    entryOf.delete(r.id)
    data[k.list] = (data[k.list] as Json[]).filter(el => el !== k.el)
    if ((data[k.list] as Json[]).length === 0 && !hadList.has(k.list)) delete data[k.list]
    notes.dropped.push({ index: k.index, id: r.id, reason: `SimpleDraw would drop it on loading (${r.reason})`, byLoad: true })
  }
  const curves = new Map(((first.view.data as JsonObject).curves as JsonObject[] | undefined ?? []).map(c => [c.id, c]))
  for (const r of first.repairs) {
    const k = entryOf.get(r.id)
    if (k === undefined || r.what !== KNOT_REPAIR) continue
    k.el.points = clone(curves.get(r.id)!.points)
    notes.repaired.push({ index: k.index, id: r.id, what: KNOT_REPAIR })
  }
  const keptAsDraft = new Set(first.repairs.filter(r => r.what === UNDRAFT_REPAIR).map(r => r.id))
  for (const r of loadView(file).removed) {
    const k = entryOf.get(r.id)
    if (k === undefined || r.reason !== 'draft' || !keptAsDraft.has(r.id)) continue
    k.el.draft = false
    notes.repaired.push({ index: k.index, id: r.id, what: UNDRAFT_REPAIR })
  }
  notes.repaired.sort((a, b) => a.index - b.index)
}

// Whether a text's place differs from its rebuilt place by more than OFP's precision
// rounds away.
const moved = (core: JsonObject, t: JsonObject): boolean =>
  typeof core.x === 'number' && typeof core.y === 'number' && typeof t.x === 'number' && typeof t.y === 'number' && Math.hypot(t.x - core.x, t.y - core.y) > MOVED_TEXT

// Removes each text attachment the app's load would drop; the text keeps its `x` and `y`.
// They are taken from the load itself (a file the app would refuse has none): it resolves an
// attachment against live items only, so one to a draft or deleted item goes too. Each is
// noted once: as a text that moved, where SimpleDraw stored it elsewhere than the label is
// drawn; as a residue that could not be restored, where the attachment came from the residue
// and not from core; else as an attachment removed.
function checkAttachments (file: JsonObject, notes: RebuildNotes, rebuilt: ById, madeFrom: ReadonlyMap<string, MadeFrom>): void {
  if (refusals(file).length > 0) return
  const dropped = new Set(loadView(file).attachmentsRemoved)
  for (const t of Array.isArray((file.data as JsonObject).texts) ? (file.data as JsonObject).texts as Json[] : []) {
    if (!isJsonObject(t) || !dropped.has(t.id as string)) continue
    const from = madeFrom.get(t.id as string)
    const core = Object.hasOwn(rebuilt, t.id as string) ? rebuilt[t.id as string] : undefined
    const restored = from !== undefined && from.list === 'labels' && core !== undefined && !jsonEqual(core.attachment, t.attachment)
    const target = isJsonObject(t.attachment) ? t.attachment.target : undefined
    delete t.attachment
    if (from !== undefined && from.list === 'labels' && core !== undefined && moved(core, t)) notes.textsMoved.push(from.id)
    else if (restored) notes.failed.push({ carrier: from.id, reason: `the attachment it restores names ${JSON.stringify(target)}, which is not placed` })
    else notes.attachmentsRemoved.push(String(t.id))
  }
}

const sameTokens = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

// Takes a text's template and reference back out where its residue gave them back but
// SimpleDraw would then show other tokens as typed than the label does: the element the
// reference names is gone or changed, so it no longer fills a token the label showed filled,
// or fills one the label showed as typed. The text then takes the label's own text, with no
// reference, and is listed as a label whose sizes are now fixed text. A template that leaves
// the same tokens as typed stays, and shows its element's new sizes if it was resized.
function checkReferences (file: JsonObject, rebuilt: ById, madeFrom: ReadonlyMap<string, MadeFrom>, notes: RebuildNotes): void {
  if (refusals(file).length > 0) return
  const ctx = tokenContext(loadView(file).view)
  for (const t of Array.isArray((file.data as JsonObject).texts) ? (file.data as JsonObject).texts as Json[] : []) {
    if (!isJsonObject(t) || !hasReference(t)) continue
    const from = madeFrom.get(t.id as string)
    const core = Object.hasOwn(rebuilt, t.id as string) ? rebuilt[t.id as string] : undefined
    if (from === undefined || from.list !== 'labels' || core === undefined) continue
    const label = core.content as string
    const shown = shownContent(t, ctx)
    if (sameTokens(tokensShownAsTyped(shown), tokensShownAsTyped(label))) continue
    t.content = label
    delete t.reference
    notes.sizesFixed.push(from.id)
  }
}

// Puts each listed array in the order `order` gives: the ids it lists that the
// array holds, in that order, then the rest as they were. A key for an array the
// file does not have, and the ids it lists that the array does not hold or that it
// lists again, are noted; an id of an entry already noted as dropped is not noted
// again, since its place in the order is part of what was dropped.
function applyOrder (data: JsonObject, order: Record<string, Json>, notes: RebuildNotes): void {
  const dropped = new Set(notes.dropped.map(d => d.id))
  for (const [key, ids] of Object.entries(order)) {
    const ignore = (reason: string): void => { notes.ignored.push({ part: 'order', pointer: key, reason }) }
    if (!isElementArray(key)) { ignore('it is not an element array'); continue }
    if (!Array.isArray(ids) || !ids.every(isString)) { ignore('it is not a list of ids'); continue }
    const arr = data[key]
    if (!Array.isArray(arr)) {
      if (ids.length === 0 || !ids.every(id => dropped.has(id))) ignore(`the file has no ${key}`)
      continue
    }
    const byId = new Map(arr.map(el => [isJsonObject(el) ? el.id : undefined, el] as const))
    const first: Json[] = []
    const taken = new Set<Json>()
    const missing: string[] = []
    const again: string[] = []
    for (const id of ids) {
      if (!byId.has(id)) { if (!dropped.has(id)) missing.push(id); continue }
      if (taken.has(byId.get(id)!)) { again.push(id); continue }
      first.push(byId.get(id)!)
      taken.add(byId.get(id)!)
    }
    if (missing.length > 0) ignore(`it lists ${missing.join(', ')}, which ${key} does not hold`)
    if (again.length > 0) ignore(`it lists ${again.join(', ')} more than once`)
    data[key] = [...first, ...arr.filter(el => !taken.has(el))]
  }
}

// The elements, in the order the file's arrays hold them; any not in them after.
function inWrittenOrder (data: JsonObject, elements: ById): ById {
  const ours = new Set(Object.values(elements))
  const out: ById = {}
  for (const list of ELEMENT_ARRAYS) for (const el of Array.isArray(data[list]) ? data[list] : []) if (isJsonObject(el) && ours.has(el)) out[el.id as string] = el
  for (const [id, el] of Object.entries(elements)) if (!Object.hasOwn(out, id)) out[id] = el
  return out
}

// The rebuilt elements in OFP's drawing order (OFP §6.3), so that where SimpleDraw ties
// two elements and draws the later in front, it draws them as OFP does. Elements
// made from one OFP element keep their order among themselves; points, which draw
// nothing, and elements no OFP element made keep their places.
function inOfpDrawingOrder (els: JsonObject[], madeFrom: ReadonlyMap<string, MadeFrom>, doc: JsonObject): JsonObject[] {
  // One for each OFP element, however many it made.
  const known = new Map<string, Ranked & { at: number }>()
  const sourceOf = (el: JsonObject): Ranked & { at: number } | undefined => {
    if (el.type === 'point' || typeof el.id !== 'string') return undefined
    const from = madeFrom.get(el.id)
    const core = from !== undefined && Array.isArray(doc[from.list]) ? (doc[from.list] as Json[])[from.index] : undefined
    if (from === undefined || !isJsonObject(core)) return undefined
    const key = `${from.list}[${from.index}]`
    const source = known.get(key) ?? { list: from.list, core, at: FIRST_ID_ORDER.indexOf(from.list) * 1e9 + from.index }
    known.set(key, source)
    return source
  }
  const sources = els.map(sourceOf)
  const movable = els.map((_, i) => i).filter(i => sources[i] !== undefined)
  const sorted = [...movable].sort((i, j) => ofpDrawnFirst(sources[i]!, sources[j]!) || sources[i]!.at - sources[j]!.at || i - j)
  const out = [...els]
  movable.forEach((slot, k) => { out[slot] = els[sorted[k]] })
  return out
}

// The OFP elements that overlap another and that SimpleDraw, with the arrays as written,
// draws in another order than OFP, each once, in OFP's list order. With them, two shapes
// where the outline of the one behind shows through the fill of the one in front, unless
// both are SimpleDraw's own (`applied`, by OFP id), whose export listed them. This runs
// before the move, while the file is still in OFP's frame. A grid's line or an arc's fill
// restored with its shape (`parts`) is drawn by that shape's SimpleDraw element. It is ranked
// on its own, at its place in the group, as the export ranks it; where its outline shows
// through a fill, its shape is named.
function drawnInAnotherOrder (doc: JsonObject, file: JsonObject, madeFrom: ReadonlyMap<string, MadeFrom>, applied: ReadonlySet<string>, parts: readonly GroupPart[]): RebuildNotes['order'] {
  if (refusals(file).length > 0) return []
  const places = placesOf(loadView(file).view)
  const byElement = new Map<string, DrawnSource>()
  for (const [sdId, from] of madeFrom) {
    const at = places.get(sdId)
    if (at === undefined || !['walls', 'openings', 'items', 'stairs', 'labels', 'shapes', 'areas', 'images', 'compasses', 'scaleBars'].includes(from.list)) continue
    // An area's name is not compared.
    if ((from.list !== 'items' && at.el.type === 'point') || (from.list === 'areas' && at.el.type === 'text')) continue
    const key = `${from.list}\u0000${from.index}`
    const s = byElement.get(key)
    if (s !== undefined) {
      s.sd.push(at.el)
      s.places!.push(at.place)
      // A chain of lines has the place of whichever of its members comes first.
      if (from.list === 'shapes' || from.list === 'areas') s.place = Math.min(s.place, at.place)
      continue
    }
    byElement.set(key, { list: from.list, index: from.index, core: (doc[from.list] as JsonObject[])[from.index], sd: [at.el], place: at.place, places: [at.place] })
  }
  // The shape each part is part of.
  const wholeOf = new Map<string, DrawnSource>()
  for (const p of parts) {
    const whole = applied.has(p.of.id) ? byElement.get(`${p.of.list}\u0000${p.of.index}`) : undefined
    const it = whole?.sd.find(el => el.type === 'item')
    const siblings = it === undefined ? [] : forwardShape(it)?.siblings ?? []
    const k = siblings.findIndex(s => s.core.id === p.id)
    if (whole === undefined || it === undefined || k < 0) continue
    const key = `${p.list}\u0000${p.index}`
    byElement.set(key, { list: p.list, index: p.index, core: (doc[p.list] as JsonObject[])[p.index], sd: [it], place: whole.place, places: [whole.place], part: siblings[k].behind ? -1 : k + 1 })
    wholeOf.set(key, whole)
  }
  const drawn = drawnOf([...byElement.values()], Array.isArray(doc.walls) ? doc.walls : [])
  const rank = (list: string): number => FIRST_ID_ORDER.indexOf(list)
  const named = (i: number): { list: string, index: number, core: JsonObject } => wholeOf.get(`${drawn[i].list}\u0000${drawn[i].index}`) ?? drawn[i]
  const pairs = overlappingPairs(drawn)
  const through = outlinesOverFills(drawn, pairs).filter(p => !p.every(i => applied.has(named(i).core.id as string)))
  const listed = new Map<string, { list: string, index: number, core: JsonObject }>()
  for (const d of [...disagreeing(drawn, pairs).map(i => drawn[i]), ...through.flat().map(named)]) listed.set(`${d.list}\u0000${d.index}`, d)
  return [...listed.values()]
    .sort((a, b) => rank(a.list) - rank(b.list) || a.index - b.index)
    .map(d => ({ list: d.list, index: d.index, id: typeof d.core.id === 'string' ? d.core.id : undefined }))
}

// A grid's line or an arc's fill whose group is restored with its shape (`of`).
interface GroupPart { list: string, index: number, id: string, of: { list: string, index: number, id: string } }

// The move, applied to the coordinates of points, items and texts, which alone hold an
// absolute position, rounded to OFP's length precision. A text attached to an item by an
// offset is then put where SimpleDraw's load puts it, at the moved item's centre plus the
// offset, so that the two are never rounded apart.
function applyMove (data: JsonObject, [dx, dy]: [number, number]): void {
  if (dx === 0 && dy === 0) return
  for (const list of MOVED) {
    for (const el of Array.isArray(data[list]) ? data[list] : []) {
      if (!isJsonObject(el)) continue
      if (typeof el.x === 'number') el.x = roundMoved(el.x + dx)
      if (typeof el.y === 'number') el.y = roundMoved(el.y + dy)
    }
  }
  const items = new Map((Array.isArray(data.items) ? data.items : []).filter(isJsonObject).map(it => [it.id, it]))
  for (const t of Array.isArray(data.texts) ? data.texts : []) {
    const a = isJsonObject(t) ? t.attachment : undefined
    if (!isJsonObject(t) || !isJsonObject(a) || a.kind !== 'centerOffset' || !isJsonObject(a.params)) continue
    const it = items.get(a.target)
    const { x: px, y: py } = a.params
    if (it === undefined || typeof it.x !== 'number' || typeof it.y !== 'number' || typeof px !== 'number' || typeof py !== 'number') continue
    if (typeof t.x === 'number' && Number.isFinite(it.x + px)) t.x = it.x + px
    if (typeof t.y === 'number' && Number.isFinite(it.y + py)) t.y = it.y + py
  }
}

// The elements that a move left with no length, or with a part of no length, each once. A
// level's offset and the move onto the canvas round to 0.0001 m, which can put two points
// close together, or two points moved very far, at one place. An element whose points are
// all at one place draws nothing (`moved-no-length`); any other has lost a side or a part
// (`moved-part-no-length`). They are found:
// - from the lines and curves written, for a wall or separator (`lined`), a curve, and a
//   shape, area or floor opening written as lines;
// - from the OFP element, for a shape, area or floor opening a level's offset left so
//   (`shrunk`), since it can come back as an item, or without the lines that have no length.
function movedToNoLength (read: ReadOfp, data: JsonObject, madeFrom: ReadonlyMap<string, MadeFrom>, lined: ReadonlySet<JsonObject>, shrunk: ReadonlySet<JsonObject>): ElementLine[] {
  const points = new Map((Array.isArray(data.points) ? data.points : []).filter(isJsonObject).map(p => [p.id, p]))
  // `whole`: the offset left all its points at one place. `parts`: the segments written for
  // it, `none` of which have no length.
  interface Found { list: string, index: number, whole: boolean, parts: number, none: number }
  const found = new Map<string, Found>()
  const at = (list: string, index: number): Found => {
    const k = `${list}[${index}]`
    const f = found.get(k) ?? { list, index, whole: false, parts: 0, none: 0 }
    found.set(k, f)
    return f
  }
  const together = (p: Json | undefined, q: Json | undefined): boolean => {
    const a = points.get(p as Json)
    const b = points.get(q as Json)
    return a !== undefined && b !== undefined && typeof a.x === 'number' && typeof a.y === 'number' && typeof b.x === 'number' && typeof b.y === 'number' && Math.hypot(a.x - b.x, a.y - b.y) <= POINT_SHARING
  }
  const outlined: readonly string[] = ['shapes', 'areas', 'floorOpenings']
  for (const list of outlined) {
    ;(Array.isArray(read.doc[list]) ? read.doc[list] as Json[] : []).forEach((el, index) => {
      if (!isJsonObject(el) || !shrunk.has(el)) return
      at(list, index).whole ||= neighbours(list, el).every(([a, b]) => isZeroLength(a, b))
    })
  }
  const elements = [...(Array.isArray(data.lines) ? data.lines : []), ...(Array.isArray(data.curves) ? data.curves : [])]
  for (const l of elements) {
    if (!isJsonObject(l) || !isString(l.id)) continue
    const from = madeFrom.get(l.id)
    const el = from === undefined ? undefined : (read.doc[from.list] as Json[] | undefined)?.[from.index]
    if (from === undefined || !isJsonObject(el) || !(lined.has(el) || outlined.includes(from.list))) continue
    const ends = l.type === 'curve' ? (Array.isArray(l.points) ? l.points : []) : [l.start, l.end]
    // Two points of a curve already at one place in the file are not counted.
    const already = l.type === 'curve' ? neighbours(from.list, el).filter(([a, b]) => isZeroLength(a, b)).length : 0
    const none = ends.filter((p, k) => k > 0 && together(ends[k - 1], p)).length
    if (none <= already && !found.has(`${from.list}[${from.index}]`)) continue
    const f = at(from.list, from.index)
    f.parts += Math.max(ends.length - 1, 1)
    f.none += none
  }
  const out: ElementLine[] = []
  for (const f of found.values()) {
    if (f.none === 0 && !shrunk.has((read.doc[f.list] as JsonObject[])[f.index])) continue
    const key = f.whole || (f.none > 0 && f.none === f.parts) ? 'moved-no-length' : 'moved-part-no-length'
    out.push({ key, ...placeAsRead(read, f.list, f.index) })
  }
  return out
}

// The id, as the file as read holds it, of the first element of a list with this
// id in the repaired document.
function asReadId (read: ReadOfp, list: string, id: string): string {
  const els = Array.isArray(read.doc[list]) ? read.doc[list] : []
  const i = els.findIndex(el => isJsonObject(el) && el.id === id)
  const at = i < 0 ? undefined : read.origin?.get(list)?.[i]
  const raw = at === undefined ? undefined : (read.asRead[list] as Json[])[at]
  return isJsonObject(raw) && isString(raw.id) ? raw.id : id
}

// Whether the residue of the opening at this place in the file as read applies:
// its fingerprint matches. An opening's fingerprint reads its wall, and no drawing
// context.
function openingResidueApplies (read: ReadOfp, index: number): boolean {
  const el = (read.asRead.openings as Json[])[index]
  if (!isJsonObject(el)) return false
  const residue = residueOf(el)
  return residue !== undefined && fingerprintOf('openings', el, read, itemContext({}), residue) === residue.fp
}

// Whether the residue of the element at this place in the repaired document
// applies: its fingerprint matched the element as read. A later element with an
// id already used, and an item another tool gave a new type, are another tool's.
function appliesAt (read: ReadOfp, list: string, index: number, ctx: ItemContext): boolean {
  const el = (read.doc[list] as JsonObject[])[index]
  if (read.later?.has(el) === true || (list === 'items' && retyped(el))) return false
  const asRead = (read.asRead[list] as Json[])[read.origin?.get(list)?.[index] ?? index]
  if (!isJsonObject(asRead)) return false
  const residue = residueOf(asRead)
  return residue !== undefined && fingerprintOf(list, asRead, read, ctx, residue) === residue.fp
}

// Whether the residue of the wall at this place in the repaired document, which applies,
// gives this end a cap or arrowhead.
function residueEnding (read: ReadOfp, index: number, end: End): boolean {
  const asRead = (read.asRead.walls as Json[])[read.origin?.get('walls')?.[index] ?? index] as JsonObject
  const residue = residueOf(asRead)
  if (residue === undefined || isMalformed(residue)) return false
  const v = residue.set?.[formatPointer([asRead.id as string, `${end}Ending`])]
  return v !== undefined && v !== 'none'
}

// Whether the wall at a place in the repaired document may be flipped: no residue
// of its own applies, and none that reads it (its openings', the dimensions of it,
// the items hosted on it), since those were recorded in the wall's own direction.
function flippable (read: ReadOfp, ctx: ItemContext): (index: number) => boolean {
  const readers = new Map<Json, [string, number][]>()
  const add = (list: string, wallOf: (el: JsonObject) => Json | undefined): void => {
    ;(Array.isArray(read.doc[list]) ? read.doc[list] as Json[] : []).forEach((el, i) => {
      const w = isJsonObject(el) ? wallOf(el) : undefined
      if (isString(w)) readers.set(w, [...(readers.get(w) ?? []), [list, i]])
    })
  }
  add('openings', el => el.wall)
  add('dimensions', el => (isJsonObject(el.of) ? el.of.element : undefined))
  add('items', el => (isJsonObject(el.host) ? el.host.wall : undefined))
  return index => {
    if (appliesAt(read, 'walls', index, ctx)) return false
    const id = (read.doc.walls as JsonObject[])[index].id
    return !(readers.get(id) ?? []).some(([list, i]) => appliesAt(read, list, i, ctx))
  }
}

// Refuses a file whose repaired elements, levels or canvas view hold a number too large
// to convert in a property OFP defines (limits.ts, MAX_MAGNITUDE), naming each by the OFP
// element and property as read. A view other than the canvas's is not read.
function refuseOverlarge (read: ReadOfp): void {
  const DEFS: Readonly<Record<string, string>> = { ...ELEMENT_DEFS, levels: 'level', views: 'view' }
  const canvasView = canvasViewOf(read.doc)
  const found = overlargeValues(read.doc, [...Object.keys(ELEMENT_DEFS), 'levels', 'views'], list => definedProperties(DEFS[list]), (list, el) => list !== 'views' || el === canvasView).map(v => {
    const index = read.origin?.get(v.list)?.[v.index] ?? v.index
    const raw = (read.asRead[v.list] as Json[] | undefined)?.[index]
    const noun = Object.hasOwn(NOUNS, v.list) ? NOUNS[v.list][0] : 'element'
    return `${noun} ${ofpRef(v.list, index, isJsonObject(raw) ? raw.id : undefined).id}'s ${v.key} is too large to convert`
  })
  if (found.length > 0) throw new OfpRefusedError(`the file holds a value the converter cannot carry: ${boundedList(found)}`, { kind: 'value', reason: boundedList(found) })
}

// Rebuilds a whole file, in the order the top of this file gives. `asWritten` holds the ids
// of the drafts and deleted entries the import writes as the input held them.
export function rebuild (read: ReadOfp, options: RebuildOptions = {}): { file: JsonObject, notes: RebuildNotes, asWritten: ReadonlySet<string>, madeFrom: ReadonlyMap<string, MadeFrom> } {
  const repairs = repairOfp(read.doc, read.asRead, i => openingResidueApplies(read, i), options.repairs)
  read.origin = repairs.origin
  read.later = repairs.later
  refuseOverlarge(read)
  read.chains = new Set((Array.isArray(read.doc.shapes) ? read.doc.shapes as JsonObject[] : []).filter((el, i) => el.kind === 'polygon' && residueNamesOf(el).length > 0 && appliesAt(read, 'shapes', i, itemContext({}))))
  const droppedViews = repairs.dropped.filter(d => d.list === 'views').map(d => formatPointer(['views', String(d.index)]))
  const { canvas, fromView: repairedId } = canvasOf(read.doc)
  // The header first, in whose context the residues are read; then the arrangement,
  // which flips no wall a residue that applies was recorded on.
  // This first header's notes are thrown away: it is built again below, on the canvas the
  // arrangement settles.
  const ctx = itemContext(header(read, canvas, { ignored: [], staleGuarded: [] }))
  const unplaced = new Set<JsonObject>()
  read.fileIds = ownWallIds(read.doc, repairs.later)
  // The walls and separators, which the repairs left each with a length: one written with
  // none had its ends rounded together where a level's offset or the canvas moved it.
  const lined = new Set<JsonObject>(['walls', 'separators'].flatMap(list => (Array.isArray(read.doc[list]) ? read.doc[list] as Json[] : []).filter(isJsonObject)))
  const arranged = arrange(read.doc, flippable(read, ctx), i => appliesAt(read, 'walls', i, ctx), unplaced, (i, end) => appliesAt(read, 'walls', i, ctx) && residueEnding(read, i, end), read.chains)
  read.collapsed = arranged.collapsed
  if (repairedId === undefined && arranged.bounds !== undefined) {
    const c = contentCanvas(arranged.bounds)
    Object.assign(canvas, { width: c.width, height: c.height, move: c.move, clamped: c.clamped })
  }
  // The view the canvas came from, named as the file names it.
  const fromView = repairedId === undefined ? undefined : asReadId(read, 'views', repairedId)
  const notes: RebuildNotes = {
    ignored: [...read.ignoredGuards],
    ignoredParts: read.ignoredParts,
    staleGuarded: [],
    dropped: [],
    repaired: [],
    changed: [],
    conflicts: [],
    failed: [],
    attachmentsRemoved: [],
    textsMoved: [],
    sizesFixed: [],
    keptOnChanged: [],
    notConverted: [],
    rotationsTooLarge: [],
    treadsClamped: [],
    order: [],
    // A view the repairs dropped is reported there, once, and nothing of it here.
    notCarried: notCarried(read.asRead).filter(c => !droppedViews.some(v => c.pointer === v || c.pointer.startsWith(`${v}/`))),
    canvas: { fromView, notABox: canvas.notABox, clamped: canvas.clamped, move: canvas.move },
    ...(read.otherVersion !== undefined ? { otherVersion: read.otherVersion } : {}),
    repairs: repairs.found,
    droppedElements: repairs.dropped,
    lines: [],
    problems: repairs.problems
  }
  const file = header(read, canvas, notes)
  const data = file.data as JsonObject

  const rebuilt = rebuildElements(read, file, undefined, { ...options, arranged, unplaced })
  notes.notConverted = unconvertedOfpElements(read.doc, read.collapsed)
  notes.changed = rebuilt.changed
  notes.rotationsTooLarge = rebuilt.rotationsTooLarge
  notes.treadsClamped = rebuilt.treadsClamped
  notes.ignored.push(...rebuilt.namesSetAside)
  const applied = applyCarriers(rebuilt.elements, rebuilt.carriers, placementValidator(rebuilt.owners))
  // What lies beyond SimpleDraw's largest canvas, centred where the drawing is moved to,
  // whether the canvas is the view's or the content's.
  for (const b of beyond(arranged.drawn, MAX_CANVAS, MAX_CANVAS, canvas.move)) {
    notes.lines.push({ key: 'beyond-canvas', ...placeAsRead(read, b.list, b.index) })
  }
  // What a residue's `drop` discards goes, and with it the report lines on it.
  const discarded = [...applied.dropped].flatMap(id => rebuilt.discarded.get(id) ?? [])
  for (const d of discarded) for (const id of d.elements) delete applied.elements[id]
  const unsaid = new Set(discarded.flatMap(d => d.lines))
  notes.lines.push(...rebuilt.lines.filter(l => !unsaid.has(l)))
  // The joins are made: each wall takes back the id the file gives it, by which OFP's
  // drawing order ranks it and the notes name it.
  const ownIds = [...read.fileIds.keys()].map(w => [w, w.id] as const)
  for (const [w, id] of read.fileIds) w.id = id
  notes.conflicts = applied.conflicts
  notes.failed = [...applied.failed, ...rebuilt.unapplied]
  const placed: ById = {}
  for (const [id, el] of Object.entries(applied.elements)) placed[id] = el

  const kept = placeEntries(read.fileResidue?.elements ?? [], placed, canvas.move, notes)
  // A line item kept whole hangs on its line's points, which a line rebuilt from what
  // another tool wrote does not keep: it is kept as it was, and listed.
  for (const k of kept) {
    const host = k.list === 'lineItems' && isString(k.el.line) ? rebuilt.madeFrom.get(k.el.line) : undefined
    if (host !== undefined && !applied.applied.has(host.id)) notes.keptOnChanged.push(k.el.id as string)
  }
  const hadList = new Set<string>(ELEMENT_ARRAYS.filter(list => Array.isArray(data[list])))
  const byList = new Map<ElementArray, Json[]>()
  for (const el of inOfpDrawingOrder(Object.values(placed), rebuilt.madeFrom, read.doc)) {
    const list = ARRAY_OF_TYPE[el.type as string]
    const els = byList.get(list)
    if (els === undefined) byList.set(list, [el])
    else els.push(el)
  }
  for (const k of kept) byList.set(k.list, [...(byList.get(k.list) ?? []), k.el])
  for (const list of ELEMENT_ARRAYS) {
    const els = byList.get(list)
    if (!els || els.length === 0) continue
    data[list] = [...(Array.isArray(data[list]) ? data[list] : []), ...els]
  }
  const asWritten = removedAsWritten(file, kept, read.fileResidue?.elements ?? [])
  settleEntries(file, kept, hadList, notes)
  notes.dropped.sort((a, b) => a.index - b.index)

  checkAttachments(file, notes, rebuilt.elements, rebuilt.madeFrom)
  checkReferences(file, rebuilt.elements, rebuilt.madeFrom, notes)
  if (read.fileResidue?.order) applyOrder(data, read.fileResidue.order, notes)
  if (options.drawingOrder !== false) notes.order = drawnInAnotherOrder(read.doc, file, rebuilt.madeFrom, applied.applied, rebuilt.parts)
  // SimpleDraw mitres an end with the first line, in the file's order, that ends within
  // NEAR_END of it. So its joins are worked out on the lines in the order written, and on the
  // coordinates written: the move rounds them, which can bring an end within reach or take it
  // out. A dimension's length is judged before the move, whose floating point would put one
  // exactly as long as the shortest shown on either side. For both, each wall takes back the
  // id of its own by which the arrangement named the corners it added.
  const fileIds = read.fileIds
  const written = (what: 'joins' | 'dimensions'): ElementLine[] => {
    for (const [w, id] of ownIds) w.id = id
    const lines = rebuilt.asDrawn(inWrittenOrder(data, applied.elements), applied.applied, what)
    for (const [w, id] of fileIds) w.id = id
    return lines
  }
  const short = options.own === true ? [] : written('dimensions')
  applyMove(data, canvas.move)
  if (options.own !== true) notes.lines.push(...written('joins'), ...short)
  notes.lines.push(...movedToNoLength(read, data, rebuilt.madeFrom, lined, arranged.shrunk))
  return { file, notes, asWritten, madeFrom: rebuilt.madeFrom }
}
