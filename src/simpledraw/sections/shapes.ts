// Shapes: SimpleDraw's rectangles, ellipses, grids and trapezoids, and OFP polygons and
// ellipses. SimpleDraw draws an outline inside a shape's edge (an ellipse's where it
// says); an OFP stroke is centred on its line. So forward, a shape is written along the
// middle of its outline, and backward the outline is moved out again. A grid's inner
// lines, and the fill of an arc, which OFP never fills, are shapes of their own beside it:
// its siblings, `<id>.c1`…, `<id>.r1`… and `<id>.fill`, restored with it or not at all.
// Backward, a polygon that is a rectangle, a rounded rectangle, a triangle or a trapezoid
// is one shape; any other is a chain of plain lines (lines.ts).

import { ringIssues, validateElement } from '../../ofp/checks.ts'
import { add, cross, distance, dot, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { cosDeg, cosRad, mod360, roundAngle, roundLength, sinDeg, sinRad } from '../../util/round.ts'
import { drawnColour, ofpColour } from '../colour.ts'
import { ARC_STEP, CIRCLE_TOLERANCE, ELLIPSE_BAND_TOLERANCE, LENGTH_EPSILON, OUTLINE_LINE_WIDTH, SHAPE_FIT } from '../constants.ts'
import { curveExtremes } from './curves.ts'
import { attrsOf } from './items.ts'
import { dashOf, otherDashLength } from './lines.ts'
import { angleOf } from './text.ts'
import { widthOf } from './walls.ts'

export const SHAPE_TYPES: ReadonlySet<string> = new Set(['oblong', 'ellipse', 'grid', 'trapezoid'])
export const isShape = (el: JsonObject): boolean => el.type === 'item' && typeof el.itemType === 'string' && SHAPE_TYPES.has(el.itemType)

const DEFAULT_STROKE = '#000000'
const DEFAULT_FILL = '#888888'
const DEFAULT_CELLS = 3
const MOST_CELLS = 100
// A rounded corner's straight pieces.
const CORNER_STEPS = 90 / ARC_STEP

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')
const rounded = (p: Vec): [number, number] => [roundLength(p[0]), roundLength(p[1])]
const middle = (a: Vec, b: Vec): Vec => scale(add(a, b), 1 / 2)
const samePlace = (a: Vec, b: Vec): boolean => a[0] === b[0] && a[1] === b[1]

// ---- What SimpleDraw draws ------------------------------------------------------------

// The whole sweep of an ellipse's arc, anticlockwise in degrees, and where it starts;
// undefined for a whole ellipse.
export function arcOf (it: JsonObject): { start: number, sweep: number } | undefined {
  const a = attrsOf(it)
  const start = isNumber(a.angleStart) ? a.angleStart : 0
  const sweep = Math.min(360, Math.max(-360, (isNumber(a.angleEnd) ? a.angleEnd : 360) - start))
  return sweep === 0 || Math.abs(sweep) === 360 ? undefined : { start, sweep }
}

export const isFilled = (it: JsonObject): boolean => { const o = attrsOf(it).fillOpacity; return isNumber(o) && o > 0 }

// A rounded rectangle's corner radius, clamped to half its shorter side.
export function cornerRadius (it: JsonObject): number {
  const r = attrsOf(it).cornerRadius
  return it.itemType === 'oblong' && isNumber(r) && r > 0 ? Math.min(r, (it.width as number) / 2, (it.length as number) / 2) : 0
}

// A trapezoid as SimpleDraw corrects it on reading: its top's length, and how far the
// top's middle lies to the right of the base's. Undefined for a form or a top width SimpleDraw
// is not known to read.
export function trapezoidTop (it: JsonObject): { top: number, offset: number } | undefined {
  const a = attrsOf(it)
  const form = a.form ?? 'trapezoid'
  const top = form === 'triangle' ? 0 : form === 'parallelogram' ? it.width : form === 'trapezoid' ? a.topWidth : undefined
  if (!isNumber(top) || top < 0) return undefined
  return { top, offset: a.symmetric !== true && isNumber(a.topOffset) ? a.topOffset : 0 }
}

// How big SimpleDraw takes a shape to be, for what it draws in front of what: a filled
// arc counts for the part of the ellipse it sweeps.
export function shapeSize (it: JsonObject): number {
  return ((it.width as number) + (it.length as number)) * (it.itemType === 'ellipse' && isFilled(it) ? sweepShare(it) : 1)
}

// The share of a whole turn a filled ellipse's size is scaled by in the drawing order:
// the stored sweep taken round the circle, (end − start) mod 360, made positive, with 0
// counting as a whole turn. It is not the drawn sweep, which is clamped to ±360 and not
// taken round: 0 → −90 is drawn a quarter and ranks as three quarters.
function sweepShare (it: JsonObject): number {
  const a = attrsOf(it)
  const start = isNumber(a.angleStart) ? a.angleStart : 0
  const end = isNumber(a.angleEnd) ? a.angleEnd : 360
  const turn = ((end - start) % 360 + 360) % 360
  return turn === 0 ? 1 : turn / 360
}

interface OutlineStyle { width: number, stroke: Json | undefined, dash: string, dashScale: Json | undefined }

// ---- Forward ----------------------------------------------------------------------------

export interface ShapeForm {
  core: JsonObject
  // The grid's lines and the arc's fill, in the order SimpleDraw draws them.
  siblings: { core: JsonObject, behind: boolean }[]
  // The kinds the shape is listed under.
  listed: string[]
  // Whether it is listed as other detail, whatever its residue holds.
  undeclared: boolean
}

const cells = (v: Json | undefined): number => (isNumber(v) ? Math.min(MOST_CELLS, Math.max(1, Math.round(v))) : DEFAULT_CELLS)

function styleOf (o: OutlineStyle, fill?: string): JsonObject {
  const style: JsonObject = {}
  if (o.width > 0) {
    const stroke = drawnColour(o.stroke)
    if (stroke !== undefined) style.stroke = stroke
    style.width = o.width
    if (o.dash !== 'solid') style.dash = o.dash
  }
  if (fill !== undefined) style.fill = fill
  return style
}

const withStyle = (core: JsonObject, style: JsonObject): JsonObject => (Object.keys(style).length > 0 ? { ...core, style } : core)

// A shape's OFP core, or undefined where OFP cannot hold it: an outline as wide as the
// shape, a width or form that cannot be read, a ring OFP does not allow.
export function forwardShape (it: JsonObject): ShapeForm | undefined {
  const a = attrsOf(it)
  const id = it.id as string
  const lineWidth = a.lineWidth === undefined ? OUTLINE_LINE_WIDTH : a.lineWidth
  if (!isNumber(lineWidth) || lineWidth < 0) return undefined
  const outline: OutlineStyle = { width: lineWidth, stroke: a.strokeColor, dash: dashOf(a.strokeStyle), dashScale: a.dashScale }
  const fill = isFilled(it) ? drawnColour(a.fillColor ?? DEFAULT_FILL) : undefined
  const out: ShapeForm = { core: { id, ...(typeof it.name === 'string' ? { name: it.name } : {}) }, siblings: [], listed: [], undeclared: false }
  if (lineWidth === 0) out.listed.push('no outline')
  let otherDashes = lineWidth > 0 && otherDashLength(a.strokeStyle, a.dashScale)

  const place = placer(it)
  const sibling = (suffix: string, core: JsonObject, behind = false): void => { out.siblings.push({ core: { id: `${id}.${suffix}`, ...core }, behind }) }
  if (it.itemType === 'ellipse') {
    const e = ellipseCore(it, lineWidth)
    if (e === undefined) return undefined
    Object.assign(out.core, e, withStyle({}, styleOf(outline, e.startAngle === undefined ? fill : undefined)))
    if (validateElement('shapes', out.core).length > 0) return undefined
    out.undeclared = offBand(it, lineWidth, e.radiusX as number, e.radiusY as number)
    if (e.startAngle !== undefined && fill !== undefined) {
      const outer = arcPoints(it, e, arcOf(it)!)
      if (!validRing(outer)) return undefined
      sibling('fill', { kind: 'polygon', outer, style: { stroke: fill, fill } }, true)
    }
  } else {
    const corners = it.itemType === 'trapezoid' ? trapezoidCorners(it) : boxCorners(it.width as number, it.length as number)
    const inner = corners === undefined ? undefined : movedIn(corners, lineWidth / 2)
    if (inner === undefined) return undefined
    const radius = cornerRadius(it)
    // The radius along the middle of the outline; one the line's width takes up is lost.
    const innerRadius = roundLength(radius - lineWidth / 2)
    if (radius > 0 && innerRadius <= 0) out.undeclared = true
    const outer = (innerRadius > 0 ? roundedCorners(inner, radius - lineWidth / 2) : inner).map(place)
    // The two ends of a side of no length are one point.
    const last = outer.length - 1
    const ring = innerRadius > 0 ? outer.filter((p, k) => !(k === last ? samePlace(p, outer[0]) : k > 0 && k % (CORNER_STEPS + 1) === 0 && samePlace(p, outer[k - 1]))) : outer
    if (!validRing(ring)) return undefined
    Object.assign(out.core, { kind: 'polygon', outer: ring }, withStyle({}, styleOf(outline, fill)))
    if (it.itemType === 'grid') {
      const lines = gridLines(it, lineWidth, outline)
      // A key the grid leaves out leaves nothing in its residue by which it would be listed.
      const leavesOut = (keys: string[]): boolean => keys.some(k => a[k] === undefined)
      out.undeclared = lines.undrawn || leavesOut(['columns', 'rows']) || (a.differentInnerLines === true && leavesOut(['innerStrokeColor', 'innerStrokeStyle']))
      otherDashes ||= lines.otherDashes
      for (const l of lines.lines) sibling(l.suffix, withStyle({ kind: 'polyline', points: l.at.map(place) }, styleOf(lines.style)))
    }
  }
  if (otherDashes) out.listed.push('dash lengths')
  return out
}

// From a shape's own frame, y along its length, to the drawing, at OFP's precision.
function placer (it: JsonObject): (p: Vec) => [number, number] {
  const angle = isNumber(it.angle) ? it.angle : 0
  const [c, s] = [cosRad(angle), sinRad(angle)]
  return p => rounded([(it.x as number) + p[0] * c - p[1] * s, (it.y as number) + p[0] * s + p[1] * c])
}

const validRing = (outer: [number, number][]): boolean => {
  const polygon: JsonObject = { id: 'ring', kind: 'polygon', outer }
  return validateElement('shapes', polygon).length === 0 && ringIssues({ shapes: [polygon] }).length === 0
}

const boxCorners = (w: number, l: number): Vec[] => [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]]

