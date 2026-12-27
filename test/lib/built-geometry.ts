// Whether what an OFP file draws is there in the SimpleDraw file an import built, by
// place and size. It reads the two files and the report's text, and nothing the
// converter says of its own work: not which element it made from which, nor what it
// noted. So a line, a chain's side or a staircase's part that is lost is found even
// where the converter believes it wrote it. Each SimpleDraw element stands for one
// OFP element at most.

import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { ELEMENT_DEFS, validateAt } from '../../src/ofp/checks.ts'
import { printable } from '../../src/simpledraw/report/format.ts'

type Vec = readonly [number, number]

// How far an element's place or size may be from the file's: the import writes
// 0.0001 m, and may turn a corner of a shape by a rounded angle.
const NEAR = 0.001
const RAD = Math.PI / 180

const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')
const objects = (v: Json | undefined): JsonObject[] => (Array.isArray(v) ? v.filter(isJsonObject) : [])
const num = (v: Json | undefined, otherwise: number): number => (typeof v === 'number' ? v : otherwise)
// A style's line width as the import reads it: one that is not a length (negative) is
// repaired away.
const strokeWidth = (style: JsonObject): number => (typeof style.width === 'number' && style.width >= 0 ? style.width : 0)
const dist = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1])
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]]
const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]]
const cross = (a: Vec, b: Vec): number => a[0] * b[1] - a[1] * b[0]
// A vector turned clockwise by `deg`, as OFP measures rotations.
const turned = (v: Vec, deg: number): Vec => [v[0] * Math.cos(deg * RAD) + v[1] * Math.sin(deg * RAD), v[1] * Math.cos(deg * RAD) - v[0] * Math.sin(deg * RAD)]

interface Line { el: JsonObject, start: Vec, end: Vec }
interface Box { el: JsonObject, at: Vec, w: number, l: number, turn: number }

// A SimpleDraw file by what it draws, places taken back to the input's own by the
// move its report states.
interface Built { lines: Line[], boxes: Box[], texts: JsonObject[], openings: { el: JsonObject, at: Vec }[], curves: { el: JsonObject, points: Vec[] }[], textAt: (t: JsonObject) => Vec }

function read (file: JsonObject, reportText: string): Built {
  const moved = /^ {2}Drawing moved by \((-?[\d.]+), (-?[\d.]+)\) to center it/m.exec(reportText)
  const back: Vec = moved === null ? [0, 0] : [-Number(moved[1]), -Number(moved[2])]
  const data = isJsonObject(file.data) ? file.data : {}
  const at = (el: JsonObject): Vec => add([num(el.x, NaN), num(el.y, NaN)], back)
  const points = new Map<Json, Vec>(objects(data.points).map(p => [p.id, at(p)]))
  const point = (id: Json | undefined): Vec => points.get(id as Json) ?? [NaN, NaN]
  const lines = objects(data.lines).map(el => ({ el, start: point(el.start), end: point(el.end) }))
  const byId = new Map<Json, Line>(lines.map(l => [l.el.id, l]))
  const openings = objects(data.lineItems).map(el => {
    const l = byId.get(el.line as Json)
    if (l === undefined) return { el, at: [NaN, NaN] as Vec }
    // `position` runs from the line's end that `anchorPoint` names, its start unless said.
    const [a, b] = el.anchorPoint !== undefined && el.anchorPoint === l.el.end ? [l.end, l.start] : [l.start, l.end]
    const k = num(el.position, NaN) / dist(a, b)
    return { el, at: [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])] as Vec }
  })
  return {
    lines,
    openings,
    boxes: objects(data.items).map(el => ({ el, at: at(el), w: num(el.width, NaN), l: num(el.length, NaN), turn: num(el.angle, 0) / RAD })),
    texts: objects(data.texts),
    curves: objects(data.curves).map(el => ({ el, points: (Array.isArray(el.points) ? el.points : []).map(point) })),
    textAt: at
  }
}

// The corners of a box and, for a trapezoid, of what is drawn in it.
function corners (b: Box): Vec[] {
  const a = isJsonObject(b.el.itemAttributes) ? b.el.itemAttributes : {}
  let local: Vec[] = [[-b.w / 2, -b.l / 2], [b.w / 2, -b.l / 2], [b.w / 2, b.l / 2], [-b.w / 2, b.l / 2]]
  if (b.el.itemType === 'trapezoid') {
    const top = a.form === 'triangle' ? 0 : a.form === 'parallelogram' ? b.w : num(a.topWidth, b.w)
    const offset = a.symmetric === true ? 0 : num(a.topOffset, 0)
    const [lo, hi] = [Math.min(-b.w / 2, offset - top / 2), Math.max(b.w / 2, offset + top / 2)]
    const c = (lo + hi) / 2
    local = [[-b.w / 2 - c, -b.l / 2], [b.w / 2 - c, -b.l / 2], [offset + top / 2 - c, b.l / 2], [offset - top / 2 - c, b.l / 2]]
  }
  return local.map(p => add(b.at, turned(p, -b.turn)))
}

