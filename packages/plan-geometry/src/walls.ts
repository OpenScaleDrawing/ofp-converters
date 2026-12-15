// Each wall's polygon, face ends and edge flags, from its two end regions.

import { keptIntervals, mergeCuts, noteGaps, readGaps } from './gaps.ts'
import { buildTopology, endKey, EPS, readWalls, type WallRec } from './links.ts'
import {
  buildJoints, clampPL, constantPL, COLLINEAR, evalPL, fromFrame, memberPath, pathToFace, pathToPL, toFrame,
  type Frame, type Joined, type PL
} from './regions.ts'
import type { FaceEnds, Note, PlanGeometry, PlanInput, Ring, RingEdge, WallEndName, WallGeometry } from './types.ts'
import { cross, distance, dot, length, sub, type Vec2 } from './vec.ts'

/** One end's region: its boundary function (t = f(s)), and where each face ends there. */
interface EndRegion {
  readonly f: PL
  /** For a zero-width wall, the t at which its line ends here. */
  readonly lineT: number
  readonly linePoint: Vec2
  readonly faceT: { readonly left: number, readonly right: number }
  readonly facePoint: { readonly left: Vec2, readonly right: Vec2 }
}

export function computePlanGeometry (input: PlanInput): PlanGeometry {
  const notes: Note[] = []
  const plan: PlanInput = input !== null && typeof input === 'object' ? input : { walls: [] }
  const walls = readWalls(plan, notes)
  const topo = buildTopology(plan, walls, notes)
  const joined = buildJoints(topo, notes)
  const { cuts, frames: gapFrames } = readGaps(plan.gaps, walls, joined.frames, notes)

  const partners: Array<Set<number>> = walls.map(() => new Set<number>())
  for (const j of joined.joints) {
    for (const a of j.members) for (const b of j.members) if (a.wall !== b.wall) partners[a.wall].add(b.wall)
  }
  for (const [key, other] of topo.tEnds) {
    const wall = Number(key.split(':')[0])
    partners[wall].add(other)
    partners[other].add(wall)
  }

  const built: Array<{ status: WallGeometry['status'], rings: Vec2[][], lines: Array<[Vec2, Vec2]>, faceEnds: WallGeometry['faceEnds'] }> = []
  for (const w of walls) {
    const f = joined.frames[w.index]
    if (!w.usable || f === null) {
      built.push({ status: 'dropped', rings: [], lines: [], faceEnds: { left: 'none', right: 'none' } })
      continue
    }
    const startR = endRegion(w, f, 'start', joined, topo.tEnds, walls, notes)
    const endR = endRegion(w, f, 'end', joined, topo.tEnds, walls, notes)
    const faceEnds = {
      left: faceEndsOf(startR.faceT.left, endR.faceT.left, startR.facePoint.left, endR.facePoint.left),
      right: faceEndsOf(startR.faceT.right, endR.faceT.right, startR.facePoint.right, endR.facePoint.right)
    }
    const kept = keptIntervals(mergeCuts(cuts[w.index]))
    if (w.zeroWidth) {
      noteGaps(w, f, cuts[w.index], startR.lineT, endR.lineT, notes)
      const lines: Array<[Vec2, Vec2]> = []
      if (endR.lineT - startR.lineT > EPS) {
        for (const [a, b] of kept) {
          const lo = Math.max(a, startR.lineT)
          const hi = Math.min(b, endR.lineT)
          if (hi - lo > EPS) {
            lines.push([lo === startR.lineT ? startR.linePoint : fromFrame(f, lo, 0), hi === endR.lineT ? endR.linePoint : fromFrame(f, hi, 0)])
          }
        }
        built.push({ status: 'line', rings: [], lines, faceEnds })
      } else {
        notes.push({ code: 'wall-empty', wall: w.id, message: `wall ${w.id}: its joins leave nothing of it; not drawn` })
        built.push({ status: 'dropped', rings: [], lines: [], faceEnds })
      }
      continue
    }
    noteGaps(w, f, cuts[w.index], startR.f, endR.f, notes)
    if (regionBetween(f, startR.f, endR.f).length === 0) {
      notes.push({ code: 'wall-empty', wall: w.id, message: `wall ${w.id}: its joins leave nothing of it; not drawn` })
      built.push({ status: 'dropped', rings: [], lines: [], faceEnds })
      continue
    }
    const rings: Vec2[][] = []
    for (const [a, b] of kept) {
      const lo = Number.isFinite(a) ? clampPL(startR.f, a, false) : startR.f
      const hi = Number.isFinite(b) ? clampPL(endR.f, b, true) : endR.f
      rings.push(...regionBetween(f, lo, hi))
    }
    rings.sort((p, q) => {
      const a = toFrame(f, p[0])
      const b = toFrame(f, q[0])
      return a.t - b.t || a.s - b.s
    })
    built.push({ status: 'polygon', rings, lines: [], faceEnds })
  }

  const result: WallGeometry[] = walls.map((w, i) => {
    const b = built[i]
    const rings: Ring[] = b.rings.map(points => ({ points, edges: flagEdges(points, i, partners[i], built, walls) }))
    return { id: w.id, status: b.status, rings, lines: b.lines, faceEnds: b.faceEnds }
  })
  return { walls: result, gaps: gapFrames, notes }
}

