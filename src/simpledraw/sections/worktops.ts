// Kitchen worktops. SimpleDraw has no worktop element: in 3D it puts a slab on
// every kitchen cabinet and sink, its top at the unit's height. OFP keeps worktops
// as elements of their own, whose `elevation` is the top surface and whose
// underside is `elevation` less `thickness`, resting on units whose height
// excludes it. Forward, each run of units (footprints that meet, at one top, in
// one worktop colour) becomes one worktop: the outline of the units together, at
// their top, in their colour. Backward, a worktop that rests on a run of units and
// whose outline is theirs is absorbed into them: its colour becomes each unit's
// worktop colour. See DESIGN-NOTES.md, "Worktops".

import { ringIssues } from '../../ofp/checks.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { cosDeg, mod360, roundAngle, roundLength, sinDeg } from '../../util/round.ts'
import { colourKey, ofpColour } from '../colour.ts'
import { LENGTH_EPSILON, WORKTOP_ELEVATION_TOLERANCE, WORKTOP_RUN, WORKTOP_SLAB } from '../constants.ts'
import { UNIT_TYPES, defaultHeight, defaultWorktopColour, resolvedBase, resolvedHeight, resolvedWorktopColour, sdTypeOf, type ItemContext } from './items.ts'

type Pt = [number, number]
const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is Pt => Array.isArray(v) && v.length === 2 && v.every(isNumber)

// OFP's default worktop top and thickness (m).
const OFP_ELEVATION = 0.9
const OFP_THICKNESS = 0.03

// ---- Footprints -----------------------------------------------------------------------

// A footprint in its frame: the item's rotation reduced to a quarter turn, under
// which its sides run along the axes. Two footprints can be joined only in one
// frame.
export interface Footprint { frame: number, x0: number, x1: number, y0: number, y1: number }

// A point turned anticlockwise by `deg` degrees about the origin.
const turn = ([x, y]: readonly [number, number], deg: number): Pt => {
  const c = cosDeg(deg)
  const s = sinDeg(deg)
  return [x * c - y * s, x * s + y * c]
}

// The footprint of an item with this centre, width, depth and OFP rotation
// (clockwise degrees).
export function footprintOf (position: readonly [number, number], width: number, depth: number, rotation: number): Footprint {
  const r = roundAngle(mod360(rotation))
  let frame = roundAngle(r % 90)
  if (frame === 90) frame = 0
  const quarter = ((Math.round((r - frame) / 90) % 4) + 4) % 4
  const [cx, cy] = turn(position, frame)
  const [hw, hd] = quarter % 2 === 1 ? [depth / 2, width / 2] : [width / 2, depth / 2]
  return { frame, x0: cx - hw, x1: cx + hw, y0: cy - hd, y1: cy + hd }
}

// The footprint's corners, in the drawing's axes.
const cornersOf = (f: Footprint): Pt[] => [[f.x0, f.y0], [f.x1, f.y0], [f.x1, f.y1], [f.x0, f.y1]].map(p => turn(p as Pt, -f.frame))

// Whether two footprints meet: in one frame, no further apart than WORKTOP_RUN
// either way, and alongside each other for more than that, so that footprints
// meeting only at a corner do not.
export function meet (a: Footprint, b: Footprint): boolean {
  if (a.frame !== b.frame) return false
  const tol = WORKTOP_RUN + LENGTH_EPSILON
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
  return ox >= -tol && oy >= -tol && (ox > tol || oy > tol)
}

// The groups of `items` joined by `joins`, each in the order of `items`, the
// groups in the order of their first member.
function groups<T> (items: readonly T[], joins: (a: T, b: T) => boolean): T[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) if (joins(items[i], items[j])) parent[find(j)] = find(i)
  }
  const out = new Map<number, T[]>()
  items.forEach((it, i) => {
    const g = find(i)
    out.set(g, [...(out.get(g) ?? []), it])
  })
  return [...out.values()]
}

// ---- Outlines ----------------------------------------------------------------------------

export interface Outline { outer: Pt[], holes: Pt[][] }

// Each value replaced by the least of the values within WORKTOP_RUN of it, chained,
// so that edges that nearly meet meet.
function snapped (values: number[]): Map<number, number> {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  const out = new Map<number, number>()
  let first = sorted[0]
  sorted.forEach((v, i) => {
    if (i > 0 && v - sorted[i - 1] > WORKTOP_RUN + LENGTH_EPSILON) first = v
    out.set(v, first)
  })
  return out
}

