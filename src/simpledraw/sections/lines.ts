// Plain lines: SimpleDraw lines that are not walls, and OFP polylines and polygons.
// SimpleDraw joins two plain lines that share a point as it joins walls; OFP mitres
// the corners inside one shape. So forward, plain lines joined end to end become one
// shape, a chain, and a chain breaks wherever one shape could not draw what SimpleDraw
// does. A SimpleDraw line has a width on each side of its points and an OFP stroke is
// centred on its own, so a chain whose sides differ is written along the middle of its
// body, and its points' coordinates come back through its residue. Backward, each
// segment of a shape's outline becomes a line, sharing points with its neighbours. A
// residue's `ids` name the member lines in chain order, then the points in order.
// Joins themselves are in joins.ts.

import { ringIssues, validateElement } from '../../ofp/checks.ts'
import { add, cross, distance, dot, leftOf, scale, sub, type Vec } from '../../util/geometry.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { roundLength } from '../../util/round.ts'
import { drawnColour, ofpColour } from '../colour.ts'
import { ANGLE_EPSILON, LENGTH_EPSILON, POINT_SHARING } from '../constants.ts'
import { cut, staysSquare, type End, type Line, type LineTable } from './joins.ts'
import { MAX_POLYGON_POINTS } from '../limits.ts'
import { inFront, wallColour, widthOf } from './walls.ts'

// ---- Style, as a plain line or curve is drawn -------------------------------------

const DASHES: readonly string[] = ['dotted', 'dashed', 'longDash', 'dashDot', 'dashDotDot', 'sparseDotted', 'longDashShortDash']
const DEFAULT_DASH_SCALE = 3

// A stroke's dash as the app draws it: a style it does not know is solid.
export const dashOf = (v: Json | undefined): string => (typeof v === 'string' && DASHES.includes(v) ? v : 'solid')

// Whether an outline is drawn with dashes of another length than OFP's.
export const otherDashLength = (style: Json | undefined, dashScale: Json | undefined): boolean =>
  dashOf(style) !== 'solid' && (dashScale ?? DEFAULT_DASH_SCALE) !== DEFAULT_DASH_SCALE

const ending = (v: Json | undefined): boolean => v !== undefined && v !== 'none'

// OFP's style for a line or curve of this whole width: no stroke for a colour OFP
// cannot hold, no width for a hairline. A plain line with width (`asWall`) is drawn by
// the shader that draws a wall's body, so its colour is read as a wall's.
export function strokeStyle (line: JsonObject, width: number, asWall = false): JsonObject | undefined {
  const style: JsonObject = {}
  const stroke = asWall && width > 0 ? wallColour(line) : drawnColour(line.color)
  if (stroke !== undefined) style.stroke = stroke
  if (width > 0) style.width = width
  if (dashOf(line.strokeStyle) !== 'solid') style.dash = dashOf(line.strokeStyle)
  return Object.keys(style).length > 0 ? style : undefined
}

// The two widths as one. A sum of two different ones is rounded, which only takes off
// what adding them in binary leaves; a line never becomes a hairline by it.
export function wholeWidth (left: number, right: number): number {
  const sum = left + right
  return left === right ? sum : roundLength(sum) || sum
}

// The kinds a plain line or a curve is listed under for its own keys.
export function strokeListed (line: JsonObject): string[] {
  const out: string[] = []
  if (ending(line.startEnding) || ending(line.endEnding)) out.push('line ends')
  if (otherDashLength(line.strokeStyle, line.dashScale)) out.push('dash lengths')
  return out
}

// ---- Chains -------------------------------------------------------------------------

export interface Chain {
  // In chain order; `reversed` for one drawn against the chain's direction.
  members: { line: Line, reversed: boolean }[]
  // A closed chain's first point once.
  pointIds: string[]
  closed: boolean
  core: JsonObject
}

export interface Chains {
  chains: Chain[]
  // The lines to list for a corner: those at one inside a chain that SimpleDraw does not
  // draw as OFP does (mitred; or with two square ends, where a closed chain is no polygon),
  // and every line of a chain that cannot be moved to its middle.
  corners: Set<string>
  // The ends (`<line id>:<end>`) at a corner where SimpleDraw draws a notch, the lines
  // running head to head or tail to tail.
  notched: Set<string>
}

