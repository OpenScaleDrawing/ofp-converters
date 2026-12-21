// The role form of SimpleDraw src/data/vector-items/definitions/furniture-pieces.ts, taken 2026-12-18.
// A new file beside SimpleDraw's, not a copy of it: every piece that took a
// pen width or a colour takes a role stroke instead, and the wrapper reads its
// pen from the host's line width. The paint-free helpers are identical copies.
// See FORMAT-NOTES.md.

// The furniture and fixture types: one wrapper and the pieces their bodies are
// built from.
//
// A body draws its type in the item frame: x from -width/2 to width/2, the back
// (at the wall) at y = length/2 and the front at y = -length/2. The wrapper
// resolves the size and the pen, then appends the appliance display.
//
// Closed outlines are drawn at their measured edge; each piece says which
// side of it the ink sits on. Open strokes are centered. Every fixed
// proportion is a constant of its type, not a parameter.

import type { Drawn, ItemDefinition, ParamDecl } from '../define.ts'
import { LINE_WIDTH_INPUTS, atLeast, choice, nominalLineWidth, num, polygon, str } from '../define.ts'
import type { Primitive, RoleStroke, TextPrimitive, Vec } from '../format.ts'
import { fitTextEm } from '../label-em.ts'
import { transformPrimitives } from '../transform.ts'
import { ROLE_APPLIANCE_ICONS } from './role-icons.ts'

const MIN_SIZE = 1e-4

// --- The strokes the furniture definitions use --------------------------------

/** An object's outline, the ink inside it: SimpleDraw's convention. */
export const OUTLINE_INSIDE: RoleStroke = { role: 'outline', side: 'inside' }
/** An outline centred on its edge: units that stand in runs, so neighbours' edges coincide. */
export const OUTLINE_CENTERED: RoleStroke = { role: 'outline', side: 'centered' }
/** A detail inside the object, closed and stroked inside. */
export const DETAIL_INSIDE: RoleStroke = { role: 'detail', side: 'inside' }
/** A detail line. */
export const DETAIL: RoleStroke = { role: 'detail' }
/** A hidden (above the cut) outline or detail, stroked inside. */
export const HIDDEN_INSIDE: RoleStroke = { role: 'hidden', side: 'inside' }
/** A hidden outline centred on its edge, for a wall-mounted run unit. */
export const HIDDEN_CENTERED: RoleStroke = { role: 'hidden', side: 'centered' }
/** A hidden line. */
export const HIDDEN: RoleStroke = { role: 'hidden' }
/** A drafting mark. */
export const MARK: RoleStroke = { role: 'mark' }
/** A door's swing: a drafting mark at the fine pen, inside its radius. */
export const SWING: RoleStroke = { role: 'mark', weight: 'fine', side: 'inside' }

// --- Paint-free helpers: identical to SimpleDraw's furniture-pieces.ts --------

/** Beyond this a count draws a solid block at any zoom; the cap keeps a huge value from stalling the draw. */
export const MAX_COUNT = 1000

/** A count as today's loops read it: a non-finite value is 0, a huge one is capped. */
export function count(v: unknown): number {
  return Math.min(MAX_COUNT, num(v, 0))
}

const APPLIANCE_DISPLAYS = ['none', 'text', 'icon'] as const
export const HINGES = ['left', 'right'] as const
export type Hinge = typeof HINGES[number]

interface Swing { center: Vec, radius: number, start: number }

interface DoorSet {
  x1: number, x2: number, y: number, doors: number, doorWidth: number, thickness: number,
  hinged: boolean, hinge: Hinge
}

function hinges(d: DoorSet) {
  const left = d.hinged && (d.doors >= 2 || (d.doors === 1 && d.hinge === 'left'))
  const right = d.hinged && (d.doors >= 2 || (d.doors === 1 && d.hinge === 'right'))
  return { left, right, spacing: (d.x2 - d.x1) / d.doors }
}

