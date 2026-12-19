// The OpenFloorPlan layer for scale bars (OFP 11.2): the format's scale-bar
// definition, `length` long and `length / 40` deep, with a label at the
// division boundaries below it, thinned where they would touch.

import { defaultEnv } from '../format/define.ts'
import { ofpScaleBar } from '../format/definitions/ofp-scale-bar.ts'
import type { Primitive as FormatPrimitive } from '../format/format.ts'
import { textEms } from '../bounds.ts'
import { runSymbol } from '../drawing.ts'
import { MAX_COUNT, readCount, Report, requireNumber, requireRecord, Unusable } from '../guard.ts'
import type { LengthUnit, Note, OfpScaleBarInput, PartName, SymbolDrawing, SymbolPaint } from '../types.ts'
import { lowerDrawn, partByName, type PartChooser } from './lower.ts'
import { ofpMapping } from './mapping.ts'

/** The bar's depth, as a fraction of its length: OFP stores none. */
export const SCALE_BAR_DEPTH_PER_LENGTH = 1 / 40
/** The labels' em, as a multiple of the bar's depth. */
const LABEL_EM_PER_DEPTH = 1.2
/** The labels' middles sit this many ems below the bar. */
const LABEL_DROP_EMS = 0.9
/** Two labels touch when their gap is less than this many ems. */
const LABEL_GAP_EMS = 0.8

/** The scale-bar definition's parts, as this package's parts. */
export const SCALE_BAR_PARTS: Readonly<Record<string, PartName>> = {
  background: 'background',
  blocks: 'block',
  outline: 'outline',
  labels: 'label'
}
export const scaleBarPart: PartChooser = partByName(SCALE_BAR_PARTS, 'outline')

const UNITS: readonly LengthUnit[] = ['m', 'cm', 'mm', 'ft', 'in', 'ftIn']

type DecimalUnit = Exclude<LengthUnit, 'ftIn'>

/** Each decimal unit in nanometres, its label step in nanometres, and the
 *  decimal places that step takes. Every value is a whole number. */
const DECIMAL: Readonly<Record<DecimalUnit, { perUnit: number, step: number, places: number }>> = {
  m: { perUnit: 1e9, step: 1e7, places: 2 },
  cm: { perUnit: 1e7, step: 1e6, places: 1 },
  mm: { perUnit: 1e6, step: 1e6, places: 0 },
  ft: { perUnit: 304_800_000, step: 3_048_000, places: 2 },
  in: { perUnit: 25_400_000, step: 2_540_000, places: 1 }
}
/** An eighth of an inch, in nanometres. */
const EIGHTH_INCH = 3_175_000
/** How many times the step is refined while two labels are equal. */
const REFINEMENTS = 3

/** `n` (a whole number, at least 0) to the nearest multiple of `step`, as a
 *  count of steps, a half rounding up. */
function stepsOf (n: number, step: number): number {
  let q = Math.floor(n / step)
  const r = n - q * step
  if (2 * r >= step) q++
  return q
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b)

