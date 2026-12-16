// End regions. Each wall is worked in its own frame: t along the reference
// line from start, s across it to the left. A wall's strip is s in [-rw, lw].
// Every end region, within the strip, is bounded by a path that crosses the
// strip from one face to the other with s never decreasing, so it is the
// graph of a function t = f(s): the start's region is t >= f, the end's
// t <= f. A wall's polygon is then the set between two such functions, which
// is always a simple polygon (or several).

import { EPS, endKey, type EndRef, type Topology, type WallRec } from './links.ts'
import type { Note, WallEndName } from './types.ts'
import { add, ccwAngle, cross, distance, dot, intersectLines, normalize, perp, scale, sub, type Vec2 } from './vec.ts'

const DEG = Math.PI / 180
/** Within this of straight, two walls step rather than mitre. */
export const COLLINEAR = 3 * DEG
/** Within this of straight, two walls whose mitre runs past the bevel distance also step. */
export const COLLINEAR_WIDE = 6 * DEG
/** A mitre longer than this many times the thicker wall's thickness is bevelled (convex side only). */
export const BEVEL_RATIO = 10

/** A wall's frame after joined ends have moved to their joint's point. */
export interface Frame {
  readonly S: Vec2
  readonly E: Vec2
  readonly u: Vec2
  readonly n: Vec2
  readonly L: number
}

export function toFrame (f: Frame, p: Vec2): { t: number, s: number } {
  const v = sub(p, f.S)
  return { t: dot(v, f.u), s: dot(v, f.n) }
}

export function fromFrame (f: Frame, t: number, s: number): Vec2 {
  return [f.S[0] + t * f.u[0] + s * f.n[0], f.S[1] + t * f.u[1] + s * f.n[1]]
}

/** A breakpoint of a boundary function, with its exact plan point when known. */
export interface BPoint { readonly s: number, readonly t: number, readonly w: Vec2 | null }
/** A piecewise-linear function t = f(s), breakpoints in strictly increasing s. */
export type PL = readonly BPoint[]

export function evalPL (f: PL, s: number): number {
  if (s <= f[0].s) return f[0].t
  for (let i = 1; i < f.length; i++) {
    if (s <= f[i].s) {
      const a = f[i - 1]
      const b = f[i]
      if (s === b.s) return b.t
      return a.t + (b.t - a.t) * (s - a.s) / (b.s - a.s)
    }
  }
  return f[f.length - 1].t
}

export function constantPL (s0: number, s1: number, t: number): PL {
  return [{ s: s0, t, w: null }, { s: s1, t, w: null }]
}

/** max(f, c) when upper is false, min(f, c) when true. */
export function clampPL (f: PL, c: number, upper: boolean): PL {
  const out: BPoint[] = []
  const keep = (t: number): boolean => upper ? t <= c : t >= c
  for (let i = 0; i < f.length; i++) {
    const p = f[i]
    if (i > 0) {
      const q = f[i - 1]
      if ((q.t - c) * (p.t - c) < 0) {
        const s = q.s + (p.s - q.s) * (c - q.t) / (p.t - q.t)
        if (s > q.s && s < p.s) out.push({ s, t: c, w: null })
      }
    }
    out.push(keep(p.t) ? p : { s: p.s, t: c, w: null })
  }
  return out
}

// ---------------------------------------------------------------------------
// Joints

export interface Member {
  readonly wall: number
  readonly at: WallEndName
  /** Unit direction away from the joint's point. */
  readonly d: Vec2
  /** The width on the counter-clockwise side of d, and on the clockwise side. */
  readonly ccwW: number
  readonly cwW: number
}

/**
 * The divider between members k and k+1 (k+1 counter-clockwise of k):
 * - `point`: both facing faces pass through P, so every boundary on that side is P;
 * - `mitre`: the divider runs from P through M, where the facing faces meet;
 * - `bevel`: from P along `dir` to C, then along the cut through C;
 * - `collinear`: a step, the ray from P along `dir`.
 */
export type Pair =
  | { readonly kind: 'point' }
  | { readonly kind: 'mitre', readonly M: Vec2 }
  | { readonly kind: 'bevel', readonly dir: Vec2, readonly M: Vec2, readonly C: Vec2 }
  | { readonly kind: 'collinear', readonly dir: Vec2 }

