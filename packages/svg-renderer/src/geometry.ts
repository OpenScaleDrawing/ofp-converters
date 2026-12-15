// Small geometry helpers in OFP's conventions: y up, angles in degrees
// clockwise from 12 o'clock (spec section 4.3), so a direction at angle θ is
// [sin θ, cos θ].

export type Vec2 = readonly [number, number]

/** An axis-aligned box. Empty boxes have minX > maxX. */
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const RAD = Math.PI / 180

/** sin of an angle in degrees, exact at multiples of 90. */
export function sinDeg (deg: number): number {
  const r = ((deg % 360) + 360) % 360
  if (r === 0 || r === 180) return 0
  if (r === 90) return 1
  if (r === 270) return -1
  return Math.sin(r * RAD)
}

/** cos of an angle in degrees, exact at multiples of 90. */
export function cosDeg (deg: number): number {
  return sinDeg(deg + 90)
}

/** An angle reduced to [0, 360). */
export function normaliseAngle (deg: number): number {
  const r = ((deg % 360) + 360) % 360
  return r === 0 ? 0 : r
}

/** The unit vector at an OFP angle. */
export function direction (deg: number): Vec2 {
  return [sinDeg(deg), cosDeg(deg)]
}

/** The OFP angle of a vector (clockwise from +y), in [0, 360). */
export function angleOf (v: Vec2): number {
  return normaliseAngle(Math.atan2(v[0], v[1]) / RAD)
}

/** A vector turned clockwise by an OFP angle (spec section 4.3). */
export function rotateCw (v: Vec2, deg: number): Vec2 {
  const c = cosDeg(deg)
  const s = sinDeg(deg)
  return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c]
}

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]]
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k]
export const len = (a: Vec2): number => Math.hypot(a[0], a[1])
/** A quarter turn counter-clockwise: the left of a direction. */
export const leftOf = (a: Vec2): Vec2 => [-a[1], a[0]]
/** A quarter turn clockwise: the right of a direction. */
export const rightOf = (a: Vec2): Vec2 => [a[1], -a[0]]

export function emptyBox (): Box {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
}

export function isEmpty (b: Box): boolean {
  return !(b.minX <= b.maxX && b.minY <= b.maxY)
}

export function addPoint (b: Box, p: Vec2): Box {
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return b
  if (p[0] < b.minX) b.minX = p[0]
  if (p[0] > b.maxX) b.maxX = p[0]
  if (p[1] < b.minY) b.minY = p[1]
  if (p[1] > b.maxY) b.maxY = p[1]
  return b
}

export function addBox (b: Box, other: Box): Box {
  if (isEmpty(other)) return b
  addPoint(b, [other.minX, other.minY])
  return addPoint(b, [other.maxX, other.maxY])
}

export function boxOf (points: Iterable<Vec2>): Box {
  const b = emptyBox()
  for (const p of points) addPoint(b, p)
  return b
}

export function boxCentre (b: Box): Vec2 {
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]
}

export function translateBox (b: Box, d: Vec2): Box {
  return isEmpty(b) ? emptyBox() : { minX: b.minX + d[0], minY: b.minY + d[1], maxX: b.maxX + d[0], maxY: b.maxY + d[1] }
}

/** Whether two boxes share interior: boxes that only touch, or have no area, do not. */
export function interiorsOverlap (a: Box, b: Box): boolean {
  if (isEmpty(a) || isEmpty(b)) return false
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

/** The corners of a w × h rectangle centred on c, turned clockwise by r. */
export function rectangleCorners (c: Vec2, w: number, h: number, r: number): Vec2[] {
  const corners: Vec2[] = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
  return corners.map(p => add(c, rotateCw(p, r)))
}

/** The signed area of a ring (positive counter-clockwise, y up). */
export function signedArea (ring: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

/** Whether p lies inside the ring or on its boundary (within 1e-9 m). */
export function pointInOrOnRing (p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (distanceToSegment(p, a, b) <= 1e-9) return true
    if ((a[1] > p[1]) !== (b[1] > p[1])) {
      const x = a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
      if (p[0] < x) inside = !inside
    }
  }
  return inside
}

export function distanceToSegment (p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a)
  const l2 = ab[0] * ab[0] + ab[1] * ab[1]
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2))
  return len(sub(p, add(a, scale(ab, t))))
}

