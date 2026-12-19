// Walls as OFP draws them from core: each face of a wall, from its stated
// connections, and the outline of its joined body. At a corner each face is
// extended or trimmed to meet the other wall's face on the same side of the
// corner (OFP 14.5: the faces are mitred), which is its face of the same name when
// one wall runs into the other and of the other name when they run head to head or
// tail to tail; at a T, each face meets the near face of the wall it joins, which
// is left as it is, unless the T cannot be joined (tFace); an end with no
// connection, or with more than one corner at it, keeps its square end. A dimension of a face measures these ends. The drawing
// order compares the bodies, in which a mitre that runs further out than
// MITRE_FALLBACK_RATIO allows is cut square, as SimpleDraw cuts one, so that a
// corner of nearly parallel walls cannot reach far beyond them.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { add, cross, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { ANGLE_EPSILON, LENGTH_EPSILON, MITRE_FALLBACK_RATIO } from '../constants.ts'
import { widthOf } from './walls.ts'

type End = 'start' | 'end'
type Side = 'left' | 'right'

// A face shorter than this has no extent: the joined wall's face is trimmed to nothing.
// It is also the least distance from a host's line at which a T can tell which side
// of the host a wall lies.
const FACE_EXTENT_EPSILON = 1e-9
// A T between walls within this angle of parallel is not joined: the end is square.
const T_PARALLEL = (3 * Math.PI) / 180

export interface JoinedWall {
  // Whether each face has any length once joined. A face trimmed to nothing has none.
  extent: Record<Side, boolean>
  // Each face's two ends, start then end, in the wall's direction.
  left: [Vec, Vec]
  right: [Vec, Vec]
  // The joined body: the left face start to end, then the right face end to start,
  // with an over-long mitre cut square.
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

// The face of `host` that the end `e` of `w` meets in a T: the near face, the one
// on the side the wall's other end is on. None, so the end is left square, where
// that end lies on the host's line, where the walls are within T_PARALLEL of
// parallel, or where the wall runs toward the host at that end rather than away
// from it, so that its faces would have to run on past its end, through the host's
// body, to reach the near face (a wall folded back inside its neighbour). Each is
// how OFP's reference geometry reads a T it cannot join. (That geometry takes the
// wall's middle where its other end lies on the host's line; the wall then runs
// toward the host at the T, so the end is square either way.)
function tFace (w: Wall, e: End, host: Wall): { at: Vec, dir: Vec } | undefined {
  const side = cross(host.dir, sub(e === 'start' ? w.end : w.start, host.start))
  const across = cross(host.dir, w.dir)
  if (Math.abs(side) <= FACE_EXTENT_EPSILON || Math.abs(across) < Math.sin(T_PARALLEL)) return undefined
  const sign = side > 0 ? 1 : -1
  if (e === 'start' ? sign * across <= 0 : sign * across >= 0) return undefined
  return faceLine(host, sign > 0 ? 'left' : 'right')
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
    // The ends whose mitre the body cuts square.
    const square = new Set<End>()
    for (const e of ['start', 'end'] as const) {
      const host = ts.get(key(w, e))
      const cs = corners.get(key(w, e)) ?? []
      if (host !== undefined && cs.length === 0) {
        const near = tFace(w, e, host)
        if (near !== undefined) {
          for (const s of ['left', 'right'] as const) {
            const v = crossing(faceLine(w, s), near)
            if (v !== undefined) t[s][e] = v
          }
        }
      } else if (host === undefined && cs.length === 1) {
        const { other, otherEnd } = cs[0]
        // Walls that both start, or both end, here run opposite ways, so the face on
        // a given side of the corner has the other name on the other wall.
        const paired = (s: Side): Side => (otherEnd !== e ? s : s === 'left' ? 'right' : 'left')
        let long = false
        for (const s of ['left', 'right'] as const) {
          const v = crossing(faceLine(w, s), faceLine(other, paired(s)))
          if (v === undefined) continue
          t[s][e] = v
          // The corner offset: along the wall from the square end, and the face's
          // width across it. A trim is limited by the wall's length too.
          const width = w[s]
          if (width <= 0) continue
          const adjust = e === 'start' ? -v : v - w.length
          const ratio = MITRE_FALLBACK_RATIO * Math.max(width, other[paired(s)])
          const limit = adjust < 0 ? Math.min(ratio, w.length) : ratio
          if (Math.hypot(adjust, width) > limit + LENGTH_EPSILON) long = true
        }
        if (long) square.add(e)
      }
    }
    const along = (s: Side, e: End, cut = false): Vec => {
      const f = faceLine(w, s)
      return add(f.at, scale(w.dir, cut ? (e === 'start' ? 0 : w.length) : t[s][e]))
    }
    const left: [Vec, Vec] = [along('left', 'start'), along('left', 'end')]
    const right: [Vec, Vec] = [along('right', 'start'), along('right', 'end')]
    const b = (s: Side, e: End): Vec => along(s, e, square.has(e))
    out.set(w.id, { extent: { left: t.left.end - t.left.start > FACE_EXTENT_EPSILON, right: t.right.end - t.right.start > FACE_EXTENT_EPSILON }, left, right, body: [b('left', 'start'), b('left', 'end'), b('right', 'end'), b('right', 'start')] })
  }
  return out
}