function faceEndsOf (t0: number, t1: number, p0: Vec2, p1: Vec2): FaceEnds {
  return t1 - t0 > EPS ? [p0, p1] : 'none'
}

function endRegion (
  w: WallRec, f: Frame, at: WallEndName, joined: Joined, tEnds: Map<string, number>, walls: WallRec[], notes: Note[]
): EndRegion {
  const s0 = -w.rw
  const s1 = w.lw
  const own = at === 'start' ? 0 : f.L
  const square = (): EndRegion => ({
    f: constantPL(s0, s1, own),
    lineT: own,
    linePoint: at === 'start' ? f.S : f.E,
    faceT: { left: own, right: own },
    facePoint: { left: fromFrame(f, own, s1), right: fromFrame(f, own, s0) }
  })

  const place = joined.at.get(endKey(w.index, at))
  if (place !== undefined) {
    const j = joined.joints[place[0]]
    const k = place[1]
    const n = j.members.length
    const m = j.members[k]
    const ccw = pathToFace(j.P, j.pairs[k], m, 1)
    const cw = pathToFace(j.P, j.pairs[(k - 1 + n) % n], m, -1)
    const ccwEnd = ccw[ccw.length - 1]
    const cwEnd = cw[cw.length - 1]
    // At the start, counter-clockwise of the direction is the left; at the end, the right.
    const left = at === 'start' ? ccwEnd : cwEnd
    const right = at === 'start' ? cwEnd : ccwEnd
    const tl = toFrame(f, left).t
    const tr = toFrame(f, right).t
    const pf = w.zeroWidth ? constantPL(0, 0, own) : pathToPL(f, w, memberPath(j, k), own)
    // A line ends at whichever of its two joined faces is further in.
    const lineT = at === 'start' ? Math.max(tl, tr) : Math.min(tl, tr)
    const linePoint = lineT === tl ? left : right
    return { f: pf, lineT, linePoint, faceT: { left: tl, right: tr }, facePoint: { left, right } }
  }

  const otherIndex = tEnds.get(endKey(w.index, at))
  if (otherIndex !== undefined) {
    const o = walls[otherIndex]
    const of = joined.frames[otherIndex] as Frame
    const far = at === 'start' ? f.E : f.S
    let side = cross(of.u, sub(far, of.S))
    if (Math.abs(side) <= EPS) side = cross(of.u, sub(fromFrame(f, f.L / 2, 0), of.S))
    const cu = cross(of.u, f.u)
    if (Math.abs(side) <= EPS || Math.abs(cu) < Math.sin(COLLINEAR)) {
      notes.push({ code: 't-parallel', wall: w.id, other: o.id, message: `wall ${w.id}: meets ${o.id} in a T within 3° of parallel; its ${at} is left square` })
      return square()
    }
    const sgn = side > 0 ? 1 : -1
    if ((at === 'start' && sgn * cu <= 0) || (at === 'end' && sgn * cu >= 0)) {
      notes.push({ code: 't-toward-wall', wall: w.id, other: o.id, message: `wall ${w.id}: runs toward ${o.id} at its T; its ${at} is left square` })
      return square()
    }
    const nearW = sgn > 0 ? o.lw : o.rw
    const c0 = cross(of.u, sub(f.S, of.S))
    const cn = cross(of.u, f.n)
    const tAt = (s: number): number => (sgn * nearW - c0 - s * cn) / cu
    const tl = tAt(s1)
    const tr = tAt(s0)
    const pf: PL = w.zeroWidth ? constantPL(0, 0, tAt(0)) : [{ s: s0, t: tr, w: null }, { s: s1, t: tl, w: null }]
    return { f: pf, lineT: tAt(0), linePoint: fromFrame(f, tAt(0), 0), faceT: { left: tl, right: tr }, facePoint: { left: fromFrame(f, tl, s1), right: fromFrame(f, tr, s0) } }
  }
  return square()
}

