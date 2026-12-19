// Shapes (spec section 7) and labels (section 8). Shapes are drawn in the
// flipped group's coordinates: polylines and polygons by their points; a
// whole ellipse as <ellipse>, placed and turned by the placement rule; an arc
// as path arcs whose ends come from section 7.1's formula; a curve as cubic
// Béziers (section 7.2).

import { add, cosDeg, normaliseAngle, rotateCw, sinDeg, type Vec2 } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import { shapeBox, type ModelElement } from '../model/model.ts'
import { orderKey, shapeIsClosed } from '../order.ts'
import { el, formatNumber, placement } from '../svg.ts'
import { DrawContext, elementGroup, INK, linesPath, ringsPath } from './context.ts'
import { polygonRings } from './polygons.ts'
import { textBlock } from './text.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const f = formatNumber
const pt = (p: Vec2): string => `${f(p[0])} ${f(p[1])}`

/** The point of an ellipse at OFP angle t (spec section 7.1): centre + [rx sin t, ry cos t], turned clockwise by `rotation`. */
export function ellipsePoint (centre: Vec2, rx: number, ry: number, rotation: number, t: number): Vec2 {
  return add(centre, rotateCw([rx * sinDeg(t), ry * cosDeg(t)], rotation))
}

/**
 * Path data for an open arc. OFP's sweep is clockwise-positive, which in the
 * flipped group (y up) is SVG's negative direction, so `sweep-flag` is 0 for
 * a positive sweep; OFP's clockwise `rotation` is an x-axis-rotation of
 * −rotation. A sweep of more than 180° is drawn as two equal arcs, so a full
 * turn draws and `large-arc` is always 0.
 */
export function arcPath (centre: Vec2, rx: number, ry: number, rotation: number, start: number, sweep: number): string {
  const s = Math.max(-360, Math.min(360, sweep))
  start = normaliseAngle(start)
  const pieces = Math.abs(s) > 180 ? 2 : 1
  const step = s / pieces
  let d = `M${pt(ellipsePoint(centre, rx, ry, rotation, start))}`
  for (let k = 1; k <= pieces; k++) {
    d += `A${f(rx)} ${f(ry)} ${f(-normaliseAngle(rotation))} 0 ${s > 0 ? 0 : 1} ${pt(ellipsePoint(centre, rx, ry, rotation, start + step * k))}`
  }
  return d
}

/** Path data for a curve: a cubic Bézier per pair of points, and a closing one if closed. */
export function curvePath (points: readonly Obj[], closed: boolean): string {
  const pts = points.filter(p => isPoint(p.at))
  if (pts.length === 0) return ''
  let d = `M${pt(pts[0].at as Vec2)}`
  const n = pts.length
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    const c1 = add(a.at as Vec2, isPoint(a.out) ? a.out : [0, 0])
    const c2 = add(b.at as Vec2, isPoint(b.in) ? b.in : [0, 0])
    d += `C${pt(c1)} ${pt(c2)} ${pt(b.at as Vec2)}`
  }
  return closed ? `${d}Z` : d
}

/** Draws a shape: its outline in its stroke, and a closed shape's fill. */
export function drawShape (ctx: DrawContext, target: Target, me: ModelElement): void {
  const s = me.el
  const style = ctx.style(me)
  const fill = shapeIsClosed(s) && typeof style?.fill === 'string' ? style.fill : 'none'
  const paint = [['fill', fill], ...ctx.stroke(style)] as const
  let node
  switch (s.kind) {
    case 'polyline': {
      const pts = Array.isArray(s.points) ? (s.points as unknown[]).filter(isPoint) : []
      if (pts.length >= 2) node = el('path', [['d', linesPath([pts])], ...paint])
      break
    }
    case 'polygon': {
      const rings = polygonRings(s)
      if (rings.length) node = el('path', [['d', ringsPath(rings)], ['fill-rule', 'evenodd'], ...paint])
      break
    }
    case 'ellipse': {
      if (!isPoint(s.center)) break
      const rx = num(s.radiusX) ?? 0
      const ry = num(s.radiusY) ?? 0
      const r = num(s.rotation) ?? 0
      const start = num(s.startAngle)
      const sweep = num(s.sweep)
      node = start !== undefined && sweep !== undefined
        ? el('path', [['d', arcPath(s.center, rx, ry, r, start, sweep)], ...paint])
        : el('ellipse', [['rx', rx], ['ry', ry], ['transform', placement(s.center, r)], ...paint])
      break
    }
    case 'curve': {
      const pts = Array.isArray(s.points) ? (s.points as unknown[]).filter(isObj) : []
      const d = curvePath(pts, s.closed === true)
      if (d !== '') node = el('path', [['d', d], ...paint])
      break
    }
  }
  ctx.add(target, orderKey('shapes', s, ctx.model.styleOn), elementGroup(me.id, node ? [node] : []), shapeBox(s))
}

/** Draws a label: its text block at its resolved position and rotation, in its fill colour or the default. */
export function drawLabel (ctx: DrawContext, target: Target, me: ModelElement): void {
  const placed = ctx.model.labelPlacement(me)
  const size = num(me.el.size)
  if (!placed || size === undefined || typeof me.el.text !== 'string') return
  const style = ctx.style(me)
  const t = textBlock(me.el.text, size, typeof style?.fill === 'string' ? style.fill : INK, placed.position, placed.rotation)
  if (!t) return
  ctx.add(target, orderKey('labels', me.el, ctx.model.styleOn), elementGroup(me.id, [t.node]), t.box)
}
