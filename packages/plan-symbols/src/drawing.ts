// What every public drawing function does around its builder: the output
// budget, the last two lines of defence (no non-finite number leaves the
// library; no throw leaves an entry point), and the drawing's bounds.

import { drawingBounds } from './bounds.ts'
import { MAX_PRIMITIVES, Report, Unusable } from './guard.ts'
import type { Note, Primitive, StairDrawing, SymbolDrawing } from './types.ts'

let strictFinite = false

/** In strict mode a non-finite number in a builder's output throws instead
 *  of being dropped, so tests that draw prove the builders, not the filter. */
export function setStrictFinite (on: boolean): void {
  strictFinite = on
}

function finiteValue (x: unknown): boolean {
  if (typeof x === 'number') return Number.isFinite(x)
  if (Array.isArray(x)) return x.every(finiteValue)
  if (typeof x === 'object' && x !== null) return Object.values(x).every(finiteValue)
  return true
}

/** Whether every number a primitive holds is finite. */
export function isFinitePrimitive (p: Primitive): boolean {
  return finiteValue(p)
}

/** Drops every primitive holding a non-finite number, with one
 *  `non-finite-output` note; in strict mode, throws instead. */
export function finiteOnly (primitives: readonly Primitive[], report: Report): Primitive[] {
  const kept = primitives.filter(isFinitePrimitive)
  if (kept.length < primitives.length) {
    if (strictFinite) throw new Error(`a builder produced a non-finite number (${primitives.length - kept.length} primitives)`)
    report.note('non-finite-output', `${primitives.length - kept.length} primitives held a number that is not finite and were left out.`)
  }
  return kept
}

/** A stair's outlines and travel line under the same rule as primitives: a
 *  non-finite outline becomes null, a non-finite travel line empty, with a
 *  `non-finite-output` note; in strict mode, throws instead. */
function finiteStairFields (b: StairBuild, report: Report): Pick<StairBuild, 'outlines' | 'travel'> {
  const outlines = b.outlines.map(o => o === null || finiteValue(o) ? o : null)
  const dropped = outlines.filter((o, i) => o !== b.outlines[i]).length
  const travelOk = finiteValue(b.travel)
  if (dropped > 0 || !travelOk) {
    if (strictFinite) throw new Error('a builder produced a non-finite outline or travel line')
    report.note('non-finite-output', 'Some of the staircase\'s outlines or its travel line held a number that is not finite and were left out.')
  }
  return { outlines, travel: travelOk ? b.travel : [] }
}

/** Keeps at most MAX_PRIMITIVES, noting the cut. */
export function budget (primitives: Primitive[], report: Report): Primitive[] {
  if (primitives.length <= MAX_PRIMITIVES) return primitives
  report.capped(`the drawing's ${primitives.length} primitives cut to ${MAX_PRIMITIVES}`)
  return primitives.slice(0, MAX_PRIMITIVES)
}

export function emptyDrawing (notes: Note[]): SymbolDrawing {
  return { primitives: [], notes, bounds: null }
}

export function emptyStair (notes: Note[]): StairDrawing {
  return { primitives: [], notes, bounds: null, outlines: [], travel: [] }
}

const messageOf = (e: unknown): string => e instanceof Error ? e.message : String(e)

/** Runs a builder for a public entry point. The builder returns primitives
 *  (and, for a stair, its extra fields); this keeps them finite and within
 *  the budget and adds the bounds. A required value found unusable (thrown as
 *  `Unusable`) gives an empty drawing with the notes so far; any other throw
 *  gives an empty drawing with one `internal-error` note. */
export function runSymbol (build: (report: Report) => Primitive[]): SymbolDrawing {
  const report = new Report()
  try {
    const primitives = budget(finiteOnly(build(report), report), report)
    return { primitives, notes: report.finish(), bounds: drawingBounds(primitives) }
  } catch (e) {
    if (e instanceof Unusable) return emptyDrawing(report.finish())
    return emptyDrawing([{ code: 'internal-error', message: `The library failed: ${messageOf(e)}` }])
  }
}

export interface StairBuild { primitives: Primitive[], outlines: StairDrawing['outlines'], travel: StairDrawing['travel'] }

export function runStair (build: (report: Report) => StairBuild): StairDrawing {
  const report = new Report()
  try {
    const b = build(report)
    const primitives = budget(finiteOnly(b.primitives, report), report)
    const { outlines, travel } = finiteStairFields(b, report)
    return { primitives, notes: report.finish(), bounds: drawingBounds(primitives), outlines, travel }
  } catch (e) {
    if (e instanceof Unusable) return emptyStair(report.finish())
    return emptyStair([{ code: 'internal-error', message: `The library failed: ${messageOf(e)}` }])
  }
}