const toSegment = (p: Vec, a: Vec, b: Vec): number => {
  const d: Vec = [b[0] - a[0], b[1] - a[1]]
  const n = d[0] * d[0] + d[1] * d[1]
  const k = n === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / n))
  return dist(p, [a[0] + k * d[0], a[1] + k * d[1]])
}
const toRing = (p: Vec, ring: readonly Vec[]): number => Math.min(...ring.map((a, i) => toSegment(p, a, ring[(i + 1) % ring.length])))

const boxOf = (ps: readonly Vec[]): Vec => mid([Math.min(...ps.map(p => p[0])), Math.min(...ps.map(p => p[1]))], [Math.max(...ps.map(p => p[0])), Math.max(...ps.map(p => p[1]))])

// A ring with each side moved out by `d`, away from what it encloses: each corner moves
// to where its two sides, moved, cross, or straight out where they run on in one line.
// Repeated points are taken once.
export function movedOut (ring: readonly Vec[], d: number): Vec[] {
  const p = ring.filter((q, i) => dist(q, ring[(i + 1) % ring.length]) > 0)
  const n = p.length
  if (d === 0 || n < 3) return p
  // Out is right of each side of an anticlockwise ring, left of a clockwise one.
  const side = p.reduce((s, q, i) => s + cross(q, p[(i + 1) % n]), 0) > 0 ? d : -d
  const along = (i: number): Vec => { const v = sub(p[(i + 1) % n], p[i]); const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l] }
  const outward = (u: Vec): Vec => [u[1] * side, -u[0] * side]
  return p.map((q, i) => {
    const [e, f] = [along((i + n - 1) % n), along(i)]
    const [a, b] = [add(q, outward(e)), add(q, outward(f))]
    const c = cross(e, f)
    if (Math.abs(c) < 1e-12) return a
    const t = cross(sub(b, a), f) / c
    return add(a, [e[0] * t, e[1] * t])
  })
}

// How far the import may put each corner of a shape's box from where it lies: its sides
// are fitted within NEAR and written to 0.0001 m, which moves a corner further the
// sharper it is, by over the sine of half the corner; and its turn is written to 0.001°,
// which moves a corner by up to half that over its distance from the middle.
const TURN = 0.0005 * RAD
function cornerSlack (ring: readonly Vec[]): number[] {
  const centre = boxOf(ring)
  return ring.map((p, i) => {
    const a = sub(ring[(i + ring.length - 1) % ring.length], p)
    const b = sub(ring[(i + 1) % ring.length], p)
    const corner = Math.abs(Math.atan2(cross(a, b), a[0] * b[0] + a[1] * b[1]))
    return NEAR / Math.max(Math.sin(corner / 2), 1e-12) + TURN * dist(p, centre)
  })
}

// The rectangle each segment of a staircase covers: its corners in walking order, and
// its middle. A winder or a turning landing covers a square of the stair's width,
// which a turn by other than 90° only partly fills: its middle is not then checked.
export function stairCover (stair: JsonObject): { middle: Vec, corners: Vec[], turn: number }[] {
  const out: { middle: Vec, corners: Vec[], turn: number }[] = []
  let at = stair.start as unknown as Vec
  // Reduced to a turn in degrees, exactly, as the import reduces it.
  let heading = num(stair.direction, 0) % 360
  const w = num(stair.width, NaN)
  for (const seg of objects(stair.segments)) {
    const turning = seg.type === 'winder' || seg.turn === 'left' || seg.turn === 'right'
    const length = turning ? w : num(seg.length, NaN)
    const go = (along: number, across: number): Vec => add(at, turned([across, along], heading))
    out.push({ middle: go(length / 2, 0), corners: [go(0, -w / 2), go(0, w / 2), go(length, w / 2), go(length, -w / 2)], turn: turning ? num(seg.angle, 90) : 0 })
    if (!turning) { at = go(length, 0); continue }
    const side = seg.turn === 'left' ? -1 : 1
    const angle = num(seg.angle, 90)
    // The walking line leaves from the inner corner, turned by the angle.
    const inner = go(0, side * w / 2)
    heading += side * angle
    at = add(inner, turned([-side * w / 2, 0], heading))
  }
  return out
}

