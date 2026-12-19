// Checks on computed wall geometry that do not use the construction.
//
// The joints and Ts are described by the test (from the generator or by
// hand), not read from the package. Each wall's region is re-derived as a
// membership test straight from the definition: joined ends moved to their
// joint's mean point; the strip; at each end a half-plane (free end, T) or
// the sector between two dividers (joint), with the bevel's cut; minus the
// gaps. The dividers come from the sorted directions and the face-line
// intersections alone, and so do the face ends. Polygons are compared with
// it at sample points and checked for simplicity, containment, coverage of
// the strip away from the ends, face ends, and edge flags.

import type { GapInput, PlanGeometry, Ring, WallGeometry, WallInput } from '../../src/index.ts'

type V = readonly [number, number]
type At = 'start' | 'end'
const DEG = Math.PI / 180

export interface JointSpec { readonly ends: ReadonlyArray<{ readonly wall: string, readonly at: At }> }
export interface TSpec { readonly wall: string, readonly at: At, readonly other: string }

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]]
const plus = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]]
const times = (a: V, k: number): V => [a[0] * k, a[1] * k]
const crs = (a: V, b: V): number => a[0] * b[1] - a[1] * b[0]
const dt = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1]
const len = (a: V): number => Math.hypot(a[0], a[1])
const unit = (a: V): V => [a[0] / len(a), a[1] / len(a)]
const left = (a: V): V => [-a[1], a[0]]

/** Where two lines meet, by Cramer's rule on p + λd = q + μe; undefined if parallel. */
function meetLines (p: V, d: V, q: V, e: V): V | undefined {
  const det = -d[0] * e[1] + d[1] * e[0]
  if (Math.abs(det) < 1e-12) return undefined
  const rx = q[0] - p[0]
  const ry = q[1] - p[1]
  const lambda = (-rx * e[1] + ry * e[0]) / det
  return [p[0] + lambda * d[0], p[1] + lambda * d[1]]
}

function angleOf (v: V): number { return Math.atan2(v[1], v[0]) }
function sweep (from: V, to: V): number {
  let a = angleOf(to) - angleOf(from)
  while (a < 0) a += 2 * Math.PI
  while (a >= 2 * Math.PI) a -= 2 * Math.PI
  return a
}

type DividerKind = 'mitre' | 'bevel' | 'step' | 'point'
interface Divider { readonly P: V, readonly kind: DividerKind, readonly dir: V, readonly M: V | undefined, readonly reach: number, readonly cut: number | null }
interface Line { readonly S: V, readonly E: V, readonly u: V, readonly L: number }

/** The independent model of one plan's walls. */
export class Oracle {
  readonly input = new Map<string, WallInput>()
  readonly lines = new Map<string, Line>()
  readonly sectors = new Map<string, { P: V, cw: Divider, ccw: Divider, k: number }>()
  readonly faceAt = new Map<string, { left: V, right: V }>()
  readonly tees = new Map<string, string>()
  readonly gaps = new Map<string, Array<[number, number]>>()
  readonly sites: Array<{ P: V, walls: string[] }> = []
  readonly dividers: Divider[] = []

