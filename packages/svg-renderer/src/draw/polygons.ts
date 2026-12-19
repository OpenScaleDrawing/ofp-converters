// Rooms, areas, floor openings and worktops. Areas, floor openings and
// worktops are outlines, filled only by their style; a room is its name (or
// use) at its point, and a fill only when its style gives one and it has a
// derived polygon to fill.

import type { Vec2 } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import type { ModelElement } from '../model/model.ts'
import { addedTextKey, orderKey } from '../order.ts'
import { el } from '../svg.ts'
import { boxOfAll, DrawContext, elementGroup, INK, ringsPath } from './context.ts'
import { ROOM_NAME_SIZE, textBlock, typeWords } from './text.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'

/** A polygon's rings, outer first: its outer ring and holes with at least three points. */
export function polygonRings (poly: unknown): Vec2[][] {
  if (!isObj(poly) || !Array.isArray(poly.outer)) return []
  const rings = [poly.outer, ...(Array.isArray(poly.holes) ? poly.holes : [])]
  return rings.filter(Array.isArray).map(r => (r as unknown[]).filter(isPoint)).filter(r => r.length >= 3)
}

/** An area, floor opening or worktop: its outline, holes included, filled only by its style. */
export function drawOutlined (ctx: DrawContext, target: Target, me: ModelElement): void {
  const rings = polygonRings(me.el.polygon)
  if (rings.length === 0) return
  const style = ctx.style(me)
  const node = elementGroup(me.id, [el('path', [
    ['d', ringsPath(rings)],
    ['fill', typeof style?.fill === 'string' ? style.fill : 'none'],
    ['fill-rule', 'evenodd'],
    ...ctx.stroke(style)
  ])])
  ctx.add(target, orderKey(me.list, me.el, ctx.model.styleOn), node, boxOfAll(rings))
}

/** A room: its fill if styled, and its name (or use) at its point in the labels band. */
export function drawRoom (ctx: DrawContext, target: Target, me: ModelElement): void {
  const style = ctx.style(me)
  const derived = isObj(me.el.derived) ? me.el.derived : {}
  const rings = polygonRings(derived.polygon)
  if (typeof style?.fill === 'string' && rings.length > 0) {
    const node = elementGroup(me.id, [el('path', [['d', ringsPath(rings)], ['fill', style.fill], ['fill-rule', 'evenodd']])])
    ctx.add(target, orderKey('rooms', me.el, ctx.model.styleOn), node, boxOfAll(rings))
  }
  const name = typeof me.el.name === 'string' ? me.el.name : typeof me.el.use === 'string' ? typeWords(me.el.use) : undefined
  if (name === undefined || !isPoint(me.el.point)) return
  const t = textBlock(name, ROOM_NAME_SIZE, INK, me.el.point, 0)
  if (t) ctx.add(target, addedTextKey(me.id), elementGroup(me.id, [t.node], [['data-ofp-text', 'name']]), t.box)
}
