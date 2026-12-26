// Staircases. A SimpleDraw staircase is one straight part of `treads` equal steps,
// the top one level with the floor above; in OFP that is a flight of `treads`
// risers over all but the last going, then a straight landing one going long. A
// part with no height is a landing. Parts that chain (the next one starts at the
// height and on the edge where the last one ends, with risers of one height and
// one tread colour) are one OFP staircase; a part that chains by height and starts
// on another's top landing but does not fit its run starts from that landing;
// every other part is a staircase of its own. Backward, each segment gives back a
// part. See DESIGN-NOTES.md, "Staircases".

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { cosDeg, mod360, roundAngle, roundLength, shortestDecimal, sinDeg } from '../../util/round.ts'
import { colourKey, ofpColour } from '../colour.ts'
import { isLoadableColour } from '../load.ts'
import { LENGTH_EPSILON, RISER_EQUALITY, STAIR_CHAINING, STAIR_PATTERN } from '../constants.ts'
import { angleOf } from './text.ts'

type Vec = [number, number]

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const attrsOf = (it: JsonObject): JsonObject => (isJsonObject(it.itemAttributes) ? it.itemAttributes : {})

// SimpleDraw's height for a staircase that stores none (m): 2.4 m, or 96 in.
export const stairDefaultHeight = (imperial: boolean): number => (imperial ? 2.4384 : 2.4)
// The colour SimpleDraw draws treads in when a staircase sets none; no style key
// feeds it.
export const DEFAULT_TREAD_COLOUR = '#D8B589'

// The value an absent key of a staircase resolves to, by its path in the element:
// its height, its base and its tread colour.
export function stairDefault (path: readonly string[], imperial: boolean): Json | undefined {
  const p = path[0] === 'itemAttributes' ? path.slice(1) : path
  if (p.length === 2 && p[0] === 'colors3d' && p[1] === 'treads') return DEFAULT_TREAD_COLOUR
  if (p.length !== 1) return undefined
  return p[0] === 'height' ? stairDefaultHeight(imperial) : p[0] === 'base' ? 0 : undefined
}

// The tread count the plan draws when a staircase stores none.
const DEFAULT_TREADS = 12
export const MAX_TREADS = 1000

// The tread count the plan draws: the stored one rounded (halves up) and clamped to
// 1–1000; 1 for one that is not a number, which draws no tread lines; 12 when
// absent.
export function treadsOf (it: JsonObject): number {
  const a = attrsOf(it)
  if (!Object.hasOwn(a, 'treads')) return DEFAULT_TREADS
  const t = a.treads
  if (!isNumber(t)) return 1
  return Math.min(MAX_TREADS, Math.max(1, Math.round(t)))
}

// A staircase's height as the app draws it: a negative one is a flat flight.
const drawnHeight = (h: number): number => Math.max(0, h)

// ---- Geometry ------------------------------------------------------------------------

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]]
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k]
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1]
const dist = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1])
// The unit vector of a direction of travel (degrees clockwise from +y), and the
// vector a quarter turn to its left.
const along = (d: number): Vec => [sinDeg(d), cosDeg(d)]
const leftOf = (u: Vec): Vec => [-u[1], u[0]]

// An edge a segment starts from: its centre, the direction of travel across it, and
// its length.
export interface Edge { m: Vec, d: number, w: number }

// The four corners of a rectangle `w` wide across the direction `d`, `l` long
// along it, from the centre of its bottom edge.
function rectangle (m: Vec, d: number, w: number, l: number): Vec[] {
  const u = along(d)
  const s = scale(leftOf(u), w / 2)
  const top = add(m, scale(u, l))
  return [add(m, s), sub(m, s), sub(top, s), add(top, s)]
}

// Whether every corner of each set lies within the chaining tolerance of a corner
// of the other.
function sameCorners (a: readonly Vec[], b: readonly Vec[]): boolean {
  const near = (p: Vec, q: readonly Vec[]): boolean => q.some(x => dist(p, x) <= STAIR_CHAINING + LENGTH_EPSILON)
  return a.every(p => near(p, b)) && b.every(p => near(p, a))
}

