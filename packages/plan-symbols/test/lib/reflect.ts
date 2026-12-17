// Compares a drawing with another's reflection, as sets: straight pieces as
// undirected segments, arcs by centre, radius, unordered ends and the point
// at mid-sweep, fills as point sets, each keyed by part and paint. Marks and
// the order of drawing are not compared, nor how a line is split into
// primitives.

import type { Primitive, Vec } from '../../src/index.ts'

interface Atom { key: string, pts: Vec[], unordered: boolean }

function atoms (primitives: readonly Primitive[], map: (v: Vec) => Vec): Atom[] {
  const out: Atom[] = []
  for (const p of primitives) {
    if (p.kind === 'text') continue
    const key = `${p.part}|${JSON.stringify(p.stroke ?? null)}|${JSON.stringify(p.fill ?? null)}`
    if (p.kind === 'line') out.push({ key, pts: [map(p.from), map(p.to)], unordered: true })
    else if (p.kind === 'polyline' && p.fill !== undefined && p.stroke === undefined) out.push({ key, pts: p.points.map(map), unordered: true })
    else if (p.kind === 'polyline') {
      const n = p.points.length
      for (let i = 0; i + 1 < n; i++) out.push({ key, pts: [map(p.points[i]), map(p.points[i + 1])], unordered: true })
      if (p.closed && n > 2) out.push({ key, pts: [map(p.points[n - 1]), map(p.points[0])], unordered: true })
    } else if (p.kind === 'arc') {
      const at = (a: number): Vec => map({ x: p.center.x + p.radius * Math.cos(a), y: p.center.y + p.radius * Math.sin(a) })
      // Centre and mid-sweep point fixed; the two ends unordered.
      out.push({ key: key + '|arc', pts: [map(p.center), at(p.start + p.sweep / 2), at(p.start), at(p.start + p.sweep)], unordered: false })
    } else if (p.kind === 'circle') {
      out.push({ key: key + '|circle', pts: [map(p.center), { x: p.radius, y: 0 }], unordered: false })
    }
  }
  return out
}

const near = (a: Vec, b: Vec, tol: number): boolean => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol

function same (a: Atom, b: Atom, tol: number): boolean {
  if (a.key !== b.key || a.pts.length !== b.pts.length) return false
  if (a.key.endsWith('|arc')) {
    return near(a.pts[0], b.pts[0], tol) && near(a.pts[1], b.pts[1], tol) &&
      ((near(a.pts[2], b.pts[2], tol) && near(a.pts[3], b.pts[3], tol)) || (near(a.pts[2], b.pts[3], tol) && near(a.pts[3], b.pts[2], tol)))
  }
  if (!a.unordered) return a.pts.every((q, i) => near(q, b.pts[i], tol))
  const used = new Set<number>()
  return a.pts.every(q => {
    const i = b.pts.findIndex((r, j) => !used.has(j) && near(q, r, tol))
    if (i < 0) return false
    used.add(i)
    return true
  })
}

/** Joins collinear, overlapping or touching segments of the same part and
 *  paint, so a line split differently (the piece drawn first keeps a shared
 *  line) compares equal to its union. */
function mergeSegments (list: Atom[], tol: number): Atom[] {
  const segs = list.filter(x => x.unordered && x.pts.length === 2 && !x.key.endsWith('|arc'))
  const rest = list.filter(x => !segs.includes(x))
  const out: Atom[] = [...rest]
  const used = new Set<number>()
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue
    const [a, b] = segs[i].pts
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length <= tol) { out.push(segs[i]); continue }
    const ux = (b.x - a.x) / length
    const uy = (b.y - a.y) / length
    const off = (q: Vec): number => (q.x - a.x) * uy - (q.y - a.y) * ux
    const along = (q: Vec): number => (q.x - a.x) * ux + (q.y - a.y) * uy
    const spans: Array<[number, number]> = [[0, length]]
    for (let j = i + 1; j < segs.length; j++) {
      if (used.has(j) || segs[j].key !== segs[i].key) continue
      const [c, d] = segs[j].pts
      if (Math.abs(off(c)) > tol || Math.abs(off(d)) > tol) continue
      spans.push([Math.min(along(c), along(d)), Math.max(along(c), along(d))])
      used.add(j)
    }
    spans.sort((p, q) => p[0] - q[0])
    let [lo, hi] = spans[0]
    const flush = (): void => { out.push({ key: segs[i].key, pts: [{ x: a.x + ux * lo, y: a.y + uy * lo }, { x: a.x + ux * hi, y: a.y + uy * hi }], unordered: true }) }
    for (const [s0, s1] of spans.slice(1)) {
      if (s0 <= hi + tol) hi = Math.max(hi, s1)
      else { flush(); [lo, hi] = [s0, s1] }
    }
    flush()
  }
  return out
}

/** Differences between `a` mapped by `map` and `b`, as messages; [] when equal. */
export function reflectionDiff (a: readonly Primitive[], b: readonly Primitive[], map: (v: Vec) => Vec, tol = 1e-7): string[] {
  const left = mergeSegments(atoms(a, map), tol)
  const right = mergeSegments(atoms(b, v => v), tol)
  const out: string[] = []
  for (const x of left) {
    const i = right.findIndex(y => same(x, y, tol))
    if (i < 0) out.push(`only in the reflection: ${x.key.split('|')[0]} ${JSON.stringify(x.pts.map(q => [+q.x.toFixed(5), +q.y.toFixed(5)]))}`)
    else right.splice(i, 1)
  }
  for (const y of right) out.push(`only in the other: ${y.key.split('|')[0]} ${JSON.stringify(y.pts.map(q => [+q.x.toFixed(5), +q.y.toFixed(5)]))}`)
  return out
}

export const flipX = (v: Vec): Vec => ({ x: -v.x, y: v.y })
export const flipY = (v: Vec): Vec => ({ x: v.x, y: -v.y })