// A trapezoid's corners about the middle of its box: the base left to right, then the
// top right to left, or the apex.
function trapezoidCorners (it: JsonObject): Vec[] | undefined {
  const t = trapezoidTop(it)
  if (t === undefined) return undefined
  const [b, h] = [it.width as number, it.length as number]
  const ends = [t.offset - t.top / 2, t.offset + t.top / 2]
  const cx = (Math.min(-b / 2, ends[0]) + Math.max(b / 2, ends[1])) / 2
  const top: Vec[] = t.top === 0 ? [[t.offset - cx, h / 2]] : [[ends[1] - cx, h / 2], [ends[0] - cx, h / 2]]
  return [[-b / 2 - cx, -h / 2], [b / 2 - cx, -h / 2], ...top]
}

// A convex outline, anticlockwise, with every edge moved in by `d` (out where negative);
// undefined where an edge has no length left.
function movedIn (corners: readonly Vec[], d: number): Vec[] | undefined {
  if (d === 0) return [...corners]
  const n = corners.length
  const dirs = corners.map((p, k) => unit(sub(corners[(k + 1) % n], p)))
  if (dirs.some(u => u === undefined)) return undefined
  const out = corners.map((p, k): Vec => {
    const [e, f] = [dirs[(k + n - 1) % n]!, dirs[k]!]
    // Both edges run through the corner, so it moves along `e` to where the second one,
    // moved, crosses the first.
    const from = add(p, scale(leftOf(e), d))
    const to = add(p, scale(leftOf(f), d))
    return add(from, scale(e, cross(sub(to, from), f) / cross(e, f)))
  })
  return out.every((p, k) => roundLength(dot(sub(out[(k + 1) % n], p), dirs[k]!)) > 0) ? out : undefined
}

