// The symbols for openings, stairs and items. Openings and stairs are drawn
// by the plan symbol library (through plan-symbols.ts), placed here: an
// opening in its gap frame as plan-geometry cut it, a staircase at its
// `start`, turned by its `direction`. What the library notes is reported
// against the element. Where the library fails, a fallback draws the element
// and the fault is reported: an opening as a closed leaf across its gap with
// no movement mark, a stair as its segment outlines. Items are rectangles,
// labelled, until the library draws item symbols.

import type { GapFrame, PlanGeometry } from '@open-scale-drawing/plan-geometry'
import { add, angleOf, boxOf, emptyBox, normaliseAngle, rectangleCorners, rotateCw, type Box, type Vec2 } from './geometry.ts'
import type { Target } from './drawing.ts'
import { openingCentre, openingHeights, type LevelInfo, type ModelElement, type Placed } from './model/model.ts'
import { stairOutlines } from './model/stair-outline.ts'
import { addedTextKey, orderKey } from './order.ts'
import {
  drawOfpOpening, failed, IN_WALL_PARTS, paintFromStyle, stairDrawing, stairInput, styleWidth,
  type Note, type OfpOpeningInput, type Primitive, type SymbolDrawing
} from './plan-symbols.ts'
import { MAX_DOOR_LEAVES, MAX_RISERS_PER_FLIGHT } from './read/limits.ts'
import type { ReportEntry } from './report.ts'
import { el, placement } from './svg.ts'
import { boxOfAll, DrawContext, elementGroup, INK, PAPER, PASS, ringsPath, WALL_FILL } from './draw/context.ts'
import { symbolGroup, type SymbolStrokes } from './draw/symbols-svg.ts'
import { ITEM_LABEL_SIZE, textBlock, typeWords } from './draw/text.ts'

const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined

/** A closed leaf's thickness, in metres, where the wall is at least that thick. */
export const LEAF_THICKNESS = 0.04

/** How close two gaps' ends, or a gap's end and its wall's, count as touching, in metres. */
const TOUCHING = 1e-9

// ---- where each opening is ----

/** An opening's gap on one plan: its frame, and whether a jamb is drawn at each side. */
export interface PlacedGap {
  readonly frame: GapFrame
  readonly jambs: { readonly start: boolean, readonly end: boolean }
}

/**
 * Each gap on a plan, by opening id, with its jambs. A side has no jamb
 * where the wall's cut runs on past it: where another gap in the same wall
 * overlaps or touches it (plan-geometry cuts the two as one), or where the
 * gap reaches a free end of the wall's line, one joined to no other wall
 * drawn on the plan. At a joined end the next wall's end stands there, outlined, as a
 * jamb. Measured along the wall from its start, as the gaps were given to
 * plan-geometry.
 */
export function placedGaps (
  geometry: PlanGeometry, lookup: (id: string) => ModelElement | undefined, shown: (id: string) => boolean
): Map<string, PlacedGap> {
  // Each wall end joined to another wall drawn on this plan, by either wall's connection, as "id start" or "id end".
  const onPlan = new Set(geometry.walls.map(w => w.id).filter(shown))
  const joined = new Set<string>()
  for (const id of onPlan) {
    const connections = lookup(id)?.el.connections
    for (const c of Array.isArray(connections) ? connections as Array<Record<string, unknown>> : []) {
      if (typeof c.to !== 'string' || c.to === id || !onPlan.has(c.to)) continue
      joined.add(`${id} ${String(c.at)}`)
      if (c.toEnd === 'start' || c.toEnd === 'end') joined.add(`${c.to} ${c.toEnd}`)
    }
  }
  interface Span { frame: GapFrame, lo: number, hi: number, length: number }
  const byWall = new Map<string, Span[]>()
  for (const frame of geometry.gaps) {
    const opening = lookup(frame.id)
    const wall = lookup(frame.wall)
    if (!opening || !wall) continue
    const width = num(opening.el.width) ?? 0
    const t = openingCentre(opening.el, wall.el).fromStart
    const s = wall.el.start as Vec2
    const e = wall.el.end as Vec2
    const span = { frame, lo: t - width / 2, hi: t + width / 2, length: Math.hypot(e[0] - s[0], e[1] - s[1]) }
    const list = byWall.get(frame.wall)
    if (list) list.push(span)
    else byWall.set(frame.wall, [span])
  }
  const out = new Map<string, PlacedGap>()
  for (const spans of byWall.values()) {
    for (const g of spans) {
      const others = spans.filter(o => o !== g)
      const wall = g.frame.wall
      const start = (g.lo > TOUCHING || joined.has(`${wall} start`)) && !others.some(o => o.lo < g.lo - TOUCHING && o.hi >= g.lo - TOUCHING)
      const end = (g.hi < g.length - TOUCHING || joined.has(`${wall} end`)) && !others.some(o => o.hi > g.hi + TOUCHING && o.lo <= g.hi + TOUCHING)
      out.set(g.frame.id, { frame: g.frame, jambs: { start, end } })
    }
  }
  return out
}