// ---- Forward -------------------------------------------------------------------------

// A staircase item as the app loads it, read as one part.
export interface Part {
  id: string
  // Its place in `items`.
  index: number
  it: JsonObject
  centre: Vec
  // The direction of travel, at OFP's precision, in [0, 360).
  d: number
  w: number
  l: number
  treads: number
  height: number
  base: number
  // Its tread colour in core's form, if it sets one.
  colour?: string
}

// Whether a staircase can be held in OFP core: a numeric centre, a width and
// length above 0, an angle that is a number when present, and a flight whose two
// lengths are not 0 at OFP's precision. It reads the staircase as loaded, and the
// load has already removed a height or base that is not a number.
export function stairHasCoreForm (it: JsonObject, imperial: boolean): boolean {
  const a = attrsOf(it)
  if (!isNumber(it.x) || !isNumber(it.y) || !isNumber(it.width) || !isNumber(it.length) || it.width <= 0 || it.length <= 0) return false
  if (it.angle !== undefined && !isNumber(it.angle)) return false
  const h = drawnHeight(isNumber(a.height) ? a.height : stairDefaultHeight(imperial))
  const n = treadsOf(it)
  if (h > 0 && n >= 2) return roundLength(it.length * (n - 1) / n) > 0 && roundLength(it.length / n) > 0
  return true
}

export function partOf (it: JsonObject, index: number, imperial: boolean): Part {
  const a = attrsOf(it)
  const angle = isNumber(it.angle) ? it.angle : 0
  const p: Part = {
    id: it.id as string,
    index,
    it,
    centre: [it.x as number, it.y as number],
    d: mod360(roundAngle(mod360(-angle * 180 / Math.PI))),
    w: it.width as number,
    l: it.length as number,
    treads: treadsOf(it),
    height: drawnHeight(isNumber(a.height) ? a.height : stairDefaultHeight(imperial)),
    base: isNumber(a.base) ? a.base : 0
  }
  const c = isJsonObject(a.colors3d) && isLoadableColour(a.colors3d.treads) ? ofpColour(a.colors3d.treads) : undefined
  if (c !== undefined) p.colour = c
  return p
}

const isFlat = (p: Part): boolean => p.height === 0
// One riser and some height: a flight OFP cannot hold, written as a landing.
const isOneRiser = (p: Part): boolean => p.treads === 1 && p.height > 0
const riserOf = (p: Part): number => p.height / p.treads

const bottomOf = (p: Part): Edge => ({ m: sub(p.centre, scale(along(p.d), p.l / 2)), d: p.d, w: p.w })
const topOf = (p: Part): Edge => ({ m: add(p.centre, scale(along(p.d), p.l / 2)), d: p.d, w: p.w })
const cornersOf = (p: Part): Vec[] => rectangle(bottomOf(p).m, p.d, p.w, p.l)

// The kinds of the report a staircase is counted under: "staircases" when its
// tread count is absent, not a number, rounded or clamped, when it is a landing with
// more than one tread, or when it has one riser. Its only colour slot is its
// treads'; the app draws no other.
export function stairListed (it: JsonObject, imperial: boolean): string[] {
  const p = partOf(it, 0, imperial)
  const a = attrsOf(it)
  const out: string[] = []
  if (a.treads !== p.treads || (isFlat(p) && p.treads !== 1) || isOneRiser(p)) out.push('staircases')
  return out
}

// Whether a part with risers runs straight on from `e`: each corner of its footprint,
// as SimpleDraw draws it, within the chaining tolerance of the same corner of the
// footprint the run gives it, which starts on the edge's centre and goes the run's
// way, as wide and as long as the part. Corner for corner, so a part turned by any
// amount the tolerance does not cover, a half turn included, does not run straight on.
function startsOn (e: Edge, p: Part): boolean {
  const stored = footprintOf(p.it)!
  return rectangle(e.m, e.d, p.w, p.l).every((c, i) => dist(c, stored[i]) <= STAIR_CHAINING + LENGTH_EPSILON)
}

