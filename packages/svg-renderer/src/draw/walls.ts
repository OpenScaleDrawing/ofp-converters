// Walls and separators on one plan. A wall is its polygon rings from
// plan-geometry, filled, with a stroke along every edge piece that is not
// shared with a filled wall drawn in this view: so joined walls read as one
// solid, and free ends, gap jambs and a hidden neighbour's mitre are
// outlined. An open wall, or one whose style gives a stroke and no fill, is
// outlined only. A separator is a light dashed line, cut where it runs over
// a drawn wall.

import type { Ring, WallGeometry } from '@open-scale-drawing/plan-geometry'
import { boxOf, emptyBox, isEmpty, pointInOrOnRing, sub, type Box, type Vec2 } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import type { Model, ModelElement, Plan } from '../model/model.ts'
import { orderKey } from '../order.ts'
import { el } from '../svg.ts'
import { boxOfAll, DrawContext, elementGroup, linesPath, PASS, ringsPath, SEPARATOR_STROKE, WALL_FILL } from './context.ts'

/** The exposed edges of a ring as polylines: consecutive pieces not shared with a filled wall, joined. */
export function exposedRuns (ring: Ring): { runs: Vec2[][], closed: boolean } {
  const edges = ring.edges
  if (edges.length > 0 && edges.every(e => e.sharedWith === null)) {
    return { runs: [edges.map(e => e.from)], closed: true }
  }
  const runs: Vec2[][] = []
  let cur: Vec2[] | undefined
  for (const e of edges) {
    if (e.sharedWith !== null) { cur = undefined; continue }
    if (!cur) { cur = [e.from]; runs.push(cur) }
    cur.push(e.to)
  }
  // A run ending where the ring starts carries on into the first run.
  if (runs.length > 1 && edges[0].sharedWith === null && edges[edges.length - 1].sharedWith === null) {
    const last = runs.pop()!
    runs[0] = [...last, ...runs[0].slice(1)]
  }
  return { runs, closed: false }
}

/**
 * Draws one wall's geometry on a plan: its fill, and its outline in a
 * second group written after every wall's fill in the band, so no fill
 * covers a neighbour's outline at a mitre. Solid outline runs end in square
 * caps, so where two walls' runs meet at a right-angled corner the corner
 * square is covered; dashed runs end in butt caps, so dashes keep their length.
 */
export function drawWall (ctx: DrawContext, target: Target, me: ModelElement, g: WallGeometry): void {
  if (g.status === 'dropped') return
  const style = ctx.style(me)
  const key = orderKey('walls', me.el, ctx.model.styleOn)
  if (g.status === 'line') {
    const node = el('path', [['d', linesPath(g.lines.map(l => [l[0], l[1]]))], ['fill', 'none'], ...ctx.stroke(style)])
    ctx.add(target, key, elementGroup(me.id, [node]), boxOfAll(g.lines))
    return
  }
  if (g.rings.length === 0) return
  const box = boxOfAll(g.rings.map(r => r.points))
  if (ctx.model.wallFilled(me)) {
    const fill = typeof style?.fill === 'string' ? style.fill : WALL_FILL
    ctx.add(target, key, elementGroup(me.id, [el('path', [['d', ringsPath(g.rings.map(r => r.points))], ['fill', fill]])]), box, PASS.fill)
  }
  const closed: Vec2[][] = []
  const open: Vec2[][] = []
  for (const r of g.rings) {
    const { runs, closed: whole } = exposedRuns(r)
    ;(whole ? closed : open).push(...runs)
  }
  const d = ringsPath(closed) + linesPath(open)
  if (d === '') return
  const strokeAttrs = ctx.stroke(style)
  // Square caps would lengthen every dash of a dashed outline, so they are
  // used only for solid strokes.
  const dashed = strokeAttrs.some(([name, value]) => name === 'stroke-dasharray' && value !== undefined)
  const outline = el('path', [['d', d], ['fill', 'none'], ['stroke-linejoin', 'miter'], ['stroke-linecap', dashed ? 'butt' : 'square'], ...strokeAttrs])
  ctx.add(target, key, elementGroup(me.id, [outline], [['data-ofp-part', 'outline']]), box, PASS.outline)
}

/** The parameters along a→b at which it crosses a ring's edges. */
function crossings (a: Vec2, b: Vec2, ring: readonly Vec2[], into: number[]): void {
  const d = sub(b, a)
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    const e = sub(q, p)
    const den = d[0] * e[1] - d[1] * e[0]
    if (Math.abs(den) < 1e-15) continue
    const ap = sub(p, a)
    const t = (ap[0] * e[1] - ap[1] * e[0]) / den
    const u = (ap[0] * d[1] - ap[1] * d[0]) / den
    if (t > 0 && t < 1 && u >= -1e-12 && u <= 1 + 1e-12) into.push(t)
  }
}

/** The pieces of a→b outside every ring (a piece along a ring's edge counts as inside). */
export function clipOutside (a: Vec2, b: Vec2, rings: ReadonlyArray<readonly Vec2[]>): Array<[Vec2, Vec2]> {
  const segBox = boxOf([a, b])
  const near = rings.filter(r => {
    const rb = boxOf(r)
    return !isEmpty(rb) && rb.minX <= segBox.maxX && segBox.minX <= rb.maxX && rb.minY <= segBox.maxY && segBox.minY <= rb.maxY
  })
  const ts = [0, 1]
  for (const r of near) crossings(a, b, r, ts)
  ts.sort((x, y) => x - y)
  const at = (t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  const out: Array<[Vec2, Vec2]> = []
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i]
    const t1 = ts[i + 1]
    if (t1 - t0 < 1e-12) continue
    const mid = at((t0 + t1) / 2)
    if (near.some(r => pointInOrOnRing(mid, r))) continue
    out.push([at(t0), at(t1)])
  }
  // Join pieces that meet.
  const joined: Array<[Vec2, Vec2]> = []
  for (const s of out) {
    const prev = joined[joined.length - 1]
    if (prev && prev[1][0] === s[0][0] && prev[1][1] === s[0][1]) prev[1] = s[1]
    else joined.push([s[0], s[1]])
  }
  return joined
}

/** The rings of the walls drawn on a plan, for clipping separators. */
export function drawnWallRings (model: Model, plan: Plan): Vec2[][] {
  const rings: Vec2[][] = []
  for (const w of plan.geometry.walls) {
    if (!model.visible(w.id)) continue
    for (const r of w.rings) rings.push([...r.points])
  }
  return rings
}

/** Draws a separator on a plan, clipped at the wall polygons drawn there. */
export function drawSeparator (ctx: DrawContext, target: Target, me: ModelElement, wallRings: ReadonlyArray<readonly Vec2[]>): void {
  const a = me.el.start as Vec2
  const b = me.el.end as Vec2
  const pieces = clipOutside(a, b, wallRings)
  const style = ctx.style(me)
  const node = elementGroup(me.id, pieces.length === 0
    ? []
    : [el('path', [['d', linesPath(pieces)], ['fill', 'none'], ...ctx.stroke(style, SEPARATOR_STROKE, 'dashed')])])
  ctx.add(target, orderKey('separators', me.el, ctx.model.styleOn), node, pieces.length ? boxOfAll(pieces) : emptyBox())
}