/**
 * Whether a `#rrggbb` colour is light: relative luminance over 0.18, where
 * black and white lines on it have about equal contrast, so ink shows better.
 */
export function isLight (colour: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour)
  if (!m) return false
  const [r, g, b] = m.slice(1).map(h => {
    const c = parseInt(h, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18
}

/** Where an opening's symbol is placed: at its gap's centre, x along the wall from its start, y to its left. */
export function gapPlacement (frame: GapFrame): Placed {
  return { position: frame.centre, rotation: normaliseAngle(angleOf(frame.direction) - 90) }
}

// ---- paint and report ----

/** How a symbol's strokes are written: scaling, when its style gives a width; otherwise as the renderer's hairline. */
function strokesFor (ctx: DrawContext, me: ModelElement): SymbolStrokes {
  return styleWidth(ctx.style(me)) !== undefined ? { scaling: true } : { scaling: false, hairline: ctx.hairline }
}

/** Reports what the library noted about an element: a cap under limits, a failure as a fault, the rest as repairs. */
function reportNotes (ctx: DrawContext, me: ModelElement, notes: readonly Note[]): void {
  for (const n of notes) {
    const entry: ReportEntry = { row: 'symbol', id: me.id, message: `${me.list}/${me.id}: ${n.message}` }
    if (n.code === 'count-capped') ctx.report(ctx.limits, { ...entry, row: 'limit' })
    else if (n.code === 'internal-error' || n.code === 'non-finite-output') ctx.report(ctx.faults, { ...entry, row: 'renderer-bug' })
    else ctx.report(ctx.repaired, entry)
  }
}

/** A drawing's box, placed: the turned corners of its box in its own frame. */
function placedBox (d: SymbolDrawing, at: Placed): Box {
  const b = d.bounds
  if (!b) return emptyBox()
  const corners: Vec2[] = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]]
  return boxOf(corners.map(c => add(at.position, rotateCw(c, at.rotation))))
}

const placedGroup = (at: Placed, primitives: readonly Primitive[], strokes: SymbolStrokes) =>
  symbolGroup([['transform', placement(at.position, at.rotation)]], primitives, strokes)

// ---- openings ----

/** The library's input for an opening, from the repaired file, and whether its leaves were capped. */
function openingInput (ctx: DrawContext, me: ModelElement, gap: PlacedGap, plan: LevelInfo): { input: OfpOpeningInput, leavesCapped: boolean } {
  const model = ctx.model
  const o = me.el
  const wall = model.element(gap.frame.wall)
  const home = model.levelOf(me) ?? plan
  const wallHeight = num(wall?.el.height) ?? home.height
  const { sill } = openingHeights(o, wallHeight)
  const input: Record<string, unknown> = {
    kind: o.kind,
    width: o.width,
    wall: { leftWidth: gap.frame.leftWidth, rightWidth: gap.frame.rightWidth, height: wallHeight },
    jambs: gap.jambs,
    sillHeight: sill,
    // One datum: heights above the floor of the opening's own level.
    cutHeight: plan.elevation + plan.cutHeight - home.elevation
  }
  for (const k of ['height', 'inset', 'insetFace', 'operation', 'leaves', 'glazed', 'leafConstruction', 'hingeEnd', 'swingSide', 'openAngle', 'openFraction']) {
    if (o[k] !== undefined) input[k] = o[k]
  }
  const unknown = model.unknownOperations.get(me.id)
  if (unknown !== undefined) input.operation = unknown
  let leavesCapped = false
  const leaves = num(o.leaves)
  if ((o.kind === 'door' || o.kind === 'gate') && leaves !== undefined && leaves > MAX_DOOR_LEAVES) {
    input.leaves = MAX_DOOR_LEAVES
    leavesCapped = true
  }
  return { input: input as unknown as OfpOpeningInput, leavesCapped }
}

/**
 * Draws an opening on a plan by the library, in its gap: its parts over the
 * wall fill go in the walls band between the walls' fills and their
 * outlines, the rest in its own band.
 */