// A flat part's extent along the direction `d` and across it, read from its
// footprint alone: its own length is the extent along `d` if it lies that way,
// else its width.
const extentAlong = (p: Part, d: number): number => (Math.abs(dot(along(p.d), along(d))) >= 0.5 ? p.l : p.w)
const extentAcross = (p: Part, d: number): number => (Math.abs(dot(along(p.d), along(d))) >= 0.5 ? p.w : p.l)

// Whether a flat part's footprint is the outline of a turn entered from `e`: the
// entry edge drawn out along the direction of travel by the part's length that way.
function isTurnOutline (e: Edge, p: Part): boolean {
  return sameCorners(rectangle(e.m, e.d, e.w, extentAlong(p, e.d)), cornersOf(p))
}

// The exit edge of a 90° turn entered from `e` with exit width `wx`.
export function turnExit (e: Edge, wx: number, turn: 'left' | 'right'): Edge {
  const u = along(e.d)
  const side = scale(leftOf(u), (turn === 'left' ? 1 : -1) * e.w / 2)
  return { m: add(add(e.m, side), scale(u, wx / 2)), d: mod360(e.d + (turn === 'left' ? -90 : 90)), w: wx }
}

// One part's place in a run.
interface Placed { p: Part, segments: JsonObject[], exit: Edge }

// Whether a part may join a run whose last part is `last`: its base at the run's
// top, a tread colour the same as the run's, and, if it has risers, a height of
// riser within RISER_EQUALITY of every part's in the run that has risers.
function fits (run: readonly Placed[], last: Part, p: Part): boolean {
  if (isOneRiser(p) || Math.abs(p.base - (last.base + last.height)) > LENGTH_EPSILON) return false
  if (colourKey(p.colour ?? DEFAULT_TREAD_COLOUR) !== colourKey(run[0].p.colour ?? DEFAULT_TREAD_COLOUR)) return false
  if (isFlat(p)) return true
  return run.every(x => isFlat(x.p) || Math.abs(riserOf(x.p) - riserOf(p)) <= RISER_EQUALITY)
}

// A flight part's two segments.
function flightSegments (p: Part): JsonObject[] {
  return [
    { type: 'flight', risers: p.treads, length: roundLength(p.l * (p.treads - 1) / p.treads) },
    { type: 'landing', length: roundLength(p.l / p.treads) }
  ]
}

const withWidth = (s: JsonObject, w: number, runWidth: number): JsonObject => (w === runWidth ? s : { ...s, width: w })

// A staircase's run: the parts it absorbs, in order, each with its segments, and
// the run's segments' width (its first part's).
export interface Run { parts: Placed[], width: number }

// The first segments of a run, from its first part.
function head (p: Part): Placed {
  const segments = isFlat(p) || isOneRiser(p) ? [{ type: 'landing', length: p.l }] : flightSegments(p)
  return { p, segments, exit: topOf(p) }
}

