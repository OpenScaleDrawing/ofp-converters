// Arranging another tool's file for SimpleDraw, on the repaired OFP document and
// before the rebuild: corners the file does not state added, twists removed, corners
// and T-junctions joined, items hosted
// on walls placed, labels attached to what SimpleDraw cannot attach text to placed,
// each staircase given its rise, levels laid out on one sheet, and the bounds of
// everything drawn found, from which the import centres the drawing and sizes the
// canvas when the file has no canvas view. Each step changes the document in
// place and notes what it did, for the report. See DESIGN-NOTES.md, "Arranging".

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mayHold } from '../../ofp/checks.ts'
import { add, cross, distance, dot, leftOf, scale, sub, unit, type Vec } from '../../util/geometry.ts'
import { roundLength, roundTo } from '../../util/round.ts'
import { ANGLE_EPSILON, JOIN_LIMIT, LENGTH_EPSILON, LEVEL_GAP, LEVEL_LABEL_SIZE, NEAR_END, POINT_SHARING, T_TOLERANCE } from '../constants.ts'
import { MAX_CANVAS } from '../load.ts'
import { convertedOfpElements } from './unconverted.ts'
import { Grid, tDistance, tReach, type THost } from '../sections/joins.ts'
import { thicknessOf } from '../sections/annotations.ts'
import { imageIdFrom } from '../sections/images.ts'
import { unitsFrom } from '../sections/envelope.ts'
import { shapeCentre, shapeExtremes, shapeItem } from '../sections/shapes.ts'
import { clean, landingHeight, stairParts } from '../sections/stairs.ts'
import { isZeroLength, widthOf } from '../sections/walls.ts'

type End = 'start' | 'end'
type Box = [number, number, number, number]

// A report line the arrangement adds, on an element of the repaired document.
export interface ArrangeLine { key: string, list: string, index: number, detail?: string }

// A text naming a level, centred above where the level is drawn.
export interface LevelText { id: string, content: string, at: [number, number] }

export interface Arranged {
  lines: ArrangeLine[]
  levelTexts: LevelText[]
  // Labels attached to a staircase, which the rebuild attaches to its first part.
  stairLabels: Map<JsonObject, JsonObject>
  // The bounds of everything drawn, once arranged; undefined when nothing is.
  bounds: Box | undefined
  // Each drawn element's bounds, for what lies beyond the largest canvas.
  drawn: { list: string, index: number, box: Box }[]
  // The wall ends, as `<index in walls>:<end>`, of corners and T-junctions left
  // unjoined because a wall is too short to join, which the report lists as that
  // and nothing else.
  tooShort: Set<string>
  // The connections added for corners the file does not state, which the report counts
  // where SimpleDraw draws a corner.
  unstated: ReadonlySet<JsonObject>
  // The walls a level's offset moved so far that their ends round to one point. Each is
  // converted as it now is, a line of no length, and listed.
  collapsed: ReadonlySet<JsonObject>
  // The shapes, areas and floor openings a level's offset moved so far that two of their
  // points next to each other, apart in the file, round to one. Each is converted as it
  // now is, and listed.
  shrunk: ReadonlySet<JsonObject>
}

const isString = (v: Json | undefined): v is string => typeof v === 'string'
const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x))
const listOf = (doc: JsonObject, list: string): JsonObject[] => (Array.isArray(doc[list]) ? doc[list] : []) as JsonObject[]
const other = (e: End): End => (e === 'start' ? 'end' : 'start')
const otherSide = (s: Json | undefined): Json | undefined => (s === 'left' ? 'right' : s === 'right' ? 'left' : s)
const otherEnd = (s: Json | undefined): Json | undefined => (s === 'start' ? 'end' : s === 'end' ? 'start' : s)

// The direction an OFP angle points: clockwise from +y.
export const along = (deg: number): Vec => {
  const r = deg * Math.PI / 180
  return [Math.sin(r), Math.cos(r)]
}

// Each list's first element with each id, with its place, built once per list for
// one arrangement: no step adds, removes or renames an element.
let firstIndex = new WeakMap<JsonObject[], Map<string, { el: JsonObject, index: number }>>()

// The first element of a list with this id, with its place.
function firstOf (doc: JsonObject, list: string, id: Json | undefined): { el: JsonObject, index: number } | undefined {
  if (!isString(id)) return undefined
  const els = listOf(doc, list)
  let ix = firstIndex.get(els)
  if (ix === undefined) {
    ix = new Map()
    els.forEach((e, index) => { if (isJsonObject(e) && isString(e.id) && !ix!.has(e.id)) ix!.set(e.id, { el: e, index }) })
    firstIndex.set(els, ix)
  }
  return ix.get(id)
}

// Test only: how many wall ends, and elements on or referring to a wall, the import's
// lookups by wall have handed over since a test last set it to 0, so a test can show
// that they grow with the walls and not with walls × walls. The rebuild's lookups of
// a wall's ends and of a group's ends count here, as do the lookups below of the ends
// and walls near an end, of what refers to a wall being flipped and of what sits on a
// wall whose end moves.
export const wallEndLookups = { ends: 0 }
const handedOver = <T>(found: T[] | undefined): T[] => {
  const out = found ?? []
  wallEndLookups.ends += out.length
  return out
}

// ---- Walls with one id --------------------------------------------------------------

// Gives each later wall whose id is already used (`later`) an id of its own, no
// element's, so that every step here and in the rebuild that finds a wall by id finds
// the wall meant. What the file's references name is unchanged: the first wall with
// the id. Returns the id the file gives each wall changed, by which the report and
// SimpleDraw's ids still name it.
export function ownWallIds (doc: JsonObject, later: ReadonlySet<JsonObject>): Map<JsonObject, string> {
  const fileIds = new Map<JsonObject, string>()
  const walls = listOf(doc, 'walls').filter(w => later.has(w))
  if (walls.length === 0) return fileIds
  const used = new Set<Json>()
  for (const list of Object.values(doc)) if (Array.isArray(list)) for (const el of list) if (isJsonObject(el) && el.id !== undefined) used.add(el.id)
  const next = new Map<string, number>()
  for (const w of walls) {
    const id = w.id as string
    let n = next.get(id) ?? 2
    while (used.has(`${id}_${n}`)) n++
    next.set(id, n + 1)
    fileIds.set(w, id)
    w.id = `${id}_${n}`
    used.add(w.id)
  }
  return fileIds
}

// ---- Corners the file does not state ------------------------------------------------

function remembered<K> (known: Map<K, boolean>, key: K, ask: () => boolean): boolean {
  let v = known.get(key)
  if (v === undefined) known.set(key, v = ask())
  return v
}

