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
import { LENGTH_EPSILON, WORKTOP_ELEVATION_TOLERANCE, WORKTOP_FRAME, WORKTOP_RUN, WORKTOP_SLAB } from '../constants.ts'
import { UNIT_TYPES, defaultHeight, defaultWorktopColour, resolvedBase, resolvedHeight, resolvedWorktopColour, sdTypeOf, type ItemContext } from './items.ts'

type Pt = [number, number]
const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is Pt => Array.isArray(v) && v.length === 2 && v.every(isNumber)

// OFP's default worktop top and thickness (m).
const OFP_ELEVATION = 0.9
export const OFP_THICKNESS = 0.03

// ---- Footprints -----------------------------------------------------------------------

// A footprint in its frame: the item's rotation reduced to a quarter turn, under
// which its sides run along the axes, with its centre and half sizes in that frame.
// Two footprints can be joined only in one frame: frames within WORKTOP_FRAME of
// each other count as one, and a footprint is then read in the other's.
export interface Footprint { frame: number, at: Pt, hw: number, hd: number, x0: number, x1: number, y0: number, y1: number }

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
  const [hw, hd] = quarter % 2 === 1 ? [depth / 2, width / 2] : [width / 2, depth / 2]
  return inFrame({ frame, at: [position[0], position[1]], hw, hd, x0: 0, x1: 0, y0: 0, y1: 0 }, frame)
}

// The footprint read in another frame: its sides swap axes when the frames are
// nearer an odd number of quarter turns apart than an even one.
function inFrame (f: Footprint, frame: number): Footprint {
  const [cx, cy] = turn(f.at, frame)
  const [hw, hd] = Math.round((frame - f.frame) / 90) % 2 === 0 ? [f.hw, f.hd] : [f.hd, f.hw]
  return { ...f, frame, hw, hd, x0: cx - hw, x1: cx + hw, y0: cy - hd, y1: cy + hd }
}

// Whether two frames count as one: within WORKTOP_FRAME of each other, a quarter
// turn being no turn.
const sameFrame = (a: number, b: number): boolean => {
  const d = Math.abs(a - b) % 90
  return Math.min(d, 90 - d) <= WORKTOP_FRAME + 1e-9
}

// A frame as a signed turn from another, a quarter turn being no turn: from -45 up to
// 45 degrees.
const frameFrom = (frame: number, from: number): number => ((((frame - from) % 90) + 135) % 90) - 45

// Frames that may share an outline: each within WORKTOP_FRAME of their middle.
const FRAME_SPREAD = 2 * (WORKTOP_FRAME + 1e-9)

// The frame footprints share, if they can: the middle of their frames, when every
// one is within WORKTOP_FRAME of it. Measured from the least frame, so that it does
// not depend on their order.
function frameOf (fps: readonly Footprint[]): number | undefined {
  const from = Math.min(...fps.map(f => f.frame))
  const turns = fps.map(f => frameFrom(f.frame, from))
  const lo = Math.min(...turns)
  const hi = Math.max(...turns)
  if (hi - lo > FRAME_SPREAD) return undefined
  return ((((from + (lo + hi) / 2) % 90) + 90) % 90)
}

// The footprint's corners, in the drawing's axes.
const cornersOf = (f: Footprint): Pt[] => [[f.x0, f.y0], [f.x1, f.y0], [f.x1, f.y1], [f.x0, f.y1]].map(p => turn(p as Pt, -f.frame))