// The next part of a run, of the parts not yet used, in `items` order, or undefined.
// A flat part is read by its footprint alone, never by its stored angle: a turn when
// it is the turn's outline and a part that may join the run starts on the turn's exit
// edge; otherwise a straight landing, as long as its extent along the run's direction
// and, when it is the outline, as wide as the edge it is entered by, else as wide as
// its extent across.
function next (run: Run, unused: readonly Part[]): Placed | undefined {
  const last = run.parts[run.parts.length - 1]
  const e = last.exit
  for (const p of unused) {
    if (!fits(run.parts, last.p, p)) continue
    if (!isFlat(p)) {
      if (startsOn(e, p)) return { p, segments: flightSegments(p).map(s => withWidth(s, p.w, run.width)), exit: topOf(p) }
      continue
    }
    const wx = extentAlong(p, e.d)
    const straight = (w: number): Placed =>
      ({ p, segments: [withWidth({ type: 'landing', length: wx }, w, run.width)], exit: { m: add(e.m, scale(along(e.d), wx)), d: e.d, w } })
    if (isTurnOutline(e, p)) {
      for (const turn of ['left', 'right'] as const) {
        const exit = turnExit(e, wx, turn)
        // The flat part adds nothing a later part must match but its base, so the
        // part after it fits the run as it would fit after the flat part.
        const after = unused.find(q => q !== p && !isFlat(q) && fits(run.parts, p, q) && startsOn(exit, q))
        if (after !== undefined) return { p, segments: [withWidth({ type: 'landing', turn }, wx, run.width)], exit }
      }
      return straight(e.w)
    }
    const wa = extentAcross(p, e.d)
    if (sameCorners(rectangle(e.m, e.d, wa, wx), cornersOf(p))) return straight(wa)
  }
  return undefined
}

// Whether `b` could follow `a` at all: its base at `a`'s top, and an edge of its
// footprint (its bottom edge, for a part with risers) along one of `a`'s, the
// shorter of the two lying on the longer, so that a wider or a narrower part could.
// Within twice the chaining tolerance: after a flat part, `next` places a part on
// the edge the run gives it, not on the flat part's own, and each may be up to the
// tolerance from that edge.
function mayFollow (a: Part, b: Part): boolean {
  if (Math.abs(b.base - (a.base + a.height)) > LENGTH_EPSILON) return false
  const ca = cornersOf(a)
  const cb = cornersOf(b)
  const edges = (c: Vec[]): [Vec, Vec][] => c.map((p, i) => [p, c[(i + 1) % 4]])
  const near = (p: Vec, [x, y]: [Vec, Vec]): boolean => distToSegment(p, x, y) <= 2 * (STAIR_CHAINING + LENGTH_EPSILON)
  const on = ([p, q]: [Vec, Vec], e: [Vec, Vec]): boolean => near(p, e) && near(q, e)
  const mine = isFlat(b) ? edges(cb) : [[cb[0], cb[1]] as [Vec, Vec]]
  return mine.some(m => edges(ca).some(e => on(m, e) || on(e, m)))
}

function distToSegment (p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a)
  const len2 = dot(ab, ab)
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2))
  return dist(p, add(a, scale(ab, t)))
}

// Whether a run started at `a` would take `b` next.
const chainsOnto = (a: Part, b: Part): boolean => !isOneRiser(a) && next({ parts: [head(a)], width: a.w }, [b]) !== undefined

const byId = (a: Part, b: Part): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.index - b.index)

// The parts in runs: each run starts from the unused part with the smallest id that no
// other unused part could be followed by. Where every unused part could be (abutting
// flat parts, which could follow each other either way), it starts from the part with
// the smallest id that no other unused part's run would take next, else the part with
// the smallest id: ids, not the order the parts are stored in, decide which run takes
// a part two runs could take. Each run takes the parts that chain onto it, in turn.
export function runsOf (parts: readonly Part[]): Run[] {
  const runs: Run[] = []
  const unused = [...parts]
  while (unused.length > 0) {
    const first = [...unused].sort(byId).find(b => !unused.some(a => a !== b && mayFollow(a, b))) ??
      [...unused].sort(byId).find(b => !unused.some(a => a !== b && chainsOnto(a, b))) ?? [...unused].sort(byId)[0]
    unused.splice(unused.indexOf(first), 1)
    const run: Run = { parts: [head(first)], width: first.w }
    if (!isOneRiser(first)) {
      for (;;) {
        const n = next(run, unused)
        if (n === undefined) break
        run.parts.push(n)
        unused.splice(unused.indexOf(n.p), 1)
      }
    }
    runs.push(run)
  }
  return runs
}

