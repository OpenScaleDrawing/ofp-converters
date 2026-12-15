// Checks on computed wall geometry that do not use the construction.
//
// The joints are described by the test (from the generator or by hand), not
// read from the package. Each wall's region is re-derived as a membership
// test straight from the definition: the strip, and at each end a
// half-plane (free end, T) or the sector between two dividers (joint), with
// the bevel's cut. The dividers come from the sorted directions and the
// face-line intersections alone. Polygons are then compared with it at
// sample points, and checked for simplicity, sector containment, coverage of
// the reference line, and face ends on their faces.

import type { PlanGeometry, WallInput, Ring } from '../../src/index.ts'

type V = readonly [number, number]
const DEG = Math.PI / 180

export interface JointSpec { readonly ends: ReadonlyArray<{ readonly wall: string, readonly at: 'start' | 'end' }> }
export interface TSpec { readonly wall: string, readonly at: 'start' | 'end', readonly other: string }

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]]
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

interface Divider { readonly dir: V, readonly reach: number, readonly cut: number | null }
interface SectorEnd {
  readonly P: V
  readonly cw: Divider
  readonly ccw: Divider
}

/** The independent model of one plan's walls. */
export class Oracle {
  readonly walls = new Map<string, WallInput>()
  readonly sectors = new Map<string, SectorEnd>()
  readonly tees = new Map<string, string>()
  readonly jointPoints: V[] = []
  readonly dividers: Array<{ P: V, dir: V, reach: number }> = []

  constructor (walls: readonly WallInput[], joints: readonly JointSpec[], tees: readonly TSpec[] = []) {
    for (const w of walls) this.walls.set(w.id, w)
    for (const t of tees) this.tees.set(`${t.wall}:${t.at}`, t.other)
    for (const j of joints) this.addJoint(j)
  }

