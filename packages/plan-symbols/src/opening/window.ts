import { notImplementedDrawing } from '../stub.ts'
import type { SymbolDrawing, SymbolPaint, WindowParams } from '../types.ts'

/** Draws a window from SimpleDraw's settings, in its gap frame. */
export function drawWindow (params: WindowParams, paint?: SymbolPaint): SymbolDrawing {
  void params
  void paint
  return notImplementedDrawing()
}
