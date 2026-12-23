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
import { ALSO_COVERS, METADATA_KEY, CanonicalError, fingerprint, type ElementKind, type ReadElement } from '../fingerprint.ts'
import { ANGLE_EPSILON, OUTLINE_LINE_WIDTH, POINT_SHARING, SHAPE_POINT_DISTANCE } from '../constants.ts'
import { add, cross, distance, dot, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { isZeroLength, rebuildPoint, rebuildSeparator, rebuildWall, widthOf } from '../sections/walls.ts'
import { wallJoins, type Joins, type WallBody } from '../sections/joins.ts'
import { curveKnots, rebuildCurve } from '../sections/curves.ts'
import { chainNamesProblem, outlineOf, leftAt, rebuildPlainLine, squaredInChains } from '../sections/lines.ts'
import { rebuildCompass, rebuildScaleBar } from '../sections/annotations.ts'
import { imageIdFrom, isAssetSrc, rebuildImage, type AssetSource } from '../sections/images.ts'
import { centreOff, forwardShape, namePlace, isShape, shapeItem } from '../sections/shapes.ts'
import { angleOf, fontSizeFor, longestLine, rebuildText, rotationTooLarge } from '../sections/text.ts'
import { hasReference, referenced, shownContent, tokenContext, tokensShownAsTyped } from '../sections/tokens.ts'
import { openingContext, rebuildOpening, rebuiltOpeningListed, type RebuiltHost } from '../sections/openings.ts'
import { hasCoreForm, itemContext, rebuildItem, retyped, sdTypeOf, type ItemContext } from '../sections/items.ts'
import { absorbedColour, OFP_THICKNESS, ofpUnit, worktopOver, worktopRuns, type OfpUnit } from '../sections/worktops.ts'
import { forwardStairs, landingHeight, lengthened, MAX_TREADS, partOf, rebuildStairPart, risersOf, stairParts } from '../sections/stairs.ts'
import { freeDimensionLine, measured, showLengthOn, measuredLength, measurementContext, rebuildDimension, trackLengthKeys, trackOf, type Edge } from '../sections/dimensions.ts'
import { joinedWalls, type JoinedWall } from '../sections/faces.ts'
import { ofpColour } from '../colour.ts'
import { Ids, PREFIX_OF, hasForm, prefixOf } from './ids.ts'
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
import { arrange, beyond, contentCanvas, neighbours, ownWallIds, wallEndLookups, type Arranged } from './arrange.ts'
import { LEVEL_LABEL_SIZE, ROOM_NAME_EM } from '../constants.ts'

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

// The size of the text naming an item drawn as an outline.
const OUTLINE_LABEL_SIZE = 0.1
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

// The header, with the file residue's header entries that apply: each inside the
// header domain, each on a guarded key only with a guard that matched, and each
// leaving a header the load accepts. An entry that fails is ignored and noted. A file
// from SimpleDraw's export, with a file residue or an element's residue, starts from the
// header residue's base, which its header entries are the difference from; any other is a
// drawing made from OFP, which gets a new drawing's header.
function header (read: ReadOfp, canvas: Canvas, notes: RebuildNotes): JsonObject {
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

// An OFP element of a kind this build converts, with its residue, if it has one,
// and whether its fingerprint matched the element as read.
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
    const target = residue === undefined ? undefined : list === 'labels' ? attachmentTargetOf(residue, el.id as string) : list === 'dimensions' ? measuredLineOf(residue) : undefined
    return fingerprint(ELEMENT_DEFS[list] as ElementKind, el, readsOf(list, el, read.asRead, ctx, target === undefined ? undefined : { target, namesOf: residueNamesOf }, read.asReadById, list === 'shapes' && residue !== undefined ? siblingsOf(el, residue) : []))
  } catch (e) {
    if (e instanceof CanonicalError) return undefined
    throw e
  }
}

// The ids of the lines of the grid, or of the fill of the arc, that a shape's residue makes
// of it: those the export writes for the SimpleDraw shape it gives back.
const MAKES_GROUP = [[], ['itemType'], ['itemAttributes'], ['itemAttributes', 'fillOpacity']]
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
  const shapes = new Map<string, Source>()
  for (const s of sources) if (s.list === 'shapes' && !shapes.has(s.id)) shapes.set(s.id, s)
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

// The risers of a staircase's flights.
// The risers of a staircase's parts would cover all its flights' of two risers or more,
// and its winders', with nothing left out.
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
  // The names an OFP element's residue gives what its rebuild makes.
  namesOf: (el: JsonObject) => readonly string[]
}

// The names an element's residue, as read, gives what its rebuild makes.
export const residueNamesOf = (stair: JsonObject): readonly string[] => {
  const r = asResidue(isJsonObject(stair.extensions) ? stair.extensions.simpledraw : undefined)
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
    try { return parsePointer(p)[0] } catch (e) { if (!(e instanceof PointerError)) throw e }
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

// The staircase a label's text is attached to, read whole, or the shape a dimension's
// line is in, by its fingerprint: the one whose id, or whose residue's names, name the element; of
// several, the one with the smallest id; keyed by its id. None reads as absent, keyed
// by the element's id.
function readNamed (relation: 'attached-stair' | 'measured-line', by: NamedByResidue, first: ElementsById): ReadElement {
  const el = first.naming(relation === 'attached-stair' ? 'stairs' : 'shapes', by.target, by.namesOf)
  const row = ALSO_COVERS.find(r => r.relation === relation)!
  return { id: el !== undefined ? el.id as string : by.target, kind: relation === 'attached-stair' ? 'stair' : 'shape', element: el, read: row.read, ...(row.read === 'fingerprint' && el !== undefined ? { own: shapeFingerprint(el, first) } : {}) }
}

// The other elements an element's rebuild reads, for its fingerprint: an
// opening's wall's widths, the wall found by id in `doc`, absent if none; a
// kitchen unit's worktop, the first in `doc` that rests on it, absent if none (the
// unit's top in the drawing's context, `ctx`); an attached label's element, what
// its centre is computed from less an item's position, the element its attachment
// resolves to, absent if none; what holds the element only its residue names
// (`named`); a shape's `siblings`, the lines of its grid or the fill of its arc. `first` finds elements of `doc` by id; a caller
// asking for many elements of one document gives the same one each time.
export function readsOf (list: string, el: JsonObject, doc: JsonObject, ctx: ItemContext, named?: NamedByResidue, first: ElementsById = elementsById(doc), siblings: readonly string[] = []): ReadElement[] {
  if (list === 'compasses') {
    const row = ALSO_COVERS.find(r => r.kind === 'compass')!
    return [{ id: METADATA_KEY, kind: 'metadata', element: isJsonObject(doc.metadata) ? doc.metadata : undefined, read: row.read }]
  }
  if (list === 'shapes') return siblings.map(id => ({ id, kind: 'shape', element: first.inList('shapes', id)?.el, read: 'core' }))
  if (list === 'stairs') {
    const f = el.from
    if (!isJsonObject(f) || !isString(f.stair)) return []
    const row = ALSO_COVERS.find(r => r.kind === 'stair' && r.relation === 'from-stair')!
    return [{ id: f.stair, kind: 'stair', element: first.inList('stairs', f.stair)?.el, read: row.read }]
  }
  if (list === 'labels') {
    const a = el.attachment
    if (!isJsonObject(a) && named !== undefined) return [readNamed('attached-stair', named, first)]
    if (!isJsonObject(a) || !isString(a.element)) return []
    const row = ALSO_COVERS.find(r => r.kind === 'label' && r.relation === 'attachment-target')!
    const target = first.named(a.element)
    // A level or a view has no centre, which reading it refuses.
    const kind = target === undefined ? 'item' : Object.hasOwn(ELEMENT_DEFS, target.list) ? ELEMENT_DEFS[target.list] as ElementKind : 'level'
    return [{
      id: a.element,
      kind,
      element: target?.el,
      read: row.read
    }]
  }
  if (list === 'items') {
    const type = sdTypeOf(el)
    if (type === undefined || (type.itemType !== 'kitchenCabinet' && type.itemType !== 'kitchenSink')) return []
    const row = ALSO_COVERS.find(r => r.kind === 'item' && r.relation === 'run-worktop')!
    const w = worktopOver(el, Array.isArray(doc.worktops) ? doc.worktops : [], ctx)
    return [{ id: w !== undefined && typeof w.id === 'string' ? w.id : NO_WORKTOP_KEY, kind: 'worktop', element: w, read: row.read }]
  }
  if (list === 'dimensions') {
    const of = el.of
    if (!isJsonObject(of)) return named === undefined ? [] : [readNamed('measured-line', named, first)]
    const row = ALSO_COVERS.find(r => r.kind === 'dimension' && r.relation === 'measured-wall')!
    return [{ id: isString(of.element) ? of.element : '', kind: 'wall', element: first.inList('walls', of.element)?.el, read: row.read }]
  }
  if (list !== 'openings') return []
  const row = ALSO_COVERS.find(r => r.kind === 'opening' && r.relation === 'host-wall')!
  return [{ id: typeof el.wall === 'string' ? el.wall : '', kind: 'wall', element: first.inList('walls', el.wall)?.el, read: row.read }]
}

// A staircase's starting height: the height of the landing it starts on, else its
// `baseHeight`. The staircases this build converts start on no loop. Each height is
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

// Why a shape residue's `ids` cannot name what it rebuilds, or undefined.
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

// Sets aside each name a staircase residue that applies gives a later part when
// another element holds that id: one another element is rebuilt under (`others`), a
// point a wall's or shape's residue that applies names or the file residue holds, or a part an
// earlier staircase's residue names (in OFP order). The part takes a new id, the
// residue's entries on the name are not applied, and each is reported as ignored; the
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
    const on = (p: string): boolean => {
      try { return aside.has(parsePointer(p)[0]) } catch (e) { if (e instanceof PointerError) return false; throw e }
    }
    const r = s.residue as Residue
    const kept: Residue = { ...r }
    if (r.set !== undefined) {
      kept.set = Object.fromEntries(Object.entries(r.set).filter(([p]) => !on(p)))
      for (const p of Object.keys(r.set)) if (on(p)) ignored.push({ part: 'set', pointer: p, reason: `it is on a name of ${s.id}'s residue that was set aside` })
    }
    if (r.unset !== undefined) {
      kept.unset = r.unset.filter(p => !on(p))
      for (const p of r.unset) if (on(p)) ignored.push({ part: 'unset', pointer: p, reason: `it is on a name of ${s.id}'s residue that was set aside` })
    }
    s.residue = kept
  }
  return ignored
}

