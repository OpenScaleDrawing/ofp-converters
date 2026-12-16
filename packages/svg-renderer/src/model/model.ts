// The plan as the renderer understands it, from the repaired file: levels,
// each element's level, which view shows what, where hosted items and
// attached labels sit, and what each level's plan shows. Geometry only; how
// anything looks is the drawing's business.

import { computePlanGeometry, type PlanGeometry, type WallInput, type GapInput } from '@open-scale-drawing/plan-geometry'
import { ELEMENT_LISTS } from 'openfloorplan-spec/checks-core'
import {
  add, angleOf, bezierBox, boxCentre, boxOf, ellipseBox, emptyBox, leftOf, len, normaliseAngle, pointInOrOnRing,
  rightOf, rotateCw, scale, segmentTouchesRing, sub, type Box, type Vec2
} from '../geometry.ts'
import type { ReadResult, ReservedNamespace } from '../read/read.ts'
import type { ReportEntry } from '../report.ts'
import { itemCategory } from './categories.ts'
import { stairLevel } from './levels.ts'
import { stairBox } from './stair-outline.ts'
import { effectiveTags } from './tags.ts'
import { viewToUse } from './views.ts'

type Obj = Record<string, unknown>

/** A level, with its defaults filled (spec section 13.1). The implied level of a file with none has id null. */
export interface LevelInfo {
  readonly id: string | null
  readonly name?: string
  readonly elevation: number
  readonly height: number
  readonly cutHeight: number
  readonly offset: Vec2
  readonly footprint?: readonly Vec2[]
}

/** One element of the repaired file. */
export interface ModelElement {
  readonly id: string
  /** The list it is in: "walls", "labels" and so on. */
  readonly list: string
  readonly el: Obj
}

/** Where something is placed: a point in its level's coordinates (or drawing coordinates on the sheet) and an OFP rotation. */
export interface Placed {
  readonly position: Vec2
  readonly rotation: number
}

export interface ModelOptions {
  /** A view id; null for every element; undefined for the file's default view. */
  view?: string | null
  /** Whether `style` is honoured. */
  style?: boolean
  /** The level ids to show; undefined for all. */
  levels?: readonly string[]
}

/** What one level's plan shows (spec section 13.4). */
export interface Plan {
  readonly level: LevelInfo
  /** The ids of the elements on this plan, hidden ones included. */
  readonly members: ReadonlySet<string>
  /** The wall geometry of this plan: its walls, hidden ones included, with the gaps of the openings drawn. */
  readonly geometry: PlanGeometry
}

const IMPLIED: LevelInfo = Object.freeze({ id: null, elevation: 0, height: 2.4, cutHeight: 1.2, offset: Object.freeze([0, 0]) as Vec2 })

const FLOOR_PLAN_LISTS = new Set(['walls', 'separators', 'rooms', 'areas', 'floorOpenings', 'items', 'worktops'])

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
const points = (v: unknown): Vec2[] => Array.isArray(v) ? v.filter(isPoint) : []

/** A wall's or separator's direction as an OFP angle, from `start` to `end`. */
export function lineAngle (el: Obj): number {
  return angleOf(sub(el.end as Vec2, el.start as Vec2))
}

/** The point at a distance along a wall from the given end, and the wall's unit direction. */
function alongWall (wall: Obj, anchor: unknown, position: number): { point: Vec2, dir: Vec2, length: number } {
  const start = wall.start as Vec2
  const v = sub(wall.end as Vec2, start)
  const length = len(v)
  const dir: Vec2 = length > 0 ? scale(v, 1 / length) : [0, 1]
  const dist = anchor === 'end' ? length - position : position
  return { point: add(start, scale(dir, dist)), dir, length }
}

/**
 * A hosted item's centre and rotation (spec section 18.3): the wall's
 * reference point plus the face's normal × (face width + distance +
 * depth / 2); rotation the wall's direction + 90 on the left face, − 90 on
 * the right, so the item's back faces the wall.
 */