// A box's corners, each an arc of this radius about its own centre, both ends given.
function roundedCorners (box: readonly Vec[], radius: number): Vec[] {
  return box.flatMap((p, k): Vec[] => {
    const centre: Vec = [p[0] - Math.sign(p[0]) * radius, p[1] - Math.sign(p[1]) * radius]
    return Array.from({ length: CORNER_STEPS + 1 }, (_, j) => {
      const at = 180 + 90 * k + ARC_STEP * j
      return add(centre, [radius * cosDeg(at), radius * sinDeg(at)])
    })
  })
}

// A grid's inner lines in its own frame, which divide the middle of its outline evenly
// and stop at the outline's inner edge. Their own width is read only while
// `differentInnerLines` is on, and one that is absent or not a number is the outline's;
// a width of 0 or less draws none, as OFP then does.
function gridLines (it: JsonObject, lineWidth: number, outline: OutlineStyle): { lines: { suffix: string, at: [Vec, Vec] }[], style: OutlineStyle, undrawn: boolean, otherDashes: boolean } {
  const a = attrsOf(it)
  const own = a.differentInnerLines === true
  const width = own && isNumber(a.innerLineWidth) ? a.innerLineWidth : lineWidth
  const style: OutlineStyle = own
    ? { width, stroke: a.innerStrokeColor ?? outline.stroke, dash: dashOf(a.innerStrokeStyle ?? a.strokeStyle), dashScale: a.innerDashScale }
    : outline
  const [columns, rows] = [cells(a.columns), cells(a.rows)]
  const [w, l] = [(it.width as number) - lineWidth, (it.length as number) - lineWidth]
  const some = columns > 1 || rows > 1
  // Lines of no width are drawn by neither; in an outline whose two sides meet, SimpleDraw
  // draws one box in the outline's colour.
  if (style.width <= 0) return { lines: [], style, undrawn: false, otherDashes: false }
  if (w <= lineWidth || l <= lineWidth) return { lines: [], style, undrawn: some, otherDashes: false }
  const [x, y] = [(w - lineWidth) / 2, (l - lineWidth) / 2]
  const lines: { suffix: string, at: [Vec, Vec] }[] = []
  for (let k = 1; k < columns; k++) {
    const at = -w / 2 + k * w / columns
    lines.push({ suffix: `c${k}`, at: [[at, -y], [at, y]] })
  }
  for (let k = 1; k < rows; k++) {
    const at = -l / 2 + k * l / rows
    lines.push({ suffix: `r${k}`, at: [[-x, at], [x, at]] })
  }
  return { lines, style, undrawn: false, otherDashes: own && some && otherDashLength(style.dash, style.dashScale) }
}