  constructor (walls: readonly WallInput[], joints: readonly JointSpec[], tees: readonly TSpec[] = [], gaps: readonly GapInput[] = []) {
    for (const w of walls) this.input.set(w.id, w)
    for (const t of tees) this.tees.set(`${t.wall}:${t.at}`, t.other)
    // Joined ends move to their joint's mean point.
    const moved = new Map<string, V>()
    const points: V[] = joints.map(j => {
      const pts = j.ends.map(e => { const w = this.input.get(e.wall) as WallInput; return e.at === 'start' ? w.start : w.end })
      const P: V = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length]
      for (const e of j.ends) moved.set(`${e.wall}:${e.at}`, P)
      return P
    })
    for (const w of walls) {
      const S = moved.get(`${w.id}:start`) ?? w.start
      const E = moved.get(`${w.id}:end`) ?? w.end
      this.lines.set(w.id, { S, E, u: unit(sub(E, S)), L: len(sub(E, S)) })
    }
    joints.forEach((j, i) => this.addJoint(j, points[i]))
    for (const t of tees) {
      const l = this.lines.get(t.wall) as Line
      this.sites.push({ P: t.at === 'start' ? l.S : l.E, walls: [t.wall, t.other] })
    }
    for (const g of gaps) {
      const w = this.input.get(g.wall)
      const l = this.lines.get(g.wall)
      if (!w || !l || !(g.width > 0)) continue
      const c = plus(w.start, times(unit(sub(w.end, w.start)), g.centre))
      const t = dt(sub(c, l.S), l.u)
      const list = this.gaps.get(g.wall) ?? []
      list.push([t - g.width / 2, t + g.width / 2])
      this.gaps.set(g.wall, list)
    }
  }

  private addJoint (j: JointSpec, P: V): void {
    this.sites.push({ P, walls: [...new Set(j.ends.map(e => e.wall))] })
    const ends = j.ends.map(e => {
      const w = this.input.get(e.wall) as WallInput
      const l = this.lines.get(e.wall) as Line
      const d = e.at === 'start' ? l.u : times(l.u, -1)
      // Widths to the counter-clockwise and clockwise sides of d.
      const ccwW = e.at === 'start' ? w.leftWidth : w.rightWidth
      const cwW = e.at === 'start' ? w.rightWidth : w.leftWidth
      return { key: `${e.wall}:${e.at}`, at: e.at, d, ccwW, cwW, thick: w.leftWidth + w.rightWidth }
    }).sort((a, b) => angleOf(a.d) - angleOf(b.d))
    const divs: Divider[] = []
    for (let k = 0; k < ends.length; k++) {
      const a = ends[k]
      const b = ends[(k + 1) % ends.length]
      const theta = sweep(a.d, b.d) || 2 * Math.PI
      const T = Math.max(a.thick, b.thick)
      const M = meetLines(plus(P, times(left(a.d), a.ccwW)), a.d, sub(P, times(left(b.d), b.cwW)), b.d)
      const M2 = ends.length === 2 ? meetLines(sub(P, times(left(a.d), a.cwW)), a.d, plus(P, times(left(b.d), b.ccwW)), b.d) : M
      const dist = (m: V | undefined): number => m === undefined ? Infinity : len(sub(m, P))
      const off = Math.abs(theta - Math.PI)
      let div: Divider
      if (off <= 3 * DEG || (off <= 6 * DEG && Math.max(dist(M), dist(M2)) > 10 * T)) {
        div = { P, kind: 'step', dir: left(unit(sub(a.d, b.d))), M, reach: 2 * T, cut: null }
      } else if (dist(M) <= 1e-9) {
        const h = angleOf(a.d) + theta / 2
        div = { P, kind: 'point', dir: [Math.cos(h), Math.sin(h)], M, reach: 2 * T, cut: null }
      } else {
        const dir = unit(sub(M as V, P))
        if (theta > Math.PI && dist(M) > 10 * T) div = { P, kind: 'bevel', dir, M, reach: 10 * T, cut: 10 * T }
        else div = { P, kind: 'mitre', dir, M, reach: dist(M), cut: null }
      }
      divs.push(div)
      this.dividers.push(div)
    }
    ends.forEach((e, k) => {
      const cw = divs[(k - 1 + ends.length) % ends.length]
      const ccw = divs[k]
      this.sectors.set(e.key, { P, cw, ccw, k })
      const ccwFace = this.faceMeets(ccw, plus(P, times(left(e.d), e.ccwW)), e.d)
      const cwFace = this.faceMeets(cw, sub(P, times(left(e.d), e.cwW)), e.d)
      this.faceAt.set(e.key, e.at === 'start' ? { left: ccwFace, right: cwFace } : { left: cwFace, right: ccwFace })
    })
  }

  /** Where a face line (through q, along d) ends at the pair it faces. */
  private faceMeets (div: Divider, q: V, d: V): V {
    if (div.kind === 'point') return div.P
    if (div.kind === 'mitre') return div.M as V
    if (div.kind === 'bevel') return meetLines(plus(div.P, times(div.dir, div.cut as number)), left(div.dir), q, d) as V
    return meetLines(div.P, div.dir, q, d) ?? div.P
  }

  /** A T end's near face, or undefined when the end is left square (parallel, or running toward the other wall). */
  private teeFace (wall: string, at: At): { o: Line, side: number, near: number } | undefined {
    const other = this.tees.get(`${wall}:${at}`)
    if (!other) return undefined
    const l = this.lines.get(wall) as Line
    const o = this.lines.get(other) as Line
    const ow = this.input.get(other) as WallInput
    const far = at === 'start' ? l.E : l.S
    let side = crs(o.u, sub(far, o.S))
    if (Math.abs(side) <= 1e-9) side = crs(o.u, sub(plus(l.S, times(l.u, l.L / 2)), o.S))
    const cu = crs(o.u, l.u)
    if (Math.abs(side) <= 1e-9 || Math.abs(cu) < Math.sin(3 * DEG)) return undefined
    const sg = Math.sign(side)
    if ((at === 'start' && sg * cu <= 0) || (at === 'end' && sg * cu >= 0)) return undefined
    return { o, side: sg, near: sg > 0 ? ow.leftWidth : ow.rightWidth }
  }

  /** Where a face line (left or right) meets the end's boundary, by the definition. */
  private endPoint (wall: string, at: At, face: 'left' | 'right'): V {
    const w = this.input.get(wall) as WallInput
    const l = this.lines.get(wall) as Line
    const j = this.faceAt.get(`${wall}:${at}`)
    if (j) return j[face]
    const off = face === 'left' ? w.leftWidth : -w.rightWidth
    const base = plus(at === 'start' ? l.S : l.E, times(left(l.u), off))
    const tee = this.teeFace(wall, at)
    if (!tee) return base
    const nearLine = plus(tee.o.S, times(left(tee.o.u), tee.side * tee.near))
    return meetLines(base, l.u, nearLine, tee.o.u) ?? base
  }

  /** The wall's face ends by the definition; "none" when a face has no extent. */
  faceEnds (wall: string): { left: readonly [V, V] | 'none', right: readonly [V, V] | 'none' } {
    const l = this.lines.get(wall) as Line
    const face = (f: 'left' | 'right'): readonly [V, V] | 'none' => {
      const a = this.endPoint(wall, 'start', f)
      const b = this.endPoint(wall, 'end', f)
      return dt(sub(b, a), l.u) > 1e-9 ? [a, b] : 'none'
    }
    return { left: face('left'), right: face('right') }
  }

  /** How far from the end the end's boundary reaches along the wall. */
  reachAt (wall: string, at: At): number {
    const s = this.sectors.get(`${wall}:${at}`)
    if (s) return Math.max(s.cw.reach, s.ccw.reach)
    const l = this.lines.get(wall) as Line
    const end = at === 'start' ? l.S : l.E
    return Math.max(...(['left', 'right'] as const).map(f => Math.abs(dt(sub(this.endPoint(wall, at, f), end), l.u))))
  }

  /** The signed distance by which q is inside the wall's region (negative outside). */
  margin (wall: string, q: V): number {
    const w = this.input.get(wall) as WallInput
    const l = this.lines.get(wall) as Line
    const r = sub(q, l.S)
    const t = dt(r, l.u)
    const s = crs(l.u, r)
    const margins: number[] = [s + w.rightWidth, w.leftWidth - s]
    for (const at of ['start', 'end'] as const) {
      const sec = this.sectors.get(`${wall}:${at}`)
      const tee = this.teeFace(wall, at)
      if (sec) margins.push(this.sectorMargin(sec, q))
      else if (tee) margins.push(tee.side * crs(tee.o.u, sub(q, tee.o.S)) - tee.near)
      else margins.push(at === 'start' ? t : l.L - t)
    }
    for (const [lo, hi] of this.gaps.get(wall) ?? []) margins.push(Math.max(lo - t, t - hi))
    return Math.min(...margins)
  }

  /** +1 inside, -1 outside, 0 within delta of a boundary. */
  classify (wall: string, q: V, delta = 1e-7): number {
    const m = this.margin(wall, q)
    return m > delta ? 1 : m < -delta ? -1 : 0
  }

  private sectorMargin (sec: { P: V, cw: Divider, ccw: Divider }, q: V): number {
    const v = sub(q, sec.P)
    const rayDist = (d: V): number => dt(v, d) <= 0 ? len(v) : Math.abs(crs(d, v))
    const near = Math.min(rayDist(sec.cw.dir), rayDist(sec.ccw.dir))
    const inside = sweep(sec.cw.dir, v) <= (sweep(sec.cw.dir, sec.ccw.dir) || 2 * Math.PI)
    let m = inside ? near : -near
    for (const d of [sec.cw, sec.ccw]) if (d.cut !== null) m = Math.min(m, d.cut - dt(v, d.dir))
    return m
  }
}