const inBox = (p: Vec, b: Box): boolean => {
  const q = turned([p[0] - b.at[0], p[1] - b.at[1]], b.turn)
  return Math.abs(q[0]) <= b.w / 2 + NEAR && Math.abs(q[1]) <= b.l / 2 + NEAR
}

// The absolute places an element holds, moved by `d`.
function movedBy (el: JsonObject, d: Vec): JsonObject {
  const at = (v: Json): Json => (isPoint(v) ? [v[0] + d[0], v[1] + d[1]] : v)
  const ring = (v: Json): Json => (Array.isArray(v) ? v.map(at) : v)
  const out: JsonObject = { ...el }
  for (const k of ['start', 'end', 'point', 'position', 'from', 'to', 'center']) if (isPoint(out[k])) out[k] = at(out[k])
  if (Array.isArray(out.points)) out.points = out.points.map(p => (isJsonObject(p) && isPoint(p.at) ? { ...p, at: at(p.at) } : at(p)))
  if (out.outer !== undefined) out.outer = ring(out.outer)
  if (isJsonObject(out.polygon) && out.polygon.outer !== undefined) out.polygon = { ...out.polygon, outer: ring(out.polygon.outer) }
  return out
}

// SimpleDraw has no levels: the import draws them apart, each whole. These are the
// ways to place them that fit: for each level the few moves that bring most of its
// elements onto something drawn, since a level fits another of the same plan as well.
const PLACES_TRIED = 4
function levelsPlaced (input: JsonObject, built: Built): JsonObject[] {
  if (objects(input.levels).length < 2) return [input]
  const stairs = new Map(objects(input.stairs).map(s => [s.id as Json, s]))
  // A level absent, or that does not exist, as OFP reads it: the first level for an
  // element of the floor plan, none for one of the drawing layer. What is on none is
  // where the import leaves the sheet, not moved with any level.
  const levelIds = new Set(objects(input.levels).map(l => l.id))
  // The first level is the lowest, the first listed of equals, as OFP sorts them.
  const first = objects(input.levels).reduce((low, l) => (num(l.elevation, 0) < num(low.elevation, 0) ? l : low)).id
  const drawingLayer = ['shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']
  const own = (list: string, el: JsonObject): Json | undefined => (el.level !== undefined && levelIds.has(el.level) ? el.level : drawingLayer.includes(list) ? undefined : first)
  const levelOf = (list: string, el: JsonObject): Json | undefined => {
    if (list !== 'stairs') return own(list, el)
    let s: JsonObject | undefined = el
    for (let n = 0; s !== undefined && isJsonObject(s.from) && n < stairs.size; n++) s = stairs.get(s.from.stair as Json)
    return typeof s?.from === 'string' && levelIds.has(s.from) ? s.from : first
  }
  const votes = new Map<Json | undefined, Map<string, number>>()
  const vote = (level: Json | undefined, p: Json | undefined, to: readonly Vec[]): void => {
    if (!isPoint(p)) return
    const m = votes.get(level) ?? new Map<string, number>()
    votes.set(level, m)
    for (const k of new Set(to.filter(q => !Number.isNaN(q[0])).map(q => [q[0] - p[0], q[1] - p[1]].map(d => (Math.round(d * 1000) + 0) / 1000).join()))) m.set(k, (m.get(k) ?? 0) + 1)
  }
  const ends = built.lines.flatMap(l => [l.start, l.end])
  for (const w of objects(input.walls)) { vote(own('walls', w), w.start, ends); vote(own('walls', w), w.end, ends) }
  for (const i of objects(input.items)) vote(own('items', i), i.position, built.boxes.map(b => b.at))
  for (const t of objects(input.labels)) vote(own('labels', t), t.position, built.texts.map(built.textAt))
  for (const t of objects(input.rooms)) vote(own('rooms', t), t.point, built.texts.map(built.textAt))
  // A staircase by the middle of each segment and of all of them, to the middle of each
  // part drawn: a part may be one segment or a run of them.
  const parts = built.boxes.filter(b => b.el.itemType === 'staircase').map(b => b.at)
  for (const s of objects(input.stairs)) {
    let cover: { middle: Vec, corners: Vec[] }[]
    try { cover = stairCover(s) } catch { continue }
    if (cover.length === 0) continue
    for (const g of cover) vote(levelOf('stairs', s), g.middle as unknown as Json, parts)
    vote(levelOf('stairs', s), boxOf(cover.flatMap(g => g.corners)) as unknown as Json, parts)
  }
  let ways: Map<Json | undefined, Vec>[] = [new Map()]
  for (const [level, m] of votes) {
    const voted = [...m].sort((a, b) => b[1] - a[1]).slice(0, PLACES_TRIED).map(([k]) => k.split(',').map(Number) as unknown as Vec)
    const tried = level === undefined || voted.length === 0 ? [[0, 0] as Vec] : voted
    ways = ways.flatMap(w => tried.map(t => new Map([...w, [level, t]])))
  }
  return ways.map(place => {
    const out: JsonObject = { ...input }
    for (const list of Object.keys(ELEMENT_DEFS)) if (Array.isArray(input[list])) out[list] = (input[list] as Json[]).map(el => (isJsonObject(el) ? movedBy(el, place.get(levelOf(list, el)) ?? [0, 0]) : el))
    return out
  })
}

