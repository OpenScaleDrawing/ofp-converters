// Small 2D vector helpers. Every function is pure and returns a new tuple.

/** A point or a direction in plan coordinates, in metres. */
export type Vec2 = readonly [number, number]

export function add (a: Vec2, b: Vec2): Vec2 { return [a[0] + b[0], a[1] + b[1]] }
export function sub (a: Vec2, b: Vec2): Vec2 { return [a[0] - b[0], a[1] - b[1]] }
export function scale (a: Vec2, k: number): Vec2 { return [a[0] * k, a[1] * k] }
export function dot (a: Vec2, b: Vec2): number { return a[0] * b[0] + a[1] * b[1] }
/** The z component of a × b: positive when b is counter-clockwise of a. */
export function cross (a: Vec2, b: Vec2): number { return a[0] * b[1] - a[1] * b[0] }
export function length (a: Vec2): number { return Math.hypot(a[0], a[1]) }
/** Rotated a quarter turn counter-clockwise. */
export function perp (a: Vec2): Vec2 { return [-a[1], a[0]] }
export function rotate (a: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c]
}
export function normalize (a: Vec2): Vec2 {
  const l = length(a)
  return l > 0 ? [a[0] / l, a[1] / l] : [0, 0]
}

/** The distance between two points. */
export function distance (a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}

/**
 * The parameter λ at which the line p + λ·d meets the line q + μ·e, or
 * undefined when the lines are parallel (unit directions within 1e-9 rad).
 */
export function intersectLines (p: Vec2, d: Vec2, q: Vec2, e: Vec2): number | undefined {
  const den = cross(d, e)
  if (Math.abs(den) < 1e-9 * length(d) * length(e)) return undefined
  return cross(sub(q, p), e) / den
}

/** The angle from a to b, counter-clockwise, in [0, 2π). */
export function ccwAngle (a: Vec2, b: Vec2): number {
  let t = Math.atan2(cross(a, b), dot(a, b))
  if (t < 0) t += 2 * Math.PI
  return t
}

/** Distance from point p to the segment ab. */
export function distanceToSegment (p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  if (l2 === 0) return distance(p, a)
  const k = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
  return distance(p, add(a, scale(ab, k)))
}
