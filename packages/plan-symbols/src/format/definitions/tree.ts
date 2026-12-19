// A tree: its canopy as a ring of overlapping leafy lobes inscribed in its
// rectangle (OFP gives a tree's width and depth as its canopy's), and its
// trunk, under the canopy, as a hidden circle at the centre.
//
// Each lobe is an arc of its own circle. Neighbouring circles cross at right
// angles, and at each joint one lobe stops on the other, which runs on a
// little past it: a T. Which of the two runs on alternates in a fixed pattern,
// as do the lobes' sizes, so the canopy looks drawn by hand and still draws
// the same every time.

import type { Primitive, Vec } from '../format.ts'
import { HIDDEN_INSIDE, OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'

/** The trunk's diameter, as a share of the canopy's. */
const TRUNK = 1 / 12

/** The lobes' relative sizes, anticlockwise from the back: one lobe each. */
export const LOBE_SIZES: readonly number[] = [1, 0.8, 1.15, 0.9, 1.05, 0.75, 1.1, 0.95, 0.85, 1.2, 0.9]

/**
 * At each joint, anticlockwise from the back, which lobe runs on past it: the
 * earlier one (`true`), or the later one, back into the earlier (`false`).
 */
export const RUNS_ON: readonly boolean[] = [true, true, false, true, false, false, true, true, false, true, false]

/** How far a lobe runs on past a joint, as a share of its span between its joints: the joint is 7/8 of the way along. */
export const RUN_ON = 1 / 7

interface Lobe { center: Vec, radius: number }

/**
 * The angle between the centres of two lobe circles that cross at right
 * angles, each reaching out to `canopy`: radii `a` and `b`.
 */
function gap(canopy: number, a: number, b: number): number {
  const da = canopy - a
  const db = canopy - b
  const cos = (da * da + db * db - a * a - b * b) / (2 * da * db)
  return Math.acos(Math.max(-1, Math.min(1, cos)))
}

/**
 * The lobe circles for a canopy of radius `canopy`: sized by `LOBE_SIZES`
 * times one scale, found so the gaps between neighbours close the ring.
 */
export function canopyLobes(canopy: number): Lobe[] {
  const n = LOBE_SIZES.length
  const total = (k: number): number => {
    let sum = 0
    for (let i = 0; i < n; i++) sum += gap(canopy, k * LOBE_SIZES[i] * canopy, k * LOBE_SIZES[(i + 1) % n] * canopy)
    return sum
  }
  // The total grows with the scale; the largest lobe stays inside the canopy's centre.
  let lo = 0
  let hi = 0.5 / Math.max(...LOBE_SIZES)
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (total(mid) < 2 * Math.PI) lo = mid
    else hi = mid
  }
  const k = (lo + hi) / 2
  const lobes: Lobe[] = []
  let angle = Math.PI / 2
  for (let i = 0; i < n; i++) {
    const radius = k * LOBE_SIZES[i] * canopy
    const d = canopy - radius
    lobes.push({ center: { x: d * Math.cos(angle), y: d * Math.sin(angle) }, radius })
    angle += gap(canopy, radius, k * LOBE_SIZES[(i + 1) % n] * canopy)
  }
  return lobes
}

/** Where two crossing lobe circles meet on the canopy's outer side. */
function outerCrossing(a: Lobe, b: Lobe): Vec {
  const dx = b.center.x - a.center.x
  const dy = b.center.y - a.center.y
  const d = Math.hypot(dx, dy)
  const along = (d * d + a.radius * a.radius - b.radius * b.radius) / (2 * d)
  const across = Math.sqrt(Math.max(0, a.radius * a.radius - along * along))
  const mx = a.center.x + along * dx / d
  const my = a.center.y + along * dy / d
  const p = { x: mx - across * dy / d, y: my + across * dx / d }
  const q = { x: mx + across * dy / d, y: my - across * dx / d }
  return Math.hypot(p.x, p.y) >= Math.hypot(q.x, q.y) ? p : q
}

/** The canopy's lobes as arcs, anticlockwise, each running on past the joints `RUNS_ON` gives it. */
export function canopyArcs(canopy: number): Array<{ center: Vec, radius: number, start: number, sweep: number }> {
  const lobes = canopyLobes(canopy)
  const n = lobes.length
  const joints = lobes.map((l, i) => outerCrossing(l, lobes[(i + 1) % n]))
  return lobes.map((l, i) => {
    const from = joints[(i + n - 1) % n]
    const to = joints[i]
    const start = Math.atan2(from.y - l.center.y, from.x - l.center.x)
    let span = Math.atan2(to.y - l.center.y, to.x - l.center.x) - start
    while (span <= 0) span += 2 * Math.PI
    const before = RUNS_ON[(i + n - 1) % n] ? 0 : span * RUN_ON
    const after = RUNS_ON[i] ? span * RUN_ON : 0
    return { center: l.center, radius: l.radius, start: start - before, sweep: span + before + after }
  })
}

export const tree = roleFurnitureDefinition('tree', { width: 3, length: 3 }, [], ({ w, l }): Primitive[] => {
  const r = Math.min(w, l) / 2
  return [
    ...canopyArcs(r).map((a): Primitive => ({ kind: 'arc', ...a, stroke: OUTLINE_INSIDE })),
    { kind: 'circle', center: { x: 0, y: 0 }, radius: r * TRUNK, stroke: HIDDEN_INSIDE },
  ]
})