// Takes out of each wall residue that applies its entries on the length fields of a
// track an OFP dimension of the wall now names: the dimension in core wins, as
// another tool added it or moved it there. Each is noted as ignored, and reported
// on its own line, by wall. A residue
// the export wrote holds no such entry: its dimensions carry their own.
function yieldToDimensions (sources: Source[]): IgnoredEntry[] {
  const ignored: IgnoredEntry[] = []
  const walls = new Map<string, Source>()
  for (const s of sources) if (s.list === 'walls' && !walls.has(s.id)) walls.set(s.id, s)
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
      try {
        const t = parsePointer(p)
        return t.length > 1 && t[0] === id && ks.has(t[1])
      } catch (e) { if (e instanceof PointerError) return false; throw e }
    }
    const r = w.residue
    const kept: Residue = { ...r }
    const reason = `a dimension of ${id} in core sets that track`
    if (r.set !== undefined) {
      kept.set = Object.fromEntries(Object.entries(r.set).filter(([p]) => !on(p)))
      for (const p of Object.keys(r.set)) if (on(p)) ignored.push({ part: 'set', pointer: p, reason, replacedOn: id })
    }
    if (r.unset !== undefined) {
      kept.unset = r.unset.filter(p => !on(p))
      for (const p of r.unset) if (on(p)) ignored.push({ part: 'unset', pointer: p, reason, replacedOn: id })
    }
    w.residue = kept
  }
  return ignored
}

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
    const problem = !isMalformed(residue) && residue.ids !== undefined
      ? ref.list === 'walls' ? pointNamesProblem(residue.ids, others) : ref.list === 'stairs' ? partNamesProblem(residue.ids, id) : ref.list === 'shapes' ? shapeNamesProblem(el, residue.ids, id, { has: n => others.has(n) || linesNamed.has(n) }, residue.set ?? {}) : undefined
      : undefined
    if (problem !== undefined) residue = { fp: residue.fp, malformed: problem }
    const onlyFp = holdsOnlyEvidence(ext)
    const usable = matched && !isMalformed(residue)
    if (usable && ref.list === 'shapes' && !isMalformed(residue) && residue.ids !== undefined && el.kind !== 'curve') for (const n of residue.ids.slice(0, outlineOf(el, residue.ids).lines)) linesNamed.add(n)
    return { list: ref.list, index: ref.index, id, by, el, residue, matched, onlyFp, ...(usable && !isMalformed(residue) && residue.ids !== undefined ? { names: residue.ids } : {}) }
  })
  if (names !== undefined) return { sources, setAside: [], partsGone: [] }
  const partsGone = settleGroups(sources)
  const filePoints = (read.fileResidue?.elements ?? []).filter((e): e is JsonObject => isJsonObject(e) && isString(e.id) && e.type === 'point').map(e => e.id as string)
  return { sources, setAside: [...setAsideNames(sources, others, filePoints), ...yieldToDimensions(sources)], partsGone }
}

// The ids a residue that applies gives back: its element's own, the names in its
// `ids`, and the element each of its entries names, except an entry that removes a
// whole element: that gives nothing back, and the element it removes is one the
// rebuild names afresh.
function residueClaims (s: Source): string[] {
  const out = [s.id, ...(s.names ?? []).filter((n): n is string => n !== undefined)]
  // A dimension's entries are on its line, which its wall or shape names.
  if (s.list === 'dimensions') return out
  if (s.residue !== undefined && !isMalformed(s.residue)) {
    const unset = new Set(s.residue.unset ?? [])
    for (const p of [...Object.keys(s.residue.set ?? {}), ...unset]) {
      try {
        const t = parsePointer(p)
        if (t.length > 1 || (t.length === 1 && !unset.has(p))) out.push(t[0])
      } catch (e) {
        if (!(e instanceof PointerError)) throw e
      }
    }
  }
  return out
}

type End = 'start' | 'end'
interface WallEnd { s: Source, end: End, at: [number, number], name?: string, point?: string, group: number }