/**
 * The swing arcs of a set of cabinet doors: a quarter circle of the door's
 * width about the hinge, from the open leaf to the closed one.
 */
export function cabinetSwings(d: DoorSet): Swing[] {
  if (!(d.doors > 0) || !(d.doorWidth > 0)) return []
  const h = hinges(d)
  const y = d.y + d.thickness
  const out: Swing[] = []
  if (h.left) out.push({ center: { x: d.x1 + (h.spacing - d.doorWidth) / 2, y }, radius: d.doorWidth, start: 3 * Math.PI / 2 })
  if (h.right) out.push({ center: { x: d.x2 - (h.spacing - d.doorWidth) / 2, y }, radius: d.doorWidth, start: Math.PI })
  return out
}

// --- Role forms of the pieces that took a pen or a colour -----------------------

/** What a body draws with. `lw` is the host's nominal line width. */
export interface FurnitureArgs {
  w: number
  l: number
  lw: number
  x1: number
  x2: number
  /** The back. */
  y1: number
  /** The front. */
  y2: number
}

type FurnitureBody<P> = (a: FurnitureArgs, p: P) => Primitive[] | Drawn

export interface FurnitureParams {
  width: number
  length: number
  applianceId: string
  text: string
}

/**
 * A closed box, from its back-left to its front-right corner, as the old
 * builders' `createBox` takes them. Nothing for a box of no width or depth.
 */
export function roleBox(stroke: RoleStroke, x1: number, y1: number, x2: number, y2: number): Primitive[] {
  if (!(x2 - x1 > 0) || !(y1 - y2 > 0)) return []
  return [polygon({
    points: [{ x: x1, y: y2 }, { x: x2, y: y2 }, { x: x2, y: y1 }, { x: x1, y: y1 }],
    stroke,
  })]
}

/** A rounded box; the radius is capped at half its shorter side. */
export function roleRoundedBox(stroke: RoleStroke, x1: number, y1: number, x2: number, y2: number, radius: number): Primitive[] {
  const w = x2 - x1, h = y1 - y2
  if (!(w > 0) || !(h > 0)) return []
  return [{
    kind: 'roundedRect', x0: x1, y0: y2, x1: x2, y1,
    radius: Math.max(0, Math.min(radius, w / 2, h / 2)), stroke,
  }]
}

/** A line; a stroke with a side is drawn centered all the same. */
export function roleLine(stroke: RoleStroke, from: Vec, to: Vec, drawingOnly = false): Primitive {
  return { kind: 'line', from, to, stroke, ...(drawingOnly ? { drawingOnly: true } : {}) }
}

/**
 * Cabinet doors across the front from x1 to x2: each a closed leaf, or an open
 * leaf at a hinge, with its swing. A hinge is at both ends for two doors or
 * more, and at the `hinge` end for one. Leaves take `leaf`; swings `swing`.
 */
export function roleCabinetDoors(leaf: RoleStroke, d: DoorSet, swing: RoleStroke = SWING): Primitive[] {
  if (!(d.doors > 0)) return []
  const h = hinges(d)
  const t = d.thickness
  const out: Primitive[] = []
  // The old loop, fractional counts included.
  for (let i = 0; i < d.doors; i++) {
    const center = d.x1 + h.spacing * (i + 0.5)
    const dx1 = center - d.doorWidth / 2
    const dx2 = center + d.doorWidth / 2
    if (i === 0 && h.left) out.push(...roleBox(leaf, dx1, d.y + t, dx1 + t, d.y - d.doorWidth + t))
    else if (i === d.doors - 1 && h.right) out.push(...roleBox(leaf, dx2 - t, d.y + t, dx2, d.y - d.doorWidth + t))
    else out.push(...roleBox(leaf, dx1, d.y + t, dx2, d.y))
  }
  for (const s of cabinetSwings(d)) {
    out.push({
      kind: 'arc', center: s.center, radius: s.radius, start: s.start, sweep: Math.PI / 2,
      stroke: swing, drawingOnly: true,
    })
  }
  return out
}

