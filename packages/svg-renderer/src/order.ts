// Drawing order (spec section 6.3): by band, then `order`, then larger plan
// area first (compared after rounding to 0.001 m²), then id by UTF-16 code
// unit. List order never matters.

import { bezierAt, signedArea, type Vec2 } from './geometry.ts'

type Obj = Record<string, unknown>

/** The bands, back to front. */
export const BANDS = Object.freeze([
  'back', 'images', 'areas', 'rooms', 'filledShapes', 'floorOpenings', 'stairs', 'walls', 'separators',
  'openings', 'items', 'worktops', 'shapes', 'dimensions', 'compasses', 'scaleBars', 'labels', 'front'
] as const)

export type Band = typeof BANDS[number]

const BAND_INDEX = new Map<string, number>(BANDS.map((b, i) => [b, i]))

export const isBand = (v: unknown): v is Band => typeof v === 'string' && BAND_INDEX.has(v)

/** The band each list draws in by default; shapes depend on whether they are filled. */
const LIST_BAND: Record<string, Band> = {
  walls: 'walls',
  separators: 'separators',
  openings: 'openings',
  rooms: 'rooms',
  areas: 'areas',
  stairs: 'stairs',
  floorOpenings: 'floorOpenings',
  items: 'items',
  worktops: 'worktops',
  shapes: 'shapes',
  labels: 'labels',
  dimensions: 'dimensions',
  images: 'images',
  compasses: 'compasses',
  scaleBars: 'scaleBars'
}

/** The key one drawn thing is sorted by. */
export interface OrderKey {
  band: Band
  order: number
  /** Plan area in m², already rounded to 0.001. */
  area: number
  id: string
}

const num = (v: unknown, d = 0): number => typeof v === 'number' && Number.isFinite(v) ? v : d
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Whether a shape is closed: a polygon, a whole ellipse or a closed curve. */
export function shapeIsClosed (shape: Obj): boolean {
  if (shape.kind === 'polygon') return true
  if (shape.kind === 'ellipse') return shape.startAngle === undefined && shape.sweep === undefined
  if (shape.kind === 'curve') return shape.closed === true
  return false
}

/**
 * An element's own band: `stacking.band` if it names one this version knows,
 * else its list's. A shape is in `filledShapes` when it is closed and has a
 * `style.fill`; with styling off it has no fill, so it is in `shapes`.
 */
export function bandOf (list: string, el: Obj, styleOn: boolean): Band {
  const stacking = isObj(el.stacking) ? el.stacking : {}
  if (isBand(stacking.band)) return stacking.band
  if (list === 'shapes') {
    const fill = styleOn && isObj(el.style) && typeof el.style.fill === 'string'
    return fill && shapeIsClosed(el) ? 'filledShapes' : 'shapes'
  }
  return LIST_BAND[list] ?? 'front'
}

/** The key for an element of a list. */
export function orderKey (list: string, el: Obj, styleOn: boolean): OrderKey {
  const stacking = isObj(el.stacking) ? el.stacking : {}
  return {
    band: bandOf(list, el, styleOn),
    order: num(stacking.order),
    area: roundArea(planArea(list, el)),
    id: String(el.id)
  }
}

/** The key for text the renderer adds for an element (a room's or area's name, an item's label): `labels`, order 0, area 0. */
export function addedTextKey (id: string): OrderKey {
  return { band: 'labels', order: 0, area: 0, id }
}

export function roundArea (a: number): number {
  const r = Math.round(a * 1000) / 1000
  return r === 0 ? 0 : r
}

/** Sorts by band, order, larger area first, then id by code unit. */
export function compareOrder (a: OrderKey, b: OrderKey): number {
  return (BAND_INDEX.get(a.band)! - BAND_INDEX.get(b.band)!) ||
    (a.order - b.order) ||
    (b.area - a.area) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function polygonArea (poly: unknown): number {
  if (!isObj(poly) || !Array.isArray(poly.outer)) return 0
  let a = Math.abs(signedArea(poly.outer as Vec2[]))
  if (Array.isArray(poly.holes)) for (const h of poly.holes) if (Array.isArray(h)) a -= Math.abs(signedArea(h as Vec2[]))
  return Math.max(0, a)
}

/** The tolerance a closed curve is flattened to for its area, in metres. */
export const CURVE_FLATTENING = 0.001
const MAX_PIECES_PER_SEGMENT = 1000

/** The points of a curve flattened so no chord strays more than CURVE_FLATTENING from the curve. */
export function flattenCurve (points: readonly Obj[], closed: boolean): Vec2[] {
  const out: Vec2[] = []
  const n = points.length
  const pairs = closed ? n : n - 1
  for (let i = 0; i < pairs; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    const p0 = a.at as Vec2
    const p3 = b.at as Vec2
    const out0 = (a.out as Vec2 | undefined) ?? [0, 0]
    const in1 = (b.in as Vec2 | undefined) ?? [0, 0]
    const p1: Vec2 = [p0[0] + out0[0], p0[1] + out0[1]]
    const p2: Vec2 = [p3[0] + in1[0], p3[1] + in1[1]]
    // A chord of a cubic over a parameter step h strays at most h²/8 × max|B''|,
    // and |B''| ≤ 6 × the larger second difference of the control points.
    const dd = Math.max(
      Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]),
      Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]))
    const pieces = Math.min(MAX_PIECES_PER_SEGMENT, Math.max(1, Math.ceil(Math.sqrt(0.75 * dd / CURVE_FLATTENING))))
    if (i === 0) out.push(p0)
    for (let k = 1; k <= pieces; k++) out.push(bezierAt(p0, p1, p2, p3, k / pieces))
  }
  if (closed && out.length > 1) out.pop()
  return out
}

/**
 * Plan area for drawing order: an item's width × depth; an image's width ×
 * height; a polygon shape's, an area's, a floor opening's or a worktop's
 * enclosed area less holes; a whole ellipse's π·rx·ry; a closed curve's,
 * flattened; every other element's 0.
 */
export function planArea (list: string, el: Obj): number {
  switch (list) {
    case 'items': return num(el.width) * num(el.depth)
    case 'images': return num(el.width) * num(el.height)
    case 'areas': case 'floorOpenings': case 'worktops': return polygonArea(el.polygon)
    case 'shapes':
      if (!shapeIsClosed(el)) return 0
      if (el.kind === 'polygon') return polygonArea(el)
      if (el.kind === 'ellipse') return Math.PI * num(el.radiusX) * num(el.radiusY)
      if (el.kind === 'curve' && Array.isArray(el.points)) return Math.abs(signedArea(flattenCurve(el.points as Obj[], true)))
      return 0
    default: return 0
  }
}
