// Copied from SimpleDraw src/data/vector-items/definitions/furniture.ts, taken 2026-12-18. Changes:
// paint by role over role-pieces.ts, new parameters, run units centred (their fronts too), closed fronts
// of the other cabinets as single lines, cotBed, filingCabinet and
// kitchenIsland added, shelves and coffeeTable left out, the hob's ring layout moved to
// hob-rings.ts; see FORMAT-NOTES.md.

// The furniture and fixture types not built in `sofa.ts`: each a short body
// over the shared pieces (`role-pieces.ts`). The numbers are each type's fixed
// proportions.

import type { ItemDefinition, ParamDecl } from '../define.ts'
import { bool, choice, num } from '../define.ts'
import type { PathSegment, Primitive, RoleStroke, Vec } from '../format.ts'
import { transformPrimitive } from '../transform.ts'
import { RING_RADIUS, stovetopRings } from './hob-rings.ts'

// Exported here as SimpleDraw's file exports it.
export { stovetopRings }
import {
  DETAIL, DETAIL_INSIDE, HIDDEN, HIDDEN_CENTERED, HIDDEN_INSIDE, HINGES, MARK, MAX_COUNT, OUTLINE_CENTERED, OUTLINE_INSIDE,
  count, roleBox, roleCabinetDoors, roleDrawerFront, roleFurnitureDefinition, roleLine, roleRoundedBox,
  type FurnitureArgs, type FurnitureParams, type Hinge,
} from './role-pieces.ts'

type Params = FurnitureParams & Record<string, unknown>

const DOORS: ParamDecl = { name: 'doors', unit: 'count', default: 0 }
const DOOR_TYPES = ['hinged', 'sliding'] as const
const DOOR_TYPE: ParamDecl = { name: 'doorType', unit: 'choice', default: 'sliding', choices: DOOR_TYPES }
const DOOR_WIDTH: ParamDecl = { name: 'doorWidth', unit: 'm', default: 0 }
const HINGE: ParamDecl = { name: 'hinge', unit: 'choice', default: 'left', choices: HINGES }
const UNIT_TYPES = ['hinged door', 'drawers'] as const
/** Whether hinged doors stand open with their swings (SimpleDraw's look) or lie closed across the front. */
const DOORS_OPEN: ParamDecl = { name: 'doorsOpen', unit: 'flag', default: true }

const hingeOf = (p: Params): Hinge => choice(p.hinge, HINGES, 'left')
const hingedDoorType = (p: Params) => choice(p.doorType, DOOR_TYPES, 'sliding') === 'hinged'
const doorsOpen = (p: Params) => bool(p.doorsOpen, true)

/** How far a drawer is pulled out; at 0 it is closed. Never below 0. */
const drawerOpening = (fallback: number): ParamDecl => ({ name: 'drawerOpening', unit: 'm', default: fallback })
const openingOf = (p: Params, fallback: number) => Math.max(0, num(p.drawerOpening, fallback))

function define(type: string, width: number, length: number, own: readonly ParamDecl[],
                body: (a: FurnitureArgs, p: Params) => Primitive[], fallback: RoleStroke = OUTLINE_INSIDE): ItemDefinition<Params> {
  return roleFurnitureDefinition<Params>(type, { width, length }, own, body, fallback)
}

// --- Bathroom -------------------------------------------------------------

const BATH_INSET = 0.1
const BATH_RADIUS = 0.2
export const bath = define('bath', 0.8, 1.7, [], ({ x1, x2, y1, y2 }) => [
  ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2),
  ...roleRoundedBox(DETAIL_INSIDE, x1 + BATH_INSET, y1 - BATH_INSET, x2 - BATH_INSET, y2 + BATH_INSET, BATH_RADIUS),
])

// The drafting sign for a tray's falls: four lines along the diagonals with a
// gap at the center and at each corner.
const SHOWER_GAP = 0.3
const DRAIN_HALF = 0.05

