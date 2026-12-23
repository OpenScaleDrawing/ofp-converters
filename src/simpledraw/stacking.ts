// Drawing order. SimpleDraw draws by layer (back lines, then items, stairs and texts
// as one layer ranked by size, then doors and windows, then front lines); OFP by
// band, `order`, larger area first, then id. For every two elements whose drawn
// outlines share more than OVERLAP_AREA, both orders are worked out. Overlapping
// elements chain into groups, and a group in which any pair disagrees has every
// element corrected with `stacking`, so that OFP draws the group as SimpleDraw does.
// One predicate decides whether a pair disagrees, for the export's groups and the
// import's report: lines of one layer and one colour never do, since their union is the
// same in either order, nor do two doors or windows, which SimpleDraw gives no order
// among. SimpleDraw ranks each part of a staircase as an item of its
// own, and OFP the staircase as one: where its parts fall on both sides of an
// element they overlap, no `stacking` can hold both, and the pair disagrees
// whatever is written. See DESIGN-NOTES.md, "Drawing order".

import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { add, cross, leftOf, scale, sub, unit, type Vec } from '../util/geometry.ts'
import { cosDeg, cosRad, roundTo, sinDeg, sinRad } from '../util/round.ts'
import { ANGLE_EPSILON, ARC_STEP, CURVE_FLATNESS, FILL_DEPTH, LENGTH_EPSILON, MITRE_FALLBACK_RATIO, OVERLAP_AREA, SIZE_DEPTH, SWING_ARC_STEPS, TEXT_WIDTH_EM } from './constants.ts'
import { joinedWalls, type JoinedWall } from './sections/faces.ts'
import { longestLine } from './sections/text.ts'
import { wallColour, widthOf } from './sections/walls.ts'
import { drawnColour } from './colour.ts'
import { curveWidth, flattened } from './sections/curves.ts'
import { ellipsePath, forwardShape, isArc, isFilled, isShape, shapeSize } from './sections/shapes.ts'
import { isBackground } from './sections/images.ts'
import { ELEMENT_ARRAYS } from './load.ts'

// OFP's bands, back to front.
export const BANDS: readonly string[] = ['back', 'images', 'areas', 'rooms', 'filledShapes', 'floorOpenings', 'stairs', 'walls', 'separators', 'openings',
  'items', 'worktops', 'shapes', 'dimensions', 'compasses', 'scaleBars', 'labels', 'front']

// Whether OFP fills an element's outline: a closed one with a fill.
const fills = (core: JsonObject): boolean => isJsonObject(core.style) && core.style.fill !== undefined
const isClosed = (core: JsonObject): boolean => core.kind === 'polygon' || (core.kind === 'ellipse' && !isArc(core)) || (core.kind === 'curve' && core.closed === true)

// The band an element is drawn in when it states none: its list's, but for a shape that
// is filled.
const ownBand = (x: { list: string, core: JsonObject }): string => (x.list === 'shapes' && isClosed(x.core) && fills(x.core) ? 'filledShapes' : x.list)

// SimpleDraw's layers, back to front: background images, back lines, then items, stairs and texts,
// then doors and windows, then front lines.
const BACKGROUND = 1
const BACK = 3
const ITEMS = 4
const OPENINGS = 5
const FRONT = 6

// A part of a staircase as SimpleDraw ranks it: an item of its own.
export interface DrawnPart {
  pieces: Vec[][]
  size: number
  place: number
}

// An element as both apps draw it: its OFP element, the SimpleDraw element it is
// (a staircase's first part, for a staircase of several), and its outline as convex
// pieces.
export interface Drawn {
  list: string
  index: number
  core: JsonObject
  pieces: Vec[][]
  layer: number
  // Layer 4: width + length (a text's drawn width + height). Layers 3 and 6: the
  // line's width.
  size: number
  // Layer 3: darkness and hue as SimpleDraw ranks them (a colour name, or a value
  // that names no colour, ranks as black with no hue), and the colour it draws in,
  // resolved (white for a value that names no colour).
  dark: number
  hue: number
  colour: string
  // Its place among the file's elements, for exact ties.
  place: number
  // A staircase of several parts: each part, the first part first.
  parts?: DrawnPart[]
  // One of the shapes, not a line: its outline's stroke, where it has one, and whether
  // SimpleDraw fills it.
  shape?: { outline: Vec[][], filled: boolean }
  // The place of a grid's line or an arc's fill in its group, back to front, the shape
  // itself being 0: the parts of one SimpleDraw element have its size and place.
  part?: number
  // A wall or plain line of no width: the hairlines SimpleDraw draws it as.
  hairlines?: [Vec, Vec][]
  // OFP's plan area, once asked for.
  area?: number
}

// The input for one OFP element: its list, index and core, and the SimpleDraw
// elements it is drawn as, as the app loads them, with their places (`places`, one
// for each of `sd`; else `place` for each).
export interface DrawnSource {
  list: string
  index: number
  core: JsonObject
  sd: JsonObject[]
  place: number
  places?: number[]
  // For a grid's line or an arc's fill: its place in the group.
  part?: number
}

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(isNumber)

// ---- Outlines -----------------------------------------------------------------------

// A rectangle centred at `c`, `w` across and `l` along the direction at angle `a`
// (radians, anticlockwise, 0 along +y), as SimpleDraw places an item.
function rectangle (c: Vec, w: number, l: number, a: number): Vec[] {
  const u: Vec = [-sinRad(a), cosRad(a)]
  const s = scale(leftOf(u), w / 2)
  const h = scale(u, l / 2)
  return [add(sub(c, h), s), sub(sub(c, h), s), sub(add(c, h), s), add(add(c, h), s)]
}

