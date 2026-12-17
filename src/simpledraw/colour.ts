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
