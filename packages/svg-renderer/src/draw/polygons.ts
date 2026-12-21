// Rooms, areas, floor openings and worktops. Areas, floor openings and
// worktops are outlines, filled only by their style, and an area shows its name
// inside its outline; a room is its name (or use) at its point, and a fill only
// when its style gives one and it has a derived polygon to fill.

import { boxCentre, type Vec2 } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import type { ModelElement } from '../model/model.ts'
import { addedTextKey, orderKey } from '../order.ts'
import { el } from '../svg.ts'
import { boxOfAll, DrawContext, elementGroup, INK, ringsPath } from './context.ts'
import { PLACE_NAME_SIZE, textBlock, typeWords } from './text.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'

/** A polygon's rings, outer first: its outer ring and holes with at least three points. */
export function polygonRings (poly: unknown): Vec2[][] {
  if (!isObj(poly) || !Array.isArray(poly.outer)) return []
  const rings = [poly.outer, ...(Array.isArray(poly.holes) ? poly.holes : [])]
  return rings.filter(Array.isArray).map(r => (r as unknown[]).filter(isPoint)).filter(r => r.length >= 3)
}

/** The outline of an area, floor opening or worktop: drawn, holes included, filled only by its style. */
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

/** An area: its outline, and its name, if it has one, inside it in the labels band. */
export function drawArea (ctx: DrawContext, target: Target, me: ModelElement): void {
  drawOutlined(ctx, target, me)
  const rings = polygonRings(me.el.polygon)
  if (rings.length === 0 || typeof me.el.name !== 'string') return
  drawName(ctx, target, me, me.el.name, namePoint(rings))
}

/**
 * Where an area's name goes: the centre of its box, or, where that is outside
 * the outline or in a hole, the middle of the widest stretch of the area level
 * with it.
 */
function namePoint (rings: Vec2[][]): Vec2 {
  const [x, y] = boxCentre(boxOfAll(rings))
  const crossings = rings.flatMap(ring => ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length]
    return (a[1] > y) === (b[1] > y) ? [] : [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])]
  })).sort((p, q) => p - q)
  let widest: [number, number] | undefined
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const [from, to] = [crossings[i], crossings[i + 1]]
    if (from < x && x < to) return [x, y]
    if (!widest || to - from > widest[1] - widest[0]) widest = [from, to]
  }
  return widest ? [(widest[0] + widest[1]) / 2, y] : [x, y]
}

/** A room's or area's name, centred on a point. */
function drawName (ctx: DrawContext, target: Target, me: ModelElement, name: string, at: Vec2): void {
  const t = textBlock(name, PLACE_NAME_SIZE, INK, at, 0)
  if (t) ctx.add(target, addedTextKey(me.id), elementGroup(me.id, [t.node], [['data-ofp-text', 'name']]), t.box)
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
  drawName(ctx, target, me, name, me.el.point)
}
