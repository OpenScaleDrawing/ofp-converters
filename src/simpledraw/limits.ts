// How large a file this version of the converter reads. Its work grows faster than
// the number of elements a file holds, and far past this limit a conversion runs out
// of memory, so a larger file is refused, in either direction, before any is done.
// Likewise an OFP polygon: OFP's check of a ring that crosses itself compares every
// edge with every other, so its work grows with the square of the ring's points,
// and an OFP file with a polygon of more points than MAX_POLYGON_POINTS is refused.

import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'

export const MAX_ELEMENTS = 50_000

// The elements a file holds: the entries of every list `lists` holds.
export function elementCount (lists: Json | undefined): number {
  if (!isJsonObject(lists)) return 0
  let n = 0
  for (const v of Object.values(lists)) if (Array.isArray(v)) n += v.length
  return n
}

// How deeply the converter reads nested values. Its walks of a file are recursive,
// and the deepest a floor plan needs is a handful; far deeper, a walk would run out
// of stack, so such a file is refused, in either direction, before any is made. Data
// given as an object that holds itself nests without end, and is refused by the same
// test.
export const MAX_DEPTH = 256
export const TOO_DEEP = `values nested more than ${MAX_DEPTH} deep`

// Whether a value nests more than MAX_DEPTH deep, counting 1 for a value that holds
// no other. Stops at the first that does.
export function tooDeep (v: Json): boolean {
  const stack: [Json, number][] = [[v, 1]]
  while (stack.length > 0) {
    const [x, d] = stack.pop()!
    if (d > MAX_DEPTH) return true
    if (Array.isArray(x)) for (const y of x) stack.push([y, d + 1])
    else if (isJsonObject(x)) for (const y of Object.values(x)) stack.push([y, d + 1])
  }
  return false
}

// `what` holds that many: the file read, or the one that would be written.
export const tooLarge = (n: number, what = 'it holds'): string => `${what} ${n} elements, and the converter reads up to ${MAX_ELEMENTS}`

export const MAX_POLYGON_POINTS = 5_000

// The first polygon in an OFP file with more points than MAX_POLYGON_POINTS, its
// rings counted together: the element's list, place and id, and the count. The
// polygons are those whose rings OFP checks: a view's bounds, a level's footprint,
// a polygon shape, and the polygons of areas, floor openings, worktops and rooms.
export function overlargePolygon (doc: Json | undefined): { list: string, index: number, id: Json | undefined, count: number } | undefined {
  if (!isJsonObject(doc)) return undefined
  const length = (r: Json | undefined): number => (Array.isArray(r) ? r.length : 0)
  const polygon = (p: Json | undefined): number =>
    isJsonObject(p) ? length(p.outer) + (Array.isArray(p.holes) ? p.holes.reduce((n: number, h) => n + length(h), 0) : 0) : 0
  const points: Readonly<Record<string, (el: JsonObject) => number>> = {
    views: el => length(el.bounds),
    levels: el => length(el.footprint),
    shapes: el => (el.kind === 'polygon' ? polygon(el) : 0),
    areas: el => polygon(el.polygon),
    floorOpenings: el => polygon(el.polygon),
    worktops: el => polygon(el.polygon),
    rooms: el => (isJsonObject(el.derived) ? polygon(el.derived.polygon) : 0)
  }
  for (const [list, count] of Object.entries(points)) {
    const els = doc[list]
    if (!Array.isArray(els)) continue
    for (let index = 0; index < els.length; index++) {
      const el = els[index]
      if (!isJsonObject(el)) continue
      const n = count(el)
      if (n > MAX_POLYGON_POINTS) return { list, index, id: el.id, count: n }
    }
  }
  return undefined
}

export const tooManyPoints = (what: string, n: number): string => `${what} has a polygon of ${n} points, and the converter reads up to ${MAX_POLYGON_POINTS} in one polygon`
