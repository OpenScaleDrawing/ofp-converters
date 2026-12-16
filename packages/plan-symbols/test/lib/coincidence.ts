// The coincidence check: two strokes drawn on the same line. It looks for
// true duplicates only, not for lines that happen to be close.
//
// Pieces: every stroked straight piece (a line, a polyline or path edge) and
// every stroked arc (an arc, a path's arc segment, a circle), plus, for an
// opening, the renderer's lines as fixed pieces: the wall faces y = L and
// y = −R from each drawn jamb outwards (to the drawing's own x extent plus
// 1 m), and the jambs x = ±W for −R ≤ y ≤ L where they are drawn. Beyond a
// jamb that is not drawn there is no wall and no face. Every pair is compared
// except two fixed pieces. Two pieces coincide when
// - both are straight: their lines, compared undirected, are within 1e-9 rad,
//   and the part of one lying less than 1e-6 m from the other and projecting
//   onto it is at least 1e-4 m long;
// - both are arcs: centres and radii each less than 1e-6 m apart, and their
//   common arc at least 1e-4 m long;
// - never a straight piece and an arc.
// A stair's `travel` pieces are compared only with other `travel` pieces.

import type { PartName, Primitive, Vec } from '../../src/index.ts'

const ANGLE = 1e-9
const NEAR = 1e-6
const SHARED = 1e-4

interface Straight { kind: 's', a: Vec, b: Vec, fixed: boolean, part: PartName | 'fixed', index: number }
interface Round { kind: 'a', c: Vec, r: number, from: number, to: number, part: PartName, index: number }
type Piece = Straight | Round

export interface WallLines {
  W: number
  L: number
  R: number
  jambs?: { start?: boolean, end?: boolean }
}

export interface Coincidence { a: Piece, b: Piece, shared: number }

function pieces (primitives: readonly Primitive[]): Piece[] {
  const out: Piece[] = []
  primitives.forEach((p, index) => {
    if (p.kind === 'text' || p.stroke === undefined) return
    const seg = (a: Vec, b: Vec): void => { out.push({ kind: 's', a, b, fixed: false, part: p.part, index }) }
    const arc = (c: Vec, r: number, start: number, sweep: number): void => {
      out.push({ kind: 'a', c, r, from: Math.min(start, start + sweep), to: Math.max(start, start + sweep), part: p.part, index })
    }
    switch (p.kind) {
      case 'line': seg(p.from, p.to); break
      case 'polyline':
        for (let i = 0; i + 1 < p.points.length; i++) seg(p.points[i], p.points[i + 1])
        if (p.closed && p.points.length > 2) seg(p.points[p.points.length - 1], p.points[0])
        break
      case 'arc': arc(p.center, p.radius, p.start, p.sweep); break
      case 'circle': arc(p.center, p.radius, 0, 2 * Math.PI); break
      case 'path': {
        let cur = p.start
        for (const s of p.segments) {
          if (s.kind === 'line') { seg(cur, s.to); cur = s.to } else if (s.kind === 'cubic') { cur = s.to } else {
            const r = Math.hypot(cur.x - s.center.x, cur.y - s.center.y)
            const a0 = Math.atan2(cur.y - s.center.y, cur.x - s.center.x)
            arc(s.center, r, a0, s.sweep)
            cur = { x: s.center.x + r * Math.cos(a0 + s.sweep), y: s.center.y + r * Math.sin(a0 + s.sweep) }
          }
        }
        if (p.closed) seg(cur, p.start)
        break
      }
    }
  })
  return out
}

function fixedPieces (primitives: readonly Primitive[], wall: WallLines): Straight[] {
  let maxX = wall.W
  for (const p of pieces(primitives)) {
    if (p.kind === 's') maxX = Math.max(maxX, Math.abs(p.a.x), Math.abs(p.b.x))
    else maxX = Math.max(maxX, Math.abs(p.c.x) + p.r)
  }
  const far = maxX + 1
  const { W, L, R } = wall
  const start = wall.jambs?.start !== false
  const end = wall.jambs?.end !== false
  const out: Straight[] = []
  const f = (a: Vec, b: Vec): void => { out.push({ kind: 's', a, b, fixed: true, part: 'fixed', index: -1 }) }
  if (start) {
    f({ x: -far, y: L }, { x: -W, y: L })
    f({ x: -far, y: -R }, { x: -W, y: -R })
    if (L + R > 0) f({ x: -W, y: -R }, { x: -W, y: L })
  }
  if (end) {
    f({ x: W, y: L }, { x: far, y: L })
    f({ x: W, y: -R }, { x: far, y: -R })
    if (L + R > 0) f({ x: W, y: -R }, { x: W, y: L })
  }
  return out
}

