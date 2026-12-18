// A range cooker: its box, centred as a unit in a run, the oven door's top
// edge as a line just behind the front, and the hob behind that line, its
// rings laid out as the stovetop's. The back is at +y.

import type { Primitive } from '../format.ts'
import { num } from '../define.ts'
import { RING_RADIUS, stovetopRings } from './furniture.ts'
import { DETAIL, OUTLINE_CENTERED, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The strip in front of the hob, to the oven door's line, at most a quarter of the depth. */
export const DOOR_STRIP = 0.06

/** The depth of strip in front of the hob, for a cooker `l` deep. */
export function rangeCookerStrip(l: number): number {
  return Math.min(DOOR_STRIP, l / 4)
}

export const rangeCooker = roleFurnitureDefinition('rangeCooker', { width: 1, length: 0.6 }, [{ name: 'rings', unit: 'count', default: 0 }],
  ({ w, l, x1, x2, y1, y2 }, p): Primitive[] => {
    const strip = rangeCookerStrip(l)
    const door = y2 + strip
    // The hob runs from the door's line to the back; its centre is half the strip behind the item's.
    const shift = strip / 2
    return [
      ...roleBox(OUTLINE_CENTERED, x1, y1, x2, y2),
      roleLine(DETAIL, { x: x1, y: door }, { x: x2, y: door }),
      ...stovetopRings(w, l - strip, num((p as { rings?: unknown }).rings, 0)).map((c): Primitive =>
        ({ kind: 'circle', center: { x: c.x, y: c.y + shift }, radius: RING_RADIUS, fill: { role: 'ink' } })),
    ]
  }, OUTLINE_CENTERED)
