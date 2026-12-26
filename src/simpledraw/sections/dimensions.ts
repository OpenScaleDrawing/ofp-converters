// Dimensions: the lengths SimpleDraw shows along a line's measurement tracks, and
// OFP dimensions `of` a wall or between two points. SimpleDraw stores only display
// settings, three tracks to a line; a track that shows its length in an export becomes
// one OFP dimension of the face it measures, `<line id>.<track>`. Its residue carries the
// track's length fields, so that they go with it when another tool deletes it. Backward, a
// dimension sets its track to show its length always, at its offset. An OFP dimension
// cannot be `of` a plain line, so that line's is a dimension between the two points its
// face runs from and to. From core alone it comes back as a line of its own that shows its
// length; its residue discards that line (`drop`) and gives the original its fields back.

import { isJsonObject, isTruthy, type Json, type JsonObject } from '../../util/json.ts'
import { add, distance, dot, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { roundLength, shortestDecimal } from '../../util/round.ts'
import { DEFAULT_MEASUREMENT_OFFSET, DEFAULT_MIN_DISPLAY_VALUE, LOADED_MIN_DISPLAY_VALUE } from '../constants.ts'
import type { JoinedWall } from './faces.ts'
import type { WallBody } from './joins.ts'
import { widthOf } from './walls.ts'

export const TRACKS = ['primary', 'secondary', 'tertiary'] as const
export type Track = typeof TRACKS[number]
export type Edge = 'left' | 'right' | 'reference'

const title = (t: Track): string => t[0].toUpperCase() + t.slice(1)

// The fields that decide whether a track shows its length, and where: the current
// ones, then the older ones the app still writes. A generated dimension's residue
// carries these, and only these, for its track.
export function trackLengthKeys (t: Track): string[] {
  const T = title(t)
  return [`show${T}Length`, `show${T}LengthAt`, `${t}LengthOffset`, `show${T}Measurement`, `show${T}MeasurementAt`, ...(t === 'primary' ? ['showDimension'] : [])]
}

// Whether a track shows its length in an export, by the format's rule for which
// fields decide: the current fields when either is present; else, for the primary
// track, a truthy `showDimension`; else the older field.
export function showsLength (line: JsonObject, t: Track): boolean {
  const T = title(t)
  if (line[`show${T}Length`] !== undefined || line[`show${T}Intervals`] !== undefined) return line[`show${T}Length`] === 'always'
  if (t === 'primary' && isTruthy(line.showDimension)) return true
  const older = line[`show${T}Measurement`]
  return older === 'length' || older === 'length + intervals'
}

// The stored placements that draw a length elsewhere than beside its line: SimpleDraw puts
// it on a rail at the edge of the export frame, where the export does not, so it is listed.
const ELSEWHERE: readonly Json[] = ['edges', 'adjacent + edges', 'edges only']

// Whether a track's length is drawn beside its line, `adjacent`: for any stored placement
// but those three, or none. Only the current field is read, as loaded: in a file older than
// format version 3 the load copies the older field to it, and in any other ignores it.
export function lengthAdjacent (line: JsonObject, t: Track): boolean {
  return !ELSEWHERE.includes(line[`show${title(t)}LengthAt`])
}

// The primary track is on the zero-width side, or the inside (right) face when both
// widths are non-zero, or when neither is.
const primaryOnLeft = (left: number, right: number): boolean => left === 0 && right > 0

// The edge a track measures on a wall of these widths: the primary and secondary
// tracks a face each, the tertiary the centre line, written as the reference line
// with the offset corrected. A wall without both widths has no tertiary track.
export function edgeOf (t: Track, left: number, right: number): Edge | undefined {
  if (t === 'tertiary') return left > 0 && right > 0 ? 'reference' : undefined
  const primaryLeft = primaryOnLeft(left, right)
  return (t === 'primary') === primaryLeft ? 'left' : 'right'
}

// The track an OFP dimension's edge names on a wall of these widths. The reference
// line is the centre line's track when both widths are non-zero; otherwise it is
// the zero-width side, the primary track's face.
export function trackOf (edge: Edge, left: number, right: number): Track {
  if (edge === 'reference') return left > 0 && right > 0 ? 'tertiary' : 'primary'
  return (edge === 'left') === primaryOnLeft(left, right) ? 'primary' : 'secondary'
}

// The side a track's face is on, for the sign of its offset: the tertiary track's
// is the reference line's, positive to the left as OFP's is.
function sideOf (t: Track, left: number, right: number): 'left' | 'right' {
  if (t === 'tertiary') return 'left'
  if (t === 'primary') return primaryOnLeft(left, right) ? 'left' : 'right'
  return primaryOnLeft(left, right) ? 'right' : 'left'
}

const number = (v: Json | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
// A track's minimum display value the app uses: a number other than 0, which falls
// through to the drawing's, as `"default"` does. The drawing's own is read with
// `number`, so a 0 there is kept.
const minimum = (v: Json | undefined): number | undefined => (number(v) === 0 ? undefined : number(v))

// The drawing's measurement settings, as the app reads them.
export interface MeasurementContext { offset: number, minDisplay: number }

// A drawing with no `measurementSettings` at all is given a minimum of 0.05 m as it
// loads; one with settings but no usable minimum falls back to 0.1 m.
export function measurementContext (header: JsonObject): MeasurementContext {
  const stored = header.measurementSettings
  const ms = isJsonObject(stored) ? stored : {}
  // The load installs its own settings for a missing or falsy one.
  const absent = !isTruthy(stored)
  const fallback = absent ? LOADED_MIN_DISPLAY_VALUE : DEFAULT_MIN_DISPLAY_VALUE
  return { offset: number(ms.measurementOffset) ?? DEFAULT_MEASUREMENT_OFFSET, minDisplay: number(ms.minDisplayValue) ?? fallback }
}

// A track's offset from its line, as stored, positive away from the face it measures.
// Where none is stored (`"default"`, or anything else that is not a number), a face's
// is the drawing's, and the centre line's figure sits on the line.
export const trackOffset = (line: JsonObject, t: Track, ctx: MeasurementContext): number => number(line[`${t}LengthOffset`]) ?? (t === 'tertiary' ? 0 : ctx.offset)

// The tertiary track's centre line lies this far to the left of the reference line.
const centreOf = (left: number, right: number): number => (left - right) / 2

// The OFP offset for a track's offset, positive to the left of the wall's direction.
export function ofpOffset (t: Track, stored: number, left: number, right: number): number {
  if (t === 'tertiary') return roundLength(centreOf(left, right) + stored)
  return sideOf(t, left, right) === 'left' ? stored : 0 - stored
}

// The track's offset an OFP offset gives back: the inverse of ofpOffset, as the
// shortest decimal that gives the same offset again. The tertiary track's is
// worked from the offset rounded to OFP's precision, as ofpOffset gives it.
export function trackOffsetFrom (t: Track, offset: number, left: number, right: number): number {
  if (t !== 'tertiary') return sideOf(t, left, right) === 'left' ? offset : 0 - offset
  const c = centreOf(left, right)
  const o = roundLength(offset)
  return shortestDecimal(o - c, x => roundLength(c + x) === o)
}

// ---- Forward --------------------------------------------------------------------

export interface ForwardDimension {
  track: Track
  core: JsonObject
  // Whether it is listed under "dimensions": a centre line that is not the reference line, a
  // length the app hides (its span no longer than the track's minimum), an end the app may
  // measure differently, or a length drawn other than beside its line. One that is not
  // written is listed whatever this says.
  listed: boolean
  // Whether it is written: a dimension on a face with no extent is not.
  written: boolean
}

// The measured edge's ends: a face's as joined, or the reference line's.
export function measured (edge: Edge, wall: JsonObject, joined: JoinedWall | undefined): [Vec, Vec] {
  if (edge === 'left' && joined !== undefined) return joined.left
  if (edge === 'right' && joined !== undefined) return joined.right
  return [wall.start as [number, number], wall.end as [number, number]]
}

const rounded = (p: Vec): [number, number] => [roundLength(p[0]), roundLength(p[1])]

// The dimensions of a wall's tracks that show their length, as the app loads the
// line, for the wall's core and its body as joined. `unsureEnd` says whether either
// of the wall's ends is one whose measured end the app may place elsewhere (a T, a
// corner of ends that share no point, or a corner the app cuts square or notches
// at that end).
export function forwardDimensions (line: JsonObject, wall: JsonObject, joined: JoinedWall | undefined, ctx: MeasurementContext, unsureEnd: boolean): ForwardDimension[] {
  const left = widthOf(wall.leftWidth)
  const right = widthOf(wall.rightWidth)
  const out: ForwardDimension[] = []
  for (const t of TRACKS) {
    const edge = edgeOf(t, left, right)
    if (edge === undefined || !showsLength(line, t)) continue
    const offset = ofpOffset(t, trackOffset(line, t, ctx), left, right)
    const noExtent = joined !== undefined && edge !== 'reference' && !joined.extent[edge]
    const [from, to] = measured(edge, wall, joined)
    const core: JsonObject = { id: `${wall.id as string}.${t}`, of: { element: wall.id as string, edge } }
    if (offset !== 0) core.offset = offset
    core.derived = { from: rounded(from), to: rounded(to) }
    const min = minimum(line[`${t}MeasurementMinDisplayValue`]) ?? ctx.minDisplay
    const offCentre = t === 'tertiary' && left !== right
    out.push({ track: t, core, listed: offCentre || distance(from, to) <= min || unsureEnd || !lengthAdjacent(line, t), written: !noExtent })
  }
  return out
}

// The dimensions of a plain line's tracks that show their length, for the line as the
// app loads it and its body as SimpleDraw joins it. Each is between the two ends of
// what the track measures, in the line's own direction. `unsureEnd` says whether an
// end of a face is one the app may place elsewhere; the centre line runs from point to
// point, whatever cuts the faces.
export function forwardLineDimensions (line: JsonObject, body: WallBody, ctx: MeasurementContext, unsureEnd: boolean): ForwardDimension[] {
  const { left, right } = body
  const dir = unit(sub(body.end, body.start))
  if (dir === undefined) return []
  const centre = scale(leftOf(dir), (left - right) / 2)
  const [startLeft, endLeft, endRight, startRight] = body.corners
  const out: ForwardDimension[] = []
  for (const t of TRACKS) {
    if (!showsLength(line, t) || (t === 'secondary' && left === 0 && right === 0) || (t === 'tertiary' && (left === 0 || right === 0))) continue
    const side = sideOf(t, left, right)
    const [from, to]: [Vec, Vec] = t === 'tertiary' ? [add(body.start, centre), add(body.end, centre)] : side === 'left' ? [startLeft, endLeft] : [startRight, endRight]
    const stored = trackOffset(line, t, ctx)
    const offset = side === 'left' ? stored : 0 - stored
    const core: JsonObject = { id: `${line.id as string}.${t}`, from: rounded(from), to: rounded(to) }
    if (offset !== 0) core.offset = offset
    const min = minimum(line[`${t}MeasurementMinDisplayValue`]) ?? ctx.minDisplay
    const length = dot(sub(to, from), dir)
    out.push({ track: t, core, listed: length <= min || (t !== 'tertiary' && unsureEnd) || !lengthAdjacent(line, t), written: dot(sub(core.to as [number, number], core.from as [number, number]), dir) > 0 })
  }
  return out
}

// ---- Backward ---------------------------------------------------------------------

// Sets on a wall's rebuilt line the track an OFP dimension of the wall names, as the
// measurement panel sets one: its length shown always, at the dimension's offset.
export function rebuildDimension (line: JsonObject, dimension: JsonObject, wall: JsonObject): Track {
  const left = widthOf(wall.leftWidth)
  const right = widthOf(wall.rightWidth)
  const of = dimension.of as JsonObject
  const edge = (typeof of.edge === 'string' ? of.edge : 'reference') as Edge
  const t = trackOf(edge, left, right)
  const T = title(t)
  line[`show${T}Length`] = 'always'
  line[`${t}LengthOffset`] = trackOffsetFrom(t, number(dimension.offset) ?? 0, left, right)
  return t
}

// How long the app finds what a dimension of a wall measures: the face its edge names,
// as the app joins the wall, or the wall point to point.
export function measuredLength (edge: Edge, body: WallBody): number {
  const [startLeft, endLeft, endRight, startRight] = body.corners
  return edge === 'left' ? distance(startLeft, endLeft) : edge === 'right' ? distance(startRight, endRight) : distance(body.start, body.end)
}

// Sets on a line of no width, along what a dimension measures and in its direction, the
// primary track to show the dimension's length at its offset. The offset keeps its side:
// a line of no width has its primary track on the right.
export function showLengthOn (line: JsonObject, dimension: JsonObject): void {
  line.showPrimaryLength = 'always'
  line.primaryLengthOffset = trackOffsetFrom('primary', number(dimension.offset) ?? 0, 0, 0)
}

// A dimension SimpleDraw shows on no wall's track: one between two points, or one of a
// wall whose track an earlier one already sets. A plain line from `startId` to `endId`,
// the ends of what it measures, showing its length at its offset, as SimpleDraw draws a
// free dimension.
export function freeDimensionLine (id: string, startId: string, endId: string, dimension: JsonObject): JsonObject {
  const line: JsonObject = { id, type: 'line', start: startId, end: endId, draft: false, lineType: 'line', displayLayer: 'front' }
  showLengthOn(line, dimension)
  return line
}

// ---- Measurement figures OFP has no form for ---------------------------------------------

// An item's own dimensions, a trapezoid's sides among them.
const OWN_DIMENSIONS = ['length', 'width', 'leftSide', 'rightSide']
// Items that have no measurements: what one stores is not read.
const MEASURELESS = /^(compassRose|scale|electrical)/

// Whether an item shows figures in an export that OFP cannot hold: an own dimension shown
// always, or a gap shown always to a line or item of the file (`ids`) that SimpleDraw's
// load keeps; SimpleDraw ignores a gap to anything else.
export function itemFiguresShown (it: JsonObject, ids: ReadonlySet<string>): boolean {
  const m = it.measurements
  if (!isJsonObject(m) || (typeof it.itemType === 'string' && MEASURELESS.test(it.itemType))) return false
  if (OWN_DIMENSIONS.some(k => m[k] === 'always')) return true
  const gaps = isJsonObject(m.gaps) ? m.gaps : {}
  return Object.entries(gaps).some(([to, g]) => ids.has(to) && gapKept(to, g) && isJsonObject(g) && g.visibility === 'always')
}

const GAP_KEYS = new Set(['visibility', 'offsets', 'faces'])
const GAP_PREFIXES = ['l-', 'i-', 'line-', 'point-']

// Whether SimpleDraw's load keeps a gap entry, as far as its key and the shape of its value
// go: a key with one of its prefixes, and a value of only a visibility it knows, offsets
// that are numbers, and faces. Offsets that are not an object of values are not settled,
// and are taken as kept, so that such a gap is still listed.
function gapKept (to: string, g: Json): boolean {
  if (!GAP_PREFIXES.some(p => to.startsWith(p)) || !isJsonObject(g)) return false
  if (Object.keys(g).some(k => !GAP_KEYS.has(k))) return false
  if (g.visibility !== undefined && !['contextual', 'always', 'never'].includes(g.visibility as string)) return false
  return !isJsonObject(g.offsets) || Object.values(g.offsets).every(v => typeof v === 'number' && Number.isFinite(v))
}

// The ids of a file's lines and items, as loaded, which a gap may name and measure to: not a
// line other than a wall that is not measured to, which SimpleDraw's gap search skips.
export function gapTargets (file: JsonObject): Set<string> {
  const data = isJsonObject(file.data) ? file.data : {}
  const measured = (e: JsonObject): boolean => e.measureToLine !== false || e.lineType === 'externalWall' || e.lineType === 'internalWall'
  const ids = (list: string, keep: (e: JsonObject) => boolean = () => true): string[] => (Array.isArray(data[list]) ? data[list] : []).filter(isJsonObject).filter(keep).map(e => e.id).filter((id): id is string => typeof id === 'string')
  return new Set([...ids('lines', measured), ...ids('items')])
}
