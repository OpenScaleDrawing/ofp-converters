// The OpenFloorPlan layer for staircases: properties as the file has them.
// `start` and `direction` are not read: the caller places the drawing.

import { runStair } from '../drawing.ts'
import { requireNumber, requireRecord, Unusable } from '../guard.ts'
import { resolvePaint } from '../paint.ts'
import type { OfpStairInput, StairDrawing, SymbolPaint } from '../types.ts'
import { readSegments } from './read.ts'
import { STAIR_WIDTH, stairPrimitives } from './stair.ts'

/** Draws a staircase from its OpenFloorPlan properties, in the stair frame. */
export function drawOfpStair (input: OfpStairInput, paint?: SymbolPaint): StairDrawing {
  return runStair(report => {
    const x = requireRecord(report, input, 'The staircase')
    const width = requireNumber(report, x.width, 'width', { positive: true, length: true })
    if (!Array.isArray(x.segments)) {
      report.note('invalid-value', 'segments is not a list, so nothing is drawn.')
      throw new Unusable('segments')
    }
    const p = resolvePaint(report, paint, STAIR_WIDTH)
    const segments = readSegments(report, x.segments, width, { zeroLength: false })
    return stairPrimitives(segments, segments.length, true, p, report)
  })
}