// A quadrilateral as two triangles, which are convex however it is shaped. A
// rectangle is convex already, and is one piece.
const triangles = (q: Vec[]): Vec[][] => [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]

// An item's or staircase part's footprint.
function footprint (it: JsonObject): Vec[] | undefined {
  if (!isNumber(it.x) || !isNumber(it.y) || !isNumber(it.width) || !isNumber(it.length)) return undefined
  return rectangle([it.x, it.y], it.width, it.length, isNumber(it.angle) ? it.angle : 0)
}

// An opening's outline: the hole across its wall's full thickness over its span,
// and, for a door that swings, each leaf's swing at its open angle, from the jamb it
// is hinged on, on the face it sits at.
function openingPieces (o: JsonObject, wall: JsonObject | undefined): Vec[][] {
  if (wall === undefined || !isPoint(wall.start) || !isPoint(wall.end) || !isNumber(o.position) || !isNumber(o.width)) return []
  const d = unit(sub(wall.end, wall.start))
  if (d === undefined) return []
  const origin: Vec = wall.start
  const len = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])
  const n = leftOf(d)
  const left = widthOf(wall.leftWidth)
  const right = widthOf(wall.rightWidth)
  const centre = o.anchor === 'end' ? len - o.position : o.position
  const at = (along: number, across: number): Vec => add(add(origin, scale(d, along)), scale(n, across))
  const a = centre - o.width / 2
  const b = centre + o.width / 2
  const pieces = triangles([at(a, left), at(b, left), at(b, -right), at(a, -right)])
  const operation = typeof o.operation === 'string' ? o.operation : 'swing'
  if (o.kind !== 'door' && o.kind !== 'gate') return pieces
  if (operation !== 'swing' && operation !== 'doubleActing') return pieces
  const open = isNumber(o.openAngle) ? o.openAngle : 90
  if (open <= 0) return pieces
  const side = o.swingSide === 'right' ? -1 : 1
  const inset = isNumber(o.inset) ? o.inset : 0
  const across = o.insetFace === 'right' ? -right + inset : left - inset
  const leaves = isNumber(o.leaves) && o.leaves === 2 ? 2 : 1
  const hinges: [number, number][] = leaves === 2
    ? [[a, 1], [b, -1]]
    : o.hingeEnd === 'end' ? [[b, -1]] : [[a, 1]]
  const r = o.width / leaves
  for (const [s, toward] of hinges) {
    const h = at(s, across)
    // From closed (along the wall, towards the other jamb) to open, turning towards
    // the swing side, in pieces of at most a quarter turn.
    const start = Math.atan2(d[1] * toward, d[0] * toward) * 180 / Math.PI
    const turn = side * toward > 0 ? 1 : -1
    const sweep = Math.min(open, 360)
    for (let done = 0; done < sweep; done += 90) {
      const part = Math.min(90, sweep - done)
      const pts: Vec[] = [h]
      for (let k = 0; k <= SWING_ARC_STEPS; k++) {
        const ang = start + turn * (done + part * k / SWING_ARC_STEPS)
        pts.push(add(h, [r * cosDeg(ang), r * sinDeg(ang)]))
      }
      pieces.push(pts)
    }
  }
  return pieces
}

// A text's outline: its drawn width (the longest line, TEXT_WIDTH_EM ems a
// character) by its lines' height, centred where it is drawn, turned with it.
function textPieces (t: JsonObject, label: JsonObject): { pieces: Vec[][], size: number } | undefined {
  if (!isNumber(t.x) || !isNumber(t.y) || !isNumber(label.size) || typeof label.text !== 'string') return undefined
  const w = longestLine(label.text) * TEXT_WIDTH_EM * label.size
  const h = label.text.split('\n').length * label.size
  const a = isNumber(t.angle) ? t.angle : 0
  return { pieces: [rectangle([t.x, t.y], w, h, a)], size: w + h }
}

// The body of a stroke of this width along a line, one piece a segment, each corner
// mitred as OFP draws it. A mitre longer than MITRE_FALLBACK_RATIO allows is cut
// square, as a wall's body is.
export function strokePieces (points: readonly Vec[], closed: boolean, width: number): Vec[][] {
  const n = points.length
  const segments = closed ? n : n - 1
  const at = (k: number): Vec => points[(k + n) % n]
  const dirs = Array.from({ length: segments }, (_, k) => unit(sub(at(k + 1), at(k))))
  const h = width / 2
  // How far past the end of a segment along `d` its left face runs at the corner with
  // the next segment, along `e`; its right face runs as far the other way. One of the
  // two is trimmed, which may not take more than the segment's own `length`.
  const mitre = (d: Vec | undefined, e: Vec | undefined, length: number): number => {
    if (d === undefined || e === undefined || Math.abs(cross(d, e)) <= ANGLE_EPSILON) return 0
    const t = -h * cross(d, e) / (1 + d[0] * e[0] + d[1] * e[1])
    return Math.hypot(t, h) > Math.min(MITRE_FALLBACK_RATIO * h, length) + LENGTH_EPSILON ? 0 : t
  }
  const pieces: Vec[][] = []
  for (let k = 0; k < segments; k++) {
    const d = dirs[k]
    if (d === undefined) continue
    const [a, b] = [at(k), at(k + 1)]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const s = closed || k > 0 ? mitre(dirs[(k - 1 + segments) % segments], d, length) : 0
    const e = closed || k < segments - 1 ? mitre(d, dirs[(k + 1) % segments], length) : 0
    const side = scale(leftOf(d), h)
    pieces.push(...triangles([add(add(a, side), scale(d, -s)), add(add(b, side), scale(d, e)), add(sub(b, side), scale(d, -e)), add(sub(a, side), scale(d, s))]))
  }
  return pieces
}