// The report lines for each wall connection SimpleDraw does not draw as OFP joins it:
// SimpleDraw's own joins of the walls as rebuilt, found as its export finds them,
// against the file's. A corner whose ends the rebuild did not bring to one point is
// too far apart to join, unless the arrangement left it as too short to join (it is
// listed there, as a T is), or corners link three or more ends there: that place is
// left unjoined, as the arrangement leaves it, counted once and each of its walls
// listed once; one where three or more walls meet is cut square, each
// wall listed once; one whose walls run head to head or tail to tail is drawn with
// a notch, unless both walls are SimpleDraw's own (it drew that notch); a T whose
// end SimpleDraw does not join to the wall it names is drawn unjoined. A corner is
// counted once however many of its walls state it, against the wall that states it
// first. The corners the arrangement added (`unstated`) are counted where SimpleDraw
// draws one, each wall listed once: where its mitre is too long and both ends stay
// square, the walls are drawn as the file draws them, and there is no line. A corner at
// an end that a wall's own residue gives a cap or arrowhead is drawn square, which has
// its own line.
function connectionLines (sources: readonly Source[], joins: Joins, lineOf: ReadonlyMap<Source, string>, ends: readonly WallEnd[], foreign: (s: Source) => boolean, own: (s: Source) => boolean, tooShort: ReadonlySet<string>, unstated: ReadonlySet<JsonObject>): [string, Source, number?][] {
  const walls = sources.filter(s => s.list === 'walls')
  // With no connection stated, there is nothing to compare.
  if (!walls.some(s => Array.isArray(s.el.connections) && s.el.connections.length > 0)) return []
  const corner = (a: string, ae: End, b: string, be: End): string => [`${a}:${ae}`, `${b}:${be}`].sort().join('|')
  const drawn = new Set<string>()
  for (const [w, cs] of joins.connections) for (const c of cs) drawn.add(c.toEnd !== undefined ? corner(w, c.at, c.to, c.toEnd) : `${w}:${c.at}>${c.to}`)
  const firstById = new Map<string, Source>()
  for (const s of walls) if (!firstById.has(s.el.id as string)) firstById.set(s.el.id as string, s)
  const capped = new Set(joins.table.lines.flatMap(l => (['start', 'end'] as const).filter(e => l.ending[e]).map(e => `${l.id}:${e}`)))
  const byEnd = new Map(ends.map(e => [`${e.s.by}:${e.end}`, e]))
  const endOf = (s: Source, end: End): WallEnd => byEnd.get(`${s.by}:${end}`)!
  // The places corners link wall ends to, however far apart the ends lie, and the
  // walls with an end at each.
  const link = new Map<string, string>()
  const placeOf = (s: Source, end: End): string => {
    let k = `${s.by}:${end}`
    while (link.has(k)) k = link.get(k)!
    return k
  }
  for (const s of walls) {
    for (const c of Array.isArray(s.el.connections) ? s.el.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end') || !isString(c.to)) continue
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
  const unjoined = new Set<string>()
  // The walls with an end in each group of ends.
  const meeting = new Map<number, Set<Source>>()
  for (const e of ends) if (e.s.list === 'walls') meeting.set(e.group, (meeting.get(e.group) ?? new Set()).add(e.s))
  const out: [string, Source, number?][] = []
  const seen = new Set<string>()
  const cutSquare = new Set<Source>()
  const added = new Map<Source, number>()
  for (const s of walls) {
    for (const c of Array.isArray(s.el.connections) ? s.el.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || !isString(c.to)) continue
      const other = firstById.get(c.to)
      if (other === undefined || other === s) continue
      const [a, b] = [lineOf.get(s)!, lineOf.get(other)!]
      if (c.toEnd !== 'start' && c.toEnd !== 'end') {
        const key = `${a}:${c.at}>${b}`
        if (seen.has(key)) continue
        seen.add(key)
        if (tooShort.has(`${s.index}:${c.at}`)) continue
        // As SimpleDraw cuts the end: against an end within 0.01 m it mitres it with, if any,
        // unless both walls are its own, whose export listed what it draws there.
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
      // Left unjoined because a wall is too short: listed as that, by the arrangement.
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
  // Each wall once, though both its ends may be at such places; each place once, on
  // its first wall's line.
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

// The elements rebuilt from core, before any residue: each wall as a line and its
// two points, each label with a position as a text, each opening as a door or
// window on its wall's line, and each item as the app places one, in the drawing's
// context (`header`); then each worktop that is a run of kitchen units absorbed into
// them, its colour each unit's worktop colour. A wall end takes the point
// its residue's `ids` names (the first end a name is claimed for, or another within
// POINT_ID_DISTANCE of it); ends a corner connection joins within POINT_SHARING share
// one point, which an end with no name takes from a named end it is joined to, or
// which is given a new id. A residue that applies names its elements; every other
// element is named by ids.ts.
// Test only: the stair-pattern tolerance the rebuild uses, so a test can show what
// the residue absorbs when it is 0.
// `drawingOrder: false` leaves out the report of elements drawn in another order,
// for a rebuild whose arrays are not yet in the file's order.
// `own: true` marks the export's check of the file it has just written: its
// elements are SimpleDraw's, with or without a residue.
// `assets` gives the files of the package the document came in.
export interface RebuildOptions { stairPattern?: number, drawingOrder?: boolean, own?: boolean, repairs?: RepairOptions, arranged?: Arranged, unplaced?: ReadonlySet<JsonObject>, assets?: AssetSource }

export function rebuildElements (read: ReadOfp, header: JsonObject, names?: Names, options: RebuildOptions = {}): Rebuilt & { changed: string[], rotationsTooLarge: RebuildNotes['rotationsTooLarge'], treadsClamped: RebuildNotes['treadsClamped'], madeFrom: Map<string, MadeFrom>, parts: GroupPart[], worktopsUnmatched: Source[], namesSetAside: IgnoredEntry[], lines: ElementLine[], unapplied: { carrier: string, reason: string }[], ownPoints: Map<string, ById>, discarded: Map<string, Discarded>, asDrawn: (elements: ById, applied: ReadonlySet<string>, what: 'joins' | 'dimensions') => ElementLine[] } {
  const ctx = openingContext(header)
  const ictx = itemContext(header)
  const found = sourcesOf(read, names, ictx)
  const sources = found.sources.filter(s => options.unplaced?.has(s.el) !== true)
  const setAside = found.setAside
  const usable = (s: Source): boolean => s.matched && (s.residue === undefined || !isMalformed(s.residue))
  // Another tool's element, as far as the import can tell: not the export's own
  // check of what it wrote, and no residue of its own that applies. What SimpleDraw
  // draws otherwise than such an element says is reported; its own file, read
  // back, draws as it did.
  const foreign = (s: Source): boolean => names === undefined && options.own !== true && !(usable(s) && s.residue !== undefined)
  // Whether the package holds another file than the export put there, or one that could not
  // be read to tell. With no file, or no hash to compare, there is nothing to say so.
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

  // Wall ends, joined into groups by the corners between them.
  // Separators are lines with ends too; they share points only with each other.
  const walls = sources.filter(s => s.list === 'walls' || s.list === 'separators')
  const ends: WallEnd[] = walls.flatMap(s => (['start', 'end'] as const).map((end, k) => {
    const at = s.el[end] as [number, number]
    const name = s.names?.[k]
    return { s, end, at: [at[0], at[1]] as [number, number], ...(isString(name) ? { name } : {}), group: -1 }
  }))
  const parent = ends.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const endOf = new Map(ends.map((e, i) => [`${e.s.by}:${e.end}`, i]))
  const firstById = new Map<string, Source>()
  for (const s of walls) if (!firstById.has(`${s.list}:${s.el.id as string}`)) firstById.set(`${s.list}:${s.el.id as string}`, s)
  for (const s of walls) {
    for (const c of Array.isArray(s.el.connections) ? s.el.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end') || !isString(c.to)) continue
      const other = firstById.get(`${s.list}:${c.to}`)
      if (other === undefined || other === s) continue
      const a = endOf.get(`${s.by}:${c.at}`)!
      const b = endOf.get(`${other.by}:${c.toEnd}`)!
      if (Math.hypot(ends[a].at[0] - ends[b].at[0], ends[a].at[1] - ends[b].at[1]) <= POINT_SHARING) parent[find(a)] = find(b)
    }
  }
  ends.forEach((e, i) => { e.group = find(i) })
  // Each wall's ends, and each group's, in the order of `ends`.
  const endsOf = new Map<Source, WallEnd[]>()
  const inGroup = new Map<number, WallEnd[]>()
  for (const e of ends) {
    const own = endsOf.get(e.s)
    if (own === undefined) endsOf.set(e.s, [e])
    else own.push(e)
    const group = inGroup.get(e.group)
    if (group === undefined) inGroup.set(e.group, [e])
    else group.push(e)
  }
  // A wall's ends, and a group's, each lookup counting the ends it hands over.
  const endsOfWall = (s: Source): WallEnd[] => {
    const mine = endsOf.get(s) ?? []
    wallEndLookups.ends += mine.length
    return mine
  }
  const endsInGroup = (g: number): WallEnd[] => {
    const group = inGroup.get(g)!
    wallEndLookups.ends += group.length
    return group
  }

  // Named ends first: a name is a claim on the point.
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
  // Each shape's points as it alone rebuilds them; and what a dimension between two
  // points, a grid's line or an arc's fill makes, which its residue may discard.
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
  const firstStairById = new Map<string, JsonObject>()
  for (const st of stairsOf(read.doc)) if (isString(st.id) && !firstStairById.has(st.id)) firstStairById.set(st.id, st)
  const startHeights = new Map<JsonObject, number>()
  const firstPartOf = new Map<Source, string>()
  // Report lines for what an element loses, or holds in another form.
  const lines: ElementLine[] = []
  const placeOf = (s: Source): Omit<ElementLine, 'key'> => {
    const index = read.origin?.get(s.list)?.[s.index] ?? s.index
    const raw = (read.asRead[s.list] as Json[])[index]
    return { list: s.list, index, ...(isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? { id: raw.id } : {}) }
  }
  for (const s of sources) {
    if (s.list === 'walls' || s.list === 'separators') {
      const lineId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.walls, s.by, s.id)
      const mine = endsOfWall(s)
      for (const e of mine) {
        if (e.point !== undefined) continue
        const group = endsInGroup(e.group)
        const named = group.find(o => o.point !== undefined && o.name === o.point)
        if (named !== undefined) { e.point = named.point; continue }
        let id = groupPoint.get(e.group)
        if (id === undefined) {
          const name = group.filter(o => o.point === undefined).map(o => `${o.s.id}:${o.end}`).sort()[0]
          id = ids.fresh('p', name)
          groupPoint.set(e.group, id)
          pointAt.set(id, e.at)
        }
        e.point = id
      }
      const [start, end] = mine
      lineOf.set(s, lineId)
      elements[lineId] = s.list === 'walls' ? rebuildWall(s.el, lineId, start.point!, end.point!) : rebuildSeparator(lineId, start.point!, end.point!)
      own(lineId, s.id)
      made(lineId, s, {})
      if (s.list === 'separators') lines.push({ key: 'separator', ...placeOf(s) })
      if (s.list === 'walls' && !hosts.has(s.id)) hosts.set(s.id, { line: lineId, start: start.point!, end: end.point!, wall: s.el, height: wallHeight(s.el, read.doc) })
      for (const e of mine) {
        if (!Object.hasOwn(elements, e.point!)) elements[e.point!] = rebuildPoint(e.point!, pointAt.get(e.point!)!)
        own(e.point!, s.id)
        made(e.point!, s, { x: e.end, y: e.end })
      }
    } else if (s.list === 'rooms') {
      // A room is a text with its name, else its use, at its point: how SimpleDraw
      // users name rooms. A room with neither writes nothing.
      const content = isString(s.el.name) ? s.el.name : isString(s.el.use) ? s.el.use : undefined
      if (isString(s.el.use)) lines.push({ key: 'room-use', ...placeOf(s) })
      if (isJsonObject(s.el.floorFinish)) lines.push({ key: 'room-finish', ...placeOf(s) })
      if (content === undefined) { lines.push({ key: 'room-unnamed', ...placeOf(s) }); continue }
      const textId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.rooms, s.by, s.id)
      const [x, y] = s.el.point as [number, number]
      elements[textId] = nameText(textId, x, y, content)
      own(textId, s.id)
      made(textId, s, { x: 'point', y: 'point' })
      lines.push({ key: 'room-text', ...placeOf(s) })
    } else if (s.list === 'floorOpenings') {
      // A floor opening's outline is a closed chain of plain lines: line k joins
      // points k and k + 1 of its ring, the last back to the first.
      const polygon = s.el.polygon as JsonObject
      const ring = polygon.outer as [number, number][]
      const lineIds = ring.map((_, k) => (k === 0 && usable(s) ? ids.take(s.id) : k === 0 ? ids.own(s.id, PREFIX_OF.floorOpenings, s.by, `${s.id}:1`) : ids.fresh('l', `${s.id}:${k + 1}`)))
      const pointIds = ring.map((_, k) => ids.fresh('p', `${s.id}:p${k + 1}`))
      ring.forEach((at, k) => {
        elements[pointIds[k]] = rebuildPoint(pointIds[k], at)
        own(pointIds[k], s.id)
        made(pointIds[k], s, { x: 'polygon', y: 'polygon' })
      })
      ring.forEach((_, k) => {
        elements[lineIds[k]] = { id: lineIds[k], type: 'line', start: pointIds[k], end: pointIds[(k + 1) % ring.length], draft: false, lineType: 'line', displayLayer: 'back' }
        own(lineIds[k], s.id)
        made(lineIds[k], s, {})
      })
      lines.push({ key: 'floor-opening-outline', ...placeOf(s) })
      if (Array.isArray(polygon.holes) && polygon.holes.length > 0) lines.push({ key: 'shape-holes', ...placeOf(s), list: s.list })
      if (isString(s.el.stair)) lines.push({ key: 'floor-opening-stair', ...placeOf(s) })
    } else if (s.list === 'shapes' || s.list === 'areas') {
      // One of SimpleDraw's shapes; a curve through its points; or a polyline's or
      // polygon's segments, each a plain line sharing its points with the next. A residue
      // names the lines, then the points. An area's name is a text inside it.
      const from = lines.length
      const [madeOf, area] = [[] as string[], s.list === 'areas']
      const outer = area ? { kind: 'polygon', outer: (s.el.polygon as JsonObject).outer } : s.el
      if (s.partOf !== undefined) discarded.set(s.id, { elements: madeOf, lines: [] })
      const said = (): void => { discarded.get(s.id)?.lines.push(...lines.slice(from)) }
      if (area && isString(s.el.name) && s.el.name !== '') {
        const textId = ids.fresh('t', `${s.id}.label`)
        const [x, y] = namePlace(s.el.polygon as JsonObject).map(roundLength)
        elements[textId] = nameText(textId, x, y, s.el.name)
        own(textId, s.id)
        made(textId, s, { x: 'polygon', y: 'polygon' })
        lines.push({ key: 'area-name', ...placeOf(s) })
      }
      const itemId = read.chains?.has(s.el) !== true && shapeItem(s.list, s.el, '') !== undefined ? (usable(s) ? ids.take(s.id) : ids.own(s.id, 'i', s.by, s.id)) : undefined
      if (itemId !== undefined) {
        elements[itemId] = shapeItem(s.list, s.el, itemId)!
        itemIds.set(s.by, itemId)
        madeOf.push(itemId)
        own(itemId, s.id)
        const place = area ? 'polygon' : s.el.kind === 'ellipse' ? 'center' : 'outer'
        made(itemId, s, { x: place, y: place, width: s.el.kind === 'ellipse' ? 'radiusX' : place, length: s.el.kind === 'ellipse' ? 'radiusY' : place })
        if (area) lines.push({ key: 'area-shape', ...placeOf(s) })
        said()
        continue
      }
      if (area) lines.push({ key: 'area-lines', ...placeOf(s) })
      const curve = s.el.kind === 'curve'
      const outline = curve ? { at: curveKnots(s.el), lines: 0 } : outlineOf(outer, s.names?.filter(isString))
      const curveId = !curve ? undefined : usable(s) ? ids.take(s.id) : ids.own(s.id, 'c', s.by, s.id)
      const lineIds = Array.from({ length: outline.lines }, (_, k) => s.names?.[k] !== undefined ? ids.take(s.names[k]) : k === 0 ? ids.own(s.id, PREFIX_OF.shapes, s.by, `${s.id}:1`) : ids.fresh('l', `${s.id}:${k + 1}`))
      const mine: ById = {}
      const pointIds = outline.at.map((at, k) => {
        const name = s.names?.[outline.lines + k]
        // A point's own place, where the residue puts it back from the middle of a line
        // with uneven sides; a name another line's end elsewhere holds is not this point.
        const set = s.residue !== undefined && !isMalformed(s.residue) ? s.residue.set ?? {} : {}
        const stored = (axis: 'x' | 'y', v: number): number => { const x = name === undefined ? undefined : set[formatPointer([name, axis])]; return typeof x === 'number' ? x : v }
        const claimed = name !== undefined && (claims.claim(name, [stored('x', at[0]), stored('y', at[1])], SHAPE_POINT_DISTANCE) || names !== undefined)
        const pointId = claimed ? ids.take(name) : ids.fresh('p', `${s.id}:p${k + 1}`)
        // The two ends of a loop that something else keeps open are one point, at two
        // places when its sides are uneven: its place is then neither, and the residue's.
        const before = mine[pointId]
        mine[pointId] = rebuildPoint(pointId, at)
        if (before !== undefined && (before.x !== at[0] || before.y !== at[1])) { delete mine[pointId].x; delete mine[pointId].y }
        if (!Object.hasOwn(elements, pointId)) elements[pointId] = rebuildPoint(pointId, at)
        own(pointId, s.id)
        made(pointId, s, area ? { x: 'polygon', y: 'polygon' } : { x: 'points', y: 'points' })
        madeOf.push(pointId)
        return pointId
      })
      ownPoints.set(s.id, mine)
      if (curveId !== undefined) {
        elements[curveId] = rebuildCurve(s.el, curveId, pointIds)
        own(curveId, s.id)
        made(curveId, s, {})
        continue
      }
      lineIds.forEach((id, k) => {
        elements[id] = rebuildPlainLine(s.el, id, pointIds[k], pointIds[(k + 1) % pointIds.length], s.list)
        madeOf.push(id)
        own(id, s.id)
        made(id, s, {})
      })
      if (!area && isString(s.el.name) && lineIds.length > 0) elements[lineIds[0]].name = s.el.name
      said()
    } else if (s.list === 'images') {
      const imageId = imageIdFrom(s.el.src)
      if (imageId === undefined) { lines.push({ key: 'image-outside', ...placeOf(s) }); continue }
      const itemId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.images, s.by, s.id)
      elements[itemId] = rebuildImage(s.el, itemId, imageId)
      itemIds.set(s.by, itemId)
      own(itemId, s.id)
      made(itemId, s, { x: 'position', y: 'position', width: 'width', length: 'height' })
      if (isAssetSrc(s.el.src) && (foreign(s) || pictureReplaced(s))) lines.push({ key: 'image-assets', ...placeOf(s) })
    } else if (s.list === 'compasses' || s.list === 'scaleBars') {
      const itemId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF[s.list], s.by, s.id)
      elements[itemId] = s.list === 'compasses' ? rebuildCompass(s.el, itemId, isJsonObject(read.doc.metadata) ? read.doc.metadata.northAngle : undefined) : rebuildScaleBar(s.el, itemId, header.units)
      itemIds.set(s.by, itemId)
      own(itemId, s.id)
      made(itemId, s, { x: 'position', y: 'position', width: s.list === 'compasses' ? 'size' : 'length', length: s.list === 'compasses' ? 'size' : 'length' })
    } else if (s.list === 'labels') {
      const textId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.labels, s.by, s.id)
      // A text its residue attaches to a staircase part that several staircases name
      // goes on the one with the smallest id; the others' claim is not kept.
      const stairTarget = usable(s) && s.residue !== undefined && !isJsonObject(s.el.attachment) ? attachmentTargetOf(s.residue, s.id) : undefined
      if (stairTarget !== undefined && stairsOf(read.asRead).filter(st => st.id === stairTarget || residueNamesOf(st).includes(stairTarget)).length > 1) lines.push({ key: 'label-stair-ambiguous', ...placeOf(s) })
      // An attached label is placed at its item's centre plus its offset, a shape's centre
      // being OFP's; the item's SimpleDraw id is put in once every item is rebuilt.
      const target = isJsonObject(s.el.attachment) ? inDoc.named(s.el.attachment.element) : undefined
      if (target !== undefined) {
        const by = `${target.list}[${target.index}]`
        const shape = ['shapes', 'areas'].includes(target.list) ? elements[itemIds.get(by)!] : undefined
        const centre = shape === undefined ? target.el.position as [number, number] : [shape.x, shape.y] as [number, number]
        const off = shape === undefined ? undefined : centreOff(shape, target.list === 'areas' ? { kind: 'polygon', outer: (target.el.polygon as JsonObject).outer } : target.el)
        elements[textId] = rebuildText(s.el, textId, { id: '', centre, ...(off !== undefined ? { off } : {}) })
        attachedTo.set(textId, by)
      } else elements[textId] = rebuildText(s.el, textId)
      // A label another tool attached to a staircase, placed at its derived
      // position, is attached to the staircase's first part, where it stays.
      const onStair = options.arranged?.stairLabels.get(s.el)
      const stairSource = onStair === undefined ? undefined : sources.find(o => o.list === 'stairs' && o.el === onStair)
      const part = stairSource === undefined ? undefined : firstPartOf.get(stairSource)
      if (onStair !== undefined) {
        if (part === undefined) lines.push({ key: 'label-attachment', ...placeOf(s) })
        else {
          const t = elements[textId]
          const p = elements[part]
          t.attachment = { target: part, kind: 'centerOffset', params: { x: (t.x as number) - (p.x as number), y: (t.y as number) - (p.y as number) }, deps: [part] }
        }
      }
      own(textId, s.id)
      made(textId, s, target !== undefined ? { x: 'attachment', y: 'attachment', fontSize: 'size' } : { x: 'position', y: 'position', fontSize: 'size' })
    } else if (s.list === 'stairs') {
      // Each part the staircase gives back, the first under the staircase's id, the
      // later ones under its residue's names or new ids.
      const parts = stairParts(s.el, options.stairPattern)
      const all = risersOf(s.el)
      const rise = typeof s.el.rise === 'number' ? s.el.rise : 0
      const colour = isJsonObject(s.el.treadFinish) ? ofpColour(s.el.treadFinish.color) : undefined
      const start = startHeight(s.el, firstStairById, startHeights)
      // The plan draws at most MAX_TREADS treads; the part keeps the flight's count.
      if (parts.some(p => p.treads > MAX_TREADS)) treadsClamped.push({ list: s.list, index: s.index, id: s.id })
      // A part is drawn at least 0.1 mm a tread, so a flight of a shorter going is longer.
      if (parts.some(lengthened)) lines.push({ key: 'stair-going-lengthened', ...placeOf(s) })
      // A flight with no landing one going after it is a part of one riser fewer: its
      // top riser, at the flight's top edge, SimpleDraw's 3D view does not draw.
      if (foreign(s) && parts.reduce((n, p) => n + p.rises, 0) < partRisers(s.el)) lines.push({ key: 'stair-top-riser', ...placeOf(s) })
      for (const key of stairSegmentLines(s.el)) lines.push({ key, ...placeOf(s) })
      parts.forEach((p, k) => {
        const name = k === 0 ? undefined : s.names?.[k - 1]
        const partId = k === 0
          ? (usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.stairs, s.by, s.id))
          : usable(s) && isString(name) ? ids.take(name) : ids.fresh(PREFIX_OF.stairs, `${s.id}#${k + 1}`)
        elements[partId] = rebuildStairPart(p, partId, start, rise, all, colour)
        // The staircase's name, as every element's, is SimpleDraw's name: its first
        // part's.
        if (k === 0 && isString(s.el.name)) elements[partId].name = s.el.name
        partsBuilt.set(s, [...(partsBuilt.get(s) ?? []), elements[partId]])
        if (k === 0) firstPartOf.set(s, partId)
        own(partId, s.id)
        made(partId, s, { x: 'start', y: 'start' })
      })
    } else if (s.list === 'items') {
      const itemId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.items, s.by, s.id)
      itemIds.set(s.by, itemId)
      const type = sdTypeOf(s.el)
      if (type === undefined) {
        // A type SimpleDraw has none for: an outline of the footprint, with a text
        // naming it, centred on it and attached.
        const place = placeOf(s)
        const raw = (read.asRead.items as Json[])[place.index]
        const named = isString(s.el.name) ? s.el.name : isJsonObject(raw) && isString(raw.type) ? raw.type : String(s.el.type)
        elements[itemId] = labelledOutline(s.el, itemId)
        if (isString(s.el.name)) elements[itemId].name = s.el.name
        own(itemId, s.id)
        made(itemId, s, { x: 'position', y: 'position' })
        const textId = ids.fresh('t', `${s.id}.label`)
        const [x, y] = s.el.position as [number, number]
        elements[textId] = {
          id: textId, type: 'text', x, y, draft: false, content: named, fontSize: OUTLINE_LABEL_SIZE, angle: 0, color: '#000000',
          attachment: { target: itemId, kind: 'centerOffset', params: { x: 0, y: 0 }, deps: [itemId] }
        }
        own(textId, s.id)
        made(textId, s, { x: 'position', y: 'position' })
        lines.push({ key: 'item-no-type', ...place })
        continue
      }
      const it = rebuildItem(s.el, itemId, type, ictx)
      elements[itemId] = it
      own(itemId, s.id)
      made(itemId, s, { x: 'position', y: 'position' })
      const u = ofpUnit(itemId, s.el, ictx)
      if (u !== undefined) { units.push(u); unitSource.set(u.key, s) }
    }
  }

  // What the arrangement did, on the elements as read.
  const converted = new Set(sources.map(s => s.el))
  for (const l of options.arranged?.lines ?? []) {
    // A staircase or item another line lists as not converted has no line here.
    if ((l.key === 'stair-no-rise' || l.key === 'stair-to-not-above-rise' || l.key === 'item-host') && !converted.has((read.doc[l.list] as JsonObject[])[l.index])) continue
    const index = read.origin?.get(l.list)?.[l.index] ?? l.index
    const raw = (read.asRead[l.list] as Json[])[index]
    lines.push({ key: l.key, list: l.list, index, ...(isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? { id: raw.id } : {}), ...(l.detail !== undefined ? { detail: l.detail } : {}) })
  }
  for (const t of levelTexts) {
    elements[t.sdId] = { id: t.sdId, type: 'text', x: t.at[0], y: t.at[1], draft: false, content: t.content, fontSize: LEVEL_LABEL_SIZE, angle: 0, color: '#000000' }
    own(t.sdId, t.id)
  }
  for (const s of sources) if (s.laterResidue === true) lines.push({ key: 'duplicate-residue', ...placeOf(s) })

  // SimpleDraw has no link between staircases: its export finds one again from where
  // the parts lie. A staircase's start on another's landing is lost, then, where the
  // export of its parts and its host's as rebuilt would not start it on that same
  // landing (the two alone, so that a long chain costs its length), unless
  // its residue applies, giving back its parts as they were, or this is the
  // export's own check of what it wrote.
  const linked = sources.filter(s => s.list === 'stairs' && isJsonObject(s.el.from) && foreign(s))
  const firstStair = new Map<string, Source>()
  for (const s of sources) if (s.list === 'stairs' && !firstStair.has(s.id)) firstStair.set(s.id, s)
  for (const s of linked) {
    const f = s.el.from as JsonObject
    const host = firstStair.get(f.stair as string)
    const want: Json = host === undefined || !firstPartOf.has(host) ? null : { stair: firstPartOf.get(host)!, segment: f.segment as Json }
    const pair = [...(host === undefined ? [] : partsBuilt.get(host) ?? []), ...partsBuilt.get(s)!]
    const refound = forwardStairs(pair.map((it, i) => partOf(it, i, ictx.imperial))).find(st => st.core.id === firstPartOf.get(s))?.core.from
    if (!jsonEqual(refound ?? null, want)) lines.push({ key: 'stair-from-landing', ...placeOf(s) })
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
    if (run === undefined) { worktopsUnmatched.push(worktops[i]); lines.push({ key: 'worktop-unmatched', ...placeOf(worktops[i]) }); return }
    for (const u of run) absorbed.add(u.key)
    // SimpleDraw draws its own 0.03 m slab in the units' colour: nothing else of the
    // worktop is kept.
    const w = worktops[i].el
    if ((isJsonObject(w.finish) && Object.hasOwn(w.finish, 'material')) || (typeof w.thickness === 'number' && Math.abs(w.thickness - OFP_THICKNESS) > 0.00005)) lines.push({ key: 'worktop-absorbed', ...placeOf(worktops[i]) })
    const colour = absorbedColour(worktops[i].el, ictx)
    if (colour === undefined) return
    for (const u of run) {
      const a = elements[u.key].itemAttributes as JsonObject
      a.colors3d = { ...(isJsonObject(a.colors3d) ? a.colors3d : {}), worktop: colour }
    }
  })

  // A unit no worktop is absorbed into is drawn with SimpleDraw's own slab.
  for (const u of units) {
    const s = unitSource.get(u.key)!
    if (!absorbed.has(u.key) && foreign(s)) lines.push({ key: worktops.length === 0 ? 'units-no-worktop-in-file' : 'units-no-worktop', ...placeOf(s) })
  }

  // Openings, once every wall is rebuilt: each on the first wall with its id.
  for (const s of sources) {
    if (s.list !== 'openings') continue
    const host = hosts.get(s.el.wall as string)!
    const liId = usable(s) ? ids.take(s.id) : ids.own(s.id, PREFIX_OF.openings, s.by, s.id)
    elements[liId] = rebuildOpening(s.el, liId, host, ctx)
    if (foreign(s)) for (const key of rebuiltOpeningListed(s.el, elements[liId], host.wall, ctx)) lines.push({ key, ...placeOf(s) })
    own(liId, s.id)
    made(liId, s, { position: 'position', width: 'width', offset: 'inset' })
  }

  // Dimensions, once every wall is rebuilt: the first on each of a wall's tracks
  // sets that track on the line of the first wall with its id. SimpleDraw shows one
  // length per track, so each later one is written as a plain line along the edge
  // it measures, as OFP joins that wall, showing its length: reported, and its
  // residue, which would set the track, not applied. A separator's dashed line has a
  // track as any line has: the first dimension of a separator shows its length there,
  // whatever edge it names, and a later one is such a line from its start to its end.
  const tracks = new Set<string>()
  const offTrack = new Set<Source>()
  const setsTrack = new Map<Source, { line: string, edge: Edge }>()
  let joined: Map<string, JoinedWall> | undefined
  let inDocById: ElementsById | undefined
  // A dimension written as a plain line showing its length.
  const asLine = (s: Source, ends: readonly [Vec, Vec], names: readonly [string, string], from: readonly [string, string]): Discarded => {
    const lineId = ids.own(s.id, 'l', s.by, s.id)
    const pointIds = names.map((k, i) => {
      const p = ids.fresh('p', `${s.id}:${k}`)
      elements[p] = rebuildPoint(p, ends[i])
      own(p, s.id)
      made(p, s, { x: from[i], y: from[i] })
      return p
    })
    elements[lineId] = freeDimensionLine(lineId, pointIds[0], pointIds[1], s.el)
    own(lineId, s.id)
    made(lineId, s, {})
    lineOf.set(s, lineId)
    const line = { key: 'dimension-free', ...placeOf(s) }
    lines.push(line)
    return { elements: [lineId, ...pointIds], lines: [line] }
  }
  for (const s of sources) {
    if (s.list !== 'dimensions') continue
    if (!isJsonObject(s.el.of)) {
      const made = asLine(s, [s.el.from as [number, number], s.el.to as [number, number]], ['start', 'end'], ['from', 'to'])
      if (usable(s) && s.residue !== undefined) discarded.set(s.id, made)
      // The line whose fields its residue gives back, when the shape its fingerprint
      // reads made it: any other is another element's.
      const line = usable(s) && s.residue !== undefined ? measuredLineOf(s.residue) : undefined
      if (line !== undefined && madeFrom.get(line)?.list === 'shapes' && madeFrom.get(line)!.id === read.asReadById?.naming('shapes', line, residueNamesOf)?.id) own(line, s.id)
      continue
    }
    const of = s.el.of
    const host = hosts.get(of.element as string)
    if (host === undefined) {
      inDocById ??= elementsById(read.doc)
      const separator = inDocById.inList('separators', of.element)!.el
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

  // The report lines that depend on how SimpleDraw joins (`joins`) or measures
  // (`dimensions`) the lines as they finally stand: `now`, every residue that applies
  // (`applied`, by OFP id) in it, and what they discard out of it.
  const asDrawn = (now: ById, applied: ReadonlySet<string>, what: 'joins' | 'dimensions'): ElementLine[] => {
    const all = Object.values(now)
    const joins = wallJoins({ data: { points: all.filter(e => e.type === 'point'), lines: all.filter(e => e.type === 'line') } })
    const placed = (out: [string, Source, number?][]): ElementLine[] => out.map(([key, s, count]) => ({ key, ...placeOf(s), ...(count !== undefined ? { count } : {}) }))
    // SimpleDraw's own, whose export listed what it does there.
    const restored = (s: Source | undefined): boolean => s !== undefined && !foreign(s) && (options.own === true || applied.has(s.id))
    // A dimension whose figure SimpleDraw hides, being too short.
    if (what === 'dimensions') {
      const out: [string, Source][] = []
      const { minDisplay } = measurementContext(header)
      for (const s of sources) {
        if (s.list !== 'dimensions' || restored(s)) continue
        const on = setsTrack.get(s)
        const body = joins.body(on?.line ?? lineOf.get(s)!, { apart: true })
        if (body !== undefined && measuredLength(on?.edge ?? 'reference', body) <= minDisplay) out.push(['dimension-short', s])
      }
      return placed(out)
    }
    const out = connectionLines(sources, joins, lineOf, ends, foreign, restored, options.arranged?.tooShort ?? new Set(), options.arranged?.unstated ?? new Set())
    const sourceOf = new Map(sources.map(s => [`${s.list}[${s.index}]`, s]))
    const from = (id: string): Source | undefined => { const m = madeFrom.get(id); return m === undefined ? undefined : sourceOf.get(`${m.list}[${m.index}]`) }
    const counted = new Map<string, Map<Source, number>>()
    // A point a line kept whole still ends at has as many lines as it had, or is one no
    // rule here reads.
    const heldAt = new Set((read.fileResidue?.elements ?? []).flatMap(e => (isJsonObject(e) && e.type === 'line' ? [e.start, e.end] : [])))
    const left = leftAt(joins.table, l => { const s = from(l.id); return restored(s) && s?.residue !== undefined && !isMalformed(s.residue) ? (s.residue.crowded ?? []).filter(p => !heldAt.has(p)) : [] })
    for (const m of [...joins.met.map(m => ({ ...m, key: m.line.wall && m.why === 'end' ? 'wall-end-line' : 'line-end-met' })), ...squaredInChains(joins.table).map(m => ({ ...m, key: 'line-end-met' })), ...left.map(line => ({ line, by: undefined, key: line.wall ? 'wall-end-line' : 'line-end-met' }))]) {
      const s = from(m.line.id)
      if (s === undefined || (m.by !== undefined && [s, ...m.by.map(l => from(l.id))].every(restored))) continue
      const of = counted.get(m.key) ?? new Map<Source, number>()
      of.set(s, (of.get(s) ?? 0) + 1)
      counted.set(m.key, of)
    }
    for (const [key, of] of counted) for (const [s, n] of of) out.push([key, s, n])
    // Two of SimpleDraw's own walls it now joins, and the file does not: its own file
    // states every corner it draws at a point they share, so another line met them there,
    // and is gone.
    const joinedAt = (id: string, e: Json, to: string, toEnd: Json): string => [`${id}:${String(e)}`, `${to}:${String(toEnd)}`].sort().join('|')
    const stated = new Set<string>()
    const wallNamed = new Map<Json, Source>()
    for (const s of sources) if (s.list === 'walls' && !wallNamed.has(s.el.id)) wallNamed.set(s.el.id, s)
    for (const s of wallNamed.values()) for (const c of Array.isArray(s.el.connections) ? s.el.connections : []) if (isJsonObject(c) && wallNamed.has(c.to)) stated.add(joinedAt(lineOf.get(s)!, c.at, lineOf.get(wallNamed.get(c.to)!)!, c.toEnd ?? null))
    // Two wall ends on points of their own, each the other's first end within 0.01 m: SimpleDraw
    // joins them as a corner the file does not state, unless both walls are its own, whose
    // export listed what it draws there.
    for (const [id, cs] of joins.connections) {
      for (const c of cs) {
        const s = from(id)
        if (c.toEnd === undefined || s === undefined || stated.has(joinedAt(id, c.at, c.to, c.toEnd))) continue
        const apart = now[id][c.at] !== now[c.to][c.toEnd]
        if (apart ? restored(s) && restored(from(c.to)) : heldAt.has(now[id][c.at]) || !restored(s) || !restored(from(c.to))) continue
        out.push(['corner-unstated', s])
        if (c.at === c.toEnd) out.push(['twist-kept', s])
      }
    }
    return placed(out)
  }

  // What each element loses beyond what its own rebuild reports. An element whose
  // residue applies is SimpleDraw's own, and loses nothing, but that SimpleDraw works out a
  // scale bar's divisions in the drawing's units, which another tool may have changed.
  for (const s of sources) {
    if (usable(s) && s.residue !== undefined) {
      if (s.list === 'scaleBars' && dividedOtherwise(s.el, header.units)) lines.push({ key: 'scale-divisions', ...placeOf(s) })
      continue
    }
    const lost = lossesOf(s.list, s.el, read.doc, itemIds.has(s.by), header.units).map(key => ({ key, ...placeOf(s) }))
    lines.push(...lost)
    if (s.partOf !== undefined) discarded.get(s.id)!.lines.push(...lost)
  }

  const carriers: Carrier[] = sources.filter(s => s.residue !== undefined && !offTrack.has(s)).map(s => ({ id: s.id, residue: s.residue!, matched: s.matched }))
  // A grid's line or an arc's fill is discarded where the shape it is part of is restored.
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

// Writes the kept entries as the app's load leaves them, so that what SimpleDraw
// then loads is what the import wrote: the app's own load (`loadView`) runs once on
// the candidate file, and each entry it drops for any reason but being a draft or
// deleted is dropped here, and each curve entry whose knots it changes is written
// with the knots it keeps. Drafts and deleted entries it removes stay as written;
// the app removes them again. Dropping entries can take away the committed line for
// which the load kept a draft point; the file is then loaded again, and such a
// point, which that load would remove, is written as the app holds it, no longer a
// draft. An array the header did not hold, left empty, is
// removed again. What the load would do to elements the import rebuilt from core
// is left for the load check to find.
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

// Removes each text attachment the app's load would drop, taking them from the load
// itself: it resolves an attachment against live items only, so a text attached to a
// draft or deleted item loses its attachment, and a check made against every item in
// the file would keep it. The text keeps its `x` and `y`. A file the app would refuse
// has no load to take them from.
// An attachment a label's residue restored, rather than core, that the load would
// drop names something no longer placed: that part of the residue could not be
// restored, and the label is counted so; the text stays at its `x`, `y`.
// Whether a text's place differs from its rebuilt place by more than OFP's
// precision rounds away.
const moved = (core: JsonObject, t: JsonObject): boolean =>
  typeof core.x === 'number' && typeof core.y === 'number' && typeof t.x === 'number' && typeof t.y === 'number' && Math.hypot(t.x - core.x, t.y - core.y) > MOVED_TEXT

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
    // SimpleDraw then draws the text where it last stored it (its residue's `x`, `y`),
    // which is not where the file draws the label: said once, on its own line.
    if (from !== undefined && from.list === 'labels' && core !== undefined && moved(core, t)) notes.textsMoved.push(from.id)
    else if (restored) notes.failed.push({ carrier: from.id, reason: `the attachment it restores names ${JSON.stringify(target)}, which is not placed` })
    else notes.attachmentsRemoved.push(String(t.id))
  }
}

