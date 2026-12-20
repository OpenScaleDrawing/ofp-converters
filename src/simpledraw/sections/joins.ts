// Wall joins. SimpleDraw stores only shared point ids, and computes each wall's
// outline from them when it draws; OFP states each join as a connection, on one
// of the two walls. This module works out the connections from the file as the
// app loads it, and which walls SimpleDraw draws differently from the way OFP
// draws those connections ("wall corners" in the loss report).
//
// Every line counts when counting the lines at a point: walls and plain lines, of
// any width, and a wall of no length too, once even when both its ends name the
// point. No connection names a wall of no
// length, which has no core form. At a point exactly two lines share:
// - two walls: a corner, unless SimpleDraw cuts both ends square (its mitre falls
//   back to a square end when the corner offset is too long), when there is none.
//   Reported when the walls run head to head or tail to tail (SimpleDraw pairs
//   faces by name, and draws a notch) or when only one end is cut square;
// - a wall and a wall of no length: no connection, the wall's end reported;
// - a wall and a plain line: no connection (OFP joins walls only), reported where
//   SimpleDraw's end is not square.
// At a point three or more lines share, no connection: SimpleDraw cuts every end
// square, as OFP draws free ends. A wall end no other line shares is, in order: a
// T on the nearest wall whose segment's interior it lies within SimpleDraw's T
// tolerance of, unless the two are parallel (against a plain line with width,
// SimpleDraw's T is reported and nothing is written); else a corner with the one
// other unshared wall end at the same place, reported unless the walls are at
// right angles (several such ends at one place are all reported, and none is
// joined); else free.
//
// A corner is stated on the later of its two walls in the file's lines, a T on
// the wall that ends there.