export interface Joint {
  readonly P: Vec2
  readonly members: Member[]
  readonly pairs: Pair[]
}

export interface Joined {
  readonly frames: Array<Frame | null>
  readonly joints: Joint[]
  /** `${wall}:${at}` → [joint index, member index]. */
  readonly at: Map<string, [number, number]>
}

/**
 * Forms each joint's point (the mean of its ends) and moves joined ends
 * there. Then, on the moved lines, an end leaving a joint in the same
 * direction as another leaves the joint (the later wall's); if that wall is
 * also joined to the same wall at its other end, it leaves that joint too,
 * so a doubled wall is drawn as two free walls rather than one hidden
 * inside the other. A joint left with one end dissolves. Then the dividers.
 */
export function buildJoints (topo: Topology, notes: Note[]): Joined {
  const walls = topo.walls
  const meanOf = (ends: EndRef[]): Vec2 => {
    let sx = 0
    let sy = 0
    for (const e of ends) {
      const p = e.at === 'start' ? walls[e.wall].start : walls[e.wall].end
      sx += p[0]; sy += p[1]
    }
    return [sx / ends.length, sy / ends.length]
  }
  const groups = topo.joints.map(j => ({ P: meanOf(j.ends), ends: j.ends.slice() }))
  // Each wall is in at most two groups (one per end).
  const groupsOf: number[][] = walls.map(() => [])
  groups.forEach((g, gi) => { for (const e of g.ends) groupsOf[e.wall].push(gi) })

  const framesFor = (): Array<Frame | null> => {
    const moved = new Map<string, Vec2>()
    for (const g of groups) if (g.ends.length >= 2) for (const e of g.ends) moved.set(endKey(e.wall, e.at), g.P)
    return walls.map(w => {
      if (!w.usable) return null
      const S = moved.get(endKey(w.index, 'start')) ?? w.start
      const E = moved.get(endKey(w.index, 'end')) ?? w.end
      const L = distance(S, E)
      // A joined wall shorter than the tolerance keeps its own direction.
      const u = L > EPS ? normalize(sub(E, S)) : normalize(sub(w.end, w.start))
      return { S, E, u, n: perp(u), L }
    })
  }
  const membersOf = (ends: EndRef[], frames: Array<Frame | null>): Member[] => sortEnds(ends.map(e => {
    const f = frames[e.wall] as Frame
    const w = walls[e.wall]
    const d = e.at === 'start' ? f.u : scale(f.u, -1)
    // Counter-clockwise of u is the left; of -u, the right.
    return { wall: e.wall, at: e.at, d, ccwW: e.at === 'start' ? w.lw : w.rw, cwW: e.at === 'start' ? w.rw : w.lw }
  }))
  const sameDirection = (a: Member, b: Member): boolean => Math.abs(cross(a.d, b.d)) < 1e-9 && dot(a.d, b.d) > 0
  const earlier = (a: EndRef, b: EndRef): boolean => a.wall < b.wall || (a.wall === b.wall && a.at === 'start' && b.at === 'end')

  // Same-direction ends are removed in passes, each linear in the plan: in
  // every joint, each run of neighbours leaving in one direction keeps only
  // its earliest end; a wall doubling the kept one leaves its other joint
  // too. A joint that lost ends takes the mean of those left. A pass can
  // only bring two directions together by moving a joint's point, so
  // further passes are rare; the count is capped, and anything left joins
  // as a degenerate pair, which never throws.
  let frames = framesFor()
  for (let pass = 0; pass < 4; pass++) {
    const changed = new Set<number>()
    groups.forEach((g, gi) => {
      if (g.ends.length < 2) return
      const members = membersOf(g.ends, frames)
      const n = members.length
      let first = 0
      while (first < n && sameDirection(members[(first - 1 + n) % n], members[first])) first++
      if (first === n) first = 0
      const leave: Array<[Member, Member]> = []
      for (let i = 0; i < n;) {
        const run = [members[(first + i) % n]]
        i++
        while (i < n && sameDirection(run[run.length - 1], members[(first + i) % n])) { run.push(members[(first + i) % n]); i++ }
        if (run.length < 2) continue
        const keep = run.reduce((k, m) => earlier(m, k) ? m : k)
        for (const m of run) if (m !== keep) leave.push([m, keep])
      }
      for (const [m, keep] of leave) {
        notes.push({ code: 'same-direction', wall: walls[m.wall].id, other: walls[keep.wall].id, message: `wall ${walls[m.wall].id}: leaves a joint in the same direction as ${walls[keep.wall].id}; its end is left square` })
        g.ends = g.ends.filter(e => !(e.wall === m.wall && e.at === m.at))
        changed.add(gi)
        for (const hi of groupsOf[m.wall]) {
          const h = groups[hi]
          if (hi === gi || !h.ends.some(e => e.wall === keep.wall) || !h.ends.some(e => e.wall === m.wall)) continue
          h.ends = h.ends.filter(e => e.wall !== m.wall)
          changed.add(hi)
          notes.push({ code: 'same-direction', wall: walls[m.wall].id, other: walls[keep.wall].id, message: `wall ${walls[m.wall].id}: doubles ${walls[keep.wall].id}; its other end is left square too` })
        }
      }
    })
    if (changed.size === 0) break
    for (const gi of changed) if (groups[gi].ends.length >= 2) groups[gi].P = meanOf(groups[gi].ends)
    frames = framesFor()
  }

  for (const w of walls) {
    const f = frames[w.index]
    if (f === null) continue
    for (const [at, from, to] of [['start', w.start, f.S], ['end', w.end, f.E]] as const) {
      const m = distance(from, to)
      if (m > 1e-6) notes.push({ code: 'end-moved', wall: w.id, message: `wall ${w.id}: its ${at} moved ${Math.round(m * 1e6) / 1e6} m to the point where its joined ends meet` })
    }
  }

  const joints: Joint[] = []
  const at = new Map<string, [number, number]>()
  for (const g of groups) {
    if (g.ends.length < 2) continue
    const members = membersOf(g.ends, frames)
    const pairs: Pair[] = []
    for (let k = 0; k < members.length; k++) {
      pairs.push(makePair(g.P, members[k], members[(k + 1) % members.length], walls, members.length === 2))
    }
    const index = joints.length
    members.forEach((m, k) => at.set(endKey(m.wall, m.at), [index, k]))
    joints.push({ P: g.P, members, pairs })
  }
  return { frames, joints, at }
}

