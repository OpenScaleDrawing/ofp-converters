// What an opening builder draws into before it becomes primitives: stroked
// straight pieces, arcs and fills, each with its paint, part and mark. Turning
// a sketch into primitives applies the construction rule: a straight piece
// lying on a line that keeps before it (parallel to 1e-9 rad, within 1e-6 m
// of it, and overlapping) is not drawn over that overlap. The renderer's wall
// faces and jambs keep first of all, then sill lines, heads, uprights, leaf
// and pane outlines with their arrows, glass, and "door above"; between
// equals, the piece drawn first keeps the line.

import { EPS } from '../geometry.ts'
import { MAX_PRIMITIVES, type Jambs, type Report } from '../guard.ts'
import type { DashName, PartName, Primitive, StrokePaint, Vec } from '../types.ts'

/** Keeping order of the construction rule, highest first. */
export const KEEP = { sill: 1, head: 2, upright: 3, leaf: 4, glass: 5, above: 6 } as const

export interface Style { color: string, width: number, dash: DashName }

interface Seg { kind: 'seg', a: Vec, b: Vec, keep: number, part: PartName, mark: number, style: Style, rect: number }
interface Arc { kind: 'arc', center: Vec, radius: number, start: number, sweep: number, part: PartName, mark: number, style: Style }
interface Fill { kind: 'fill', points: Vec[], part: PartName, mark: number, color: string }
type Item = Seg | Arc | Fill

/** The opening's wall, as the renderer draws it around the gap. */
export interface Frame { W: number, L: number, R: number, jambs: Jambs }

export class Sketch {
  readonly items: Item[] = []
  private marks = 0
  private rects = 0
  private readonly limit: number

  constructor (limit = MAX_PRIMITIVES) {
    this.limit = limit
  }

  /** Whether the sketch holds as much as a drawing may. */
  get full (): boolean {
    return this.items.length >= this.limit
  }

  mark (): number {
    return this.marks++
  }

  seg (a: Vec, b: Vec, keep: number, part: PartName, mark: number, style: Style): boolean {
    if (this.full) return false
    this.items.push({ kind: 'seg', a, b, keep, part, mark, style, rect: -1 })
    return true
  }

  /** A stroked closed outline: drawn as one closed polyline when no edge is
   *  cut by the construction rule, otherwise as the pieces that remain.
   *  `omit[i]` leaves out edge i (from corner i to corner i + 1). */
  outline (corners: readonly Vec[], keep: number, part: PartName, mark: number, style: Style, omit?: readonly boolean[]): boolean {
    if (this.full) return false
    const id = omit?.some(o => o) === true ? -1 : this.rects++
    for (let i = 0; i < corners.length; i++) {
      if (omit?.[i] === true) continue
      this.items.push({ kind: 'seg', a: corners[i], b: corners[(i + 1) % corners.length], keep, part, mark, style, rect: id })
    }
    return true
  }

  arc (center: Vec, radius: number, start: number, sweep: number, part: PartName, mark: number, style: Style): boolean {
    if (this.full) return false
    this.items.push({ kind: 'arc', center, radius, start, sweep, part, mark, style })
    return true
  }

  fill (points: readonly Vec[], part: PartName, mark: number, color: string): boolean {
    if (this.full) return false
    this.items.push({ kind: 'fill', points: [...points], part, mark, color })
    return true
  }
}

// ---------------------------------------------------------------------------
// The construction rule

interface Line { ux: number, uy: number, a: Vec, length: number }

/** How far apart two parallel pieces may be and still be one line. The same
 *  distance the tests use to call two strokes one line drawn twice, so a
 *  piece is either merged or clearly apart: panes turned by a hair about
 *  neighbouring centres leave their shared edges this close. */
const SAME_LINE = 1e-6

function lineOf (a: Vec, b: Vec): Line | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (!(length > EPS)) return null
  return { ux: dx / length, uy: dy / length, a, length }
}

/** The parameter interval (in metres along p) that q covers, if q lies on
 *  p's line (parallel to EPS, within SAME_LINE); otherwise null. */