  private addJoint (j: JointSpec): void {
    const pts = j.ends.map(e => { const w = this.walls.get(e.wall) as WallInput; return e.at === 'start' ? w.start : w.end })
    const P: V = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length]
    this.jointPoints.push(P)
    const ends = j.ends.map(e => {
      const w = this.walls.get(e.wall) as WallInput
      const far = e.at === 'start' ? w.end : w.start
      const d = unit(sub(far, P))
      // Widths to the counter-clockwise and clockwise sides of d.
      const ccwW = e.at === 'start' ? w.leftWidth : w.rightWidth
      const cwW = e.at === 'start' ? w.rightWidth : w.leftWidth
      return { key: `${e.wall}:${e.at}`, d, ccwW, cwW, thick: w.leftWidth + w.rightWidth }
    }).sort((a, b) => angleOf(a.d) - angleOf(b.d))
    const divs: Divider[] = []
    for (let k = 0; k < ends.length; k++) {
      const a = ends[k]
      const b = ends[(k + 1) % ends.length]
      const theta = sweep(a.d, b.d) || 2 * Math.PI
      const T = Math.max(a.thick, b.thick)
      const pa: V = [P[0] + left(a.d)[0] * a.ccwW, P[1] + left(a.d)[1] * a.ccwW]
      const pb: V = [P[0] - left(b.d)[0] * b.cwW, P[1] - left(b.d)[1] * b.cwW]
      const M = meetLines(pa, a.d, pb, b.d)
      const pa2: V = [P[0] - left(a.d)[0] * a.cwW, P[1] - left(a.d)[1] * a.cwW]
      const pb2: V = [P[0] + left(b.d)[0] * b.ccwW, P[1] + left(b.d)[1] * b.ccwW]
      const M2 = ends.length === 2 ? meetLines(pa2, a.d, pb2, b.d) : M
      const dist = (m: V | undefined): number => m === undefined ? Infinity : len(sub(m, P))
      const off = Math.abs(theta - Math.PI)
      const step: Divider = { dir: left(unit([a.d[0] - b.d[0], a.d[1] - b.d[1]])), reach: 2 * T, cut: null }
      let div: Divider
      if (off <= 3 * DEG || (off <= 6 * DEG && Math.max(dist(M), dist(M2)) > 10 * T)) div = step
      else if (dist(M) <= 1e-9) {
        const h = Math.atan2(a.d[1], a.d[0]) + theta / 2
        div = { dir: [Math.cos(h), Math.sin(h)], reach: 2 * T, cut: null }
      } else {
        const dir = unit(sub(M as V, P))
        if (theta > Math.PI && dist(M) > 10 * T) {
          div = (dt(dir, a.d) < 0 && dt(dir, b.d) < 0) ? { dir, reach: 10 * T, cut: 10 * T } : step
        } else div = { dir, reach: dist(M), cut: null }
      }
      divs.push(div)
      this.dividers.push({ P, dir: div.dir, reach: div.reach })
    }
    ends.forEach((e, k) => {
      this.sectors.set(e.key, { P, cw: divs[(k - 1 + ends.length) % ends.length], ccw: divs[k] })
    })
  }

  /** The largest distance from P a joint's boundary reaches along a divider, at this end. */
  reachAt (wall: string, at: 'start' | 'end'): number {
    const s = this.sectors.get(`${wall}:${at}`)
    if (s) return Math.max(s.cw.reach, s.ccw.reach)
    const other = this.tees.get(`${wall}:${at}`)
    if (other) {
      const w = this.walls.get(wall) as WallInput
      const o = this.walls.get(other) as WallInput
      const u = unit(sub(w.end, w.start))
      const ou = unit(sub(o.end, o.start))
      return (w.leftWidth + w.rightWidth) * Math.abs(dt(u, ou)) / Math.max(1e-9, Math.abs(crs(ou, u))) + Math.max(o.leftWidth, o.rightWidth)
    }
    return 0
  }

  /** +1 inside, -1 outside, 0 within delta of a boundary. */
  classify (wall: string, q: V, delta = 1e-7): number {
    const w = this.walls.get(wall) as WallInput
    const u = unit(sub(w.end, w.start))
    const r = sub(q, w.start)
    const t = dt(r, u)
    const s = crs(u, r)
    const L = len(sub(w.end, w.start))
    const margins: number[] = [s + w.rightWidth, w.leftWidth - s]
    for (const at of ['start', 'end'] as const) {
      const sec = this.sectors.get(`${wall}:${at}`)
      const other = this.tees.get(`${wall}:${at}`)
      if (sec) {
        margins.push(this.sectorMargin(sec, q))
      } else if (other) {
        const o = this.walls.get(other) as WallInput
        const ou = unit(sub(o.end, o.start))
        const far = at === 'start' ? w.end : w.start
        const side = Math.sign(crs(ou, sub(far, o.start)))
        const near = side > 0 ? o.leftWidth : o.rightWidth
        margins.push(side * crs(ou, sub(q, o.start)) - near)
      } else {
        margins.push(at === 'start' ? t : L - t)
      }
    }
    const m = Math.min(...margins)
    return m > delta ? 1 : m < -delta ? -1 : 0
  }

  private sectorMargin (sec: SectorEnd, q: V): number {
    const v = sub(q, sec.P)
    const rayDist = (d: V): number => {
      const along = dt(v, d)
      return along <= 0 ? len(v) : Math.abs(crs(d, v))
    }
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

/** Every problem found at the described joints and walls; empty if none. */
export function checkPlan (
  walls: readonly WallInput[], joints: readonly JointSpec[], result: PlanGeometry, options: { tees?: readonly TSpec[], seed?: number, samples?: number } = {}
): string[] {
  const oracle = new Oracle(walls, joints, options.tees ?? [])
  const problems: string[] = []
  const byId = new Map(result.walls.map(w => [w.id, w]))
  let seed = options.seed ?? 1
  const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  const samples = options.samples ?? 96

  for (const w of walls) {
    const g = byId.get(w.id)
    if (!g) { problems.push(`${w.id}: no output`); continue }
    if (g.status !== 'polygon') continue
    for (const r of g.rings) for (const p of ringProblems(r.points)) problems.push(`${w.id}: ${p}`)
    // Vertices within the wall's own sectors.
    for (const r of g.rings) {
      for (const v of r.points) {
        if (oracle.classify(w.id, v, 1e-7) < 0) problems.push(`${w.id}: vertex (${v[0]}, ${v[1]}) outside its region`)
      }
    }
    // Coverage: the reference line well away from both ends lies in the polygon.
    const L = len(sub(w.end, w.start))
    const thick = w.leftWidth + w.rightWidth
    const r0 = oracle.reachAt(w.id, 'start') + thick
    const r1 = oracle.reachAt(w.id, 'end') + thick
    const u = unit(sub(w.end, w.start))
    const n = left(u)
    for (let i = 1; i < 10; i++) {
      const t = r0 + (L - r0 - r1) * i / 10
      if (t <= r0 || t >= L - r1) continue
      for (const frac of [0.05, 0.5, 0.95]) {
        const s = -w.rightWidth + thick * frac
        const q: V = [w.start[0] + u[0] * t + n[0] * s, w.start[1] + u[1] * t + n[1] * s]
        if (!pointInRings(g.rings, q) && distanceToRings(g.rings, q) > 1e-9) problems.push(`${w.id}: (${q[0]}, ${q[1]}) on its strip, away from its ends, is not covered`)
      }
    }
  }

  // Membership at sample points near each joint and along each divider.
  const jointWalls = joints.map(j => [...new Set(j.ends.map(e => e.wall))])
  joints.forEach((_, ji) => {
    const P = oracle.jointPoints[ji]
    const ids = jointWalls[ji]
    const R = 2 * Math.max(0.05, ...ids.map(id => { const w = oracle.walls.get(id) as WallInput; return w.leftWidth + w.rightWidth }))
    const pts: V[] = []
    for (let i = 0; i < samples; i++) {
      const a = rand() * 2 * Math.PI
      const r = R * Math.sqrt(rand())
      pts.push([P[0] + r * Math.cos(a), P[1] + r * Math.sin(a)])
    }
    for (const d of oracle.dividers.filter(x => x.P === P)) {
      for (const k of [0.2, 0.5, 0.8]) {
        const c: V = [P[0] + d.dir[0] * d.reach * k, P[1] + d.dir[1] * d.reach * k]
        const nn = left(d.dir)
        const e = 1e-4 * Math.max(d.reach, 1e-3)
        pts.push([c[0] + nn[0] * e, c[1] + nn[1] * e], [c[0] - nn[0] * e, c[1] - nn[1] * e])
      }
    }
    for (const q of pts) {
      let owners = 0
      for (const id of ids) {
        const g = byId.get(id)
        if (!g || g.status !== 'polygon') continue
        const want = oracle.classify(id, q)
        if (want === 0 || distanceToRings(g.rings, q) < 1e-7) continue
        const got = pointInRings(g.rings, q)
        if (got) owners++
        if (got !== (want > 0)) problems.push(`${id}: at (${q[0]}, ${q[1]}) the polygon says ${got ? 'inside' : 'outside'}, the definition ${want > 0 ? 'inside' : 'outside'}`)
      }
      if (owners > 1) problems.push(`(${q[0]}, ${q[1]}) is inside ${owners} walls' polygons`)
    }
    // No polygon edge crosses a divider segment.
    for (const d of oracle.dividers.filter(x => x.P === P)) {
      const end: V = [P[0] + d.dir[0] * d.reach, P[1] + d.dir[1] * d.reach]
      for (const id of ids) {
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
              problems.push(`${id}: edge (${a[0]}, ${a[1]})-(${b[0]}, ${b[1]}) crosses a divider at (${P[0]}, ${P[1]})`)
            }
          }
        }
      }
    }
  })

  // Face ends on their face lines.
  for (const w of walls) {
    const g = byId.get(w.id)
    if (!g) continue
    const u = unit(sub(w.end, w.start))
    for (const [face, off] of [['left', w.leftWidth], ['right', -w.rightWidth]] as const) {
      const ends = g.faceEnds[face]
      if (ends === 'none') continue
      for (const p of ends) {
        const s = crs(u, sub(p, w.start))
        if (Math.abs(s - off) > 1e-9 * Math.max(1, len(p))) problems.push(`${w.id}: ${face} face end (${p[0]}, ${p[1]}) is ${s - off} m off its face`)
      }
    }
  }
  return problems
}