const last = <T>(xs: readonly T[]): T => xs[xs.length - 1]
const uneven = (l: Line): boolean => Math.abs(l.left - l.right) > LENGTH_EPSILON
// The direction a line leaves a point in, from its end there.
const outward = (l: Line, e: End): Vec => (e === 'start' ? l.dir! : scale(l.dir!, -1))

// What must be the same along a chain, besides its widths, each as it is drawn.
function drawnStyle (line: JsonObject): string {
  const dash = dashOf(line.strokeStyle)
  return JSON.stringify([
    line.color === undefined ? '#000000' : (widthOf(line.outsideWidth) + widthOf(line.insideWidth) > 0 ? wallColour(line) : drawnColour(line.color)) ?? [line.color],
    dash,
    dash === 'solid' ? DEFAULT_DASH_SCALE : line.dashScale ?? DEFAULT_DASH_SCALE,
    line.displayLayer === 'front'
  ])
}

// Whether a chain breaks at the point two plain lines share: their styles differ;
// SimpleDraw squares both ends, its mitre being too long or either having an ending there;
// or uneven lines fold straight back, so that their offset lines never meet.
function breaks (a: Line, ae: End, b: Line, be: End, style: (l: Line) => string): boolean {
  if (style(a) !== style(b)) return true
  const [left, right] = ae !== be ? [b.left, b.right] : [b.right, b.left]
  if (Math.abs(a.left - left) > LENGTH_EPSILON || Math.abs(a.right - right) > LENGTH_EPSILON) return true
  if (cut(a, ae, b, be).square && cut(b, be, a, ae).square) return true
  const [da, db] = [outward(a, ae), outward(b, be)]
  return uneven(a) && Math.abs(cross(da, db)) <= ANGLE_EPSILON && dot(da, db) > 0
}

// Whether, at a corner where two lines run head to head or tail to tail, a face of `a`
// ends elsewhere than OFP's mitre takes it. SimpleDraw takes it to the neighbour's face
// of the same name, which there is on the other side of the corner.
function notch (a: Line, ae: End, b: Line, be: End): boolean {
  const drawn = cut(a, ae, b, be)
  const mitred = cut(a, ae, b, be, true)
  return (['left', 'right'] as const).some(s => a[s] > 0 && Math.abs(drawn.along[s] - mitred.along[s]) > LENGTH_EPSILON)
}

// The plain lines `include` takes, as chains, in the order of each chain's first line
// in the file. `raw` gives a line as the app loads it.
export function lineChains (table: LineTable, raw: ReadonlyMap<string, JsonObject>, include: (l: Line) => boolean): Chains {
  const lines = table.lines.filter(l => !l.wall && !l.formless && include(l))
  const taken = new Set(lines)
  const styles = new Map(lines.map(l => [l, drawnStyle(raw.get(l.id)!)]))
  const next = (l: Line, e: End): { line: Line, end: End } | undefined => {
    const other = table.partner(l, e)
    if (other === undefined || !taken.has(other.line)) return undefined
    return breaks(l, e, other.line, other.end, x => styles.get(x)!) ? undefined : other
  }
  const out: Chains = { chains: [], corners: new Set(), notched: new Set() }
  const placed = new Set<Line>()
  for (const first of lines) {
    if (placed.has(first)) continue
    const members = [{ line: first, reversed: false }]
    let closed = false
    for (let at = next(first, 'end'); at !== undefined;) {
      if (at.line === first) { closed = true; break }
      const reversed = at.end === 'end'
      members.push({ line: at.line, reversed })
      at = next(at.line, reversed ? 'start' : 'end')
    }
    if (!closed) {
      const before: Chain['members'] = []
      for (let at = next(first, 'start'); at !== undefined;) {
        const reversed = at.end === 'start'
        before.push({ line: at.line, reversed })
        at = next(at.line, reversed ? 'end' : 'start')
      }
      members.unshift(...before.reverse())
    }
    for (const m of members) placed.add(m.line)
    const points = middleLine(members, closed, first)
    if (points === undefined) {
      for (const m of members) {
        out.corners.add(m.line.id)
        out.chains.push(chainOf([{ line: m.line, reversed: false }], false, middleLine([{ line: m.line, reversed: false }], false, m.line)!, raw))
      }
      continue
    }
    for (let k = 0; k < members.length - (closed ? 0 : 1); k++) {
      const [m, n] = [members[k], members[(k + 1) % members.length]]
      const [me, ne]: [End, End] = [m.reversed ? 'start' : 'end', n.reversed ? 'end' : 'start']
      const notched = me === ne && (notch(m.line, me, n.line, ne) || notch(n.line, ne, m.line, me))
      if (notched) for (const [x, e] of [[m, me], [n, ne]] as const) out.notched.add(`${x.line.id}:${e}`)
      if (notched || cut(m.line, me, n.line, ne).square !== cut(n.line, ne, m.line, me).square) for (const x of [m, n]) out.corners.add(x.line.id)
    }
    const chain = chainOf(members, closed, points, raw)
    out.chains.push(chain)
    if (closed && chain.core.kind !== 'polygon') {
      const [m, n] = [last(members), members[0]]
      const [me, ne]: [End, End] = [m.reversed ? 'start' : 'end', n.reversed ? 'end' : 'start']
      if (!staysSquare(m.line, me, n.line, ne) || !staysSquare(n.line, ne, m.line, me)) for (const x of [m, n]) out.corners.add(x.line.id)
    }
  }
  return out
}

