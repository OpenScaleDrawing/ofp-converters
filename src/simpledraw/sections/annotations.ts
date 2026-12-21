// Compasses and scale bars: SimpleDraw items of the two annotation types, and OFP's
// `compasses` and `scaleBars`. OFP points every compass at the file's one north, so forward
// the north is the first compass's, where they all agree; backward every compass takes the
// file's, and one of SimpleDraw's own its stored angle from its residue. A scale bar's
// divisions are worked out by SimpleDraw from its length and the drawing's units; core
// states how many there are where they are whole.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mod360, roundAngle } from '../../util/round.ts'
import { COMPASS_AGREEMENT, LENGTH_EPSILON, SCALE_BAR_TOLERANCE } from '../constants.ts'
import { attrsOf, hasCoreForm } from './items.ts'
import { angleOf } from './text.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

export const isCompass = (it: JsonObject): boolean => it.itemType === 'compassRose'
export const isScaleBar = (it: JsonObject): boolean => it.itemType === 'scale'

const annotation = (it: JsonObject, core: JsonObject): JsonObject =>
  ({ id: it.id as string, ...(typeof it.name === 'string' ? { name: it.name } : {}), position: [it.x as number, it.y as number], ...core })

// ---- Compasses ----------------------------------------------------------------------

// Where a compass points, clockwise from up the page in degrees.
const northOf = (it: JsonObject): number => mod360(isNumber(it.angle) ? -it.angle * 180 / Math.PI : 0)

// The file's compasses that core holds, of those `converts` passes.
const compassesOf = (file: JsonObject, converts: (it: JsonObject) => boolean = () => true): JsonObject[] => {
  const data = isJsonObject(file.data) ? file.data : {}
  return (Array.isArray(data.items) ? data.items : []).filter(isJsonObject).filter(i => isCompass(i) && hasCoreForm(i) && converts(i))
}

// Whether two of a file's compasses point more than COMPASS_AGREEMENT apart, measured
// round the circle.
export function compassesDisagree (file: JsonObject, converts?: (it: JsonObject) => boolean): boolean {
  const norths = compassesOf(file, converts).map(northOf)
  return norths.some(a => norths.some(b => { const d = mod360(a - b); return Math.min(d, 360 - d) > COMPASS_AGREEMENT + LENGTH_EPSILON }))
}

// The file's north, by the first of the compasses converted; undefined with none, or where
// they disagree. One kept whole states none: the file would show a north no compass in it
// points to.
export function northAngle (file: JsonObject, converts?: (it: JsonObject) => boolean): number | undefined {
  const [first] = compassesOf(file, converts)
  return first === undefined || compassesDisagree(file, converts) ? undefined : mod360(roundAngle(northOf(first)))
}

export const forwardCompass = (it: JsonObject): JsonObject => annotation(it, { size: it.length as number })

// The tool draws a compass half as wide as it is long.
const ownWidth = (length: number): number => length / 2
const WIDTH_ROUNDING = 0.00005
export const hasOwnProportion = (it: JsonObject): boolean => Math.abs((it.width as number) - ownWidth(it.length as number)) > WIDTH_ROUNDING + LENGTH_EPSILON
export const hasOwnLabel = (it: JsonObject): boolean => { const label = attrsOf(it).northLabel; return label !== undefined && label !== 'N' }

const item = (core: JsonObject, id: string, itemType: string, angle: number, width: number, length: number): JsonObject => {
  const [x, y] = core.position as [number, number]
  return { id, type: 'item', itemType, x, y, angle, draft: false, width, length, itemAttributes: {}, ...(typeof core.name === 'string' ? { name: core.name } : {}) }
}

export const rebuildCompass = (core: JsonObject, id: string, north: Json | undefined): JsonObject =>
  item(core, id, 'compassRose', angleOf(north), ownWidth(core.size as number), core.size as number)

// ---- Scale bars ------------------------------------------------------------------------

const INCH = 0.0254
// Each display unit in metres, and the least block (in that unit) a bar is divided into.
const UNITS: Readonly<Record<string, readonly [number, number]>> = { m: [1, 0.0001], cm: [0.01, 0.01], mm: [0.001, 0.1], in: [INCH, 0.0001], ft: [12 * INCH, 0.0001] }
const unitOf = (units: Json | undefined): readonly [number, number] => UNITS[typeof units === 'string' && Object.hasOwn(UNITS, units) ? units : 'm']

const atMost = (a: number, b: number): boolean => a <= b * (1 + SCALE_BAR_TOLERANCE)

// The largest power of ten no larger than a length.
function powerOfTen (d: number): number {
  let k = Math.floor(Math.log10(d))
  if (atMost(Number(`1e${k + 1}`), d)) k++
  return Number(`1e${k}`)
}

// How many whole blocks SimpleDraw divides a bar of this length (m) into, or undefined
// where the last one is cut short.
export function divisionsOf (length: number, units: Json | undefined): number | undefined {
  const [unit, least] = unitOf(units)
  let shown = length / unit
  let block = powerOfTen(shown)
  // A bar under a foot is divided into inches, one under an inch into tenths of one.
  if (units === 'ft' && !atMost(1, shown)) {
    shown = length / INCH
    block = atMost(1, shown) ? 1 : 0.1
  }
  if (!atMost(least, block)) return 1
  const count = Math.round(shown / block)
  return count >= 1 && Math.abs(shown / block - count) <= count * SCALE_BAR_TOLERANCE ? count : undefined
}

// How thick SimpleDraw makes a bar of this length (both m): a twentieth of it, taken down
// to 1, 2 or 5 times a power of ten in the drawing's units.
export function thicknessOf (length: number, units: Json | undefined): number {
  const [unit] = unitOf(units)
  const shown = length / unit
  const ten = powerOfTen(shown)
  const step = [5, 2, 1].find(k => atMost(k * ten, shown))!
  return step * ten * 0.05 * unit
}

export function forwardScaleBar (it: JsonObject, units: Json | undefined): JsonObject {
  const divisions = divisionsOf(it.width as number, units)
  return annotation(it, { length: it.width as number, ...(divisions !== undefined ? { divisions } : {}) })
}

export const rebuildScaleBar = (core: JsonObject, id: string, units: Json | undefined): JsonObject =>
  item(core, id, 'scale', 0, core.length as number, thicknessOf(core.length as number, units))
