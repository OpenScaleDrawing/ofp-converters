// The plan symbol library (@open-scale-drawing/plan-symbols), and what the
// renderer gives it. This is the only module that imports the library: the
// drawing modules and the model take its functions and types from here.
//
// The library draws each symbol in the element's own frame, y up, in metres,
// and never places anything: an opening in its gap frame (origin at the gap's
// centre on the wall's reference line, +x along the wall from its start, +y
// to the wall's left), a staircase in its stair frame (origin at `start`, +y
// up the first segment), an item in its rectangle (origin at its centre, x
// across, the back at +y), a compass and a scale bar about their centres,
// north and the bar's direction already drawn in. The renderer places every
// drawing.

import {
  drawOfpCompass, drawOfpItem, drawOfpOpening, drawOfpScaleBar, drawOfpStair,
  type Note, type OfpCompassInput, type OfpItemInput, type OfpOpeningInput, type OfpScaleBarInput,
  type OfpStairInput, type OfpStairSegment, type PartName,
  type PathSegment, type Primitive, type ShapePrimitive, type StairDrawing, type SymbolDrawing, type SymbolPaint,
  type TextPrimitive
} from '@open-scale-drawing/plan-symbols'
import { BACKGROUND, INK } from './draw/context.ts'
import { add, rotateCw, type Vec2 } from './geometry.ts'
import { MAX_RISERS_PER_FLIGHT } from './read/limits.ts'
import { FIXED_HAIRLINE } from './svg.ts'

export { drawOfpCompass, drawOfpItem, drawOfpOpening, drawOfpScaleBar, drawOfpStair }
export type {
  Note, OfpCompassInput, OfpItemInput, OfpOpeningInput, OfpScaleBarInput, OfpStairInput, PartName, PathSegment, Primitive, ShapePrimitive, StairDrawing,
  SymbolDrawing, SymbolPaint, TextPrimitive
}

type Obj = Record<string, unknown>

const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))

/** Parts drawn over the wall fill beside an opening's gap: written between the wall's fill and its outline. */
export const IN_WALL_PARTS: ReadonlySet<PartName> = new Set<PartName>(['leafInWall', 'slideArrowInWall', 'paneInWall'])

/** The line width passed to the library when the element's style gives none, in metres: the fixed hairline's. */
export const SYMBOL_LINE_WIDTH = FIXED_HAIRLINE

const DASH_NAMES = new Set(['solid', 'dotted', 'dashed', 'longDash', 'dashDot', 'dashDotDot', 'sparseDotted', 'longDashShortDash'])

/** An element's style, or undefined with styling off or none given. */
export const styleOf = (el: Obj, styleOn: boolean): Obj | undefined => styleOn && isObj(el.style) ? el.style : undefined

/** The width an element's style gives its lines, in metres, if any. */
export const styleWidth = (style: Obj | undefined): number | undefined =>
  typeof style?.width === 'number' && Number.isFinite(style.width) && style.width > 0 ? style.width : undefined

/**
 * The library's paint from an element's style: its stroke (ink by default),
 * its fill for filled parts (its stroke by default), the page's background,
 * its width (SYMBOL_LINE_WIDTH by default) and dash; `inWall` when given.
 */
export function paintFromStyle (style: Obj | undefined, inWall?: string): SymbolPaint {
  const stroke = typeof style?.stroke === 'string' ? style.stroke : INK
  return {
    stroke,
    fill: typeof style?.fill === 'string' ? style.fill : stroke,
    background: BACKGROUND,
    width: styleWidth(style) ?? SYMBOL_LINE_WIDTH,
    ...(typeof style?.dash === 'string' && DASH_NAMES.has(style.dash) ? { dash: style.dash as SymbolPaint['dash'] } : {}),
    ...(inWall !== undefined ? { inWall } : {})
  }
}

/** Whether the library failed on a drawing: it is then empty, and the caller falls back to the renderer's own drawing or outlines. */
export const failed = (d: SymbolDrawing): boolean => d.notes.some(n => n.code === 'internal-error')

/** A staircase's input for the library, with each flight's risers capped, and the segments whose risers were. */
export function stairInput (stair: Obj): { input: OfpStairInput, capped: number[] } {
  const capped: number[] = []
  const segments = (Array.isArray(stair.segments) ? stair.segments as unknown[] : []).map((s, i) => {
    if (s === null || typeof s !== 'object') return s as OfpStairSegment
    const seg = s as Obj
    const risers = num(seg.risers)
    if (risers !== undefined && risers > MAX_RISERS_PER_FLIGHT) {
      capped.push(i)
      return { ...seg, risers: MAX_RISERS_PER_FLIGHT } as unknown as OfpStairSegment
    }
    return seg as unknown as OfpStairSegment
  })
  return { input: { width: stair.width as number, segments }, capped }
}

const stairCache = new WeakMap<Obj, { styleOn: boolean, drawing: StairDrawing }>()

/**
 * A staircase's drawing, painted from its style, in the stair frame. Cached
 * on the element: its footprint is wanted for the layout and for labels
 * before it is drawn, and a staircase is drawn once.
 */
export function stairDrawing (stair: Obj, styleOn: boolean): StairDrawing {
  const cached = stairCache.get(stair)
  if (cached && cached.styleOn === styleOn) return cached.drawing
  const drawing = drawOfpStair(stairInput(stair).input, paintFromStyle(styleOf(stair, styleOn)))
  stairCache.set(stair, { styleOn, drawing })
  return drawing
}

/**
 * A staircase's footprint as the library draws it: each drawn segment's
 * outline placed at `start` and turned by `direction`, in level coordinates.
 * Undefined when the library draws none (an unusable stair, or a failure),
 * so the caller falls back to the renderer's own outlines.
 */
export function stairFootprint (stair: Obj, styleOn: boolean): Vec2[][] | undefined {
  const start = stair.start
  const direction = num(stair.direction)
  if (!isPoint(start) || direction === undefined) return undefined
  const d = stairDrawing(stair, styleOn)
  if (failed(d)) return undefined
  const outlines = d.outlines.filter((o): o is NonNullable<typeof o> => o !== null)
  if (outlines.length === 0) return undefined
  return outlines.map(o => o.map(p => add(start, rotateCw([p.x, p.y], direction))))
}