export function hostedPlacement (item: Obj, wall: Obj): Placed {
  const host = item.host as Obj
  const { point, dir } = alongWall(wall, host.anchor, num(host.position) ?? 0)
  const left = host.face === 'left'
  const normal = left ? leftOf(dir) : rightOf(dir)
  const face = num(left ? wall.leftWidth : wall.rightWidth) ?? 0
  const out = face + (num(host.distance) ?? 0) + (num(item.depth) ?? 0) / 2
  return { position: add(point, scale(normal, out)), rotation: normaliseAngle(angleOf(dir) + (left ? 90 : -90)) }
}

/** An opening's gap centre on its wall's reference line, and its distance from the wall's start. */
export function openingCentre (opening: Obj, wall: Obj): { point: Vec2, fromStart: number } {
  const { point, length } = alongWall(wall, opening.anchor, num(opening.position) ?? 0)
  const p = num(opening.position) ?? 0
  return { point, fromStart: opening.anchor === 'end' ? length - p : p }
}

/** An opening's sill and height, with the spec's defaults (section 15.1); a gate's height at most its wall's. */
export function openingHeights (opening: Obj, wallHeight: number): { sill: number, height: number } {
  const window = opening.kind === 'window'
  const sill = num(opening.sillHeight) ?? (window ? 0.9 : 0)
  const height = num(opening.height) ?? (window ? 1.2 : opening.kind === 'gate' ? Math.min(2.0, wallHeight) : 2.0)
  return { sill, height }
}

/**
 * The box of a shape as drawn, stroke excluded: polylines and polygons by
 * their points (a polygon's outer ring), ellipses and arcs analytically,
 * curves by their Bézier segments' extremes.
 */
export function shapeBox (shape: Obj): Box {
  switch (shape.kind) {
    case 'polyline': return boxOf(points(shape.points))
    case 'polygon': return boxOf(points(shape.outer))
    case 'ellipse':
      if (!isPoint(shape.center)) return emptyBox()
      return ellipseBox(shape.center, num(shape.radiusX) ?? 0, num(shape.radiusY) ?? 0, num(shape.rotation) ?? 0,
        num(shape.startAngle), num(shape.sweep))
    case 'curve': {
      const pts = Array.isArray(shape.points) ? (shape.points as unknown[]).filter(isObj) : []
      const b = emptyBox()
      const n = pts.length
      const segs = shape.closed === true ? n : n - 1
      for (let i = 0; i < segs; i++) {
        const a = pts[i]
        const c = pts[(i + 1) % n]
        if (!isPoint(a.at) || !isPoint(c.at)) continue
        const out = isPoint(a.out) ? a.out : [0, 0] as Vec2
        const inn = isPoint(c.in) ? c.in : [0, 0] as Vec2
        bezierBox(a.at, add(a.at, out), add(c.at, inn), c.at, b)
      }
      if (n === 1 && isPoint(pts[0].at)) return boxOf([pts[0].at])
      return b
    }
    default: return emptyBox()
  }
}

/** Where a level-filtering footprint test looks for an element with no single position: the centre of its box. */
function polygonCentre (poly: unknown): Vec2 | undefined {
  if (!isObj(poly)) return undefined
  const b = boxOf(points(poly.outer))
  return b.minX <= b.maxX ? boxCentre(b) : undefined
}

/** Heights closer than this, in metres, are equal: 2.65 + 1.2 is not quite 3.85 in floating point. */
const HEIGHT_TOLERANCE = 1e-9

/** Whether a vertical extent crosses a level's cut plane: its bottom at or below the plane, its top above it (spec section 13.4). */
export function crossesCut (bottom: number, top: number, plan: LevelInfo): boolean {
  const cut = plan.elevation + plan.cutHeight
  return bottom <= cut + HEIGHT_TOLERANCE && top > cut + HEIGHT_TOLERANCE
}