// Whether a grid's own inner lines are drawn dashed with another dash length.
export function gridInnerDashes (it: JsonObject): boolean {
  const a = attrsOf(it)
  const lineWidth = a.lineWidth === undefined ? OUTLINE_LINE_WIDTH : a.lineWidth
  if (!isNumber(lineWidth) || lineWidth < 0) return false
  return gridLines(it, lineWidth, { width: lineWidth, stroke: a.strokeColor, dash: dashOf(a.strokeStyle), dashScale: a.dashScale }).otherDashes
}

// ---- Ellipses ------------------------------------------------------------------------------

// Which way, and how far, an ellipse's outline lies from its edge: in, on it, or out.
const bandShift = (it: JsonObject, lineWidth: number): number => {
  const at = attrsOf(it).outlinePosition
  return at === 'centered' ? 0 : at === 'outside' ? lineWidth / 2 : -lineWidth / 2
}

function ellipseCore (it: JsonObject, lineWidth: number): JsonObject | undefined {
  const shift = bandShift(it, lineWidth)
  const [radiusX, radiusY] = [it.width, it.length].map(x => roundLength((x as number) / 2 + shift))
  if (radiusX <= 0 || radiusY <= 0) return undefined
  const core: JsonObject = { kind: 'ellipse', center: [it.x as number, it.y as number], radiusX, radiusY }
  const rotation = isNumber(it.angle) ? mod360(roundAngle(mod360(-it.angle * 180 / Math.PI))) : 0
  if (rotation !== 0) core.rotation = rotation
  const arc = arcOf(it)
  if (arc !== undefined) {
    core.startAngle = mod360(roundAngle(mod360(90 - arc.start)))
    core.sweep = -roundAngle(arc.sweep)
    if (core.sweep === 0) return undefined
  }
  return core
}

// Whether core's stroke, centred on an ellipse, lies further than ELLIPSE_BAND_TOLERANCE
// from the middle of SimpleDraw's outline, a band of even width along the shape's edge,
// at some whole degree of the ellipse's own parameter.
function offBand (it: JsonObject, lineWidth: number, radiusX: number, radiusY: number): boolean {
  const [a, b, shift] = [(it.width as number) / 2, (it.length as number) / 2, bandShift(it, lineWidth)]
  if (a === b || shift === 0) return false
  // By symmetry a quarter shows them all.
  return Array.from({ length: 91 }, (_, deg) => deg).some(deg => {
    const [c, s] = [cosDeg(deg), sinDeg(deg)]
    const out = unit([c / a, s / b])!
    return toEllipse(add([a * c, b * s], scale(out, shift)), radiusX, radiusY) > ELLIPSE_BAND_TOLERANCE
  })
}

