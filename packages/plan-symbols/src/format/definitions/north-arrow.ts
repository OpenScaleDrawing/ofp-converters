// A simple north arrow: a shaft, a filled arrowhead and the north label above
// it, in the box `width` across and `length` tall, centred on the origin. +Y
// is north in the item frame. New in this format; it shares the compass rose's
// label size and pen, so the two read as one family.

import type { Env, ItemDefinition } from '../define.ts'
import { atLeast, num, polygon } from '../define.ts'
import type { Primitive } from '../format.ts'
import { charProxyEm } from '../label-em.ts'
import { COMPASS_ROSE_PEN_PER_RADIUS } from './compass-rose.ts'

export interface NorthArrowParams {
  width: number
  length: number
  northLabel: string
}

export const northArrow: ItemDefinition<NorthArrowParams> = {
  type: 'northArrow',
  params: [
    { name: 'width', unit: 'm', default: 0.5 },
    { name: 'length', unit: 'm', default: 0.5 },
    { name: 'northLabel', unit: 'text', default: 'N' },
  ],
  // The rose's pen, as a fraction of a sixth of the width (the rose's radius).
  inputs: [{ name: 'penPerRadius', default: COMPASS_ROSE_PEN_PER_RADIUS }],
  symbol: true,
  parts: ['needle', 'needleShaft', 'labels'],
  draw(p, env: Env) {
    const width = atLeast(p.width, 1e-4, 0.5)
    const length = atLeast(p.length, 1e-4, 0.5)
    const pen = width / 6 * Math.max(0, num(env.penPerRadius, COMPASS_ROSE_PEN_PER_RADIUS))
    const baseY = 0.08 * length

    const out: Primitive[] = [{
      ...polygon({ points: [{ x: 0, y: 0.30 * length }, { x: -0.10 * width, y: baseY }, { x: 0.10 * width, y: baseY }] }),
      fill: { role: 'ink' }, part: 'needle',
    }]
    // The shaft stops where the arrowhead starts, as the rose's does.
    if (pen > 0) {
      out.push({
        kind: 'line', from: { x: 0, y: -0.40 * length }, to: { x: 0, y: baseY },
        stroke: { role: 'outline', width: pen }, part: 'needleShaft',
      })
    }
    // A stored '' means no label.
    const label = typeof p.northLabel === 'string' ? p.northLabel : 'N'
    if (label !== '') {
      out.push({
        kind: 'text', text: label, at: { x: 0, y: 0.41 * length },
        height: charProxyEm(label, Math.max(width, length) * 0.09),
        align: 'center', role: 'label', upright: true, part: 'labels',
      })
    }
    return { primitives: out }
  },
}
