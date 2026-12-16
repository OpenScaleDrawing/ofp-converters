import { notImplementedDrawing } from '../stub.ts'
import type { OfpOpeningInput, SymbolDrawing, SymbolPaint } from '../types.ts'

/** Draws an opening from its OpenFloorPlan properties, in its gap frame. */
export function drawOfpOpening (input: OfpOpeningInput, paint?: SymbolPaint): SymbolDrawing {
  void input
  void paint
  return notImplementedDrawing()
}