// The distance from a point to an ellipse about [0, 0], its axes along x and y. By symmetry
// the point is taken into the first quarter, the longer axis along x. The nearest point
// of the ellipse is where the normal through it meets the point: the root, found by
// halving, of the function D. Eberly gives ("Distance from a point to an ellipse").
function toEllipse (p: Vec, rx: number, ry: number): number {
  const [e0, e1, y0, y1] = rx >= ry ? [rx, ry, Math.abs(p[0]), Math.abs(p[1])] : [ry, rx, Math.abs(p[1]), Math.abs(p[0])]
  if (y1 === 0) {
    // On the longer axis: the nearest point is its end, or off the axis where the point
    // lies inside the ellipse near its centre.
    const along = e0 * y0 / (e0 * e0 - e1 * e1)
    return along < 1 ? Math.hypot(e0 * along - y0, e1 * Math.sqrt(1 - along * along)) : Math.abs(y0 - e0)
  }
  if (y0 === 0) return Math.abs(y1 - e1)
  const [z0, z1] = [y0 / e0, y1 / e1]
  const r0 = (e0 / e1) ** 2
  const D = (s: number): number => (r0 * z0 / (s + r0)) ** 2 + (z1 / (s + 1)) ** 2 - 1
  if (D(0) === 0) return 0
  let [lo, hi] = D(0) < 0 ? [z1 - 1, 0] : [0, Math.hypot(r0 * z0, z1) - 1]
  let s = (lo + hi) / 2
  for (let k = 0; k < 1100 && s !== lo && s !== hi; k++, s = (lo + hi) / 2) {
    const d = D(s)
    if (d === 0) break
    if (d > 0) lo = s
    else hi = s
  }
  return Math.hypot(r0 * y0 / (s + r0) - y0, y1 / (s + 1) - y1)
}

// Points along core's arc from its start to its end, equal steps of at most ARC_STEP.
function arcPoints (it: JsonObject, core: JsonObject, arc: { start: number, sweep: number }): [number, number][] {
  const n = Math.max(2, Math.ceil(Math.abs(arc.sweep) / ARC_STEP - LENGTH_EPSILON))
  return Array.from({ length: n + 1 }, (_, k) => {
    const at = arc.start + arc.sweep * k / n
    return placer(it)([(core.radiusX as number) * cosDeg(at), (core.radiusY as number) * sinDeg(at)])
  })
}

// ---- Boxes ----------------------------------------------------------------------------------

const DEGREES = 180 / Math.PI

// The point of an OFP ellipse at an angle clockwise from its own +y.
function ellipsePoint (core: JsonObject): (deg: number) => Vec {
  const turn = isNumber(core.rotation) ? core.rotation : 0
  const [c, s] = [cosDeg(turn), sinDeg(turn)]
  const [rx, ry] = [core.radiusX as number, core.radiusY as number]
  return deg => {
    const [x, y] = [rx * sinDeg(deg), ry * cosDeg(deg)]
    return add(core.center as [number, number], [x * c + y * s, y * c - x * s])
  }
}

export const isArc = (core: JsonObject): boolean => isNumber(core.sweep) && isNumber(core.startAngle)

// An OFP ellipse or arc as straight pieces of at most `step` degrees; a whole one's first
// point once.
export function ellipsePath (core: JsonObject, step: number): Vec[] {
  const at = ellipsePoint(core)
  const sweep = isArc(core) ? core.sweep as number : 360
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step))
  return Array.from({ length: n + (isArc(core) ? 1 : 0) }, (_, k) => at((isArc(core) ? core.startAngle as number : 0) + sweep * k / n))
}

// Points of an OFP shape whose bounding box is the shape's, its stroke left out.
export function shapeExtremes (core: JsonObject): Vec[] {
  if (core.kind === 'curve') return curveExtremes(core)
  if (core.kind !== 'ellipse') {
    const outline = core.kind === 'polygon' ? core.outer : core.points
    return Array.isArray(outline) ? outline.filter(isPoint) : []
  }
  if (!isPoint(core.center) || !isNumber(core.radiusX) || !isNumber(core.radiusY)) return []
  const at = ellipsePoint(core)
  const [o, right, up] = [core.center, at(90), at(0)]
  const turning = [0, 1].flatMap(k => { const deg = Math.atan2(right[k] - o[k], up[k] - o[k]) * DEGREES; return [deg, deg + 180] })
  if (!isArc(core)) return turning.map(at)
  const [start, sweep] = [core.startAngle as number, core.sweep as number]
  const passed = (deg: number): boolean => mod360(sweep > 0 ? deg - start : start - deg) <= Math.abs(sweep)
  return [at(start), at(start + sweep), ...turning.filter(passed).map(at)]
}