// Where a run's first part starts, if it starts on a landing of another run: the
// first part, in `items` order, whose base plus height is the run's base and whose
// top landing the run's bottom edge lies on (within the chaining tolerance), and
// the index of that landing in its run's segments.
function landingUnder (run: Run, runs: readonly Run[]): { run: Run, segment: number } | undefined {
  const b = run.parts[0].p
  // A part of one riser is a staircase of its own, at its own base.
  if (isOneRiser(b)) return undefined
  const be = rectangle(bottomOf(b).m, b.d, b.w, 0).slice(0, 2)
  const candidates: { run: Run, segment: number, index: number }[] = []
  for (const r of runs) {
    if (r === run) continue
    let segment = 0
    for (const x of r.parts) {
      const top = segment + x.segments.length - 1
      segment += x.segments.length
      const a = x.p
      if (isOneRiser(a) || Math.abs(b.base - (a.base + a.height)) > LENGTH_EPSILON) continue
      // The top landing's footprint: the last going of a part with risers, or the
      // flat part itself.
      const going = isFlat(a) ? a.l : a.l / a.treads
      const m = isFlat(a) ? bottomOf(a).m : sub(topOf(a).m, scale(along(a.d), going))
      const box = rectangle(m, a.d, a.w, going)
      if (be.every(p => inBox(p, box))) candidates.push({ run: r, segment: top, index: a.index })
    }
  }
  candidates.sort((x, y) => x.index - y.index)
  return candidates[0]
}

// Whether a point lies in a rectangle (its corners in order) or within the chaining
// tolerance of it.
function inBox (p: Vec, box: readonly Vec[]): boolean {
  const inside = box.every((a, i) => {
    const b = box[(i + 1) % 4]
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0
  }) || box.every((a, i) => {
    const b = box[(i + 1) % 4]
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 0
  })
  return inside || box.some((a, i) => distToSegment(p, a, box[(i + 1) % 4]) <= STAIR_CHAINING + LENGTH_EPSILON)
}

// A sum with the floating-point noise of the adding taken off: the shortest decimal
// within a few units of the last place.
export const clean = (x: number): number => shortestDecimal(x, c => Math.abs(c - x) <= 8 * Number.EPSILON * Math.max(1, Math.abs(x)))

export interface StairCore {
  core: JsonObject
  // The SimpleDraw ids it absorbs, first part first, and the names its residue
  // gives the later parts.
  sdIds: string[]
  names?: string[]
}

// Each run's core, in the order the runs' first parts are stored. A run that starts
// on another's landing starts `from` it, unless that would make a loop of runs
// starting on each other: the runs are taken in the order `runsOf` makes them, which
// ids decide, and the one that would close a loop does not.
export function forwardStairs (parts: readonly Part[]): StairCore[] {
  const runs = runsOf(parts)
  const under = new Map<Run, { run: Run, segment: number }>()
  for (const r of runs) {
    const u = landingUnder(r, runs)
    if (u === undefined) continue
    let at: Run | undefined = u.run
    while (at !== undefined && at !== r) at = under.get(at)?.run
    if (at !== r) under.set(r, u)
  }
  return [...runs].sort((x, y) => x.parts[0].p.index - y.parts[0].p.index).map(r => {
    const first = r.parts[0].p
    const b = bottomOf(first)
    const core: JsonObject = { id: first.id }
    // The staircase's name is its first part's, as the import gives it back.
    if (typeof first.it.name === 'string') core.name = first.it.name
    const u = under.get(r)
    if (u !== undefined) core.from = { stair: u.run.parts[0].p.id, segment: u.segment }
    const rise = r.parts.length === 1 ? (isOneRiser(first) ? 0 : first.height) : clean(r.parts.reduce((s, x) => s + x.p.height, 0))
    if (rise > 0) core.rise = rise
    if (u === undefined && first.base !== 0) core.baseHeight = first.base
    core.start = b.m
    core.direction = first.d
    core.width = first.w
    core.segments = r.parts.flatMap(x => x.segments)
    if (first.colour !== undefined) core.treadFinish = { color: first.colour }
    const ids = r.parts.map(x => x.p.id)
    return ids.length > 1 ? { core, sdIds: ids, names: ids.slice(1) } : { core, sdIds: ids }
  })
}

