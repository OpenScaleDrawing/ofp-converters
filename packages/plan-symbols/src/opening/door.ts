import { notImplementedDrawing } from '../stub.ts'
import type { DoorParams, SymbolDrawing, SymbolPaint } from '../types.ts'

/** Draws a door, gate or doorway from SimpleDraw's settings, in its gap frame. */
export function drawDoor (params: DoorParams, paint?: SymbolPaint): SymbolDrawing {
  void params
  void paint
  return notImplementedDrawing()
}
