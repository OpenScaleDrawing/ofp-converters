// OpenFloorPlan's scale bar: a background, equal blocks filled alternately
// from the first, and an outline, about the origin. The bar runs along +X:
// `width` is its measured length, `length` its depth, the format's
// convention. No labels: each host adds its own below the bar. New in this
// format, and named apart from SimpleDraw's scale bar (`scale`), whose blocks
// follow its own bucketing.

import type { Env, ItemDefinition } from '../define.ts'
import { num, polygon } from '../define.ts'
import type { Primitive } from '../format.ts'

export interface OfpScaleBarParams {
  width: number
  length: number
  divisions: number
}

/**
 * The line weight as a fraction of the bar's depth, so it scales with the bar
 * rather than with the zoom: SimpleDraw's scale bar pen.
 */
export const OFP_SCALE_BAR_PEN_PER_DEPTH = 0.05

/** A positive finite number, or the fallback. */
const positive = (v: unknown, fallback: number): number => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback

/** The most blocks drawn. */
const MAX_DIVISIONS = 1000

export const ofpScaleBar: ItemDefinition<OfpScaleBarParams> = {
  type: 'ofpScaleBar',
  params: [
    { name: 'width', unit: 'm', default: 2 },
    { name: 'length', unit: 'm', default: 0.05 },
    { name: 'divisions', unit: 'count', default: 4 },
  ],
  inputs: [{ name: 'penPerDepth', default: OFP_SCALE_BAR_PEN_PER_DEPTH }],
  symbol: true,
  parts: ['background', 'blocks', 'outline'],
  draw(p, env: Env) {
    const barLen = positive(p.width, 2)
    const depth = positive(p.length, 0.05)
    const divisions = Math.min(MAX_DIVISIONS, Math.max(1, Math.round(num(p.divisions, 4))))
    const halfW = barLen / 2, halfD = depth / 2
    const pen = depth * Math.max(0, num(env.penPerDepth, OFP_SCALE_BAR_PEN_PER_DEPTH))
    const rect = (x0: number, x1: number) =>
      polygon({ points: [{ x: x0, y: -halfD }, { x: x1, y: -halfD }, { x: x1, y: halfD }, { x: x0, y: halfD }] })

    const primitives: Primitive[] = [
      // Behind the blocks, so the canvas grid does not show through the empty ones.
      { ...rect(-halfW, halfW), fill: { role: 'ground' }, part: 'background' },
    ]
    const step = barLen / divisions
    for (let i = 0; i < divisions; i += 2) {
      const x0 = -halfW + i * step
      const x1 = i + 1 === divisions ? halfW : -halfW + (i + 1) * step
      primitives.push({ ...rect(x0, x1), fill: { role: 'ink' }, part: 'blocks' })
    }
    if (pen > 0) {
      primitives.push({ ...rect(-halfW, halfW), stroke: { role: 'outline', side: 'inside', width: pen }, part: 'outline' })
    }
    return { primitives }
  },
}