export function pointInRings (rings: readonly Ring[], q: V): boolean {
  return rings.some(r => pointInPolygon(r.points, q))
}

export function pointInPolygon (pts: readonly V[], q: V): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

export function distanceToRings (rings: readonly Ring[], q: V): number {
  let best = Infinity
  for (const r of rings) {
    for (let i = 0; i < r.points.length; i++) best = Math.min(best, segDist(q, r.points[i], r.points[(i + 1) % r.points.length]))
  }
  return best
}

function segDist (p: V, a: V, b: V): number {
  const ab = sub(b, a)
  const l2 = dt(ab, ab)
  const k = l2 === 0 ? 0 : Math.max(0, Math.min(1, dt(sub(p, a), ab) / l2))
  return len(sub(p, [a[0] + ab[0] * k, a[1] + ab[1] * k]))
}

function segmentsTouch (a: V, b: V, c: V, d: V, tol: number): boolean {
  const o1 = crs(sub(b, a), sub(c, a))
  const o2 = crs(sub(b, a), sub(d, a))
  const o3 = crs(sub(d, c), sub(a, c))
  const o4 = crs(sub(d, c), sub(b, c))
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true
  return segDist(c, a, b) < tol || segDist(d, a, b) < tol || segDist(a, c, d) < tol || segDist(b, c, d) < tol
}