const sameTokens = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

// Takes a text's template and reference back out where its residue gave them back
// and SimpleDraw would then show other tokens as typed than the label does, more or
// fewer: the element the reference names, or what now has its id, no longer fills
// the tokens the label showed filled, or fills one the label showed as typed. The
// text keeps the label's text as typed, with no reference, so SimpleDraw shows what
// the label showed, and is listed as a label whose sizes are now fixed text. A
// template that shows the label's tokens as typed, no more and no fewer, stays: its
// element resized, it shows the new sizes; one that fills no token shows the label's
// text with or without its element.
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

// The rebuilt elements in OFP's drawing order (M§3), so that where SimpleDraw ties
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

// The OFP elements that, on the arrays as written, overlap another and are drawn
// in another order by SimpleDraw than by OFP, each once, in OFP's list order. Taken
// before the move, while the file is still in OFP's frame. A file the app would
// refuse has no load to draw. So are two shapes where the outline of the one behind shows
// through the fill of the one in front, unless both are SimpleDraw's own (`applied`, by
// OFP id), whose export listed it. A grid's line or an arc's fill restored with its shape
// (`parts`) is drawn by that shape's SimpleDraw element, at its place in the group, and
// is ranked on its own, as the export ranks it; where its outline shows through a fill,
// its shape is named.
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