/** The model of a repaired file. */
export class Model {
  readonly doc: Obj
  /** Every level, lowest first; the implied level if the file has none. */
  readonly levels: readonly LevelInfo[]
  /** The levels shown, lowest first. */
  readonly shownLevels: readonly LevelInfo[]
  /** The view used, or null for every element. */
  readonly view: string | null
  readonly elements: readonly ModelElement[]
  readonly byId: ReadonlyMap<string, ModelElement>
  /** Report entries from building the model. */
  readonly repaired: ReportEntry[] = []
  readonly dropped: ReportEntry[] = []
  readonly styleOn: boolean

  private readonly tagBlocks: ReadonlyMap<string, ReadonlySet<ReservedNamespace>>
  private readonly levelById = new Map<string, LevelInfo>()
  private readonly levelOfCache = new Map<string, LevelInfo | null>()
  private readonly stairLevelCache = new Map<Obj, string | undefined>()
  private readonly visibleSet = new Set<string>()
  private readonly labelPlaces = new Map<string, Placed | null>()
  private readonly labelLevels = new Map<string, LevelInfo | null>()
  private readonly hostedCache = new Map<string, Placed>()
  private readonly planCache = new Map<LevelInfo, Plan>()
  private readonly geometryCache = new Map<LevelInfo, PlanGeometry>()

  constructor (read: ReadResult, options: ModelOptions = {}) {
    const doc = (read.doc ?? {}) as Obj
    this.doc = doc
    this.styleOn = options.style !== false
    this.tagBlocks = read.tagBlocks

    const levels: LevelInfo[] = []
    for (const l of Array.isArray(doc.levels) ? doc.levels as Obj[] : []) {
      const info: LevelInfo = {
        id: l.id as string,
        ...(typeof l.name === 'string' ? { name: l.name } : {}),
        elevation: num(l.elevation) ?? 0,
        height: num(l.height) ?? 2.4,
        cutHeight: num(l.cutHeight) ?? 1.2,
        offset: isPoint(l.offset) ? l.offset : [0, 0],
        ...(Array.isArray(l.footprint) ? { footprint: points(l.footprint) } : {})
      }
      levels.push(info)
      this.levelById.set(info.id as string, info)
    }
    if (levels.length === 0) levels.push(IMPLIED)
    this.levels = levels

    if (options.levels === undefined) {
      this.shownLevels = levels
    } else {
      const wanted = new Set(options.levels)
      for (const id of wanted) {
        if (!this.levelById.has(id)) this.repaired.push({ row: 'dangling-reference', at: 'options.levels', message: `there is no level "${id}" to show; it was ignored` })
      }
      this.shownLevels = levels.filter(l => l.id !== null && wanted.has(l.id))
    }

    const elements: ModelElement[] = []
    const byId = new Map<string, ModelElement>()
    for (const list of ELEMENT_LISTS) {
      const arr = doc[list]
      if (!Array.isArray(arr)) continue
      for (const el of arr as Obj[]) {
        const me: ModelElement = { id: el.id as string, list, el }
        elements.push(me)
        byId.set(me.id, me)
      }
    }
    this.elements = elements
    this.byId = byId

    if (options.view === null) {
      this.view = null
    } else {
      this.view = viewToUse(doc, options.view)
      if (options.view !== undefined && this.view !== options.view) {
        this.repaired.push({ row: 'dangling-reference', at: 'options.view', message: `there is no view "${options.view}"; the file's default view was used, or every element if it has none` })
      }
    }
    this.resolveVisibility()
    this.resolveLabels()
  }

  // ---- lookup ----

  element (id: string): ModelElement | undefined {
    return this.byId.get(id)
  }

  private wall (id: unknown): Obj | undefined {
    const me = typeof id === 'string' ? this.byId.get(id) : undefined
    return me && me.list === 'walls' ? me.el : undefined
  }

