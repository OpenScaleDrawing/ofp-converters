// Copied from SimpleDraw src/data/vector-items/cubic.ts, taken 2026-12-18. Changes:
// see FORMAT-NOTES.md.

// Cubic Bézier runs as centerline samples. The curve tools' own sampler
// interpolates THROUGH its knots, which is a different curve, so a cubic
// primitive is sampled here from its control points.

import type { CubicSegment, Vec } from './format.ts'

export interface SampledCurve {
  /** Evenly spaced by arc length, first and last on the curve's ends. */
  points: Vec[]
  /** Cumulative arc length at each point. */
  arc: number[]
  totalArc: number
}

function bezier(p0: Vec, s: CubicSegment, t: number): Vec {
  const u = 1 - t
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
  return {
    x: a * p0.x + b * s.c1.x + c * s.c2.x + d * s.to.x,
    y: a * p0.y + b * s.c1.y + c * s.c2.y + d * s.to.y,
  }
}

// Dense steps per segment before the even resample. The resample interpolates
// linearly between dense points, so this sets how closely it follows the curve.
const DENSE_PER_SEGMENT = 256

/** Dense samples along the whole run, in parameter order. */
export function denseCubicPoints(start: Vec, segments: CubicSegment[]): Vec[] {
  const out: Vec[] = [start]
  let p0 = start
  for (const s of segments) {
    for (let i = 1; i <= DENSE_PER_SEGMENT; i++) out.push(bezier(p0, s, i / DENSE_PER_SEGMENT))
    p0 = s.to
  }
  return out
}

/** `count` + 1 points evenly spaced by arc length along the run. */
export function sampleCubic(start: Vec, segments: CubicSegment[], count: number): SampledCurve {
  const dense = denseCubicPoints(start, segments)
  const cum = [0]
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y))
  }
  const totalArc = cum[cum.length - 1]
  const n = Math.max(1, Math.floor(count))
  if (!(totalArc > 0)) return { points: [start], arc: [0], totalArc: 0 }

  const points: Vec[] = []
  const arc: number[] = []
  let j = 0
  for (let i = 0; i <= n; i++) {
    const target = totalArc * i / n
    while (j < cum.length - 2 && cum[j + 1] < target) j++
    const span = cum[j + 1] - cum[j]
    const f = span > 0 ? (target - cum[j]) / span : 0
    points.push({
      x: dense[j].x + (dense[j + 1].x - dense[j].x) * f,
      y: dense[j].y + (dense[j + 1].y - dense[j].y) * f,
    })
    arc.push(target)
  }
  return { points, arc, totalArc }
}
