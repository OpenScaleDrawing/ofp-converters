// Walls: SimpleDraw lines of type `externalWall` or `internalWall`, and OFP walls.
// Forward, a wall's ends become its reference line and its two widths its left
// and right widths; its points come back through its residue's `ids`. A wall whose
// two ends are at the same place has no core form (OFP's `start` and `end` must
// differ), and is kept whole in the file residue. Backward, a wall is rebuilt as
// the wall tools write one. Joins are in joins.ts.

import { isJsonObject, isTruthy, type Json, type JsonObject } from '../../util/json.ts'
import { distance, type Vec } from '../../util/geometry.ts'
import { BANDS } from '../../ofp/bands.ts'
import { functionalColour, ofpColour, styleStringColour } from '../colour.ts'
import { INTERNAL_WALL_MAX_THICKNESS, LENGTH_EPSILON, POINT_SHARING } from '../constants.ts'

export const WALL_LINE_TYPES: readonly string[] = ['externalWall', 'internalWall']

export const isWallLine = (line: JsonObject): boolean => typeof line.lineType === 'string' && WALL_LINE_TYPES.includes(line.lineType)

export const isPlainLine = (line: JsonObject): boolean => typeof line.lineType !== 'string' || line.lineType === 'line'

// A width as the converter reads it: a number of 0 or more. Anything else is
// read as 0; the stored value comes back through the residue.
export const widthOf = (v: Json | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

// A point's coordinates, if it has them.
export function coordsOf (p: JsonObject | undefined): [number, number] | undefined {
  return p !== undefined && typeof p.x === 'number' && typeof p.y === 'number' ? [p.x, p.y] : undefined
}

// The points of a file by id: the first point with each id.
export function pointsById (file: JsonObject): Map<string, JsonObject> {
  const data = isJsonObject(file.data) ? file.data : {}
  const out = new Map<string, JsonObject>()
  for (const p of Array.isArray(data.points) ? data.points : []) {
    if (isJsonObject(p) && typeof p.id === 'string' && !out.has(p.id)) out.set(p.id, p)
  }
  return out
}

// Two ends this close are at the same place: a wall between them has no length.
export const isZeroLength = (a: Vec, b: Vec): boolean => distance(a, b) <= POINT_SHARING

// Whether a line's two ends are at the same place, by its points in `points`.
// A line whose points are not both there is not (the load drops it).
export function lineIsZeroLength (line: JsonObject, points: ReadonlyMap<string, JsonObject>): boolean {
  if (typeof line.start !== 'string' || typeof line.end !== 'string') return false
  if (line.start === line.end) return points.has(line.start)
  const a = coordsOf(points.get(line.start))
  const b = coordsOf(points.get(line.end))
  return a !== undefined && b !== undefined && isZeroLength(a, b)
}

// ---- Forward --------------------------------------------------------------------

// The colour a wall is drawn in, which the app's flat shader reads as a CSS colour,
// by way of a style string (styleStringColour): a hex colour of three or six digits, a
// colour name, an `rgb()` or `hsl()` colour (see functionalColour; the alpha dropped).
// A hex colour with an alpha, a form it cannot read, or a value that is not text is
// drawn white, the shader's start colour. Undefined, the default, when it stores none;
// a stored `null` is none. A plain line with width is drawn by the same shader.
export function wallColour (line: JsonObject): string | undefined {
  const c = line.color
  if (c === undefined || c === null) return undefined
  const read = typeof c === 'string' ? styleStringColour(c).value : undefined
  if (read === undefined || /^#[0-9a-fA-F]{4}$|^#[0-9a-fA-F]{8}$/.test(read)) return '#ffffff'
  return functionalColour(read) ?? ofpColour(read) ?? '#ffffff'
}

// Whether a line's or curve's colour stops SimpleDraw's render pass. The key SimpleDraw
// orders lines and curves by, worked out for each before it is drawn, throws on a colour
// that is truthy and not text. The key of one in front does not read the colour.
export const colourStopsDrawing = (line: JsonObject): boolean =>
  isTruthy(line.color) && typeof line.color !== 'string' && line.displayLayer !== 'front'

// A wall's core, without its connections (joins.ts): the reference line from start
// to end, the widths (outside is left of start to end), its colour and its name.
export function forwardWall (line: JsonObject, start: Vec, end: Vec): JsonObject {
  const wall: JsonObject = { id: line.id as string }
  if (typeof line.name === 'string') wall.name = line.name
  const stroke = wallColour(line)
  if (stroke !== undefined) wall.style = { stroke }
  wall.start = [start[0], start[1]]
  wall.end = [end[0], end[1]]
  wall.leftWidth = widthOf(line.outsideWidth)
  wall.rightWidth = widthOf(line.insideWidth)
  return wall
}

// ---- Backward ---------------------------------------------------------------------

// Whether OFP draws a line in front of items, as SimpleDraw draws one whose `displayLayer`
// is `front`: its band, stated or else its list's (`own`), is above `items`.
export function inFront (el: JsonObject, own: string): boolean {
  const stated = isJsonObject(el.stacking) ? el.stacking.band : undefined
  const band = typeof stated === 'string' ? stated : own
  return BANDS.indexOf(band) > BANDS.indexOf('items')
}

// The line a wall's core gives, with the point ids given, as the wall tools write
// one: an external wall (thicker than INTERNAL_WALL_MAX_THICKNESS) with a fixed
// direction, an internal one without, a width of 0 left out, and no
// `displayLayer` unless the wall is drawn in front of items.
export function rebuildWall (wall: JsonObject, id: string, startId: string, endId: string): JsonObject {
  const left = widthOf(wall.leftWidth)
  const right = widthOf(wall.rightWidth)
  const external = left + right > INTERNAL_WALL_MAX_THICKNESS + LENGTH_EPSILON
  const line: JsonObject = { id, type: 'line', start: startId, end: endId, draft: false, lineType: external ? 'externalWall' : 'internalWall' }
  if (external) line.fixedDirection = true
  if (left > 0) line.outsideWidth = left
  if (right > 0) line.insideWidth = right
  const stroke = isJsonObject(wall.style) ? ofpColour(wall.style.stroke) : undefined
  if (stroke !== undefined) line.color = stroke
  if (inFront(wall, 'walls')) line.displayLayer = 'front'
  if (typeof wall.name === 'string') line.name = wall.name
  return line
}

// A separator as SimpleDraw can hold one: a plain dashed hairline at the back.
export function rebuildSeparator (id: string, startId: string, endId: string): JsonObject {
  return { id, type: 'line', start: startId, end: endId, draft: false, lineType: 'line', strokeStyle: 'dashed', displayLayer: 'back' }
}

// An open wall (a railing or balustrade) as a plain line: a solid line of no width, which
// SimpleDraw draws in plan and not in 3D.
export function rebuildRailing (id: string, startId: string, endId: string): JsonObject {
  return { id, type: 'line', start: startId, end: endId, draft: false, lineType: 'line', displayLayer: 'back' }
}

// A point as the tools write one.
export function rebuildPoint (id: string, at: Vec): JsonObject {
  return { id, type: 'point', x: at[0], y: at[1], draft: false }
}