/**
 * A drawer front: the front panel, pulled out by `opening`, and the drawer
 * behind it, whose depth follows the pen. Closed (`opening` 0 or less) it is
 * the front panel only: the drawer box would be a sliver across the front.
 */
export function roleDrawerFront(stroke: RoleStroke, lw: number, x1: number, x2: number, y: number,
                                frontWidth: number, thickness: number, opening: number, innerWidth: number): Primitive[] {
  const side = ((x2 - x1) - frontWidth) / 2
  const side2 = ((x2 - x1) - innerWidth) / 2
  return [
    ...roleBox(stroke, x1 + side, y - opening + thickness, x2 - side, y - opening),
    ...(opening > 0 ? roleBox(stroke, x1 + side2, y + thickness + lw, x2 - side2, y - opening + thickness - lw) : []),
  ]
}

// The appliance letter and icon sit in a square this fraction of the item's
// shorter side, centered.
const DISPLAY_FRACTION = 1 / 1.5

/** The letter or icon an appliance shows, from `applianceId`: the letter a `label`, the icon's lines `mark` and its solids `ink`. */
export function roleApplianceDisplay(type: string, applianceId: string, text: string, w: number, l: number): Primitive[] {
  const side = Math.min(w, l) * DISPLAY_FRACTION
  if (applianceId === 'text') {
    if (text === '') return []
    const label: TextPrimitive = {
      kind: 'text', text, at: { x: 0, y: 0 }, height: fitTextEm(text, side), fitWidth: side,
      align: 'center', role: 'label', drawingOnly: true,
    }
    return [label]
  }
  if (applianceId === 'icon') {
    const icon = ROLE_APPLIANCE_ICONS[type]
    if (!icon) return []
    return transformPrimitives(icon({ stroke: 'mark', fill: 'ink' }), { scale: side }).map(p => ({ ...p, part: 'icon', drawingOnly: true as const }))
  }
  return []
}

/**
 * A furniture definition: `width` and `length`, the type's own parameters,
 * and the appliance display, drawn after the body. The pen is the host's
 * nominal line width (`env.nominalLineWidth`). A body that draws nothing
 * draws its box, stroked `fallback`.
 */
export function roleFurnitureDefinition<P extends object>(
  type: string, size: { width: number, length: number }, own: readonly ParamDecl[], body: FurnitureBody<P & FurnitureParams>,
  fallback: RoleStroke = OUTLINE_INSIDE,
): ItemDefinition<P & FurnitureParams> {
  return {
    type,
    params: [
      { name: 'width', unit: 'm', default: size.width },
      { name: 'length', unit: 'm', default: size.length },
      ...own,
      { name: 'applianceId', unit: 'choice', default: 'none', choices: APPLIANCE_DISPLAYS },
      { name: 'text', unit: 'text', default: '' },
    ],
    inputs: LINE_WIDTH_INPUTS,
    parts: ['fill', 'stroke', 'text', 'icon'],
    draw(p, env) {
      const w = atLeast(p.width, MIN_SIZE, size.width)
      const l = atLeast(p.length, MIN_SIZE, size.length)
      const lw = nominalLineWidth(env)
      const args = { w, l, lw, x1: -w / 2, x2: w / 2, y1: l / 2, y2: -l / 2 }
      const drawn = body(args, p)
      const out: Drawn = Array.isArray(drawn) ? { primitives: drawn } : drawn
      // Too small for any of its pieces, it draws as its box, so it always draws.
      if (out.primitives.length === 0) out.primitives = roleBox(fallback, args.x1, args.y1, args.x2, args.y2)
      const display = roleApplianceDisplay(type, choice(p.applianceId, APPLIANCE_DISPLAYS, 'none'), str(p.text, ''), w, l)
      return { ...out, primitives: [...out.primitives, ...display] }
    },
  }
}
