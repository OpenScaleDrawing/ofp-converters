// The mark that says north is unknown: a "?" in the lower-right quarter of a
// compass's box, clear of the rose's stubs, quarters and circle and of the
// north arrow. Drawn over a compass pointing to 12 o'clock. New in this format.

import type { ItemDefinition } from '../define.ts'
import { atLeast } from '../define.ts'

export interface NorthUnknownParams {
  width: number
  length: number
}

export const northUnknown: ItemDefinition<NorthUnknownParams> = {
  type: 'northUnknown',
  params: [
    { name: 'width', unit: 'm', default: 0.5 },
    { name: 'length', unit: 'm', default: 0.5 },
  ],
  symbol: true,
  parts: ['labels'],
  draw(p) {
    const width = atLeast(p.width, 1e-4, 0.5)
    const length = atLeast(p.length, 1e-4, 0.5)
    return {
      primitives: [{
        kind: 'text', text: '?', at: { x: 0.22 * width, y: -0.22 * length }, height: 0.16 * Math.min(width, length),
        align: 'center', role: 'label', upright: true, part: 'labels',
      }],
    }
  },
}
