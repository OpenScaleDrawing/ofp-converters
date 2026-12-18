// Walls as OFP draws them from core: each face of a wall, from its stated
// connections, and the outline of its joined body. At a corner each face is
// extended or trimmed to meet the other wall's face of the same name (OFP 14.5:
// the faces are mitred); at a T, each face meets the near face of the wall it
// joins, which is left as it is; an end with no connection, or with more than one
// corner at it, keeps its square end. A dimension of a face measures these ends,
// and the drawing order compares these bodies.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { add, cross, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { ANGLE_EPSILON } from '../constants.ts'
import { widthOf } from './walls.ts'

type End = 'start' | 'end'
type Side = 'left' | 'right'

export interface JoinedWall {
  // Each face's two ends, start then end, in the wall's direction.
  left: [Vec, Vec]
  right: [Vec, Vec]
  // The joined body: the left face start to end, then the right face end to start.
  body: Vec[]
}

interface Wall {
  id: string
  start: Vec
  end: Vec
  dir: Vec
  length: number
  left: number
  right: number
  connections: JsonObject[]
}

const isPoint = (v: Json | undefined): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x))

// A face's line: a point on it and the wall's direction.
function faceLine (w: Wall, side: Side): { at: Vec, dir: Vec } {
  const n = leftOf(w.dir)
  return { at: side === 'left' ? add(w.start, scale(n, w.left)) : sub(w.start, scale(n, w.right)), dir: w.dir }
}

// Where along `a` (as a distance from its point) it crosses `b`; undefined when the
// two are parallel.
function crossing (a: { at: Vec, dir: Vec }, b: { at: Vec, dir: Vec }): number | undefined {
  const d = cross(a.dir, b.dir)
  if (Math.abs(d) <= ANGLE_EPSILON) return undefined
  return cross(sub(b.at, a.at), b.dir) / d
}

// The walls of an OFP document as joined: by the first wall with each id, each
// wall that has two distinct finite ends.
export function joinedWalls (walls: readonly Json[]): Map<string, JoinedWall> {
  const list: Wall[] = []
  const byId = new Map<string, Wall>()
  for (const w of walls) {
    if (!isJsonObject(w) || typeof w.id !== 'string' || byId.has(w.id) || !isPoint(w.start) || !isPoint(w.end)) continue
    const dir = unit(sub(w.end, w.start))
    if (dir === undefined) continue
    const wall: Wall = {
      id: w.id,
      start: w.start,
      end: w.end,
      dir,
      length: Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]),
      left: widthOf(w.leftWidth),
      right: widthOf(w.rightWidth),
      connections: (Array.isArray(w.connections) ? w.connections : []).filter(isJsonObject)
    }
    list.push(wall)
    byId.set(w.id, wall)
  }

  // Corners at each end, stated on either wall; Ts, stated on the wall that ends.
  const corners = new Map<string, { other: Wall, otherEnd: End }[]>()
  const ts = new Map<string, Wall>()
  const key = (w: Wall, e: End): string => `${w.id}\u0000${e}`
  const addCorner = (w: Wall, e: End, other: Wall, otherEnd: End): void => {
    const list = corners.get(key(w, e)) ?? []
    if (!list.some(c => c.other === other && c.otherEnd === otherEnd)) list.push({ other, otherEnd })
    corners.set(key(w, e), list)
  }
  for (const w of list) {
    for (const c of w.connections) {
      const at = c.at
      if ((at !== 'start' && at !== 'end') || typeof c.to !== 'string') continue
      const other = byId.get(c.to)
      if (other === undefined || other === w) continue
      if (c.toEnd === 'start' || c.toEnd === 'end') {
        addCorner(w, at, other, c.toEnd)
        addCorner(other, c.toEnd, w, at)
      } else if (c.toEnd === undefined && !ts.has(key(w, at))) ts.set(key(w, at), other)
    }
  }

  const out = new Map<string, JoinedWall>()
  for (const w of list) {
    const t: Record<Side, Record<End, number>> = { left: { start: 0, end: w.length }, right: { start: 0, end: w.length } }
    for (const e of ['start', 'end'] as const) {
      const host = ts.get(key(w, e))
      const cs = corners.get(key(w, e)) ?? []
      if (host !== undefined && cs.length === 0) {
        // The near face of the host: the one on the side the wall's other end is on.
        const far = e === 'start' ? w.end : w.start
        const side: Side = cross(host.dir, sub(far, host.start)) >= 0 ? 'left' : 'right'
        const near = faceLine(host, side)
        for (const s of ['left', 'right'] as const) {
          const v = crossing(faceLine(w, s), near)
          if (v !== undefined) t[s][e] = v
        }
      } else if (host === undefined && cs.length === 1) {
        const { other } = cs[0]
        for (const s of ['left', 'right'] as const) {
          const v = crossing(faceLine(w, s), faceLine(other, s))
          if (v !== undefined) t[s][e] = v
        }
      }
    }
    const along = (s: Side, e: End): Vec => {
      const f = faceLine(w, s)
      return add(f.at, scale(w.dir, t[s][e]))
    }
    const left: [Vec, Vec] = [along('left', 'start'), along('left', 'end')]
    const right: [Vec, Vec] = [along('right', 'start'), along('right', 'end')]
    out.set(w.id, { left, right, body: [left[0], left[1], right[1], right[0]] })
  }
  return out
}