// The line a shape's stroke runs along, a curve or an ellipse as straight pieces; a
// polyline that ends where it starts is joined there only when it is closed.
function strokePath (core: JsonObject): { points: Vec[], closed: boolean } {
  if (core.kind === 'ellipse') return { points: ellipsePath(core, ELLIPSE_STEP), closed: !isArc(core) }
  if (core.kind === 'curve') return { points: flattened(core, CURVE_FLATNESS), closed: core.closed === true }
  const points = ((core.kind === 'polygon' ? core.outer : core.points) as Json[] | undefined ?? []).filter(isPoint)
  return { points, closed: core.kind === 'polygon' }
}

// The degrees of a drawn piece of an ellipse.
const ELLIPSE_STEP = ARC_STEP / 2

// One of SimpleDraw's shapes, or a line or fill beside it: its stroke, and with a fill the
// whole of its body, out to the stroke's outer edge.
function shapePieces (core: JsonObject): { pieces: Vec[][], outline: Vec[][] } {
  const { points, closed } = strokePath(core)
  const width = isJsonObject(core.style) ? widthOf(core.style.width) : 0
  const outline = width > 0 ? strokePieces(points, closed, width) : []
  if (!closed || !fills(core)) return { pieces: outline, outline }
  return { pieces: [points, ...outline], outline }
}

// ---- Colours, as SimpleDraw ranks them ------------------------------------------------

// The red, green and blue of a stored hex colour of three or six digits; anything
// else, a colour name and a hex colour with an alpha included, ranks as black with no
// hue.
function rgbOf (v: Json | undefined): [number, number, number] | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.toLowerCase()
  const six = /^#([0-9a-f]{6})$/.exec(s)
  const three = /^#([0-9a-f]{3})$/.exec(s)
  const hex = six !== null ? six[1] : three !== null ? [...three[1]].map(c => c + c).join('') : undefined
  if (hex === undefined) return undefined
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
}

// Darkness as the mean of red, green and blue (lower is darker), and the hue in
// degrees, or -1 for none.
function rank (v: Json | undefined): { dark: number, hue: number } {
  const rgb = rgbOf(v)
  if (rgb === undefined) return { dark: 0, hue: -1 }
  const [r, g, b] = rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const dark = (r + g + b) / 3
  if (max === min) return { dark, hue: -1 }
  const c = max - min
  const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4
  return { dark, hue: (h * 60 + 360) % 360 }
}

// The places of a file's elements, in the format's array order: what an exact tie
// in drawing order goes by.
export function placesOf (file: JsonObject): Map<string, { el: JsonObject, place: number }> {
  const out = new Map<string, { el: JsonObject, place: number }>()
  const data = isJsonObject(file.data) ? file.data : {}
  let place = 0
  for (const list of ELEMENT_ARRAYS) {
    for (const el of Array.isArray(data[list]) ? data[list] : []) {
      if (!isJsonObject(el)) { place++; continue }
      if (typeof el.id === 'string' && !out.has(el.id)) out.set(el.id, { el, place })
      place++
    }
  }
  return out
}

// ---- The drawn elements ---------------------------------------------------------------