// How far the rebuild of each staircase's parts may put a part's height or base from
// the stored value, by SimpleDraw id, when all of the difference is the arithmetic of
// sharing the rise equally: each riser within RISER_EQUALITY of every other in the run,
// over all the run's risers; each part's base within LENGTH_EPSILON of the last one's
// top, once a part, and once more for the arithmetic itself; and, for a run that starts
// on another's landing, that staircase's own bound.
export function heightDrifts (stairs: readonly { core: JsonObject, sdIds: readonly string[] }[]): Map<string, number> {
  const byId = new Map(stairs.map(s => [s.core.id as string, s]))
  const bound = (s: { core: JsonObject, sdIds: readonly string[] }, seen: Set<string>): number => {
    const own = risersOf(s.core) * RISER_EQUALITY + (s.sdIds.length + 1) * LENGTH_EPSILON
    const f = s.core.from
    const on = isJsonObject(f) && typeof f.stair === 'string' && !seen.has(f.stair) ? f.stair : undefined
    const other = on === undefined ? undefined : byId.get(on)
    return other === undefined ? own : own + bound(other, new Set([...seen, on!]))
  }
  const out = new Map<string, number>()
  for (const s of stairs) {
    const b = bound(s, new Set([s.core.id as string]))
    for (const id of s.sdIds) out.set(id, b)
  }
  return out
}

// ---- Backward ------------------------------------------------------------------------

// A part an OFP staircase gives back, in OFP's terms, before ids and heights.
export interface RebuiltPart {
  centre: Vec
  d: number
  w: number
  l: number
  treads: number
  // The risers its height covers, and the risers below it in the staircase.
  rises: number
  below: number
}

const segWidth = (s: JsonObject, stair: JsonObject): number => (isNumber(s.width) ? s.width : stair.width as number)
const isStraightLanding = (s: JsonObject): boolean => s.type === 'landing' && (s.turn === undefined || s.turn === 'none')
// A turning landing or a winder (OFP §17.1).
const isTurn = (s: JsonObject): boolean => s.type === 'winder' || (s.type === 'landing' && !isStraightLanding(s))

// The length of a part that is a flight and the landing after it: the decimal
// whose two segments, as the export writes them, are these exactly, else their sum.
function patternLength (f: number, l: number, n: number): number {
  const sum = f + l
  const exact = shortestDecimal(sum, c => roundLength(c * (n - 1) / n) === f && roundLength(c / n) === l)
  return roundLength(exact * (n - 1) / n) === f && roundLength(exact / n) === l ? exact : clean(sum)
}

// Whether a landing after a flight of `n` risers and length `f` is one more going.
export const matchesPattern = (f: number, n: number, landing: number, tolerance = STAIR_PATTERN): boolean =>
  n >= 2 && Math.abs(landing - f / (n - 1)) <= tolerance + LENGTH_EPSILON