/** The shower's four cross lines, centered on the quarter points of the two diagonals. */
function showerCross(w: number, l: number): [Vec, Vec][] {
  const half = (Math.hypot(w, l) / 2) * (1 - SHOWER_GAP) / 2
  const angle = Math.atan2(-l, w)
  const seg = (cx: number, cy: number, a: number): [Vec, Vec] => {
    const dx = half * Math.cos(a), dy = half * Math.sin(a)
    return [{ x: cx - dx, y: cy - dy }, { x: cx + dx, y: cy + dy }]
  }
  return [
    seg(w / 4, -l / 4, angle),
    seg(w / 4, l / 4, -angle),
    seg(-w / 4, -l / 4, -angle),
    seg(-w / 4, l / 4, angle),
  ]
}

/** Which sides of the tray have a glass screen; the back is the wall. */
export const SHOWER_SCREENS = ['none', 'front', 'frontAndLeft', 'frontAndRight', 'enclosed'] as const
/** How far in from the tray's edge a screen stands, at most a quarter of the tray. */
const SCREEN_INSET = 0.03

/** The screens: lines just inside the front and side edges, a side running to the back. */
function showerScreens(screens: typeof SHOWER_SCREENS[number], w: number, l: number, x1: number, x2: number, y1: number, y2: number): Primitive[] {
  if (screens === 'none') return []
  const i = Math.min(SCREEN_INSET, w / 4, l / 4)
  const left = screens === 'frontAndLeft' || screens === 'enclosed'
  const right = screens === 'frontAndRight' || screens === 'enclosed'
  const out = [roleLine(DETAIL, { x: left ? x1 + i : x1, y: y2 + i }, { x: right ? x2 - i : x2, y: y2 + i })]
  if (left) out.push(roleLine(DETAIL, { x: x1 + i, y: y2 + i }, { x: x1 + i, y: y1 }))
  if (right) out.push(roleLine(DETAIL, { x: x2 - i, y: y2 + i }, { x: x2 - i, y: y1 }))
  return out
}

export const shower = define('shower', 0.9, 0.9, [
  { name: 'screens', unit: 'choice', default: 'none', choices: SHOWER_SCREENS },
], ({ w, l, x1, x2, y1, y2 }, p) => [
  ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2),
  ...showerCross(w, l).map(([a, b]) => roleLine(MARK, a, b, true)),
  ...roleBox(DETAIL_INSIDE, -DRAIN_HALF, DRAIN_HALF, DRAIN_HALF, -DRAIN_HALF),
  ...showerScreens(choice(p.screens, SHOWER_SCREENS, 'none'), w, l, x1, x2, y1, y2),
])

const CISTERN_DEPTH = 0.15
const CISTERN_RADIUS = 0.02
const PAN_WIDTH_DIFF = 0.05

/**
 * The toilet pan, on the centerline of the old strips and ring: two sides at
 * `±sideX` from the cistern down to the half circle's center, then the half
 * circle of `radius` around the front.
 */
export function toiletPan(w: number, l: number, lw: number) {
  const panRadius = (w - PAN_WIDTH_DIFF) / 2
  return {
    sideX: panRadius - lw / 2,
    radius: panRadius - lw / 2,
    top: l / 2 - CISTERN_DEPTH,
    centerY: -l / 2 + panRadius,
  }
}

export const toilet = define('toilet', 0.4, 0.6, [], ({ w, l, lw, x1, x2, y1 }) => {
  const pan = toiletPan(w, l, lw)
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y1 - CISTERN_DEPTH, CISTERN_RADIUS),
    {
      kind: 'path', start: { x: -pan.sideX, y: pan.top }, closed: false,
      segments: [
        { kind: 'line', to: { x: -pan.sideX, y: pan.centerY } },
        { kind: 'arc', center: { x: 0, y: pan.centerY }, sweep: Math.PI },
        { kind: 'line', to: { x: pan.sideX, y: pan.top } },
      ],
      stroke: { role: 'outline' },
    },
  ]
})

const SINK_RADIUS = 0.15
const SINK_EDGE = 0.05
const SINK_BACK = 0.08

/**
 * A box with square back corners and rounded front corners, as a closed path
 * from the back-left corner, counterclockwise. The radius is capped where it
 * no longer fits.
 */
