// The symbols for openings, stairs and items. Until the plan-symbols
// library is wired in, each is drawn by a fallback, and each fallback is
// reported: an opening as a closed leaf across its gap with no movement
// mark; a stair as its segment outlines; an item as a rectangle, labelled.

import { add, boxOf, rectangleCorners, rotateCw, type Vec2 } from './geometry.ts'
import type { Target } from './drawing.ts'
import type { ModelElement } from './model/model.ts'
import { stairOutlines } from './model/stair-outline.ts'
import { addedTextKey, orderKey } from './order.ts'
import { el, placement } from './svg.ts'
import { boxOfAll, DrawContext, elementGroup, INK, PAPER, ringsPath } from './draw/context.ts'
import { ITEM_LABEL_SIZE, textBlock, typeWords } from './draw/text.ts'

const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined

/** A closed leaf's thickness, in metres, where the wall is at least that thick. */
export const LEAF_THICKNESS = 0.04

/**
 * An opening's fallback: a closed leaf spanning its gap, centred between the
 * wall's faces, with no movement mark. A doorway has no leaf, so it is drawn
 * as its gap alone.
 */
export function drawOpeningFallback (ctx: DrawContext, target: Target, me: ModelElement): void {
  const model = ctx.model
  const placed = model.openingPlacement(me)
  const wall = model.hostWall(me)
  if (!placed || !wall) return
  const w = num(me.el.width) ?? 0
  const lw = num(wall.leftWidth) ?? 0
  const rw = num(wall.rightWidth) ?? 0
  const t = Math.min(LEAF_THICKNESS, lw + rw)
  const yc = (lw - rw) / 2
  const children = []
  // In the symbol's frame x runs along the wall from start to end and y to the wall's left.
  const local: Vec2[] = [[-w / 2, yc - t / 2], [w / 2, yc - t / 2], [w / 2, yc + t / 2], [-w / 2, yc + t / 2]]
  if (me.el.kind !== 'doorway' && w > 0) {
    children.push(el('path', [
      ['d', t > 0 ? ringsPath([local]) : ringsPath([[local[0], local[1]]])],
      ['transform', placement(placed.position, placed.rotation)],
      ['fill', t > 0 ? PAPER : 'none'],
      ...ctx.stroke(ctx.style(me))
    ]))
  }
  ctx.add(target, orderKey('openings', me.el, model.styleOn), elementGroup(me.id, children),
    boxOf(local.map(p => add(placed.position, rotateCw(p, placed.rotation)))))
  const kind = typeof me.el.kind === 'string' ? me.el.kind : 'opening'
  ctx.report(ctx.notDrawn, {
    row: 'fallback',
    id: me.id,
    message: kind === 'doorway'
      ? 'drawn as its gap in the wall; opening symbols are not drawn by this version'
      : `drawn as a closed leaf across its gap, with no movement mark; ${kind} symbols are not drawn by this version`
  })
}

/** A staircase's fallback: each segment's outline, reported. */
export function drawStairFallback (ctx: DrawContext, target: Target, me: ModelElement): void {
  const outlines = stairOutlines(me.el).filter((o): o is readonly Vec2[] => o !== null)
  const children = outlines.length ? [el('path', [['d', ringsPath(outlines)], ['fill', 'none'], ...ctx.stroke(ctx.style(me))])] : []
  ctx.add(target, orderKey('stairs', me.el, ctx.model.styleOn), elementGroup(me.id, children), boxOfAll(outlines))
  ctx.report(ctx.notDrawn, {
    row: 'fallback',
    id: me.id,
    message: 'drawn as the outlines of its flights and landings; stair symbols are not drawn by this version'
  })
}

/**
 * An item as a rectangle of its width and depth, placed and turned as the
 * item is, and labelled: with its name, or its type in words. The label is
 * not turned with the item.
 */
export function drawItem (ctx: DrawContext, target: Target, me: ModelElement): boolean {
  const placed = ctx.model.itemPlacement(me)
  if (!placed) return false
  const w = num(me.el.width) ?? 0
  const d = num(me.el.depth) ?? 0
  const style = ctx.style(me)
  const rect = el('rect', [
    ['x', -w / 2], ['y', -d / 2], ['width', w], ['height', d],
    ['transform', placement(placed.position, placed.rotation)],
    ['fill', typeof style?.fill === 'string' ? style.fill : 'none'],
    ...ctx.stroke(style)
  ])
  ctx.add(target, orderKey('items', me.el, ctx.model.styleOn), elementGroup(me.id, [rect]),
    boxOf(rectangleCorners(placed.position, w, d, placed.rotation)))
  const name = typeof me.el.name === 'string' ? me.el.name : typeof me.el.type === 'string' ? typeWords(me.el.type) : ''
  const t = textBlock(name, ITEM_LABEL_SIZE, INK, placed.position, 0)
  if (t) ctx.add(target, addedTextKey(me.id), elementGroup(me.id, [t.node], [['data-ofp-text', 'label']]), t.box)
  return true
}