import { isJsonObject, type JsonObject } from '../../util/json.ts'
import { add, cross, distance, dot, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { ANGLE_EPSILON, LENGTH_EPSILON, MITRE_FALLBACK_RATIO, POINT_SHARING, T_TOLERANCE } from '../constants.ts'
import { coordsOf, isWallLine, isZeroLength, pointsById, widthOf } from './walls.ts'

export type End = 'start' | 'end'
export interface Connection { at: End, to: string, toEnd?: End }

interface Line {
  id: string
  index: number
  wall: boolean
  zero: boolean
  start: Vec
  end: Vec
  pointId: Record<End, string>
  left: number
  right: number
  // Plain lines only: whether an ending other than `none` is at that end.
  ending: Record<End, boolean>
  // Unit direction, start to end; undefined for a line of no length.
  dir: Vec | undefined
  length: number
}

export interface Joins {
  // The connections each wall states, by wall id.
  connections: Map<string, Connection[]>
  // The walls SimpleDraw draws differently from these connections.
  corners: Set<string>
  // Of those, the ends of a corner (`<wall id>:<end>`) where SimpleDraw's faces end
  // elsewhere than OFP's mitre: an end it cuts square, and both ends of walls that
  // run head to head or tail to tail, where it draws a notch.
  unlike: Set<string>
  // A wall as SimpleDraw draws it, by id: its reference ends and widths, and its
  // body's four corners (start left, end left, end right, start right), each end
  // cut square or mitred to the one other line sharing its point. Undefined for a
  // line that is no wall or has no length.
  body: (id: string) => WallBody | undefined
  // End `e` of wall `id` as SimpleDraw draws it mitred to end `otherEnd` of wall
  // `other`, as at a point the two share, whether or not they share it: SimpleDraw
  // mitres two ends within CORNER_REACH of each other alike. Its two corners, left
  // and right; undefined for a wall that is unknown or has no length.
  mitred: (id: string, e: End, other: string, otherEnd: End) => { left: Vec, right: Vec } | undefined
  // The other lines, of any kind, with an end within CORNER_REACH of end `e` of
  // line `id`, by id: SimpleDraw mitres an end no line shares against the first of
  // these in the file. It scans every line, so it is for the few ends that need it.
  endsNear: (id: string, e: End) => string[]
}

// How near two ends SimpleDraw mitres alike, whether or not they share a point.
export const CORNER_REACH = 0.01

export interface WallBody { start: Vec, end: Vec, left: number, right: number, corners: Vec[] }

const ENDS: readonly End[] = ['start', 'end']
const at = (l: Line, e: End): Vec => (e === 'start' ? l.start : l.end)
const hasEnding = (v: unknown): boolean => v !== undefined && v !== 'none'

function linesOf (file: JsonObject): Line[] {
  const data = isJsonObject(file.data) ? file.data : {}
  const points = pointsById(file)
  const out: Line[] = []
  ;(Array.isArray(data.lines) ? data.lines : []).forEach((l, index) => {
    if (!isJsonObject(l) || typeof l.id !== 'string' || typeof l.start !== 'string' || typeof l.end !== 'string') return
    const start = coordsOf(points.get(l.start))
    const end = coordsOf(points.get(l.end))
    if (start === undefined || end === undefined) return
    const wall = isWallLine(l)
    const zero = l.start === l.end || isZeroLength(start, end)
    out.push({
      id: l.id,
      index,
      wall,
      zero,
      start,
      end,
      pointId: { start: l.start, end: l.end },
      left: widthOf(l.outsideWidth),
      right: widthOf(l.insideWidth),
      ending: { start: !wall && hasEnding(l.startEnding), end: !wall && hasEnding(l.endEnding) },
      dir: zero ? undefined : unit(sub(end, start)),
      length: distance(start, end)
    })
  })
  return out
}

const parallel = (a: Vec, b: Vec): boolean => Math.abs(cross(a, b)) <= ANGLE_EPSILON

// How SimpleDraw cuts end `we` of wall `w` against the one other line `n` at that
// point, whose end there is `ne`: each side with width has its face extended or
// trimmed along the wall by `t` to meet the neighbour's face of the same name. The
// end is cut square instead when the neighbour's end has an ending, or when, on
// either side, the whole corner offset (`t` along the wall and the side's width
// across it, as one vector) is longer than its limit: MITRE_FALLBACK_RATIO times
// the wider of the two widths, or the wall's own length if that is shorter and the
// face is trimmed. An extension is not limited by the wall's length. Each wall's
// end is judged on its own wall.
function cut (w: Line, we: End, n: Line, ne: End): { square: boolean, adjustments: number[], along: Record<'left' | 'right', number> } {
  const along = { left: 0, right: 0 }
  if (n.ending[ne]) return { square: true, adjustments: [], along }
  const dw = w.dir!
  const dn = n.dir!
  const adjustments: number[] = []
  let square = false
  for (const side of ['left', 'right'] as const) {
    const ww = w[side]
    if (ww <= 0) continue
    const wn = n[side]
    if (parallel(dw, dn)) { adjustments.push(0); continue }
    const sign = side === 'left' ? 1 : -1
    const r = sub(scale(leftOf(dn), sign * wn), scale(leftOf(dw), sign * ww))
    const t = cross(dn, r) / cross(dn, dw)
    adjustments.push(t)
    along[side] = t
    // `t` runs along the wall's direction, so a trim moves the face's corner back
    // towards the wall's other end.
    const trim = we === 'end' ? t < 0 : t > 0
    const ratio = MITRE_FALLBACK_RATIO * Math.max(ww, wn)
    const limit = trim ? Math.min(ratio, w.length) : ratio
    if (Math.hypot(t, ww) > limit + LENGTH_EPSILON) square = true
  }
  return { square, adjustments, along: square ? { left: 0, right: 0 } : along }
}

// A grid of square cells over the plan, so that finding the walls near a point, or
// the ends at it, costs what is near it rather than the whole plan. Something whose
// box covers more than MAX_CELLS cells is kept aside and always offered.
const CELL = 1
const MAX_CELLS = 4096
class Grid<T> {
  private readonly cells = new Map<string, T[]>()
  private readonly wide: T[] = []
  private readonly order = new Map<T, number>()
  add (item: T, x0: number, y0: number, x1: number, y1: number): void {
    this.order.set(item, this.order.size)
    const [i0, j0, i1, j1] = [Math.floor(x0 / CELL), Math.floor(y0 / CELL), Math.floor(x1 / CELL), Math.floor(y1 / CELL)]
    if (!Number.isFinite(i0 + j0 + i1 + j1) || (i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS) { this.wide.push(item); return }
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = `${i},${j}`
      const list = this.cells.get(k)
      if (list) list.push(item)
      else this.cells.set(k, [item])
    }
  }
  // Everything whose box may hold the point (and its neighbouring cells, for a
  // tolerance smaller than a cell), each once, in the order added.
  near (p: Vec, around = false): T[] {
    const [i, j] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)]
    const found = new Set<T>(this.wide)
    if (Number.isFinite(i + j)) {
      for (let di = around ? -1 : 0; di <= (around ? 1 : 0); di++) for (let dj = around ? -1 : 0; dj <= (around ? 1 : 0); dj++) for (const x of this.cells.get(`${i + di},${j + dj}`) ?? []) found.add(x)
    } else for (const list of this.cells.values()) for (const x of list) found.add(x)
    return [...found].sort((a, b) => this.order.get(a)! - this.order.get(b)!)
  }
}