function halfRoundedBox(stroke: RoleStroke, x1: number, y1: number, x2: number, y2: number, radius: number): Primitive[] {
  const w = x2 - x1, h = y1 - y2
  if (!(w > 0) || !(h > 0)) return []
  const r = Math.max(0, Math.min(radius, w / 2, h))
  // A side or the front the corners use up entirely is left out, so the
  // outline has no zero-length edge.
  const sides = h - r > 1e-9, front = w - 2 * r > 1e-9
  const segments: PathSegment[] = [
    ...(sides ? [{ kind: 'line' as const, to: { x: x1, y: y2 + r } }] : []),
    { kind: 'arc', center: { x: x1 + r, y: y2 + r }, sweep: Math.PI / 2 },
    ...(front ? [{ kind: 'line' as const, to: { x: x2 - r, y: y2 } }] : []),
    { kind: 'arc', center: { x: x2 - r, y: y2 + r }, sweep: Math.PI / 2 },
    ...(sides ? [{ kind: 'line' as const, to: { x: x2, y: y1 } }] : []),
  ]
  return [{
    kind: 'path', start: { x: x1, y: y1 }, closed: true,
    segments,
    stroke,
  }]
}

export const sink = define('sink', 0.5, 0.3, [], ({ x1, x2, y1, y2 }) => [
  ...halfRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, SINK_RADIUS),
  ...halfRoundedBox(DETAIL_INSIDE, x1 + SINK_EDGE, y1 - SINK_BACK, x2 - SINK_EDGE, y2 + SINK_EDGE, SINK_RADIUS - SINK_EDGE),
])

// --- Bedroom and living -----------------------------------------------------

const BED_RADIUS = 0.05
const PILLOW_DEPTH = 0.3
const PILLOW_WIDTH = 0.6
const PILLOW_MARGIN = 0.05
const PILLOW_RADIUS = 0.05
const FOLDOVER_DEPTH = 0.2

export const bed = define('bed', 1.4, 2, [], ({ w, x1, x2, y1, y2 }) => {
  const foldoverTop = y1 - (PILLOW_DEPTH + 2 * PILLOW_MARGIN)
  const pillowTop = y1 - PILLOW_MARGIN
  const pillowBase = pillowTop - PILLOW_DEPTH
  const pillow = (cx: number) =>
    roleRoundedBox(DETAIL_INSIDE, cx - PILLOW_WIDTH / 2, pillowTop, cx + PILLOW_WIDTH / 2, pillowBase, PILLOW_RADIUS)
  const two = w > 2 * PILLOW_WIDTH + 3 * PILLOW_MARGIN
  return [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, BED_RADIUS),
    ...roleBox(DETAIL_INSIDE, x1, foldoverTop, x2, foldoverTop - FOLDOVER_DEPTH),
    ...(two ? [...pillow(-w / 4), ...pillow(w / 4)] : pillow(0)),
  ]
})

/** How far in from the cot's long sides its bars run, at most a quarter of its width. */
const COT_BARS_INSET = 0.05

/** A cot bed: a bed with no pillow, and its bars along both long sides. */
export const cotBed = define('cotBed', 0.7, 1.4, [], ({ w, l, x1, x2, y1, y2 }) => {
  const foldoverTop = y1 - (PILLOW_DEPTH + 2 * PILLOW_MARGIN)
  const out = [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, BED_RADIUS),
    ...roleBox(DETAIL_INSIDE, x1, foldoverTop, x2, foldoverTop - FOLDOVER_DEPTH),
  ]
  if (l >= w) {
    const i = Math.min(COT_BARS_INSET, w / 4)
    out.push(roleLine(DETAIL, { x: x1 + i, y: y2 + i }, { x: x1 + i, y: y1 - i }), roleLine(DETAIL, { x: x2 - i, y: y2 + i }, { x: x2 - i, y: y1 - i }))
  } else {
    const i = Math.min(COT_BARS_INSET, l / 4)
    out.push(roleLine(DETAIL, { x: x1 + i, y: y1 - i }, { x: x2 - i, y: y1 - i }), roleLine(DETAIL, { x: x1 + i, y: y2 + i }, { x: x2 - i, y: y2 + i }))
  }
  return out
})

