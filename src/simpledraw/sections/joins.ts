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
// - a wall and a line of no length: no connection, the wall's end reported;
// - a wall and a plain line: no connection (OFP joins walls only), each reported where
//   SimpleDraw's end of it is not square;
// - two plain lines: a chain (lines.ts).
// An end with a cap or arrowhead is square, and so is its neighbour's at that point.
// At a point three or more lines share, no connection: SimpleDraw cuts every end
// square, as OFP draws free ends. A wall end no other line shares is, in order: a
// T on the nearest wall whose segment's interior it lies within SimpleDraw's T
// tolerance of, unless the two are parallel (against a plain line with width,
// SimpleDraw's T is reported and nothing is written); else a corner with the one
// other unshared wall end at the same place, which SimpleDraw's pictures show cut as
// a shared point's two ends are: reported when the walls run head to head or tail to
// tail, and at any angle but a right one, where few pictures show the cut (several
// such ends at one place are all reported, and none is joined); else free. A wall end
// with a cap or arrowhead joins nothing, and is reported where it lies on another
// line's body, since which of the two decides there is not known.
//
// An end no other line shares can also meet a plain line, or be one's: such ends are
// `met`, for the export's report and the import's. No OFP connection holds them.
//
// A corner is stated on the later of its two walls in the file's lines, a T on
// the wall that ends there.

import { isJsonObject, type JsonObject } from '../../util/json.ts'
import { add, cross, distance, dot, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { ANGLE_EPSILON, LENGTH_EPSILON, MITRE_FALLBACK_RATIO, POINT_SHARING, T_TOLERANCE } from '../constants.ts'
import { coordsOf, isPlainLine, isWallLine, isZeroLength, pointsById, widthOf } from './walls.ts'

export type End = 'start' | 'end'
export interface Connection { at: End, to: string, toEnd?: End }

export interface Line {
  id: string
  index: number
  wall: boolean
  // Of no length, or of a type that is neither a wall's nor a plain line's: a line
  // with no core form, whose way of joining is not known.
  formless: boolean
  start: Vec
  end: Vec
  pointId: Record<End, string>
  left: number
  right: number
  // Whether an ending other than `none` is at that end.
  ending: Record<End, boolean>
  // Unit direction, start to end; undefined for a formless line.
  dir: Vec | undefined
  length: number
}

// An end of a line that no other line shares, where it meets a line SimpleDraw may cut
// or extend it to: at another line's end (`end`), or on or beside its body (`body`).
export interface MetEnd { line: Line, end: End, why: 'end' | 'body', by: Line[] }

// A file's lines with the ends at each point.
export interface LineTable {
  lines: Line[]
  // The other line at this end's point, and its end there, when exactly two lines share it.
  partner: (l: Line, e: End) => { line: Line, end: End } | undefined
  // Whether three or more lines share this end's point.
  crowded: (l: Line, e: End) => boolean
}

export interface Joins {
  table: LineTable
  met: MetEnd[]
  // The connections each wall states, by wall id.
  connections: Map<string, Connection[]>
  // The walls and plain lines SimpleDraw draws differently from these connections; a
  // corner inside a chain of plain lines is lines.ts's to judge.
  corners: Set<string>
  // Of those, the ends (`<line id>:<end>`) where SimpleDraw's faces end elsewhere than
  // OFP's: at a corner of two walls on one point, an end it cuts square, and both ends
  // of walls that run head to head or tail to tail, where it draws a notch; and any
  // other end that puts its line in `corners`.
  unlike: Set<string>
  // A wall or plain line as SimpleDraw draws it, by id: its reference ends and widths,
  // and its body's four corners (start left, end left, end right, start right), each end
  // cut square or mitred to the one other line sharing its point. Undefined for a
  // formless line. With `apart`, an end at a corner of two
  // ends that share no point is cut as a shared point's is, which is how SimpleDraw's
  // pictures show it; without it, such an end is square.
  body: (id: string, options?: { apart?: boolean }) => WallBody | undefined
}

export interface WallBody { start: Vec, end: Vec, left: number, right: number, corners: Vec[] }

// How many walls' joins have been read from `Joins.connections`, by lookup or by
// walking the map, so a test can show that the work done through it grows with the
// walls rather than with their square. Reads of other copies of the joins (a
// converted wall's `connections`) are not counted.
export const joinReads = { walls: 0 }

class ReadCounted<V> extends Map<string, V> {
  get (key: string): V | undefined {
    const v = super.get(key)
    if (v !== undefined) joinReads.walls++
    return v
  }

  forEach (f: (value: V, key: string, map: Map<string, V>) => void): void {
    super.forEach((v, k, m) => { joinReads.walls++; f(v, k, m) })
  }

  entries (): MapIterator<[string, V]> {
    return counted(super.entries())
  }

  values (): MapIterator<V> {
    return counted(super.values())
  }

  [Symbol.iterator] (): MapIterator<[string, V]> {
    return this.entries()
  }
}

function counted<T> (it: MapIterator<T>): MapIterator<T> {
  const next = it.next.bind(it)
  it.next = () => {
    const r = next()
    if (r.done !== true) joinReads.walls++
    return r
  }
  return it
}

const ENDS: readonly End[] = ['start', 'end']
const at = (l: Line, e: End): Vec => (e === 'start' ? l.start : l.end)
const hasEnding = (v: unknown): boolean => v !== undefined && v !== 'none'

// The table of a file's lines, whose points are both there.
export function lineTable (file: JsonObject): LineTable & { byPoint: Map<string, { line: Line, end: End }[]>, linesAt: (pointId: string) => number } {
  const lines = linesOf(file)
  const byPoint = new Map<string, { line: Line, end: End }[]>()
  for (const l of lines) for (const e of ENDS) {
    const list = byPoint.get(l.pointId[e])
    if (list === undefined) byPoint.set(l.pointId[e], [{ line: l, end: e }])
    else list.push({ line: l, end: e })
  }
  // The number of lines with an end at the point, each counted once.
  const linesAt = (pointId: string): number => new Set(byPoint.get(pointId)!.map(x => x.line)).size
  const partner = (l: Line, e: End): { line: Line, end: End } | undefined =>
    linesAt(l.pointId[e]) === 2 ? byPoint.get(l.pointId[e])!.find(x => x.line !== l) : undefined
  return { lines, byPoint, linesAt, partner, crowded: (l, e) => linesAt(l.pointId[e]) > 2 }
}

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
    const formless = l.start === l.end || isZeroLength(start, end) || !(wall || isPlainLine(l))
    out.push({
      id: l.id,
      index,
      wall,
      formless,
      start,
      end,
      pointId: { start: l.start, end: l.end },
      left: widthOf(l.outsideWidth),
      right: widthOf(l.insideWidth),
      ending: { start: hasEnding(l.startEnding), end: hasEnding(l.endEnding) },
      dir: formless ? undefined : unit(sub(end, start)),
      length: distance(start, end)
    })
  })
  return out
}

