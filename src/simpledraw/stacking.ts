// Drawing order. SimpleDraw draws by layer (back lines, then items, stairs and texts
// as one layer ranked by size, then doors and windows, then front lines); OFP by
// band, `order`, larger area first, then id. For every two elements whose drawn
// outlines share more than OVERLAP_AREA, both orders are worked out. Overlapping
// elements chain into groups, and a group in which any pair disagrees has every
// element corrected with `stacking`, so that OFP draws the group as SimpleDraw does.
// One predicate decides whether a pair disagrees, for the export's groups and the
// import's report: back lines of one colour never do, since their union is the
// same in either order. See DESIGN-NOTES.md, "Drawing order".

import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { add, cross, leftOf, scale, sub, unit, type Vec } from '../util/geometry.ts'
import { cosDeg, cosRad, roundTo, sinDeg, sinRad } from '../util/round.ts'
import { ofpColour } from './colour.ts'
import { OVERLAP_AREA, SWING_ARC_STEPS, TEXT_WIDTH_EM } from './constants.ts'
import { joinedWalls, type JoinedWall } from './sections/faces.ts'
import { longestLine } from './sections/text.ts'
import { widthOf } from './sections/walls.ts'
import { ELEMENT_ARRAYS } from './load.ts'

// OFP's bands, back to front.
export const BANDS: readonly string[] = ['back', 'images', 'areas', 'rooms', 'filledShapes', 'floorOpenings', 'stairs', 'walls', 'separators', 'openings',
  'items', 'worktops', 'shapes', 'dimensions', 'compasses', 'scaleBars', 'labels', 'front']

// The band each list's elements are drawn in when they state none.
const OWN_BAND: Readonly<Record<string, string>> = { walls: 'walls', openings: 'openings', items: 'items', stairs: 'stairs', labels: 'labels' }

// SimpleDraw's layers, back to front: back lines, then items, stairs and texts,
// then doors and windows, then front lines.
const BACK = 3
const ITEMS = 4
const OPENINGS = 5
const FRONT = 6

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
  // Layer 3: darkness and hue as SimpleDraw ranks them (a colour name ranks as
  // black with no hue), and the colour it draws in, resolved.
  dark: number
  hue: number
  colour: string
  // Its place among the file's elements, for exact ties.
  place: number
}

// The input for one OFP element: its list, index and core, and the SimpleDraw
// elements it is drawn as, as the app loads them, with their places.
export interface DrawnSource {
  list: string
  index: number
  core: JsonObject
  sd: JsonObject[]
  place: number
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

// A quadrilateral as two triangles, which are convex however it is shaped.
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
  return { pieces: triangles(rectangle([t.x, t.y], w, h, a)), size: w + h }
}

// ---- Colours, as SimpleDraw ranks them ------------------------------------------------

// The red, green and blue of a stored hex colour; anything else, a colour name
// included, ranks as black with no hue.
function rgbOf (v: Json | undefined): [number, number, number] | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.toLowerCase()
  const six = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s)
  const three = /^#([0-9a-f]{3})([0-9a-f])?$/.exec(s)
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
    const base = { list: s.list, index: s.index, core: s.core, place: s.place, dark: 0, hue: -1, colour: '#000000' }
    if (s.list === 'walls') {
      const j: JoinedWall | undefined = joined.get(s.core.id as string)
      if (j === undefined || firstWall.get(s.core.id as string) !== s.core) continue
      const { dark, hue } = rank(sd.color)
      out.push({ ...base, pieces: triangles(j.body), layer: sd.displayLayer === 'front' ? FRONT : BACK, size: widthOf(sd.outsideWidth) + widthOf(sd.insideWidth), dark, hue, colour: ofpColour(sd.color) ?? '#000000' })
    } else if (s.list === 'openings') {
      const pieces = openingPieces(s.core, typeof s.core.wall === 'string' ? firstWall.get(s.core.wall) : undefined)
      out.push({ ...base, pieces, layer: OPENINGS, size: 0 })
    } else if (s.list === 'items' || s.list === 'stairs') {
      const pieces = s.sd.flatMap(p => { const f = footprint(p); return f === undefined ? [] : triangles(f) })
      out.push({ ...base, pieces, layer: ITEMS, size: (isNumber(sd.width) ? sd.width : 0) + (isNumber(sd.length) ? sd.length : 0) })
    } else if (s.list === 'labels') {
      const t = textPieces(sd, s.core)
      if (t !== undefined) out.push({ ...base, pieces: t.pieces, layer: ITEMS, size: t.size })
    }
  }
  return out
}