/** Problems with a ring as a simple counter-clockwise polygon; empty if none. */
export function ringProblems (pts: readonly V[]): string[] {
  const out: string[] = []
  if (pts.length < 3) return ['fewer than 3 vertices']
  let area = 0
  for (let i = 0; i < pts.length; i++) area += crs(pts[i], pts[(i + 1) % pts.length])
  if (!(area / 2 > 0)) out.push(`area ${area / 2} not positive`)
  const n = pts.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue
      if (segmentsTouch(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n], 1e-10)) out.push(`edges ${i} and ${j} meet`)
    }
  }
  return out
}

const fmt = (p: V): string => `(${p[0]}, ${p[1]})`

export interface CheckOptions {
  readonly tees?: readonly TSpec[]
  readonly gaps?: readonly GapInput[]
  readonly seed?: number
  readonly samples?: number
}

/** Every problem found at the described joints, Ts and walls; empty if none. */
export function checkPlan (walls: readonly WallInput[], joints: readonly JointSpec[], result: PlanGeometry, options: CheckOptions = {}): string[] {
  const oracle = new Oracle(walls, joints, options.tees ?? [], options.gaps ?? [])
  const problems: string[] = []
  const byId = new Map(result.walls.map(w => [w.id, w]))
  let seed = options.seed ?? 1
  const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  const samples = options.samples ?? 96
  const jointEnds = new Set(joints.flatMap(j => j.ends.map(e => `${e.wall}:${e.at}`)))
  const strip = (w: WallInput, t: number, s: number): V => {
    const l = oracle.lines.get(w.id) as Line
    return plus(plus(l.S, times(l.u, t)), times(left(l.u), s))
  }

  for (const w of walls) {
    const g = byId.get(w.id)
    if (!g) { problems.push(`${w.id}: no output`); continue }
    const l = oracle.lines.get(w.id) as Line
    const thick = w.leftWidth + w.rightWidth
    if (g.status === 'dropped') {
      for (const face of ['left', 'right'] as const) if (g.faceEnds[face] !== 'none') problems.push(`${w.id}: dropped, but its ${face} face has ends`)
      if (l.L <= 1e-9 || thick <= 1e-9) continue
      // A wall with joints at both ends always keeps area; any other dropped
      // wall must have no point inside its region by the definition.
      if (jointEnds.has(`${w.id}:start`) && jointEnds.has(`${w.id}:end`)) problems.push(`${w.id}: dropped, though both its ends are joined`)
      for (let i = 0; i < 400; i++) {
        const q = strip(w, -thick * 20 + (l.L + thick * 40) * rand(), -w.rightWidth + thick * rand())
        if (oracle.classify(w.id, q, 1e-6) > 0) { problems.push(`${w.id}: dropped, but ${fmt(q)} is inside its region`); break }
      }
      continue
    }
    if (g.status !== 'polygon') continue
    if (g.rings.length === 0 && l.L > 1e-9 && thick > 1e-9) {
      // Gaps may remove a whole wall; then nothing of it may be left by the definition.
      for (let i = 0; i < 400; i++) {
        const q = strip(w, l.L * rand(), -w.rightWidth + thick * rand())
        if (oracle.classify(w.id, q, 1e-6) > 0) { problems.push(`${w.id}: no rings, but ${fmt(q)} is inside its region`); break }
      }
    }
    for (const r of g.rings) for (const p of ringProblems(r.points)) problems.push(`${w.id}: ${p}`)
    for (const r of g.rings) {
      for (const v of r.points) if (oracle.classify(w.id, v, 1e-7) < 0) problems.push(`${w.id}: vertex ${fmt(v)} outside its region`)
    }
    // Coverage: the strip further from both ends than their reach, outside gaps, lies in the polygon.
    const r0 = oracle.reachAt(w.id, 'start') + thick
    const r1 = oracle.reachAt(w.id, 'end') + thick
    for (let i = 1; i < 10; i++) {
      const t = r0 + (l.L - r0 - r1) * i / 10
      if (t <= r0 || t >= l.L - r1) continue
      if ((oracle.gaps.get(w.id) ?? []).some(([lo, hi]) => t > lo - 1e-6 && t < hi + 1e-6)) continue
      for (const frac of [0.05, 0.5, 0.95]) {
        const q = strip(w, t, -w.rightWidth + thick * frac)
        if (!pointInRings(g.rings, q) && distanceToRings(g.rings, q) > 1e-9) problems.push(`${w.id}: ${fmt(q)} on its strip, away from its ends, is not covered`)
      }
    }
  }

  // Membership at sample points near each joint and T, and along each divider.
  for (const site of oracle.sites) {
    const P = site.P
    const R = 2 * Math.max(0.05, ...site.walls.map(id => { const w = oracle.input.get(id) as WallInput; return w.leftWidth + w.rightWidth }))
    const pts: V[] = []
    for (let i = 0; i < samples; i++) {
      const a = rand() * 2 * Math.PI
      const r = R * Math.sqrt(rand())
      pts.push([P[0] + r * Math.cos(a), P[1] + r * Math.sin(a)])
    }
    for (const d of oracle.dividers.filter(x => x.P === P)) {
      for (const k of [0.2, 0.5, 0.8]) {
        const c = plus(P, times(d.dir, d.reach * k))
        const e = 1e-4 * Math.max(d.reach, 1e-3)
        pts.push(plus(c, times(left(d.dir), e)), sub(c, times(left(d.dir), e)))
      }
    }
    for (const q of pts) {
      let owners = 0
      for (const id of site.walls) {
        const g = byId.get(id)
        if (!g || g.status !== 'polygon') continue
        const want = oracle.classify(id, q)
        if (want === 0 || distanceToRings(g.rings, q) < 1e-7) continue
        const got = pointInRings(g.rings, q)
        if (got) owners++
        if (got !== (want > 0)) problems.push(`${id}: at ${fmt(q)} the polygon says ${got ? 'inside' : 'outside'}, the definition ${want > 0 ? 'inside' : 'outside'}`)
      }
      if (owners > 1) problems.push(`${fmt(q)} is inside ${owners} walls' polygons`)
    }
    // No polygon edge crosses a divider segment.
    for (const d of oracle.dividers.filter(x => x.P === P)) {
      const end = plus(P, times(d.dir, d.reach))
      for (const id of site.walls) {
        const g = byId.get(id)
        if (!g || g.status !== 'polygon') continue
        for (const r of g.rings) {
          for (let i = 0; i < r.points.length; i++) {
            const a = r.points[i]
            const b = r.points[(i + 1) % r.points.length]
            const o1 = crs(sub(end, P), sub(a, P))
            const o2 = crs(sub(end, P), sub(b, P))
            const o3 = crs(sub(b, a), sub(P, a))
            const o4 = crs(sub(b, a), sub(end, a))
            const tol = 1e-9 * Math.max(1, len(sub(end, P)), len(sub(b, a)))
            if (((o1 > tol && o2 < -tol) || (o1 < -tol && o2 > tol)) && ((o3 > tol && o4 < -tol) || (o3 < -tol && o4 > tol))) {
              problems.push(`${id}: edge ${fmt(a)}-${fmt(b)} crosses a divider at ${fmt(P)}`)
            }
          }
        }
      }
    }
  }

  // Face ends where the definition puts them.
  for (const w of walls) {
    const g = byId.get(w.id)
    if (!g || g.status === 'dropped') continue
    const want = oracle.faceEnds(w.id)
    const l = oracle.lines.get(w.id) as Line
    for (const face of ['left', 'right'] as const) {
      const got = g.faceEnds[face]
      const exp = want[face]
      if (got === 'none' && exp === 'none') continue
      if (got === 'none' || exp === 'none') {
        // A face whose two ends nearly coincide may fall either way.
        const pair = got === 'none' ? exp : got
        if (pair !== 'none' && Math.abs(dt(sub(pair[1], pair[0]), l.u)) < 1e-7) continue
        problems.push(`${w.id}: ${face} face ends ${got === 'none' ? 'none' : `${fmt(got[0])}-${fmt(got[1])}`}, by the definition ${exp === 'none' ? 'none' : `${fmt(exp[0])}-${fmt(exp[1])}`}`)
        continue
      }
      for (let i = 0; i < 2; i++) {
        if (len(sub(got[i], exp[i])) > 1e-7 * Math.max(1, len(sub(exp[i], l.S)))) problems.push(`${w.id}: ${face} face end ${fmt(got[i])}, by the definition ${fmt(exp[i])}`)
      }
    }
  }

  problems.push(...flagProblems(walls, joints, options.tees ?? [], result))
  return problems
}

