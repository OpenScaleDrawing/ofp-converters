// A staircase's segment outlines on plan, in level coordinates (spec section
// 17.1), as the renderer works them out itself: the outline drawn when the
// stair symbol cannot be drawn. A stair's box (layout extents, the centre a
// label attaches to) is the symbol's footprint, and these outlines only when
// there is none.

import { add, boxOf, cosDeg, direction, leftOf, rightOf, scale, sub, type Box, type Vec2 } from '../geometry.ts'
import { stairFootprint } from '../plan-symbols.ts'

type Obj = Record<string, unknown>

/** One segment's outline: four points, anticlockwise or clockwise as the stair turns; null for a segment that cannot be placed. */
export type SegmentOutline = readonly Vec2[] | null

const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))

/**
 * The outline of each segment, bottom to top. Each segment starts from the
 * previous one's top edge (for the first, the edge centred on `start`,
 * across `direction`): a flight or straight landing is a rectangle centred on
 * that edge's midpoint; a turn (a turning landing or a winder) joins the
 * inner corner, the entry edge's other end, the meeting point of the outer
 * lines, and the exit edge's outer end. An exit width outside the range the
 * spec allows is moved to the nearer limit.
 */
export function stairOutlines (stair: Obj): SegmentOutline[] {
  const segments = Array.isArray(stair.segments) ? stair.segments as unknown[] : []
  const stairWidth = num(stair.width)
  const start = stair.start
  const dir0 = num(stair.direction)
  if (!isPoint(start) || dir0 === undefined || stairWidth === undefined) return segments.map(() => null)
  const widthOf = (seg: Obj): number => num(seg.width) ?? stairWidth

  // The current edge: its left and right ends, facing the direction of travel.
  let d: Vec2 = direction(dir0)
  let angle = dir0
  const first = segments[0]
  const w0 = first !== null && typeof first === 'object' ? widthOf(first as Obj) : stairWidth
  let left: Vec2 = add(start, scale(leftOf(d), w0 / 2))
  let right: Vec2 = add(start, scale(rightOf(d), w0 / 2))

  const out: SegmentOutline[] = []
  for (const raw of segments) {
    if (raw === null || typeof raw !== 'object') { out.push(null); continue }
    const seg = raw as Obj
    const w = widthOf(seg)
    const turn = seg.turn === 'left' || seg.turn === 'right' ? seg.turn : undefined
    const isTurn = (seg.type === 'landing' && turn !== undefined) || (seg.type === 'winder' && turn !== undefined)
    if (!isTurn) {
      const length = num(seg.length)
      if (length === undefined || !(seg.type === 'flight' || seg.type === 'landing')) { out.push(null); continue }
      const mid: Vec2 = scale(add(left, right), 0.5)
      const bl = add(mid, scale(leftOf(d), w / 2))
      const br = add(mid, scale(rightOf(d), w / 2))
      const tl = add(bl, scale(d, length))
      const tr = add(br, scale(d, length))
      out.push([br, tr, tl, bl])
      left = tl
      right = tr
      continue
    }
    const a = num(seg.angle) ?? 90
    const entryWidth = Math.hypot(left[0] - right[0], left[1] - right[1])
    const cos = cosDeg(a)
    const lowest = entryWidth * cos
    const highest = cos <= 0 ? Infinity : entryWidth / cos
    const exitWidth = Math.min(Math.max(w, lowest), highest)
    const newAngle = turn === 'left' ? angle - a : angle + a
    const nd = direction(newAngle)
    const inner = turn === 'left' ? left : right
    const outer = turn === 'left' ? right : left
    const outerSide = turn === 'left' ? rightOf(nd) : leftOf(nd)
    const exitOuter = add(inner, scale(outerSide, exitWidth))
    const meet = intersect(outer, d, exitOuter, nd)
    out.push([inner, outer, meet, exitOuter])
    if (turn === 'left') { left = inner; right = exitOuter } else { right = inner; left = exitOuter }
    d = nd
    angle = newAngle
  }
  return out
}

/** Where the line through p along u meets the line through q along v (not parallel). */
function intersect (p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 {
  const den = u[0] * v[1] - u[1] * v[0]
  const pq = sub(q, p)
  const s = (pq[0] * v[1] - pq[1] * v[0]) / den
  return add(p, scale(u, s))
}

/** The box of a stair's footprint as drawn, in level coordinates: the symbol's outlines, or these when it draws none. */
export function stairBox (stair: Obj, styleOn: boolean): Box {
  const drawn = stairFootprint(stair, styleOn)
  return boxOf(drawn ? drawn.flat() : stairOutlines(stair).flatMap(o => o ?? []))
}