// Where exactly two wall ends of one level are at one place and no connection names
// either, states a corner between them, on the later wall, so that every later step
// treats the pair as any other corner. Not where both walls' own residues apply
// (`applies`), which put back what SimpleDraw stored; nor for parallel walls, which
// meet flush without one; nor where SimpleDraw joins either end to a third wall as a
// T, which a shared point would undo. Separators are not counted: their points are
// always their own; its own `at` names the separator's end, and its `to` the first
// element with the id. A wall end to which its own residue, applying, gives a cap or
// arrowhead (`capped`) is square: it joins nothing, and is not counted. Every wall has
// an id of its own here (`ownWallIds`). Returns the connections added.
function stateCorners (doc: JsonObject, appliesTo: (index: number) => boolean, cappedAt: (index: number, e: End) => boolean, levelOf: (w: JsonObject) => JsonObject | undefined): Set<JsonObject> {
  const added = new Set<JsonObject>()
  // Each is asked once a wall or end: both take a fingerprint, and where many wall ends
  // meet at one point each end is asked about every other.
  const applying = new Map<number, boolean>()
  const capping = new Map<string, boolean>()
  const applies = (index: number): boolean => remembered(applying, index, () => appliesTo(index))
  const capped = (index: number, e: End): boolean => remembered(capping, `${index}:${e}`, () => cappedAt(index, e))
  interface PlacedEnd { index: number, e: End, at: Vec }
  interface Placed { host: THost, end: Vec, level: JsonObject | undefined }
  // The wall ends a connection names, by the wall's id. A `to` that is no wall's id
  // names a separator, and adds nothing here that is looked up.
  const connected = new Set<string>()
  for (const list of ['walls', 'separators']) {
    for (const w of listOf(doc, list)) {
      for (const c of Array.isArray(w.connections) ? w.connections : []) {
        if (!isJsonObject(c)) continue
        if (list === 'walls') connected.add(`${w.id as string}:${c.at as string}`)
        if (c.toEnd !== undefined) connected.add(`${c.to as string}:${c.toEnd as string}`)
      }
    }
  }
  const walls = listOf(doc, 'walls')
  const placed = new Map<number, Placed>()
  const ends = new Grid<PlacedEnd>()
  const hosts = new Grid<number>()
  walls.forEach((w, index) => {
    const dir = dirOf(w)
    if (dir === undefined) return
    const [start, end] = [endAt(w, 'start'), endAt(w, 'end')]
    const host: THost = { start, dir, length: distance(start, end), left: widthOf(w.leftWidth), right: widthOf(w.rightWidth) }
    placed.set(index, { host, end, level: levelOf(w) })
    for (const [e, at] of [['start', start], ['end', end]] as const) ends.add({ index, e, at }, at[0], at[1], at[0], at[1])
    hosts.add(index, ...tReach({ ...host, end }))
  })
  const othersAt = (index: number, at: Vec): PlacedEnd[] => {
    const level = placed.get(index)!.level
    return handedOver(ends.near(at, true)).filter(o => o.index !== index && !capped(o.index, o.e) && placed.get(o.index)!.level === level && distance(o.at, at) <= POINT_SHARING)
  }
  const isT = (index: number, at: Vec): boolean => {
    const { host: own, level } = placed.get(index)!
    return handedOver(hosts.near(at)).some(h => h !== index && placed.get(h)!.level === level && tDistance(at, own.dir, placed.get(h)!.host) !== undefined)
  }
  const free = (index: number, e: End): boolean => !capped(index, e) && !connected.has(`${walls[index].id as string}:${e}`)
  walls.forEach((w, index) => {
    if (!placed.has(index)) return
    for (const e of ['start', 'end'] as const) {
      const at = endAt(w, e)
      if (!free(index, e)) continue
      const there = othersAt(index, at)
      if (there.length !== 1) continue
      const o = there[0]
      if (o.index > index || !free(o.index, o.e) || othersAt(o.index, o.at).length !== 1) continue
      if (applies(index) && applies(o.index)) continue
      if (Math.abs(cross(placed.get(index)!.host.dir, placed.get(o.index)!.host.dir)) <= ANGLE_EPSILON) continue
      if (isT(index, at) || isT(o.index, o.at)) continue
      const c: JsonObject = { at: e, to: walls[o.index].id as string, toEnd: o.e }
      w.connections = [...(Array.isArray(w.connections) ? w.connections : []), c]
      added.add(c)
    }
  })
  return added
}

// ---- Twists ----------------------------------------------------------------------

// What refers to each wall's ends and sides, by the wall's id: the connections
// to it from other walls, its openings, the dimensions of it and the items hosted
// on it.
interface ReferringTo { connections: Map<string, { from: JsonObject, c: JsonObject }[]>, openings: Map<string, JsonObject[]>, dimensions: Map<string, JsonObject[]>, items: Map<string, JsonObject[]> }
function referringTo (doc: JsonObject): ReferringTo {
  const push = <T>(m: Map<string, T[]>, k: Json | undefined, v: T): void => {
    if (!isString(k)) return
    const at = m.get(k)
    if (at === undefined) m.set(k, [v])
    else at.push(v)
  }
  const out: ReferringTo = { connections: new Map(), openings: new Map(), dimensions: new Map(), items: new Map() }
  for (const o of listOf(doc, 'walls')) for (const c of Array.isArray(o.connections) ? o.connections : []) if (isJsonObject(c)) push(out.connections, c.to, { from: o, c })
  for (const o of listOf(doc, 'openings')) if (isJsonObject(o)) push(out.openings, o.wall, o)
  for (const d of listOf(doc, 'dimensions')) if (isJsonObject(d) && isJsonObject(d.of)) push(out.dimensions, d.of.element, d)
  for (const it of listOf(doc, 'items')) if (isJsonObject(it) && isJsonObject(it.host)) push(out.items, it.host.wall, it)
  return out
}

// An opening's properties that name a wall's end or side, each with its value on the
// wall flipped (from OFP's default where absent).
const FLIPPED_OPENING: readonly [string, (v: Json | undefined) => Json][] = [
  ['anchor', v => otherEnd(v ?? 'start')!],
  ['hingeEnd', v => otherEnd(v ?? 'start')!],
  ['swingSide', v => otherSide(v ?? 'left')!],
  ['insetFace', v => otherSide(v ?? 'left')!]
]

// A wall flipped end for end: the same shape, every reference to its ends and
// sides rewritten (its own, its corners', its openings', the dimensions of it and
// the items hosted on it).
function flip (refs: ReferringTo, w: JsonObject): void {
  ;[w.start, w.end] = [w.end, w.start]
  const [l, r] = [w.leftWidth, w.rightWidth]
  if (r === undefined) delete w.leftWidth
  else w.leftWidth = r
  if (l === undefined) delete w.rightWidth
  else w.rightWidth = l
  for (const c of Array.isArray(w.connections) ? w.connections : []) if (isJsonObject(c)) c.at = otherEnd(c.at)!
  if (!isString(w.id)) return
  for (const { from, c } of handedOver(refs.connections.get(w.id))) if (from !== w && c.toEnd !== undefined) c.toEnd = otherEnd(c.toEnd)!
  for (const o of handedOver(refs.openings.get(w.id))) {
    // Each written out where absent, from OFP's defaults (start, start, left, left),
    // but only where the opening's kind may hold it: a doorway has no hinge end and
    // no swing side.
    for (const [p, flipped] of FLIPPED_OPENING) if (mayHold('opening', o, p)) o[p] = flipped(o[p])
  }
  for (const d of handedOver(refs.dimensions.get(w.id))) {
    const of = d.of as JsonObject
    if (of.edge !== undefined) of.edge = otherSide(of.edge)!
    if (isNumber(d.offset)) d.offset = d.offset === 0 ? 0 : -d.offset
  }
  for (const it of handedOver(refs.items.get(w.id))) {
    const h = it.host as JsonObject
    h.anchor = h.anchor === undefined ? 'end' : otherEnd(h.anchor)!
    h.face = otherSide(h.face)!
  }
}

