// A television unit: its box, and its doors across the front: a line just
// behind the front edge and a line between each pair of doors. The back is at +y.

import type { ParamDecl } from '../define.ts'
import type { Primitive } from '../format.ts'
import { DETAIL, OUTLINE_INSIDE, count, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The doors' thickness, at most a quarter of the depth. */
const DOOR_DEPTH = 0.03
const DOORS: ParamDecl = { name: 'doors', unit: 'count', default: 2 }

export const tvUnit = roleFurnitureDefinition('tvUnit', { width: 1.6, length: 0.45 }, [DOORS], ({ w, l, x1, x2, y1, y2 }, p): Primitive[] => {
  const doors = Math.max(1, Math.floor(count((p as { doors?: unknown }).doors)))
  const front = y2 + Math.min(DOOR_DEPTH, l / 4)
  const out = [...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2), roleLine(DETAIL, { x: x1, y: front }, { x: x2, y: front })]
  for (let i = 1; i < doors; i++) {
    const x = x1 + w * i / doors
    out.push(roleLine(DETAIL, { x, y: y2 }, { x, y: front }))
  }
  return out
})