// How far an end the report says it moved to make a join may go.
const JOIN = 1
const MOVES_ENDS = /^\d+ (wall corners? joined by moving|wall ends? moved onto)/
const ONE_RISER = /with a flight of one riser/
const UNKNOWN_SEGMENT = /with a segment of a type OFP 0\.0\.1 does not define, the segment dropped$/
const INVALID_SEGMENT = /with an invalid segment, the segment dropped$/
const AS_LINE = /^\d+ dimensions? written as (a line|lines) with (its|their) length shown$/
const AS_PLAIN_LINE = /^\d+ open walls? \(.*\) drawn as (a plain line|plain lines), with nothing in 3D$/
const FLUSH = /^\d+ ((appliance or sink|appliances and sinks) standing in kitchen units?, drawn as deep as|ovens? in (a )?taller kitchen units?, drawn standing in front)/
const SPLIT = /^\d+ kitchen units? with (an appliance or sink|appliances or sinks) standing in (it|them), drawn as separate units around (it|them)$/
const UNROTATED = /^\d+ [a-z ]+ with (a rotation|rotations) too large to use, drawn unrotated$/
const READ_AS_ABSENT = /^\d+ [a-z ]+ with an optional property of the wrong type, read as absent$/
// How far the middle of a rounded corner lies from the nearer side, over its radius.
const ROUND = 1 - Math.SQRT1_2
const radiusOf = (b: Box): number => (isJsonObject(b.el.itemAttributes) ? num(b.el.itemAttributes.cornerRadius, 0) : 0)

// The elements of an OFP file whose geometry is not in the SimpleDraw file, as
// `list index` with what was looked for. `given` is the file as the import had it.
export function missingGeometry (given: JsonObject, file: JsonObject, reportText: string): Map<string, string> {
  const built = read(file, reportText)
  let least: Map<string, string> | undefined
  for (const input of levelsPlaced(given, built)) {
    const m = missingAsPlaced(input, built, reportText)
    if (least === undefined || m.size < least.size) least = m
    if (least.size === 0) break
  }
  return least!
}

