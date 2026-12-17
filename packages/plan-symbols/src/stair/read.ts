// Reading a staircase's segments, shared by both layers. A segment that
// cannot be drawn (an unknown type, a required property missing or unusable,
// an entry that is not an object) is dropped with a `segment-dropped` note
// naming its index, and the walk goes on from the same edge.

import { isRecord, MAX_COUNT, MAX_LENGTH, type Report } from '../guard.ts'

/** Segments beyond this are not drawn. */
export const MAX_SEGMENTS = 1000
/** Turn angles below this (degrees) are raised to it. */
export const MIN_TURN = 0.01

export interface StraightSegment {
  type: 'straight'
  index: number
  /** A flight; otherwise a straight landing. */
  flight: boolean
  risers: number
  length: number
  width: number
}

export interface TurnSegment {
  type: 'turn'
  index: number
  winder: boolean
  /** A winder's risers; 0 for a turning landing. */
  risers: number
  left: boolean
  /** Degrees, in [MIN_TURN, 90]. */
  angle: number
  width: number
}

export type Segment = StraightSegment | TurnSegment

export interface ReadOptions {
  /** The OpenFloorPlan layer needs a positive length; the generic layer also
   *  takes 0, drawn as nothing. */
  zeroLength: boolean
}

/** The angle rule, the same in both layers: absent is 90; in (0, 0.01°)
 *  raised to 0.01° silently; at or below 0, above 90 or not finite, 90 with
 *  a note. */
export function readTurnAngle (r: Report, x: unknown, name: string): number {
  if (x === undefined) return 90
  if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0 || x > 90) {
    r.note('invalid-value', `${name} is ${typeof x === 'number' ? String(x) : 'not a number'}, not above 0 and at most 90, so 90 is used.`)
    return 90
  }
  return Math.max(x, MIN_TURN)
}

function readRisers (r: Report, x: unknown, name: string): number | null {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0.5) return null
  let n = Math.round(x)
  if (n !== x) r.note('invalid-value', `${name} is ${x}, not a whole number, so ${n} is used.`)
  if (n > MAX_COUNT) {
    r.capped(`risers over ${MAX_COUNT} capped at ${MAX_COUNT}`, `${name} ${n}`)
    n = MAX_COUNT
  }
  return n
}

function readLength (r: Report, x: unknown, name: string, zero: boolean): number | null {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || (x === 0 && !zero)) return null
  if (x > MAX_LENGTH) {
    r.note('invalid-value', `${name} is ${x} m, over the limit of ${MAX_LENGTH} m, so ${MAX_LENGTH} m is used.`)
    return MAX_LENGTH
  }
  return x
}

function readWidth (r: Report, x: unknown, name: string, fallback: number): number {
  if (x === undefined) return fallback
  if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0) {
    r.note('invalid-value', `${name} is not a positive finite number, so the staircase's width ${fallback} m is used.`)
    return fallback
  }
  if (x > MAX_LENGTH) {
    r.note('invalid-value', `${name} is ${x} m, over the limit of ${MAX_LENGTH} m, so ${MAX_LENGTH} m is used.`)
    return MAX_LENGTH
  }
  return x
}

function readTurn (r: Report, x: unknown, name: string, landing: boolean): 'none' | 'left' | 'right' | null {
  if (x === 'left' || x === 'right') return x
  if (landing) {
    if (x === undefined || x === 'none') return 'none'
    r.note('unknown-value', `${name} is not none, left or right, so none is used.`)
    return 'none'
  }
  return null
}

/** The segments to walk, index-aligned with the input (at most
 *  MAX_SEGMENTS); null where a segment is dropped. */
export function readSegments (r: Report, list: readonly unknown[], width: number, options: ReadOptions): Array<Segment | null> {
  if (list.length > MAX_SEGMENTS) r.capped(`${list.length} segments, of which the first ${MAX_SEGMENTS} are drawn`)
  const count = Math.min(list.length, MAX_SEGMENTS)
  const out: Array<Segment | null> = []
  for (let i = 0; i < count; i++) {
    const name = `segments[${i}]`
    const drop = (why: string): void => {
      r.note('segment-dropped', `Segment ${i} is left out: ${why}.`)
      out.push(null)
    }
    const x = list[i]
    if (!isRecord(x)) { drop('it is not an object'); continue }
    const type = x.type
    if (type !== 'flight' && type !== 'landing' && type !== 'winder') {
      drop(`its type ${typeof type === 'string' ? JSON.stringify(type.slice(0, 40)) : 'is missing or not a string, and'} is not flight, landing or winder`)
      continue
    }
    if (type === 'flight') {
      const risers = readRisers(r, x.risers, `${name}.risers`)
      if (risers === null) { drop('its risers is missing or not a count of at least 1'); continue }
      const length = readLength(r, x.length, `${name}.length`, options.zeroLength)
      if (length === null) { drop('its length is missing or not a usable length'); continue }
      out.push({ type: 'straight', index: i, flight: true, risers, length, width: readWidth(r, x.width, `${name}.width`, width) })
      continue
    }
    const turn = readTurn(r, x.turn, `${name}.turn`, type === 'landing')
    if (turn === null) { drop('a winder\'s turn must be left or right'); continue }
    if (turn === 'none') {
      const length = readLength(r, x.length, `${name}.length`, options.zeroLength)
      if (length === null) { drop('a straight landing needs a usable length'); continue }
      out.push({ type: 'straight', index: i, flight: false, risers: 0, length, width: readWidth(r, x.width, `${name}.width`, width) })
      continue
    }
    let risers = 0
    if (type === 'winder') {
      const n = readRisers(r, x.risers, `${name}.risers`)
      if (n === null) { drop('its risers is missing or not a count of at least 1'); continue }
      risers = n
    }
    const angle = readTurnAngle(r, x.angle, `${name}.angle`)
    out.push({ type: 'turn', index: i, winder: type === 'winder', risers, left: turn === 'left', angle, width: readWidth(r, x.width, `${name}.width`, width) })
  }
  return out
}