export function drawOpening (ctx: DrawContext, plan: LevelInfo, me: ModelElement, gaps: ReadonlyMap<string, PlacedGap>): void {
  const gap = gaps.get(me.id)
  // No gap: plan-geometry left it out (its wall is not on this plan with a direction, or its width is not above 0) and noted why.
  if (!gap) return
  const model = ctx.model
  const wall = model.element(gap.frame.wall)
  const wallFilled = wall !== undefined && model.visible(wall.id) && model.wallFilled(wall)
  const { input, leavesCapped } = openingInput(ctx, me, gap, plan)
  if (leavesCapped) {
    ctx.report(ctx.limits, { row: 'limit', id: me.id, message: `${me.list}/${me.id}: ${String(me.el.leaves)} leaves; the first ${MAX_DOOR_LEAVES} are drawn` })
  }
  // Parts over the wall fill are drawn in the page's colour by default, to show on a dark fill; with no fill or a light one under them, in ink.
  const style = ctx.style(me)
  const wallStyle = wall ? ctx.style(wall) : undefined
  const darkFill = wallFilled && !isLight(typeof wallStyle?.fill === 'string' ? wallStyle.fill : WALL_FILL)
  const paint = paintFromStyle(style, darkFill ? undefined : (typeof style?.stroke === 'string' ? style.stroke : INK))
  const strokes = strokesFor(ctx, me)
  const drawing = drawOfpOpening(input, paint)
  reportNotes(ctx, me, drawing.notes)
  const at = gapPlacement(gap.frame)
  if (failed(drawing)) {
    drawOpeningFallback(ctx, plan, me, at, gap.frame)
    return
  }
  const inWall: Primitive[] = []
  const rest: Primitive[] = []
  for (const p of drawing.primitives) (IN_WALL_PARTS.has(p.part) ? inWall : rest).push(p)
  const key = orderKey('openings', me.el, model.styleOn)
  const box = placedBox(drawing, at)
  if (inWall.length) {
    ctx.add(plan, { ...key, band: 'walls' }, elementGroup(me.id, [placedGroup(at, inWall, strokes)], [['data-ofp-part', 'inWall']]), box, PASS.inWall)
  }
  ctx.add(plan, key, elementGroup(me.id, rest.length ? [placedGroup(at, rest, strokes)] : []), box)
}

/**
 * An opening's fallback, where the library failed: a closed leaf spanning its
 * gap, centred between the wall's faces, with no movement mark. A doorway has
 * no leaf, so it is drawn as its gap alone.
 */
function drawOpeningFallback (ctx: DrawContext, target: Target, me: ModelElement, at: Placed, frame: GapFrame): void {
  const w = num(me.el.width) ?? 0
  const lw = frame.leftWidth
  const rw = frame.rightWidth
  const t = Math.min(LEAF_THICKNESS, lw + rw)
  const yc = (lw - rw) / 2
  const children = []
  // In the symbol's frame x runs along the wall from start to end and y to the wall's left.
  const local: Vec2[] = [[-w / 2, yc - t / 2], [w / 2, yc - t / 2], [w / 2, yc + t / 2], [-w / 2, yc + t / 2]]
  if (me.el.kind !== 'doorway' && w > 0) {
    children.push(el('path', [
      ['d', t > 0 ? ringsPath([local]) : ringsPath([[local[0], local[1]]])],
      ['transform', placement(at.position, at.rotation)],
      ['fill', t > 0 ? PAPER : 'none'],
      ...ctx.stroke(ctx.style(me))
    ]))
  }
  ctx.add(target, orderKey('openings', me.el, ctx.model.styleOn), elementGroup(me.id, children),
    boxOf(local.map(p => add(at.position, rotateCw(p, at.rotation)))))
  ctx.report(ctx.notDrawn, {
    row: 'fallback',
    id: me.id,
    message: me.el.kind === 'doorway'
      ? 'drawn as its gap in the wall, because its symbol could not be drawn'
      : 'drawn as a closed leaf across its gap, with no movement mark, because its symbol could not be drawn'
  })
}

// ---- stairs ----

/** Draws a staircase by the library, placed at its `start` and turned by its `direction`. */
export function drawStair (ctx: DrawContext, target: Target, me: ModelElement): void {
  if (stairInput(me.el).capped.length > 0) {
    ctx.report(ctx.limits, { row: 'limit', id: me.id, message: `${me.list}/${me.id}: a flight has more than ${MAX_RISERS_PER_FLIGHT} risers; ${MAX_RISERS_PER_FLIGHT} are drawn` })
  }
  const drawing = stairDrawing(me.el, ctx.model.styleOn)
  reportNotes(ctx, me, drawing.notes)
  const start = me.el.start as Vec2
  const at: Placed = { position: start, rotation: num(me.el.direction) ?? 0 }
  if (failed(drawing)) {
    drawStairFallback(ctx, target, me)
    return
  }
  const children = drawing.primitives.length ? [placedGroup(at, drawing.primitives, strokesFor(ctx, me))] : []
  ctx.add(target, orderKey('stairs', me.el, ctx.model.styleOn), elementGroup(me.id, children), placedBox(drawing, at))
}

/** A staircase's fallback, where the library failed: each segment's outline, reported. */
function drawStairFallback (ctx: DrawContext, target: Target, me: ModelElement): void {
  const outlines = stairOutlines(me.el).filter((o): o is readonly Vec2[] => o !== null)
  const children = outlines.length ? [el('path', [['d', ringsPath(outlines)], ['fill', 'none'], ...ctx.stroke(ctx.style(me))])] : []
  ctx.add(target, orderKey('stairs', me.el, ctx.model.styleOn), elementGroup(me.id, children), boxOfAll(outlines))
  ctx.report(ctx.notDrawn, {
    row: 'fallback',
    id: me.id,
    message: 'drawn as the outlines of its flights and landings, because its symbol could not be drawn'
  })
}

// ---- items ----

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

