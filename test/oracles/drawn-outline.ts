// What a drawing's outlines look like, as both halves of the outline oracle give
// them: `drawn-sd-outline.ts` from SimpleDraw's format, `drawn-ofp-outline.ts` from
// OFP's spec, each written without sight of the other or of the converter.
// Coordinates are the drawing's own, in metres, y up.

export type Vec = readonly [number, number]

// A line as drawn: the middle of its painted band, and the band's width; 0 is a
// hairline. A closed path does not repeat its first point.
export interface Stroke { path: Vec[], closed: boolean, width: number }

// `areas` holds each filled region's edge, and each picture's rectangle, as a ring.
export interface DrawnOutline { strokes: Stroke[], areas: Vec[][] }

// An element whose source does not settle how it is drawn. It did not run; it is
// never a pass.
export class NotDrawn extends Error {}

// How far apart the two halves' drawings of one element may be, in metres.
// - 0.0001, the precision an OFP file is written to; 0.0002 for a curve.
// - An ellipse that is not a circle: 0.001. SimpleDraw's outline there has not quite
//   an even width, and one line of even width stands for it.
// - Where a corner or a filled arc of radius r is drawn in 11.25° pieces, the depth of
//   one piece's chord besides.
export function outlineTolerance (kind: 'straight' | 'curve' | 'ellipse', piecesRadius = 0): number {
  // No distance is more than NaN, so one would let any difference pass.
  if (!Number.isFinite(piecesRadius) || piecesRadius < 0) throw new Error(`a radius of ${piecesRadius} m is no radius`)
  const base = { straight: 0.0001, curve: 0.0002, ellipse: 0.001 }[kind]
  return base + piecesRadius * (1 - Math.cos(Math.PI / 32))
}