/** `q` hundredths, tenths, … as a decimal: trailing zeros and point dropped. */
function decimalText (q: number, places: number): string {
  if (q === 0) return '0'
  if (places === 0) return String(q)
  const s = String(q).padStart(places + 1, '0')
  const text = `${s.slice(0, -places)}.${s.slice(-places)}`
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

/** `q` parts of an inch, `denominator` to the inch, in feet and inches. */
function feetInchesText (q: number, denominator: number): string {
  if (q === 0) return '0'
  const feet = Math.floor(q / (12 * denominator))
  const rest = q - feet * 12 * denominator
  const inches = Math.floor(rest / denominator)
  const parts = rest - inches * denominator
  const g = gcd(parts, denominator)
  const fraction = parts > 0 ? `${parts / g}/${denominator / g}` : ''
  if (feet === 0) return `${inches > 0 ? String(inches) : ''}${inches > 0 && fraction !== '' ? ' ' : ''}${fraction}"`
  if (rest === 0) return `${feet}'`
  return `${feet}'-${inches}${fraction !== '' ? ` ${fraction}` : ''}"`
}

const allDistinct = (xs: readonly number[]): boolean => new Set(xs).size === xs.length

/** The labels of a bar `length` metres long in `divisions` parts, in `unit`;
 *  arguments already usable. */
function formatLabels (length: number, divisions: number, unit: LengthUnit): string[] {
  // Whole nanometres, so decimal ties round as written (1.005 m is exactly
  // 1005000000 nm, where 1.005 * 100 is 100.49999999999999).
  const nm = Array.from({ length: divisions + 1 }, (_, i) => Math.round(i * length / divisions * 1e9))
  if (unit === 'ftIn') {
    let step = EIGHTH_INCH
    let denominator = 8
    let q = nm.map(n => stepsOf(n, step))
    for (let k = 0; k < REFINEMENTS && !allDistinct(q); k++) {
      step /= 2
      denominator *= 2
      q = nm.map(n => stepsOf(n, step))
    }
    return q.map(x => feetInchesText(x, denominator))
  }
  const u = DECIMAL[unit]
  let step = u.step
  let places = u.places
  let q = nm.map(n => stepsOf(n, step))
  for (let k = 0; k < REFINEMENTS && !allDistinct(q); k++) {
    step /= 10
    places++
    q = nm.map(n => stepsOf(n, step))
  }
  // q steps of `step` nanometres is q units of the unit's `places`-th decimal place.
  return q.map((x, i) => decimalText(x, places) + (i === divisions ? ` ${unit}` : ''))
}

function readUnitOr (r: Report, x: unknown, fallback: LengthUnit): LengthUnit {
  if (x === undefined) return fallback
  if (UNITS.includes(x as LengthUnit)) return x as LengthUnit
  r.note('unknown-value', `units is ${typeof x === 'string' ? JSON.stringify(x.slice(0, 40)) : `a ${typeof x}`}, not a known unit, so ${fallback} is used.`)
  return fallback
}

/** `units ?? displayUnits ?? 'm'` (OFP 11.2), an unknown value of either
 *  skipped to the next, noted. */
function readUnits (r: Report, units: unknown, displayUnits: unknown): LengthUnit {
  for (const [name, x] of [['units', units], ['displayUnits', displayUnits]] as const) {
    if (x === undefined) continue
    if (UNITS.includes(x as LengthUnit)) return x as LengthUnit
    r.note('unknown-value', `${name} is ${typeof x === 'string' ? JSON.stringify(x.slice(0, 40)) : `a ${typeof x}`}, not a known unit, so it is not used.`)
  }
  return 'm'
}

/**
 * The labels of a scale bar `length` metres long divided into `divisions`
 * equal parts, one per boundary, in `units` ('m', 'cm', 'mm', 'ft', 'in' or
 * 'ftIn'): each boundary rounded to the unit's step (0.01 m, 0.1 cm, 1 mm,
 * 0.01 ft, 0.1 in, 1/8 in), a half rounding up, with the step made finer (up
 * to three times) while two labels are equal; the unit once, after the last
 * label, and feet and inches written with their marks. Guarded as every input
 * is: a `length` that is not a positive finite number, or `divisions` that is
 * not a usable count, gives no labels; `divisions` is rounded and capped at
 * 1000, and an unknown unit is 'm'; each noted. Never throws.
 */
export function formatScaleBarLabels (length: number, divisions: number, units: string): { labels: string[], notes: Note[] } {
  const r = new Report()
  try {
    const L = requireNumber(r, length, 'length', { positive: true, length: true })
    const n = readCount(r, divisions, 'divisions')
    const unit = readUnitOr(r, units, 'm')
    return { labels: formatLabels(L, n, unit), notes: r.finish() }
  } catch (e) {
    if (e instanceof Unusable) return { labels: [], notes: r.finish() }
    return { labels: [], notes: [{ code: 'internal-error', message: `The library failed: ${e instanceof Error ? e.message : String(e)}` }] }
  }
}

/** The caller's labels when there is one string for each boundary; otherwise
 *  undefined, noted. */
function callerLabels (r: Report, x: unknown, divisions: number): string[] | undefined {
  if (x === undefined) return undefined
  if (!Array.isArray(x)) {
    r.note('labels-ignored', 'labels is not a list, so the labels are formatted.')
    return undefined
  }
  if (x.length > MAX_COUNT + 1) {
    r.capped(`labels over ${MAX_COUNT + 1} not read`, `${x.length} given`)
    r.note('labels-ignored', `labels has more than ${MAX_COUNT + 1} entries, so the labels are formatted.`)
    return undefined
  }
  if (x.length !== divisions + 1) {
    r.note('labels-ignored', `labels has ${x.length} entries, not one for each of the ${divisions + 1} boundaries, so the labels are formatted.`)
    return undefined
  }
  if (!x.every(s => typeof s === 'string')) {
    r.note('labels-ignored', 'labels holds an entry that is not a string, so the labels are formatted.')
    return undefined
  }
  return x.slice() as string[]
}

/**
 * Which boundaries keep their label: every k-th, the smallest k for which no
 * two kept labels touch, the last always kept (the one before it dropped if
 * those two touch); otherwise only the two ends.
 */
export function keptLabels (xs: readonly number[], texts: readonly string[], em: number): number[] {
  const n = xs.length - 1
  const width = texts.map(t => textEms(t) * em)
  const touch = (i: number, j: number): boolean => Math.abs(xs[j] - xs[i]) < (width[i] + width[j]) / 2 + LABEL_GAP_EMS * em
  for (let k = 1; k <= n; k++) {
    const kept: number[] = []
    for (let i = 0; i < n; i += k) kept.push(i)
    kept.push(n)
    if (kept.length > 2 && touch(kept[kept.length - 2], kept[kept.length - 1])) kept.splice(kept.length - 2, 1)
    let clear = true
    for (let i = 0; i + 1 < kept.length && clear; i++) clear = !touch(kept[i], kept[i + 1])
    if (clear) return kept
  }
  return n > 0 ? [0, n] : [0]
}

/**
 * A scale bar for OFP 11.2, along x about its centre: `length` long (clamped
 * to 1e6 m) and `length / 40` deep, `divisions` (default 4; rounded, capped at
 * 1000) equal blocks filled alternately from the first, and a label at each
 * boundary below the bar: the caller's `labels` when it has one string per
 * boundary, otherwise `formatScaleBarLabels` in `units ?? displayUnits ?? 'm'`.
 * Labels that would touch are thinned. A `length` that is not a positive
 * finite number draws nothing.
 */
export function drawOfpScaleBar (input: OfpScaleBarInput, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const x = requireRecord(report, input, 'The scale bar')
    const length = requireNumber(report, x.length, 'length', { positive: true, length: true })
    const divisions = readCount(report, x.divisions, 'divisions', { fallback: 4 })
    const unit = readUnits(report, x.units, x.displayUnits)
    const given = callerLabels(report, x.labels, divisions)
    const mapping = ofpMapping(report, paint, 'scaleBar')
    const depth = length * SCALE_BAR_DEPTH_PER_LENGTH

    // OFP's `length` runs along the bar, which is the definition's `width`.
    const drawn = ofpScaleBar.draw({ width: length, length: depth, divisions }, { ...defaultEnv(ofpScaleBar), ...mapping.env })
    const texts = given ?? formatLabels(length, divisions, unit)
    const xs = texts.map((_, i) => -length / 2 + i * length / divisions)
    const em = LABEL_EM_PER_DEPTH * depth
    const y = -depth / 2 - LABEL_DROP_EMS * em
    const labels: FormatPrimitive[] = keptLabels(xs, texts, em).map(i => ({
      kind: 'text', text: texts[i], at: { x: xs[i], y }, height: em, align: 'center', role: 'label', part: 'labels'
    }))
    return lowerDrawn({ primitives: [...drawn.primitives, ...labels] }, mapping, scaleBarPart)
  })
}
