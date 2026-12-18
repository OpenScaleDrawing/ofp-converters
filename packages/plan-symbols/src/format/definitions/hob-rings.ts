// The hob's ring layout, moved out of SimpleDraw src/data/vector-items/definitions/furniture.ts,
// taken 2026-12-18: `stovetopRings` unchanged, and the ring radius, which SimpleDraw keeps private
// there, exported. Its own file so that `stovetop` and `rangeCooker` share it and a copy of
// `rangeCooker` needs no family file. See FORMAT-NOTES.md.

import type { Vec } from '../format.ts'

/** A hob ring's radius. */
export const RING_RADIUS = 0.07

/** Where the rings sit, by count and aspect; any other count has none. */
export function stovetopRings(w: number, l: number, rings: number): Vec[] {
  const x1 = -w / 2, x2 = w / 2, y1 = l / 2, y2 = -l / 2
  if (rings === 2 && w >= l) return [{ x: x1 + w / 4, y: 0 }, { x: x2 - w / 4, y: 0 }]
  if (rings === 2) return [{ x: 0, y: y1 - l / 4 }, { x: 0, y: y2 + l / 4 }]
  if (rings === 4) {
    const top = y1 - l / 4, bottom = y2 + l / 4, left = x1 + w / 4, right = x2 - w / 4
    return [{ x: left, y: top }, { x: left, y: bottom }, { x: right, y: top }, { x: right, y: bottom }]
  }
  if (rings === 5) {
    // The five-ring layout steps in by a sixth of the width on both axes.
    const top = y1 - w / 6, bottom = y2 + w / 6, left = x1 + w / 6, right = x2 - w / 6
    return [{ x: left, y: top }, { x: left, y: bottom }, { x: right, y: top }, { x: right, y: bottom }, { x: 0, y: 0 }]
  }
  return []
}