// Removes twists: each component of the graph of two-wall corners is rooted at its
// walls that may not flip, else at its wall with the smallest id, and walked
// breadth first from one queue seeded with every root in id order; at each corner
// where the walls run head to head or tail to tail, the other wall is flipped if it
// is not yet visited and may flip. A wall is visited when it is first queued.
function removeTwists (doc: JsonObject, mayFlip: (index: number) => boolean): void {
  const walls = listOf(doc, 'walls')
  const index = new Map<JsonObject, number>()
  walls.forEach((w, i) => index.set(w, i))
  const first = new Map<string, JsonObject>()
  for (const w of walls) if (isString(w.id) && !first.has(w.id)) first.set(w.id, w)
  // Each wall's corners: the other wall, and this wall's end there, as stated.
  interface Corner { me: End, other: JsonObject, otherEnd: End }
  const corners = new Map<JsonObject, Corner[]>()
  const addCorner = (a: JsonObject, ae: End, b: JsonObject, be: End): void => {
    corners.set(a, [...(corners.get(a) ?? []), { me: ae, other: b, otherEnd: be }])
  }
  // The corners stated, and the ends each joins: only a point where exactly two
  // wall ends meet is a corner of the graph. Where three or more meet, SimpleDraw
  // cuts every end square, and no face is paired.
  const stated: [JsonObject, End, JsonObject, End][] = []
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let r = k
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    parent.set(k, r)
    return r
  }
  const endKey = (w: JsonObject, e: End): string => `${index.get(w)!}:${e}`
  for (const w of walls) {
    for (const c of Array.isArray(w.connections) ? w.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end')) continue
      const o = isString(c.to) ? first.get(c.to) : undefined
      if (o === undefined || o === w) continue
      stated.push([w, c.at, o, c.toEnd])
      parent.set(find(endKey(w, c.at)), find(endKey(o, c.toEnd)))
    }
  }
  const size = new Map<string, number>()
  for (const k of parent.keys()) size.set(find(k), (size.get(find(k)) ?? 0) + 1)
  for (const [w, we, o, oe] of stated) {
    if (size.get(find(endKey(w, we))) !== 2) continue
    addCorner(w, we, o, oe)
    addCorner(o, oe, w, we)
  }
  if (corners.size === 0) return
  const byId = (a: JsonObject, b: JsonObject): number => ((a.id as string) < (b.id as string) ? -1 : (a.id as string) > (b.id as string) ? 1 : 0)
  // Components, to root each.
  const component = new Map<JsonObject, number>()
  let n = 0
  for (const w of corners.keys()) {
    if (component.has(w)) continue
    const stack = [w]
    component.set(w, n)
    while (stack.length > 0) {
      const x = stack.pop()!
      for (const c of corners.get(x)!) if (!component.has(c.other)) { component.set(c.other, n); stack.push(c.other) }
    }
    n++
  }
  const roots: JsonObject[] = []
  const byComponent: JsonObject[][] = Array.from({ length: n }, () => [])
  for (const w of corners.keys()) byComponent[component.get(w)!].push(w)
  for (let k = 0; k < n; k++) {
    const members = byComponent[k]
    const fixed = members.filter(w => !mayFlip(index.get(w)!))
    roots.push(...(fixed.length > 0 ? fixed : [members.sort(byId)[0]]))
  }
  roots.sort(byId)
  const visited = new Set<JsonObject>(roots)
  const flipped = new Set<JsonObject>()
  const endNow = (w: JsonObject, e: End): End => (flipped.has(w) ? other(e) : e)
  const queue = [...roots]
  for (let q = 0; q < queue.length; q++) {
    const w = queue[q]
    const cs = [...corners.get(w)!].sort((a, b) => byId(a.other, b.other) || (a.me === b.me ? 0 : a.me === 'start' ? -1 : 1))
    for (const c of cs) {
      if (visited.has(c.other)) continue
      visited.add(c.other)
      if (endNow(w, c.me) === endNow(c.other, c.otherEnd) && mayFlip(index.get(c.other)!)) flipped.add(c.other)
      queue.push(c.other)
    }
  }
  const refs = referringTo(doc)
  for (const w of walls) if (flipped.has(w)) flip(refs, w)
}

// ---- Corners and T-junctions -------------------------------------------------------

const endAt = (w: JsonObject, e: End): [number, number] => w[e] as [number, number]
const dirOf = (w: JsonObject): Vec | undefined => unit(sub(endAt(w, 'end'), endAt(w, 'start')))

// The openings and the hosted items on each wall, by the wall's id.
interface OnWalls { openings: Map<string, JsonObject[]>, items: Map<string, JsonObject[]> }
function onWalls (doc: JsonObject): OnWalls {
  const by = (els: JsonObject[], wallOf: (e: JsonObject) => Json | undefined): Map<string, JsonObject[]> => {
    const m = new Map<string, JsonObject[]>()
    for (const e of els) {
      if (!isJsonObject(e)) continue
      const w = wallOf(e)
      if (!isString(w)) continue
      const on = m.get(w)
      if (on === undefined) m.set(w, [e])
      else on.push(e)
    }
    return m
  }
  return { openings: by(listOf(doc, 'openings'), o => o.wall), items: by(listOf(doc, 'items'), it => (isJsonObject(it.host) ? it.host.wall : undefined)) }
}

// Moves a wall's end along `d`, the wall's direction as read, and moves by the same
// distance along the wall every opening and hosted item anchored at that end, so
// each stays where it was on the plan.
function moveEnd (on: OnWalls, w: JsonObject, e: End, to: [number, number], d: Vec): void {
  const outward = e === 'end' ? d : scale(d, -1)
  const grow = dot(sub(to, endAt(w, e)), outward)
  w[e] = to
  if (Math.abs(grow) <= LENGTH_EPSILON || !isString(w.id)) return
  for (const o of handedOver(on.openings.get(w.id))) {
    if (!isNumber(o.position)) continue
    if ((o.anchor ?? 'start') === e) o.position = roundLength(o.position + grow)
  }
  for (const it of handedOver(on.items.get(w.id))) {
    const h = it.host
    if (!isJsonObject(h) || !isNumber(h.position)) continue
    if ((h.anchor ?? 'start') === e) h.position = roundLength(h.position + grow)
  }
}

