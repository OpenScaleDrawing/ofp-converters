// Doors and windows: SimpleDraw line items of type `door` or `window`, and OFP
// openings. Forward, an opening keeps its wall, its anchor end, its position and
// width; a door's hinge and opening side become the jamb it is hinged on and the
// side it swings into, and its other keys their OFP counterparts by kind; a
// window becomes a frame at its offset from the reference line, measured from the
// face it lies nearer. Backward, an opening is rebuilt as the door and window
// tools write one, in the drawing's units and 3D style. See DESIGN-NOTES.md,
// "Doors and windows".

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { distance, type Vec } from '../../util/geometry.ts'
import { roundAngle, roundLength, shortestDecimal as shortest } from '../../util/round.ts'
import { colourKey, ofpColour } from '../colour.ts'
import { isLoadableColour } from '../load.ts'
import { ARCH_MIN_TOP, LEAF_THICKNESS, LENGTH_EPSILON, OPENING_DEFAULT_TOLERANCE, OPENING_MIN_HEIGHT, WALL_TOP } from '../constants.ts'
import { widthOf } from './walls.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const attrsOf = (li: JsonObject): JsonObject => (isJsonObject(li.itemAttributes) ? li.itemAttributes : {})

// ---- The drawing's defaults --------------------------------------------------------

// What a door's or window's absent 3D values resolve to in a drawing: by its units
// family, and its 3D style's leaf and frame colours, as the app loads them, and
// whether the style sets each.
export interface OpeningContext {
  imperial: boolean
  leafColour: string
  frameColour: string
  leafStyled: boolean
  frameStyled: boolean
}

const SYSTEM_LEAF = 'grey'
const SYSTEM_FRAME = 'white'

// The context of a header: `units` of `ft` or `in` is imperial; a 3D style colour
// the load would remove is read as absent.
export function openingContext (header: JsonObject): OpeningContext {
  const style = isJsonObject(header.drawingStyle3d) ? header.drawingStyle3d : {}
  const styled = (k: string): boolean => isLoadableColour(style[k])
  return {
    imperial: header.units === 'ft' || header.units === 'in',
    leafColour: styled('doorLeafColor') ? style.doorLeafColor as string : SYSTEM_LEAF,
    frameColour: styled('windowColor') ? style.windowColor as string : SYSTEM_FRAME,
    leafStyled: styled('doorLeafColor'),
    frameStyled: styled('windowColor')
  }
}

// The drawing's default door height, window sill and window height (m).
export const doorHeight = (ctx: OpeningContext): number => (ctx.imperial ? 2.032 : 2.0)
export const windowBase = (ctx: OpeningContext): number => (ctx.imperial ? 0.8128 : 0.8)
export const windowHeight = (ctx: OpeningContext): number => (ctx.imperial ? 1.2192 : 1.2)

// The value an absent key of a door or window resolves to in the drawing, by its
// path in the element; undefined where the format gives none.
export function openingDefault (li: JsonObject, path: readonly string[], ctx: OpeningContext): Json | undefined {
  const p = path[0] === 'itemAttributes' ? path.slice(1) : path
  const window = li.itemType === 'window'
  if (p.length === 1 && p[0] === 'height') return window ? windowHeight(ctx) : doorHeight(ctx)
  if (p.length === 1 && p[0] === 'base') return window ? windowBase(ctx) : 0
  if (p.length === 1 && p[0] === 'colors3d') return window ? { frame: ctx.frameColour } : { leaf: ctx.leafColour }
  if (p.length === 2 && p[0] === 'colors3d') {
    if (!window && p[1] === 'leaf') return ctx.leafColour
    if (window && p[1] === 'frame') return ctx.frameColour
  }
  return undefined
}

// ---- Door kinds ---------------------------------------------------------------------

