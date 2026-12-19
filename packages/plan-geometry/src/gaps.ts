// Gaps: where each opening cuts its wall, in the wall's frame, and its frame
// for the caller.

import { EPS, type WallRec } from './links.ts'
import { fromFrame, toFrame, type Frame, type PL } from './regions.ts'
import type { GapFrame, GapInput, Note } from './types.ts'
import { add, normalize, scale, sub } from './vec.ts'

export interface GapCut { readonly id: string, readonly lo: number, readonly hi: number }

/**
 * Reads the gaps. A gap's centre is placed by its distance from the wall's
 * own `start`, along the wall as given, then taken onto the reference line
 * as joined (which differs only where a joined end moved).
 */
export function readGaps (
  gaps: readonly GapInput[] | undefined,
  walls: WallRec[],
  frames: Array<Frame | null>,
  notes: Note[]
): { cuts: GapCut[][], frames: GapFrame[] } {
  const byId = new Map<string, WallRec>()
  for (const w of walls) if (w.valid && !byId.has(w.id)) byId.set(w.id, w)
  const cuts: GapCut[][] = walls.map(() => [])
  const out: GapFrame[] = []
  for (const g of Array.isArray(gaps) ? gaps : []) {
    const id = String(g?.id)
    const w = byId.get(g?.wall)
    const f = w ? frames[w.index] : null
    if (!w || !f) {
      notes.push({ code: 'gap-wall-missing', gap: id, wall: g?.wall, message: `gap ${id}: its wall ${String(g?.wall)} is not a wall with a direction on this plan; ignored` })
      continue
    }
    if (!Number.isFinite(g.centre) || !Number.isFinite(g.width) || g.width <= 0) {
      notes.push({ code: 'gap-invalid', gap: id, wall: w.id, message: `gap ${id}: its centre or width is not a finite number, or its width is not above 0; ignored` })
      continue
    }
    const given = add(w.start, scale(normalize(sub(w.end, w.start)), g.centre))
    const t = toFrame(f, given).t
    out.push({ id, wall: w.id, centre: fromFrame(f, t, 0), direction: f.u, leftWidth: w.lw, rightWidth: w.rw })
    cuts[w.index].push({ id, lo: t - g.width / 2, hi: t + g.width / 2 })
  }
  return { cuts, frames: out }
}

/** The gaps' union, as intervals of t in increasing order. */
export function mergeCuts (cuts: GapCut[]): Array<[number, number]> {
  const sorted = cuts.map(c => [c.lo, c.hi] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: Array<[number, number]> = []
  for (const c of sorted) {
    const last = out[out.length - 1]
    if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1])
    else out.push([c[0], c[1]])
  }
  return out
}

/** The stretches of t the gaps leave, from -∞ to +∞. */
export function keptIntervals (merged: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let from = -Infinity
  for (const [lo, hi] of merged) {
    out.push([from, lo])
    from = hi
  }
  out.push([from, Infinity])
  return out
}

/** Notes a gap that runs past an end of the reference line or into a joined end. */
export function noteGaps (w: WallRec, f: Frame, cuts: GapCut[], lower: PL | number, upper: PL | number, notes: Note[]): void {
  const maxLo = typeof lower === 'number' ? lower : Math.max(...lower.map(p => p.t))
  const minHi = typeof upper === 'number' ? upper : Math.min(...upper.map(p => p.t))
  for (const c of cuts) {
    if (c.lo < -EPS || c.hi > f.L + EPS) {
      notes.push({ code: 'gap-past-wall-end', gap: c.id, wall: w.id, message: `gap ${c.id}: runs past an end of wall ${w.id}; cut as given` })
    } else if (c.lo < maxLo - EPS || c.hi > minHi + EPS) {
      notes.push({ code: 'gap-into-join', gap: c.id, wall: w.id, message: `gap ${c.id}: runs into a join of wall ${w.id}; cut as given` })
    }
  }
}