// A turn of `angle` degrees entered from `e`, `wx` wide on leaving (OFP's limits for
// that width applied): the rectangle round its outline along the entry direction, and its
// exit edge. Its outline joins the inner corner, the other end of the entry edge, where
// the lines through that end and the exit edge's other end meet, and that end.
function turnOf (e: Edge, wx: number, turn: 'left' | 'right', angle: number): { box: { centre: Vec, w: number, l: number }, exit: Edge } {
  if (angle === 90) {
    const exit = turnExit(e, wx, turn)
    return { box: { centre: add(e.m, scale(along(e.d), wx / 2)), w: e.w, l: wx }, exit }
  }
  const u = along(e.d)
  const sign = turn === 'left' ? 1 : -1
  const d = mod360(e.d - sign * angle)
  const v = along(d)
  const width = Math.min(e.w / cosDeg(angle), Math.max(e.w * cosDeg(angle), wx))
  const inner = add(e.m, scale(leftOf(u), sign * e.w / 2))
  const outer = sub(e.m, scale(leftOf(u), sign * e.w / 2))
  const exitEnd = add(inner, scale(leftOf(v), -sign * width))
  // Where outer + t u meets exitEnd + r v.
  const t = ((exitEnd[0] - outer[0]) * v[1] - (exitEnd[1] - outer[1]) * v[0]) / (u[0] * v[1] - u[1] * v[0])
  const corners = [inner, outer, add(outer, scale(u, t)), exitEnd]
  const [a, b] = [corners.map(c => dot(sub(c, e.m), u)), corners.map(c => dot(sub(c, e.m), leftOf(u)))]
  const [l, w] = [Math.max(...a) - Math.min(...a), Math.max(...b) - Math.min(...b)]
  const centre = add(e.m, add(scale(u, (Math.max(...a) + Math.min(...a)) / 2), scale(leftOf(u), (Math.max(...b) + Math.min(...b)) / 2)))
  return { box: { centre, w, l }, exit: { m: add(inner, scale(leftOf(v), -sign * width / 2)), d, w: width } }
}

// The parts a staircase's segments give, bottom to top: a flight and the straight
// landing one going after it as one part; any other flight of two risers or more as a
// part of one tread fewer; a straight landing as a flat part; a turning landing as a flat
// part on the rectangle round its outline along the direction it is entered in; a winder
// as a part of its risers on the same rectangle. A flight of one riser gives none, but the
// heights climb through it.
export function stairParts (stair: JsonObject, tolerance = STAIR_PATTERN): RebuiltPart[] {
  const segments = (stair.segments as Json[]).filter(isJsonObject)
  const out: RebuiltPart[] = []
  // The bottom edge: as wide as the staircase, or, when the first segment is a turn,
  // as wide as the turn, as OFP draws it.
  const first = segments[0]
  const w0 = first !== undefined && isTurn(first) ? segWidth(first, stair) : stair.width as number
  let e: Edge = { m: stair.start as Vec, d: mod360(stair.direction as number), w: w0 }
  let below = 0
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]
    const w = segWidth(s, stair)
    if (s.type === 'flight') {
      const n = s.risers as number
      const f = s.length as number
      if (n < 2) {
        below += n
        e = { m: add(e.m, scale(along(e.d), f)), d: e.d, w }
        continue
      }
      const after = segments[i + 1]
      const pattern = after !== undefined && isStraightLanding(after) && segWidth(after, stair) === w && matchesPattern(f, n, after.length as number, tolerance)
      const l = pattern ? patternLength(f, after.length as number, n) : f
      out.push({ centre: add(e.m, scale(along(e.d), l / 2)), d: e.d, w, l, treads: pattern ? n : n - 1, rises: pattern ? n : n - 1, below })
      below += n
      e = { m: add(e.m, scale(along(e.d), l)), d: e.d, w }
      if (pattern) i++
    } else if (isStraightLanding(s)) {
      const l = s.length as number
      out.push({ centre: add(e.m, scale(along(e.d), l / 2)), d: e.d, w, l, treads: 1, rises: 0, below })
      e = { m: add(e.m, scale(along(e.d), l)), d: e.d, w }
    } else {
      const turn = s.turn === 'left' ? 'left' : 'right'
      const { box, exit } = turnOf(e, w, turn, typeof s.angle === 'number' ? s.angle : 90)
      const n = s.type === 'winder' ? s.risers as number : 0
      out.push({ centre: box.centre, d: e.d, w: box.w, l: box.l, treads: Math.max(1, n), rises: n, below })
      below += n
      e = exit
    }
  }
  return out
}

