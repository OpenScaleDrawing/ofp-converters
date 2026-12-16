// Images (spec section 10): the picture stretched to exactly `width` by
// `height`, centred on `position` and turned by `rotation`. Placed by the
// placement rule and counter-flipped like text, so the picture's top row is
// at the top of the drawing at rotation 0. An image with no usable source is
// an empty frame of the same size, and the report says why.

import { rectangleCorners, boxOf } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import { imageSource } from '../images.ts'
import type { ModelElement } from '../model/model.ts'
import { orderKey } from '../order.ts'
import { el, placement, placementUnflipped } from '../svg.ts'
import { DrawContext, elementGroup, INK } from './context.ts'

const XLINK_NS = 'http://www.w3.org/1999/xlink'
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const isPoint = (v: unknown): v is readonly [number, number] => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'

export function drawImage (ctx: DrawContext, target: Target, me: ModelElement): void {
  const e = me.el
  const w = num(e.width)
  const h = num(e.height)
  if (!isPoint(e.position) || w === undefined || h === undefined) return
  const r = num(e.rotation) ?? 0
  const src = typeof e.src === 'string' ? e.src : ''
  const source = imageSource(src, ctx.assets)
  let node
  if (source.ok) {
    node = el('image', [
      ['transform', placementUnflipped(e.position, r)],
      ['x', -w / 2],
      ['y', -h / 2],
      ['width', w],
      ['height', h],
      ['preserveAspectRatio', 'none'],
      // xlink:href, which SVG 2 deprecates, is still read by every browser;
      // some desktop editors read nothing else.
      ['xmlns:xlink', XLINK_NS],
      ['xlink:href', source.href]
    ])
  } else {
    ctx.report(ctx.images, { row: 'image', id: me.id, message: `image drawn as an empty frame: ${source.reason}` })
    node = el('rect', [
      ['transform', placement(e.position, r)],
      ['x', -w / 2],
      ['y', -h / 2],
      ['width', w],
      ['height', h],
      ['fill', 'none'],
      ...ctx.stroke(undefined, INK)
    ])
  }
  ctx.add(target, orderKey('images', e, ctx.model.styleOn), elementGroup(me.id, [node]), boxOf(rectangleCorners(e.position, w, h, r)))
}