const CABINET_THICKNESS = 0.03

/**
 * A carcass stroked inside, with doors or a drawer front across its front
 * `t` deep, closed: the whole rectangle as the outline, a line across where the
 * front meets the carcass, and a line at each edge in the front strip
 * (`edges`, where neighbouring doors meet or a front meets the carcass's
 * sides). Drawn as boxes, front and carcass would each stroke the shared edge
 * inside, side by side.
 */
function closedFront(x1: number, x2: number, y1: number, y2: number, t: number, edges: number[]): Primitive[] {
  const out = [...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2), roleLine(DETAIL, { x: x1, y: y2 + t }, { x: x2, y: y2 + t })]
  const seen: number[] = []
  for (const x of edges) {
    if (x <= x1 + 1e-9 || x >= x2 - 1e-9 || seen.some(e => Math.abs(e - x) < 1e-9)) continue
    seen.push(x)
    out.push(roleLine(DETAIL, { x, y: y2 }, { x, y: y2 + t }))
  }
  return out
}

/** The edges of `doors` closed doors `doorWidth` wide, evenly spaced from x1 to x2. */
function doorEdges(x1: number, x2: number, doors: number, doorWidth: number): number[] {
  const spacing = (x2 - x1) / doors
  const out: number[] = []
  for (let i = 0; i < doors; i++) {
    const center = x1 + spacing * (i + 0.5)
    out.push(center - doorWidth / 2, center + doorWidth / 2)
  }
  return out
}

/** A carcass and its doors: closed, as `closedFront`; open, the carcass and the leaves at their hinges. */
function doorUnit(x1: number, x2: number, y1: number, y2: number, d: { doors: number, doorWidth: number, hinged: boolean, hinge: Hinge }): Primitive[] {
  if (!(d.doors > 0)) return roleBox(OUTLINE_INSIDE, x1, y1, x2, y2)
  if (!d.hinged) return closedFront(x1, x2, y1, y2, CABINET_THICKNESS, doorEdges(x1, x2, d.doors, d.doorWidth))
  return [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2 + CABINET_THICKNESS),
    ...roleCabinetDoors(DETAIL_INSIDE, { x1, x2, y: y2, thickness: CABINET_THICKNESS, ...d }),
  ]
}

/** A carcass and one drawer front, `CABINET_THICKNESS` in from each side: closed, as `closedFront`; pulled out `opening`, the carcass, front and drawer. */
function drawerUnitFront(w: number, lw: number, x1: number, x2: number, y1: number, y2: number, opening: number): Primitive[] {
  if (!(opening > 0)) return closedFront(x1, x2, y1, y2, CABINET_THICKNESS, [x1 + CABINET_THICKNESS, x2 - CABINET_THICKNESS])
  return [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2 + CABINET_THICKNESS),
    ...roleDrawerFront(DETAIL_INSIDE, lw, x1, x2, y2, w - 2 * CABINET_THICKNESS, CABINET_THICKNESS, opening, w - 4 * CABINET_THICKNESS),
  ]
}

/** A side table or chest of drawers: the carcass and one drawer front. */
const drawerUnit = (type: string, width: number, length: number, opening: number) =>
  define(type, width, length, [drawerOpening(opening)], ({ w, lw, x1, x2, y1, y2 }, p) =>
    drawerUnitFront(w, lw, x1, x2, y1, y2, openingOf(p, opening)))

export const sideTable = drawerUnit('sideTable', 0.4, 0.4, 0.05)
export const drawers = drawerUnit('drawers', 1.2, 0.6, 0.1)

/** The handle across a filing cabinet's drawer front, as a fraction of its width. */
const FILING_HANDLE = 1 / 3

/** A filing cabinet: the chest of drawers' carcass and drawer front, closed by default, with a handle across the front panel. */
export const filingCabinet = define('filingCabinet', 0.47, 0.62, [drawerOpening(0)], ({ w, lw, x1, x2, y1, y2 }, p) => {
  const opening = openingOf(p, 0)
  const handleY = y2 - opening + CABINET_THICKNESS / 2
  return [
    ...drawerUnitFront(w, lw, x1, x2, y1, y2, opening),
    roleLine(DETAIL, { x: -w * FILING_HANDLE / 2, y: handleY }, { x: w * FILING_HANDLE / 2, y: handleY }),
  ]
})

