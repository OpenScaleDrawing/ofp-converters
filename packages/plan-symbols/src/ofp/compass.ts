// The OpenFloorPlan layer for compasses (OFP 11.1): a compass rose or a north
// arrow fitted in the circle of diameter `size`, pointing to the file's
// `metadata.northAngle`, or to 12 o'clock with a "?" when north is unknown.

import { defaultEnv, defaultParams, type Drawn, type ItemDefinition } from '../format/define.ts'
import { compassRose } from '../format/definitions/compass-rose.ts'
import { northArrow } from '../format/definitions/north-arrow.ts'
import { northUnknown } from '../format/definitions/north-unknown.ts'
import { transformPrimitives } from '../format/transform.ts'
import { runSymbol } from '../drawing.ts'
import { optionalEnum, type Report, requireNumber, requireRecord } from '../guard.ts'
import type { OfpCompassInput, PartName, Primitive, SymbolDrawing, SymbolPaint } from '../types.ts'
import { lowerDrawn, partByName, type PartChooser } from './lower.ts'
import { ofpMapping, type OfpMapping } from './mapping.ts'

/** The side of the square the symbol is drawn in, as a fraction of `size`:
 *  an upright north label stays inside the circle at any north angle. */
export const COMPASS_BOX_PER_SIZE = 0.975

/** The compass definitions' parts, as this package's parts. */
export const COMPASS_PARTS: Readonly<Record<string, PartName>> = {
  background: 'background',
  quarters: 'quarter',
  needle: 'needle',
  needleShaft: 'needle',
  outline: 'outline',
  labels: 'label'
}
export const compassPart: PartChooser = partByName(COMPASS_PARTS, 'outline')
/** The north-unknown mark's parts. */
export const unknownMarkPart: PartChooser = partByName({ labels: 'unknownMark' }, 'unknownMark')

const SYMBOLS = ['rose', 'arrow'] as const

/** North in OFP degrees clockwise, reduced to [0, 360); null when unknown. */
function readNorth (r: Report, x: unknown): number | null {
  if (x === undefined || x === null) return null
  if (typeof x === 'number' && Number.isFinite(x)) {
    const a = x % 360
    return a < 0 ? a + 360 : a
  }
  r.note('invalid-value', `northAngle is ${typeof x === 'number' ? String(x) : `a ${typeof x}`}, not a finite number, so north is drawn as unknown.`)
  return null
}

/** A definition drawn in a square of side `b`, its inputs set by the mapping. */
function drawIn (def: ItemDefinition<unknown>, b: number, mapping: OfpMapping): Drawn {
  return def.draw({ ...defaultParams(def), width: b, length: b }, { ...defaultEnv(def), ...mapping.env })
}

/**
 * A compass for OFP 11.1. `symbol` 'rose' (default) or 'arrow'; another value
 * draws the rose, noted `unknown-value`. `northAngle` is OFP degrees clockwise
 * (any finite number, reduced modulo 360); null or absent draws north up with
 * a "?" (`unknownMark`), and a value that is not a finite number does the same,
 * noted `invalid-value`. North is drawn inside the symbol: every shape turns
 * about the centre, and each text keeps rotation 0 with only its point turned,
 * so the caller only translates the drawing to `position`.
 */
export function drawOfpCompass (input: OfpCompassInput, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const x = requireRecord(report, input, 'The compass')
    const size = requireNumber(report, x.size, 'size', { positive: true, length: true })
    const symbol = optionalEnum(report, x.symbol, 'symbol', SYMBOLS, 'rose')
    const north = readNorth(report, x.northAngle)
    const mapping = ofpMapping(report, paint, 'compass')
    const b = COMPASS_BOX_PER_SIZE * size

    let drawn = drawIn(symbol === 'rose' ? compassRose : northArrow, b, mapping)
    if (north !== null && north !== 0) {
      // OFP turns clockwise; the format's rotation is counterclockwise.
      drawn = { primitives: transformPrimitives(drawn.primitives, { rotation: -north * Math.PI / 180 }) }
    }
    const out: Primitive[] = lowerDrawn(drawn, mapping, compassPart)
    if (north === null) {
      const first = drawn.primitives.length
      for (const p of lowerDrawn(drawIn(northUnknown, b, mapping), mapping, unknownMarkPart)) out.push({ ...p, mark: p.mark + first })
    }
    return out
  })
}
