import { notImplementedStair } from '../stub.ts'
import type { StairDrawing, StairParams, SymbolPaint } from '../types.ts'

/** Draws a staircase from OpenFloorPlan's segment model, in the stair frame. */
export function drawStair (params: StairParams, paint?: SymbolPaint): StairDrawing {
  void params
  void paint
  return notImplementedStair()
}
