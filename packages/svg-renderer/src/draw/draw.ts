// Draws the model: each level's plan (what it shows and the view shows, on
// that level's target) and the sheet elements, each into its band, and
// returns what drawing adds to the report. The kinds this version does not
// draw are reported, once each.

import type { Note } from '@open-scale-drawing/plan-geometry'
import { isEmpty, type Vec2 } from '../geometry.ts'
import { Drawing, type Target } from '../drawing.ts'
import type { Layout } from '../layout.ts'
import type { LevelInfo, Model, ModelElement } from '../model/model.ts'
import { addedTextKey } from '../order.ts'
import type { ReportEntry } from '../report.ts'
import type { Hairline } from '../svg.ts'
import { drawItem, drawOpening, drawStair, placedGaps, type PlacedGap } from '../symbols.ts'
import { Pictures, type Assets } from '../images.ts'
import { DrawContext, INK } from './context.ts'
import { drawDimension } from './dimensions.ts'
import { drawImage } from './images.ts'
import { drawOutlined, drawRoom } from './polygons.ts'
import { drawLabel, drawShape } from './shapes.ts'
import { LEVEL_NAME_SIZE, textBlock } from './text.ts'
import { drawnWallRings, drawSeparator, drawWall } from './walls.ts'
import { el } from '../svg.ts'

const NOT_DRAWN: Readonly<Record<string, string>> = Object.freeze({
  compasses: 'compass rose',
  scaleBars: 'scale bar'
})

/** The gap between a plan's extent and the middle of its level name, in metres. */
const LEVEL_NAME_GAP = 0.5

/** Wall-geometry notes that mean a wall is not drawn at all. */
const WALL_DROPPED = new Set(['invalid-wall', 'duplicate-id', 'zero-length-wall', 'wall-empty'])

export interface DrawOptions {
  hairline: Hairline
  itemSymbols: boolean
  assets?: Assets
  /** Prefix for the ids of the pictures the drawing defines. */
  idPrefix: string
}

export interface Drawn {
  drawing: Drawing
  /** Everything drawn, per plan (in its level's coordinates) and on the sheet. */
  boxes: DrawContext['boxes']
  notDrawn: ReportEntry[]
  repaired: ReportEntry[]
  dropped: ReportEntry[]
  images: ReportEntry[]
  limits: ReportEntry[]
  faults: ReportEntry[]
  /** Each distinct picture the images show, to be defined once in the SVG. */
  pictures: Pictures['defs']
}

export function drawModel (model: Model, layout: Layout, options: DrawOptions): Drawn {
  const ctx = new DrawContext(model, new Drawing(), options.hairline, options.itemSymbols, new Pictures(options.idPrefix, options.assets))
  let items = 0
  for (const { level, extent } of layout.levels) {
    const plan = model.planFor(level)
    for (const n of plan.geometry.notes) reportNote(ctx, n)
    const wallRings = drawnWallRings(model, plan)
    const gaps = placedGaps(plan.geometry, id => model.element(id), id => model.visible(id))
    for (const g of plan.geometry.walls) {
      const me = model.element(g.id)
      if (me && model.visible(me.id)) drawWall(ctx, level, me, g)
    }
    for (const me of model.elements) {
      if (me.list === 'walls' || !plan.members.has(me.id) || !model.visible(me.id)) continue
      if (drawElement(ctx, level, me, wallRings, { level, gaps })) items++
    }
    if (layout.levels.length > 1) {
      const at: Vec2 = isEmpty(extent) ? [0, LEVEL_NAME_GAP] : [(extent.minX + extent.maxX) / 2, extent.maxY + LEVEL_NAME_GAP]
      const t = textBlock(level.name ?? level.id ?? '', LEVEL_NAME_SIZE, INK, at, 0)
      if (t) ctx.add(level, addedTextKey(''), el('g', [['data-ofp-level-name', level.id ?? '']], [t.node]), t.box)
    }
  }
  for (const me of model.elements) {
    if (model.levelOf(me) !== null || !model.visible(me.id)) continue
    if (drawElement(ctx, 'sheet', me, [], undefined)) items++
  }
  if (items > 0 && options.itemSymbols) {
    ctx.report(ctx.notDrawn, {
      row: 'fallback',
      message: `item symbols are not drawn by this version: ${items} item(s) drawn as labelled rectangles`
    })
  }
  return {
    drawing: ctx.drawing,
    boxes: ctx.boxes,
    notDrawn: ctx.notDrawn,
    repaired: ctx.repaired,
    dropped: ctx.dropped,
    images: ctx.images,
    limits: ctx.limits,
    faults: ctx.faults,
    pictures: ctx.pictures.defs
  }
}

/** Draws one element other than a wall; true when it was an item. An opening is drawn only on a plan, in its gap there. */
function drawElement (
  ctx: DrawContext, target: Target, me: ModelElement, wallRings: ReadonlyArray<readonly Vec2[]>,
  plan: { level: LevelInfo, gaps: ReadonlyMap<string, PlacedGap> } | undefined
): boolean {
  switch (me.list) {
    case 'separators': drawSeparator(ctx, target, me, wallRings); return false
    case 'openings': if (plan) drawOpening(ctx, plan.level, me, plan.gaps); return false
    case 'stairs': drawStair(ctx, target, me); return false
    case 'items': return drawItem(ctx, target, me)
    case 'rooms': drawRoom(ctx, target, me); return false
    case 'areas': case 'floorOpenings': case 'worktops': drawOutlined(ctx, target, me); return false
    case 'shapes': drawShape(ctx, target, me); return false
    case 'labels': drawLabel(ctx, target, me); return false
    case 'dimensions': drawDimension(ctx, target, me); return false
    case 'images': drawImage(ctx, target, me); return false
    default: {
      const what = NOT_DRAWN[me.list]
      if (what) ctx.report(ctx.notDrawn, { row: 'not-drawn', id: me.id, message: `${what}s are not drawn in this version` })
      return false
    }
  }
}

function reportNote (ctx: DrawContext, n: Note): void {
  const id = n.wall ?? n.gap
  const entry: ReportEntry = { row: 'wall-geometry', ...(id !== undefined ? { id } : {}), message: n.message }
  ctx.report(WALL_DROPPED.has(n.code) ? ctx.dropped : ctx.repaired, entry)
}