  /** The wall an opening or hosted item is in. */
  hostWall (me: ModelElement): Obj | undefined {
    if (me.list === 'openings') return this.wall(me.el.wall)
    if (me.list === 'items' && isObj(me.el.host)) return this.wall(me.el.host.wall)
    return undefined
  }

  // ---- levels (spec section 13.3) ----

  /** The level an element is on, or null for an element on the sheet. */
  levelOf (me: ModelElement): LevelInfo | null {
    const cached = this.levelOfCache.get(me.id)
    if (cached !== undefined) return cached
    const level = this.computeLevel(me)
    this.levelOfCache.set(me.id, level)
    return level
  }

  private named (id: unknown): LevelInfo | undefined {
    return typeof id === 'string' ? this.levelById.get(id) : undefined
  }

  private computeLevel (me: ModelElement): LevelInfo | null {
    const el = me.el
    const first = this.levels[0]
    switch (me.list) {
      case 'openings': {
        const wall = this.byId.get(el.wall as string)
        return wall ? this.levelOf(wall) : first
      }
      case 'items':
        if (isObj(el.host)) {
          const wall = this.byId.get(el.host.wall as string)
          return wall ? this.levelOf(wall) : first
        }
        return this.named(el.level) ?? first
      case 'stairs': {
        const ids = this.levels.flatMap(l => l.id === null ? [] : [l.id])
        const id = stairLevel(el, s => { const m = this.byId.get(s); return m?.list === 'stairs' ? m.el : undefined }, ids, this.stairLevelCache)
        return this.named(id) ?? first
      }
      case 'labels':
        if (isObj(el.attachment)) return this.labelLevels.get(me.id) ?? null
        return this.named(el.level) ?? null
      case 'dimensions':
        if (isObj(el.of)) {
          const m = this.byId.get(el.of.element as string)
          return m ? this.levelOf(m) : null
        }
        return this.named(el.level) ?? null
      default:
        if (FLOOR_PLAN_LISTS.has(me.list)) return this.named(el.level) ?? first
        return this.named(el.level) ?? null
    }
  }

  // ---- views (spec sections 6.1, 6.2) ----

  /** Whether the view shows an element. */
  visible (id: string): boolean {
    return this.visibleSet.has(id)
  }

  /** An element's effective tags. */
  tags (me: ModelElement): Set<string> {
    return effectiveTags(me.el, id => this.wall(id), this.tagBlocks.get(me.id))
  }

  /**
   * Applies the view's rules in order, later rules winning, for `visible`
   * only (`lock` does not change drawing). Rules are indexed by their
   * selectors, so each element looks up the last rule that selects it rather
   * than testing every rule. A rule with no `tag` selector that selects a
   * wall also reaches the openings and items hosted on it.
   */
  private resolveVisibility (): void {
    const views = Array.isArray(this.doc.views) ? this.doc.views as Obj[] : []
    const view = this.view === null ? undefined : views.find(v => v.id === this.view)
    const rules = view && Array.isArray(view.rules) ? (view.rules as unknown[]).filter(isObj) : []
    const index = new Map<string, number>()
    const key = (tag: unknown, type: unknown, cat: unknown): string => JSON.stringify([tag ?? null, type ?? null, cat ?? null])
    rules.forEach((r, i) => {
      if (typeof r.visible !== 'boolean') return
      index.set(key(r.tag, r.elementType, r.itemCategory), i)
    })
    const last = (tags: Iterable<string | null>, list: string, cat: string | null): number => {
      let best = -1
      for (const t of tags) {
        for (const ty of [list, null]) {
          for (const c of cat === null ? [null] : [cat, null]) {
            const i = index.get(key(t, ty, c))
            if (i !== undefined && i > best) best = i
          }
        }
      }
      return best
    }
    for (const me of this.elements) {
      if (rules.length === 0) { this.visibleSet.add(me.id); continue }
      const cat = me.list === 'items' ? itemCategory(me.el.type) : null
      let i = last([null, ...this.tags(me)], me.list, cat)
      if (me.list === 'openings' || (me.list === 'items' && isObj(me.el.host))) {
        i = Math.max(i, last([null], 'walls', null))
      }
      if (i < 0 || rules[i].visible === true) this.visibleSet.add(me.id)
    }
  }

