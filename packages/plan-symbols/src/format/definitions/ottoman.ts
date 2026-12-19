// An ottoman: a rounded box, a second rounded outline inside it for the
// cushion's seam, and the top tufted with buttons in a diamond pattern: one in
// each cell of a grid about 0.2 m square inside the seam, and one where four
// cells meet. A 0.6 m ottoman has five. From each button the fabric is
// pinched into four short creases along the diagonals, towards its diagonal
// neighbours, each a filled wedge as wide as the pen at the button and
// narrowing to a point. The back is at +y.

import type { Primitive } from '../format.ts'
import { DETAIL_INSIDE, MAX_COUNT, OUTLINE_INSIDE, roleFurnitureDefinition, roleRoundedBox } from './role-pieces.ts'

const RADIUS = 0.08
/** The seam's inset, at most a quarter of the shorter side. */
const INSET = 0.05
const SEAM_RADIUS = 0.05
/** The tufting grid's cell, at least: a side shorter than two has one cell. */
const CELL = 0.2
/** A button's radius, at most a tenth of the seam's shorter side. */
const BUTTON = 0.012
/** A crease's reach from its button's centre, as a share of the way to where it would meet its diagonal neighbour's. */
const CREASE = 0.4

/** The grid inside the seam of an ottoman `w` × `l`. */
function cells(w: number, l: number): { cols: number, rows: number } {
  const inset = Math.min(INSET, Math.min(w, l) / 4)
  const n = (side: number): number => Math.max(1, Math.floor((side - 2 * inset) / CELL + 1e-9))
  return { cols: n(w), rows: n(l) }
}

const buttonCount = (cols: number, rows: number): number => cols * rows + (cols - 1) * (rows - 1)

/** The tufts (each a button and its creases) on an ottoman `w` × `l`, before the cap. */
export function ottomanButtons(w: number, l: number): number {
  const { cols, rows } = cells(w, l)
  return buttonCount(cols, rows)
}

export const ottoman = roleFurnitureDefinition('ottoman', { width: 0.6, length: 0.6 }, [], ({ w, l, lw, x1, x2, y1, y2 }): Primitive[] => {
  const inset = Math.min(INSET, Math.min(w, l) / 4)
  const out = [
    ...roleRoundedBox(OUTLINE_INSIDE, x1, y1, x2, y2, RADIUS),
    ...roleRoundedBox(DETAIL_INSIDE, x1 + inset, y1 - inset, x2 - inset, y2 + inset, SEAM_RADIUS),
  ]
  let { cols, rows } = cells(w, l)
  // Over the cap, coarser cells in both directions keep the pattern.
  const total = buttonCount(cols, rows)
  if (total > MAX_COUNT) {
    const f = Math.sqrt(MAX_COUNT / total)
    cols = Math.max(1, Math.floor(cols * f))
    rows = Math.max(1, Math.floor(rows * f))
  }
  const left = x1 + inset
  const front = y2 + inset
  const cw = (w - 2 * inset) / cols
  const ch = (l - 2 * inset) / rows
  const radius = Math.min(BUTTON, (Math.min(w, l) - 2 * inset) / 10)
  // Creases meet their neighbours' halfway, a quarter of a cell each way.
  const reach = Math.hypot(cw / 4, ch / 4) * CREASE
  const len = Math.hypot(cw, ch)
  const tuft = (x: number, y: number): void => {
    out.push({ kind: 'circle', center: { x, y }, radius, stroke: DETAIL_INSIDE })
    if (reach <= radius) return
    for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const ux = sx * cw / len
      const uy = sy * ch / len
      const bx = x + ux * radius
      const by = y + uy * radius
      const half = lw / 2
      out.push({
        kind: 'polygon',
        points: [{ x: bx - uy * half, y: by + ux * half }, { x: x + ux * reach, y: y + uy * reach }, { x: bx + uy * half, y: by - ux * half }],
        fill: { role: 'ink' },
      })
    }
  }
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) tuft(left + cw * (i + 0.5), front + ch * (j + 0.5))
  for (let i = 1; i < cols; i++) for (let j = 1; j < rows; j++) tuft(left + cw * i, front + ch * j)
  return out
})
