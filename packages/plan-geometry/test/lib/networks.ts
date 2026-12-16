// Seeded random wall networks: polylines (open or closed) and stars of 2–6
// walls, widths 0–0.5 m a side, any angles, joined by stated corner
// connections. Some networks also have joined ends a few millimetres apart
// (so they move to their joint's point), walls meeting others in a T, gaps
// (overlapping, and past the ends), and walls drawn without a fill. Each
// network carries its joints, Ts and gaps, so the check does not read them
// from the package.

import type { ConnectionInput, GapInput, WallInput } from '../../src/index.ts'
import type { JointSpec, TSpec } from './check.ts'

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

export interface Network { readonly name: string, readonly walls: WallInput[], readonly joints: JointSpec[], readonly tees: TSpec[], readonly gaps: GapInput[] }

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
  type Mutable = { -readonly [K in keyof WallInput]: WallInput[K] } & { connections: ConnectionInput[] }
  const walls: Mutable[] = lines.map(([a, b], i) => ({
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
  // Joined ends up to 4 mm apart, within every link limit (at least 0.01 m).
  const jitter = r() < 0.3
  if (jitter) {
    for (const j of joints) {
      for (const e of j.ends) {
        const w = walls.find(x => x.id === e.wall) as Mutable
        const a = r() * 2 * Math.PI
        const m = r() * 0.002
        const p = e.at === 'start' ? w.start : w.end
        const q: V = [p[0] + m * Math.cos(a), p[1] + m * Math.sin(a)]
        if (e.at === 'start') w.start = q
        else w.end = q
      }
    }
  }
  // Walls meeting a wall of the network in a T, at 15°–165° to it.
  const tees: TSpec[] = []
  const hosts = walls.length
  const stubs = r() < 0.4 ? 1 + Math.floor(r() * 2) : 0
  for (let i = 0; i < stubs; i++) {
    const host = walls[Math.floor(r() * hosts)]
    const hu = [host.end[0] - host.start[0], host.end[1] - host.start[1]]
    const k = 0.25 + r() * 0.5
    const off = (r() - 0.5) * 0.004
    const hl = Math.hypot(hu[0], hu[1])
    const at: V = [host.start[0] + hu[0] * k - hu[1] / hl * off, host.start[1] + hu[1] * k + hu[0] / hl * off]
    const angle = Math.atan2(hu[1], hu[0]) + (r() < 0.5 ? 1 : -1) * (15 + r() * 150) * Math.PI / 180
    const l = 0.3 + r() * 2.2
    const far: V = [at[0] + l * Math.cos(angle), at[1] + l * Math.sin(angle)]
    const flip = r() < 0.5
    const id = `t${i}`
    const end: 'start' | 'end' = flip ? 'end' : 'start'
    walls.push({ id, start: flip ? far : at, end: flip ? at : far, leftWidth: width(), rightWidth: width(), connections: [{ at: end, to: host.id }] })
    tees.push({ wall: id, at: end, other: host.id })
  }
  for (const w of walls) if (r() < 0.15) w.filled = false
  // Gaps: none, one or two a wall, some overlapping, some past an end.
  const gaps: GapInput[] = []
  if (r() < 0.35) {
    for (const w of walls) {
      const L = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1])
      const count = Math.floor(r() * 3)
      for (let g = 0; g < count; g++) gaps.push({ id: `${w.id}g${g}`, wall: w.id, centre: -0.2 + r() * (L + 0.4), width: 0.05 + r() * 1.15 })
    }
  }
  const extras = [jitter ? 'offset ends' : '', tees.length ? `${tees.length} T` : '', gaps.length ? `${gaps.length} gaps` : ''].filter(Boolean).join(', ')
  return { name: `seed ${seed}: ${closed ? 'closed ' : ''}${kind} of ${n}${extras ? ` (${extras})` : ''}`, walls, joints, tees, gaps }
}