export function shapeCentre (core: JsonObject): [number, number] | undefined {
  const points = shapeExtremes(core)
  if (points.length === 0) return undefined
  const mid = (k: 0 | 1): number => (Math.min(...points.map(p => p[k])) + Math.max(...points.map(p => p[k]))) / 2
  return [mid(0), mid(1)]
}

// Where the name of an area goes: the centre of its box or, where that is not inside the
// area, the middle of the area's widest stretch at that height.
export function namePlace (polygon: JsonObject): [number, number] {
  const rings = [polygon.outer, ...(Array.isArray(polygon.holes) ? polygon.holes : [])].map(r => (Array.isArray(r) ? r : []).filter(isPoint))
  const [x, y] = shapeCentre({ kind: 'polygon', outer: rings[0] })!
  // Where the outline and the holes cross that height, left to right: the area lies between
  // the first and the second, the third and the fourth, and so on.
  const at: number[] = []
  for (const ring of rings) {
    ring.forEach((a, k) => {
      const b = ring[(k + 1) % ring.length]
      if ((a[1] > y) !== (b[1] > y)) at.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]))
    })
  }
  at.sort((a, b) => a - b)
  const stretches = Array.from({ length: Math.floor(at.length / 2) }, (_, k) => [at[2 * k], at[2 * k + 1]])
  if (stretches.length === 0 || stretches.some(([from, to]) => from < x && x < to)) return [x, y]
  const [from, to] = stretches.reduce((best, s) => (s[1] - s[0] > best[1] - best[0] ? s : best))
  return [(from + to) / 2, y]
}

// How far the centre OFP gives a shape lies from the item's own, by which SimpleDraw places
// a text attached to it. A difference no larger than the rounding of the corners is 0.
export function centreOff (item: JsonObject, core: JsonObject): [number, number] {
  const c = shapeCentre(core)
  const off = (from: Json | undefined, to: number | undefined): number => { const d = (to ?? 0) - (from as number); return Math.abs(d) <= CIRCLE_TOLERANCE + LENGTH_EPSILON ? 0 : d }
  return c === undefined ? [0, 0] : [off(item.x, c[0]), off(item.y, c[1])]
}

// The mitre limit of a canvas: how many times its width a stroke's corner may be long before
// it is cut off.
const MITRE_LIMIT = 10

// Whether a ring that comes back as one of SimpleDraw's shapes has an outline and a corner
// too sharp for that limit. The shape's box lies half the outline's width out from each
// side, which puts its corner there more than five widths past the ring's own. Whether
// SimpleDraw's outline reaches that far is not known.
export function sharpOutline (outer: Json | undefined, style: Json | undefined): boolean {
  if (!isJsonObject(style) || !isNumber(style.width) || style.width <= 0 || !Array.isArray(outer)) return false
  const ring = outer.filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every(isNumber))
  return ring.some((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length]
    const b = ring[(i + 1) % ring.length]
    const u: [number, number] = [a[0] - p[0], a[1] - p[1]]
    const v: [number, number] = [b[0] - p[0], b[1] - p[1]]
    if (Math.hypot(...u) === 0 || Math.hypot(...v) === 0) return false
    return Math.sin(Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) / 2) * MITRE_LIMIT < 1
  })
}

// ---- Backward ----------------------------------------------------------------------------

// What a polygon's corners give back: a shape's type, place, size and own keys, in the
// drawing at OFP's precision, once its outline is moved out by half its line.
interface Fitted { itemType: string, centre: Vec, along: Vec, width: number, length: number, keys: JsonObject }