// Whether two footprints meet: in one frame, no further apart than WORKTOP_RUN
// either way, and alongside each other for more than that, so that footprints
// meeting only at a corner do not.
export function meet (a: Footprint, other: Footprint): boolean {
  if (!sameFrame(a.frame, other.frame)) return false
  const b = inFrame(other, a.frame)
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

// The values in clusters, in order, none wider than `tol`: the values in order are
// split at their widest gap, and each part again, until no part is wider than
// `tol`. So where a cut falls depends on the gaps, not on where a cluster starts:
// two values close together stay together unless the values round them spread
// further than `tol` with no wider gap between. Of gaps equally wide, the cut is at
// the one nearest the middle of the part. Each value's cluster by its value.
function clusters (values: readonly number[], tol: number): Map<number, number[]> {
  const out = new Map<number, number[]>()
  const parts = [[...new Set(values)].sort((a, b) => a - b)]
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    if (part.length === 0) continue
    if (part.at(-1)! - part[0] <= tol) {
      for (const v of part) out.set(v, part)
      continue
    }
    const middle = (part[0] + part.at(-1)!) / 2
    let cut = 0
    for (let i = 1; i < part.length - 1; i++) {
      const gap = part[i + 1] - part[i]
      const best = part[cut + 1] - part[cut]
      const nearer = Math.abs((part[i] + part[i + 1]) / 2 - middle) < Math.abs((part[cut] + part[cut + 1]) / 2 - middle)
      if (gap > best + 1e-12 || (gap >= best - 1e-12 && nearer)) cut = i
    }
    parts.push(part.slice(0, cut + 1), part.slice(cut + 1))
  }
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
  const frame = frameOf(fps)
  if (frame === undefined) return undefined
  const inOne = fps.map(f => inFrame(f, frame))
  // Edges that nearly meet are moved apart onto their cluster's ends, lower edges to
  // its least value and upper edges to its greatest, so that gaps close and every
  // footprint stays inside the outline; no edge moves by more than WORKTOP_RUN.
  const tol = WORKTOP_RUN + LENGTH_EPSILON
  const cx = clusters(inOne.flatMap(f => [f.x0, f.x1]), tol)
  const cy = clusters(inOne.flatMap(f => [f.y0, f.y1]), tol)
  const lo = (c: Map<number, number[]>, v: number): number => c.get(v)![0]
  const hi = (c: Map<number, number[]>, v: number): number => c.get(v)!.at(-1)!
  const rects = inOne.map(f => ({ x0: lo(cx, f.x0), x1: hi(cx, f.x1), y0: lo(cy, f.y0), y1: hi(cy, f.y1) }))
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
// whose own worktop is not gets none. With them, the ids of the units a worktop is
// written over.
export function forwardWorktops (items: readonly JsonObject[], ctx: ItemContext, core: ReadonlyMap<string, JsonObject>): { worktops: JsonObject[], covered: Set<string> } {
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
  // Units that meet in one worktop colour are split by top and by frame, each among
  // themselves alone: tops within WORKTOP_ELEVATION_TOLERANCE are one top (the
  // import's own test), and frames are one frame when each is within WORKTOP_FRAME
  // of their middle. Those of one top and one frame that meet are a run.
  let plan = groups(units, (a, b) => colourKey(a.colour) === colourKey(b.colour) && meet(a.fp, b.fp)).flatMap(touching => {
    const tops = clusters(touching.map(u => u.top), WORKTOP_ELEVATION_TOLERANCE + LENGTH_EPSILON)
    const from = Math.min(...touching.map(u => u.fp.frame))
    const frames = clusters(touching.map(u => frameFrom(u.fp.frame, from)), FRAME_SPREAD)
    const partOf = (u: SdUnit): string => `${tops.get(u.top)![0]} ${frames.get(frameFrom(u.fp.frame, from))![0]}`
    return groups(touching, (a, b) => partOf(a) === partOf(b) && meet(a.fp, b.fp))
  }).sort((a, b) => order.get(a[0].id)! - order.get(b[0].id)!)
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
    if (settled) return { worktops: written, covered: new Set(plan.filter((_, i) => made[i] !== undefined).flatMap(run => run.map(u => u.id))) }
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

// The values t = lo to hi (an interval, or none) where v0 + t·dv lies from `min`
// to `max`.
function between (v0: number, dv: number, min: number, max: number): [number, number] | undefined {
  if (dv === 0) return v0 >= min && v0 <= max ? [-Infinity, Infinity] : undefined
  const a = (min - v0) / dv
  const b = (max - v0) / dv
  return a < b ? [a, b] : [b, a]
}

// The part of the edge p–q, as t from 0 (p) to 1 (q), that lies within r of the
// segment a–b: one interval or none, since the points within r of a segment make a
// convex shape. It is the points within r of either end, and those beside the
// segment within r of it.
function nearSegment (p: Pt, q: Pt, a: Pt, b: Pt, r: number): [number, number] | undefined {
  const dx = q[0] - p[0]
  const dy = q[1] - p[1]
  const parts: [number, number][] = []
  for (const c of [a, b]) {
    const fx = p[0] - c[0]
    const fy = p[1] - c[1]
    const qa = dx * dx + dy * dy
    const qb = 2 * (fx * dx + fy * dy)
    const qc = fx * fx + fy * fy - r * r
    if (qa === 0) {
      if (qc <= 0) parts.push([-Infinity, Infinity])
      continue
    }
    const disc = qb * qb - 4 * qa * qc
    if (disc < 0) continue
    const root = Math.sqrt(disc)
    parts.push([(-qb - root) / (2 * qa), (-qb + root) / (2 * qa)])
  }
  const ex = b[0] - a[0]
  const ey = b[1] - a[1]
  const length = Math.hypot(ex, ey)
  if (length > 0) {
    const ux = ex / length
    const uy = ey / length
    const along = between((p[0] - a[0]) * ux + (p[1] - a[1]) * uy, dx * ux + dy * uy, 0, length)
    const across = between((p[0] - a[0]) * uy - (p[1] - a[1]) * ux, dx * uy - dy * ux, -r, r)
    if (along !== undefined && across !== undefined && Math.max(along[0], across[0]) <= Math.min(along[1], across[1])) {
      parts.push([Math.max(along[0], across[0]), Math.min(along[1], across[1])])
    }
  }
  const lo = Math.max(0, Math.min(...parts.map(x => x[0])))
  const hi = Math.min(1, Math.max(...parts.map(x => x[1])))
  return parts.length > 0 && lo <= hi ? [lo, hi] : undefined
}

// Whether two outlines lie within WORKTOP_RUN of each other: every point of each
// one's edges is within that of the other's edges. Worked out exactly, edge by edge:
// the parts of an edge near each of the other outline's edges must cover it.
function sameOutline (a: readonly Pt[][], b: readonly Pt[][]): boolean {
  const r = WORKTOP_RUN + LENGTH_EPSILON
  const close = (from: readonly Pt[][], to: readonly Pt[][]): boolean => {
    const edges = edgesOf(to)
    return edgesOf(from).every(([p, q]) => {
      const parts = edges.map(([a, b]) => nearSegment(p, q, a, b, r)).filter((x): x is [number, number] => x !== undefined).sort((x, y) => x[0] - y[0])
      let covered = 0
      for (const [lo, hi] of parts) {
        if (lo > covered + 1e-12) return false
        covered = Math.max(covered, hi)
      }
      return covered >= 1 - 1e-12
    })
  }
  return close(a, b) && close(b, a)
}

// The underside of a worktop as OFP places it: its top less its thickness.
export const undersideOf = (w: JsonObject): number =>
  (isNumber(w.elevation) ? w.elevation : OFP_ELEVATION) - (isNumber(w.thickness) ? w.thickness : OFP_THICKNESS)

// Whether a worktop's underside rests on a unit's top.
const restsOn = (w: JsonObject, u: OfpUnit): boolean => Math.abs(u.top - undersideOf(w)) <= WORKTOP_ELEVATION_TOLERANCE + LENGTH_EPSILON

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
  const on = units.filter(u => restsOn(w, u) && onOutline(u.fp, rings, edges))
  const runs = groups(on, (a, b) => meet(a.fp, b.fp))
  if (runs.length !== 1) return undefined
  const outline = outlineOf(runs[0].map(u => u.fp))
  if (outline === undefined || !sameOutline([outline.outer, ...outline.holes], rings)) return undefined
  return runs[0]
}

// The first worktop in `worktops` that rests on a unit, as a worktop rests on its
// run: its underside on the unit's top, in the drawing's context, and the unit
// within its outline. That is the worktop whose properties the unit's rebuild
// reads, so its fingerprint covers them.
export function worktopOver (o: JsonObject, worktops: readonly Json[], ctx: ItemContext): JsonObject | undefined {
  const u = ofpUnit('', o, ctx)
  if (u === undefined) return undefined
  return worktops.find((w): w is JsonObject => {
    if (!isJsonObject(w)) return false
    const rings = ringsOf(w)
    if (rings === undefined || !restsOn(w, u)) return false
    return onOutline(u.fp, rings, edgesOf(rings))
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