// ---- Overlap ---------------------------------------------------------------------------

function area (p: readonly Vec[]): number {
  let a = 0
  for (let i = 0; i < p.length; i++) a += cross(p[i], p[(i + 1) % p.length])
  return a / 2
}

// A convex polygon, anticlockwise.
const anticlockwise = (p: Vec[]): Vec[] => (area(p) < 0 ? [...p].reverse() : p)

// The part of `subject` inside the convex polygon `clip` (Sutherland-Hodgman).
function clipTo (subject: Vec[], clip: Vec[]): Vec[] {
  let out = subject
  const c = anticlockwise(clip)
  for (let i = 0; i < c.length && out.length > 0; i++) {
    const a = c[i]
    const b = c[(i + 1) % c.length]
    const inside = (p: Vec): number => cross(sub(b, a), sub(p, a))
    const input = out
    out = []
    for (let k = 0; k < input.length; k++) {
      const p = input[k]
      const q = input[(k + 1) % input.length]
      const ip = inside(p)
      const iq = inside(q)
      if (ip >= 0) out.push(p)
      if ((ip >= 0) !== (iq >= 0)) {
        const t = ip / (ip - iq)
        out.push(add(p, scale(sub(q, p), t)))
      }
    }
  }
  return out
}

const box = (pieces: Vec[][]): [number, number, number, number] => {
  const xs = pieces.flat().map(p => p[0])
  const ys = pieces.flat().map(p => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

// The area two outlines share.
export function sharedArea (a: Vec[][], b: Vec[][]): number {
  if (a.length === 0 || b.length === 0) return 0
  const [ax0, ay0, ax1, ay1] = box(a)
  const [bx0, by0, bx1, by1] = box(b)
  if (ax1 < bx0 || bx1 < ax0 || ay1 < by0 || by1 < ay0) return 0
  let s = 0
  for (const p of a) for (const q of b) {
    const r = clipTo(anticlockwise(p), q)
    if (r.length >= 3) s += Math.abs(area(r))
  }
  return s
}

export const overlaps = (a: Drawn, b: Drawn): boolean => sharedArea(a.pieces, b.pieces) > OVERLAP_AREA

// ---- The two orders ---------------------------------------------------------------------

// Whether SimpleDraw draws `a` in front of `b`. An exact tie goes to the later
// element (TIE_LATER_IN_FRONT).
export function sdInFront (a: Drawn, b: Drawn): boolean {
  if (a.layer !== b.layer) return a.layer > b.layer
  if (a.layer === BACK || a.layer === FRONT || a.layer === ITEMS) {
    if (a.size !== b.size) return a.size < b.size
  }
  if (a.layer === BACK) {
    if (a.dark !== b.dark) return a.dark < b.dark
    if (a.hue !== b.hue) return a.hue < b.hue
  }
  return a.place > b.place
}

const bandOf = (d: Drawn): number => {
  const st = d.core.stacking
  const b = isJsonObject(st) && typeof st.band === 'string' && BANDS.includes(st.band) ? st.band : OWN_BAND[d.list]
  return BANDS.indexOf(b)
}
const orderOf = (d: Drawn): number => {
  const st = d.core.stacking
  return isJsonObject(st) && isNumber(st.order) ? st.order : 0
}
// OFP's plan area: an item's width by depth, to 0.001 m²; every other element here, 0.
const ofpArea = (d: Drawn): number =>
  d.list === 'items' && isNumber(d.core.width) && isNumber(d.core.depth) ? roundTo(d.core.width * d.core.depth, 3) : 0

// Whether OFP draws `a` in front of `b`.
export function ofpInFront (a: Drawn, b: Drawn): boolean {
  if (bandOf(a) !== bandOf(b)) return bandOf(a) > bandOf(b)
  if (orderOf(a) !== orderOf(b)) return orderOf(a) > orderOf(b)
  if (ofpArea(a) !== ofpArea(b)) return ofpArea(a) < ofpArea(b)
  const x = a.core.id as string
  const y = b.core.id as string
  return x > y
}

// Whether the order of two overlapping elements differs, and can change what is
// drawn: back lines of one colour are one opaque body either way.
export function disagree (a: Drawn, b: Drawn): boolean {
  if (a.layer === BACK && b.layer === BACK && a.colour === b.colour) return false
  return sdInFront(a, b) !== ofpInFront(a, b)
}

// ---- Groups and corrections --------------------------------------------------------------

// The overlapping pairs, by index into `drawn`.
export function overlappingPairs (drawn: readonly Drawn[]): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) if (overlaps(drawn[i], drawn[j])) out.push([i, j])
  return out
}

