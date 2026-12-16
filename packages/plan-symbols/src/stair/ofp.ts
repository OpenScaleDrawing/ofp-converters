import { notImplementedStair } from '../stub.ts'
import type { OfpStairInput, StairDrawing, SymbolPaint } from '../types.ts'

/** Draws a staircase from its OpenFloorPlan properties, in the stair frame. */
export function drawOfpStair (input: OfpStairInput, paint?: SymbolPaint): StairDrawing {
  void input
  void paint
  return notImplementedStair()
}