const parallel = (a: Vec, b: Vec): boolean => Math.abs(cross(a, b)) <= ANGLE_EPSILON

// How SimpleDraw cuts end `we` of line `w` against the one other line `n` at that
// point, whose end there is `ne`: each side with width has its face extended or
// trimmed along the line by `t` to meet the neighbour's face of the same name. The
// end is cut square instead when either line has an ending there, or when, on
// either side, the whole corner offset (`t` along the wall and the side's width
// across it, as one vector) is longer than its limit: MITRE_FALLBACK_RATIO times
// the wider of the two widths, or the wall's own length if that is shorter and the
// face is trimmed. An extension is not limited by the wall's length. Each wall's
// end is judged on its own wall. With `across`, each face meets the neighbour's face
// of the other name instead: where the two lines run head to head or tail to tail, the
// face on the same side of the corner, as OFP mitres them.
export function cut (w: Line, we: End, n: Line, ne: End, across = false): { square: boolean, adjustments: number[], along: Record<'left' | 'right', number> } {
  const along = { left: 0, right: 0 }
  if (w.ending[we] || n.ending[ne]) return { square: true, adjustments: [], along }
  const dw = w.dir!
  const dn = n.dir!
  const adjustments: number[] = []
  let square = false
  for (const side of ['left', 'right'] as const) {
    const ww = w[side]
    if (ww <= 0) continue
    const other = across ? (side === 'left' ? 'right' : 'left') : side
    const wn = n[other]
    if (parallel(dw, dn)) { adjustments.push(0); continue }
    const sign = side === 'left' ? 1 : -1
    const r = sub(scale(leftOf(dn), (across ? -sign : sign) * wn), scale(leftOf(dw), sign * ww))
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

// Whether SimpleDraw leaves that end square: no face with width moves.
export const staysSquare = (w: Line, we: End, n: Line, ne: End): boolean => {
  const c = cut(w, we, n, ne)
  return c.square || !c.adjustments.some(t => Math.abs(t) > LENGTH_EPSILON)
}
const hasWidth = (l: Line): boolean => l.left > 0 || l.right > 0

// A grid of square cells over the plan, so that finding the walls near a point, or
// the ends at it, costs what is near it rather than the whole plan. Something whose
// box covers more than MAX_CELLS cells is kept aside and always offered.
const CELL = 1
const MAX_CELLS = 4096
export class Grid<T> {
  private readonly cells = new Map<string, T[]>()
  private readonly wide: T[] = []
  private readonly order = new Map<T, number>()
  add (item: T, x0: number, y0: number, x1: number, y1: number): void {
    this.order.set(item, this.order.size)
    const [i0, j0, i1, j1] = [Math.floor(x0 / CELL), Math.floor(y0 / CELL), Math.floor(x1 / CELL), Math.floor(y1 / CELL)]
    if (!Number.isFinite(i0 + j0 + i1 + j1) || (i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS) { this.wide.push(item); return }
    // Counted, not stepped from one cell number to the next: far enough out, adding 1
    // to a number gives the same number, and the step would never end.
    for (let m = 0; m <= i1 - i0; m++) for (let n = 0; n <= j1 - j0; n++) {
      const k = `${i0 + m},${j0 + n}`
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

// A wall as the T test reads it: its reference line and its width on each side.
export interface THost { start: Vec, dir: Vec, length: number, left: number, right: number }

// How far a wall end at `p`, of a wall running along `d`, lies from a host's
// reference line, when SimpleDraw would join it to the host as a T: beside the
// interior of the host's segment, not at its own ends, within the T tolerance of the
// host's width on that side, and the two not parallel. Undefined otherwise.
export function tDistance (p: Vec, d: Vec, h: THost): number | undefined {
  const off = tOffset(p, d, h)
  return off === undefined ? undefined : Math.abs(off)
}

// The same, positive to the left of the host.
function tOffset (p: Vec, d: Vec, h: THost): number | undefined {
  if (parallel(d, h.dir)) return undefined
  const rel = sub(p, h.start)
  const u = dot(rel, h.dir)
  if (!(u > POINT_SHARING && u < h.length - POINT_SHARING)) return undefined
  const off = cross(h.dir, rel)
  const tolerance = T_TOLERANCE + (off >= 0 ? h.left : h.right)
  return Math.abs(off) <= tolerance + LENGTH_EPSILON ? off : undefined
}

// How far an end at `p` of line `l` lies to the left of the line of `h`, when it lies
// on or beside its body as a T does.
const onBody = (p: Vec, l: Line, h: Line): number | undefined => (h.dir === undefined ? undefined : tOffset(p, l.dir!, { ...h, dir: h.dir }))

// The box within which a point may be a T on this host.
export function tReach (h: { start: Vec, end: Vec, left: number, right: number }): [number, number, number, number] {
  const m = Math.max(h.left, h.right) + T_TOLERANCE + LENGTH_EPSILON
  return [Math.min(h.start[0], h.end[0]) - m, Math.min(h.start[1], h.end[1]) - m, Math.max(h.start[0], h.end[0]) + m, Math.max(h.start[1], h.end[1]) + m]
}

export function wallJoins (file: JsonObject): Joins {
  const { lines, byPoint, linesAt, partner, crowded } = lineTable(file)
  const connections = new ReadCounted<Connection[]>()
  const corners = new Set<string>()
  const unlike = new Set<string>()
  const met: MetEnd[] = []
  const otherwise = (l: Line, e: End): void => { corners.add(l.id); unlike.add(`${l.id}:${e}`) }
  const state = (wall: Line, c: Connection): void => {
    const list = connections.get(wall.id) ?? []
    list.push(c)
    connections.set(wall.id, list)
  }
  const corner = (a: Line, ae: End, b: Line, be: End): void => {
    const [later, le, earlier, ee] = b.index > a.index ? [b, be, a, ae] : [a, ae, b, be]
    state(later, { at: le, to: earlier.id, toEnd: ee })
  }
  const walls = lines.filter(l => l.wall && !l.formless)
  const plain = lines.filter(l => !l.wall && !l.formless)
  const shared = (l: Line, e: End): number => linesAt(l.pointId[e])

  // Ends shared with exactly one other line, and ends no other line shares.
  const pairs = new Set<string>()
  // The other end of each corner of two ends that share no point, by `<wall id>:<end>`.
  const apart = new Map<string, { line: Line, end: End }>()
  const unshared: { w: Line, e: End }[] = []
  for (const w of walls) {
    for (const e of ENDS) {
      const here = byPoint.get(w.pointId[e])!
      const count = linesAt(w.pointId[e])
      if (count === 1) { unshared.push({ w, e }); continue }
      if (count !== 2) continue
      const other = here.find(x => x.line !== w)!
      const n = other.line
      if (n.formless) { otherwise(w, e); continue }
      if (!n.wall) {
        if (!staysSquare(w, e, n, other.end)) otherwise(w, e)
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
  // A plain line's ends that a wall, or a line with no core form, shares with it alone.
  for (const l of plain) {
    for (const e of ENDS) {
      const other = partner(l, e)
      if (other === undefined) continue
      if (other.line.formless ? hasWidth(l) : other.line.wall && !staysSquare(l, e, other.line, other.end)) otherwise(l, e)
    }
  }

  // Unshared ends: a T first. Each wall, and each plain line with width, is found
  // from the cells its segment's box covers, widened by its wider side and the T
  // tolerance.
  const wallGrid = new Grid<Line>()
  for (const h of walls) wallGrid.add(h, ...tReach(h))
  const lineGrid = new Grid<Line>()
  for (const h of lines) if (!h.wall && hasWidth(h)) lineGrid.add(h, ...tReach(h))
  const taken = new Set<string>()
  for (const { w, e } of unshared) {
    const p = at(w, e)
    const within = (h: Line): number | undefined => (h === w ? undefined : onBody(p, w, h))
    let host: Line | undefined
    let best = Infinity
    for (const h of wallGrid.near(p)) {
      const d = within(h)
      if (d !== undefined && Math.abs(d) < best) { best = Math.abs(d); host = h }
    }
    const onLines = lineGrid.near(p).filter(h => within(h) !== undefined)
    if (w.ending[e]) {
      taken.add(`${w.id}:${e}`)
      if (host === undefined && onLines.length === 0) continue
      otherwise(w, e)
      met.push({ line: w, end: e, why: 'body', by: [...(host === undefined ? [] : [host]), ...onLines] })
      continue
    }
    if (host !== undefined) {
      state(w, { at: e, to: host.id })
      taken.add(`${w.id}:${e}`)
      continue
    }
    if (onLines.length > 0) {
      otherwise(w, e)
      met.push({ line: w, end: e, why: 'body', by: onLines })
      taken.add(`${w.id}:${e}`)
    }
  }

  // Then two unshared ends at the same place: a corner when each is the only
  // other such end, not parallel to it, that the other can pair with. Where an
  // end could pair with more than one, which SimpleDraw draws is not known: every
  // end there is reported, and none is joined.
  const ends = lines.flatMap(l => (l.wall ? ENDS.filter(e => shared(l, e) === 1 && !l.ending[e]).map(e => ({ l, e })) : []))
  const endGrid = new Grid<{ l: Line, e: End }>()
  for (const o of ends) { const q = at(o.l, o.e); endGrid.add(o, q[0], q[1], q[0], q[1]) }
  const free = (o: { l: Line, e: End }): boolean => !taken.has(`${o.l.id}:${o.e}`)
  const partners = (w: Line, e: End): { l: Line, e: End }[] => endGrid.near(at(w, e), true).filter(o => o.l !== w && free(o) && distance(at(o.l, o.e), at(w, e)) <= POINT_SHARING &&
    (o.l.formless || !parallel(w.dir!, o.l.dir!)))
  for (const { w, e } of unshared) {
    if (taken.has(`${w.id}:${e}`)) continue
    const others = partners(w, e)
    if (others.length === 0) continue
    const o = others[0]
    if (others.length > 1 || o.l.formless || partners(o.l, o.e).length > 1) { otherwise(w, e); continue }
    const key = [`${w.id}:${e}`, `${o.l.id}:${o.e}`].sort().join('|')
    if (pairs.has(key)) continue
    pairs.add(key)
    corner(w, e, o.l, o.e)
    apart.set(`${w.id}:${e}`, { line: o.l, end: o.e })
    apart.set(`${o.l.id}:${o.e}`, { line: w, end: e })
    if (e === o.e || Math.abs(dot(w.dir!, o.l.dir!)) > ANGLE_EPSILON) { corners.add(w.id); corners.add(o.l.id) }
  }

  // An unshared end of a plain line with width, on or beside a line's body: drawn to
  // its own end inside the body of a plain line; what SimpleDraw does short of one, or
  // in or beside a wall, is not known.
  const inside = (off: number, h: Line): boolean => Math.abs(off) <= (off >= 0 ? h.left : h.right) + LENGTH_EPSILON
  for (const l of plain) {
    if (!hasWidth(l)) continue
    for (const e of ENDS) {
      if (shared(l, e) !== 1) continue
      const p = at(l, e)
      const by = [...wallGrid.near(p), ...lineGrid.near(p)].filter(h => {
        const off = h === l ? undefined : onBody(p, l, h)
        return off !== undefined && (h.wall || !inside(off, h))
      })
      if (by.length === 0) continue
      otherwise(l, e)
      met.push({ line: l, end: e, why: 'body', by })
    }
  }

  // An unshared end at the place of another line's end, on another point, the two not
  // both walls: SimpleDraw is taken to cut it as it would on a shared point.
  const allEnds = new Grid<{ l: Line, e: End }>()
  for (const l of lines) for (const e of ENDS) { const q = at(l, e); allEnds.add({ l, e }, q[0], q[1], q[0], q[1]) }
  for (const l of [...walls, ...plain]) {
    if (!hasWidth(l)) continue
    for (const e of ENDS) {
      if (shared(l, e) !== 1 || l.ending[e]) continue
      const there = allEnds.near(at(l, e), true).filter(o => o.l !== l && distance(at(o.l, o.e), at(l, e)) <= POINT_SHARING)
      if (l.wall && there.every(o => o.l.wall)) continue
      const by = there.filter(o => o.l.formless || !staysSquare(l, e, o.l, o.e)).map(o => o.l)
      if (by.length === 0) continue
      otherwise(l, e)
      met.push({ line: l, end: e, why: 'end', by: [...new Set(by)] })
    }
  }

  for (const list of connections.values()) {
    list.sort((a, b) => (a.at === b.at ? (a.to < b.to ? -1 : a.to > b.to ? 1 : 0) : a.at === 'start' ? -1 : 1))
  }
  const byId = new Map<string, Line>()
  for (const l of lines) if (!l.formless && !byId.has(l.id)) byId.set(l.id, l)
  const body = (id: string, options: { apart?: boolean } = {}): WallBody | undefined => {
    const w = byId.get(id)
    if (w === undefined) return undefined
    const corner = (e: End, side: 'left' | 'right'): Vec => {
      const other = partner(w, e) ?? (options.apart === true ? apart.get(`${id}:${e}`) : undefined)
      const t = other !== undefined && !other.line.formless ? cut(w, e, other.line, other.end).along[side] : 0
      const across = side === 'left' ? w.left : -w.right
      return add(add(at(w, e), scale(leftOf(w.dir!), across)), scale(w.dir!, t))
    }
    return { start: w.start, end: w.end, left: w.left, right: w.right, corners: [corner('start', 'left'), corner('end', 'left'), corner('end', 'right'), corner('start', 'right')] }
  }
  return { table: { lines, partner, crowded }, met, connections, corners, unlike, body }
}
