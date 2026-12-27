// Another tool's furniture that SimpleDraw draws as parts of one another, worked out from
// the items' footprints alone: dining chairs at a table's edges become the table's own
// chairs; a kitchen unit with an appliance or sink standing in it is drawn as the parts of
// the unit beside and above it; an item SimpleDraw stands on the floor is drawn from the
// floor up to its top; and units and wardrobes get doors from their width, or none where
// their front faces another unit. See DESIGN-NOTES.md, "Items".

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { cosDeg, mod360, roundLength, sinDeg } from '../../util/round.ts'
import { CHAIR_FACING, CHAIR_REACH, DOOR_WIDTH, FITTED_TOLERANCE, LENGTH_EPSILON, OVEN_INSET, OVEN_PROUD, SINK_IN_WORKTOP, TALL_UNIT, UNIT_PIECE_MIN, WORKTOP_FRAME, WORKTOP_SLAB } from '../constants.ts'
import { UNIT_TYPES, defaultHeight, resolvedBase, resolvedHeight, type ItemContext } from '../sections/items.ts'
import { rotationTooLarge } from '../sections/text.ts'

type Vec = [number, number]
// OFP's default worktop top and thickness (m).
const WORKTOP_TOP = 0.9
const WORKTOP_THICKNESS = 0.03
const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: Json | undefined): v is Vec => Array.isArray(v) && v.length === 2 && v.every(isNumber)

// An OFP item as the fitting reads it: its place in the items list, the SimpleDraw type
// it is drawn as, and whether it is another tool's (only those are fitted).
export interface FitItem { index: number, el: JsonObject, sdType: string | undefined, foreign: boolean, attached: boolean }

// What the fitting decides. Indexes are places in the items list.
export interface Fitting {
  // Each dining chair drawn as one of a table's chairs, by the table it is at.
  chairAt: Map<number, number>
  // Each table's chairs, per end and per side, in SimpleDraw's terms.
  tableChairs: Map<number, { perEnd: number, perSide: number }>
  // Each kitchen unit drawn as parts, by the OFP items the parts are drawn from: kitchen
  // cabinets beside what stands in it, wall cabinets above.
  pieces: Map<number, JsonObject[]>
  // The items drawn from the floor up to their top.
  toFloor: Set<number>
  // Each appliance or sink standing in a unit that is split round it, moved and sized to be
  // as deep as the unit and in line with its back and front: its new position and size.
  flush: Map<number, JsonObject>
  // Each oven in a cabinet taller than it (a housing), drawn in front of the cabinet, which
  // is left whole.
  inFront: Set<number>
}

// The SimpleDraw types that stand in a run of kitchen units in place of a unit.
const STANDS_IN_UNIT = new Set(['oven', 'dishwasher', 'washingMachine', 'tumbleDryer', 'fridgeFreezer', 'kitchenSink'])
// The SimpleDraw types that read no height off the floor, so stand on it (`sink` is the
// bathroom basin; an oven draws the same with `base` as without).
const ON_FLOOR = new Set(['sink', 'kitchenSink', 'oven'])

// ---- Frames ------------------------------------------------------------------------------

// An item's frame: its centre, its width axis, its back direction (12 o'clock at rotation
// 0), its width and its depth.
interface Frame { c: Vec, u: Vec, b: Vec, w: number, d: number, rotation: number }

const rotationOf = (o: JsonObject): number => (isNumber(o.rotation) && !rotationTooLarge(o.rotation) ? o.rotation : 0)

function frameOf (o: JsonObject): Frame | undefined {
  if (!isPoint(o.position) || !isNumber(o.width) || !isNumber(o.depth) || o.width <= 0 || o.depth <= 0) return undefined
  const r = rotationOf(o)
  return { c: o.position, u: [cosDeg(r), -sinDeg(r)], b: [sinDeg(r), cosDeg(r)], w: o.width, d: o.depth, rotation: r }
}

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]]
const local = (f: Frame, p: Vec): Vec => [dot(sub(p, f.c), f.u), dot(sub(p, f.c), f.b)]
const world = (f: Frame, x: number, y: number): Vec => [f.c[0] + f.u[0] * x + f.b[0] * y, f.c[1] + f.u[1] * x + f.b[1] * y]
const cornersOf = (f: Frame): Vec[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => world(f, sx * f.w / 2, sy * f.d / 2))

// The box `g`'s corners make in `f`'s frame: x0, x1, y0, y1.
function boxIn (f: Frame, g: Frame): [number, number, number, number] {
  const ps = cornersOf(g).map(p => local(f, p))
  return [Math.min(...ps.map(p => p[0])), Math.max(...ps.map(p => p[0])), Math.min(...ps.map(p => p[1])), Math.max(...ps.map(p => p[1]))]
}