// The groups that overlapping pairs chain into, each a list of indexes into `drawn`
// in order, with the pairs that lie within it.
export function groupsOf (drawn: readonly Drawn[], pairs: readonly [number, number][]): { members: number[], pairs: [number, number][] }[] {
  const parent = drawn.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (const [i, j] of pairs) parent[find(i)] = find(j)
  const groups = new Map<number, { members: number[], pairs: [number, number][] }>()
  for (const [i, j] of pairs) {
    const r = find(i)
    const g = groups.get(r) ?? { members: [], pairs: [] }
    g.pairs.push([i, j])
    groups.set(r, g)
  }
  for (const [r, g] of groups) g.members = drawn.map((_, i) => i).filter(i => find(i) === r)
  return [...groups.values()]
}

// The `stacking` each element of a group with a disagreeing pair takes: layer 4
// elements and openings in the `items` band, ranked by SimpleDraw's order; a back
// wall that overlaps a back line of another colour ranked among those; a front
// line in the `front` band, ranked among the front lines it overlaps. `order: 0`,
// and a band an element is in anyway, are not written.
export function corrections (drawn: readonly Drawn[]): Map<number, JsonObject> {
  const pairs = overlappingPairs(drawn)
  const out = new Map<number, JsonObject>()
  const set = (i: number, band: string | undefined, order: number): void => {
    const st: JsonObject = {}
    if (band !== undefined && band !== OWN_BAND[drawn[i].list]) st.band = band
    if (order !== 0) st.order = order
    if (Object.keys(st).length > 0) out.set(i, st)
  }
  const ranked = (ids: number[]): number[] => [...ids].sort((x, y) => (sdInFront(drawn[x], drawn[y]) ? 1 : -1))
  for (const g of groupsOf(drawn, pairs)) {
    if (!g.pairs.some(([i, j]) => disagree(drawn[i], drawn[j]))) continue
    const inLayer = (l: number): number[] => g.members.filter(i => drawn[i].layer === l)
    const overlapping = (l: number, also: (i: number, j: number) => boolean): number[] => inLayer(l).filter(i =>
      g.pairs.some(([x, y]) => (x === i || y === i) && drawn[x === i ? y : x].layer === l && also(i, x === i ? y : x)))
    const items = [...inLayer(ITEMS), ...inLayer(OPENINGS)]
    ranked(items).forEach((i, k) => set(i, 'items', k))
    ranked(overlapping(BACK, (i, j) => drawn[i].colour !== drawn[j].colour)).forEach((i, k) => set(i, undefined, k))
    const front = new Set(overlapping(FRONT, () => true))
    for (const i of inLayer(FRONT)) if (!front.has(i)) set(i, 'front', 0)
    ranked([...front]).forEach((i, k) => set(i, 'front', k))
  }
  return out
}

// The elements in an overlapping pair that disagrees, by index into `drawn`.
export function disagreeing (drawn: readonly Drawn[]): number[] {
  const out = new Set<number>()
  for (const [i, j] of overlappingPairs(drawn)) {
    if (!disagree(drawn[i], drawn[j])) continue
    out.add(i)
    out.add(j)
  }
  return [...out].sort((a, b) => a - b)
}