function overlapOn (p: Line, q: Line): [number, number] | null {
  if (Math.abs(p.ux * q.uy - p.uy * q.ux) > EPS) return null
  const pbx = p.a.x + p.ux * p.length - q.a.x
  const pby = p.a.y + p.uy * p.length - q.a.y
  if (Math.abs((p.a.x - q.a.x) * q.uy - (p.a.y - q.a.y) * q.ux) > SAME_LINE || Math.abs(pbx * q.uy - pby * q.ux) > SAME_LINE) return null
  const t0 = (q.a.x - p.a.x) * p.ux + (q.a.y - p.a.y) * p.uy
  const t1 = t0 + q.length * (q.ux * p.ux + q.uy * p.uy)
  return [Math.min(t0, t1), Math.max(t0, t1)]
}

/** A bucket key for a line: its undirected angle and its distance from the
 *  origin, both coarse, so lines equal to EPS land in the same or a
 *  neighbouring bucket. */
const ANGLE_BUCKET = 1e-7
const OFFSET_BUCKET = 1e-6
const ANGLE_BUCKETS = Math.round(Math.PI / ANGLE_BUCKET)

function bucketsOf (l: Line): { angle: number, offset: number } {
  let theta = Math.atan2(l.uy, l.ux)
  if (theta < 0) theta += Math.PI
  if (theta >= Math.PI) theta -= Math.PI
  const cx = Math.cos(theta)
  const cy = Math.sin(theta)
  const offset = Math.abs(l.a.x * cy - l.a.y * cx)
  return { angle: Math.round(theta / ANGLE_BUCKET) % ANGLE_BUCKETS, offset: Math.round(offset / OFFSET_BUCKET) }
}

class LineIndex {
  private readonly map = new Map<number, Map<number, Line[]>>()

  add (l: Line): void {
    const k = bucketsOf(l)
    let inner = this.map.get(k.angle)
    if (inner === undefined) { inner = new Map(); this.map.set(k.angle, inner) }
    const list = inner.get(k.offset)
    if (list === undefined) inner.set(k.offset, [l])
    else list.push(l)
  }

  /** The kept pieces in the line's bucket and its neighbours. */
  near (l: Line): Line[][] {
    const k = bucketsOf(l)
    const out: Line[][] = []
    for (const da of [-1, 0, 1]) {
      const inner = this.map.get(((k.angle + da) % ANGLE_BUCKETS + ANGLE_BUCKETS) % ANGLE_BUCKETS)
      if (inner === undefined) continue
      for (const doff of [-1, 0, 1]) {
        const list = inner.get(k.offset + doff)
        if (list !== undefined) out.push(list)
      }
    }
    return out
  }
}

/** The renderer's lines around the gap: each face from its jamb outwards,
 *  where that jamb is drawn (beyond a missing jamb there is no wall), and
 *  the drawn jambs. Faces are rays, held as long segments. */
function fixedLines (f: Frame, reach: number): Line[] {
  const out: Array<[Vec, Vec]> = []
  const far = f.W + reach
  if (f.jambs.start) {
    out.push([{ x: -far, y: f.L }, { x: -f.W, y: f.L }], [{ x: -far, y: -f.R }, { x: -f.W, y: -f.R }])
    if (f.L + f.R > EPS) out.push([{ x: -f.W, y: -f.R }, { x: -f.W, y: f.L }])
  }
  if (f.jambs.end) {
    out.push([{ x: f.W, y: f.L }, { x: far, y: f.L }], [{ x: f.W, y: -f.R }, { x: far, y: -f.R }])
    if (f.L + f.R > EPS) out.push([{ x: f.W, y: -f.R }, { x: f.W, y: f.L }])
  }
  return out.map(([a, b]) => lineOf(a, b)).filter((l): l is Line => l !== null)
}

function subtract (parts: Array<[number, number]>, lo: number, hi: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const [a, b] of parts) {
    if (hi <= a + EPS || lo >= b - EPS) { out.push([a, b]); continue }
    if (lo > a + EPS) out.push([a, lo])
    if (hi < b - EPS) out.push([hi, b])
  }
  return out.filter(([a, b]) => b - a > EPS)
}

const strokeOf = (s: Style): StrokePaint => ({ color: s.color, width: s.width, dash: s.dash })