function missingAsPlaced (input: JsonObject, built: Built, reportText: string): Map<string, string> {
  const report = reportLines(reportText)
  // The ids listed under the lines `re` matches, each as the input holds it: the report
  // prints an id as its text shows it, control characters escaped.
  const under = (re: RegExp): { has: (id: Json | undefined) => boolean } => {
    const ids = new Set(report.filter(l => re.test(l.text)).flatMap(l => l.ids))
    return { has: id => typeof id === 'string' && ids.has(printable(id)) }
  }
  // A join moves one wall's end or both, and the report lists one of the two.
  const listed = under(MOVES_ENDS)
  const joined = new Set<Json | undefined>()
  for (const w of objects(input.walls)) {
    if (listed.has(w.id)) joined.add(w.id)
    for (const c of objects(w.connections)) if (listed.has(w.id) || listed.has(c.to)) { joined.add(w.id); joined.add(c.to) }
  }
  const slack = (wall: Json | undefined): number => (typeof wall === 'string' && joined.has(wall) ? JOIN : NEAR)
  const oneRiser = under(ONE_RISER)
  const unknownSegment = under(UNKNOWN_SEGMENT)
  const invalidSegment = under(INVALID_SEGMENT)
  const asLine = under(AS_LINE)
  // An open wall the report says is a plain line is looked for as one; a kitchen unit it
  // says is drawn as units around what stands in it, as items covering its footprint.
  const asPlainLine = under(AS_PLAIN_LINE)
  const split = under(SPLIT)
  const flush = under(FLUSH)
  // What the report says is drawn unrotated is looked for so.
  const unrotated = under(UNROTATED)
  // An element whose optional property the report says was read as absent may have lost
  // its style, and with it its line's width.
  const readAsAbsent = under(READ_AS_ABSENT)
  // How many dimensions of each element were found on lines of their own.
  const ownLines = new Map<Json | undefined, number>()
  const missing = new Map<string, string>()
  const used = new Set<JsonObject>()
  const claim = <T extends { el: JsonObject }>(from: T[], test: (x: T) => boolean): T | undefined => {
    const x = from.find(c => !used.has(c.el) && test(c))
    if (x !== undefined) used.add(x.el)
    return x
  }
  const same = (l: Line, a: Vec, b: Vec, off = NEAR): boolean => (dist(l.start, a) <= off && dist(l.end, b) <= off) || (dist(l.start, b) <= off && dist(l.end, a) <= off)
  const isWall = (l: Line): boolean => /Wall$/.test(String(l.el.lineType))
  // How many of these sides have no line. All are claimed or none, so that a shape that
  // is not there takes nothing from what runs along it; and a line that shows a length
  // last, since it may be a dimension's.
  const plain = built.lines.filter(l => !isWall(l)).sort((a, b) => shown(a.el) - shown(b.el))
  const sidesWithout = (sides: [Vec, Vec][]): number => {
    const got = sides.filter(([a, b]) => dist(a, b) > NEAR).map(([a, b]) => claim(plain, l => same(l, a, b)))
    const without = got.filter(l => l === undefined).length
    if (without > 0) for (const l of got) if (l !== undefined) used.delete(l.el)
    return without
  }
  const firstWithId = new Map<string, { list: string, el: JsonObject }>()
  for (const list of ['walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']) {
    for (const el of objects(input[list])) if (typeof el.id === 'string' && !firstWithId.has(el.id)) firstWithId.set(el.id, { list, el })
  }
  const wallOf = (id: Json | undefined): { start: Vec, end: Vec, el: JsonObject } | undefined => {
    const w = objects(input.walls).find(x => x.id === id) ?? objects(input.separators).find(x => x.id === id)
    return w !== undefined && isPoint(w.start) && isPoint(w.end) ? { start: w.start, end: w.end, el: w } : undefined
  }
  const along = (w: { start: Vec, end: Vec }, anchor: Json | undefined, position: number): Vec => {
    const [a, b] = anchor === 'end' ? [w.end, w.start] : [w.start, w.end]
    const k = position / dist(a, b)
    return [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])]
  }
  // Where an item stands and how it is turned, on the floor or against a wall's face.
  const itemPlace = (el: JsonObject): { at: Vec, turn: number } | undefined => {
    if (isPoint(el.position)) return { at: el.position, turn: num(el.rotation, 0) }
    const h = isJsonObject(el.host) ? el.host : undefined
    const w = h === undefined ? undefined : wallOf(h.wall)
    // An item whose wall does not exist is placed at its derived position, as OFP reads it.
    const d = isJsonObject(el.derived) ? el.derived : {}
    if (h !== undefined && w === undefined && isPoint(d.position)) return { at: d.position, turn: num(d.rotation, 0) }
    if (h === undefined || w === undefined) return undefined
    const dir = Math.atan2(w.end[0] - w.start[0], w.end[1] - w.start[1]) / RAD
    const left = h.face === 'left'
    const out = num(w.el[left ? 'leftWidth' : 'rightWidth'], 0) + num(h.distance, 0) + num(el.depth, 0) / 2
    // Left of the wall's direction is anticlockwise of it.
    return { at: add(along(w, h.anchor, num(h.position, NaN)), turned([0, out], dir + (left ? -90 : 90))), turn: NaN }
  }
  const drawnBox = (at: Vec, w: number, l: number, turn: number, type?: RegExp): Box | undefined => claim(built.boxes, b => {
    // SimpleDraw draws these with their long side along the wall, a quarter turn on.
    const [bw, bl, on] = /^(bath|electricalAlarmCo)$/.test(String(b.el.itemType)) ? [b.l, b.w, 90] : [b.w, b.l, 0]
    return dist(b.at, at) <= NEAR && Math.abs(bw - w) <= NEAR && Math.abs(bl - l) <= NEAR && (type === undefined || type.test(String(b.el.itemType))) &&
      // The turn, which OFP measures clockwise; a hosted item's is the converter's to choose.
      (Number.isNaN(turn) || Math.abs(((b.turn - on + turn) % 360 + 540) % 360 - 180) <= 0.01)
  })
  // A ring drawn as one shape, or side by side as lines. A shape's outline is drawn
  // inside its box, and core's is its middle, so the box is the ring with each side moved
  // out by half the line's width. Each corner of the box is compared with its own corner
  // of that, within what the import's rounding moves it (`cornerSlack`). A rounded corner
  // strays from its two sides by up to (1 - √½) of its radius.
  const ringDrawn = (ring: Vec[], style: JsonObject): string | undefined => {
    const out = movedOut(ring, strokeWidth(style) / 2)
    const slack = cornerSlack(out)
    // A corner of the box is held to the slack of the corner of `out` nearest it.
    const slackAt = (q: Vec): number => slack[out.reduce((k, p, i) => (dist(p, q) < dist(out[k], q) ? i : k), 0)]
    const shape = out.length >= 3 && claim(built.boxes, b => /^(oblong|trapezoid|grid)$/.test(String(b.el.itemType)) &&
      out.every((p, i) => toRing(p, corners(b)) <= slack[i] + ROUND * radiusOf(b)) && corners(b).every(q => toRing(q, out) <= slackAt(q) + radiusOf(b)))
    if (shape) return undefined
    const without = sidesWithout(ring.map((p, i) => [p, ring[(i + 1) % ring.length]]))
    return without === 0 ? undefined : `${without} of its ${ring.length} sides, and no shape of its outline`
  }
  // A ring by its element's style; where the report says a property of the element was
  // read as absent, most often its style, by none first, so that it does not take the box
  // of another element of the same ring that kept its style.
  const styledRing = (el: JsonObject, ring: Vec[]): string | undefined => {
    const style = isJsonObject(el.style) ? el.style : {}
    if (!readAsAbsent.has(el.id) || strokeWidth(style) === 0) return ringDrawn(ring, style)
    return ringDrawn(ring, {}) === undefined ? undefined : ringDrawn(ring, style)
  }
  const textAt = (content: string, at: Vec | undefined): boolean => {
    const t = built.texts.find(x => !used.has(x) && x.content === content && (at === undefined || dist(built.textAt(x), at) <= NEAR))
    if (t !== undefined) used.add(t)
    return t !== undefined
  }
  const centreOf = (id: Json | undefined): Vec | undefined => {
    const f = typeof id === 'string' ? firstWithId.get(id) : undefined
    if (f === undefined) return undefined
    const { list, el } = f
    if (list === 'walls' || list === 'separators') return isPoint(el.start) && isPoint(el.end) ? mid(el.start, el.end) : undefined
    if (list === 'items') return itemPlace(el)?.at
    if (list === 'rooms') return isPoint(el.point) ? el.point : undefined
    if (list === 'openings') { const w = wallOf(el.wall); return w === undefined ? undefined : along(w, el.anchor, num(el.position, NaN)) }
    return undefined
  }

  const look: Record<string, (el: JsonObject) => string | undefined> = {
    walls: el => {
      if (asPlainLine.has(el.id)) return claim(built.lines, l => !isWall(l) && same(l, el.start as unknown as Vec, el.end as unknown as Vec, slack(el.id))) ? undefined : 'a line between its ends'
      const thick = num(el.leftWidth, NaN) + num(el.rightWidth, NaN)
      return claim(built.lines, l => isWall(l) && same(l, el.start as unknown as Vec, el.end as unknown as Vec, slack(el.id)) && Math.abs(num(l.el.outsideWidth, 0) + num(l.el.insideWidth, 0) - thick) <= NEAR) ? undefined : 'a wall of its thickness between its ends'
    },
    separators: el => (claim(built.lines, l => !isWall(l) && same(l, el.start as unknown as Vec, el.end as unknown as Vec)) ? undefined : 'a line between its ends'),
    openings: el => {
      const w = wallOf(el.wall)
      if (w === undefined) return 'the wall it is on'
      const at = along(w, el.anchor, num(el.position, NaN))
      // A kind OFP does not define is read as a doorway.
      const kind = el.kind === 'door' || el.kind === 'window' ? el.kind : 'doorway'
      // The nearest that fits, so that one found by a join's slack does not take another's.
      const fits = built.openings.filter(o => !used.has(o.el) && dist(o.at, at) <= slack(el.wall) && Math.abs(num(o.el.width, NaN) - num(el.width, NaN)) <= NEAR && (kind === 'doorway' || (o.el.itemType === 'window') === (kind === 'window')))
      const nearest = fits.reduce<typeof fits[number] | undefined>((n, o) => (n === undefined || dist(o.at, at) < dist(n.at, at) ? o : n), undefined)
      if (nearest !== undefined) used.add(nearest.el)
      return nearest !== undefined ? undefined : 'an opening of its width at its place'
    },
    rooms: el => (typeof el.name === 'string' && el.name !== '' ? (textAt(el.name, el.point as unknown as Vec) ? undefined : 'its name at its point') : (built.texts.some(t => dist(built.textAt(t), el.point as unknown as Vec) <= NEAR) ? undefined : 'a text at its point')),
    areas: el => styledRing(el, (el.polygon as JsonObject).outer as unknown as Vec[]),
    floorOpenings: el => styledRing(el, (el.polygon as JsonObject).outer as unknown as Vec[]),
    worktops: el => {
      // SimpleDraw draws a worktop on its kitchen units: one must stand within it.
      const ring = (el.polygon as JsonObject).outer as unknown as Vec[]
      const inside = (p: Vec): boolean => { let x = false; ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) x = !x }); return x }
      return built.boxes.some(b => /^kitchen/.test(String(b.el.itemType)) && inside(b.at)) ? undefined : 'a kitchen unit under it'
    },
    items: el => {
      const p = itemPlace(el)
      if (p !== undefined && (split.has(el.id) || flush.has(el.id))) {
        const [w, d, t] = [num(el.width, NaN), num(el.depth, NaN), p.turn * RAD]
        const at = (x: number, y: number): Vec => [p.at[0] + x * Math.cos(t) + y * Math.sin(t), p.at[1] - x * Math.sin(t) + y * Math.cos(t)]
        const points = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => at(x * w / 4, y * d / 4))
        return points.every(q => built.boxes.some(b => inBox(q, b))) ? undefined : 'items covering its footprint'
      }
      return p !== undefined && drawnBox(p.at, num(el.width, NaN), num(el.depth, NaN), unrotated.has(el.id) && !Number.isNaN(p.turn) ? 0 : p.turn) ? undefined : 'an item of its size at its place'
    },
    stairs: el => {
      const parts = built.boxes.filter(b => b.el.itemType === 'staircase')
      // A segment of no known type is walked over as if it were not there, once said.
      const flights = objects(el.segments)
        .filter(g => !unknownSegment.has(el.id) || ['flight', 'landing', 'winder'].includes(String(g.type)))
        .filter(g => !invalidSegment.has(el.id) || validateAt('/$defs/stairSegment', g).length === 0)
      const cover = stairCover({ ...el, segments: flights }).filter((_, i) => !(oneRiser.has(el.id) && flights[i].type === 'flight' && flights[i].risers === 1))
      // The corners of a segment, drawn a little in from its own, and its middle.
      const open = cover.filter(s => (s.turn === 0 || s.turn === 90) && ![s.middle, ...s.corners.map(c => mid(mid(c, s.middle), c))].every(p => parts.some(b => inBox(p, b))))
      const partial = cover.filter(s => s.turn !== 0 && s.turn !== 90 && !parts.some(b => inBox(s.middle, b)))
      const n = open.length + partial.length
      return n === 0 ? undefined : `${n} of its ${cover.length} segments`
    },
    labels: el => {
      if (isPoint(el.position)) return textAt(String(el.text), el.position) ? undefined : 'its text at its place'
      const a = isJsonObject(el.attachment) ? el.attachment : {}
      const c = centreOf(a.element)
      const at = c === undefined || a.follows === 'positionAndRotation' ? undefined : add(c, isPoint(a.offset) ? a.offset : [0, 0])
      return textAt(String(el.text), at) ? undefined : at === undefined ? 'its text' : 'its text at its place'
    },
    shapes: el => {
      const style = isJsonObject(el.style) ? el.style : {}
      if (el.kind === 'polygon') return styledRing(el, el.outer as unknown as Vec[])
      if (el.kind === 'polyline') {
        const ps = el.points as unknown as Vec[]
        const without = sidesWithout(ps.slice(1).map((p, i) => [ps[i], p]))
        return without === 0 ? undefined : `${without} of its ${ps.length - 1} sides`
      }
      if (el.kind === 'ellipse') {
        const edge = 0.02 + strokeWidth(style)
        const c = el.center as unknown as Vec
        return claim(built.boxes, b => b.el.itemType === 'ellipse' && dist(b.at, c) <= NEAR && Math.abs(b.w - 2 * num(el.radiusX, NaN)) <= edge && Math.abs(b.l - 2 * num(el.radiusY, NaN)) <= edge && sweepOf(b.el) - Math.abs(num(el.sweep, 360)) < 0.01 && Math.abs(num(el.sweep, 360)) - sweepOf(b.el) < 0.01) ? undefined : 'an ellipse of its size and sweep at its centre'
      }
      const knots = objects(el.points).map(p => p.at as unknown as Vec)
      return claim(built.curves, k => k.points.length >= knots.length && knots.every((p, i) => dist(p, k.points[i]) <= NEAR)) ? undefined : 'a curve through its points'
    },
    dimensions: el => {
      if (isPoint(el.from) && isPoint(el.to)) return claim(built.lines, l => !isWall(l) && same(l, el.from as unknown as Vec, el.to as unknown as Vec) && shown(l.el) > 0) ? undefined : 'a line showing its length'
      const id = isJsonObject(el.of) ? el.of.element : undefined
      const w = wallOf(id)
      // What OFP reads of a dimension whose element does not exist: its derived ends.
      const d = isJsonObject(el.derived) ? el.derived : {}
      if (w === undefined && isPoint(d.from) && isPoint(d.to)) return claim(built.lines, l => !isWall(l) && same(l, d.from as unknown as Vec, d.to as unknown as Vec) && shown(l.el) > 0) ? undefined : 'a line showing its length between its derived ends'
      if (w === undefined) return 'what it measures'
      // One the report says is written as a line of its own: a line showing a length
      // between its derived ends, or else along a face of the element, each end within
      // the element's thickness of its own.
      if (asLine.has(el.id)) {
        const reach = slack(id) + 2 * Math.max(num(w.el.leftWidth, 0), num(w.el.rightWidth, 0))
        const along = (l: Line): boolean => (isPoint(d.from) && isPoint(d.to) ? same(l, d.from as unknown as Vec, d.to as unknown as Vec) : same(l, w.start, w.end, reach)) &&
          Math.abs(cross(sub(l.end, l.start), sub(w.end, w.start))) <= NEAR * dist(l.start, l.end) * dist(w.start, w.end)
        if (claim(built.lines, l => !isWall(l) && along(l) && shown(l.el) > 0)) {
          ownLines.set(id, (ownLines.get(id) ?? 0) + 1)
          return undefined
        }
      }
      const onIt = objects(input.dimensions).filter(d => isJsonObject(d.of) && d.of.element === id).length - (ownLines.get(id) ?? 0)
      return built.lines.filter(l => same(l, w.start, w.end, slack(id))).reduce((n, l) => n + shown(l.el), 0) >= onIt ? undefined : 'its length shown on what it measures'
    },
    images: el => (drawnBox(el.position as unknown as Vec, num(el.width, NaN), num(el.height, NaN), unrotated.has(el.id) ? 0 : num(el.rotation, 0), /^image$/) ? undefined : 'an image of its size at its place'),
    compasses: el => (claim(built.boxes, b => b.el.itemType === 'compassRose' && dist(b.at, el.position as unknown as Vec) <= NEAR && Math.abs(b.l - num(el.size, NaN)) <= NEAR) ? undefined : 'a compass of its size at its place'),
    scaleBars: el => (claim(built.boxes, b => b.el.itemType === 'scale' && dist(b.at, el.position as unknown as Vec) <= NEAR && Math.abs(b.w - num(el.length, NaN)) <= NEAR) ? undefined : 'a scale bar of its length at its place')
  }
  for (const list of Object.keys(ELEMENT_DEFS)) {
    (Array.isArray(input[list]) ? input[list] : []).forEach((el, i) => {
      let why: string | undefined
      try { why = isJsonObject(el) ? look[list](el) : 'an element' } catch { why = 'geometry to look for' }
      if (why !== undefined) missing.set(`${list} ${i}`, why)
    })
  }
  return missing
}

function sweepOf (el: JsonObject): number {
  const a = isJsonObject(el.itemAttributes) ? el.itemAttributes : {}
  const s = Math.abs(num(a.angleEnd, 360) - num(a.angleStart, 0))
  return s === 0 ? 360 : Math.min(s, 360)
}

// How many of a line's length tracks are shown, by the fields files hold now or the
// older ones.
function shown (el: JsonObject): number {
  return ['Primary', 'Secondary', 'Tertiary'].filter(t => el[`show${t}Length`] === 'always' || el[`show${t}Measurement`] === 'length' || el[`show${t}Measurement`] === 'length + intervals').length
}

// The report's lines, each with the ids listed under it.
export function reportLines (reportText: string): { text: string, ids: string[] }[] {
  const out: { text: string, ids: string[] }[] = []
  for (const l of reportText.split('\n')) {
    if (/^ {6}\S/.test(l) && out.length > 0) out[out.length - 1].ids.push(l.trim())
    else if (/^ {2}\S/.test(l)) out.push({ text: l.trim(), ids: [] })
  }
  return out
}