  // ---- hosting and attachment (spec sections 8.1, 18.3) ----

  /** A hosted item's placement, from its wall; undefined for an item placed by `position`. */
  hosted (me: ModelElement): Placed | undefined {
    if (me.list !== 'items' || !isObj(me.el.host)) return undefined
    let p = this.hostedCache.get(me.id)
    if (!p) {
      const wall = this.hostWall(me)
      if (!wall) return undefined
      p = hostedPlacement(me.el, wall)
      this.hostedCache.set(me.id, p)
    }
    return p
  }

  /** An item's placement: hosted, or its own position and rotation. */
  itemPlacement (me: ModelElement): Placed | undefined {
    const h = this.hosted(me)
    if (h) return h
    return isPoint(me.el.position) ? { position: me.el.position, rotation: num(me.el.rotation) ?? 0 } : undefined
  }

  /**
   * Where an opening's symbol is placed: at its gap's centre on the wall's
   * reference line, with rotation the wall's direction − 90, so the symbol's
   * x axis runs along the wall from start to end and its y axis to the
   * wall's left.
   */
  openingPlacement (me: ModelElement): Placed | undefined {
    const wall = me.list === 'openings' ? this.hostWall(me) : undefined
    return wall ? { position: openingCentre(me.el, wall).point, rotation: normaliseAngle(lineAngle(wall) - 90) } : undefined
  }

  /**
   * An element's centre, for attachment (spec section 8.1), in its own
   * level's coordinates: an item's position; an opening's gap centre on the
   * wall's reference line; a wall's or separator's midpoint; a room's point;
   * a compass's, scale bar's or image's position; a staircase's outline box
   * centre; a shape's, area's, floor opening's or worktop's box centre; a
   * dimension's midpoint; a label's position.
   */
  centre (me: ModelElement): Vec2 | undefined {
    const el = me.el
    switch (me.list) {
      case 'items': return this.itemPlacement(me)?.position
      case 'openings': {
        const wall = this.hostWall(me)
        return wall ? openingCentre(el, wall).point : undefined
      }
      case 'walls': case 'separators':
        return scale(add(el.start as Vec2, el.end as Vec2), 0.5)
      case 'rooms': return isPoint(el.point) ? el.point : undefined
      case 'compasses': case 'scaleBars': case 'images': return isPoint(el.position) ? el.position : undefined
      case 'stairs': { const b = stairBox(el); return b.minX <= b.maxX ? boxCentre(b) : undefined }
      case 'shapes': { const b = shapeBox(el); return b.minX <= b.maxX ? boxCentre(b) : undefined }
      case 'areas': case 'floorOpenings': case 'worktops': return polygonCentre(el.polygon)
      case 'dimensions': {
        const ends = this.dimensionEnds(me)
        return ends ? scale(add(ends[0], ends[1]), 0.5) : undefined
      }
      case 'labels': return this.labelPlacement(me)?.position
      default: return undefined
    }
  }

  /**
   * A dimension's measured points: `from` and `to`, or for one with `of`,
   * the measured line's ends. Faces are measured from the joined face in the
   * wall's own level's plan geometry; the reference line from `start` to `end`.
   */
  dimensionEnds (me: ModelElement): readonly [Vec2, Vec2] | undefined {
    const el = me.el
    if (isPoint(el.from) && isPoint(el.to)) return [el.from, el.to]
    if (!isObj(el.of)) return undefined
    const target = this.byId.get(el.of.element as string)
    if (!target) return undefined
    const edge = el.of.edge
    if (edge !== 'left' && edge !== 'right') return [target.el.start as Vec2, target.el.end as Vec2]
    const level = this.levelOf(target)
    if (!level) return undefined
    const wall = this.geometryFor(level).walls.find(w => w.id === target.id)
    const ends = wall?.faceEnds[edge]
    return ends === undefined || ends === 'none' ? undefined : ends
  }

