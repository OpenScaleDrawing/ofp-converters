// From walls and stated connections to the plan's topology: which walls are
// usable, which ends are joined at which joint, which ends meet another wall
// in a T. Coordinates are not changed here.

import type { Note, PlanInput, WallEndName, WallInput } from './types.ts'
import { distance, distanceToSegment, type Vec2 } from './vec.ts'

/** Geometric tolerance, in metres. */
export const EPS = 1e-9

/** A wall as read, with what is known about it before any join. */
export interface WallRec {
  readonly index: number
  readonly input: WallInput
  readonly id: string
  readonly start: Vec2
  readonly end: Vec2
  readonly lw: number
  readonly rw: number
  readonly thickness: number
  readonly filled: boolean
  /** Finite, widths not negative, id not a repeat. */
  readonly valid: boolean
  /** Valid and of positive length: takes part in joins and is built. */
  readonly usable: boolean
  readonly zeroWidth: boolean
}

export interface EndRef { readonly wall: number, readonly at: WallEndName }

/** Corner-joined ends meeting at one point. */
export interface JointTopo {
  readonly ends: EndRef[]
}

/** A wall end meeting another wall part-way along, in a T. */
export interface TeeLink { readonly wall: number, readonly at: WallEndName, readonly other: number }

export interface Topology {
  readonly walls: WallRec[]
  readonly joints: JointTopo[]
  /** `${wall}:${at}` → the T at that end. */
  readonly tEnds: Map<string, TeeLink>
  readonly notes: Note[]
}

export function endKey (wall: number, at: WallEndName): string { return `${wall}:${at}` }

export function endPoint (w: WallRec, at: WallEndName): Vec2 { return at === 'start' ? w.start : w.end }

function finitePoint (p: unknown): p is Vec2 {
  return Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
}

function isEndName (v: unknown): v is WallEndName { return v === 'start' || v === 'end' }

export function readWalls (input: PlanInput, notes: Note[]): WallRec[] {
  const seen = new Set<string>()
  const walls: WallRec[] = []
  const list = Array.isArray(input.walls) ? input.walls : []
  list.forEach((w, index) => {
    const id = typeof w?.id === 'string' ? w.id : String(w?.id)
    let valid = true
    if (!finitePoint(w?.start) || !finitePoint(w?.end) ||
      !Number.isFinite(w.leftWidth) || !Number.isFinite(w.rightWidth) ||
      w.leftWidth < 0 || w.rightWidth < 0) {
      valid = false
      notes.push({ code: 'invalid-wall', wall: id, message: `wall ${id}: a coordinate or width is not a finite number of at least 0; not drawn` })
    } else if (seen.has(id)) {
      valid = false
      notes.push({ code: 'duplicate-id', wall: id, message: `wall ${id}: a second wall with this id; not drawn` })
    }
    if (valid) seen.add(id)
    const start: Vec2 = valid ? [w.start[0], w.start[1]] : [0, 0]
    const end: Vec2 = valid ? [w.end[0], w.end[1]] : [0, 0]
    const lw = valid ? w.leftWidth : 0
    const rw = valid ? w.rightWidth : 0
    let usable = valid
    if (valid && distance(start, end) < EPS) {
      usable = false
      notes.push({ code: 'zero-length-wall', wall: id, message: `wall ${id}: start and end are the same point; not drawn or joined` })
    }
    const zeroWidth = usable && lw + rw <= EPS
    if (zeroWidth) notes.push({ code: 'zero-width-wall', wall: id, message: `wall ${id}: both widths are 0; drawn as its line` })
    walls.push({ index, input: w, id, start, end, lw, rw, thickness: lw + rw, filled: w?.filled !== false, valid, usable, zeroWidth })
  })
  return walls
}