// Where two lines cross, by each line's parameter along its own direction from its
// own point; undefined for parallel lines.
function crossing (p: Vec, d: Vec, q: Vec, e: Vec): { t: number, u: number } | undefined {
  const den = cross(d, e)
  if (Math.abs(den) <= ANGLE_EPSILON) return undefined
  const r = sub(q, p)
  return { t: cross(r, e) / den, u: cross(r, d) / den }
}

const rounded = (p: Vec): [number, number] => [roundLength(p[0]), roundLength(p[1])]

// Whether a wall end moved to `to` still lies more than POINT_SHARING beyond the
// wall's other end, at `from`, along the wall's direction `d`: the wall neither
// turns end for end nor shrinks to nothing.
const keepsDirection = (e: End, to: Vec, from: Vec, d: Vec): boolean => dot(sub(to, from), e === 'end' ? d : scale(d, -1)) > POINT_SHARING

// Corners first: two ends a corner names, not within POINT_SHARING, are joined where
// the walls' reference lines cross, each end moving along its own wall, or at the
// midpoint of collinear walls, when neither moves more than JOIN_LIMIT; otherwise
// they stay. Then T-junctions: an end outside SimpleDraw's T tolerance of the wall
// it names moves along its own wall onto that wall's near face, when that moves it
// at most JOIN_LIMIT and lands on the wall's segment. An end a corner also names is
// SimpleDraw's mitre, never moved onto the T's wall. A join that would turn a wall
// end for end or shrink it to nothing, with both its ends' moves, is not made: at
// a corner or a T-junction, that wall is listed as too short to join. Every corner is worked out
// from the walls as read, and every T from the walls once the corners are joined,
// before any move is made, so the result does not depend on the walls' order. A corner
// of two walls whose own residues both apply (`applies`), with ends closer than
// NEAR_END, is SimpleDraw's own, which it mitres as it is: its ends stay.
// Returns the wall ends at corners and T-junctions left unjoined as too short.
function joinWalls (doc: JsonObject, lines: ArrangeLine[], applies: (index: number) => boolean): Set<string> {
  const walls = listOf(doc, 'walls')
  const on = onWalls(doc)
  const first = new Map<string, { el: JsonObject, index: number }>()
  walls.forEach((w, index) => { if (isString(w.id) && !first.has(w.id)) first.set(w.id, { el: w, index }) })
  // The ends each corner names, and how many corners name each end.
  const cornerEnds = new Map<string, number>()
  const place = new Map<JsonObject, number>(walls.map((w, i) => [w, i]))
  const key = (w: JsonObject, e: End): string => `${place.get(w)!}:${e}`
  const corners: { a: JsonObject, ae: End, b: JsonObject, be: End, by: number }[] = []
  const seen = new Set<string>()
  walls.forEach((w, i) => {
    for (const c of Array.isArray(w.connections) ? w.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || (c.toEnd !== 'start' && c.toEnd !== 'end')) continue
      const o = isString(c.to) ? first.get(c.to)?.el : undefined
      if (o === undefined || o === w) continue
      const k = [key(w, c.at), key(o, c.toEnd)].sort().join('|')
      if (seen.has(k)) continue
      seen.add(k)
      corners.push({ a: w, ae: c.at, b: o, be: c.toEnd, by: i })
      cornerEnds.set(key(w, c.at), (cornerEnds.get(key(w, c.at)) ?? 0) + 1)
      cornerEnds.set(key(o, c.toEnd), (cornerEnds.get(key(o, c.toEnd)) ?? 0) + 1)
    }
  })
  // Each wall's direction as read; every end moves along it.
  const dirs = new Map<JsonObject, Vec | undefined>(walls.map(w => [w, dirOf(w)]))

  // A plan of moves: each kept only if every wall it moves keeps its direction, with
  // both its ends where the plan puts them. A wall that fails takes every move of
  // the plan that touches it out of the plan; the ends left as they are cannot fail.
  interface Join { moves: { w: JsonObject, e: End, to: [number, number] }[], line: ArrangeLine }
  const settle = (joins: Join[]): { made: Join[], short: Set<JsonObject>, left: Join[] } => {
    const short = new Set<JsonObject>()
    const left: Join[] = []
    let made = joins.filter(j => {
      const ok = j.moves.every(m => keepsDirection(m.e, m.to, endAt(m.w, other(m.e)), dirs.get(m.w)!))
      if (!ok) {
        for (const m of j.moves) if (!keepsDirection(m.e, m.to, endAt(m.w, other(m.e)), dirs.get(m.w)!)) short.add(m.w)
        left.push(j)
      }
      return ok
    })
    const to = new Map<string, [number, number]>()
    for (const j of made) for (const m of j.moves) to.set(key(m.w, m.e), m.to)
    const both = new Set<JsonObject>()
    for (const w of walls) {
      const s = to.get(key(w, 'start'))
      const e = to.get(key(w, 'end'))
      if (s !== undefined && e !== undefined && !keepsDirection('end', e, s, dirs.get(w)!)) both.add(w)
    }
    if (both.size > 0) {
      made = made.filter(j => {
        const touches = j.moves.some(m => both.has(m.w))
        if (touches) left.push(j)
        return !touches
      })
      for (const w of both) short.add(w)
    }
    return { made, short, left }
  }

  const cornerJoins: Join[] = []
  for (const { a, ae, b, be, by } of corners) {
    // Three or more walls at one point share it as they are: each pair is joined
    // only where its two ends are named by no other corner.
    if (cornerEnds.get(key(a, ae)) !== 1 || cornerEnds.get(key(b, be)) !== 1) continue
    const p = endAt(a, ae)
    const q = endAt(b, be)
    if (distance(p, q) <= POINT_SHARING || (distance(p, q) < NEAR_END && applies(place.get(a)!) && applies(place.get(b)!))) continue
    const da = dirs.get(a)
    const db = dirs.get(b)
    if (da === undefined || db === undefined) continue
    let to: [number, number] | undefined
    const x = crossing(p, da, q, db)
    if (x !== undefined) to = [p[0] + da[0] * x.t, p[1] + da[1] * x.t]
    else if (Math.abs(cross(da, sub(q, p))) <= LENGTH_EPSILON) to = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    if (to === undefined) continue
    const at = rounded(to)
    if (distance(p, at) > JOIN_LIMIT + LENGTH_EPSILON || distance(q, at) > JOIN_LIMIT + LENGTH_EPSILON) continue
    cornerJoins.push({ moves: [{ w: a, e: ae, to: at }, { w: b, e: be, to: [at[0], at[1]] }], line: { key: 'corner-joined', list: 'walls', index: by } })
  }
  const corner = settle(cornerJoins)
  for (const j of corner.made) {
    for (const m of j.moves) moveEnd(on, m.w, m.e, m.to, dirs.get(m.w)!)
    lines.push(j.line)
  }
  const shortEnds = new Set<string>()
  for (const j of corner.left) for (const m of j.moves) shortEnds.add(key(m.w, m.e))
  walls.forEach((w, i) => { if (corner.short.has(w)) lines.push({ key: 'corner-too-short', list: 'walls', index: i }) })

  const tJoins: Join[] = []
  const tEnds = new Set<string>()
  walls.forEach((w, i) => {
    for (const c of Array.isArray(w.connections) ? w.connections : []) {
      if (!isJsonObject(c) || (c.at !== 'start' && c.at !== 'end') || c.toEnd !== undefined) continue
      const host = isString(c.to) ? first.get(c.to)?.el : undefined
      if (host === undefined || host === w || cornerEnds.has(key(w, c.at)) || tEnds.has(key(w, c.at))) continue
      const d = dirs.get(w)
      const hd = dirOf(host)
      if (d === undefined || hd === undefined || Math.abs(cross(d, hd)) <= ANGLE_EPSILON) continue
      const p = endAt(w, c.at)
      const hs = endAt(host, 'start')
      const off = cross(hd, sub(p, hs))
      const tolerance = T_TOLERANCE + (off >= 0 ? widthOf(host.leftWidth) : widthOf(host.rightWidth))
      if (Math.abs(off) <= tolerance + LENGTH_EPSILON) continue
      // The near face: on the side of the host where this wall's other end lies.
      const side = cross(hd, sub(endAt(w, other(c.at)), hs)) >= 0 ? 1 : -1
      const width = side > 0 ? widthOf(host.leftWidth) : widthOf(host.rightWidth)
      const face = add(hs, scale(leftOf(hd), side * width))
      const x = crossing(p, d, face, hd)
      if (x === undefined) continue
      const at = rounded([p[0] + d[0] * x.t, p[1] + d[1] * x.t])
      const u = dot(sub(at, hs), hd)
      const length = distance(hs, endAt(host, 'end'))
      if (distance(p, at) > JOIN_LIMIT + LENGTH_EPSILON || u < -LENGTH_EPSILON || u > length + LENGTH_EPSILON) continue
      tEnds.add(key(w, c.at))
      tJoins.push({ moves: [{ w, e: c.at, to: at }], line: { key: 't-end-moved', list: 'walls', index: i } })
    }
  })
  const t = settle(tJoins)
  for (const j of t.made) {
    for (const m of j.moves) moveEnd(on, m.w, m.e, m.to, dirs.get(m.w)!)
    lines.push(j.line)
  }
  for (const j of t.left) for (const m of j.moves) shortEnds.add(key(m.w, m.e))
  walls.forEach((w, i) => { if (t.short.has(w)) lines.push({ key: 't-too-short', list: 'walls', index: i }) })
  return shortEnds
}