// The shape SimpleDraw's tools would write for an OFP polygon, ellipse or area, or
// undefined for an outline it has no shape for.
export function rebuildShape (kind: 'polygon' | 'ellipse', core: JsonObject, outer: readonly Json[], id: string): JsonObject | undefined {
  const style = isJsonObject(core.style) ? core.style : {}
  const line = widthOf(style.width)
  const look: JsonObject = {
    lineWidth: line > 0 ? line : OUTLINE_LINE_WIDTH,
    strokeColor: ofpColour(style.stroke) ?? DEFAULT_STROKE,
    strokeStyle: dashOf(style.dash),
    fillColor: ofpColour(style.fill) ?? DEFAULT_FILL,
    fillOpacity: ofpColour(style.fill) !== undefined && !(kind === 'ellipse' && isArc(core)) ? 1 : 0
  }
  const name: JsonObject = typeof core.name === 'string' ? { name: core.name } : {}
  if (kind === 'ellipse') {
    const [x, y] = core.center as [number, number]
    const start = isArc(core) && Math.abs(core.sweep as number) < 360 ? roundAngle(90 - mod360(core.startAngle as number)) : undefined
    return {
      id, type: 'item', itemType: 'ellipse', x, y, angle: angleOf(core.rotation), draft: false,
      width: roundLength(2 * (core.radiusX as number) + line),
      length: roundLength(2 * (core.radiusY as number) + line),
      itemAttributes: { ...look, angleStart: start ?? 0, angleEnd: start === undefined ? 360 : roundAngle(start - (core.sweep as number)), outlinePosition: 'inside' },
      ...name
    }
  }
  const ring = outer.filter(isPoint)
  // Taken anticlockwise, from the same first corner.
  if (ring.reduce((sum, p, k) => sum + cross(p, ring[(k + 1) % ring.length]), 0) < 0) ring.splice(1, ring.length, ...ring.slice(1).reverse())
  const f = rectangle(ring, line) ?? roundedRectangle(ring, line) ?? triangle(ring, line) ?? trapezoid(ring, line)
  if (f === undefined) return undefined
  return {
    id, type: 'item', itemType: f.itemType, x: roundLength(f.centre[0]), y: roundLength(f.centre[1]),
    angle: angleOf(-roundAngle(Math.atan2(f.along[1], f.along[0]) * DEGREES)), draft: false,
    width: roundLength(f.width), length: roundLength(f.length),
    itemAttributes: { ...f.keys, ...look }, ...name
  }
}

// The shape an element of an OFP list comes back as, or undefined for one that comes back
// as lines, or as something else. An area's name is a text of its own.
export function shapeItem (list: string, el: JsonObject, id: string): JsonObject | undefined {
  if (list === 'shapes' && el.kind === 'ellipse') return rebuildShape('ellipse', el, [], id)
  if (list === 'shapes' && el.kind === 'polygon') return rebuildShape('polygon', el, el.outer as Json[], id)
  if (list !== 'areas' || !isJsonObject(el.polygon) || !Array.isArray(el.polygon.outer)) return undefined
  return rebuildShape('polygon', el.style === undefined ? {} : { style: el.style }, el.polygon.outer, id)
}

const near = (a: readonly Vec[], b: readonly Vec[]): boolean => a.length === b.length && a.every((p, k) => distance(p, b[k]) <= SHAPE_FIT + LENGTH_EPSILON)
const inDrawing = (centre: Vec, along: Vec) => (p: Vec): Vec => add(centre, add(scale(along, p[0]), scale(leftOf(along), p[1])))
const mean = (points: readonly Vec[]): Vec => scale(points.reduce((a, b) => add(a, b), [0, 0]), 1 / points.length)

// The direction of a box's first side and its two sizes, from vectors along its first two
// sides: the longer side's, the first's where they are as long.
function boxOf (first: Vec, second: Vec): { along: Vec, w: number, l: number } | undefined {
  const [w, l] = [Math.hypot(...first), Math.hypot(...second)]
  const along = l > w + CIRCLE_TOLERANCE ? unit(scale(leftOf(second), -1)) : unit(first)
  return along === undefined ? undefined : { along, w, l }
}

function rectangle (p: readonly Vec[], line: number): Fitted | undefined {
  if (p.length !== 4) return undefined
  const [s0, s1, s2, s3] = p.map((q, k) => sub(p[(k + 1) % 4], q))
  const b = boxOf(scale(sub(s0, s2), 1 / 2), scale(sub(s1, s3), 1 / 2))
  if (b === undefined) return undefined
  const centre = mean(p)
  // The mean of the two sides' lengths: the length of their mean, which `boxOf` takes, can be less.
  const [w, l] = [(Math.hypot(...s0) + Math.hypot(...s2)) / 2, (Math.hypot(...s1) + Math.hypot(...s3)) / 2]
  if (!near(p, boxCorners(w, l).map(inDrawing(centre, b.along)))) return undefined
  return { itemType: 'oblong', centre, along: b.along, width: w + line, length: l + line, keys: { cornerRadius: 0 } }
}

