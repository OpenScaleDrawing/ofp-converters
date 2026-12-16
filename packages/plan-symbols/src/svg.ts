import { notImplemented } from './stub.ts'
import type { Placement, SvgFragmentOptions, SymbolDrawing } from './types.ts'

/** A <g> in the drawing's y-up coordinates, for a caller's group that flips y. */
export function writeSvgFragment (d: SymbolDrawing, options?: SvgFragmentOptions): string {
  void d
  void options
  return notImplemented()
}

/** A whole SVG document (it flips y itself), for galleries and tests. */
export function writeSvgDocument (d: SymbolDrawing, options?: { padding?: number, pixelsPerMetre?: number, decimals?: number, placement?: Placement }): string {
  void d
  void options
  return notImplemented()
}