/** Turns a sketch into primitives, in the order drawn, applying the
 *  construction rule against the renderer's lines of `frame`. */
export function resolveSketch (sketch: Sketch, frame: Frame, report?: Report): Primitive[] {
  const items = sketch.items
  // Faces reach past anything drawn.
  let reach = 1
  for (const it of items) {
    if (it.kind === 'seg') reach = Math.max(reach, Math.abs(it.a.x) + 1, Math.abs(it.b.x) + 1)
  }
  const fixed = fixedLines(frame, reach)
  const kept = new LineIndex()
  const pieces = new Map<number, { parts: Array<[number, number]>, line: Line, whole: boolean }>()
  const order = items.map((it, i) => i).filter(i => items[i].kind === 'seg')
  order.sort((i, j) => ((items[i] as Seg).keep - (items[j] as Seg).keep) || (i - j))
  for (const i of order) {
    const s = items[i] as Seg
    const line = lineOf(s.a, s.b)
    if (line === null) continue
    let parts: Array<[number, number]> = [[0, line.length]]
    for (const list of [fixed, ...kept.near(line)]) {
      for (const q of list) {
        const o = overlapOn(line, q)
        if (o !== null) parts = subtract(parts, o[0], o[1])
        if (parts.length === 0) break
      }
      if (parts.length === 0) break
    }
    const whole = parts.length === 1 && parts[0][0] === 0 && parts[0][1] === line.length
    pieces.set(i, { parts, line, whole })
    for (const [t0, t1] of parts) {
      kept.add({ ux: line.ux, uy: line.uy, a: { x: s.a.x + line.ux * t0, y: s.a.y + line.uy * t0 }, length: t1 - t0 })
    }
  }

  // A closed outline stays one closed polyline when every edge is whole.
  const rectWhole = new Map<number, boolean>()
  const rectPoints = new Map<number, Vec[]>()
  items.forEach((it, i) => {
    if (it.kind !== 'seg' || it.rect < 0) return
    const whole = pieces.get(i)?.whole === true
    rectWhole.set(it.rect, (rectWhole.get(it.rect) ?? true) && whole)
    const pts = rectPoints.get(it.rect)
    if (pts === undefined) rectPoints.set(it.rect, [it.a])
    else pts.push(it.a)
  })

  const out: Primitive[] = []
  const emitted = new Set<number>()
  items.forEach((it, i) => {
    if (it.kind === 'fill') {
      out.push({ kind: 'polyline', mark: it.mark, part: it.part, closed: true, points: it.points, fill: { color: it.color } })
      return
    }
    if (it.kind === 'arc') {
      out.push({ kind: 'arc', mark: it.mark, part: it.part, stroke: strokeOf(it.style), center: it.center, radius: it.radius, start: it.start, sweep: it.sweep })
      return
    }
    if (it.rect >= 0 && rectWhole.get(it.rect) === true) {
      if (emitted.has(it.rect)) return
      emitted.add(it.rect)
      out.push({ kind: 'polyline', mark: it.mark, part: it.part, stroke: strokeOf(it.style), closed: true, points: rectPoints.get(it.rect) ?? [] })
      return
    }
    const p = pieces.get(i)
    if (p === undefined) return
    for (const [t0, t1] of p.parts) {
      const from = t0 === 0 ? it.a : { x: it.a.x + p.line.ux * t0, y: it.a.y + p.line.uy * t0 }
      const to = t1 === p.line.length ? it.b : { x: it.a.x + p.line.ux * t1, y: it.a.y + p.line.uy * t1 }
      out.push({ kind: 'line', mark: it.mark, part: it.part, stroke: strokeOf(it.style), from, to })
    }
  })

  if (sketch.full) report?.capped(`more than ${MAX_PRIMITIVES} pieces to draw`)
  return renumberMarks(out)
}

/** Marks numbered from 0 in the order they first appear. */
function renumberMarks (primitives: Primitive[]): Primitive[] {
  const map = new Map<number, number>()
  return primitives.map(p => {
    let m = map.get(p.mark)
    if (m === undefined) { m = map.size; map.set(p.mark, m) }
    return m === p.mark ? p : { ...p, mark: m }
  })
}