// ---- Placing what SimpleDraw does not attach -----------------------------------------

// Each item hosted on a wall, placed at its resolved position and rotation (OFP
// §18.3): its back against the face, its width along the wall, `distance` out from
// the face. The link to the wall is lost.
function placeHosted (doc: JsonObject, lines: ArrangeLine[]): void {
  listOf(doc, 'items').forEach((it, i) => {
    const h = it.host
    if (!isJsonObject(h)) return
    const wall = firstOf(doc, 'walls', h.wall)?.el
    const d = wall === undefined ? undefined : dirOf(wall)
    if (wall === undefined || d === undefined || !isNumber(h.position) || !isNumber(it.depth)) return
    const anchor = h.anchor === 'end' ? 'end' : 'start'
    const base = anchor === 'start' ? add(endAt(wall, 'start'), scale(d, h.position)) : sub(endAt(wall, 'end'), scale(d, h.position))
    const left = h.face === 'left'
    const n = left ? leftOf(d) : scale(leftOf(d), -1)
    const face = widthOf(left ? wall.leftWidth : wall.rightWidth)
    const gap = isNumber(h.distance) ? h.distance : 0
    const centre = add(base, scale(n, face + gap + it.depth / 2))
    // The back faces the wall: rotation θ turns the back, at 12 o'clock, to −n.
    const rotation = Math.atan2(-n[0], -n[1]) * 180 / Math.PI
    it.position = rounded(centre)
    it.rotation = roundTo(((rotation % 360) + 360) % 360, 3)
    delete it.host
    lines.push({ key: 'item-host', list: 'items', index: i })
  })
}

// OFP §8.1's centre of an element a label may be attached to, where it gives one
// and SimpleDraw cannot attach text to it: a wall's or separator's reference line
// midpoint, an opening's span centre, a room's point, an image's position, the centre of the bounding box of
// a floor opening, an area or a shape.
function centreOf (doc: JsonObject, list: string, el: JsonObject): [number, number] | undefined {
  if ((list === 'walls' || list === 'separators') && isPoint(el.start) && isPoint(el.end)) return [(el.start[0] + el.end[0]) / 2, (el.start[1] + el.end[1]) / 2]
  if (list === 'rooms' && isPoint(el.point)) return [el.point[0], el.point[1]]
  if (list === 'images' && isPoint(el.position)) return [el.position[0], el.position[1]]
  if (list === 'shapes') return shapeCentre(el)
  if ((list === 'floorOpenings' || list === 'areas') && isJsonObject(el.polygon) && Array.isArray(el.polygon.outer)) {
    const b = boxOf(el.polygon.outer.filter(isPoint))
    return b === undefined ? undefined : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
  }
  if (list === 'openings' && isNumber(el.position)) {
    const wall = firstOf(doc, 'walls', el.wall)?.el
    const d = wall === undefined ? undefined : dirOf(wall)
    if (wall === undefined || d === undefined) return undefined
    const p = el.anchor === 'end' ? sub(endAt(wall, 'end'), scale(d, el.position)) : add(endAt(wall, 'start'), scale(d, el.position))
    return [p[0], p[1]]
  }
  return undefined
}

const ATTACH_ORDER = ['views', 'levels', 'walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']

// The element a reference names: the first with the id, lists in OFP's order.
function target (doc: JsonObject, id: Json | undefined): { list: string, el: JsonObject } | undefined {
  for (const list of ATTACH_ORDER) {
    const f = firstOf(doc, list, id)
    if (f !== undefined) return { list, el: f.el }
  }
  return undefined
}

// The lists whose every element becomes one SimpleDraw item, at its position.
const ITEM_LISTS: ReadonlySet<string> = new Set(['items', 'images', 'compasses', 'scaleBars'])
// An image of a picture SimpleDraw's store could not hold becomes nothing.
const isLost = (list: string, el: JsonObject): boolean => list === 'images' && imageIdFrom(el.src) === undefined