// Each door kind: its OFP operation (none for a doorway), its leaf count's range
// (none where the app does not show leaves), whether it shows `glazed`, and whether
// it reads `offset`.
interface DoorKind { operation?: string, leaves?: readonly [number, number], glazed: boolean, offset: boolean }
const DOOR_KINDS: Readonly<Record<string, DoorKind>> = {
  hinged: { operation: 'swing', leaves: [1, 2], glazed: true, offset: true },
  pocket: { operation: 'pocket', leaves: [1, 2], glazed: true, offset: true },
  slidingFront: { operation: 'slidingFace', leaves: [1, 2], glazed: true, offset: false },
  slidingInOpening: { operation: 'sliding', leaves: [2, 3], glazed: true, offset: true },
  bifold: { operation: 'folding', leaves: [2, 8], glazed: true, offset: true },
  verticalSliding: { operation: 'verticalSliding', glazed: false, offset: true },
  opening: { glazed: false, offset: false },
  arch: { glazed: false, offset: false }
}

// A door's kind as the app reads it: an absent or unknown `doorKind` is hinged.
export function doorKindOf (li: JsonObject): string {
  const k = attrsOf(li).doorKind
  return typeof k === 'string' && Object.hasOwn(DOOR_KINDS, k) ? k : 'hinged'
}

export const isDoorway = (kind: string): boolean => kind === 'opening' || kind === 'arch'

// Whether a line item is a door or window; one of any other type is kept whole.
export const isOpening = (li: JsonObject): boolean => li.itemType === 'door' || li.itemType === 'window'

// A door kind's fewest leaves: the count an absent `leaves` stands for.
export const minLeaves = (kind: string): number => DOOR_KINDS[kind]?.leaves?.[0] ?? 1

// A door's leaf count as the app draws it: rounded, then clamped to its kind's
// range; absent, the kind's fewest. A kind that shows no leaves draws one.
export function leavesOf (li: JsonObject, kind: string): number {
  const range = DOOR_KINDS[kind].leaves
  if (range === undefined) return 1
  const v = attrsOf(li).leaves
  const n = isNumber(v) ? Math.round(v) : minLeaves(kind)
  return Math.min(range[1], Math.max(range[0], n))
}

// The thickness one leaf, or the stack of sliding panels, takes up in the wall.
const leafThickness = (kind: string, leaves: number): number => (kind === 'slidingInOpening' ? leaves * LEAF_THICKNESS : LEAF_THICKNESS)

// ---- Arches -------------------------------------------------------------------------

// An arch's head as drawn: its height, clamped to the arch's range. At the wall's
// top it is drawn as a plain opening.
const archTop = (height: number): number => Math.min(WALL_TOP, Math.max(ARCH_MIN_TOP, height))
const isFullHeight = (top: number): boolean => top >= WALL_TOP

// ---- Forward --------------------------------------------------------------------

// The wall an opening is on, as the converter reads it: its two ends and its
// widths, outside first.
export interface Host { start: Vec, end: Vec, outside: number, inside: number }

export function hostOf (line: JsonObject, start: Vec, end: Vec): Host {
  return { start, end, outside: widthOf(line.outsideWidth), inside: widthOf(line.insideWidth) }
}

const resolvedHeight = (li: JsonObject, ctx: OpeningContext): number => {
  const h = attrsOf(li).height
  return isNumber(h) ? h : li.itemType === 'window' ? windowHeight(ctx) : doorHeight(ctx)
}
const resolvedBase = (li: JsonObject, ctx: OpeningContext): number => {
  const b = attrsOf(li).base
  return isNumber(b) ? b : windowBase(ctx)
}

// The colour core holds for a door's leaf or a window's frame: the resolved one,
// left out only when neither the element nor the drawing's 3D style sets it, so a
// leaf or frame whose colour nobody chose carries none.
function finishOf (li: JsonObject, ctx: OpeningContext): JsonObject | undefined {
  const window = li.itemType === 'window'
  const slot = window ? 'frame' : 'leaf'
  const colours = attrsOf(li).colors3d
  const own = isJsonObject(colours) ? colours[slot] : undefined
  if (own === undefined && !(window ? ctx.frameStyled : ctx.leafStyled)) return undefined
  const resolved = own ?? (window ? ctx.frameColour : ctx.leafColour)
  const color = ofpColour(resolved)
  return color === undefined ? undefined : { color }
}

