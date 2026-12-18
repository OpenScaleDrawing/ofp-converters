// Copied from SimpleDraw src/data/vector-items/definitions/compass-rose.ts, taken 2026-12-18. Changes:
// paint by role, and the parts needle, needleShaft and quarters; see FORMAT-NOTES.md.

// The compass rose: a circle crossed by its two diameters, with two opposite
// quarters filled, three short stubs, and a long north arrow topped by the
// north label. +Y is north in the item frame.
//
// The layout is the one the rose has always had: a cluster sized by the width,
// dropped low in a tall box so the arrow fills it, and a "needle in a circle"
// when the box is too short for the arrow to clear the circle.

import type { Env, ItemDefinition } from '../define.ts'
import { atLeast, num, polygon } from '../define.ts'
import type { PathPrimitive, Primitive, RoleStroke, Vec } from '../format.ts'
import { charProxyEm } from '../label-em.ts'

export interface CompassRoseParams {
  width: number
  length: number
  northLabel: string
  /** Declared so a saved rose's colours still have a home; the mapping paints by role. */
  strokeColor: string
  fillColor: string
  bgColor: string
}

/**
 * The line weight as a fraction of the circle's radius, so it scales with the
 * rose rather than with the zoom. An input so the bulk-render page can show it
 * beside other weights.
 */
export const COMPASS_ROSE_PEN_PER_RADIUS = 0.08

export interface CompassLayout {
  r: number
  yCenter: number
  stubTip: number
  arrowStartY: number
  arrowTipY: number
  arrowBaseY: number
  arrowHalfWidth: number
  dropQuarters: boolean
  labelHeight: number
  labelY: number
}

export function compassLayout(width: number, length: number): CompassLayout {
  const r = width / 6
  // The cluster (circle and stubs) has half-height width/2, clamped to fit a
  // wide-short box, and drops by half the box's excess height.
  const effHalf = Math.min(width / 2, length / 2)
  const yLimit = Math.max(length / 2 - effHalf, 0)
  const yCenter = Math.max(-yLimit, Math.min(yLimit, (width - length) / 2))
  const labelHeight = Math.max(width, length) * 0.09
  const topBand = labelHeight * 1.4
  const circleTop = yCenter + r
  let arrowTipY = length / 2 - topBand
  // Too short for the arrow to clear the circle: the arrow runs from the
  // center to the circle's top, and the quarters are left out.
  const needleMode = arrowTipY <= circleTop
  if (needleMode) arrowTipY = circleTop
  const arrowBaseY = arrowTipY - r
  return {
    r, yCenter, stubTip: effHalf,
    arrowStartY: needleMode ? yCenter : circleTop, arrowTipY, arrowBaseY, arrowHalfWidth: r * 0.5,
    dropQuarters: arrowBaseY < circleTop - 1e-6,
    labelHeight, labelY: length / 2 - topBand / 2,
  }
}

/** A filled quarter of the circle, from angle `start` counterclockwise. */
function quarterSector(center: Vec, r: number, start: number): PathPrimitive {
  return {
    kind: 'path', start: center, closed: true,
    segments: [
      { kind: 'line', to: { x: center.x + r * Math.cos(start), y: center.y + r * Math.sin(start) } },
      { kind: 'arc', center, sweep: Math.PI / 2 },
    ],
  }
}

export const compassRose: ItemDefinition<CompassRoseParams> = {
  type: 'compassRose',
  params: [
    { name: 'width', unit: 'm', default: 0.5 },
    { name: 'length', unit: 'm', default: 1 },
    { name: 'northLabel', unit: 'text', default: 'N' },
    { name: 'strokeColor', unit: 'color', default: '#000000' },
    { name: 'fillColor', unit: 'color', default: '#000000' },
    { name: 'bgColor', unit: 'color', default: '#ffffff' },
  ],
  inputs: [{ name: 'penPerRadius', default: COMPASS_ROSE_PEN_PER_RADIUS }],
  symbol: true,
  parts: ['background', 'quarters', 'needle', 'outline', 'needleShaft', 'labels'],
  draw(p, env: Env) {
    const width = atLeast(p.width, 1e-4, 0.5)
    const length = atLeast(p.length, 1e-4, 1)
    const L = compassLayout(width, length)
    const { r, yCenter } = L
    const c = { x: 0, y: yCenter }
    const pen = r * Math.max(0, num(env.penPerRadius, COMPASS_ROSE_PEN_PER_RADIUS))

    const out: Primitive[] = [
      // Under the rose, so the canvas grid does not show through.
      { kind: 'circle', center: c, radius: r, fill: { role: 'ground' }, part: 'background' },
    ]
    if (!L.dropQuarters) {
      const quarters = { fill: { role: 'ink' as const }, part: 'quarters' }
      out.push({ ...quarterSector(c, r, Math.PI / 2), ...quarters }, { ...quarterSector(c, r, 3 * Math.PI / 2), ...quarters })
    }
    out.push({
      ...polygon({ points: [{ x: 0, y: L.arrowTipY }, { x: -L.arrowHalfWidth, y: L.arrowBaseY }, { x: L.arrowHalfWidth, y: L.arrowBaseY }] }),
      fill: { role: 'ink' }, part: 'needle',
    })

    if (pen > 0) {
      // The rose's own pen: it scales with the rose, not with the drawing's line width.
      const stroke: RoleStroke = { role: 'outline', width: pen }
      const line = (from: Vec, to: Vec, part = 'outline'): Primitive => ({ kind: 'line', from, to, stroke, part })
      // Inside the radius, so the line stays within the background and the quarters.
      out.push({ kind: 'circle', center: c, radius: r, stroke: { ...stroke, side: 'inside' }, part: 'outline' })
      // With the quarters drawn, their edges are the diameters. A line of real
      // width centered on an edge would show only on the white side, so the
      // filled quarters would look larger than the white ones.
      if (L.dropQuarters) {
        out.push(
          line({ x: -r, y: yCenter }, { x: r, y: yCenter }),
          line({ x: 0, y: yCenter - r }, { x: 0, y: yCenter + r }),
        )
      }
      out.push(
        line({ x: -r, y: yCenter }, { x: -L.stubTip, y: yCenter }),
        line({ x: r, y: yCenter }, { x: L.stubTip, y: yCenter }),
        line({ x: 0, y: yCenter - r }, { x: 0, y: yCenter - L.stubTip }),
      )
      // The shaft stops where the arrowhead starts: a shaft of real width run to
      // the tip would stand out of the head's last stretch.
      if (L.arrowBaseY - L.arrowStartY > 0) out.push(line({ x: 0, y: L.arrowStartY }, { x: 0, y: L.arrowBaseY }, 'needleShaft'))
    }

    // A stored '' means no label.
    const label = typeof p.northLabel === 'string' ? p.northLabel : 'N'
    if (label !== '') {
      out.push({
        kind: 'text', text: label, at: { x: 0, y: L.labelY }, height: charProxyEm(label, L.labelHeight),
        align: 'center', role: 'label', upright: true, part: 'labels',
      })
    }
    return { primitives: out }
  },
}
