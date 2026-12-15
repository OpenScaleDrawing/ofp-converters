// Seeded random wall networks: polylines (open or closed) and stars of 2–6
// walls, widths 0–0.5 m a side, any angles, ends shared exactly and joined by
// stated corner connections. Each network carries its joints, so the check
// does not read them from the package.

import type { ConnectionInput, WallInput } from '../../src/index.ts'
import type { JointSpec } from './check.ts'

type V = [number, number]
type At = 'start' | 'end'

/** mulberry32: a small, well-mixed 32-bit generator. */
export function prng (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Network { readonly name: string, readonly walls: WallInput[], readonly joints: JointSpec[] }

export function network (seed: number): Network {
  const r = prng(seed)
  const width = (): number => r() < 0.15 ? 0 : Math.round(r() * 0.5 * 1000) / 1000
  const n = 2 + Math.floor(r() * 5)
  const kind = r() < 0.6 ? 'polyline' : 'star'
  const closed = kind === 'polyline' && n >= 3 && r() < 0.3
  const lines: Array<[V, V]> = []
  if (kind === 'polyline') {
    const pts: V[] = [[r() * 10 - 5, r() * 10 - 5]]
    for (let i = 0; i < n - (closed ? 1 : 0); i++) {
      const a = r() * 2 * Math.PI
      const l = 0.05 + r() * 4
      const p = pts[pts.length - 1]
      pts.push([p[0] + l * Math.cos(a), p[1] + l * Math.sin(a)])
    }
    if (closed) pts.push(pts[0])
    for (let i = 0; i < n; i++) lines.push([pts[i], pts[i + 1]])
  } else {
    const c: V = [r() * 10 - 5, r() * 10 - 5]
    for (let i = 0; i < n; i++) {
      const a = r() * 2 * Math.PI
      const l = 0.05 + r() * 4
      lines.push([c, [c[0] + l * Math.cos(a), c[1] + l * Math.sin(a)]])
    }
  }
  // Flip some walls, so ends meet head to head and tail to tail.
  const flipped = lines.map(() => r() < 0.5)
  const walls: Array<WallInput & { connections: ConnectionInput[] }> = lines.map(([a, b], i) => ({
    id: `w${i}`,
    start: flipped[i] ? b : a,
    end: flipped[i] ? a : b,
    leftWidth: width(),
    rightWidth: width(),
    connections: []
  }))
  // `which` is the line's own end: 0 its first point, 1 its second.
  const endOf = (i: number, which: 0 | 1): At => (which === 0) !== flipped[i] ? 'start' : 'end'
  const joints: JointSpec[] = []
  const link = (i: number, ai: At, k: number, ak: At): void => {
    // State it on one wall or the other, sometimes both.
    const pick = r()
    if (pick < 0.45 || pick >= 0.9) walls[i].connections.push({ at: ai, to: walls[k].id, toEnd: ak })
    if (pick >= 0.45) walls[k].connections.push({ at: ak, to: walls[i].id, toEnd: ai })
  }
  if (kind === 'polyline') {
    for (let i = 0; i + 1 < n; i++) {
      link(i, endOf(i, 1), i + 1, endOf(i + 1, 0))
      joints.push({ ends: [{ wall: walls[i].id, at: endOf(i, 1) }, { wall: walls[i + 1].id, at: endOf(i + 1, 0) }] })
    }
    if (closed) {
      link(n - 1, endOf(n - 1, 1), 0, endOf(0, 0))
      joints.push({ ends: [{ wall: walls[n - 1].id, at: endOf(n - 1, 1) }, { wall: walls[0].id, at: endOf(0, 0) }] })
    }
  } else {
    for (let i = 0; i + 1 < n; i++) link(i, endOf(i, 0), i + 1, endOf(i + 1, 0))
    joints.push({ ends: walls.map((w, i) => ({ wall: w.id, at: endOf(i, 0) })) })
  }
  return { name: `seed ${seed}: ${closed ? 'closed ' : ''}${kind} of ${n}`, walls, joints }
}