// Whether an opening can be held in OFP core: a width above 0, a position of 0 or
// more, and, where core writes one, a height above 0 and a sill of 0 or more.
export function hasCoreForm (li: JsonObject, ctx: OpeningContext): boolean {
  if (!isNumber(li.width) || li.width <= 0 || !isNumber(li.position) || li.position < 0) return false
  if (li.itemType === 'window') return resolvedHeight(li, ctx) > 0 && resolvedBase(li, ctx) >= 0
  return resolvedHeight(li, ctx) > 0
}

// An opening's core, from a line item as the app loads it, its wall's line, and
// that wall's ends and widths.
export function forwardOpening (li: JsonObject, line: JsonObject, host: Host, ctx: OpeningContext): JsonObject {
  const o: JsonObject = { id: li.id as string, wall: line.id as string }
  const anchor = li.anchorPoint === line.start ? 'start' : 'end'
  const place = (): void => {
    if (anchor === 'end') o.anchor = 'end'
    o.position = li.position as number
    o.width = li.width as number
  }
  if (li.itemType === 'window') return forwardWindow(o, li, host, ctx, place)
  const kind = doorKindOf(li)
  const a = attrsOf(li)
  const height = resolvedHeight(li, ctx)
  if (isDoorway(kind)) {
    o.kind = 'doorway'
    place()
    if (height !== 2.0) o.height = height
    if (kind === 'arch') {
      const top = archTop(height)
      if (!isFullHeight(top)) {
        o.shape = 'arched'
        if ((li.width as number) > top) o.archRise = roundLength(top / 2)
      }
    }
    return o
  }
  const k = DOOR_KINDS[kind]
  o.kind = 'door'
  place()
  if (height !== 2.0) o.height = height
  const inward = a.opening !== 'outward'
  const left = a.hinge !== 'right'
  const swingSide = inward ? 'right' : 'left'
  if (k.offset) {
    o.inset = isNumber(a.offset) ? a.offset : 0
    o.insetFace = swingSide
  }
  if (k.operation !== 'swing') o.operation = k.operation!
  const leaves = leavesOf(li, kind)
  if (leaves !== 1) o.leaves = leaves
  if (a.glazed === true && k.glazed) o.glazed = true
  o.hingeEnd = (left && inward) || (!left && !inward) ? 'start' : 'end'
  o.swingSide = swingSide
  const p = isNumber(a.percentOpen) ? a.percentOpen : 50
  if (k.operation === 'swing') {
    const angle = roundAngle(1.8 * p)
    o.openAngle = isNumber(a.offset) && a.offset > 0 ? Math.min(angle, 90) : angle
  } else o.openFraction = p / 100
  const finish = finishOf(li, ctx)
  if (finish !== undefined) o.finish = finish
  return o
}

// Where a window at `offset` from the reference line sits in core: measured from
// the outside (left) face when the offset is no further out than it, else from the
// inside (right) face, so that the inset is never negative; at OFP's precision.
export function windowInset (offset: number, widths: { outside: number, inside: number }): { face: 'left' | 'right', inset: number } {
  return offset <= widths.outside
    ? { face: 'left', inset: roundLength(widths.outside - offset) }
    : { face: 'right', inset: roundLength(widths.inside + offset) }
}

// A window with panes is a window; one with none is a doorway with a sill. Either
// is a frame at the window's offset from the reference line (windowInset).
function forwardWindow (o: JsonObject, li: JsonObject, host: Host, ctx: OpeningContext, place: () => void): JsonObject {
  const a = attrsOf(li)
  const panes = panesOf(li)
  o.kind = panes >= 1 ? 'window' : 'doorway'
  place()
  const height = resolvedHeight(li, ctx)
  if (panes < 1 || height !== 1.2) o.height = height
  o.sillHeight = resolvedBase(li, ctx)
  const at = windowInset(isNumber(a.offset) ? a.offset : 0, host)
  o.inset = at.inset
  o.insetFace = at.face
  if (panes > 1) o.leaves = panes
  const finish = finishOf(li, ctx)
  if (finish !== undefined) o.finish = finish
  return o
}