/**
 * The set lower(s) <= t <= upper(s), s in the strip, as counter-clockwise
 * rings in plan coordinates, cleaned. Empty when it has no area.
 */
export function regionBetween (f: Frame, lower: PL, upper: PL): Vec2[][] {
  const s0 = lower[0].s
  const s1 = lower[lower.length - 1].s
  const ss = [...lower.map(p => p.s), ...upper.map(p => p.s)].sort((a, b) => a - b)
  const xs: number[] = []
  for (const s of ss) if (xs.length === 0 || s - xs[xs.length - 1] > 1e-12) xs.push(s)
  xs[0] = s0
  xs[xs.length - 1] = s1
  const g = (s: number): number => evalPL(upper, s) - evalPL(lower, s)
  const refined: number[] = []
  for (let i = 0; i < xs.length; i++) {
    if (i > 0) {
      const ga = g(xs[i - 1])
      const gb = g(xs[i])
      if ((ga > EPS && gb < -EPS) || (ga < -EPS && gb > EPS)) refined.push(xs[i - 1] + (xs[i] - xs[i - 1]) * ga / (ga - gb))
    }
    refined.push(xs[i])
  }
  const gv = refined.map(g)
  const rings: Vec2[][] = []
  let i = 0
  while (i < refined.length - 1) {
    if (Math.max(gv[i], gv[i + 1]) <= EPS) { i++; continue }
    // A run of intervals with area, unbroken by a point where the two functions meet.
    let j = i + 1
    while (j < refined.length - 1 && gv[j] > EPS && Math.max(gv[j], gv[j + 1]) > EPS) j++
    const ring = buildRing(f, lower, upper, refined[i], refined[j])
    if (ring) rings.push(ring)
    i = j
  }
  return rings
}

function pointOn (f: Frame, fn: PL, s: number): Vec2 {
  for (const p of fn) if (Math.abs(p.s - s) <= 1e-12 && p.w !== null) return p.w
  return fromFrame(f, evalPL(fn, s), s)
}

