// Placeholders for functions whose signatures are published before their
// bodies. A drawing placeholder returns an empty drawing with an
// internal-error note, which every test that draws refuses; the others throw,
// because an empty result from them would be a valid answer.

import type { StairDrawing, SymbolDrawing } from './types.ts'

const MESSAGE = 'not implemented'

export function notImplementedDrawing (): SymbolDrawing {
  return { primitives: [], notes: [{ code: 'internal-error', message: MESSAGE }], bounds: null }
}

export function notImplementedStair (): StairDrawing {
  return { ...notImplementedDrawing(), outlines: [], travel: [] }
}

export function notImplemented (): never {
  throw new Error(MESSAGE)
}