function sortEnds<T extends { wall: number, at: WallEndName, d: Vec2 }> (ends: T[]): T[] {
  return ends
    .map(e => ({ e, a: Math.atan2(e.d[1], e.d[0]) }))
    .sort((x, y) => x.a - y.a || x.e.wall - y.e.wall || (x.e.at === y.e.at ? 0 : x.e.at === 'start' ? -1 : 1))
    .map(x => x.e)
}

/** The face line of member m on its ccw side (side 1) or cw side (side -1): a point on it and its direction. */
export function faceLine (P: Vec2, m: Member, side: 1 | -1): [Vec2, Vec2] {
  const w = side === 1 ? m.ccwW : -m.cwW
  return [add(P, scale(perp(m.d), w)), m.d]
}

function meet (P: Vec2, a: Member, sa: 1 | -1, b: Member, sb: 1 | -1): Vec2 | null {
  const [pa, da] = faceLine(P, a, sa)
  const [pb, db] = faceLine(P, b, sb)
  const k = intersectLines(pa, da, pb, db)
  return k === undefined ? null : add(pa, scale(da, k))
}

function makePair (P: Vec2, a: Member, b: Member, walls: WallRec[], twoWalls: boolean): Pair {
  const theta = ccwAngle(a.d, b.d) || 2 * Math.PI
  const offStraight = Math.abs(theta - Math.PI)
  const M = meet(P, a, 1, b, -1)
  // At a two-wall joint the other pair is the same two walls' other faces;
  // collinearity is decided once for the joint, from either pair.
  const M2 = twoWalls ? meet(P, a, -1, b, 1) : M
  const T = Math.max(walls[a.wall].thickness, walls[b.wall].thickness)
  const far = (m: Vec2 | null): boolean => m === null || distance(P, m) > BEVEL_RATIO * T
  const collinear = (): Pair => ({ kind: 'collinear', dir: perp(normalize(sub(a.d, b.d))) })
  if (offStraight <= COLLINEAR || (offStraight <= COLLINEAR_WIDE && (far(M) || far(M2)))) return collinear()
  if (M === null || distance(P, M) <= EPS) {
    // Both facing faces pass through P (both facing widths 0). The divider
    // is the wedge's bisector, but neither strip enters the wedge, so its
    // direction never shows: every path and face end here is P.
    return { kind: 'point' }
  }
  const dir = normalize(sub(M, P))
  // A convex divider always points behind both walls (DESIGN-NOTES, Bevel),
  // so a long convex mitre is always bevelled.
  if (theta > Math.PI && distance(P, M) > BEVEL_RATIO * T) {
    return { kind: 'bevel', dir, M, C: add(P, scale(dir, BEVEL_RATIO * T)) }
  }
  return { kind: 'mitre', M }
}