// The most panes the app draws in a window.
const MAX_PANES = 1000

// A window's panes as the app draws them in plan: `segments` rounded up, at most
// MAX_PANES; 0 or less, absent, or anything that is not a number draws none.
export function panesOf (li: JsonObject): number {
  const s = attrsOf(li).segments
  return isNumber(s) && s > 0 ? Math.min(MAX_PANES, Math.ceil(s)) : 0
}

// ---- Listed ---------------------------------------------------------------------

// Whether an opening runs past either end of its wall, which the app does not draw:
// the app's own test, with no allowance, so an overhang of 1e-9 m counts.
export function overhangs (li: JsonObject, host: Host): boolean {
  const p = li.position as number
  const half = (li.width as number) / 2
  return p < half || p + half > distance(host.start, host.end)
}

// Whether an opening is at a negative position, where the app draws neither it nor
// its gap in the wall.
export const atNegativePosition = (li: JsonObject): boolean => isNumber(li.position) && li.position < 0

// Whether the app clamps a door's leaf when it draws it: set back further than the
// wall leaves room for, or in a wall thinner than the leaf (where every kind but a
// hinged one is centred instead).
export function leafClamped (li: JsonObject, host: Host): boolean {
  if (li.itemType !== 'door') return false
  const kind = doorKindOf(li)
  if (!DOOR_KINDS[kind].offset) return false
  const offset = attrsOf(li).offset
  const t = leafThickness(kind, leavesOf(li, kind))
  const thickness = host.outside + host.inside
  if (kind !== 'hinged' && thickness < t - LENGTH_EPSILON) return true
  return isNumber(offset) && offset > Math.max(0, thickness - t) + LENGTH_EPSILON
}

// Whether an opening's head is above the wall's top, where the app lowers it: a
// window's sill plus its height, and a door's or doorway's height, as a door
// stands on the floor.
export function headAboveWall (li: JsonObject, ctx: OpeningContext): boolean {
  const sill = li.itemType === 'window' ? resolvedBase(li, ctx) : 0
  return sill + resolvedHeight(li, ctx) > WALL_TOP + LENGTH_EPSILON
}

// Whether an opening is shorter than the app draws one: core holds the stored
// height (and an arch's rise, worked from the clamped head, can exceed it).
export function belowLeastHeight (li: JsonObject, ctx: OpeningContext): boolean {
  return resolvedHeight(li, ctx) < OPENING_MIN_HEIGHT - LENGTH_EPSILON
}

// Whether a sliding door's direction arrows are turned off.
export function arrowsOff (li: JsonObject): boolean {
  return li.itemType === 'door' && attrsOf(li).arrows === false && ['pocket', 'slidingFront', 'slidingInOpening'].includes(doorKindOf(li))
}

// Whether an OFP opening's head is above the wall's top: its own residue is then
// the only evidence that the head is SimpleDraw's, so the export always writes one.
export function coreHeadAboveWall (o: JsonObject): boolean {
  const kind = o.kind
  const sill = isNumber(o.sillHeight) ? o.sillHeight : kind === 'window' ? 0.9 : 0
  const height = isNumber(o.height) ? o.height : kind === 'window' ? 1.2 : 2.0
  return sill + height > WALL_TOP + LENGTH_EPSILON
}

// ---- Backward ---------------------------------------------------------------------

// The wall an opening is rebuilt on: its line's id and point ids, its core, and its
// height as OFP reads it.
export interface RebuiltHost { line: string, start: string, end: string, wall: JsonObject, height: number }

const str = (v: Json | undefined): string | undefined => (typeof v === 'string' ? v : undefined)

// A swinging door's percent open from its open angle, at most 100: the shortest
// decimal whose angle, at OFP's precision, is the angle's.
export function percentFromAngle (angle: number): number {
  if (angle / 1.8 >= 100) return 100
  const want = roundAngle(angle)
  return shortest(angle / 1.8, c => roundAngle(1.8 * c) === want)
}

// Any other door's percent open from its open fraction: the shortest decimal that
// gives the fraction back.
export function percentFromFraction (fraction: number): number {
  return shortest(fraction * 100, c => c / 100 === fraction)
}