// Each source as drawn, with the walls' joined bodies worked out from `walls`.
export function drawnOf (sources: readonly DrawnSource[], walls: readonly Json[]): Drawn[] {
  const joined = joinedWalls(walls)
  const firstWall = new Map<string, JsonObject>()
  for (const w of walls) if (isJsonObject(w) && typeof w.id === 'string' && !firstWall.has(w.id)) firstWall.set(w.id, w)
  const out: Drawn[] = []
  for (const s of sources) {
    const sd = s.sd[0]
    const base = { list: s.list, index: s.index, core: s.core, place: s.place, dark: 0, hue: -1, colour: '#000000', ...(s.part !== undefined ? { part: s.part } : {}) }
    if (s.list === 'walls') {
      const j: JoinedWall | undefined = joined.get(s.core.id as string)
      if (j === undefined || firstWall.get(s.core.id as string) !== s.core) continue
      const { dark, hue } = rank(sd.color)
      const size = widthOf(sd.outsideWidth) + widthOf(sd.insideWidth)
      const hairline = size === 0 && isPoint(s.core.start) && isPoint(s.core.end) ? { hairlines: [[s.core.start, s.core.end]] as [Vec, Vec][] } : {}
      out.push({ ...base, pieces: triangles(j.body), layer: sd.displayLayer === 'front' ? FRONT : BACK, size, dark, hue, colour: wallColour(sd) ?? '#000000', ...hairline })
    } else if (isShape(sd)) {
      const area = s.list === 'areas' ? { kind: 'polygon', outer: (s.core.polygon as JsonObject).outer, ...(s.core.style !== undefined ? { style: s.core.style } : {}) } : s.core
      // An outline the file gives no width has one in SimpleDraw, inside the shape's edge.
      const stated = s.part !== undefined || s.list === 'items' || (isJsonObject(area.style) && area.style.width !== undefined)
      const core = stated ? area : forwardShape(sd)?.core ?? area
      const { pieces, outline } = s.list === 'items' ? { pieces: [footprint(sd) ?? []], outline: [] } : shapePieces(core)
      out.push({ ...base, pieces, layer: ITEMS, size: shapeSize(sd), ...(s.list !== 'items' ? { shape: { outline: (s.part ?? 0) < 0 ? [] : outline, filled: fills(core) && isClosed(core) } } : {}) })
    } else if (s.list === 'shapes' || s.list === 'areas') {
      // A curve, or a chain of plain lines, all of one style.
      const { points, closed } = strokePath(s.list === 'areas' ? { kind: 'polygon', outer: (s.core.polygon as JsonObject).outer } : s.core)
      const { dark, hue } = rank(sd.color)
      const size = sd.type === 'curve' ? curveWidth(sd) : widthOf(sd.outsideWidth) + widthOf(sd.insideWidth)
      // A plain line with width is drawn by a wall's shader, so its colour is read as a wall's,
      // as the export writes it.
      const drawn = sd.type !== 'curve' && size > 0 ? wallColour(sd) : drawnColour(sd.color)
      const line = { ...base, layer: sd.displayLayer === 'front' ? FRONT : BACK, size, dark, hue, colour: drawn ?? '#000000' }
      const segments = points.map((p, k): [Vec, Vec] => [p, points[(k + 1) % points.length]]).slice(0, closed ? undefined : -1)
      if (size > 0) out.push({ ...line, pieces: strokePieces(points, closed, size) })
      else out.push({ ...line, pieces: segments.map(([p, q]) => [p, q]), hairlines: segments })
    } else if (s.list === 'openings') {
      const pieces = openingPieces(s.core, typeof s.core.wall === 'string' ? firstWall.get(s.core.wall) : undefined)
      out.push({ ...base, pieces, layer: OPENINGS, size: 0 })
    } else if (['items', 'stairs', 'compasses', 'scaleBars'].includes(s.list)) {
      const size = (p: JsonObject): number => (isNumber(p.width) ? p.width : 0) + (isNumber(p.length) ? p.length : 0)
      const parts: DrawnPart[] = s.sd.map((p, k) => {
        const f = footprint(p)
        return { pieces: f === undefined ? [] : [f], size: size(p), place: s.places?.[k] ?? s.place }
      })
      out.push({ ...base, pieces: parts.flatMap(p => p.pieces), layer: ITEMS, size: size(sd), ...(parts.length > 1 ? { parts } : {}) })
    } else if (s.list === 'images') {
      // The rectangle the picture is drawn in, ranked by the size of its frame.
      const f = footprint({ ...sd, width: s.core.width, length: s.core.height })
      const size = (sd.width as number) + (sd.length as number)
      out.push({ ...base, pieces: f === undefined ? [] : [f], layer: isBackground(sd) ? BACKGROUND : ITEMS, size })
    } else if (s.list === 'labels') {
      const t = textPieces(sd, s.core)
      if (t !== undefined) out.push({ ...base, pieces: t.pieces, layer: ITEMS, size: t.size })
    }
  }
  return out
}

// ---- Overlap ---------------------------------------------------------------------------

function area (p: readonly Vec[]): number {
  areaPoints.points += p.length
  let a = 0
  for (let i = 0; i < p.length; i++) a += cross(p[i], p[(i + 1) % p.length])
  return a / 2
}

// A convex polygon, anticlockwise.
const anticlockwise = (p: Vec[]): Vec[] => (area(p) < 0 ? [...p].reverse() : p)

// The part of `subject` inside the convex polygon `c`, anticlockwise
// (Sutherland-Hodgman).
// The arithmetic is written out, as `cross(sub(b, a), sub(p, a))` and
// `add(p, scale(sub(q, p), t))` would compute it, because this runs for every
// overlapping pair of pieces.
function clipTo (subject: Vec[], c: Vec[]): Vec[] {
  let out = subject
  for (let i = 0; i < c.length && out.length > 0; i++) {
    const ax = c[i][0]
    const ay = c[i][1]
    const ex = c[(i + 1) % c.length][0] - ax
    const ey = c[(i + 1) % c.length][1] - ay
    const input = out
    out = []
    for (let k = 0; k < input.length; k++) {
      const p = input[k]
      const q = input[(k + 1) % input.length]
      const ip = ex * (p[1] - ay) - ey * (p[0] - ax)
      const iq = ex * (q[1] - ay) - ey * (q[0] - ax)
      if (ip >= 0) out.push(p)
      if ((ip >= 0) !== (iq >= 0)) {
        const t = ip / (ip - iq)
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
    }
  }
  return out
}

type Box = [number, number, number, number]

function box (pieces: readonly Vec[][]): Box {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const piece of pieces) {
    for (const [x, y] of piece) {
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return [x0, y0, x1, y1]
}
const apart = (a: Box, b: Box): boolean => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]

// An outline's box, each piece's, and each piece anticlockwise, worked out once
// for each outline.
interface Prepared { all: Box, each: Box[], ccw: Vec[][] }
const prepared = new WeakMap<Vec[][], Prepared>()
function boxesOf (pieces: Vec[][]): Prepared {
  let b = prepared.get(pieces)
  if (b === undefined) {
    b = { all: box(pieces), each: pieces.map(p => box([p])), ccw: pieces.map(anticlockwise) }
    prepared.set(pieces, b)
  }
  return b
}

// The area two outlines share.
export function sharedArea (a: Vec[][], b: Vec[][]): number {
  if (a.length === 0 || b.length === 0) return 0
  const ba = boxesOf(a)
  const bb = boxesOf(b)
  if (apart(ba.all, bb.all)) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) {
    if (apart(ba.each[i], bb.all)) continue
    for (let k = 0; k < b.length; k++) {
      if (apart(ba.each[i], bb.each[k])) continue
      const r = clipTo(ba.ccw[i], bb.ccw[k])
      if (r.length >= 3) s += Math.abs(area(r))
    }
  }
  return s
}