// The move, applied to the coordinates of points, items and texts, rounded to
// OFP's length precision. Nothing else holds an absolute position.
// A text attached to an item by an offset is then put where SimpleDraw's load puts
// it, at the moved item's centre plus the offset, so the two are never rounded
// apart.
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

// The elements written with a length, or a part of one, of none, each once: a level's
// offset or the move onto the canvas, and its rounding to 0.0001 m, put two of their
// points so near, or moved so far, together. Those are a wall or separator (`lined`), a
// shape, area or floor opening written as lines, and a curve, whose SimpleDraw line or
// two points next to each other in its curve are one point as written; and a shape, area
// or floor opening the offset left so (`shrunk`), which may come back with a side, or a
// size, of none, or with the lines between its points that are one point left out. One
// whose points are all one draws nothing (`moved-no-length`); any other has lost a part
// (`moved-part-no-length`).
function movedToNoLength (read: ReadOfp, data: JsonObject, madeFrom: ReadonlyMap<string, MadeFrom>, lined: ReadonlySet<JsonObject>, shrunk: ReadonlySet<JsonObject>): ElementLine[] {
  const points = new Map((Array.isArray(data.points) ? data.points : []).filter(isJsonObject).map(p => [p.id, p]))
  const found = new Map<string, { list: string, index: number, whole: boolean, parts: number, none: number }>()
  const at = (list: string, index: number): { list: string, index: number, whole: boolean, parts: number, none: number } => {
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
  const outlined = (list: string): boolean => list === 'shapes' || list === 'areas' || list === 'floorOpenings'
  for (const list of ['shapes', 'areas', 'floorOpenings']) {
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
    if (from === undefined || !isJsonObject(el) || !(lined.has(el) || outlined(from.list))) continue
    const ends = l.type === 'curve' ? (Array.isArray(l.points) ? l.points : []) : [l.start, l.end]
    // A curve may have two points at one place in the file already; a line never does,
    // since one of no length is not written.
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
    const index = read.origin?.get(f.list)?.[f.index] ?? f.index
    const raw = (read.asRead[f.list] as Json[])[index]
    const key = f.whole || (f.none > 0 && f.none === f.parts) ? 'moved-no-length' : 'moved-part-no-length'
    out.push({ key, list: f.list, index, ...(isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? { id: raw.id } : {}) })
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
  const residue = asResidue(isJsonObject(el.extensions) ? el.extensions.simpledraw : undefined)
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
  const residue = asResidue(isJsonObject(asRead.extensions) ? asRead.extensions.simpledraw : undefined)
  return residue !== undefined && fingerprintOf(list, asRead, read, ctx, residue) === residue.fp
}

// Whether the residue of the wall at this place in the repaired document gives this end
// a cap or arrowhead.
function residueEnding (read: ReadOfp, index: number, end: End): boolean {
  const asRead = (read.asRead.walls as Json[])[read.origin?.get('walls')?.[index] ?? index] as JsonObject
  const residue = asResidue((asRead.extensions as JsonObject).simpledraw)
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
  const placeholder: RebuildNotes['ignored'] = []
  const ctx = itemContext(header(read, canvas, { ignored: placeholder, staleGuarded: [] } as unknown as RebuildNotes))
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
    const index = read.origin?.get(b.list)?.[b.index] ?? b.index
    const raw = (read.asRead[b.list] as Json[])[index]
    notes.lines.push({ key: 'beyond-canvas', list: b.list, index, ...(isJsonObject(raw) && isString(raw.id) && raw.id !== '' ? { id: raw.id } : {}) })
  }
  // A dimension whose residue gives its line back discards its own.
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
  // Which end SimpleDraw mitres an end with depends on the order of the lines, so its joins
  // are worked out on them in the order they are written, each wall by the id of its own
  // that the arrangement named the corners it added by; and on the coordinates written,
  // which the move has rounded, since an end about 0.01 m from another can be within reach
  // on one side of the rounding and not on the other. A dimension's length is judged before
  // the move, whose floating point would put one exactly at the shortest shown either side.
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