export const wardrobe = define('wardrobe', 1.5, 0.65, [DOORS, DOOR_TYPE, DOORS_OPEN], ({ w, x1, x2, y1, y2 }, p) => {
  const doors = count(p.doors)
  return doorUnit(x1, x2, y1, y2, { doors, doorWidth: w / doors, hinged: hingedDoorType(p) && doorsOpen(p), hinge: 'left' })
})

export const sideboard = define('sideboard', 1.2, 0.5, [DOORS, DOOR_TYPE, DOOR_WIDTH, DOORS_OPEN], ({ x1, x2, y1, y2 }, p) =>
  doorUnit(x1, x2, y1, y2, { doors: count(p.doors), doorWidth: num(p.doorWidth, 0), hinged: hingedDoorType(p) && doorsOpen(p), hinge: 'left' }))

export const cupboard = define('cupboard', 1, 0.4, [DOORS, DOOR_TYPE, DOOR_WIDTH, HINGE, DOORS_OPEN], ({ x1, x2, y1, y2 }, p) =>
  doorUnit(x1, x2, y1, y2, { doors: count(p.doors), doorWidth: num(p.doorWidth, 0), hinged: hingedDoorType(p) && doorsOpen(p), hinge: hingeOf(p) }))

const CHAIR_WIDTH = 0.5
const SEAT_WIDTH = 0.4
const CHAIR_DISTANCE = 0.1
const CHAIR_MATERIAL = 0.05

/** One chair in its own frame, its back away from the table along +y, turned and placed. */
function chair(lw: number, x: number, y: number, rotation: number): Primitive[] {
  const pieces = [
    ...roleBox(OUTLINE_INSIDE, -CHAIR_WIDTH / 2, CHAIR_DISTANCE + CHAIR_MATERIAL / 2, CHAIR_WIDTH / 2, CHAIR_DISTANCE - CHAIR_MATERIAL / 2),
    ...roleBox(OUTLINE_INSIDE, -SEAT_WIDTH / 2, CHAIR_DISTANCE - CHAIR_MATERIAL / 2 + lw, SEAT_WIDTH / 2, -lw),
  ]
  return pieces.map(p => transformPrimitive(p, { rotation, translate: { x, y } }))
}

export const table = define('table', 0.9, 1.8, [
  { name: 'chairsPerEnd', unit: 'count', default: 0 },
  { name: 'chairsPerSide', unit: 'count', default: 0 },
], ({ w, l, lw, x1, x2, y1, y2 }, p) => {
  const out = [...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2)]
  const perEnd = count(p.chairsPerEnd)
  const perSide = count(p.chairsPerSide)
  for (let i = 0; i < perEnd; i++) {
    const x = x1 + (i + 0.75) * (w / (perEnd + 0.5))
    out.push(...chair(lw, x, y1, 0), ...chair(lw, x, y2, Math.PI))
  }
  for (let i = 0; i < perSide; i++) {
    const y = y1 - (i + 0.75) * (l / (perSide + 0.5))
    out.push(...chair(lw, x1, y, Math.PI / 2), ...chair(lw, x2, y, 3 * Math.PI / 2))
  }
  return out
})

/** A plain box: the appliances without a front. They stand in runs, so the outline is centred. */
const plainBox = (type: string, width: number, length: number) =>
  define(type, width, length, [], ({ x1, x2, y1, y2 }) => roleBox(OUTLINE_CENTERED, x1, y1, x2, y2), OUTLINE_CENTERED)

// --- Kitchen and utility ------------------------------------------------------

const UNIT_THICKNESS = 0.02

/** A wall cabinet's swing: hidden like the rest of it. */
const HIDDEN_SWING: RoleStroke = { role: 'hidden', weight: 'fine', side: 'inside' }