// A part is at least as wide as the smallest length OFP's writer keeps, and as long as
// that for each tread, so that the flight and the landing of one going its export writes
// each keep a length. A turn of a tiny angle, whose rectangle has almost no length, is
// then a part the export converts again.
const SMALLEST_SIZE = 0.0001

// Whether a part with risers is drawn longer than the file's flight: one whose going, its
// length over its treads, is under SMALLEST_SIZE.
export const lengthened = (p: RebuiltPart): boolean => p.rises > 0 && p.l < p.treads * SMALLEST_SIZE * (1 - 1e-9)

// The SimpleDraw staircase a rebuilt part gives, with the id given: `start` is the
// staircase's starting height and `rise` its total rise over `all` risers. With `thick`,
// a flat part above the start is drawn one riser thick, its top at the landing's height,
// rather than as a flat box of no height.
export function rebuildStairPart (p: RebuiltPart, id: string, start: number, rise: number, all: number, colour: string | undefined, thick = false): JsonObject {
  let height = p.rises === 0 ? 0 : p.rises === all ? rise : clean(rise * p.rises / all)
  let base = p.below === 0 ? start : clean(start + rise * p.below / all)
  if (thick && landingThickened(p, rise, all)) {
    height = clean(rise / all)
    base = clean(base - height)
  }
  const a: JsonObject = { height, treads: p.treads }
  if (base !== 0) a.base = base
  // A tread colour that is SimpleDraw's own is left out, as the tool leaves it.
  if (colour !== undefined && colourKey(colour) !== colourKey(DEFAULT_TREAD_COLOUR)) a.colors3d = { treads: colour }
  return {
    id,
    type: 'item',
    itemType: 'staircase',
    x: p.centre[0],
    y: p.centre[1],
    angle: angleOf(p.d),
    draft: false,
    width: Math.max(p.w, SMALLEST_SIZE),
    length: Math.max(p.l, p.treads * SMALLEST_SIZE),
    itemAttributes: a
  }
}

// Whether a flat part is drawn one riser thick: it is above the staircase's start, and the
// staircase rises.
export const landingThickened = (p: RebuiltPart, rise: number, all: number): boolean => p.rises === 0 && p.below > 0 && all > 0 && rise > 0

// The total risers of a staircase's flights and winders.
export function risersOf (stair: JsonObject): number {
  return (stair.segments as Json[]).filter(isJsonObject).reduce((n, s) => n + (s.type === 'flight' || s.type === 'winder' ? (s.risers as number) : 0), 0)
}

// The risers below each segment of a staircase.
export function risersBefore (stair: JsonObject, segment: number): number {
  return (stair.segments as Json[]).slice(0, segment).filter(isJsonObject).reduce((n, s) => n + (s.type === 'flight' || s.type === 'winder' ? (s.risers as number) : 0), 0)
}

// The height of a landing: its staircase's starting height and the rise of the
// risers below it, as a part's base is rebuilt.
export function landingHeight (stair: JsonObject, start: number, segment: number): number {
  const all = risersOf(stair)
  const below = risersBefore(stair, segment)
  return below === 0 || all === 0 ? start : clean(start + (stair.rise as number) * below / all)
}

// A part's footprint corners, as SimpleDraw draws it, for the report's rows.
export function footprintOf (it: JsonObject): Vec[] | undefined {
  if (!isNumber(it.x) || !isNumber(it.y) || !isNumber(it.width) || !isNumber(it.length)) return undefined
  const angle = isNumber(it.angle) ? it.angle : 0
  const u: Vec = [-Math.sin(angle), Math.cos(angle)]
  const c: Vec = [it.x, it.y]
  const s = scale(leftOf(u), it.width / 2)
  const h = scale(u, it.length / 2)
  return [add(sub(c, h), s), sub(sub(c, h), s), sub(add(c, h), s), add(add(c, h), s)]
}

// Whether two footprints have the same corners within the chaining tolerance.
export const sameFootprint = (a: readonly Vec[], b: readonly Vec[]): boolean => sameCorners(a, b)
