// A scalloped circle: a closed path of `lobes` half-circle lobes around a
// centre, reaching out to `radius` and in to the cusps between them. Used for
// plants, shrubs and the like.

import type { Primitive, PathSegment, RoleStroke, Vec } from '../format.ts'

/**
 * A scalloped circle about `center` whose lobes reach `radius`. Each lobe is a
 * half circle on the chord between two neighbouring cusps, which sit on a
 * circle of radius `radius / (cos(π/n) + sin(π/n))`.
 */
export function scallopedCircle(center: Vec, radius: number, lobes: number, stroke: RoleStroke): Primitive {
  const n = Math.max(3, Math.floor(lobes))
  const a = Math.PI / n
  const cusp = radius / (Math.cos(a) + Math.sin(a))
  const at = (r: number, t: number): Vec => ({ x: center.x + r * Math.cos(t), y: center.y + r * Math.sin(t) })
  const start = Math.PI / 2 - a
  const segments: PathSegment[] = []
  for (let i = 0; i < n; i++) {
    segments.push({ kind: 'arc', center: at(cusp * Math.cos(a), start + a + 2 * a * i), sweep: Math.PI })
  }
  return { kind: 'path', start: at(cusp, start), segments, closed: true, stroke }
}