// The ring of a rounded rectangle has the two ends of each corner's arc, except where a
// side has no length, whose ends are one point: every way the points that are missing can
// lie is tried.
function roundedRectangle (p: readonly Vec[], line: number): Fitted | undefined {
  const each = CORNER_STEPS + 1
  const missing = 4 * each - p.length
  if (missing < 0 || missing > 4) return undefined
  for (let gone = 0; gone < 16; gone++) {
    // Bit k: the side before corner k has no length.
    const sides = [0, 1, 2, 3].map(k => (gone >> k) & 1)
    if (sides.reduce((a, b) => a + b, 0) !== missing) continue
    let at = 0
    const full = Array.from({ length: 4 * each }, (_, k): Vec => {
      if (k === 4 * each - 1 && sides[0] === 1) return p[0]
      return k > 0 && k % each === 0 && sides[k / each] === 1 ? p[at - 1] : p[at++]
    })
    const f = fitRounded(full, each)
    if (f !== undefined) return { itemType: 'oblong', centre: f.centre, along: f.along, width: f.w + line, length: f.l + line, keys: { cornerRadius: roundLength(f.radius + line / 2) } }
  }
  return undefined
}

function fitRounded (p: readonly Vec[], each: number): { centre: Vec, along: Vec, w: number, l: number, radius: number } | undefined {
  // The first and last point of each corner's arc.
  const [a0, a1, b0, b1, c0, c1, d0, d1] = [0, 1, 2, 3].flatMap(k => [p[k * each], p[k * each + each - 1]])
  const b = boxOf(middle(sub(b1, a0), sub(c0, d1)), middle(sub(c1, b0), sub(d0, a1)))
  if (b === undefined) return undefined
  const straight = middle(sub(b0, a1), sub(c1, d0))
  const upright = middle(sub(c0, b1), sub(d1, a0))
  const radius = (b.w - dot(straight, b.along) + b.l - dot(upright, leftOf(b.along))) / 4
  if (!(radius > 0)) return undefined
  const centre = mean(p)
  return near(p, roundedCorners(boxCorners(b.w, b.l), radius).map(inDrawing(centre, b.along))) ? { centre, ...b, radius } : undefined
}

function triangle (p: readonly Vec[], line: number): Fitted | undefined {
  const along = p.length === 3 ? unit(sub(p[1], p[0])) : undefined
  return along === undefined ? undefined : onBase(p, along, line, 'triangle')
}

// Two parallel sides, the base the first of the pair, the shape running the way the longer
// of them does.
function trapezoid (ring: readonly Vec[], line: number): Fitted | undefined {
  if (ring.length !== 4) return undefined
  for (const k of [0, 1]) {
    const p = [...ring.slice(k), ...ring.slice(0, k)]
    const [base, top] = [sub(p[1], p[0]), sub(p[2], p[3])]
    const [b, t] = [Math.hypot(...base), Math.hypot(...top)]
    const along = unit(t > b ? scale(top, Math.sign(dot(top, base))) : base)
    if (along === undefined) continue
    const [from, to] = [middle(p[0], p[1]), middle(p[2], p[3])]
    const fitted = [add(from, scale(along, -b / 2)), add(from, scale(along, b / 2)), add(to, scale(along, t / 2)), add(to, scale(along, -t / 2))]
    if (near(p, fitted)) return onBase(fitted, along, line, Math.abs(b - t) <= SHAPE_FIT + LENGTH_EPSILON ? 'parallelogram' : 'trapezoid')
  }
  return undefined
}

// A triangle or trapezoid by its corners, the base first, moved out by half its line.
function onBase (inner: readonly Vec[], along: Vec, line: number, form: string): Fitted | undefined {
  const p = movedIn(inner, -line / 2)
  if (p === undefined) return undefined
  const up = leftOf(along)
  const right = p.map(q => dot(sub(q, p[0]), along))
  const [base, height] = [right[1], dot(sub(p[2], p[0]), up)]
  const apex = p.length === 3
  const top = apex ? 0 : right[2] - right[3]
  const offset = roundLength((apex ? right[2] : (right[2] + right[3]) / 2) - base / 2)
  const symmetric = form !== 'parallelogram' && Math.abs(offset) <= CIRCLE_TOLERANCE
  const x = (Math.min(...right) + Math.max(...right)) / 2
  return {
    itemType: 'trapezoid',
    centre: add(p[0], add(scale(along, x), scale(up, height / 2))),
    along,
    width: base,
    length: height,
    keys: { form, topWidth: roundLength(form === 'parallelogram' ? base : top), topOffset: symmetric ? 0 : offset, symmetric }
  }
}