// Labels attached to what SimpleDraw cannot attach text to. To an element OFP gives
// a centre: placed at that centre plus the offset, the attachment lost. To a
// staircase: placed at `derived.position`, then attached to the staircase's first
// part by the rebuild; without one, dropped. To anything else with no centre: at
// `derived.position`, else dropped. `positionAndRotation` is read as `position`,
// the turning lost. An attachment to an item, or to what becomes a shape (`becomesItem`),
// is the rebuild's.
function placeLabels (doc: JsonObject, becomesItem: (list: string, el: JsonObject) => boolean, lines: ArrangeLine[], dropped: Set<JsonObject>, stairLabels: Map<JsonObject, JsonObject>): void {
  listOf(doc, 'labels').forEach((l, i) => {
    const a = l.attachment
    if (!isJsonObject(a)) return
    const t = target(doc, a.element)
    if (t === undefined) return
    if (a.follows === 'positionAndRotation') {
      lines.push({ key: 'label-turns', list: 'labels', index: i })
      delete a.follows
    }
    if ((ITEM_LISTS.has(t.list) && !isLost(t.list, t.el)) || becomesItem(t.list, t.el)) return
    const off: [number, number] = isPoint(a.offset) ? [a.offset[0], a.offset[1]] : [0, 0]
    const c = centreOf(doc, t.list, t.el)
    const derived = isJsonObject(l.derived) && isPoint(l.derived.position) ? l.derived.position : undefined
    if (c !== undefined) {
      l.position = rounded([c[0] + off[0], c[1] + off[1]])
      delete l.attachment
      lines.push({ key: 'label-attachment', list: 'labels', index: i })
      return
    }
    if (derived === undefined) {
      // Not drawn: taken out of the rebuild, and listed.
      dropped.add(l)
      delete l.attachment
      l.position = [0, 0]
      lines.push({ key: 'label-no-place', list: 'labels', index: i })
      return
    }
    l.position = [derived[0], derived[1]]
    delete l.attachment
    if (t.list === 'stairs') stairLabels.set(l, t.el)
    else lines.push({ key: 'label-attachment', list: 'labels', index: i })
  })
}

// ---- Staircases ------------------------------------------------------------------

// Each staircase's starting height and total rise, as the rebuild reads them. It
// starts at the height of the landing it starts on, else at its `baseHeight`, above
// its level's floor (levels are drawn side by side, each from the floor). Its rise
// is its `to` level's elevation less that start, worked out from the staircase it
// starts on, whose rise is settled first; a `to` at or below the start is read as
// no `to`, and reported when the staircase states a `rise` it then rises by.
// Without one, its `rise`, else up to its `from` level's height (2.4 m with no
// levels) from where it starts, so its top is at the floor above, reported with the
// rise given (as the level height, where it is the whole of it); one starting at or
// above that height rises by the whole of it.
function stairRises (doc: JsonObject, lines: ArrangeLine[], levelOf: (list: string, el: JsonObject) => JsonObject | undefined): void {
  const levels = listOf(doc, 'levels')
  const stairs = listOf(doc, 'stairs')
  const elevation = (lv: JsonObject | undefined): number => (lv !== undefined && isNumber(lv.elevation) ? lv.elevation : 0)
  const starts = new Map<JsonObject, number>()
  // A staircase given a rise for want of one: the rise, and its level's height.
  const noRise = new Map<JsonObject, { rise: number, height: number }>()
  const toIgnored = new Set<JsonObject>()
  const settling = new Set<JsonObject>()
  const settle = (s: JsonObject): number => {
    const known = starts.get(s)
    if (known !== undefined) return known
    settling.add(s)
    const f = s.from
    const host = isJsonObject(f) && isNumber(f.segment) ? firstOf(doc, 'stairs', f.stair)?.el : undefined
    const start = host !== undefined && isJsonObject(f) && isNumber(f.segment) && !settling.has(host)
      ? landingHeight(host, settle(host), f.segment)
      : isNumber(s.baseHeight) ? s.baseHeight : 0
    const to = firstOf(doc, 'levels', s.to)?.el
    const rise = to === undefined ? undefined : clean(elevation(to) - (elevation(levelOf('stairs', s)) + start))
    if (rise !== undefined && rise > 0) s.rise = rise
    else if (isNumber(s.rise)) {
      if (rise !== undefined) toIgnored.add(s)
    } else {
      const from = levelOf('stairs', s)
      const height = from !== undefined && isNumber(from.height) ? from.height : 2.4
      const risers = (Array.isArray(s.segments) ? s.segments : []).some(g => isJsonObject(g) && (g.type === 'flight' || g.type === 'winder'))
      if (risers) {
        const upTo = clean(height - start)
        const given = upTo > 0 ? upTo : height
        s.rise = given
        noRise.set(s, { rise: given, height })
      }
    }
    starts.set(s, start)
    settling.delete(s)
    return start
  }
  for (const s of stairs) if (isJsonObject(s)) settle(s)
  stairs.forEach((s, i) => {
    if (!isJsonObject(s)) return
    const given = noRise.get(s)
    if (given !== undefined) {
      lines.push(given.rise === given.height
        ? { key: 'stair-no-rise', list: 'stairs', index: i, detail: `${given.height} m` }
        : { key: 'stair-no-rise-part', list: 'stairs', index: i, detail: `${given.rise} m` })
    }
    if (toIgnored.has(s)) lines.push({ key: 'stair-to-not-above-rise', list: 'stairs', index: i })
    delete s.to
    if (isString(s.from)) delete s.from
    if (levels.length === 0 || isJsonObject(s.from)) return
    const base = isNumber(s.baseHeight) ? s.baseHeight : 0
    if (base !== 0) s.baseHeight = base
  })
}

// ---- Bounds -----------------------------------------------------------------------

function boxOf (pts: readonly Vec[]): Box | undefined {
  if (pts.length === 0) return undefined
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  return [x0, y0, x1, y1]
}
const union = (a: Box | undefined, b: Box | undefined): Box | undefined =>
  a === undefined ? b : b === undefined ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]

// The corners of a rectangle about a centre, `w` across and `l` along a direction.
function rect (c: Vec, d: Vec, w: number, l: number): Vec[] {
  const u = scale(d, l / 2)
  const s = scale(leftOf(d), w / 2)
  return [add(add(c, u), s), sub(add(c, u), s), sub(sub(c, u), s), add(sub(c, u), s)]
}