export const wallCabinet = define('wallCabinet', 0.6, 0.3, [DOORS, HINGE, DOORS_OPEN], ({ w, x1, x2, y1, y2 }, p) => {
  const doors = count(p.doors)
  return [
    ...roleBox(HIDDEN_CENTERED, x1, y1, x2, y2 + UNIT_THICKNESS),
    ...roleCabinetDoors(HIDDEN, {
      x1, x2, y: y2, doors, doorWidth: w / doors, thickness: UNIT_THICKNESS, hinged: doorsOpen(p), hinge: hingeOf(p),
    }, HIDDEN_SWING),
  ]
}, HIDDEN_CENTERED)

const KITCHEN_DRAWER_OPENING = 0.1
const KITCHEN_DRAWER_INSET = 0.08

export const kitchenCabinet = define('kitchenCabinet', 0.6, 0.6, [
  DOORS, { name: 'unitType', unit: 'choice', default: 'drawers', choices: UNIT_TYPES }, HINGE, DOORS_OPEN,
  drawerOpening(KITCHEN_DRAWER_OPENING),
], ({ w, lw, x1, x2, y1, y2 }, p) => {
  const doors = count(p.doors)
  const front = choice(p.unitType, UNIT_TYPES, 'drawers') === 'hinged door'
    ? roleCabinetDoors(DETAIL, {
      x1, x2, y: y2, doors, doorWidth: w / doors, thickness: UNIT_THICKNESS, hinged: doorsOpen(p), hinge: hingeOf(p),
    })
    : roleDrawerFront(DETAIL, lw, x1, x2, y2, w, UNIT_THICKNESS, openingOf(p, KITCHEN_DRAWER_OPENING), w - KITCHEN_DRAWER_INSET)
  return [...roleBox(OUTLINE_CENTERED, x1, y1, x2, y2 + UNIT_THICKNESS), ...front]
}, OUTLINE_CENTERED)

/**
 * A kitchen island: a kitchen unit with doors on both long sides, closed, and
 * `doors` along each. Its outline is centred, as a run unit's. Deeper than it
 * is wide, it is drawn as wide and turned a quarter, so the doors stay on the
 * long sides.
 */
export const kitchenIsland = define('kitchenIsland', 1.2, 0.9, [DOORS], ({ w, l }, p) => {
  const doors = count(p.doors)
  const long = Math.max(w, l), short = Math.min(w, l)
  const x1 = -long / 2, x2 = long / 2, y1 = short / 2, y2 = -short / 2
  const side = (y: number) => roleCabinetDoors(DETAIL, {
    x1, x2, y, doors, doorWidth: long / doors, thickness: UNIT_THICKNESS, hinged: false, hinge: 'left',
  })
  const out = [
    ...roleBox(OUTLINE_CENTERED, x1, y1 - UNIT_THICKNESS, x2, y2 + UNIT_THICKNESS),
    ...side(y2),
    ...side(y1 - UNIT_THICKNESS),
  ]
  return l > w ? out.map(q => transformPrimitive(q, { rotation: Math.PI / 2 })) : out
}, OUTLINE_CENTERED)

const BOWL_EDGE = 0.05
const BOWL_RADIUS = 0.05
const GROOVE_GAP = 0.1

/** How many drainer grooves a sink of depth `l` has room for; at most MAX_COUNT are drawn. */
export function kitchenSinkGrooves(l: number): number {
  return Math.floor((l - UNIT_THICKNESS) / GROOVE_GAP)
}

