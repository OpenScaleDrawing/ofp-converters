// Text layout: a string split into lines, each line's direction, and where
// each line goes relative to the text's position, using widths estimated from
// character classes. The estimate is the same everywhere the renderer runs, so
// the layout does not depend on fonts.
//
// Coordinates are in the text's own frame, after the counter-flip: origin at
// the position, x to the right, y down, in the units of the size given.
//
// The writer draws each line as one <text> with the line's direction,
// text-anchor and x, y, plus unicode-bidi: plaintext and xml:space="preserve"
// (so runs of spaces are kept), and the line's text cleaned and escaped.

import { BIDI_CLASSES, BIDI_RANGES } from './bidi-data.ts'

export type Direction = 'ltr' | 'rtl'

/** The distance between baselines, in em. */
export const LINE_SPACING_EM = 1.2
/** Estimated height above the baseline, in em. */
export const ASCENT_EM = 0.8
/** Estimated depth below the baseline, in em. */
export const DESCENT_EM = 0.2
/** Estimated advance of a Latin or similar character, in em. */
export const NARROW_EM = 0.55
/** Estimated advance of a CJK or full-width character, in em. */
export const WIDE_EM = 1.0

export interface TextLine {
  /** The line as given, spaces included. */
  text: string
  direction: Direction
  /** `middle` when the text is one line; otherwise `start`, in the line's own direction. */
  anchor: 'middle' | 'start'
  /** The anchor point; y is the baseline. */
  x: number
  y: number
  /** Estimated width. */
  width: number
}

/** An axis-aligned box in the text's frame. */
export interface TextBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface TextLayout {
  /** None for an empty string. */
  lines: TextLine[]
  /** The estimated box of the whole block, centred on the origin; zero-sized for an empty string. */
  box: TextBox
}

type BidiClass = typeof BIDI_CLASSES[number]

/** The code point's bidi class if it is strong (L, R, AL) or an isolate initiator or terminator; otherwise undefined. */
export function bidiClass (codePoint: number): BidiClass | undefined {
  let lo = 0
  let hi = BIDI_RANGES.length / 3 - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (codePoint < BIDI_RANGES[mid * 3]) hi = mid - 1
    else if (codePoint > BIDI_RANGES[mid * 3 + 1]) lo = mid + 1
    else return BIDI_CLASSES[BIDI_RANGES[mid * 3 + 2]]
  }
  return undefined
}

/**
 * A line's direction as a paragraph's (Unicode bidi rules P2 and P3): the first
 * character of class L, R or AL decides, skipping anything between an isolate
 * initiator and its matching terminator (or the end of the line, if none);
 * with no such character, left to right.
 */
export function lineDirection (line: string): Direction {
  let isolates = 0
  for (const ch of line) {
    const c = bidiClass(ch.codePointAt(0)!)
    if (c === 'LRI' || c === 'RLI' || c === 'FSI') isolates++
    else if (c === 'PDI') { if (isolates > 0) isolates-- } else if (isolates === 0 && c !== undefined) return c === 'L' ? 'ltr' : 'rtl'
  }
  return 'ltr'
}

// Characters that take no advance of their own: nonspacing and enclosing
// marks, and format characters (directional marks, joiners).
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]$/u
// Characters drawn about one em wide: the CJK scripts, CJK symbols and
// punctuation, full-width forms, and emoji drawn as pictures.
const WIDE = /^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}　-〿！-｠￠-￦]|\p{Emoji_Presentation})$/u

/** A line's estimated width, in em. */
export function estimateWidthEm (line: string): number {
  let width = 0
  for (const ch of line) {
    if (ZERO_WIDTH.test(ch)) continue
    width += WIDE.test(ch) ? WIDE_EM : NARROW_EM
  }
  return width
}

/** The text's lines. CRLF, CR and LF each end a line; an empty string has none. */
export function splitLines (text: string): string[] {
  return text === '' ? [] : text.split(/\r\n|\r|\n/)
}

/**
 * Lays out text of the given size (the em, in the caller's units) at the
 * origin. One line is centred on it. Several lines form a block centred on it,
 * as wide as its widest line, and each line starts at the block's start edge
 * for its own direction: the left edge for left to right, the right edge for
 * right to left. Vertically the block, from the first line's ascent to the
 * last line's descent, is centred on the origin.
 */
export function layoutText (text: string, size: number): TextLayout {
  const parts = splitLines(text)
  if (parts.length === 0) return { lines: [], box: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }
  const widths = parts.map(p => estimateWidthEm(p) * size)
  const blockWidth = widths.reduce((a, b) => Math.max(a, b), 0)
  const height = ((parts.length - 1) * LINE_SPACING_EM + ASCENT_EM + DESCENT_EM) * size
  const top = -height / 2
  const single = parts.length === 1
  const lines = parts.map((p, i): TextLine => {
    const direction = lineDirection(p)
    const x = single ? 0 : direction === 'ltr' ? -blockWidth / 2 : blockWidth / 2
    return {
      text: p,
      direction,
      anchor: single ? 'middle' : 'start',
      x,
      y: top + (ASCENT_EM + i * LINE_SPACING_EM) * size,
      width: widths[i]
    }
  })
  return { lines, box: { minX: -blockWidth / 2, minY: top, maxX: blockWidth / 2, maxY: -top } }
}