// What an element draws, as points whose box is its bounds: a wall's body, a
// separator's ends, a room's text, an outline's ring, an item's footprint, a
// label's position, a staircase's parts, a shape's extremes, the ends of a dimension
// between two points. Openings, and dimensions of a wall, are drawn on their walls.
function drawnPoints (doc: JsonObject, list: string, el: JsonObject): Vec[] {
  switch (list) {
    case 'walls': {
      const d = isPoint(el.start) && isPoint(el.end) ? dirOf(el) : undefined
      if (d === undefined) return []
      const l = scale(leftOf(d), widthOf(el.leftWidth))
      const r = scale(leftOf(d), -widthOf(el.rightWidth))
      return [add(endAt(el, 'start'), l), add(endAt(el, 'end'), l), add(endAt(el, 'start'), r), add(endAt(el, 'end'), r)]
    }
    case 'separators': return [el.start, el.end].filter(isPoint)
    case 'dimensions': return [el.from, el.to].filter(isPoint)
    case 'shapes': return shapeExtremes(el)
    case 'rooms': return isPoint(el.point) && (isString(el.name) || isString(el.use)) ? [el.point] : []
    case 'floorOpenings':
    case 'areas': return isJsonObject(el.polygon) && Array.isArray(el.polygon.outer) ? el.polygon.outer.filter(isPoint) : []
    case 'items': {
      if (!isPoint(el.position) || !isNumber(el.width) || !isNumber(el.depth)) return []
      return rect(el.position, along(isNumber(el.rotation) ? el.rotation : 0), el.width, el.depth)
    }
    // As SimpleDraw's: a compass half as wide as it is long, turned with north; a scale
    // bar as thick as SimpleDraw makes it.
    case 'compasses': {
      const north = isJsonObject(doc.metadata) && isNumber(doc.metadata.northAngle) ? doc.metadata.northAngle : 0
      return isPoint(el.position) && isNumber(el.size) ? rect(el.position, along(north), el.size / 2, el.size) : []
    }
    case 'scaleBars': return isPoint(el.position) && isNumber(el.length) ? rect(el.position, along(0), el.length, thicknessOf(el.length, unitsFrom(doc.displayUnits))) : []
    case 'images': return !isLost(list, el) && isPoint(el.position) && isNumber(el.width) && isNumber(el.height) ? rect(el.position, along(isNumber(el.rotation) ? el.rotation : 0), el.width, el.height) : []
    case 'labels': {
      if (isPoint(el.position)) return [el.position]
      const a = el.attachment
      const t = isJsonObject(a) ? target(doc, a.element) : undefined
      const c = t === undefined ? undefined : ITEM_LISTS.has(t.list) ? t.el.position : centreOf(doc, t.list, t.el)
      if (!isPoint(c)) return []
      const off = isJsonObject(a) && isPoint(a.offset) ? a.offset : [0, 0]
      return [[c[0] + off[0], c[1] + off[1]]]
    }
    case 'stairs': {
      return stairParts(el).flatMap(p => rect(p.centre, along(p.d), p.w, p.l))
    }
    default: return []
  }
}

// ---- Levels -----------------------------------------------------------------------

const FLOOR_PLAN = ['walls', 'separators', 'rooms', 'areas', 'floorOpenings', 'items', 'worktops']
export const DRAWING_LAYER = ['shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']

// Every absolute position an element holds, moved by `o`.
// The pairs of points next to each other in a shape's, an area's or a floor opening's
// outline or path, the last and first of a closed one too.
export function neighbours (list: string, el: JsonObject): [Vec, Vec][] {
  if (list !== 'shapes' && list !== 'areas' && list !== 'floorOpenings') return []
  const ring = list === 'shapes' ? (el.kind === 'polygon' ? el.outer : el.points) : isJsonObject(el.polygon) ? el.polygon.outer : undefined
  const at = (Array.isArray(ring) ? ring : []).map(p => (isJsonObject(p) ? p.at : p)).filter(isPoint)
  const closed = list !== 'shapes' || el.kind === 'polygon' || el.closed === true
  return at.flatMap((p, k): [Vec, Vec][] => (k + 1 < at.length ? [[p, at[k + 1]]] : closed && at.length > 2 ? [[p, at[0]]] : []))
}

function translate (el: JsonObject, o: Vec): void {
  // A curve's points hold their place under `at`, beside handles, which do not move.
  const at = (v: Json | undefined): Json | undefined => (isPoint(v) ? [clean(v[0] + o[0]), clean(v[1] + o[1])] : isJsonObject(v) && isPoint(v.at) ? { ...v, at: at(v.at)! } : v)
  const ring = (r: Json | undefined): Json | undefined => (Array.isArray(r) ? r.map(at) as Json : r)
  for (const k of ['start', 'end', 'point', 'position', 'from', 'to', 'center']) if (isPoint(el[k])) el[k] = at(el[k])!
  for (const k of ['points', 'outer']) if (Array.isArray(el[k])) el[k] = ring(el[k])!
  if (isJsonObject(el.polygon)) {
    el.polygon.outer = ring(el.polygon.outer)!
    if (Array.isArray(el.polygon.holes)) el.polygon.holes = el.polygon.holes.map(ring) as Json
  }
  if (isJsonObject(el.derived)) {
    for (const k of ['position', 'from', 'to']) if (isPoint(el.derived[k])) el.derived[k] = at(el.derived[k])!
    if (Array.isArray(el.derived.polygon)) el.derived.polygon = ring(el.derived.polygon)!
  }
}

// ---- The whole arrangement -----------------------------------------------------------

