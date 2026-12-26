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

// A 2D colour as SimpleDraw draws it: as `ofpColour`, but a hex colour with an alpha
// is white, since three reads only three or six hex digits and every 2D colour starts
// from white. A 3D colour keeps `ofpColour`'s reading, the alpha dropped.
export function drawnColour (v: Json | undefined): string | undefined {
  if (typeof v === 'string' && /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(v)) return '#ffffff'
  return ofpColour(v)
}

// A wall's colour as the app's style string reads it (`color: <value>;`): the text
// before the first `;`, trimmed, and of a functional form what runs to its first `)`.
// `traced` is false where text follows the `;`, since what SimpleDraw does with it is not
// known. `value` is undefined where that text holds a `:` and so starts another property:
// what is then drawn is not known at all.
export function styleStringColour (v: string): { value: string | undefined, traced: boolean } {
  const semi = v.indexOf(';')
  const after = semi < 0 ? '' : v.slice(semi + 1)
  if (after.includes(':')) return { value: undefined, traced: false }
  const read = (semi < 0 ? v : v.slice(0, semi)).trim()
  const fn = /^(\w+)\(([^)]*)\)/.exec(read)
  return { value: fn !== null ? fn[0] : read, traced: after.trim() === '' }
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0')
const hexOf = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`

const ALPHA = '(\\s*,\\s*\\d*\\.?\\d+)?\\s*'
const RGB_INTEGERS = new RegExp(`^\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)${ALPHA}$`)
const RGB_PERCENTS = new RegExp(`^\\s*(\\d+)%\\s*,\\s*(\\d+)%\\s*,\\s*(\\d+)%${ALPHA}$`)
const HSL_PARTS = new RegExp(`^\\s*(\\d*\\.?\\d+)\\s*,\\s*(\\d*\\.?\\d+)%\\s*,\\s*(\\d*\\.?\\d+)%${ALPHA}$`)

// The HSL conversion is done in exact fractions, so that a channel that is exactly
// a half is rounded up, as the mapping says, and never down by a floating-point
// error (hsl(30,100%,50%)'s green is 127.5, which floating point makes 127.4999…).
interface Fraction { n: bigint, d: bigint }
const frac = (n: bigint, d = 1n): Fraction => ({ n, d })
const add = (a: Fraction, b: Fraction): Fraction => frac(a.n * b.d + b.n * a.d, a.d * b.d)
const subtract = (a: Fraction, b: Fraction): Fraction => frac(a.n * b.d - b.n * a.d, a.d * b.d)
const times = (a: Fraction, b: Fraction): Fraction => frac(a.n * b.n, a.d * b.d)
const below = (a: Fraction, b: Fraction): boolean => a.n * b.d < b.n * a.d
const atMost = (a: Fraction, b: Fraction): boolean => !below(b, a)
const ZERO = frac(0n)
const ONE = frac(1n)
const unitRange = (a: Fraction): Fraction => (below(a, ZERO) ? ZERO : below(ONE, a) ? ONE : a)

// A decimal as written (digits, with at most one point), exactly.
function decimal (s: string): Fraction {
  const [whole, part = ''] = s.split('.')
  return frac(BigInt(`${whole}${part}` || '0'), 10n ** BigInt(part.length))
}

// A fraction of 0 to 1 as a channel of 0 to 255: the nearest, halves up.
function channel (unit: Fraction): number {
  const u = unitRange(unit)
  return Number((2n * u.n * 255n + u.d) / (2n * u.d))
}

// One channel of an HSL colour, for the hue's third `t` (the usual conversion, with
// `p` the lower and `q` the upper of the two lightness bounds).
function hueChannel (p: Fraction, q: Fraction, t: Fraction): Fraction {
  const u = below(t, ZERO) ? add(t, ONE) : below(ONE, t) ? subtract(t, ONE) : t
  const six = times(subtract(q, p), frac(6n))
  if (below(u, frac(1n, 6n))) return add(p, times(six, u))
  if (below(u, frac(1n, 2n))) return q
  if (below(u, frac(2n, 3n))) return add(p, times(six, subtract(frac(2n, 3n), u)))
  return p
}

// A CSS functional colour as the app reads it: the colour it draws in, as
// `#rrggbb`, and whether it was written with an alpha (which is dropped); or
// undefined when the value is not one the app reads: `rgb(r,g,b)` and `rgba(...)`
// with comma-separated integers or integer percentages, and `hsl(h,s%,l%)` and
// `hsla(...)`. A component above its range is limited to it. Each channel is
// rounded to the nearest of 256, halves up.
export function colourFunction (v: Json | undefined): { colour: string, alpha: boolean } | undefined {
  if (typeof v !== 'string') return undefined
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(v)
  if (m === null) return undefined
  if (m[1].startsWith('rgb')) {
    const ints = RGB_INTEGERS.exec(m[2])
    if (ints !== null) return { colour: hexOf(...([1, 2, 3].map(i => Math.min(255, parseInt(ints[i], 10))) as [number, number, number])), alpha: ints[4] !== undefined }
    const pcts = RGB_PERCENTS.exec(m[2])
    if (pcts !== null) return { colour: hexOf(...([1, 2, 3].map(i => channel(frac(BigInt(pcts[i]), 100n))) as [number, number, number])), alpha: pcts[4] !== undefined }
    return undefined
  }
  const hsl = HSL_PARTS.exec(m[2])
  if (hsl === null) return undefined
  const turn = decimal(hsl[1])
  const h = frac(turn.n % (360n * turn.d), 360n * turn.d)
  const s = unitRange(times(decimal(hsl[2]), frac(1n, 100n)))
  const l = unitRange(times(decimal(hsl[3]), frac(1n, 100n)))
  const alpha = hsl[4] !== undefined
  if (s.n === 0n) return { colour: hexOf(channel(l), channel(l), channel(l)), alpha }
  const upper = atMost(l, frac(1n, 2n)) ? times(l, add(ONE, s)) : subtract(add(l, s), times(l, s))
  const lower = subtract(times(frac(2n), l), upper)
  const third = frac(1n, 3n)
  return { colour: hexOf(channel(hueChannel(lower, upper, add(h, third))), channel(hueChannel(lower, upper, h)), channel(hueChannel(lower, upper, subtract(h, third)))), alpha }
}

// The colour a CSS functional colour draws in, as `#rrggbb` (see colourFunction).
export const functionalColour = (v: Json | undefined): string | undefined => colourFunction(v)?.colour