const signedArea = (ring: readonly Pt[]): number =>
  ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + p[0] * q[1] - q[0] * p[1] }, 0) / 2

// The outline of footprints in one frame taken together, gaps and overlaps up to
// WORKTOP_RUN closed, in the drawing's axes, rounded to OFP's length precision.
// Undefined when they do not make one outline OFP can hold (they fall apart, or meet
// only at a point).
export function outlineOf (fps: readonly Footprint[]): Outline | undefined {
  if (fps.length === 0) return undefined
  const frame = fps[0].frame
  if (fps.some(f => f.frame !== frame)) return undefined
  const sx = snapped(fps.flatMap(f => [f.x0, f.x1]))
  const sy = snapped(fps.flatMap(f => [f.y0, f.y1]))
  const rects = fps.map(f => ({ x0: sx.get(f.x0)!, x1: sx.get(f.x1)!, y0: sy.get(f.y0)!, y1: sy.get(f.y1)! }))
  const xs = [...new Set(rects.flatMap(r => [r.x0, r.x1]))].sort((a, b) => a - b)
  const ys = [...new Set(rects.flatMap(r => [r.y0, r.y1]))].sort((a, b) => a - b)
  const covered = (i: number, j: number): boolean =>
    i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && rects.some(r => r.x0 <= xs[i] && xs[i + 1] <= r.x1 && r.y0 <= ys[j] && ys[j + 1] <= r.y1)
  // The cells' boundary, each edge with the covered side on its left.
  const next = new Map<string, [number, number][]>()
  const key = (i: number, j: number): string => `${i},${j}`
  const edge = (a: [number, number], b: [number, number]): void => { next.set(key(...a), [...(next.get(key(...a)) ?? []), b]) }
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!covered(i, j)) continue
      if (!covered(i, j - 1)) edge([i, j], [i + 1, j])
      if (!covered(i + 1, j)) edge([i + 1, j], [i + 1, j + 1])
      if (!covered(i, j + 1)) edge([i + 1, j + 1], [i, j + 1])
      if (!covered(i - 1, j)) edge([i, j + 1], [i, j])
    }
  }
  // A corner two loops pass through: the outline meets itself at a point.
  if ([...next.values()].some(v => v.length > 1)) return undefined
  const loops: Pt[][] = []
  const seen = new Set<string>()
  for (const start of next.keys()) {
    if (seen.has(start)) continue
    const loop: [number, number][] = []
    let at = start
    while (!seen.has(at)) {
      seen.add(at)
      const [i, j] = at.split(',').map(Number)
      loop.push([i, j])
      const [b] = next.get(at)!
      at = key(...b)
    }
    // Only the corners: drop each point where the outline runs straight on.
    const corners = loop.filter((p, k) => {
      const a = loop[(k + loop.length - 1) % loop.length]
      const b = loop[(k + 1) % loop.length]
      return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0
    })
    loops.push(corners.map(([i, j]) => turn([xs[i], ys[j]], -frame).map(roundLength) as Pt))
  }
  const outers = loops.filter(l => signedArea(l) > 0)
  if (outers.length !== 1) return undefined
  const outline: Outline = { outer: outers[0], holes: loops.filter(l => signedArea(l) < 0) }
  const polygon: JsonObject = { outer: outline.outer }
  if (outline.holes.length > 0) polygon.holes = outline.holes
  return ringIssues({ worktops: [{ id: 'w', polygon }] }).length === 0 ? outline : undefined
}

const polygonOf = (o: Outline): JsonObject => (o.holes.length > 0 ? { outer: o.outer, holes: o.holes } : { outer: o.outer })

// ---- Forward ----------------------------------------------------------------------------

// A kitchen unit as the forward rule reads it: its footprint, its top (its height
// off the floor and its height, which includes the slab), and its worktop colour.
interface SdUnit { id: string, fp: Footprint, top: number, base: number, height: number, colour: string }

// The run's worktop: its id from the run's first unit, its outline the units', its
// top theirs, its finish their worktop colour; OFP's default thickness is
// SimpleDraw's slab.
function worktopOf (run: readonly SdUnit[], outline: Outline): JsonObject {
  const u = run[0]
  const w: JsonObject = { id: `${u.id}.worktop`, polygon: polygonOf(outline) }
  const top = u.base === 0 ? u.height : roundLength(u.base + u.height)
  if (top !== OFP_ELEVATION) w.elevation = top
  const color = ofpColour(u.colour)
  if (color !== undefined) w.finish = { color }
  return w
}