// The length of the segment p-q that lies inside one convex piece, at most (each
// piece clipped in turn, Cyrus-Beck). A segment lying along an edge of a piece
// with an area only touches it, as a wall with a width would; a piece with no
// area (the hole of an opening in a hairline) is a line, which one lying along it
// is on.
function lengthInside (p: Vec, q: Vec, pieces: readonly Vec[][]): number {
  let best = 0
  for (const piece of pieces) {
    const c = anticlockwise(piece)
    const flat = area(c) === 0
    let t0 = 0
    let t1 = 1
    for (let i = 0; i < c.length && t0 <= t1; i++) {
      const a = c[i]
      const e = sub(c[(i + 1) % c.length], a)
      // Inside is to the left of each edge: cross(e, x - a) >= 0 along x = p + t (q - p).
      const f0 = cross(e, sub(p, a))
      const df = cross(e, sub(q, p))
      if (df === 0) {
        if (f0 < 0 || (f0 === 0 && !flat)) t1 = -1
      } else if (df > 0) t0 = Math.max(t0, -f0 / df)
      else t1 = Math.min(t1, -f0 / df)
    }
    if (t1 > t0) best = Math.max(best, (t1 - t0) * Math.hypot(q[0] - p[0], q[1] - p[1]))
  }
  return best
}

// Whether `o` is an opening in the wall `w`, which is cut where `o` is: a wall with
// a width has a gap there, so its body and the opening never share area.
const cutFor = (o: Drawn, w: Drawn): boolean => o.list === 'openings' && w.list === 'walls' && w.hairlines === undefined && o.core.wall === w.core.id

// Whether `a` is a background image and `b` is in front of it in both programs, whatever
// else is there: SimpleDraw draws it behind everything, OFP in its lowest band.
const behindAll = (a: Drawn, b: Drawn): boolean => a.layer === BACKGROUND && b.layer !== BACKGROUND && bandOf(b) > bandOf(a)

// Test only: how many pairs of outlines have been compared since a test last set it to 0.
export const comparedPairs = { pairs: 0 }

// Whether two outlines overlap: they share more than OVERLAP_AREA, or, where one is
// a hairline (a line of no width), it runs inside the other. Two hairlines only
// cross, and an opening never overlaps the wall it cuts.
export function overlaps (a: Drawn, b: Drawn): boolean {
  comparedPairs.pairs++
  if (cutFor(a, b) || cutFor(b, a) || behindAll(a, b) || behindAll(b, a)) return false
  const runsInside = (lines: readonly [Vec, Vec][], o: Drawn): boolean => lines.some(([p, q]) => lengthInside(p, q, o.pieces) > LENGTH_EPSILON)
  if (a.hairlines !== undefined && b.hairlines !== undefined) return false
  if (a.hairlines !== undefined) return runsInside(a.hairlines, b)
  if (b.hairlines !== undefined) return runsInside(b.hairlines, a)
  return sharedArea(a.pieces, b.pieces) > OVERLAP_AREA
}

// ---- The two orders ---------------------------------------------------------------------

const partsOf = (d: Drawn): DrawnPart[] => d.parts ?? [{ pieces: d.pieces, size: d.size, place: d.place }]

// How far back SimpleDraw puts something of this size in the layer of items.
const depth = (size: number): number => SIZE_DEPTH * size / (size + 1)

// Whether `a`, of layer 4, is compared with the fill of `b` rather than with `b` itself: a
// text with any item or shape, and any other element that is not a shape with a filled
// shape. A fill sits FILL_DEPTH behind its own element.
const againstFill = (a: Drawn, b: Drawn): boolean =>
  a.list === 'labels' ? b.list !== 'labels' : a.shape === undefined && b.list !== 'labels' && b.shape?.filled === true

// Whether SimpleDraw draws a layer 4 part of size `sa` in front of one of size `sb`, as
// SimpleDraw ranks them; `later` says whether the first is the later in the array.
const nearer = (sa: number, sb: number, later: boolean): boolean => (sa !== sb ? sa < sb : later)

// Whether SimpleDraw draws part `pa` of `a` in front of part `pb` of `b`. A fill sits
// FILL_DEPTH behind its element, so a text, or an item against a filled shape, tied with
// it, or a little larger, is still in front; any other exact tie goes to the later element
// (TIE_LATER_IN_FRONT). Front lines have no colour ordering.
function partInFront (a: Drawn, pa: DrawnPart, b: Drawn, pb: DrawnPart): boolean {
  if (a.layer !== b.layer) return a.layer > b.layer
  if (a.layer === ITEMS && againstFill(a, b)) return depth(pa.size) - depth(pb.size) < FILL_DEPTH
  if (a.layer === ITEMS && againstFill(b, a)) return depth(pb.size) - depth(pa.size) >= FILL_DEPTH
  if (a.layer !== OPENINGS) {
    if (pa.size !== pb.size) return pa.size < pb.size
  }
  if (a.layer === BACK) {
    if (a.dark !== b.dark) return a.dark < b.dark
    if (a.hue !== b.hue) return a.hue < b.hue
  }
  return pa.place !== pb.place ? pa.place > pb.place : (a.part ?? 0) > (b.part ?? 0)
}