// `mayFlip(i)`: whether the wall at index i of `walls` may be flipped (no residue of
// its own applies, nor one that reads it); `applies(i)`: whether a residue of its own
// applies; `capped(i, e)`: whether that residue gives the wall's end `e` a cap or
// arrowhead. `dropped` collects labels with no place. `chains` holds the polygons a
// residue makes chains of plain lines.
export function arrange (doc: JsonObject, mayFlip: (index: number) => boolean, applies: (index: number) => boolean, dropped: Set<JsonObject>, capped: (index: number, e: End) => boolean = () => false, chains?: ReadonlySet<JsonObject>): Arranged {
  firstIndex = new WeakMap()
  const lines: ArrangeLine[] = []
  const stairLabels = new Map<JsonObject, JsonObject>()

  // Each element's level: floor plan elements their own or the first; openings and
  // hosted items their wall's; attached labels and dimensions their element's; a
  // staircase its `from` level, or its host's; other drawing-layer elements their
  // own, else none (the sheet). Worked out for every element before any step
  // removes a link it is read from (a staircase's `from`, a label's attachment, an
  // item's host).
  const levels = listOf(doc, 'levels')
  const firstLevel = levels[0]
  const levelById = (id: Json | undefined): JsonObject | undefined => firstOf(doc, 'levels', id)?.el
  const levelRead = (list: string, el: JsonObject, depth = 0): JsonObject | undefined => {
    if (levels.length === 0 || depth > 64) return undefined
    if (list === 'openings') { const w = firstOf(doc, 'walls', el.wall)?.el; return w === undefined ? firstLevel : levelRead('walls', w, depth + 1) }
    if (list === 'items' && isJsonObject(el.host)) { const w = firstOf(doc, 'walls', el.host.wall)?.el; return w === undefined ? firstLevel : levelRead('walls', w, depth + 1) }
    if (list === 'stairs') {
      if (isString(el.from)) return levelById(el.from) ?? firstLevel
      if (isJsonObject(el.from)) { const h = firstOf(doc, 'stairs', el.from.stair)?.el; return h === undefined || h === el ? firstLevel : levelRead('stairs', h, depth + 1) }
      return firstLevel
    }
    if (list === 'labels' && isJsonObject(el.attachment)) { const t = target(doc, el.attachment.element); return t === undefined ? undefined : levelRead(t.list, t.el, depth + 1) }
    if (list === 'dimensions' && isJsonObject(el.of)) { const t = target(doc, el.of.element); return t === undefined ? undefined : levelRead(t.list, t.el, depth + 1) }
    if (FLOOR_PLAN.includes(list)) return levelById(el.level) ?? firstLevel
    if (DRAWING_LAYER.includes(list)) return levelById(el.level)
    return undefined
  }
  const LEVELLED = [...FLOOR_PLAN, 'openings', 'stairs', ...DRAWING_LAYER]
  const levelAt = new Map<JsonObject, JsonObject | undefined>()
  if (levels.length > 0) for (const list of LEVELLED) for (const el of listOf(doc, list)) if (isJsonObject(el)) levelAt.set(el, levelRead(list, el))
  const levelOf = (list: string, el: JsonObject): JsonObject | undefined => (levelAt.has(el) ? levelAt.get(el) : levelRead(list, el))

  const unstated = stateCorners(doc, applies, capped, w => levelOf('walls', w))
  removeTwists(doc, mayFlip)
  const tooShort = joinWalls(doc, lines, applies)
  placeLabels(doc, (list, el) => chains?.has(el) !== true && shapeItem(list, el, '') !== undefined, lines, dropped, stairLabels)
  stairRises(doc, lines, levelOf)
  placeHosted(doc, lines)

  const levelTexts: LevelText[] = []
  const collapsed = new Set<JsonObject>()
  const shrunk = new Set<JsonObject>()
  levels.forEach((_, i) => lines.push({ key: 'levels', list: 'levels', index: i }))
  if (levels.length >= 2) {
    // Each level's elements, by level, before any offset; the sheet's are not moved.
    const members = new Map<JsonObject, { list: string, el: JsonObject }[]>(levels.map(l => [l, []]))
    for (const list of LEVELLED) for (const el of listOf(doc, list)) {
      if (!isJsonObject(el)) continue
      const lv = levelOf(list, el)
      if (lv !== undefined) members.get(lv)?.push({ list, el })
    }
    const own = (lv: JsonObject): Box | undefined => members.get(lv)!.reduce<Box | undefined>((b, m) => union(b, boxOf(drawnPoints(doc, m.list, m.el))), undefined)
    const offsetOf = (lv: JsonObject): Vec => (isPoint(lv.offset) ? lv.offset : [0, 0])
    const placedAt = (b: Box | undefined, o: Vec): Box | undefined => (b === undefined ? undefined : [b[0] + o[0], b[1] + o[1], b[2] + o[0], b[3] + o[1]])
    const boxes = levels.map(own)
    const placed = levels.map((lv, i) => placedAt(boxes[i], offsetOf(lv)))
    const overlap = (a: Box, b: Box): boolean => a[0] < b[2] - LENGTH_EPSILON && b[0] < a[2] - LENGTH_EPSILON && a[1] < b[3] - LENGTH_EPSILON && b[1] < a[3] - LENGTH_EPSILON
    const apart = placed.every((a, i) => placed.every((b, j) => j <= i || a === undefined || b === undefined || !overlap(a, b)))
    let offsets: Vec[]
    if (apart) offsets = levels.map(offsetOf)
    else {
      const all = boxes.reduce<Box | undefined>((u, b) => union(u, b), undefined)
      const w = all === undefined ? 0 : all[2] - all[0]
      offsets = levels.map((_, i) => [roundLength(i * (w + LEVEL_GAP)), 0])
    }
    levels.forEach((lv, i) => {
      const o = offsets[i]
      if (o[0] !== 0 || o[1] !== 0) {
        for (const m of members.get(lv)!) {
          const long = m.list === 'walls' && isPoint(m.el.start) && isPoint(m.el.end) && !isZeroLength(m.el.start, m.el.end)
          const apartBefore = neighbours(m.list, m.el).map(([a, b]) => !isZeroLength(a, b))
          translate(m.el, o)
          if (long && isPoint(m.el.start) && isPoint(m.el.end) && isZeroLength(m.el.start, m.el.end)) collapsed.add(m.el)
          if (neighbours(m.list, m.el).some(([a, b], k) => apartBefore[k] && isZeroLength(a, b))) shrunk.add(m.el)
        }
      }
      const b = placedAt(boxes[i], o)
      // A level with nothing drawn on it has nowhere to put its name.
      if (b !== undefined) {
        const content = isString(lv.name) ? lv.name : lv.id as string
        levelTexts.push({ id: lv.id as string, content, at: rounded([(b[0] + b[2]) / 2, b[3] + 0.5]) })
        if (apart) lines.push({ key: 'level-names', list: 'levels', index: i })
      }
      if (!apart) lines.push({ key: 'levels-side-by-side', list: 'levels', index: i })
    })
  }

  // The bounds of everything drawn, as the rebuild will draw it.
  const drawn: Arranged['drawn'] = []
  for (const ref of convertedOfpElements(doc, collapsed)) {
    const el = listOf(doc, ref.list)[ref.index]
    if (!isJsonObject(el) || dropped.has(el)) continue
    const box = boxOf(drawnPoints(doc, ref.list, el))
    if (box !== undefined) drawn.push({ list: ref.list, index: ref.index, box })
  }
  let bounds = drawn.reduce<Box | undefined>((u, d) => union(u, d.box), undefined)
  for (const t of levelTexts) bounds = union(bounds, [t.at[0], t.at[1], t.at[0], t.at[1]])
  return { lines, levelTexts, stairLabels, bounds, drawn, tooShort, unstated, collapsed, shrunk }
}

// The move that centres content on SimpleDraw's canvas, the bounds' centre rounded
// to 0.1 m, and the canvas that holds it: twice the largest distance from 0 along
// each axis, after the move, plus 1 m each side, rounded to 0.0001 m and then up to
// whole metres, at most MAX_CANVAS.
export function contentCanvas (b: Box): { width: number, height: number, move: [number, number], clamped: boolean } {
  const centre = (a: number, z: number): number => {
    const c = roundTo(a / 2 + z / 2, 1)
    return c === 0 ? 0 : -c
  }
  const move: [number, number] = [centre(b[0], b[2]), centre(b[1], b[3])]
  const size = (a: number, z: number, m: number): number => Math.ceil(roundLength(2 * Math.max(Math.abs(a + m), Math.abs(z + m)) + 2))
  const width = size(b[0], b[2], move[0])
  const height = size(b[1], b[3], move[1])
  return { width: Math.min(width, MAX_CANVAS), height: Math.min(height, MAX_CANVAS), move, clamped: width > MAX_CANVAS || height > MAX_CANVAS }
}

// The drawn elements any part of which lies beyond a canvas of this size, centred
// on 0, once moved.
export function beyond (drawn: Arranged['drawn'], width: number, height: number, [dx, dy]: [number, number]): { list: string, index: number }[] {
  const out: { list: string, index: number }[] = []
  for (const d of drawn) {
    const [x0, y0, x1, y1] = [d.box[0] + dx, d.box[1] + dy, d.box[2] + dx, d.box[3] + dy]
    if (x0 < -width / 2 - LENGTH_EPSILON || x1 > width / 2 + LENGTH_EPSILON || y0 < -height / 2 - LENGTH_EPSILON || y1 > height / 2 + LENGTH_EPSILON) out.push({ list: d.list, index: d.index })
  }
  return out
}

export { LEVEL_LABEL_SIZE }
