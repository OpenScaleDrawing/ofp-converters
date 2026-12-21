// Copied from SimpleDraw src/data/vector-items/label-em.ts, taken 2026-12-18. Changes:
// see FORMAT-NOTES.md.

// Label ems, in meters, for definitions whose labels the old components sized
// through a-text's `width / wrapCount` pair, so a definition's label keeps the
// size it has always had. Pure: both reduce to `fontSizeFromWidth`.

import { LONGEST_LETTER_RATIO, fontSizeFromWidth } from './support.ts'

/**
 * A label's em laid out through a-text's character proxy, one longest letter
 * per character, whose `0.5 +` makes a short label smaller than a long one at
 * the same glyph height.
 */
export function charProxyEm(text: string, glyphHeight: number): number {
  const wrap = Math.max(text.length, 1) * LONGEST_LETTER_RATIO
  return fontSizeFromWidth(glyphHeight * wrap, wrap)
}

/**
 * The em of a label fitted to a box `width` across, at the wrap count an item
 * label has always used: one longest letter per character. 0 for no text.
 * This is the size a renderer that cannot measure text draws a fitted label at
 * (`TextPrimitive.fitWidth`).
 */
export function fitTextEm(text: string, width: number): number {
  return fontSizeFromWidth(width, text.length * LONGEST_LETTER_RATIO)
}