/** Length of the part of q lying less than NEAR from p's line and projecting
 *  onto p. */
function sharedOnto (p: Straight, q: Straight): number {
  const dx = p.b.x - p.a.x
  const dy = p.b.y - p.a.y
  const lp = Math.hypot(dx, dy)
  const ex = q.b.x - q.a.x
  const ey = q.b.y - q.a.y
  const lq = Math.hypot(ex, ey)
  if (lp === 0 || lq === 0) return 0
  const ux = dx / lp
  const uy = dy / lp
  const sine = Math.abs(ux * ey - uy * ex) / lq
  if (Math.asin(Math.min(1, sine)) > ANGLE) return 0
  const off = (pt: Vec): number => (pt.x - p.a.x) * uy - (pt.y - p.a.y) * ux
  const along = (pt: Vec): number => (pt.x - p.a.x) * ux + (pt.y - p.a.y) * uy
  const s0 = off(q.a)
  const s1 = off(q.b)
  let t0 = 0
  let t1 = 1
  if (s1 === s0) {
    if (!(Math.abs(s0) < NEAR)) return 0
  } else {
    let ta = (-NEAR - s0) / (s1 - s0)
    let tb = (NEAR - s0) / (s1 - s0)
    if (ta > tb) [ta, tb] = [tb, ta]
    t0 = Math.max(0, ta)
    t1 = Math.min(1, tb)
    if (!(t1 > t0)) return 0
  }
  const pa = along({ x: q.a.x + ex * t0, y: q.a.y + ey * t0 })
  const pb = along({ x: q.a.x + ex * t1, y: q.a.y + ey * t1 })
  return Math.max(0, Math.min(lp, Math.max(pa, pb)) - Math.max(0, Math.min(pa, pb)))
}

function sharedArc (p: Round, q: Round): number {
  if (Math.hypot(p.c.x - q.c.x, p.c.y - q.c.y) >= NEAR || Math.abs(p.r - q.r) >= NEAR) return 0
  let best = 0
  for (let k = -3; k <= 3; k++) {
    const o = Math.min(p.to, q.to + 2 * Math.PI * k) - Math.max(p.from, q.from + 2 * Math.PI * k)
    best = Math.max(best, o)
  }
  return best * p.r
}

/** Every pair of coinciding pieces in a drawing. */
export function coincidences (primitives: readonly Primitive[], wall?: WallLines): Coincidence[] {
  const all: Piece[] = [...pieces(primitives), ...(wall === undefined ? [] : fixedPieces(primitives, wall))]
  const out: Coincidence[] = []
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]
      const b = all[j]
      if (a.kind === 's' && b.kind === 's') {
        if (a.fixed && b.fixed) continue
        if ((a.part === 'travel') !== (b.part === 'travel')) continue
        const shared = Math.max(sharedOnto(a, b), sharedOnto(b, a))
        if (shared >= SHARED) out.push({ a, b, shared })
      } else if (a.kind === 'a' && b.kind === 'a') {
        if ((a.part === 'travel') !== (b.part === 'travel')) continue
        const shared = sharedArc(a, b)
        if (shared >= SHARED) out.push({ a, b, shared })
      }
    }
  }
  return out
}

export function describeCoincidence (c: Coincidence): string {
  const d = (p: Piece): string => p.kind === 's'
    ? `${p.part}#${p.index} (${p.a.x.toFixed(4)}, ${p.a.y.toFixed(4)})–(${p.b.x.toFixed(4)}, ${p.b.y.toFixed(4)})`
    : `${p.part}#${p.index} arc about (${p.c.x.toFixed(4)}, ${p.c.y.toFixed(4)}) r ${p.r.toFixed(4)}`
  return `${d(c.a)} and ${d(c.b)} share ${c.shared.toFixed(5)} m`
}