// The ends of plain lines that meet one other plain line at a shared point, where
// SimpleDraw squares its long mitre: for the lines an import writes from one outline,
// whose corner OFP mitres whole.
export function squaredInChains (table: LineTable): { line: Line, by: Line[] }[] {
  const out: { line: Line, by: Line[] }[] = []
  for (const l of table.lines) {
    if (l.wall || l.formless) continue
    for (const e of ['start', 'end'] as const) {
      const other = table.partner(l, e)
      if (other === undefined || other.line.wall || other.line.formless || l.ending[e] || other.line.ending[other.end]) continue
      if (cut(l, e, other.line, other.end).square) out.push({ line: l, by: [other.line] })
    }
  }
  return out
}

// The ends SimpleDraw cuts at an angle where just two lines are left of the three or more
// that shared a point: of each line at a point `crowded` gives for it, and of the line
// left with it.
export function leftAt (table: LineTable, crowded: (l: Line) => readonly string[]): Line[] {
  const out = new Map<string, Line>()
  for (const l of table.lines) {
    const points = l.wall || l.formless ? [] : crowded(l)
    if (points.length === 0) continue
    for (const e of ['start', 'end'] as const) {
      const other = points.includes(l.pointId[e]) ? table.partner(l, e) : undefined
      if (other === undefined || other.line.formless) continue
      if (!staysSquare(l, e, other.line, other.end)) out.set(`${l.id}:${e}`, l)
      if (!staysSquare(other.line, other.end, l, e)) out.set(`${other.line.id}:${other.end}`, other.line)
    }
  }
  return [...out.values()]
}

// The points along the middle of a chain's body, a closed chain's first once: the
// lines' own where their sides are even. Undefined where a member moved to the middle
// would have no length left, or run backwards.
function middleLine (members: Chain['members'], closed: boolean, first: Line): Vec[] | undefined {
  const from = (m: Chain['members'][number]): Vec => (m.reversed ? m.line.end : m.line.start)
  const to = (m: Chain['members'][number]): Vec => (m.reversed ? m.line.start : m.line.end)
  const stored = [...members.map(from), ...(closed ? [] : [to(last(members))])]
  if (!uneven(first)) return stored
  const off = (first.left - first.right) / 2
  const dirs = members.map(m => (m.reversed ? scale(m.line.dir!, -1) : m.line.dir!))
  const beside = (p: Vec, d: Vec): Vec => add(p, scale(leftOf(d), off))
  const middle = stored.map((p, k): Vec => {
    const before = k > 0 ? dirs[k - 1] : closed ? last(dirs) : undefined
    const after = k < dirs.length ? dirs[k] : undefined
    if (before === undefined || after === undefined) return beside(p, (before ?? after)!)
    const across = cross(before, after)
    if (Math.abs(across) <= ANGLE_EPSILON) return beside(p, before)
    return add(beside(p, before), scale(before, cross(sub(beside(p, after), beside(p, before)), after) / across))
  })
  const rounded = middle.map((p): Vec => [roundLength(p[0]), roundLength(p[1])])
  const kept = dirs.every((d, k) => dot(sub(rounded[(k + 1) % rounded.length], rounded[k]), d) > 0)
  if (kept) return rounded
  // A line on its own keeps its length; only rounding can take it away.
  return members.length === 1 ? middle : undefined
}