export function wallJoins (file: JsonObject): Joins {
  const lines = linesOf(file)
  const byPoint = new Map<string, { line: Line, end: End }[]>()
  for (const l of lines) for (const e of ENDS) {
    const list = byPoint.get(l.pointId[e]) ?? []
    list.push({ line: l, end: e })
    byPoint.set(l.pointId[e], list)
  }
  const connections = new Map<string, Connection[]>()
  const corners = new Set<string>()
  const unlike = new Set<string>()
  const state = (wall: Line, c: Connection): void => {
    const list = connections.get(wall.id) ?? []
    list.push(c)
    connections.set(wall.id, list)
  }
  const corner = (a: Line, ae: End, b: Line, be: End): void => {
    const [later, le, earlier, ee] = b.index > a.index ? [b, be, a, ae] : [a, ae, b, be]
    state(later, { at: le, to: earlier.id, toEnd: ee })
  }
  const walls = lines.filter(l => l.wall && !l.zero)
  // The number of lines with an end at the point, each counted once.
  const linesAt = (pointId: string): number => new Set(byPoint.get(pointId)!.map(x => x.line)).size
  const shared = (l: Line, e: End): number => linesAt(l.pointId[e])

  // Ends shared with exactly one other line, and ends no other line shares.
  const pairs = new Set<string>()
  const unshared: { w: Line, e: End }[] = []
  for (const w of walls) {
    for (const e of ENDS) {
      const here = byPoint.get(w.pointId[e])!
      const count = linesAt(w.pointId[e])
      if (count === 1) { unshared.push({ w, e }); continue }
      if (count !== 2) continue
      const other = here.find(x => x.line !== w)!
      const n = other.line
      if (n.zero) { corners.add(w.id); continue }
      if (!n.wall) {
        const c = cut(w, e, n, other.end)
        if (!c.square && c.adjustments.some(t => Math.abs(t) > LENGTH_EPSILON)) corners.add(w.id)
        continue
      }
      const key = [`${w.id}:${e}`, `${n.id}:${other.end}`].sort().join('|')
      if (pairs.has(key)) continue
      pairs.add(key)
      const sw = cut(w, e, n, other.end).square
      const sn = cut(n, other.end, w, e).square
      if (sw && sn) continue
      corner(w, e, n, other.end)
      if (e === other.end || sw !== sn) { corners.add(w.id); corners.add(n.id) }
      if (e === other.end || sw) unlike.add(`${w.id}:${e}`)
      if (e === other.end || sn) unlike.add(`${n.id}:${other.end}`)
    }
  }

  // Unshared ends: a T first. Each wall, and each plain line with width, is found
  // from the cells its segment's box covers, widened by its wider side and the T
  // tolerance.
  const reach = (h: Line): [number, number, number, number] => {
    const m = Math.max(h.left, h.right) + T_TOLERANCE + LENGTH_EPSILON
    return [Math.min(h.start[0], h.end[0]) - m, Math.min(h.start[1], h.end[1]) - m, Math.max(h.start[0], h.end[0]) + m, Math.max(h.start[1], h.end[1]) + m]
  }
  const wallGrid = new Grid<Line>()
  for (const h of walls) wallGrid.add(h, ...reach(h))
  const lineGrid = new Grid<Line>()
  for (const h of lines) if (!h.wall && (h.left > 0 || h.right > 0)) lineGrid.add(h, ...reach(h))
  const taken = new Set<string>()
  for (const { w, e } of unshared) {
    const p = at(w, e)
    const within = (h: Line): number | undefined => {
      if (h === w || h.zero || parallel(w.dir!, h.dir!)) return undefined
      const rel = sub(p, h.start)
      const u = dot(rel, h.dir!)
      if (!(u > POINT_SHARING && u < h.length - POINT_SHARING)) return undefined
      const d = cross(h.dir!, rel)
      const tolerance = T_TOLERANCE + (d >= 0 ? h.left : h.right)
      return Math.abs(d) <= tolerance + LENGTH_EPSILON ? Math.abs(d) : undefined
    }
    let host: Line | undefined
    let best = Infinity
    for (const h of wallGrid.near(p)) {
      const d = within(h)
      if (d !== undefined && d < best) { best = d; host = h }
    }
    if (host !== undefined) {
      state(w, { at: e, to: host.id })
      taken.add(`${w.id}:${e}`)
      continue
    }
    if (lineGrid.near(p).some(h => within(h) !== undefined)) {
      corners.add(w.id)
      taken.add(`${w.id}:${e}`)
    }
  }

  // Then two unshared ends at the same place: a corner when each is the only
  // other such end, not parallel to it, that the other can pair with. Where an
  // end could pair with more than one, which SimpleDraw draws is not known: every
  // end there is reported, and none is joined.
  const ends = lines.flatMap(l => (l.wall ? ENDS.filter(e => shared(l, e) === 1).map(e => ({ l, e })) : []))
  const endGrid = new Grid<{ l: Line, e: End }>()
  for (const o of ends) { const q = at(o.l, o.e); endGrid.add(o, q[0], q[1], q[0], q[1]) }
  const free = (o: { l: Line, e: End }): boolean => !taken.has(`${o.l.id}:${o.e}`)
  const partners = (w: Line, e: End): { l: Line, e: End }[] => endGrid.near(at(w, e), true).filter(o => o.l !== w && free(o) && distance(at(o.l, o.e), at(w, e)) <= POINT_SHARING &&
    (o.l.zero || w.zero || !parallel(w.dir!, o.l.dir!)))
  for (const { w, e } of unshared) {
    if (taken.has(`${w.id}:${e}`)) continue
    const others = partners(w, e)
    if (others.length === 0) continue
    const o = others[0]
    if (others.length > 1 || o.l.zero || partners(o.l, o.e).length > 1) { corners.add(w.id); continue }
    const key = [`${w.id}:${e}`, `${o.l.id}:${o.e}`].sort().join('|')
    if (pairs.has(key)) continue
    pairs.add(key)
    corner(w, e, o.l, o.e)
    if (Math.abs(dot(w.dir!, o.l.dir!)) > ANGLE_EPSILON) { corners.add(w.id); corners.add(o.l.id) }
  }

  for (const list of connections.values()) {
    list.sort((a, b) => (a.at === b.at ? (a.to < b.to ? -1 : a.to > b.to ? 1 : 0) : a.at === 'start' ? -1 : 1))
  }
  const byId = new Map<string, Line>()
  for (const w of walls) if (!byId.has(w.id)) byId.set(w.id, w)
  const body = (id: string): WallBody | undefined => {
    const w = byId.get(id)
    if (w === undefined) return undefined
    const corner = (e: End, side: 'left' | 'right'): Vec => {
      const here = byPoint.get(w.pointId[e])!
      const other = linesAt(w.pointId[e]) === 2 ? here.find(x => x.line !== w) : undefined
      const t = other !== undefined && !other.line.zero ? cut(w, e, other.line, other.end).along[side] : 0
      const across = side === 'left' ? w.left : -w.right
      return add(add(at(w, e), scale(leftOf(w.dir!), across)), scale(w.dir!, t))
    }
    return { start: w.start, end: w.end, left: w.left, right: w.right, corners: [corner('start', 'left'), corner('end', 'left'), corner('end', 'right'), corner('start', 'right')] }
  }
  const mitred = (id: string, e: End, other: string, otherEnd: End): { left: Vec, right: Vec } | undefined => {
    const w = byId.get(id)
    const n = byId.get(other)
    if (w === undefined || n === undefined) return undefined
    const c = cut(w, e, n, otherEnd)
    const side = (s: 'left' | 'right'): Vec => add(add(at(w, e), scale(leftOf(w.dir!), s === 'left' ? w.left : -w.right)), scale(w.dir!, c.along[s]))
    return { left: side('left'), right: side('right') }
  }
  const endsNear = (id: string, e: End): string[] => {
    const l = lines.find(x => x.id === id)
    if (l === undefined) return []
    const p = at(l, e)
    return lines.filter(x => x !== l && ENDS.some(xe => distance(at(x, xe), p) < CORNER_REACH)).map(x => x.id)
  }
  return { connections, corners, unlike, body, mitred, endsNear }
}
