// A definition in the shared format that draws one primitive of every kind,
// painted by role only, for the tests of the format's checks and of lowering.

import { LINE_WIDTH_INPUTS, nominalLineWidth, polygon, type ItemDefinition } from '../../../src/format/define.ts'
import type { Primitive, RoleStroke } from '../../../src/format/format.ts'

const outline = (side: RoleStroke['side']): RoleStroke => ({ role: 'outline', side })

export const roleShapes: ItemDefinition = {
  type: 'roleShapes',
  params: [],
  inputs: LINE_WIDTH_INPUTS,
  parts: ['fill', 'stroke', 'text', 'icon'],
  draw (_p, env) {
    const lw = nominalLineWidth(env)
    const primitives: Primitive[] = [
      { kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0.1, stroke: outline('inside') },
      { kind: 'line', from: { x: 0.1, y: 0.5 }, to: { x: 1.9, y: 0.5 }, stroke: { role: 'detail', weight: 'fine' } },
      { kind: 'polyline', points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.3 }, { x: 0.6, y: 0.2 }], closed: false, stroke: { role: 'outline' } },
      { kind: 'polyline', points: [{ x: 0.2, y: 0.6 }, { x: 0.4, y: 0.6 }, { x: 0.4, y: 0.8 }], closed: true, stroke: outline('outside') },
      polygon({ points: [{ x: 1, y: 0.1 }, { x: 1.2, y: 0.1 }, { x: 1.1, y: 0.3 }], stroke: { role: 'hidden', side: 'centered' } }),
      { kind: 'arc', center: { x: 1.5, y: 0.5 }, radius: 0.2, start: 0, sweep: Math.PI, stroke: { role: 'detail', side: 'inside' } },
      { kind: 'circle', center: { x: 1.5, y: 0.5 }, radius: 0.1, fill: { role: 'ink' }, stroke: outline('inside') },
      { kind: 'ellipse', center: { x: 0.5, y: 0.5 }, rx: 0.2, ry: 0.1, rotation: 0.3, fill: { role: 'ground' } },
      { kind: 'ellipse', center: { x: 0.5, y: 0.5 }, rx: 0.1, ry: 0.1, rotation: 0, stroke: outline('centered') },
      { kind: 'ellipseArc', center: { x: 0.5, y: 0.5 }, rx: 0.3, ry: 0.15, rotation: 0.2, start: 0.1, sweep: 2, stroke: { role: 'mark' }, drawingOnly: true },
      { kind: 'cubic', start: { x: 0.1, y: 0.1 }, segments: [{ c1: { x: 0.2, y: 0.4 }, c2: { x: 0.3, y: 0.4 }, to: { x: 0.4, y: 0.1 } }], stroke: { role: 'detail', weight: 'ultraFine' } },
      {
        kind: 'path', start: { x: 1.6, y: 0.1 }, closed: true, stroke: outline('inside'),
        segments: [{ kind: 'line', to: { x: 1.9, y: 0.1 } }, { kind: 'arc', center: { x: 1.9, y: 0.2 }, sweep: Math.PI }, { kind: 'line', to: { x: 1.6, y: 0.3 } }]
      },
      { kind: 'line', from: { x: 0, y: lw }, to: { x: 2, y: lw }, stroke: { role: 'mark' }, drawingOnly: true },
      { kind: 'circle', center: { x: 1, y: 0.7 }, radius: 0.1, fill: { role: 'ink', holes: [{ kind: 'circle', center: { x: 1, y: 0.7 }, radius: 0.08 }] }, part: 'icon' },
      { kind: 'line', from: { x: 1, y: 0.9 }, to: { x: 1.1, y: 0.9 }, stroke: { role: 'mark', width: 0.002 }, drawingOnly: true, part: 'icon' },
      { kind: 'text', text: 'N', at: { x: 1, y: 0.5 }, height: 0.1, align: 'left', role: 'label', fitWidth: 0.3 }
    ]
    return { primitives }
  }
}
