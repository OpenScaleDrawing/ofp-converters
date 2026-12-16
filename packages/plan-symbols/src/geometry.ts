// Plane geometry shared by the builders, the bounds and the region test.
// Metres and radians, angles counter-clockwise from +x.

import type { Bounds, Vec } from './types.ts'

/** Thresholds are compared with this tolerance (metres, or dimensionless). */
export const EPS = 1e-9

export const v = (x: number, y: number): Vec => ({ x, y })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k })
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y
export const cross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x
export const len = (a: Vec): number => Math.hypot(a.x, a.y)
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y)
export const lerp = (a: Vec, b: Vec, f: number): Vec => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))
export const polar = (c: Vec, r: number, a: number): Vec => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })

export function emptyBox (): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
}

export function addPoint (b: Bounds, p: Vec): void {
  if (p.x < b.minX) b.minX = p.x
  if (p.y < b.minY) b.minY = p.y
  if (p.x > b.maxX) b.maxX = p.x
  if (p.y > b.maxY) b.maxY = p.y
}

export function addBox (b: Bounds, o: Bounds): void {
  if (o.minX < b.minX) b.minX = o.minX
  if (o.minY < b.minY) b.minY = o.minY
  if (o.maxX > b.maxX) b.maxX = o.maxX
  if (o.maxY > b.maxY) b.maxY = o.maxY
}

export function isEmptyBox (b: Bounds): boolean {
  return !(b.minX <= b.maxX && b.minY <= b.maxY)
}

/** The exact box of an arc: its two ends and every axis point its sweep
 *  passes. A sweep of a whole turn or more is the whole circle. */
export function arcBox (c: Vec, r: number, start: number, sweep: number): Bounds {
  const b = emptyBox()
  if (Math.abs(sweep) >= 2 * Math.PI) {
    addPoint(b, v(c.x - r, c.y - r))
    addPoint(b, v(c.x + r, c.y + r))
    return b
  }
  const a0 = sweep >= 0 ? start : start + sweep
  const a1 = sweep >= 0 ? start + sweep : start
  addPoint(b, polar(c, r, a0))
  addPoint(b, polar(c, r, a1))
  const firstQuarter = Math.ceil(a0 / (Math.PI / 2))
  for (let k = firstQuarter; k * (Math.PI / 2) <= a1 && k < firstQuarter + 4; k++) {
    const q = ((k % 4) + 4) % 4
    addPoint(b, v(c.x + (q === 0 ? r : q === 2 ? -r : 0), c.y + (q === 1 ? r : q === 3 ? -r : 0)))
  }
  return b
}

/** The exact box of a cubic Bézier: its ends and the extremes inside it. */
export function cubicBox (p0: Vec, c1: Vec, c2: Vec, p3: Vec): Bounds {
  const b = emptyBox()
  addPoint(b, p0)
  addPoint(b, p3)
  const at = (t: number): Vec => {
    const u = 1 - t
    return v(
      u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
      u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y)
  }
  for (const axis of ['x', 'y'] as const) {
    // The derivative's roots: a t² + b t + c = 0.
    const a = -p0[axis] + 3 * c1[axis] - 3 * c2[axis] + p3[axis]
    const bb = 2 * (p0[axis] - 2 * c1[axis] + c2[axis])
    const cc = c1[axis] - p0[axis]
    const roots: number[] = []
    if (Math.abs(a) < 1e-15) {
      if (Math.abs(bb) > 1e-15) roots.push(-cc / bb)
    } else {
      const disc = bb * bb - 4 * a * cc
      if (disc >= 0) {
        const sq = Math.sqrt(disc)
        roots.push((-bb + sq) / (2 * a), (-bb - sq) / (2 * a))
      }
    }
    for (const t of roots) if (t > 0 && t < 1) addPoint(b, at(t))
  }
  return b
}

/** Whether a point lies in a box widened by `tol`. */
export function inBox (p: Vec, b: Bounds, tol = EPS): boolean {
  return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol
}

/** Whether box `inner` lies in box `outer` widened by `tol`. */
export function boxInBox (inner: Bounds, outer: Bounds, tol = EPS): boolean {
  return inner.minX >= outer.minX - tol && inner.maxX <= outer.maxX + tol &&
    inner.minY >= outer.minY - tol && inner.maxY <= outer.maxY + tol
}

/** The part of segment a→b inside box `b` widened by `tol`, as an interval of
 *  the segment's parameter, or null. */
export function clipToBox (a: Vec, bEnd: Vec, box: Bounds, tol = EPS): [number, number] | null {
  let t0 = 0
  let t1 = 1
  const d = sub(bEnd, a)
  const edges: Array<[number, number]> = [
    [-d.x, a.x - (box.minX - tol)],
    [d.x, (box.maxX + tol) - a.x],
    [-d.y, a.y - (box.minY - tol)],
    [d.y, (box.maxY + tol) - a.y]
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const r = q / p
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r } else { if (r < t0) return null; if (r < t1) t1 = r }
    }
  }
  return [t0, t1]
}

/** A set of boxes that answers "which boxes may overlap this one" without
 *  visiting every box: boxes sorted by their left edge, in blocks that carry
 *  the block's own box. */
export class BoxIndex {
  private readonly blocks: Array<{ box: Bounds, items: Bounds[] }> = []

  constructor (boxes: readonly Bounds[], blockSize = 32) {
    const sorted = [...boxes].sort((p, q) => (p.minX + p.maxX) - (q.minX + q.maxX))
    for (let i = 0; i < sorted.length; i += blockSize) {
      const items = sorted.slice(i, i + blockSize)
      const box = emptyBox()
      for (const it of items) addBox(box, it)
      this.blocks.push({ box, items })
    }
  }

  overlapping (q: Bounds, tol = EPS): Bounds[] {
    const out: Bounds[] = []
    const hit = (b: Bounds): boolean => b.minX <= q.maxX + tol && b.maxX >= q.minX - tol &&
      b.minY <= q.maxY + tol && b.maxY >= q.minY - tol
    for (const block of this.blocks) {
      if (!hit(block.box)) continue
      for (const it of block.items) if (hit(it)) out.push(it)
    }
    return out
  }
}

/** Whether segment a→b lies wholly inside the union of `boxes`, each widened
 *  by `tol`: the intervals it has inside each box cover it, to `tol` along
 *  its length. */
export function segmentCovered (a: Vec, b: Vec, index: BoxIndex, tol = EPS): boolean {
  const q = emptyBox()
  addPoint(q, a)
  addPoint(q, b)
  const candidates = index.overlapping(q, tol)
  const length = dist(a, b)
  if (length <= tol) return candidates.some(box => inBox(a, box, tol))
  const pieces: Array<[number, number]> = []
  for (const box of candidates) {
    const c = clipToBox(a, b, box, tol)
    if (c !== null) pieces.push(c)
  }
  pieces.sort((p, r) => p[0] - r[0])
  const slack = tol / length
  let reached = 0
  for (const [t0, t1] of pieces) {
    if (t0 > reached + slack) return false
    if (t1 > reached) reached = t1
    if (reached >= 1 - slack) return true
  }
  return reached >= 1 - slack
}