// Whether `g`'s footprint lies within `f`'s, to FITTED_TOLERANCE.
function within (f: Frame, g: Frame): boolean {
  const [x0, x1, y0, y1] = boxIn(f, g)
  const tol = FITTED_TOLERANCE + LENGTH_EPSILON
  return x0 >= -f.w / 2 - tol && x1 <= f.w / 2 + tol && y0 >= -f.d / 2 - tol && y1 <= f.d / 2 + tol
}

// Whether two frames' sides run the same ways, a quarter turn being no turn.
function aligned (f: Frame, g: Frame): boolean {
  const diff = mod360(g.rotation - f.rotation) % 90
  return Math.min(diff, 90 - diff) <= WORKTOP_FRAME + 1e-9
}

// ---- Heights ------------------------------------------------------------------------------

// An item's top above the floor, in OFP's terms: its elevation and its height, or the
// height SimpleDraw gives its type when it states none (a unit's less its worktop slab).
function topOf (o: JsonObject, sdType: string, ctx: ItemContext): number | undefined {
  const elevation = isNumber(o.elevation) ? o.elevation : 0
  if (isNumber(o.height)) return elevation + o.height
  const d = defaultHeight(sdType, ctx)
  return d === undefined ? undefined : elevation + d - (UNIT_TYPES.has(sdType) ? WORKTOP_SLAB : 0)
}

// The item drawn from the floor up to its top: no elevation, and a height to its top in
// OFP's terms (a unit's without its worktop slab, which the rebuild puts back). Unchanged
// where its top is not known.
export function standOnFloor (o: JsonObject, sdType: string, ctx: ItemContext): JsonObject {
  const top = topOf(o, sdType, ctx)
  if (top === undefined) return o
  const out: JsonObject = { ...o, height: roundLength(top) }
  delete out.elevation
  return out
}

// A kitchen sink set into a worktop: its top (elevation and height) lies within the
// thickness of a worktop on its level whose outline holds its centre, from the worktop's
// underside (an undermounted sink) to its top, to SINK_IN_WORKTOP. OFP 0.0.1 does not say
// what a kitchen sink's height measures; such a sink is a bowl in the worktop, so it is
// drawn as a sink unit standing on the floor under that worktop: its top, slab included,
// is the worktop's top. Undefined for any other item.
export function setIntoWorktop (o: JsonObject, worktops: readonly JsonObject[]): JsonObject | undefined {
  if (!isPoint(o.position) || !isNumber(o.height)) return undefined
  const top = (isNumber(o.elevation) ? o.elevation : 0) + o.height
  const [x, y] = o.position
  const holds = (w: JsonObject): boolean => {
    const ring = isJsonObject(w.polygon) && Array.isArray(w.polygon.outer) ? w.polygon.outer.filter(isPoint) : []
    let inside = false
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
    })
    return inside
  }
  const tol = SINK_IN_WORKTOP + LENGTH_EPSILON
  const w = worktops.find(w => {
    const wTop = isNumber(w.elevation) ? w.elevation : WORKTOP_TOP
    const thickness = isNumber(w.thickness) ? w.thickness : WORKTOP_THICKNESS
    return w.level === o.level && top >= wTop - thickness - tol && top <= wTop + tol && holds(w)
  })
  if (w === undefined) return undefined
  const out: JsonObject = { ...o, height: roundLength((isNumber(w.elevation) ? w.elevation : WORKTOP_TOP) - WORKTOP_SLAB) }
  delete out.elevation
  return out
}

// Whether an item stands off the floor.
const raised = (o: JsonObject): boolean => isNumber(o.elevation) && o.elevation > LENGTH_EPSILON

// ---- The fitting ---------------------------------------------------------------------------