// SimpleDraw's verdicts on whether `a` is in front of `b`: one for each pair of
// their parts that overlap, those sharing more than OVERLAP_AREA if any do, the
// first parts' if none share any area.
function verdicts (a: Drawn, b: Drawn): boolean[] {
  const pa = partsOf(a)
  const pb = partsOf(b)
  if (pa.length === 1 && pb.length === 1) return [partInFront(a, pa[0], b, pb[0])]
  const shared: { v: boolean, over: boolean }[] = []
  for (const x of pa) {
    for (const y of pb) {
      const s = sharedArea(x.pieces, y.pieces)
      if (s > 0) shared.push({ v: partInFront(a, x, b, y), over: s > OVERLAP_AREA })
    }
  }
  const over = shared.filter(x => x.over)
  const used = over.length > 0 ? over : shared
  return used.length > 0 ? used.map(x => x.v) : [partInFront(a, pa[0], b, pb[0])]
}

// Whether SimpleDraw draws `a` in front of `b` where they overlap, by the first of
// their overlapping parts.
export const sdInFront = (a: Drawn, b: Drawn): boolean => verdicts(a, b)[0]

// Whether SimpleDraw draws an item that is not a shape in front of a filled shape's fill
// and behind its outline, where that outline crosses it.
function betweenFillAndOutline (item: Drawn, shape: Drawn): boolean {
  if (item.layer !== ITEMS || shape.layer !== ITEMS || !againstFill(item, shape) || item.list === 'labels' || shape.shape!.outline.length === 0) return false
  return partsOf(item).some(p => partInFront(item, p, shape, partsOf(shape)[0]) && !nearer(p.size, shape.size, p.place > shape.place) &&
    sharedArea(shape.shape!.outline, p.pieces) > OVERLAP_AREA)
}

// Whether SimpleDraw draws some parts of `a` in front of `b` and some behind, or `a`
// in front of some parts of `b` and behind others, which one OFP order cannot hold. An
// item between a shape's fill and its outline is one of these.
export function split (a: Drawn, b: Drawn): boolean {
  const v = verdicts(a, b)
  return v.some(x => x !== v[0]) || betweenFillAndOutline(a, b) || betweenFillAndOutline(b, a)
}

const bandOf = (d: Drawn): number => {
  const st = d.core.stacking
  const b = isJsonObject(st) && typeof st.band === 'string' && BANDS.includes(st.band) ? st.band : ownBand(d)
  return BANDS.indexOf(b)
}
const orderOf = (d: Drawn): number => {
  const st = d.core.stacking
  return isJsonObject(st) && isNumber(st.order) ? st.order : 0
}
// OFP's plan area, to 0.001 m²: an item's width by depth, an image's by height, what an area, a polygon, a whole
// ellipse or a closed curve encloses, filled or not, less any holes, and 0 for every
// other element here.
const enclosed = (polygon: JsonObject): number => {
  const ring = (r: Json | undefined): number => Math.abs(area((Array.isArray(r) ? r : []).filter(isPoint)))
  return roundTo(ring(polygon.outer) - (Array.isArray(polygon.holes) ? polygon.holes : []).reduce<number>((sum, h) => sum + ring(h), 0), 3)
}
function ofpArea (x: { list: string, core: JsonObject }): number {
  if (x.list === 'areas') return isJsonObject(x.core.polygon) ? enclosed(x.core.polygon) : 0
  if (x.list === 'shapes' && x.core.kind === 'polygon') return enclosed(x.core)
  if (x.list === 'shapes' && x.core.kind === 'ellipse') return isArc(x.core) ? 0 : roundTo(Math.PI * (x.core.radiusX as number) * (x.core.radiusY as number), 3)
  if (x.list === 'images' && isNumber(x.core.width) && isNumber(x.core.height)) return roundTo(x.core.width * x.core.height, 3)
  if (x.list === 'items' && isNumber(x.core.width) && isNumber(x.core.depth)) return roundTo(x.core.width * x.core.depth, 3)
  if (x.list === 'shapes') {
    const { points, closed } = strokePath(x.core)
    return closed ? roundTo(Math.abs(area(points)), 3) : 0
  }
  return 0
}

// An element with its area, worked out when first asked for: sorting asks many times.
export interface Ranked { list: string, core: JsonObject, area?: number }
const areaOf = (x: Ranked): number => (x.area ??= ofpArea(x))
// Test only: how many points of outlines areas have been worked out from since a test
// last set it to 0.
export const areaPoints = { points: 0 }

// OFP's drawing order of two core elements of any lists (OFP §6.3): negative when
// `a` is drawn first. An element's band is its `stacking.band`, else its own list's.
export function ofpDrawnFirst (a: Ranked, b: Ranked): number {
  const band = (x: { list: string, core: JsonObject }): number => {
    const st = x.core.stacking
    return BANDS.indexOf(isJsonObject(st) && typeof st.band === 'string' && BANDS.includes(st.band) ? st.band : ownBand(x))
  }
  const order = (x: { core: JsonObject }): number => {
    const st = x.core.stacking
    return isJsonObject(st) && isNumber(st.order) ? st.order : 0
  }
  const [x, y] = [String(a.core.id), String(b.core.id)]
  return band(a) - band(b) || order(a) - order(b) || areaOf(b) - areaOf(a) || (x < y ? -1 : x > y ? 1 : 0)
}

