// The caller's paint, resolved once per drawing. Colours are passed through as
// given; only their type is checked.

import { DASH_PATTERNS } from './dash.ts'
import { isRecord, MAX_LENGTH, type Report } from './guard.ts'
import type { DashName, StrokePaint } from './types.ts'

/** Interior detail (glass, glazed and railing leaves, slide arrows) is never
 *  stroked wider than this, so it stays thinner than the lines around it. */
export const INTERIOR_WIDTH = 0.004

export interface Paint {
  stroke: string
  fill: string | null
  background: string | null
  /** Stroke of an opening's parts over the wall fill. */
  inWall: string
  width: number
  dash: DashName
}

const DASHES = Object.keys(DASH_PATTERNS) as DashName[]

function colour (r: Report, x: unknown, name: string, fallback: string | null, nullable: boolean): string | null {
  if (x === undefined) return fallback
  if (typeof x === 'string') return x
  if (x === null && nullable) return null
  r.note('invalid-value', `paint.${name} is not a colour string, so the default is used.`)
  return fallback
}

export function resolvePaint (r: Report, x: unknown, defaultWidth: number): Paint {
  const p = isRecord(x) ? x : {}
  if (x !== undefined && !isRecord(x)) r.note('invalid-value', 'paint is not an object, so the default paint is used.')
  const stroke = colour(r, p.stroke, 'stroke', '#000000', false) as string
  const fill = colour(r, p.fill, 'fill', '#000000', true)
  const background = colour(r, p.background, 'background', '#ffffff', true)
  const inWallGiven = colour(r, p.inWall, 'inWall', null, true)
  let width = defaultWidth
  if (p.width !== undefined) {
    if (typeof p.width === 'number' && Number.isFinite(p.width) && p.width > 0) {
      width = Math.min(p.width, MAX_LENGTH)
      if (p.width > MAX_LENGTH) r.note('invalid-value', `paint.width ${p.width} is over the limit of ${MAX_LENGTH} m, so ${MAX_LENGTH} m is used.`)
    } else {
      r.note('invalid-value', `paint.width is not a positive finite number, so the default ${defaultWidth} m is used.`)
    }
  }
  let dash: DashName = 'solid'
  if (p.dash !== undefined) {
    if (DASHES.includes(p.dash as DashName)) dash = p.dash as DashName
    else r.note('unknown-value', 'paint.dash is not a known dash name, so solid is used.')
  }
  return { stroke, fill, background, inWall: inWallGiven ?? background ?? stroke, width, dash }
}

export const strokeOf = (color: string, width: number, dash: DashName): StrokePaint => ({ color, width, dash })