  /**
   * An element's rotation for `positionAndRotation` (spec section 8.1): an
   * item's rotation (a hosted item's from its wall); a wall's or separator's
   * direction; an opening's wall's direction; an ellipse's or image's
   * rotation; null for every other element.
   */
  attachmentRotation (me: ModelElement): number | null {
    const el = me.el
    switch (me.list) {
      case 'items': return this.itemPlacement(me)?.rotation ?? null
      case 'walls': case 'separators': return lineAngle(el)
      case 'openings': { const w = this.hostWall(me); return w ? lineAngle(w) : null }
      case 'images': return num(el.rotation) ?? 0
      case 'shapes': return el.kind === 'ellipse' ? num(el.rotation) ?? 0 : null
      default: return null
    }
  }

  /** A label's resolved position and rotation; undefined when it cannot be placed. */
  labelPlacement (me: ModelElement): Placed | undefined {
    if (me.list !== 'labels') return undefined
    return this.labelPlaces.get(me.id) ?? undefined
  }

  /**
   * Places every label. Chains of labels attached to labels are walked
   * without recursion; a loop of attachments is treated as dangling (spec
   * section 20.2): each label on it is placed at its `derived.position` if it
   * has one, on the sheet, and is otherwise left out, reported either way.
   * A label attached to one that could not be placed is treated the same.
   */
  private resolveLabels (): void {
    const state = new Map<string, 1 | 2>()
    const attachedTarget = (me: ModelElement): ModelElement | undefined =>
      isObj(me.el.attachment) ? this.byId.get(me.el.attachment.element as string) : undefined
    for (const label of this.elements) {
      if (label.list === 'labels' && !isObj(label.el.attachment)) { this.placeLabel(label, undefined); state.set(label.id, 2) }
    }
    for (const label of this.elements) {
      if (label.list !== 'labels' || state.has(label.id)) continue
      const path: ModelElement[] = []
      let cur: ModelElement = label
      let loopStart = -1
      for (;;) {
        state.set(cur.id, 1)
        path.push(cur)
        const t = attachedTarget(cur)
        if (t && t.list === 'labels' && isObj(t.el.attachment)) {
          const st = state.get(t.id)
          if (st === 1) { loopStart = path.indexOf(t); break }
          if (st === 2) break
          cur = t
          continue
        }
        break
      }
      const end = loopStart >= 0 ? loopStart : path.length
      if (loopStart >= 0) {
        for (let i = loopStart; i < path.length; i++) this.danglingLabel(path[i], 'its attachments form a loop')
      }
      for (let i = end - 1; i >= 0; i--) this.placeLabel(path[i], attachedTarget(path[i]))
      for (const m of path) state.set(m.id, 2)
    }
  }

  private danglingLabel (me: ModelElement, why: string): void {
    const derived = isObj(me.el.derived) ? me.el.derived : {}
    if (isPoint(derived.position)) {
      this.labelPlaces.set(me.id, { position: derived.position, rotation: num(me.el.rotation) ?? 0 })
      this.repaired.push({ row: 'dangling-reference', id: me.id, message: `${why}; placed at its derived.position, on the sheet` })
    } else {
      this.labelPlaces.set(me.id, null)
      this.dropped.push({ row: 'dangling-reference', id: me.id, message: `${why}, and it has no derived.position to fall back on; not drawn` })
    }
    this.labelLevels.set(me.id, null)
  }