// Whether OFP draws `a` in front of `b`.
export function ofpInFront (a: Drawn, b: Drawn): boolean {
  if (bandOf(a) !== bandOf(b)) return bandOf(a) > bandOf(b)
  if (orderOf(a) !== orderOf(b)) return orderOf(a) > orderOf(b)
  if (areaOf(a) !== areaOf(b)) return areaOf(a) < areaOf(b)
  const x = a.core.id as string
  const y = b.core.id as string
  return x > y
}

// Whether the order of two overlapping elements differs, and can change what is
// drawn: lines of one layer and one colour are one opaque body either way; doors and
// windows have no order among themselves; parts on both sides differ whatever OFP's
// order is.
export function disagree (a: Drawn, b: Drawn): boolean {
  if (a.layer === b.layer && (a.layer === OPENINGS || ((a.layer === BACK || a.layer === FRONT) && a.colour === b.colour))) return false
  return split(a, b) || sdInFront(a, b) !== ofpInFront(a, b)
}

// ---- Groups and corrections --------------------------------------------------------------

// The overlapping pairs, by index into `drawn`, in index order. Each outline's box
// is worked out once, and only pairs whose boxes meet are clipped: the boxes are
// swept in order of their left edges.
export function overlappingPairs (drawn: readonly Drawn[]): [number, number][] {
  const all = drawn.map(d => (d.pieces.length > 0 ? boxesOf(d.pieces).all : undefined))
  const byLeft = drawn.map((_, i) => i).filter(i => all[i] !== undefined).sort((i, j) => all[i]![0] - all[j]![0] || i - j)
  const out: [number, number][] = []
  for (let k = 0; k < byLeft.length; k++) {
    const i = byLeft[k]
    const bi = all[i]!
    for (let m = k + 1; m < byLeft.length; m++) {
      const j = byLeft[m]
      const bj = all[j]!
      if (bj[0] > bi[2]) break
      if (apart(bi, bj) || !overlaps(drawn[i], drawn[j])) continue
      out.push(i < j ? [i, j] : [j, i])
    }
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1])
}

// The groups that overlapping pairs chain into, each a list of indexes into `drawn`
// in order, with the pairs that lie within it.
export function groupsOf (drawn: readonly Drawn[], pairs: readonly [number, number][]): { members: number[], pairs: [number, number][] }[] {
  const parent = drawn.map((_, i) => i)
  // Not recursive: a run of overlapping elements can be as long as the drawing.
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (const [i, j] of pairs) parent[find(i)] = find(j)
  const groups = new Map<number, { members: number[], pairs: [number, number][] }>()
  for (const [i, j] of pairs) {
    const r = find(i)
    const g = groups.get(r) ?? { members: [], pairs: [] }
    g.pairs.push([i, j])
    groups.set(r, g)
  }
  drawn.forEach((_, i) => groups.get(find(i))?.members.push(i))
  return [...groups.values()]
}

// Elements in SimpleDraw's order, back to front, by index into `drawn`: each pair
// that overlaps as SimpleDraw draws it where they overlap, and otherwise as it ranks
// their first parts. Where parts make that impossible, the first parts decide.
// SimpleDraw's ranking of two elements is not transitive: an item is compared with a
// filled shape's fill, which lies a little behind it, but with an unfilled one by size,
// so a slightly larger item can be in front of a filled shape that is in front of an
// unfilled one in front of the item. A sort by that ranking alone can then put two
// overlapping elements in the wrong order, so the sort only breaks ties among the
// elements the overlapping pairs leave free.
function ranked (drawn: readonly Drawn[], ids: readonly number[], pairs: readonly [number, number][]): number[] {
  const first = (x: number, y: number): boolean => {
    const a = drawn[x]
    const b = drawn[y]
    return partInFront(a, partsOf(a)[0], b, partsOf(b)[0])
  }
  const set = new Set(ids)
  // For each element, how many elements it is in front of are not placed yet, and
  // which elements are in front of it.
  const waiting = new Map<number, number>(ids.map(i => [i, 0]))
  const above = new Map<number, number[]>(ids.map(i => [i, []]))
  for (const [i, j] of pairs) {
    if (!set.has(i) || !set.has(j)) continue
    const [front, back] = sdInFront(drawn[i], drawn[j]) ? [i, j] : [j, i]
    waiting.set(front, waiting.get(front)! + 1)
    above.get(back)!.push(front)
  }
  if (!ids.some(i => drawn[i].parts !== undefined)) return byPairs([...ids].sort((x, y) => (first(x, y) ? 1 : -1)), waiting, above)
  const out: number[] = []
  const left = new Set(ids)
  while (left.size > 0) {
    const free = [...left].filter(i => waiting.get(i) === 0)
    const next = (free.length > 0 ? free : [...left]).reduce((x, y) => (first(x, y) ? y : x))
    out.push(next)
    left.delete(next)
    for (const f of above.get(next)!) waiting.set(f, waiting.get(f)! - 1)
  }
  return out
}