// The SimpleDraw door kind each OFP operation is drawn as.
const KIND_OF_OPERATION: Readonly<Record<string, string>> = {
  swing: 'hinged',
  doubleActing: 'hinged',
  revolving: 'hinged',
  pocket: 'pocket',
  slidingFace: 'slidingFront',
  sliding: 'slidingInOpening',
  folding: 'bifold',
  verticalSliding: 'verticalSliding',
  rollUp: 'verticalSliding'
}

// How far a door sits back from the face it opens toward, from where its leaf
// sits in core: the inset itself when measured from that face, else what is left
// of the wall's thickness, less the leaf, and never below 0.
function offsetFrom (o: JsonObject, host: JsonObject, kind: string, leaves: number, swingSide: string): number {
  const inset = isNumber(o.inset) ? o.inset : 0
  const face = o.insetFace === 'right' ? 'right' : 'left'
  if (face === swingSide) return inset
  const rest = widthOf(host.leftWidth) + widthOf(host.rightWidth) - leafThickness(kind, leaves)
  const raw = rest - inset
  return raw <= 0 ? 0 : lengthBack(raw, c => rest - c, inset)
}

// A length rebuilt by subtraction, as the shortest decimal whose forward value
// (`forward(c)`), at OFP's precision, is core's: without it a subtraction that is
// not exact in binary leaves noise such as 0.15000000000000002.
const lengthBack = (raw: number, forward: (c: number) => number, want: number): number =>
  shortest(raw, c => roundLength(forward(c)) === roundLength(want))

// A colour slot, written when core's colour differs from the drawing's default; an
// absent finish is the drawing's default.
function colourSlot (o: JsonObject, slot: string, drawing: string): JsonObject | undefined {
  const finish = isJsonObject(o.finish) ? ofpColour(o.finish.color) : undefined
  return finish === undefined || colourKey(finish) === colourKey(drawing) ? undefined : { [slot]: finish }
}

// The line item an OFP opening gives, as the tools write one, with the id given,
// on the rebuilt wall.
export function rebuildOpening (o: JsonObject, id: string, host: RebuiltHost, ctx: OpeningContext): JsonObject {
  const anchorPoint = o.anchor === 'end' ? host.end : host.start
  const li: JsonObject = { id, type: 'lineItem', itemType: 'door', line: host.line, position: o.position as number, anchorPoint, width: o.width as number, draft: false }
  const a: JsonObject = { width: o.width as number }
  li.itemAttributes = a
  const sill = isNumber(o.sillHeight) ? o.sillHeight : o.kind === 'window' ? 0.9 : 0
  const differs = (v: number, d: number): boolean => Math.abs(v - d) > OPENING_DEFAULT_TOLERANCE + LENGTH_EPSILON
  if (o.kind === 'window' || (o.kind === 'doorway' && sill > 0)) {
    li.itemType = 'window'
    const face = o.insetFace === 'right' ? 'right' : 'left'
    const inset = isNumber(o.inset) ? o.inset : 0
    const lw = widthOf(host.wall.leftWidth)
    const rw = widthOf(host.wall.rightWidth)
    a.offset = face === 'left' ? lengthBack(lw - inset, c => lw - c, inset) : lengthBack(inset - rw, c => rw + c, inset)
    a.segments = o.kind === 'window' ? (isNumber(o.leaves) ? o.leaves : 1) : 0
    const height = isNumber(o.height) ? o.height : o.kind === 'window' ? 1.2 : 2.0
    if (differs(sill, windowBase(ctx))) a.base = sill
    if (differs(height, windowHeight(ctx))) a.height = height
    const c = colourSlot(o, 'frame', ctx.frameColour)
    if (c !== undefined) a.colors3d = c
    return li
  }
  // A gate's height defaults to the lower of 2.0 m and its wall's.
  const height = isNumber(o.height) ? o.height : o.kind === 'gate' ? Math.min(2.0, host.height) : 2.0
  if (o.kind === 'doorway') {
    a.hinge = 'left'
    a.opening = 'inward'
    a.offset = 0
    a.doorKind = o.shape === 'arched' ? 'arch' : 'opening'
    if (differs(height, doorHeight(ctx))) a.height = height
    return li
  }
  const operation = str(o.operation) ?? 'swing'
  const kind = Object.hasOwn(KIND_OF_OPERATION, operation) ? KIND_OF_OPERATION[operation] : 'hinged'
  const swingSide = o.swingSide === 'right' ? 'right' : 'left'
  const inward = swingSide === 'right'
  const atStart = o.hingeEnd !== 'end'
  a.hinge = inward === atStart ? 'left' : 'right'
  a.opening = inward ? 'inward' : 'outward'
  const range = DOOR_KINDS[kind].leaves
  const asked = operation === 'revolving' ? 1 : isNumber(o.leaves) ? o.leaves : 1
  const leaves = range === undefined ? asked : Math.min(range[1], Math.max(range[0], asked))
  a.offset = DOOR_KINDS[kind].offset ? offsetFrom(o, host.wall, kind, leaves, swingSide) : 0
  if (kind !== 'hinged') a.doorKind = kind
  if (leaves !== 1) a.leaves = leaves
  const p = operation === 'swing' || operation === 'doubleActing'
    ? percentFromAngle(isNumber(o.openAngle) ? o.openAngle : 90)
    : percentFromFraction(isNumber(o.openFraction) ? o.openFraction : 1)
  if (p !== 50) a.percentOpen = p
  if (o.glazed === true) a.glazed = true
  if (differs(height, doorHeight(ctx))) a.height = height
  const c = colourSlot(o, 'leaf', ctx.leafColour)
  if (c !== undefined) a.colors3d = c
  return li
}

