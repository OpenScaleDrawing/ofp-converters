// An upright piano: its case, and the keyboard as a strip along the front,
// divided into its white keys. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL, MAX_COUNT, OUTLINE_INSIDE, roleBox, roleFurnitureDefinition, roleLine } from './role-pieces.ts'

/** The keyboard's depth, at most a third of the piano's. */
const KEYBOARD_DEPTH = 0.15
/** The case's cheeks either side of the keyboard, at most a tenth of the width each. */
const CHEEK = 0.05
/** A white key's width. */
export const KEY_WIDTH = 0.0235

/** The keys across a piano `w` wide, before the cap. */
export function pianoKeys(w: number): number {
  return Math.max(1, Math.floor((w - 2 * Math.min(CHEEK, w / 10)) / KEY_WIDTH + 1e-9))
}

export const uprightPiano = roleFurnitureDefinition('uprightPiano', { width: 1.5, length: 0.6 }, [], ({ w, l, x1, x2, y1, y2 }): Primitive[] => {
  const cheek = Math.min(CHEEK, w / 10)
  const k1 = x1 + cheek, k2 = x2 - cheek
  const back = y2 + Math.min(KEYBOARD_DEPTH, l / 3)
  const keys = Math.min(MAX_COUNT, pianoKeys(w))
  const out = [
    ...roleBox(OUTLINE_INSIDE, x1, y1, x2, y2),
    roleLine(DETAIL, { x: k1, y: back }, { x: k2, y: back }),
    roleLine(DETAIL, { x: k1, y: y2 }, { x: k1, y: back }),
    roleLine(DETAIL, { x: k2, y: y2 }, { x: k2, y: back }),
  ]
  for (let i = 1; i < keys; i++) {
    const x = k1 + (k2 - k1) * i / keys
    out.push(roleLine(DETAIL, { x, y: y2 }, { x, y: back }))
  }
  return out
})