  private placeLabel (me: ModelElement, target: ModelElement | undefined): void {
    const el = me.el
    const own = num(el.rotation) ?? 0
    if (!isObj(el.attachment)) {
      this.labelPlaces.set(me.id, isPoint(el.position) ? { position: el.position, rotation: own } : null)
      this.labelLevels.set(me.id, this.named(el.level) ?? null)
      return
    }
    const centre = target ? this.centre(target) : undefined
    if (!target || !centre) {
      this.danglingLabel(me, 'what it is attached to cannot be placed')
      return
    }
    const level = target.list === 'labels' ? this.labelLevels.get(target.id) ?? null : this.levelOf(target)
    const a = el.attachment
    const offset: Vec2 = isPoint(a.offset) ? a.offset : [0, 0]
    const turn = a.follows === 'positionAndRotation' ? this.attachmentRotation(target) : null
    const placed: Placed = turn === null
      ? { position: add(centre, offset), rotation: own }
      : { position: add(centre, rotateCw(offset, turn)), rotation: normaliseAngle(own + turn) }
    this.labelPlaces.set(me.id, placed)
    this.labelLevels.set(me.id, level)
  }

  // ---- plans (spec section 13.4) ----

  /** The top of a wall or separator (its level's elevation plus its height) and its bottom. */
  private extent (me: ModelElement, level: LevelInfo): { bottom: number, top: number } {
    const h = me.list === 'walls' ? num(me.el.height) ?? level.height : level.height
    return { bottom: level.elevation, top: level.elevation + h }
  }

  private inFootprint (plan: LevelInfo, test: () => boolean): boolean {
    return plan.footprint === undefined || test()
  }

  private pointInFootprint (plan: LevelInfo, p: Vec2 | undefined): boolean {
    return this.inFootprint(plan, () => p !== undefined && pointInOrOnRing(p, plan.footprint!))
  }

  /** Whether a wall or separator appears on a level's plan. */
  private lineOnPlan (me: ModelElement, plan: LevelInfo): boolean {
    const home = this.levelOf(me)
    if (!home) return false
    if (home !== plan) {
      const { bottom, top } = this.extent(me, home)
      if (!crossesCut(bottom, top, plan)) return false
    }
    return this.inFootprint(plan, () => segmentTouchesRing(me.el.start as Vec2, me.el.end as Vec2, plan.footprint!))
  }

  /** Whether an element appears on a level's plan. Sheet elements are on no plan: they are drawn once. */
  onPlan (me: ModelElement, plan: LevelInfo): boolean {
    const el = me.el
    switch (me.list) {
      case 'walls': case 'separators': return this.lineOnPlan(me, plan)
      case 'openings': {
        const wallMe = this.byId.get(el.wall as string)
        if (!wallMe || !this.lineOnPlan(wallMe, plan)) return false
        const home = this.levelOf(wallMe)
        if (!home || home === plan) return true
        const { sill, height } = openingHeights(el, this.extent(wallMe, home).top - home.elevation)
        const bottom = home.elevation + sill
        return crossesCut(bottom, bottom + height, plan)
      }
      default: {
        const home = this.levelOf(me)
        if (home !== plan) return false
        if (me.list === 'items' && isObj(el.host)) {
          const wallMe = this.byId.get(el.host.wall as string)
          return wallMe !== undefined && this.lineOnPlan(wallMe, plan)
        }
        return this.pointInFootprint(plan, this.footprintPoint(me))
      }
    }
  }