// The operations SimpleDraw has no door kind for, drawn as the nearest it has.
const NEAREST_KIND: ReadonlySet<string> = new Set(['doubleActing', 'revolving', 'rollUp'])

// The import report's keys for what SimpleDraw draws otherwise than another tool's
// opening says: the rebuilt line item `li`, on its wall's core `wall`.
export function rebuiltOpeningListed (o: JsonObject, li: JsonObject, wall: JsonObject, ctx: OpeningContext): string[] {
  const out: string[] = []
  const host: Host = { start: wall.start as unknown as Vec, end: wall.end as unknown as Vec, outside: widthOf(wall.leftWidth), inside: widthOf(wall.rightWidth) }
  if (headAboveWall(li, ctx) || belowLeastHeight(li, ctx)) out.push('opening-height-clamped')
  if (overhangs(li, host)) out.push('opening-overhang')
  if (o.shape === 'arched') {
    // An arch is drawn only on a doorway rebuilt as one (standing on the floor: with a
    // sill it is rebuilt as a window), whose head is below the wall's top; its rise is
    // then the semicircle's, or half its head.
    const asArch = o.kind === 'doorway' && attrsOf(li).doorKind === 'arch'
    const top = archTop(isNumber(o.height) ? o.height : 2.0)
    if (!asArch || isFullHeight(top)) out.push('arch-dropped')
    else if (isNumber(o.archRise) && Math.abs(o.archRise - ((o.width as number) <= top ? (o.width as number) / 2 : top / 2)) > OPENING_DEFAULT_TOLERANCE / 2) out.push('arch-rise')
  }
  if (o.kind !== 'door' && o.kind !== 'gate') return out
  const operation = str(o.operation) ?? 'swing'
  if (o.kind === 'gate' || NEAREST_KIND.has(operation)) out.push('door-kind')
  const range = DOOR_KINDS[doorKindOf(li)].leaves
  // An absent count is OFP's default of one leaf, which a kind of two or more clamps.
  const leaves = isNumber(o.leaves) ? o.leaves : 1
  if (operation !== 'revolving' && range !== undefined && (leaves < range[0] || leaves > range[1])) out.push('leaves-clamped')
  if ((operation === 'swing' || operation === 'doubleActing') && isNumber(o.openAngle) && o.openAngle > 180) out.push('open-angle-capped')
  return out
}
