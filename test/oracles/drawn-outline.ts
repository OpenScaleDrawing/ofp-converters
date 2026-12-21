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