// `sorted`, changed only where an element would come before one it is in front of
// (`waiting`, `above`, as `ranked` counts them): each next is the first in `sorted` of
// those free to come next, or, where the pairs go round in a circle, of those left.
// An order that already keeps every pair comes out unchanged.
function byPairs (sorted: readonly number[], waiting: Map<number, number>, above: ReadonlyMap<number, readonly number[]>): number[] {
  const at = new Map(sorted.map((i, k) => [i, k]))
  // A heap of the free elements' places in `sorted`, least first.
  const heap: number[] = []
  const push = (k: number): void => {
    heap.push(k)
    for (let c = heap.length - 1; c > 0;) {
      const p = (c - 1) >> 1
      if (heap[p] <= heap[c]) break
      ;[heap[p], heap[c]] = [heap[c], heap[p]]
      c = p
    }
  }
  const pop = (): number => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length > 0) {
      heap[0] = last
      for (let p = 0; ;) {
        const l = 2 * p + 1
        const r = l + 1
        let m = p
        if (l < heap.length && heap[l] < heap[m]) m = l
        if (r < heap.length && heap[r] < heap[m]) m = r
        if (m === p) break
        ;[heap[p], heap[m]] = [heap[m], heap[p]]
        p = m
      }
    }
    return top
  }
  sorted.forEach((i, k) => { if (waiting.get(i) === 0) push(k) })
  const placed = new Set<number>()
  const out: number[] = []
  let cursor = 0
  while (out.length < sorted.length) {
    let next: number
    if (heap.length > 0) next = sorted[pop()]
    else {
      while (placed.has(sorted[cursor])) cursor++
      next = sorted[cursor]
    }
    if (placed.has(next)) continue
    placed.add(next)
    out.push(next)
    for (const f of above.get(next)!) {
      const w = waiting.get(f)! - 1
      waiting.set(f, w)
      if (w === 0 && !placed.has(f)) push(at.get(f)!)
    }
  }
  return out
}

// The `stacking` each element of a group with a disagreeing pair takes: layer 4
// elements and openings in the `items` band, ranked by SimpleDraw's order; back plain
// lines in the `walls` band, and a back line that overlaps one of another colour ranked
// among those; a front wall in the `front` band, and front plain lines with it, which
// otherwise keep their own, above the items and below the dimensions; a front line that
// overlaps one of another colour ranked among those; background images by SimpleDraw's
// order among themselves. `order: 0`,
// and a band an element is in anyway, are not written.
export function corrections (drawn: readonly Drawn[], pairs: readonly [number, number][] = overlappingPairs(drawn)): Map<number, JsonObject> {
  const out = new Map<number, JsonObject>()
  const set = (i: number, band: string | undefined, order: number): void => {
    const st: JsonObject = {}
    if (band !== undefined && band !== ownBand(drawn[i])) st.band = band
    if (order !== 0) st.order = order
    if (Object.keys(st).length > 0) out.set(i, st)
  }
  for (const g of groupsOf(drawn, pairs)) {
    const rank = (ids: number[]): number[] => ranked(drawn, ids, g.pairs)
    if (!g.pairs.some(([i, j]) => disagree(drawn[i], drawn[j]))) continue
    const inLayer = (l: number): number[] => g.members.filter(i => drawn[i].layer === l)
    const overlapping = (l: number, also: (i: number, j: number) => boolean): number[] => inLayer(l).filter(i =>
      g.pairs.some(([x, y]) => (x === i || y === i) && drawn[x === i ? y : x].layer === l && also(i, x === i ? y : x)))
    rank(inLayer(BACKGROUND)).forEach((i, k) => set(i, 'back', k))
    const items = [...inLayer(ITEMS), ...inLayer(OPENINGS)]
    // Elements all of one band need only their order in it.
    const together = items.length === g.members.length && items.every(i => ownBand(drawn[i]) === ownBand(drawn[items[0]]))
    rank(items).forEach((i, k) => set(i, together ? undefined : 'items', k))
    const inBand = (layer: number, band: string | undefined): void => {
      const others = new Set(overlapping(layer, (i, j) => drawn[i].colour !== drawn[j].colour))
      for (const i of inLayer(layer)) if (!others.has(i)) set(i, band, 0)
      rank([...others]).forEach((i, k) => set(i, band, k))
    }
    inBand(BACK, 'walls')
    inBand(FRONT, inLayer(FRONT).some(i => drawn[i].list === 'walls') ? 'front' : undefined)
  }
  return out
}

// The elements in an overlapping pair that disagrees, by index into `drawn`.
export function disagreeing (drawn: readonly Drawn[], pairs: readonly [number, number][] = overlappingPairs(drawn)): number[] {
  const out = new Set<number>()
  for (const [i, j] of pairs) {
    if (!disagree(drawn[i], drawn[j])) continue
    out.add(i)
    out.add(j)
  }
  return [...out].sort((a, b) => a - b)
}

// Where a shape's fill lies over another shape of nearly its size, SimpleDraw draws the
// outline of the one behind across that fill, which lies FILL_DEPTH behind its own
// outline; OFP draws each shape whole. Each such pair of `pairs`, the shape behind first.
export function outlinesOverFills (drawn: readonly Drawn[], pairs: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const pair of pairs) {
    const [front, back] = sdInFront(drawn[pair[0]], drawn[pair[1]]) ? pair : [pair[1], pair[0]]
    const [f, b] = [drawn[front], drawn[back]]
    if (f.shape?.filled !== true || b.shape === undefined || f.place === b.place) continue
    if (depth(b.size) - depth(f.size) < FILL_DEPTH && sharedArea(b.shape.outline, f.pieces) > OVERLAP_AREA) out.push([back, front])
  }
  return out
}