function orient (a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function onSegment (a: Vec2, b: Vec2, p: Vec2): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
}

/** Whether two closed segments share a point. */
export function segmentsMeet (a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) ||
    (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b))
}

/** Whether any part of the segment lies within or on the ring. */
export function segmentTouchesRing (a: Vec2, b: Vec2, ring: readonly Vec2[]): boolean {
  if (pointInOrOnRing(a, ring) || pointInOrOnRing(b, ring)) return true
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (segmentsMeet(a, b, ring[j], ring[i])) return true
  }
  return false
}

/**
 * The box of an ellipse or an arc of one (spec section 7.1): the point at
 * angle t is centre + [rx sin t, ry cos t], turned clockwise by `rotation`.
 * An arc runs from `start` clockwise by `sweep` (anticlockwise if negative).
 * Extremes are found analytically: the arc's ends, and each angle where x or
 * y turns, if the arc reaches it.
 */
export function ellipseBox (centre: Vec2, rx: number, ry: number, rotation: number, start?: number, sweep?: number): Box {
  const c = cosDeg(rotation)
  const s = sinDeg(rotation)
  // x(t) = cx + ax sin t + bx cos t; y(t) = cy + ay sin t + by cos t
  const ax = rx * c
  const bx = ry * s
  const ay = -rx * s
  const by = ry * c
  const at = (t: number): Vec2 => [centre[0] + ax * sinDeg(t) + bx * cosDeg(t), centre[1] + ay * sinDeg(t) + by * cosDeg(t)]
  if (start === undefined || sweep === undefined || Math.abs(sweep) >= 360) {
    const hx = Math.hypot(ax, bx)
    const hy = Math.hypot(ay, by)
    return { minX: centre[0] - hx, maxX: centre[0] + hx, minY: centre[1] - hy, maxY: centre[1] + hy }
  }
  const lo = sweep >= 0 ? start : start + sweep
  const span = Math.abs(sweep)
  const b = boxOf([at(start), at(start + sweep)])
  // Turning points: d/dt (a sin t + b cos t) = 0 at t = atan2(a, b), and that + 180.
  for (const [a, bb] of [[ax, bx], [ay, by]]) {
    const t0 = Math.atan2(a, bb) / RAD
    for (const t of [t0, t0 + 180]) {
      const rel = normaliseAngle(t - lo)
      if (rel <= span) addPoint(b, at(t))
    }
  }
  return b
}

/** The box of a cubic Bézier, from its ends and the roots of its derivative. */
export function bezierBox (p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, into: Box = emptyBox()): Box {
  addPoint(into, p0)
  addPoint(into, p3)
  for (const k of [0, 1]) {
    // B'(t)/3 = a t² + b t + c
    const a = -p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]
    const b = 2 * (p0[k] - 2 * p1[k] + p2[k])
    const c = p1[k] - p0[k]
    const roots: number[] = []
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) roots.push(-c / b)
    } else {
      const disc = b * b - 4 * a * c
      if (disc >= 0) {
        const r = Math.sqrt(disc)
        roots.push((-b + r) / (2 * a), (-b - r) / (2 * a))
      }
    }
    for (const t of roots) if (t > 0 && t < 1) addPoint(into, bezierAt(p0, p1, p2, p3, t))
  }
  return into
}

export function bezierAt (p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t
  const w0 = u * u * u
  const w1 = 3 * u * u * t
  const w2 = 3 * u * t * t
  const w3 = t * t * t
  return [w0 * p0[0] + w1 * p1[0] + w2 * p2[0] + w3 * p3[0], w0 * p0[1] + w1 * p1[1] + w2 * p2[1] + w3 * p3[1]]
}