export function buildTopology (input: PlanInput, walls: WallRec[], notes: Note[]): Topology {
  const byId = new Map<string, number>()
  for (const w of walls) if (w.valid) byId.set(w.id, w.index)
  const separators = new Set(Array.isArray(input.separators) ? input.separators : [])

  const cornerLinks: Array<[EndRef, EndRef]> = []
  const linkSeen = new Set<string>()
  const tCandidates = new Map<string, TeeLink>()

  for (const w of walls) {
    if (!w.usable) continue
    const conns = Array.isArray(w.input.connections) ? w.input.connections : []
    for (const c of conns) {
      if (!isEndName(c?.at)) continue
      const target = byId.get(c.to)
      if (target === undefined) {
        if (separators.has(c.to)) {
          notes.push({ code: 'connection-to-separator', wall: w.id, other: c.to, message: `wall ${w.id}: its ${c.at} connects to separator ${c.to}; the end is left square` })
        } else {
          notes.push({ code: 'connection-target-missing', wall: w.id, other: c.to, message: `wall ${w.id}: its ${c.at} connects to ${c.to}, which is not a wall on this plan; ignored` })
        }
        continue
      }
      if (target === w.index) {
        notes.push({ code: 'connection-to-self', wall: w.id, message: `wall ${w.id}: a connection to itself; ignored` })
        continue
      }
      const other = walls[target]
      if (!other.usable) continue
      const limit = Math.max(w.thickness, other.thickness, 0.01)
      const here = endPoint(w, c.at)
      if (isEndName(c.toEnd)) {
        const gap = distance(here, endPoint(other, c.toEnd))
        if (gap > limit + EPS) {
          notes.push({ code: 'link-too-far', wall: w.id, other: other.id, message: `wall ${w.id}: its ${c.at} is ${round(gap)} m from ${other.id}'s ${c.toEnd}, more than ${round(limit)} m; not joined` })
          continue
        }
        const a = endKey(w.index, c.at)
        const b = endKey(target, c.toEnd)
        const key = a < b ? `${a}|${b}` : `${b}|${a}`
        if (linkSeen.has(key)) continue
        linkSeen.add(key)
        cornerLinks.push([{ wall: w.index, at: c.at }, { wall: target, at: c.toEnd }])
      } else {
        const gap = distanceToSegment(here, other.start, other.end)
        if (gap > limit + EPS) {
          notes.push({ code: 'link-too-far', wall: w.id, other: other.id, message: `wall ${w.id}: its ${c.at} is ${round(gap)} m from ${other.id}, more than ${round(limit)} m; not joined` })
          continue
        }
        const key = endKey(w.index, c.at)
        if (tCandidates.has(key)) {
          if (tCandidates.get(key)?.other !== target) {
            notes.push({ code: 'connection-conflict', wall: w.id, other: other.id, message: `wall ${w.id}: its ${c.at} meets more than one wall in a T; the first is kept` })
          }
          continue
        }
        tCandidates.set(key, { wall: w.index, at: c.at, other: target })
      }
    }
  }

  // Joints: connected components of the corner links, in order of first appearance.
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let r = k
    while (parent.get(r) !== r) r = parent.get(r) as string
    let x = k
    while (x !== r) { const next = parent.get(x) as string; parent.set(x, r); x = next }
    return r
  }
  const order: string[] = []
  const refOf = new Map<string, EndRef>()
  for (const [a, b] of cornerLinks) {
    for (const e of [a, b]) {
      const k = endKey(e.wall, e.at)
      if (!parent.has(k)) { parent.set(k, k); order.push(k); refOf.set(k, e) }
    }
    const ra = find(endKey(a.wall, a.at))
    const rb = find(endKey(b.wall, b.at))
    if (ra !== rb) parent.set(rb, ra)
  }
  const groups = new Map<string, EndRef[]>()
  for (const k of order) {
    const r = find(k)
    if (!groups.has(r)) groups.set(r, [])
    ;(groups.get(r) as EndRef[]).push(refOf.get(k) as EndRef)
  }
  const joints: JointTopo[] = []
  for (const ends of groups.values()) {
    const count = new Map<number, number>()
    for (const e of ends) count.set(e.wall, (count.get(e.wall) ?? 0) + 1)
    const kept = ends.filter(e => count.get(e.wall) === 1)
    for (const [wall, n] of count) {
      if (n > 1) notes.push({ code: 'wall-twice-at-joint', wall: walls[wall].id, message: `wall ${walls[wall].id}: both ends are joined at one point; both left square` })
    }
    if (kept.length >= 2) joints.push({ ends: kept })
  }

  const cornered = new Set<string>()
  for (const j of joints) for (const e of j.ends) cornered.add(endKey(e.wall, e.at))
  for (const [a, b] of cornerLinks) { cornered.add(endKey(a.wall, a.at)); cornered.add(endKey(b.wall, b.at)) }
  const tEnds = new Map<string, TeeLink>()
  for (const [key, tee] of tCandidates) {
    if (cornered.has(key)) {
      notes.push({ code: 'connection-conflict', wall: walls[tee.wall].id, other: walls[tee.other].id, message: `wall ${walls[tee.wall].id}: an end with both a corner and a T; the corner is kept` })
      continue
    }
    tEnds.set(key, tee)
  }
  return { walls, joints, tEnds, notes }
}

export function round (v: number): string {
  return String(Math.round(v * 1e6) / 1e6)
}
