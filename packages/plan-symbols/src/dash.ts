import type { DashName } from './types.ts'

/** OpenFloorPlan's dash patterns (OFP 5.2): lengths in multiples of the
 *  stroke width, dash then gap, repeating. `solid` is a continuous line. */
export const DASH_PATTERNS: Readonly<Record<DashName, readonly number[]>> = Object.freeze({
  solid: Object.freeze([]),
  dotted: Object.freeze([1, 2]),
  dashed: Object.freeze([4, 3]),
  longDash: Object.freeze([8, 4]),
  dashDot: Object.freeze([6, 3, 1, 3]),
  dashDotDot: Object.freeze([6, 3, 1, 3, 1, 3]),
  sparseDotted: Object.freeze([1, 5]),
  longDashShortDash: Object.freeze([8, 3, 2, 3])
})
