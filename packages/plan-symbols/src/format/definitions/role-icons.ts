// The role form of SimpleDraw src/data/vector-items/definitions/appliance-icons.ts, taken 2026-12-18.
// Changes: each icon takes paint roles instead of a colour; the oven's dish is stroked centred. See FORMAT-NOTES.md.

// The appliance icons, drawn as primitives in a unit square centered on the
// origin, one function per icon. A leaf: it builds its primitives itself, so
// it imports nothing else from `definitions/`.
//
// Each is a redrawing of the picture the item showed before, keeping its
// composition (frame, controls, door or drum, marks) on a design grid, with +y
// up as everywhere in the item frame. A primitive carries a stroke or a fill,
// never both, because the display gives every one the `icon` part. Every
// stroke's pen belongs to the icon, so it carries its own `width`.

import { polygon } from '../define.ts'
import type { FillRole, Primitive, RoleStroke, StrokeRole, Vec } from '../format.ts'

/** The roles an icon paints its lines and its solid parts with. */
export interface IconRoles { stroke: StrokeRole, fill: FillRole }

/** Draws an icon in the unit square, in the given roles. */
export type RoleApplianceIcon = (roles: IconRoles) => Primitive[]

/** A design grid `n` units across, its origin top left and y down, mapped onto the unit square. */
function grid(n: number) {
  const P = (x: number, y: number): Vec => ({ x: x / n - 0.5, y: 0.5 - y / n })
  const len = (v: number) => v / n
  return { P, len }
}

function box(a: Vec, b: Vec): Primitive {
  return polygon({ points: [{ x: a.x, y: b.y }, { x: b.x, y: b.y }, { x: b.x, y: a.y }, { x: a.x, y: a.y }] })
}

function roundedBox(a: Vec, b: Vec, radius: number) {
  return {
    kind: 'roundedRect' as const, x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y), radius,
  }
}

const washingMachine: RoleApplianceIcon = roles => {
  const { P, len } = grid(512)
  const pen = len(24)
  const line = len(16)
  const door = P(256, 283)
  const ring = (outer: number, inner: number): Primitive => ({
    kind: 'circle', center: door, radius: len(outer),
    fill: { role: roles.fill, holes: [{ kind: 'circle', center: door, radius: len(inner) }] },
  })
  return [
    // The cabinet, and the control panel across its top.
    { ...box(P(39, 0), P(473, 512)), stroke: { role: roles.stroke, width: pen, side: 'inside' } },
    { kind: 'line', from: P(63, 109), to: P(449, 109), stroke: { role: roles.stroke, width: line } },
    // Two knobs.
    { kind: 'circle', center: P(324, 58), radius: len(14), fill: { role: roles.fill } },
    { kind: 'circle', center: P(387, 58), radius: len(14), fill: { role: roles.fill } },
    // The door: a rim and the glass inside it.
    ring(128, 112), ring(91, 75),
  ]
}

const tumbleDryer: RoleApplianceIcon = roles => {
  const { P, len } = grid(50)
  const pen = len(2)
  const stroke: RoleStroke = { role: roles.stroke, width: pen }
  const wave = (x: number): Primitive => ({
    kind: 'cubic', start: P(x + 2, 23), segments: [{ c1: P(x + 2, 27), c2: P(x, 27), to: P(x, 31) }], stroke,
  })
  return [
    { ...roundedBox(P(6, 3), P(44, 47), len(3)), stroke: { ...stroke, side: 'inside' } },
    { kind: 'circle', center: P(31, 10), radius: len(2), fill: { role: roles.fill } },
    { kind: 'circle', center: P(37, 10), radius: len(2), fill: { role: roles.fill } },
    // The drum, and the warm air rising in it.
    { kind: 'circle', center: P(25, 27), radius: len(12), stroke: { ...stroke, side: 'inside' } },
    wave(19), wave(24), wave(29),
  ]
}