// The shape a chain becomes: a polygon when it closes on a ring OFP allows, of no more
// points than the import reads, else a polyline, one that closes repeating its first point.
// Its id is its first member's.
function chainOf (members: Chain['members'], closed: boolean, points: Vec[], raw: ReadonlyMap<string, JsonObject>): Chain {
  const first = members[0].line
  const line = raw.get(first.id)!
  const core: JsonObject = { id: first.id }
  if (typeof line.name === 'string') core.name = line.name
  const style = strokeStyle(line, wholeWidth(first.left, first.right), true)
  if (style !== undefined) core.style = style
  const ring = points.map((p): Json => [p[0], p[1]])
  const polygon: JsonObject = { ...core, kind: 'polygon', outer: ring }
  const valid = closed && points.length <= MAX_POLYGON_POINTS && validateElement('shapes', polygon).length === 0 && ringIssues({ shapes: [polygon] }).length === 0
  return {
    members,
    pointIds: [...members.map(m => m.line.pointId[m.reversed ? 'end' : 'start']), ...(closed ? [] : [last(members).line.pointId[last(members).reversed ? 'start' : 'end']])],
    closed,
    core: valid ? polygon : { ...core, kind: 'polyline', points: closed ? [...ring, [points[0][0], points[0][1]]] : ring }
  }
}

// ---- Backward -----------------------------------------------------------------------

const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')

// How a shape's outline comes back: the points of its lines, each once, and whether the
// last line runs back to the first. `names` are its residue's, which say whether a
// polyline that ends where it starts was closed; without them it is, when it has three
// points or more, and points at one place are one.
export interface Outline { at: [number, number][], closed: boolean, lines: number }

export function outlineOf (shape: JsonObject, names?: readonly string[]): Outline {
  const ring = shape.kind === 'polygon'
  const all = ((ring ? shape.outer : shape.points) as Json[]).filter(isPoint).map((p): [number, number] => [p[0], p[1]])
  if (ring) return { at: all, closed: true, lines: all.length }
  const at = names !== undefined ? all : all.filter((p, k) => k === 0 || distance(p, all[k - 1]) > POINT_SHARING)
  const lines = at.length - 1
  const closed = distance(at[0], at[at.length - 1]) <= POINT_SHARING && (names !== undefined ? names.length === 2 * lines : at.length >= 3)
  return { at: closed ? at.slice(0, -1) : at, closed, lines }
}

// Why a shape's residue `ids` cannot name its lines and points, or undefined. A name can be
// given twice only to an open outline's first and last points: a loop with something else at
// the corner where it starts. They are then at one place, or the residue gives the point its
// own place (`placed`).
export function chainNamesProblem (shape: JsonObject, ids: readonly string[], placed: (id: string) => boolean): string | undefined {
  const { at, lines } = outlineOf(shape, ids)
  if (ids.length !== lines + at.length) return `ids names ${ids.length} lines and points, and the outline has ${lines} and ${at.length}`
  const ends = lines > 1 && ids[ids.length - 1] === ids[lines] && at.length > lines && (distance(at[0], at[lines]) <= POINT_SHARING || placed(ids[lines]))
  const once = ends ? ids.slice(0, -1) : ids
  const seen = new Set<string>()
  const twice = once.find(n => seen.size === seen.add(n).size)
  return twice === undefined ? undefined : `ids names ${JSON.stringify(twice)} twice`
}

// A plain line of a shape's outline, as the line tools write one. `own` is the band
// the shape is drawn in when it states none.
export function rebuildPlainLine (shape: JsonObject, id: string, startId: string, endId: string, own: string): JsonObject {
  const line: JsonObject = { id, type: 'line', start: startId, end: endId, draft: false, lineType: 'line', displayLayer: inFront(shape, own) ? 'front' : 'back' }
  const style = isJsonObject(shape.style) ? shape.style : {}
  const width = widthOf(style.width)
  if (width > 0) {
    line.outsideWidth = width / 2
    line.insideWidth = width / 2
  }
  rebuildStroke(line, style)
  return line
}

// The colour and dash a line or curve takes from a shape's style.
export function rebuildStroke (line: JsonObject, style: JsonObject): void {
  const stroke = ofpColour(style.stroke)
  if (stroke !== undefined) line.color = stroke
  if (dashOf(style.dash) !== 'solid') line.strokeStyle = dashOf(style.dash)
}
