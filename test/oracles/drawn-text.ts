// What a text looks like on the drawing, as both drawn-geometry oracles describe
// it: one from a SimpleDraw file by SimpleDraw's drawing rules (drawn-sd.ts), one
// from an OFP file by OFP's (drawn-ofp.ts). The two are written independently and
// compared, so that a "same encoding" claim about a text is tested against how
// each format draws it, not against the converter.

/** A text block as drawn, in drawing coordinates: metres, y up. */
export interface DrawnText {
  /** The centre of the text block. */
  readonly centre: readonly [number, number]
  /** The em height, in metres. */
  readonly em: number
  /**
   * The direction the lines run, in degrees anticlockwise from +x, in [0, 360):
   * 0 for text reading left to right across the page.
   */
  readonly direction: number
  /** The lines shown, top to bottom, exactly as drawn. */
  readonly lines: readonly string[]
}

/** An oracle met something it does not draw; the case using it did not run. */
export class NotDrawn extends Error {}

/** The tolerances the two drawings must agree within. */
export const TEXT_TOLERANCE = { centre: 0.00005, em: 0.00005, direction: 0.0005 } as const

/** An angle in degrees, reduced to [0, 360). */
export function turn (degrees: number): number {
  const r = degrees % 360
  const t = r < 0 ? r + 360 : r
  return t === 360 ? 0 : t
}

/** How two drawings of one text differ; empty when they agree. */
export function textDifferences (a: DrawnText, b: DrawnText): string[] {
  const out: string[] = []
  const dx = Math.abs(a.centre[0] - b.centre[0])
  const dy = Math.abs(a.centre[1] - b.centre[1])
  if (!(dx <= TEXT_TOLERANCE.centre && dy <= TEXT_TOLERANCE.centre)) out.push(`centre ${JSON.stringify(a.centre)} and ${JSON.stringify(b.centre)}`)
  if (!(Math.abs(a.em - b.em) <= TEXT_TOLERANCE.em)) out.push(`em ${a.em} and ${b.em}`)
  const d = Math.abs(turn(a.direction) - turn(b.direction))
  if (!(Math.min(d, 360 - d) <= TEXT_TOLERANCE.direction)) out.push(`direction ${a.direction}° and ${b.direction}°`)
  if (JSON.stringify(a.lines) !== JSON.stringify(b.lines)) out.push(`lines ${JSON.stringify(a.lines)} and ${JSON.stringify(b.lines)}`)
  return out
}
