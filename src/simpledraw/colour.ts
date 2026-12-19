// Colours. SimpleDraw stores a colour as a string: normally `#rrggbb`, but `#rgb`,
// an alpha byte and, in 3D fields, a CSS colour name also occur, and the load does
// not check 2D colours. OFP holds `#rrggbb` only.

import type { Json } from '../util/json.ts'
import { CSS_COLOURS } from './css-colours.ts'
import { isLoadableColour } from './load.ts'

// A colour as the colour it names: a CSS name as its hex value, `#rgb` as
// `#rrggbb`, without regard to case. A colour with an alpha byte keeps it, so it
// never equals one without (whether the app draws the alpha is not known).
// Anything that is not a colour is returned as it is.
export function colourKey (v: Json | undefined): Json | undefined {
  if (typeof v !== 'string' || !isLoadableColour(v)) return v
  const s = v.toLowerCase()
  if (Object.hasOwn(CSS_COLOURS, s)) return CSS_COLOURS[s]
  return /^#[0-9a-f]{3,4}$/.test(s) ? `#${[...s.slice(1)].map(c => c + c).join('')}` : s
}

// The colour OFP core holds for a stored one: `#rrggbb`, lower case, with `#rgb`
// expanded, a CSS name replaced by its value and an alpha byte dropped. A value
// that names no colour (a hex string of five or seven digits, say) has none.
export function ofpColour (v: Json | undefined): string | undefined {
  const k = colourKey(v)
  if (typeof k !== 'string' || typeof v !== 'string' || !isLoadableColour(v)) return undefined
  if (/^#[0-9a-f]{6}$/.test(k)) return k
  if (/^#[0-9a-f]{8}$/.test(k)) return k.slice(0, 7)
  return undefined
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0')
const hexOf = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`

const ALPHA = '(?:\\s*,\\s*\\d*\\.?\\d+)?\\s*'
const RGB_INTEGERS = new RegExp(`^\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)${ALPHA}$`)
const RGB_PERCENTS = new RegExp(`^\\s*(\\d+)%\\s*,\\s*(\\d+)%\\s*,\\s*(\\d+)%${ALPHA}$`)
const HSL_PARTS = new RegExp(`^\\s*(\\d*\\.?\\d+)\\s*,\\s*(\\d*\\.?\\d+)%\\s*,\\s*(\\d*\\.?\\d+)%${ALPHA}$`)

const channel = (unit: number): number => Math.round(Math.min(1, Math.max(0, unit)) * 255)

// One channel of an HSL colour, for the hue's third `t` (the usual conversion, with
// `p` the lower and `q` the upper of the two lightness bounds).
function hueChannel (p: number, q: number, t: number): number {
  const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t
  if (u < 1 / 6) return p + (q - p) * 6 * u
  if (u < 1 / 2) return q
  if (u < 2 / 3) return p + (q - p) * 6 * (2 / 3 - u)
  return p
}

// The colour a CSS functional colour draws in, as `#rrggbb`, or undefined when
// the value is not one the app reads: `rgb(r,g,b)` and `rgba(...)` with
// comma-separated integers or integer percentages, and `hsl(h,s%,l%)` and
// `hsla(...)`. The alpha is dropped. A component above its range is limited to it.
// Each channel is rounded to the nearest of 256, halves up.
export function functionalColour (v: Json | undefined): string | undefined {
  if (typeof v !== 'string') return undefined
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(v)
  if (m === null) return undefined
  if (m[1].startsWith('rgb')) {
    const ints = RGB_INTEGERS.exec(m[2])
    if (ints !== null) return hexOf(...([1, 2, 3].map(i => Math.min(255, parseInt(ints[i], 10))) as [number, number, number]))
    const pcts = RGB_PERCENTS.exec(m[2])
    if (pcts !== null) return hexOf(...([1, 2, 3].map(i => channel(Math.min(100, parseInt(pcts[i], 10)) / 100)) as [number, number, number]))
    return undefined
  }
  const hsl = HSL_PARTS.exec(m[2])
  if (hsl === null) return undefined
  const h = (((parseFloat(hsl[1]) / 360) % 1) + 1) % 1
  const s = Math.min(1, Math.max(0, parseFloat(hsl[2]) / 100))
  const l = Math.min(1, Math.max(0, parseFloat(hsl[3]) / 100))
  if (s === 0) return hexOf(channel(l), channel(l), channel(l))
  const upper = l <= 0.5 ? l * (1 + s) : l + s - l * s
  const lower = 2 * l - upper
  return hexOf(channel(hueChannel(lower, upper, h + 1 / 3)), channel(hueChannel(lower, upper, h)), channel(hueChannel(lower, upper, h - 1 / 3)))
}
