// Text on the drawing: labels, and the text the renderer adds (room and area
// names, item labels, level names). One <text> per line, laid out by
// src/text.ts, counter-flipped so it reads the right way up, and rotated about
// its position.

import { add, boxOf, rotateCw, type Box, type Vec2 } from '../geometry.ts'
import { placementUnflipped, el, text as textNode, type SvgNode } from '../svg.ts'
import { layoutText } from '../text.ts'

/** The font family named in the SVG: a generic one, so every viewer has it. */
export const FONT_FAMILY = 'sans-serif'

/** Text the renderer adds, by kind, in metres (the em). */
export const PLACE_NAME_SIZE = 0.2
export const ITEM_LABEL_SIZE = 0.1
export const LEVEL_NAME_SIZE = 0.35

/**
 * Text is written in hundredths of a metre inside a `scale(0.01)`. A browser
 * draws the text caret (caret browsing, or selecting) one unit wide in the
 * text's own coordinates, so in metres it would be a metre-wide block; in
 * hundredths it is a hairline. What is drawn is the same either way.
 */
const TEXT_UNITS_PER_METRE = 100

/**
 * The text's lines as a group placed at `at` with OFP rotation `rotation`,
 * and the block's estimated box in the coordinates `at` is in.
 */
export function textBlock (s: string, size: number, colour: string, at: Vec2, rotation: number): { node: SvgNode, box: Box } | undefined {
  const layout = layoutText(s, size * TEXT_UNITS_PER_METRE)
  if (layout.lines.length === 0) return undefined
  const lines = layout.lines.map(l => el('text', [
    ['x', l.x],
    ['y', l.y],
    ['direction', l.direction],
    ['text-anchor', l.anchor],
    ['style', 'unicode-bidi:plaintext'],
    ['xml:space', 'preserve']
  ], [textNode(l.text)]))
  const node = el('g', [
    ['transform', `${placementUnflipped(at, rotation)} scale(${1 / TEXT_UNITS_PER_METRE})`],
    ['font-family', FONT_FAMILY],
    ['font-size', size * TEXT_UNITS_PER_METRE],
    ['fill', colour]
  ], lines)
  // The text's frame has y down; flipped back, (x, y) is (x, −y) before the turn.
  const k = 1 / TEXT_UNITS_PER_METRE
  const b = layout.box
  const corners: Vec2[] = [[b.minX * k, b.minY * k], [b.maxX * k, b.minY * k], [b.maxX * k, b.maxY * k], [b.minX * k, b.maxY * k]]
  return { node, box: boxOf(corners.map(c => add(at, rotateCw([c[0], -c[1]], rotation)))) }
}

const READS_BADLY: Readonly<Record<string, string>> = Object.freeze({
  tv: 'TV',
  tvStand: 'TV stand',
  tvUnit: 'TV unit',
  living: 'living room',
  dining: 'dining room'
})

/** An OFP name for a type or use as lower-case words: "kitchenCabinet" is "kitchen cabinet". */
export function typeWords (name: string): string {
  return READS_BADLY[name] ?? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
}
