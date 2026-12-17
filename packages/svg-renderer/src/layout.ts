// Where each level's plan goes on the sheet. Each level is placed at its
// `offset`; if any two placed plans overlap, every level shown is laid out in
// a row instead, in elevation order: the lowest at its own offset, each next
// one 1 m to the right of the previous plan, keeping its own y offset. Plans
// are compared by their geometry only (never text or symbol strokes), so the
// layout does not depend on fonts or on which symbols are drawn.

import {
  add, addBox, addPoint, boxOf, emptyBox, interiorsOverlap, isEmpty, leftOf, len, rectangleCorners, scale, sub,
  translateBox, type Box, type Vec2
} from './geometry.ts'
import { shapeBox, type LevelInfo, type Model, type ModelElement } from './model/model.ts'
import { stairBox } from './model/stair-outline.ts'

type Obj = Record<string, unknown>

/** The gap between plans laid out in a row, in metres. */
export const ROW_GAP = 1

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined

export interface PlacedLevel {
  readonly level: LevelInfo
  /** Where the level's origin is placed on the drawing. */
  readonly offset: Vec2
  /** The plan's extent in the level's own coordinates; empty when nothing is drawn on it. */
  readonly extent: Box
}

export interface Layout {
  readonly levels: readonly PlacedLevel[]
  /** Whether the levels were laid out in a row because their plans overlapped. */
  readonly automatic: boolean
}

/**
 * The box of an element's geometry as drawn, in its own coordinates, with
 * no text and no symbol strokes: an item's or image's rectangle, a stair's
 * outlines, a shape's geometry, a polygon's outer ring, a separator's line,
 * a dimension's measured points and dimension line, a compass's circle, a
 * scale bar's length, a room's filled outline. Labels, openings (which lie
 * in their walls' gaps) and walls (which come from the plan geometry) have
 * none here.
 */
export function elementBox (model: Model, me: ModelElement): Box {
  const el = me.el
  switch (me.list) {
    case 'items': {
      const p = model.itemPlacement(me)
      return p ? boxOf(rectangleCorners(p.position, num(el.width) ?? 0, num(el.depth) ?? 0, p.rotation)) : emptyBox()
    }
    case 'images':
      return isPoint(el.position) ? boxOf(rectangleCorners(el.position, num(el.width) ?? 0, num(el.height) ?? 0, num(el.rotation) ?? 0)) : emptyBox()
    case 'stairs': return stairBox(el, model.styleOn)
    case 'shapes': return shapeBox(el)
    case 'areas': case 'floorOpenings': case 'worktops':
      return isObj(el.polygon) && Array.isArray(el.polygon.outer) ? boxOf((el.polygon.outer as unknown[]).filter(isPoint)) : emptyBox()
    case 'separators': return boxOf([el.start as Vec2, el.end as Vec2])
    case 'rooms': {
      const derived = isObj(el.derived) ? el.derived : {}
      const filled = model.styleOn && isObj(el.style) && typeof el.style.fill === 'string'
      return filled && isObj(derived.polygon) && Array.isArray(derived.polygon.outer) ? boxOf((derived.polygon.outer as unknown[]).filter(isPoint)) : emptyBox()
    }
    case 'compasses': {
      const s = (num(el.size) ?? 0) / 2
      return isPoint(el.position) ? { minX: el.position[0] - s, maxX: el.position[0] + s, minY: el.position[1] - s, maxY: el.position[1] + s } : emptyBox()
    }
    case 'scaleBars': {
      const s = (num(el.length) ?? 0) / 2
      return isPoint(el.position) ? { minX: el.position[0] - s, maxX: el.position[0] + s, minY: el.position[1], maxY: el.position[1] } : emptyBox()
    }
    case 'dimensions': {
      const ends = model.dimensionEnds(me)
      if (!ends) return emptyBox()
      const d = sub(ends[1], ends[0])
      const l = len(d)
      const off = num(el.offset) ?? 0
      const shift = l > 0 ? scale(leftOf(scale(d, 1 / l)), off) : [0, 0] as Vec2
      return boxOf([ends[0], ends[1], add(ends[0], shift), add(ends[1], shift)])
    }
    default: return emptyBox()
  }
}

/**
 * The extent of a level's plan, in its coordinates: its walls' polygons and
 * the boxes of the other elements on it, hidden ones included. A view
 * chooses only what is drawn, never the geometry, so the layout is the same
 * in every view.
 */
export function planExtent (model: Model, level: LevelInfo): Box {
  const plan = model.planFor(level)
  const box = emptyBox()
  for (const w of plan.geometry.walls) {
    for (const r of w.rings) for (const p of r.points) addPoint(box, p)
    for (const l of w.lines) { addPoint(box, l[0]); addPoint(box, l[1]) }
  }
  for (const me of model.elements) {
    if (me.list === 'walls' || !plan.members.has(me.id)) continue
    addBox(box, elementBox(model, me))
  }
  return box
}

/** Places the levels shown. */
export function layoutLevels (model: Model): Layout {
  const extents = model.shownLevels.map(level => ({ level, extent: planExtent(model, level) }))
  const asWritten = extents.map(({ level, extent }) => ({ level, offset: level.offset, extent }))
  let overlap = false
  for (let i = 0; i < asWritten.length && !overlap; i++) {
    for (let j = i + 1; j < asWritten.length && !overlap; j++) {
      overlap = interiorsOverlap(translateBox(asWritten[i].extent, asWritten[i].offset), translateBox(asWritten[j].extent, asWritten[j].offset))
    }
  }
  if (!overlap) return { levels: asWritten, automatic: false }
  const placed: PlacedLevel[] = []
  let right = 0
  for (const { level, extent } of extents) {
    let offset: Vec2
    if (placed.length === 0) {
      offset = level.offset
    } else {
      const minX = isEmpty(extent) ? 0 : extent.minX
      offset = [right + ROW_GAP - minX, level.offset[1]]
    }
    placed.push({ level, offset, extent })
    right = isEmpty(extent) ? offset[0] : extent.maxX + offset[0]
  }
  return { levels: placed, automatic: true }
}