function buildRing (f: Frame, lower: PL, upper: PL, sa: number, sb: number): Vec2[] | null {
  const inner = (fn: PL): PL => fn.filter(p => p.s > sa + 1e-12 && p.s < sb - 1e-12)
  const pts: Vec2[] = [pointOn(f, lower, sa), pointOn(f, upper, sa)]
  for (const p of inner(upper)) pts.push(p.w ?? fromFrame(f, p.t, p.s))
  pts.push(pointOn(f, upper, sb), pointOn(f, lower, sb))
  for (const p of inner(lower).slice().reverse()) pts.push(p.w ?? fromFrame(f, p.t, p.s))
  const clean = cleanRing(pts)
  if (clean.length < 3 || ringArea(clean) <= EPS * EPS) return null
  // Start from the vertex least far along the wall; ties, the rightmost.
  let best = 0
  for (let i = 1; i < clean.length; i++) {
    const a = toFrame(f, clean[i])
    const b = toFrame(f, clean[best])
    if (a.t < b.t - EPS || (Math.abs(a.t - b.t) <= EPS && a.s < b.s)) best = i
  }
  return [...clean.slice(best), ...clean.slice(0, best)]
}

/** Removes coincident vertices, zero-area spikes and vertices on a straight run. */
export function cleanRing (input: Vec2[]): Vec2[] {
  const pts = input.slice()
  for (let changed = true; changed && pts.length >= 3;) {
    changed = false
    for (let i = 0; i < pts.length && pts.length >= 3; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length]
      const cur = pts[i]
      const next = pts[(i + 1) % pts.length]
      const base = sub(next, prev)
      const bl = length(base)
      const off = bl <= EPS ? distance(cur, prev) : Math.abs(cross(base, sub(cur, prev))) / bl
      if (distance(cur, prev) <= EPS || off <= EPS) {
        pts.splice(i, 1)
        changed = true
        i--
      }
    }
  }
  return pts.length >= 3 ? pts : []
}

export function ringArea (pts: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) a += cross(pts[i], pts[(i + 1) % pts.length])
  return a / 2
}

/** Splits each edge where what it lies along changes, and flags each piece. */
function flagEdges (
  points: Vec2[], self: number, partners: Set<number>,
  built: Array<{ status: WallGeometry['status'], rings: Vec2[][] }>, walls: WallRec[]
): RingEdge[] {
  const others = [...partners].sort((a, b) => a - b).filter(i => walls[i].filled && built[i].status === 'polygon')
  const edges: RingEdge[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const ab = sub(b, a)
    const len = length(ab)
    const dir: Vec2 = [ab[0] / len, ab[1] / len]
    const spans: Array<[number, number, string]> = []
    for (const o of others) {
      for (const ring of built[o].rings) {
        for (let k = 0; k < ring.length; k++) {
          const p = ring[k]
          const q = ring[(k + 1) % ring.length]
          if (Math.abs(cross(dir, sub(p, a))) > EPS || Math.abs(cross(dir, sub(q, a))) > EPS) continue
          const u = Math.max(0, Math.min(dot(sub(p, a), dir), dot(sub(q, a), dir)))
          const v = Math.min(len, Math.max(dot(sub(p, a), dir), dot(sub(q, a), dir)))
          if (v - u > EPS) spans.push([u, v, walls[o].id])
        }
      }
    }
    const cuts: number[] = []
    for (const c of spans.flatMap(s => [s[0], s[1]]).sort((x, y) => x - y)) {
      if (c > EPS && c < len - EPS && (cuts.length === 0 || c - cuts[cuts.length - 1] > EPS)) cuts.push(c)
    }
    cuts.push(len)
    const at = (d: number): Vec2 => d <= 0 ? a : d >= len ? b : [a[0] + dir[0] * d, a[1] + dir[1] * d]
    let from = 0
    for (const c of cuts) {
      if (c - from <= EPS) continue
      const mid = (from + c) / 2
      const hit = spans.find(s => s[0] <= mid && mid <= s[1])
      const sharedWith = hit ? hit[2] : null
      const last = edges[edges.length - 1]
      if (last && last.sharedWith === sharedWith && from > 0 && Math.abs(cross(dir, sub(last.to, last.from))) <= EPS * len) {
        edges[edges.length - 1] = { from: last.from, to: at(c), sharedWith }
      } else {
        edges.push({ from: at(from), to: at(c), sharedWith })
      }
      from = c
    }
  }
  return edges
}