// The worktops of a drawing's kitchen units, from the units as the app loads them
// and their cores, in the order of their first unit: one per run. A unit whose
// core has no height (its height is no more than the slab) gets none. Each worktop
// must be one the backward rule, run on all the units, absorbs into exactly its
// own run: a run whose worktop is not (its units make no outline OFP can hold, or
// lie under another run's outline) gets one worktop per unit instead, and a unit
// whose own worktop is not gets none.
export function forwardWorktops (items: readonly JsonObject[], ctx: ItemContext, core: ReadonlyMap<string, JsonObject>): JsonObject[] {
  const units: SdUnit[] = []
  const ofp: OfpUnit[] = []
  for (const it of items) {
    const o = core.get(it.id as string)
    if (o === undefined || !UNIT_TYPES.has(it.itemType as string) || !isNumber(o.height)) continue
    const u = ofpUnit(it.id as string, o, ctx)
    if (u === undefined) continue
    const base = resolvedBase(it, ctx)
    const height = resolvedHeight(it, ctx)!
    units.push({ id: it.id as string, fp: u.fp, base, height, top: base + height, colour: resolvedWorktopColour(it, ctx) })
    ofp.push(u)
  }
  const order = new Map(units.map((u, i) => [u.id, i]))
  let plan = groups(units, (a, b) => a.top === b.top && colourKey(a.colour) === colourKey(b.colour) && meet(a.fp, b.fp))
  for (;;) {
    const made = plan.map(run => {
      const outline = outlineOf(run.map(u => u.fp))
      return outline === undefined ? undefined : worktopOf(run, outline)
    })
    const written = made.filter((w): w is JsonObject => w !== undefined)
    const found = worktopRuns(written, ofp)
    let k = 0
    const next: SdUnit[][] = []
    let settled = true
    plan.forEach((run, i) => {
      const got = made[i] === undefined ? undefined : found[k++]
      if (got !== undefined && got.length === run.length && got.every((u, j) => u.key === run[j].id)) next.push(run)
      else {
        settled = false
        if (run.length > 1) next.push(...run.map(u => [u]))
      }
    })
    if (settled) return written
    plan = next.sort((a, b) => order.get(a[0].id)! - order.get(b[0].id)!)
  }
}

// ---- Backward ---------------------------------------------------------------------------

// A kitchen unit as the backward rule reads it from OFP core: who it is, its
// footprint, and its top as OFP places it (its elevation and its height, which
// excludes the worktop; with no height, the drawing's default less the slab).
export interface OfpUnit { key: string, fp: Footprint, top: number }

export function ofpUnit (key: string, o: JsonObject, ctx: ItemContext): OfpUnit | undefined {
  const type = sdTypeOf(o)
  const fp = unitFootprint(o)
  if (type === undefined || fp === undefined) return undefined
  const height = isNumber(o.height) ? o.height : defaultHeight(type.itemType, ctx)! - WORKTOP_SLAB
  const elevation = isNumber(o.elevation) ? o.elevation : 0
  return { key, fp, top: elevation + height }
}

// The footprint of an OFP item that is a kitchen unit with a position and a size.
function unitFootprint (o: JsonObject): Footprint | undefined {
  const type = sdTypeOf(o)
  if (type === undefined || !UNIT_TYPES.has(type.itemType)) return undefined
  if (!isPoint(o.position) || !isNumber(o.width) || !isNumber(o.depth)) return undefined
  return footprintOf(o.position, o.width, o.depth, isNumber(o.rotation) ? o.rotation : 0)
}

// A worktop's outline as OFP holds it, if it is one: an outer ring and any holes,
// each of at least three points.
function ringsOf (w: JsonObject): Pt[][] | undefined {
  const p = w.polygon
  if (!isJsonObject(p)) return undefined
  const ring = (r: Json | undefined): r is Pt[] => Array.isArray(r) && r.length >= 3 && r.every(isPoint)
  if (!ring(p.outer)) return undefined
  const holes = Array.isArray(p.holes) ? p.holes : []
  if (!holes.every(ring)) return undefined
  return [p.outer, ...(holes as Pt[][])]
}