  /** The point a footprint is tested at for an element that is not a wall, separator, opening or hosted item. */
  private footprintPoint (me: ModelElement): Vec2 | undefined {
    const el = me.el
    switch (me.list) {
      case 'rooms': return isPoint(el.point) ? el.point : undefined
      case 'stairs': return isPoint(el.start) ? el.start : undefined
      case 'items': return this.itemPlacement(me)?.position
      case 'areas': case 'floorOpenings': case 'worktops': return polygonCentre(el.polygon)
      case 'shapes': {
        if (el.kind === 'ellipse' && isPoint(el.center)) return el.center
        const b = shapeBox(el)
        return b.minX <= b.maxX ? boxCentre(b) : undefined
      }
      case 'labels': return this.labelPlacement(me)?.position
      case 'dimensions': { const e = this.dimensionEnds(me); return e ? scale(add(e[0], e[1]), 0.5) : undefined }
      default: return isPoint(el.position) ? el.position : undefined
    }
  }

  /** Whether a wall is drawn filled: solid, shown in the view, and (with styling on) its style gives a fill or no colour at all. */
  wallFilled (me: ModelElement): boolean {
    if (me.el.construction === 'open' || !this.visible(me.id)) return false
    const style = me.el.style
    if (!this.styleOn || !isObj(style)) return true
    if (typeof style.fill === 'string') return true
    return typeof style.stroke !== 'string'
  }

  /**
   * A level's wall geometry: the walls on its plan, hidden ones included (they
   * still join), each joined only to walls of its own level, with gaps cut
   * for the openings on the plan that the view shows.
   */
  geometryFor (level: LevelInfo): PlanGeometry {
    const cached = this.geometryCache.get(level)
    if (cached) return cached
    const walls: WallInput[] = []
    const separators: string[] = []
    const gaps: GapInput[] = []
    for (const me of this.elements) {
      if (me.list !== 'walls' && me.list !== 'separators' && me.list !== 'openings') continue
      if (!this.onPlan(me, level)) continue
      if (me.list === 'separators') separators.push(me.id)
      if (me.list === 'walls') {
        const home = this.levelOf(me)
        const connections = (Array.isArray(me.el.connections) ? me.el.connections as Obj[] : [])
          // Joined only to walls of this plan: on another level's plan, a wall's joins to walls not drawn there are not made.
          .filter(c => { const t = this.byId.get(c.to as string); return t !== undefined && this.levelOf(t) === home && (t.list !== 'walls' || this.onPlan(t, level)) })
          .map(c => ({ at: c.at as 'start' | 'end', to: c.to as string, ...(c.toEnd === 'start' || c.toEnd === 'end' ? { toEnd: c.toEnd as 'start' | 'end' } : {}) }))
        walls.push({
          id: me.id,
          start: me.el.start as Vec2,
          end: me.el.end as Vec2,
          leftWidth: num(me.el.leftWidth) ?? 0,
          rightWidth: num(me.el.rightWidth) ?? 0,
          filled: this.wallFilled(me),
          connections
        })
      }
      if (me.list === 'openings' && this.visible(me.id)) {
        const wall = this.hostWall(me)
        if (wall) gaps.push({ id: me.id, wall: wall.id as string, centre: openingCentre(me.el, wall).fromStart, width: num(me.el.width) ?? 0 })
      }
    }
    const geometry = computePlanGeometry({ walls, separators, gaps })
    this.geometryCache.set(level, geometry)
    return geometry
  }

  /** What a level's plan shows, and its wall geometry. */
  planFor (level: LevelInfo): Plan {
    const cached = this.planCache.get(level)
    if (cached) return cached
    const members = new Set<string>()
    for (const me of this.elements) {
      if (me.list === 'dimensions' && isObj(me.el.of)) continue
      if (this.onPlan(me, level)) members.add(me.id)
    }
    // A dimension measuring a wall is on the plan of the wall's own level, where the wall is shown.
    for (const me of this.elements) {
      if (me.list !== 'dimensions' || !isObj(me.el.of)) continue
      const target = this.byId.get(me.el.of.element as string)
      if (target && this.levelOf(target) === level && members.has(target.id)) members.add(me.id)
    }
    const plan: Plan = { level, members, geometry: this.geometryFor(level) }
    this.planCache.set(level, plan)
    return plan
  }
}
