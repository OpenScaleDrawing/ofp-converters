// Every stair line drawn once. The walk collects line pieces (each segment's
// boundary as `outline`, its tread and winder lines as `tread`); this groups
// them by the line they lie on and sweeps each line: a tread piece is never
// split (where two overlap, which only a walk that crosses itself makes, the
// later keeps what the earlier leaves), and the outline cover, less the
// treads, is emitted with contiguous intervals joined into one line.

import { dot } from '../geometry.ts'
import type { Vec } from '../types.ts'

export interface Piece {
  a: Vec
  b: Vec
  part: 'outline' | 'tread'
  /** The segment's input index. */
  segment: number
  /** On the edge between two segments (a flight's bottom edge after another
   *  segment). Tread pieces only. */
  join: boolean
  /** Lies on a segment's edge (outline pieces, and the tread that is a
   *  flight's bottom edge): drawn before the travel line and interior lines. */
  edge: boolean
  /** Collection order: the walk's order. */
  order: number
}

export interface MergedLine {
  a: Vec
  b: Vec
  part: 'outline' | 'tread'
  segment: number | undefined
  join: boolean
  edge: boolean
  /** Emission key: the earliest collection order behind the line. */
  order: number
  /** Position along the line, to order lines that share `order`. */
  s: number
}

/** A direction component within this of 0 is 0, so a direction turned
 *  through 90° (cos 90° is 6e-17) is exactly axial. */
const AXIAL = 1e-9
/** Directions are keyed in steps of this (an angle, dimensionless). */
const DIRECTION_STEP = 1e-9

interface End { s: number, p: Vec }
interface Interval { lo: End, hi: End }

interface Group {
  u: Vec
  pieces: Piece[]
}

function lineOf (p: Piece): { u: Vec, offset: number } | null {
  const dx = p.b.x - p.a.x
  const dy = p.b.y - p.a.y
  const l = Math.hypot(dx, dy)
  if (l === 0) return null
  let ux = dx / l
  let uy = dy / l
  if (Math.abs(ux) <= AXIAL) ux = 0
  if (Math.abs(uy) <= AXIAL) uy = 0
  if (ux < 0 || (ux === 0 && uy < 0)) { ux = -ux; uy = -uy }
  return { u: { x: ux, y: uy }, offset: ux * p.a.y - uy * p.a.x }
}

const keyOf = (qx: number, qy: number, qo: number): string => `${qx},${qy},${qo}`

/** Groups pieces by supporting line, through a hash of quantised direction
 *  and offset that also looks at the neighbouring keys and at the reversed
 *  line's keys. */
function groupByLine (pieces: readonly Piece[], tol: number): Group[] {
  const groups: Group[] = []
  const index = new Map<string, number>()
  for (const p of pieces) {
    const line = lineOf(p)
    if (line === null) continue
    const qx = Math.round(line.u.x / DIRECTION_STEP)
    const qy = Math.round(line.u.y / DIRECTION_STEP)
    const qo = Math.round(line.offset / tol)
    let found: number | undefined
    search:
    for (const sign of [1, -1]) {
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (let k = -1; k <= 1; k++) {
            found = index.get(keyOf(sign * qx + i, sign * qy + j, sign * qo + k))
            if (found !== undefined) break search
          }
        }
      }
    }
    if (found === undefined) {
      found = groups.length
      groups.push({ u: line.u, pieces: [] })
    }
    groups[found].pieces.push(p)
    const own = keyOf(qx, qy, qo)
    if (!index.has(own)) index.set(own, found)
  }
  return groups
}

function intervalOf (p: Piece, u: Vec): Interval {
  const sa = dot(p.a, u)
  const sb = dot(p.b, u)
  return sa <= sb ? { lo: { s: sa, p: p.a }, hi: { s: sb, p: p.b } } : { lo: { s: sb, p: p.b }, hi: { s: sa, p: p.a } }
}

/** The union of sorted-or-not intervals, touching ones (to `tol`) joined. */
function union (list: readonly Interval[], tol: number): Interval[] {
  const sorted = [...list].sort((p, q) => p.lo.s - q.lo.s)
  const out: Interval[] = []
  for (const it of sorted) {
    const last = out[out.length - 1]
    if (last !== undefined && it.lo.s <= last.hi.s + tol) {
      if (it.hi.s > last.hi.s) last.hi = it.hi
    } else {
      out.push({ lo: it.lo, hi: it.hi })
    }
  }
  return out
}

/** `it` less a sorted, disjoint cover; pieces no longer than `tol` dropped. */
function subtract (it: Interval, cover: readonly Interval[], tol: number): Interval[] {
  const out: Interval[] = []
  let lo = it.lo
  for (const c of cover) {
    if (c.hi.s <= lo.s + tol) continue
    if (c.lo.s >= it.hi.s - tol) break
    if (c.lo.s > lo.s + tol) out.push({ lo, hi: c.lo })
    if (c.hi.s > lo.s) lo = c.hi
    if (lo.s >= it.hi.s - tol) return out
  }
  if (it.hi.s - lo.s > tol) out.push({ lo, hi: it.hi })
  return out
}

/** Merges the pieces into the lines to draw. */
export function mergeLines (pieces: readonly Piece[], tol: number): MergedLine[] {
  const out: MergedLine[] = []
  for (const g of groupByLine(pieces, tol)) {
    const treads = g.pieces.filter(p => p.part === 'tread').sort((p, q) => p.order - q.order)
    const outlines = g.pieces.filter(p => p.part === 'outline')
    let cover: Interval[] = []
    for (const t of treads) {
      const it = intervalOf(t, g.u)
      for (const kept of subtract(it, cover, tol)) {
        out.push({ a: kept.lo.p, b: kept.hi.p, part: 'tread', segment: t.segment, join: t.join, edge: t.edge, order: t.order, s: kept.lo.s })
      }
      cover = union([...cover, it], tol)
    }
    const spans = outlines.map(p => ({ p, it: intervalOf(p, g.u) }))
    for (const joined of union(spans.map(x => x.it), tol)) {
      for (const kept of subtract(joined, cover, tol)) {
        const overlap = (x: { it: Interval }): number => Math.min(x.it.hi.s, kept.hi.s) - Math.max(x.it.lo.s, kept.lo.s)
        let covering = spans.filter(x => overlap(x) > tol)
        if (covering.length === 0) covering = spans.filter(x => overlap(x) > 0)
        const segments = new Set(covering.map(x => x.p.segment))
        let order = Infinity
        for (const x of covering) order = Math.min(order, x.p.order)
        out.push({
          a: kept.lo.p,
          b: kept.hi.p,
          part: 'outline',
          segment: segments.size === 1 ? covering[0].p.segment : undefined,
          join: false,
          edge: true,
          order: Number.isFinite(order) ? order : Math.min(...outlines.map(p => p.order)),
          s: kept.lo.s
        })
      }
    }
  }
  return out
}