const segmentDistance = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
const edgesOf = (rings: readonly Pt[][]): [Pt, Pt][] => rings.flatMap(r => r.map((p, i) => [p, r[(i + 1) % r.length]] as [Pt, Pt]))
const toBoundary = (p: Pt, edges: readonly [Pt, Pt][]): number => Math.min(...edges.map(([a, b]) => segmentDistance(p, a, b)))

// Whether a point is inside the rings (even-odd), or within WORKTOP_RUN of their
// edges.
function within (p: Pt, rings: readonly Pt[][], edges: readonly [Pt, Pt][]): boolean {
  let inside = false
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]
      const [xj, yj] = r[j]
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside || toBoundary(p, edges) <= WORKTOP_RUN + LENGTH_EPSILON
}

// Whether two outlines lie within WORKTOP_RUN of each other: every point of each
// one's edges is within that of the other's edges, sampled finely enough along
// each edge that the test is good to a small fraction of the tolerance.
function sameOutline (a: readonly Pt[][], b: readonly Pt[][]): boolean {
  const step = WORKTOP_RUN / 20
  const close = (from: readonly Pt[][], to: readonly Pt[][]): boolean => {
    const edges = edgesOf(to)
    for (const [p, q] of edgesOf(from)) {
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step))
      for (let k = 0; k <= n; k++) {
        const pt: Pt = [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]
        if (toBoundary(pt, edges) > WORKTOP_RUN + LENGTH_EPSILON) return false
      }
    }
    return true
  }
  return close(a, b) && close(b, a)
}

// The underside of a worktop as OFP places it: its top less its thickness.
export const undersideOf = (w: JsonObject): number =>
  (isNumber(w.elevation) ? w.elevation : OFP_ELEVATION) - (isNumber(w.thickness) ? w.thickness : OFP_THICKNESS)

// Whether a unit's footprint lies on a worktop's outline: each of its corners
// within it.
const onOutline = (fp: Footprint, rings: readonly Pt[][], edges: readonly [Pt, Pt][]): boolean => cornersOf(fp).every(p => within(p, rings, edges))

// The run of units a worktop is: of the `units` it lies over that its underside
// rests on (within WORKTOP_ELEVATION_TOLERANCE of their top), the one run they make,
// when its outline is the worktop's within WORKTOP_RUN. Undefined if there is no
// such run.
export function matchWorktop (w: JsonObject, units: readonly OfpUnit[]): OfpUnit[] | undefined {
  const rings = ringsOf(w)
  if (rings === undefined) return undefined
  const edges = edgesOf(rings)
  const under = undersideOf(w)
  const on = units.filter(u => Math.abs(u.top - under) <= WORKTOP_ELEVATION_TOLERANCE + LENGTH_EPSILON && onOutline(u.fp, rings, edges))
  const runs = groups(on, (a, b) => meet(a.fp, b.fp))
  if (runs.length !== 1) return undefined
  const outline = outlineOf(runs[0].map(u => u.fp))
  if (outline === undefined || !sameOutline([outline.outer, ...outline.holes], rings)) return undefined
  return runs[0]
}

// The first worktop in `worktops` a unit lies on, by outline alone: the worktop
// whose properties a unit's rebuild reads, so its fingerprint covers them.
export function worktopOver (o: JsonObject, worktops: readonly Json[]): JsonObject | undefined {
  const fp = unitFootprint(o)
  if (fp === undefined) return undefined
  return worktops.find((w): w is JsonObject => {
    if (!isJsonObject(w)) return false
    const rings = ringsOf(w)
    if (rings === undefined) return false
    return onOutline(fp, rings, edgesOf(rings))
  })
}

// The run of units each worktop is, in order, each unit absorbed into the first
// worktop that is its run's; undefined for a worktop that is no run of units.
export function worktopRuns (worktops: readonly JsonObject[], units: readonly OfpUnit[]): (OfpUnit[] | undefined)[] {
  const taken = new Set<string>()
  return worktops.map(w => {
    const run = matchWorktop(w, units.filter(u => !taken.has(u.key)))
    for (const u of run ?? []) taken.add(u.key)
    return run
  })
}

// The worktop colour an absorbed worktop gives its units: its finish's colour when
// that differs from the drawing's default worktop colour; none otherwise.
export function absorbedColour (w: JsonObject, ctx: ItemContext): string | undefined {
  const c = isJsonObject(w.finish) ? ofpColour(w.finish.color) : undefined
  return c !== undefined && colourKey(c) !== colourKey(defaultWorktopColour(ctx)) ? c : undefined
}