/**
 * Edge flags, from the polygons alone: a piece flagged as shared with X lies
 * on X's boundary, X being a filled wall joined to this one; a piece flagged
 * with nothing lies on no such wall's boundary.
 */
export function flagProblems (walls: readonly WallInput[], joints: readonly JointSpec[], tees: readonly TSpec[], result: PlanGeometry): string[] {
  const problems: string[] = []
  const byId = new Map(result.walls.map(w => [w.id, w]))
  const filled = new Map(walls.map(w => [w.id, w.filled !== false]))
  const partners = new Map<string, Set<string>>(walls.map(w => [w.id, new Set<string>()]))
  const link = (a: string, b: string): void => { if (a !== b) { partners.get(a)?.add(b); partners.get(b)?.add(a) } }
  for (const j of joints) for (const a of j.ends) for (const b of j.ends) link(a.wall, b.wall)
  for (const t of tees) link(t.wall, t.other)
  const drawn = (id: string): WallGeometry | undefined => {
    const g = byId.get(id)
    return g && g.status === 'polygon' && filled.get(id) === true ? g : undefined
  }
  for (const w of walls) {
    const g = byId.get(w.id)
    if (!g || g.status !== 'polygon') continue
    for (const ring of g.rings) {
      for (const e of ring.edges) {
        const mid: V = [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2]
        const scale = Math.max(1, Math.abs(mid[0]), Math.abs(mid[1]))
        if (e.sharedWith !== null) {
          const x = drawn(e.sharedWith)
          if (!x || !partners.get(w.id)?.has(e.sharedWith)) problems.push(`${w.id}: piece ${fmt(e.from)}-${fmt(e.to)} shared with ${e.sharedWith}, not a filled, drawn wall joined to it`)
          else if (distanceToRings(x.rings, mid) > 1e-8 * scale) problems.push(`${w.id}: piece ${fmt(e.from)}-${fmt(e.to)} flagged ${e.sharedWith} is not on its boundary`)
        } else {
          for (const p of partners.get(w.id) ?? []) {
            const y = drawn(p)
            if (y && distanceToRings(y.rings, mid) < 1e-11 * scale) problems.push(`${w.id}: piece ${fmt(e.from)}-${fmt(e.to)} is stroked, but lies on ${p}'s boundary`)
          }
        }
      }
    }
  }
  return problems
}