const dishwasher: RoleApplianceIcon = roles => {
  const { P, len } = grid(50)
  const pen = len(2)
  const stroke: RoleStroke = { role: roles.stroke, width: pen }
  const inside: RoleStroke = { ...stroke, side: 'inside' }
  const rack = (x: number): Primitive[] => [
    { kind: 'line', from: P(x + 1, 19), to: P(x + 1, 41), stroke },
    { ...roundedBox(P(x, 21), P(x + 6, 39), len(3)), stroke: inside },
  ]
  return [
    { ...box(P(5, 3), P(45, 47)), stroke: inside },
    // The control panel and its three buttons.
    { kind: 'line', from: P(7, 14), to: P(43, 14), stroke },
    ...[27, 33, 39].map((x): Primitive => ({ kind: 'circle', center: P(x, 9), radius: len(2), fill: { role: roles.fill } })),
    // A glass: the bowl, the stem and the foot.
    {
      kind: 'path', start: P(9, 24), closed: true, stroke: inside,
      segments: [{ kind: 'line', to: P(23, 24) }, { kind: 'line', to: P(23, 29) }, { kind: 'arc', center: P(16, 29), sweep: -Math.PI }],
    },
    { kind: 'line', from: P(16, 36), to: P(16, 40), stroke },
    { kind: 'line', from: P(12, 40), to: P(20, 40), stroke },
    // Two plate racks.
    ...rack(27), ...rack(35),
  ]
}

const oven: RoleApplianceIcon = roles => {
  const { P, len } = grid(50)
  const pen = len(2)
  const stroke: RoleStroke = { role: roles.stroke, width: pen }
  const inside: RoleStroke = { ...stroke, side: 'inside' }
  const fill = { role: roles.fill }
  return [
    { ...roundedBox(P(4, 4), P(46, 45), len(3)), stroke: inside },
    // Two handles on top, and two feet under the cabinet.
    { ...roundedBox(P(10, 2), P(21, 5), len(1)), fill },
    { ...roundedBox(P(30, 2), P(40, 5), len(1)), fill },
    { ...box(P(9, 45), P(16, 48)), fill },
    { ...box(P(34, 45), P(41, 48)), fill },
    // The knobs.
    ...[10, 16, 22, 28, 40].map((x): Primitive => ({ kind: 'circle', center: P(x, 10), radius: len(2), fill })),
    // The door's window, its handle bar, and the dish inside. The dish is an
    // elliptical arc, which has no exact side offset, so it is stroked centred.
    { ...roundedBox(P(9, 14), P(41, 40), len(1)), stroke: inside },
    { kind: 'line', from: P(11, 34), to: P(39, 34), stroke },
    {
      kind: 'ellipseArc', center: P(25, 33), rx: len(11), ry: len(10), rotation: 0, start: 0, sweep: Math.PI,
      stroke,
    },
    { kind: 'line', from: P(22, 25), to: P(22, 28), stroke },
    { kind: 'line', from: P(28, 25), to: P(28, 28), stroke },
  ]
}

// The snowflake the fridge-freezer has always shown: six spokes, each with a V
// part way out, at the source's pen of 1.5 on its 24 grid.
const fridgeFreezer: RoleApplianceIcon = roles => {
  const { P, len } = grid(24)
  const stroke: RoleStroke = { role: roles.stroke, width: len(1.5) }
  const c = P(12, 12)
  const SPOKE = len(9), V_AT = len(5), V_ARM = len(3 * Math.SQRT2)
  const out: Primitive[] = []
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 2 + k * Math.PI / 3
    const at = (d: number, b = a): Vec => ({ x: c.x + d * Math.cos(b), y: c.y + d * Math.sin(b) })
    out.push({ kind: 'line', from: c, to: at(SPOKE), stroke })
    const v = at(V_AT)
    for (const side of [-1, 1]) {
      const b = a + side * Math.PI / 4
      out.push({ kind: 'line', from: v, to: { x: v.x + V_ARM * Math.cos(b), y: v.y + V_ARM * Math.sin(b) }, stroke })
    }
  }
  return out
}

/** The icon for each type that has one. Any other type draws no icon. */
export const ROLE_APPLIANCE_ICONS: Readonly<Record<string, RoleApplianceIcon>> = {
  washingMachine, tumbleDryer, dishwasher, oven, fridgeFreezer,
}
