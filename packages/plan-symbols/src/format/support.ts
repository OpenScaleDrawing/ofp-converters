// What the shared format's files import from outside the format in SimpleDraw,
// carried here so those files copy with only their import specifiers changed.
// Each item names the SimpleDraw file it comes from, taken 2026-12-18:
//
// - `StrokeStyle`: SimpleDraw's ambient type (src/data/types.d.ts).
// - `STROKE_DASH_PATTERNS`: src/data/stroke-style.ts.
// - `arcGrabBox`: src/data/arc-bbox.ts, the only function of that file the
//   format uses.
// - `LONGEST_LETTER_RATIO` and `fontSizeFromWidth`:
//   src/aframe/objects/text-metrics.ts.
//
// FORMAT-NOTES.md lists the rewrites a copy in either direction makes.

/** A named dash pattern. In SimpleDraw an ambient type; declared here. */
export type StrokeStyle =
  | 'solid' | 'dotted' | 'dashed' | 'longDash'
  | 'dashDot' | 'dashDotDot' | 'sparseDotted' | 'longDashShortDash'

// Dash/gap multiples per pattern, expressed as multiples of the outline width
// (so patterns scale with width and read consistently at any zoom). The period
// is the sum of the array.
//   solid → [] (special-cased: one solid run spanning the whole path)
export const STROKE_DASH_PATTERNS: Record<StrokeStyle, number[]> = {
  solid: [],
  dotted: [1, 2],
  dashed: [4, 3],
  longDash: [8, 4],
  dashDot: [6, 3, 1, 3],
  dashDotDot: [6, 3, 1, 3, 1, 3],
  sparseDotted: [1, 5],
  longDashShortDash: [8, 3, 2, 3],
}

// --- arcGrabBox -------------------------------------------------------------
//
// The tight axis-aligned bounding box of a drawn elliptical arc, in the
// ellipse's un-rotated local frame. P(angle) = (a·cos angle, b·sin angle) with
// a = width/2, b = length/2; the drawn arc is the directed sweep from start to
// end, so the covered angle set is [min(start,end), max(start,end)].

const ANGLE_EPS = 1e-6
const DEG_TO_RAD = Math.PI / 180
const TWO_PI = 2 * Math.PI

export interface ArcGrabBox {
  width: number          // local X extent of the box (≥ floor)
  height: number         // local Y extent of the box (≥ floor)
  centerOffsetX: number  // local X offset of box centre from ellipse centre
  centerOffsetY: number  // local Y offset of box centre from ellipse centre
}

const AXIS_EXTREMES = [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]

function axisExtremesOnArc(lo: number, hi: number): number[] {
  const result: number[] = []
  for (const phi of AXIS_EXTREMES) {
    const kMin = Math.ceil((lo - phi) / TWO_PI)
    const kMax = Math.floor((hi - phi) / TWO_PI)
    for (let k = kMin; k <= kMax; k++) {
      result.push(phi + k * TWO_PI)
    }
  }
  return result
}

// width/length are the full ellipse dimensions; angles are degrees. margin is
// the total per-dimension expansion and minSize the per-axis floor, in metres.
export function arcGrabBox(
  width: number,
  length: number,
  angleStartDeg: number,
  angleEndDeg: number,
  margin: number,
  minSize: number,
  fullSweepExtent: number = 0,
): ArcGrabBox {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(length) ||
    !Number.isFinite(angleStartDeg) ||
    !Number.isFinite(angleEndDeg) ||
    !Number.isFinite(margin) ||
    !Number.isFinite(minSize)
  ) {
    return { width, height: length, centerOffsetX: 0, centerOffsetY: 0 }
  }

  const a = width / 2
  const b = length / 2

  const start = angleStartDeg * DEG_TO_RAD
  const end = angleEndDeg * DEG_TO_RAD
  const delta = end - start

  if (Math.abs(delta) <= ANGLE_EPS || Math.abs(delta) >= TWO_PI - ANGLE_EPS) {
    return {
      width: width + 2 * fullSweepExtent,
      height: length + 2 * fullSweepExtent,
      centerOffsetX: 0,
      centerOffsetY: 0,
    }
  }

  const lo = Math.min(start, end)
  const hi = Math.max(start, end)

  const candidates = [start, end, ...axisExtremesOnArc(lo, hi)]

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const theta of candidates) {
    const px = a * Math.cos(theta)
    const py = b * Math.sin(theta)
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }

  const rawWidth = maxX - minX
  const rawHeight = maxY - minY
  const centerOffsetX = (minX + maxX) / 2
  const centerOffsetY = (minY + maxY) / 2

  const boxWidth = Math.max(rawWidth + margin, minSize)
  const boxHeight = Math.max(rawHeight + margin, minSize)

  return { width: boxWidth, height: boxHeight, centerOffsetX, centerOffsetY }
}

// --- text metrics -----------------------------------------------------------

/** The widest glyph's advance, in ems, of SimpleDraw's legacy font. */
export const LONGEST_LETTER_RATIO = 1.6

// The legacy font's em in its own units, and its width factor: frozen values
// of SimpleDraw's legacy text path.
const LEGACY_FONT_EM_UNITS = 42
const LEGACY_FONT_WIDTH_FACTOR = 23.583984375

/** The em at which a-text's `width` / `wrapCount` pair lays text out. 0 when either is not positive. */
export function fontSizeFromWidth(width: number, wrapCount: number): number {
  if (!(width > 0) || !(wrapCount > 0)) return 0
  return (width / (0.5 + wrapCount)) * (LEGACY_FONT_EM_UNITS / LEGACY_FONT_WIDTH_FACTOR)
}