/**
 * The path from P to where pair's divider boundary meets member m's facing
 * face (side 1: m's ccw face, m is the pair's first member; side -1: its cw
 * face). Its last point is the face's end at this joint.
 */
export function pathToFace (P: Vec2, pair: Pair, m: Member, side: 1 | -1): Vec2[] {
  if (pair.kind === 'point') return [P]
  const [q, e] = faceLine(P, m, side)
  if (pair.kind === 'mitre') return [P, pair.M]
  if (pair.kind === 'bevel') {
    const k = intersectLines(pair.C, perp(pair.dir), q, e)
    if (k === undefined) return [P, pair.M]
    return [P, pair.C, add(pair.C, scale(perp(pair.dir), k))]
  }
  const k = intersectLines(P, pair.dir, q, e)
  if (k === undefined || k < 0) {
    // The ray runs along or away from the face: end at P's foot on it.
    const foot = add(q, scale(e, dot(sub(P, q), e)))
    return [P, foot]
  }
  return [P, add(P, scale(pair.dir, k))]
}

/** The boundary path of member k at joint j, from its cw face to its ccw face. */
export function memberPath (j: Joint, k: number): Vec2[] {
  const n = j.members.length
  const m = j.members[k]
  const cwPath = pathToFace(j.P, j.pairs[(k - 1 + n) % n], m, -1)
  const ccwPath = pathToFace(j.P, j.pairs[k], m, 1)
  return [...cwPath.slice().reverse(), ...ccwPath.slice(1)]
}

/**
 * The boundary function, in the wall's frame, of a path from one face to
 * the other. Pieces running backwards in s, or along a face, are left out,
 * and the function is extended level to whichever face it does not reach.
 */
export function pathToPL (f: Frame, w: WallRec, path: Vec2[], fallbackT: number): PL {
  const s0 = -w.rw
  const s1 = w.lw
  let pts = path.map(p => ({ ...toFrame(f, p), w: p as Vec2 | null }))
  if (pts.length > 1 && pts[0].s > pts[pts.length - 1].s) pts = pts.reverse()
  const out: BPoint[] = []
  let lastS = -Infinity
  const at = (a: BPoint, b: BPoint, s: number): BPoint => {
    if (Math.abs(s - a.s) <= EPS) return { s, t: a.t, w: a.w }
    if (Math.abs(s - b.s) <= EPS) return { s, t: b.t, w: b.w }
    return { s, t: a.t + (b.t - a.t) * (s - a.s) / (b.s - a.s), w: null }
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    if (b.s - a.s <= EPS) continue
    const lo = Math.max(a.s, s0, lastS)
    const hi = Math.min(b.s, s1)
    if (hi - lo <= EPS) continue
    const first = at(a, b, lo)
    if (out.length === 0 || lo > out[out.length - 1].s + EPS) out.push(first)
    out.push(at(a, b, hi))
    lastS = hi
  }
  if (out.length === 0) return constantPL(s0, s1, fallbackT)
  if (out[0].s > s0 + EPS) out.unshift({ s: s0, t: out[0].t, w: null })
  else out[0] = { ...out[0], s: s0 }
  const last = out[out.length - 1]
  if (last.s < s1 - EPS) out.push({ s: s1, t: last.t, w: null })
  else out[out.length - 1] = { ...last, s: s1 }
  return out
}