export const kitchenSink = define('kitchenSink', 0.8, 0.6, [DOORS, HINGE, DOORS_OPEN], ({ w, l, x1, x2, y1, y2 }, p) => {
  const doors = count(p.doors)
  // The bowl fills the left half; the drainer's grooves run across the right.
  const middle = (x1 + x2) / 2
  // With no doors in front, the carcass runs to the front, where its neighbours' fronts are.
  const front = doors > 0 ? y2 + UNIT_THICKNESS : y2
  const out = [
    ...roleBox(OUTLINE_CENTERED, x1, y1, x2, front),
    ...roleRoundedBox(DETAIL_INSIDE, x1 + BOWL_EDGE, y1 - BOWL_EDGE, middle, y2 + UNIT_THICKNESS + BOWL_EDGE, BOWL_RADIUS),
    ...roleCabinetDoors(DETAIL, {
      x1, x2, y: y2, doors, doorWidth: w / doors, thickness: UNIT_THICKNESS, hinged: doorsOpen(p), hinge: hingeOf(p),
    }),
  ]
  const grooves = Math.min(MAX_COUNT, kitchenSinkGrooves(l))
  for (let i = 0; i < grooves; i++) {
    const y = y1 - (i + 1) * GROOVE_GAP
    out.push(roleLine(DETAIL, { x: middle + BOWL_EDGE, y }, { x: x2 - BOWL_EDGE, y }))
  }
  return out
}, OUTLINE_CENTERED)

const STOVE_RADIUS = 0.05

export const stovetop = define('stovetop', 0.6, 0.6, [{ name: 'rings', unit: 'count', default: 0 }],
  ({ w, l, x1, x2, y1, y2 }, p) => [
    ...roleRoundedBox(OUTLINE_CENTERED, x1, y1, x2, y2, STOVE_RADIUS),
    ...stovetopRings(w, l, num(p.rings, 0)).map((center): Primitive =>
      ({ kind: 'circle', center, radius: RING_RADIUS, fill: { role: 'ink' } })),
  ], OUTLINE_CENTERED)

const CHIMNEY = 0.3

export const extractorHood = define('extractorHood', 0.8, 0.6, [], ({ x1, x2, y1, y2 }) => [
  ...roleBox(HIDDEN_INSIDE, x1, y1, x2, y2),
  ...roleBox(HIDDEN_INSIDE, -CHIMNEY / 2, y1, CHIMNEY / 2, y1 - CHIMNEY),
  roleLine(HIDDEN, { x: x1, y: y2 }, { x: -CHIMNEY / 2, y: y1 - CHIMNEY }),
  roleLine(HIDDEN, { x: CHIMNEY / 2, y: y1 - CHIMNEY }, { x: x2, y: y2 }),
], HIDDEN_INSIDE)

const FRIDGE_DOOR = 0.1

export const fridgeFreezer = define('fridgeFreezer', 1, 0.6, [DOORS, DOOR_WIDTH, HINGE, DOORS_OPEN], ({ w, x1, x2, y1, y2 }, p) => {
  const out = [...roleBox(OUTLINE_CENTERED, x1, y1, x2, y2 + FRIDGE_DOOR)]
  // One door over the full width; any other count is the split pair, the left
  // door `doorWidth` wide when hinged left.
  const door = (dx1: number, dx2: number, doorWidth: number, hinge: Hinge) => roleCabinetDoors(DETAIL, {
    x1: dx1, x2: dx2, y: y2, doors: 1, doorWidth, thickness: FRIDGE_DOOR, hinged: doorsOpen(p), hinge,
  })
  if (num(p.doors, 0) === 1) {
    out.push(...door(x1, x2, w, hingeOf(p)))
  } else {
    const doorWidth = num(p.doorWidth, 0)
    const left = hingeOf(p) === 'left' ? doorWidth : w - doorWidth
    const right = w - left
    out.push(...door(x1, x1 + left, left, 'left'), ...door(x2 - right, x2, right, 'right'))
  }
  return out
}, OUTLINE_CENTERED)

export const oven = plainBox('oven', 0.6, 0.6)
export const dishwasher = plainBox('dishwasher', 0.6, 0.6)
export const washingMachine = plainBox('washingMachine', 0.6, 0.6)
export const tumbleDryer = plainBox('tumbleDryer', 0.6, 0.6)

export const FURNITURE_DEFINITIONS: readonly ItemDefinition<Params>[] = [
  shower, bath, toilet, sink, bed, sideTable, wardrobe, table, sideboard, drawers,
  cupboard, kitchenCabinet, wallCabinet, kitchenSink, oven, fridgeFreezer, dishwasher, stovetop,
  extractorHood, washingMachine, tumbleDryer, cotBed, filingCabinet, kitchenIsland,
]