// What the fitting decides for the items of a file. `rebuilt` gives the SimpleDraw item an
// OFP item is drawn as, for the heights SimpleDraw draws it at.
export function fitItems (items: readonly FitItem[], ctx: ItemContext, rebuilt: (o: JsonObject, sdType: string) => JsonObject): Fitting {
  const out: Fitting = { chairAt: new Map(), tableChairs: new Map(), pieces: new Map(), toFloor: new Set(), flush: new Map(), inFront: new Set() }
  const framed = items.map(it => ({ ...it, f: frameOf(it.el) }))
  const mine = framed.filter(it => it.foreign && it.f !== undefined)

  // Appliances and sinks standing in a kitchen unit: each in the first unit that holds it.
  const hosts = mine.filter(it => it.sdType === 'kitchenCabinet' && !it.attached)
  const standing = new Map<number, typeof mine>()
  for (const a of mine) {
    if (a.sdType === undefined || !STANDS_IN_UNIT.has(a.sdType)) continue
    const host = hosts.find(h => h !== a && within(h.f!, a.f!))
    if (host === undefined) continue
    standing.set(host.index, [...(standing.get(host.index) ?? []), a])
    if (raised(a.el)) out.toFloor.add(a.index)
  }
  for (const it of mine) if (it.sdType !== undefined && ON_FLOOR.has(it.sdType) && raised(it.el)) out.toFloor.add(it.index)

  for (const h of hosts) {
    const all = standing.get(h.index)
    if (all === undefined) continue
    const f = h.f!
    // The unit's top as SimpleDraw draws it: standing on the floor, its worktop slab on top.
    // What stands in it is measured the same way (drawnTop).
    const unitHeight = topOf({ ...h.el, elevation: 0 }, 'kitchenCabinet', ctx)
    const hostTop = unitHeight === undefined ? undefined : unitHeight + WORKTOP_SLAB
    // An oven in a tall unit (over TALL_UNIT) is a housing: the unit stays whole, and the oven
    // stands in front of it, OVEN_INSET narrower each side and OVEN_PROUD forward of its front.
    const housed = (a: typeof all[number]): boolean => {
      if (a.sdType !== 'oven' || unitHeight === undefined || unitHeight <= TALL_UNIT + LENGTH_EPSILON) return false
      const top = drawnTop(a, ctx, rebuilt, out.toFloor)
      return top !== undefined && hostTop! > top + LENGTH_EPSILON
    }
    for (const a of all.filter(housed)) {
      const [x0, x1, y0, y1] = boxIn(f, a.f!)
      const at = world(f, (x0 + x1) / 2, -f.d / 2 - OVEN_PROUD + (y1 - y0) / 2)
      const turned = aligned(f, a.f!) && Math.abs(dot(a.f!.u, f.u)) < 0.5
      out.flush.set(a.index, { position: [roundLength(at[0]), roundLength(at[1])], [turned ? 'depth' : 'width']: roundLength(x1 - x0 - 2 * OVEN_INSET) })
      out.inFront.add(a.index)
    }
    const inIt = all.filter(a => !out.inFront.has(a.index))
    if (inIt.length === 0) continue
    // The spans along the unit's width that what stands in it takes, merged where they meet.
    const spans = inIt.map(a => {
      const [x0, x1] = boxIn(f, a.f!)
      return { x0: Math.max(x0, -f.w / 2), x1: Math.min(x1, f.w / 2), top: drawnTop(a, ctx, rebuilt, out.toFloor) }
    }).sort((p, q) => p.x0 - q.x0)
    const merged: { x0: number, x1: number, top: number | undefined }[] = []
    for (const s of spans) {
      const last = merged[merged.length - 1]
      if (last !== undefined && s.x0 <= last.x1 + LENGTH_EPSILON) {
        last.x1 = Math.max(last.x1, s.x1)
        last.top = last.top === undefined || s.top === undefined ? undefined : Math.max(last.top, s.top)
      } else merged.push({ ...s })
    }
    const beside: JsonObject[] = []
    const above: JsonObject[] = []
    const piece = (x0: number, x1: number, extra: JsonObject): JsonObject => {
      const at = world(f, (x0 + x1) / 2, 0)
      const p: JsonObject = { ...h.el, position: [roundLength(at[0]), roundLength(at[1])], width: roundLength(x1 - x0), ...extra }
      delete p.host
      delete p.derived
      return p
    }
    let from = -f.w / 2
    for (const s of [...merged, { x0: f.w / 2, x1: f.w / 2, top: undefined }]) {
      if (s.x0 - from >= UNIT_PIECE_MIN - LENGTH_EPSILON) beside.push(piece(from, s.x0, {}))
      from = Math.max(from, s.x1)
      if (s.x1 - s.x0 < UNIT_PIECE_MIN - LENGTH_EPSILON || s.top === undefined || hostTop === undefined) continue
      // What is left of the unit above what stands in it is a wall cabinet.
      if (hostTop - s.top >= UNIT_PIECE_MIN - LENGTH_EPSILON) {
        const p = piece(s.x0, s.x1, { type: 'wallCabinet', elevation: roundLength(s.top), height: roundLength(hostTop - s.top) })
        delete p.vendor
        delete p.catalogId
        above.push(p)
      }
    }
    // A unit what stands in it covers whole, with nothing above, is left as it is.
    if (beside.length + above.length === 0) continue
    out.pieces.set(h.index, [...beside, ...above])
    // What stands in it is made as deep as the unit, in line with its back and front, so
    // the row is flush: its size across the unit becomes the unit's depth.
    for (const a of inIt) {
      const [x0, x1] = boxIn(f, a.f!)
      const at = world(f, (x0 + x1) / 2, 0)
      const across = aligned(f, a.f!) && Math.abs(dot(a.f!.u, f.u)) < 0.5 ? 'width' : 'depth'
      out.flush.set(a.index, { position: [roundLength(at[0]), roundLength(at[1])], [across]: f.d })
    }
  }

  // Dining chairs at a table's edges, when the table's two ends have as many chairs as
  // each other and so do its two sides: SimpleDraw draws the same number at both.
  const tables = mine.filter(it => it.sdType === 'table')
  const chairs = mine.filter(it => it.el.type === 'diningChair' && !it.attached)
  const atEdge = new Map<number, { table: number, edge: number }>()
  for (const ch of chairs) {
    let best: { table: number, edge: number, gap: number } | undefined
    for (const t of tables) {
      const found = edgeOf(t.f!, ch.f!)
      if (found !== undefined && (best === undefined || Math.abs(found.gap) < Math.abs(best.gap))) best = { table: t.index, ...found }
    }
    if (best !== undefined) atEdge.set(ch.index, best)
  }
  for (const t of tables) {
    const counts = [0, 0, 0, 0]
    for (const [, at] of atEdge) if (at.table === t.index) counts[at.edge]++
    const [back, front, right, left] = counts
    if (back + front + right + left === 0 || back !== front || right !== left) continue
    // SimpleDraw's ends are the two edges as long as its width; its sides, those as long
    // as its length, which is OFP's depth.
    out.tableChairs.set(t.index, { perEnd: back, perSide: right })
    for (const [chair, at] of atEdge) if (at.table === t.index) out.chairAt.set(chair, t.index)
  }
  return out
}

