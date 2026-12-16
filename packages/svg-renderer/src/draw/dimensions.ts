// Dimensions (spec section 9). The measured points are `from` and `to`, or
// for an attached dimension the measured line's ends (the joined face from
// plan-geometry, or the reference line). The dimension line is the measured
// line moved `offset` to its left, so a face's offset counts from the face.
// Extension lines run from the measured points a little past the dimension
// line; each end has an oblique tick; the figure sits above the line at its
// middle, turned to read from below or from the right, never upside down.

import { add, addPoint, angleOf, boxOf, len, leftOf, scale, sub, type Box, type Vec2 } from '../geometry.ts'
import type { Target } from '../drawing.ts'
import type { ModelElement } from '../model/model.ts'
import { orderKey } from '../order.ts'
import { el } from '../svg.ts'
import { displayUnit, formatLength } from '../units.ts'
import { DrawContext, elementGroup, INK, linesPath } from './context.ts'
import { textBlock } from './text.ts'

/** The figure's height, in metres. */
export const DIMENSION_TEXT_SIZE = 0.1
/** The gap between the dimension line and the bottom of the figure, in metres. */
export const FIGURE_GAP = 0.03
/** How far an extension line runs past the dimension line, in metres. */
export const EXTENSION_OVERSHOOT = 0.05
/** Half the length of a tick, in metres. */
export const TICK_HALF = 0.05
/** A measured length shorter than this is not drawn. */
const MIN_LENGTH = 1e-6

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Everything a dimension draws, in its level's coordinates. */
export interface DimensionGeometry {
  /** The measured length, in metres. */
  length: number
  /** The dimension line, from the end over `from` to the end over `to`. */
  line: readonly [Vec2, Vec2]
  /** The extension lines, from each measured point to just past the line; none with a zero offset. */
  extensions: ReadonlyArray<readonly [Vec2, Vec2]>
  /** The two ticks. */
  ticks: ReadonlyArray<readonly [Vec2, Vec2]>
  /** Where the figure is centred, and its OFP rotation. */
  figureAt: Vec2
  figureRotation: number
}

/**
 * A dimension's drawing from its measured points and offset (positive to the
 * left of `from` → `to`); undefined when the points coincide.
 */
export function dimensionGeometry (from: Vec2, to: Vec2, offset: number): DimensionGeometry | undefined {
  const d = sub(to, from)
  const length = len(d)
  if (!(length >= MIN_LENGTH)) return undefined
  const u = scale(d, 1 / length)
  const n = leftOf(u)
  const a = add(from, scale(n, offset))
  const b = add(to, scale(n, offset))
  const extensions: Array<readonly [Vec2, Vec2]> = []
  if (Math.abs(offset) >= MIN_LENGTH) {
    const past = scale(n, Math.sign(offset) * EXTENSION_OVERSHOOT)
    extensions.push([from, add(a, past)], [to, add(b, past)])
  }
  // The tick runs at 45° to the line, rising to the line's left.
  const t = scale(add(u, n), TICK_HALF / Math.SQRT2)
  const ticks = [a, b].map(p => [sub(p, t), add(p, t)] as const)
  // The figure reads left to right, or upwards on a vertical line.
  const reads = u[0] > 1e-9 || (Math.abs(u[0]) <= 1e-9 && u[1] > 0) ? u : scale(u, -1)
  const up = leftOf(reads)
  const mid = scale(add(a, b), 0.5)
  const figureAt = add(mid, scale(up, FIGURE_GAP + DIMENSION_TEXT_SIZE / 2))
  const r = angleOf(reads) - 90
  return { length, line: [a, b], extensions, ticks, figureAt, figureRotation: r === -0 ? 0 : r }
}

/** Draws a dimension, or reports why it is not drawn. */
export function drawDimension (ctx: DrawContext, target: Target, me: ModelElement): void {
  const ends = ctx.model.dimensionEnds(me)
  if (!ends) {
    const of = isObj(me.el.of) ? me.el.of : undefined
    const what = of && (of.edge === 'left' || of.edge === 'right')
      ? `its wall's ${of.edge} face has no extent, so there is nothing to measure`
      : 'it has nothing to measure'
    ctx.report(ctx.notDrawn, { row: 'not-drawn', id: me.id, message: `dimension not drawn: ${what}` })
    return
  }
  const offset = typeof me.el.offset === 'number' && Number.isFinite(me.el.offset) ? me.el.offset : 0
  const g = dimensionGeometry(ends[0], ends[1], offset)
  if (!g) {
    ctx.report(ctx.notDrawn, { row: 'not-drawn', id: me.id, message: 'dimension not drawn: its two ends are the same point' })
    return
  }
  const style = ctx.style(me)
  const colour = typeof style?.stroke === 'string' ? style.stroke : INK
  const lines = [g.line, ...g.extensions, ...g.ticks].map(([p, q]) => [p, q])
  const children = [el('path', [['d', linesPath(lines)], ['fill', 'none'], ...ctx.stroke(style)])]
  const box: Box = boxOf(lines.flat())
  const figure = textBlock(formatLength(g.length, displayUnit(undefined, ctx.model.doc.displayUnits)), DIMENSION_TEXT_SIZE, colour, g.figureAt, g.figureRotation)
  if (figure) {
    children.push(figure.node)
    addPoint(box, [figure.box.minX, figure.box.minY])
    addPoint(box, [figure.box.maxX, figure.box.maxY])
  }
  ctx.add(target, orderKey('dimensions', me.el, ctx.model.styleOn), elementGroup(me.id, children), box)
}
