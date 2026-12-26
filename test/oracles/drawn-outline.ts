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

// ---- Comparing two drawings of one element -------------------------------------------

const toSegment = (p: Vec, a: Vec, b: Vec): number => {
  const d: Vec = [b[0] - a[0], b[1] - a[1]]
  const l2 = d[0] * d[0] + d[1] * d[1]
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2))
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1])
}

const toPath = (p: Vec, path: readonly Vec[], closed: boolean): number => {
  let best = path.length === 1 ? Math.hypot(p[0] - path[0][0], p[1] - path[0][1]) : Infinity
  for (let k = 0; k < path.length - (closed ? 0 : 1); k++) best = Math.min(best, toSegment(p, path[k], path[(k + 1) % path.length]))
  return best
}

// How far a point of either path lies from the other path, at most.
export const pathDistance = (a: { path: readonly Vec[], closed: boolean }, b: { path: readonly Vec[], closed: boolean }): number =>
  Math.max(...a.path.map(p => toPath(p, b.path, b.closed)), ...b.path.map(p => toPath(p, a.path, a.closed)))

// Where two drawings differ by more than `tolerance`: each stroke, and each filled
// region, paired with the nearest one not yet paired; a stroke's width, which is stated
// and never computed from a curve, within the lengths' own tolerance.
export function outlineDifferences (a: DrawnOutline, b: DrawnOutline, tolerance: number): string[] {
  const out: string[] = []
  const pair = <T extends { path: readonly Vec[], closed: boolean }>(what: string, xs: T[], ys: T[], also: (x: T, y: T) => string | undefined): void => {
    if (xs.length !== ys.length) { out.push(`${xs.length} ${what} against ${ys.length}`); return }
    const left = [...ys]
    for (const x of xs) {
      const y = left.map(o => ({ o, d: pathDistance(x, o) })).sort((p, q) => p.d - q.d)[0]
      left.splice(left.indexOf(y.o), 1)
      if (!(y.d <= tolerance)) out.push(`${what} ${y.d.toFixed(6)} m apart, more than ${tolerance}`)
      const more = also(x, y.o)
      if (more !== undefined) out.push(more)
    }
  }
  pair('strokes', a.strokes, b.strokes, (x, y) => (Math.abs(x.width - y.width) <= outlineTolerance('straight') ? undefined : `a stroke ${x.width} m wide against ${y.width} m`))
  const ring = (path: Vec[]): { path: Vec[], closed: boolean } => ({ path, closed: true })
  pair('areas', a.areas.map(ring), b.areas.map(ring), () => undefined)
  return out
}