// The top SimpleDraw draws an item standing in a unit at: from the floor where the item
// is drawn standing on it.
function drawnTop (a: { index: number, el: JsonObject, sdType: string | undefined }, ctx: ItemContext, rebuilt: (o: JsonObject, sdType: string) => JsonObject, toFloor: ReadonlySet<number>): number | undefined {
  const o = toFloor.has(a.index) ? standOnFloor(a.el, a.sdType!, ctx) : a.el
  const sd = rebuilt(o, a.sdType!)
  const h = resolvedHeight(sd, ctx)
  return h === undefined ? undefined : resolvedBase(sd, ctx) + h
}

// The edge of a table a chair is at, if any: 0 back, 1 front, 2 right, 3 left, with how
// far the middle of the chair's front edge is out from it (negative when under the
// table). The chair's front faces the edge to within CHAIR_FACING, its centre is outside
// the table and in line with the edge, and its front is no further out than CHAIR_REACH.
function edgeOf (t: Frame, ch: Frame): { edge: number, gap: number } | undefined {
  const front: Vec = [-ch.b[0], -ch.b[1]]
  const frontMid = world(ch, 0, -ch.d / 2)
  const edges: { n: Vec, along: Vec, half: number, out: number }[] = [
    { n: t.b, along: t.u, half: t.w / 2, out: t.d / 2 },
    { n: [-t.b[0], -t.b[1]], along: t.u, half: t.w / 2, out: t.d / 2 },
    { n: t.u, along: t.b, half: t.d / 2, out: t.w / 2 },
    { n: [-t.u[0], -t.u[1]], along: t.b, half: t.d / 2, out: t.w / 2 }
  ]
  for (let edge = 0; edge < edges.length; edge++) {
    const e = edges[edge]
    if (-dot(front, e.n) < cosDeg(CHAIR_FACING) - 1e-12) continue
    if (Math.abs(dot(sub(ch.c, t.c), e.along)) > e.half + LENGTH_EPSILON) continue
    const gap = dot(sub(frontMid, t.c), e.n) - e.out
    if (gap <= -ch.d / 2 + LENGTH_EPSILON || gap > CHAIR_REACH + LENGTH_EPSILON) continue
    return { edge, gap }
  }
  return undefined
}

// The doors a unit or wardrobe from another tool is drawn with: one for about each
// DOOR_WIDTH of its width, or none for a unit whose front faces another unit. Undefined
// for a type whose doors are left as the tool places them.
export function doorsOf (o: JsonObject, sdType: string, units: readonly JsonObject[]): number | undefined {
  if (sdType !== 'kitchenCabinet' && sdType !== 'wallCabinet' && sdType !== 'wardrobe') return undefined
  const f = frameOf(o)
  if (f === undefined) return undefined
  if (sdType === 'kitchenCabinet' && units.some(u => u !== o && facedBy(f, u))) return 0
  return Math.max(1, Math.round(f.w / DOOR_WIDTH))
}

// Whether a unit's footprint stands across the whole of `f`'s front edge, touching it.
function facedBy (f: Frame, u: JsonObject): boolean {
  const g = frameOf(u)
  if (g === undefined || !aligned(f, g)) return false
  const [x0, x1, y0, y1] = boxIn(f, g)
  const tol = FITTED_TOLERANCE + LENGTH_EPSILON
  return Math.abs(y1 + f.d / 2) <= tol && y0 < -f.d / 2 && x0 <= -f.w / 2 + tol && x1 >= f.w / 2 - tol
}
