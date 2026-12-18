// Placeholder tokens. A text with a `reference` shows the sizes of the element it
// names in place of its tokens, in the drawing's display units, computed whenever
// it is drawn; OFP labels hold literal text, so the export writes the text as it
// currently shows, and the template comes back through the residue.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { roundTo } from '../../util/round.ts'
import { ARCH_MIN_TOP, WALL_TOP } from '../constants.ts'
import { ELEMENT_ARRAYS } from '../load.ts'
import { doorHeight, doorKindOf, openingContext, type OpeningContext } from './openings.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

// The drawing a text is resolved in: its display units, its elements by id (the
// first element with each id, in the format's array order), and its door defaults.
export interface TokenContext {
  units: string
  elements: ReadonlyMap<string, JsonObject>
  opening: OpeningContext
}

const UNITS = new Set(['m', 'cm', 'mm', 'in', 'ft'])

export function tokenContext (view: JsonObject): TokenContext {
  const data = isJsonObject(view.data) ? view.data : {}
  const elements = new Map<string, JsonObject>()
  for (const list of ELEMENT_ARRAYS) {
    for (const el of Array.isArray(data[list]) ? data[list] : []) {
      if (isJsonObject(el) && typeof el.id === 'string' && !elements.has(el.id)) elements.set(el.id, el)
    }
  }
  const units = typeof view.units === 'string' && UNITS.has(view.units) ? view.units : 'm'
  return { units, elements, opening: openingContext(view) }
}

// Whether a text's tokens are live: it names an element by a non-empty string.
export const hasReference = (t: JsonObject): boolean => typeof t.reference === 'string' && t.reference !== ''

// The element a text's `reference` names, if the drawing holds one.
export function referenced (t: JsonObject, ctx: TokenContext): JsonObject | undefined {
  return hasReference(t) ? ctx.elements.get(t.reference as string) : undefined
}

const INCH = 0.0254

// The one rounding rule every token value is shown by, in every unit and of either
// sign: `roundTo`, which rounds the double nearest to x * 10^places half up (towards
// +infinity), so that 0.0045 m shows as 0.005 m, -0.0005 m as 0 m and -0.15 in as
// -0.1 in. SimpleDraw's own rule at
// half-way values is not known; this one is kept in one place so that it can be
// changed in one place.
export const tokenRound = (x: number, places: number): number => roundTo(x, places)

// A length in metres as a token shows it in `units`: metres to three decimals,
// centimetres to one, millimetres whole, inches to one decimal, and feet and inches
// with the inches to one decimal. Trailing zeros are not shown. Feet and inches
// round the signed inches, then split what is left into feet and inches.
export function formatLength (metres: number, units: string): string {
  const show = (x: number, places: number): string => String(tokenRound(x, places))
  switch (units) {
    case 'cm': return `${show(metres * 100, 1)} cm`
    case 'mm': return `${show(metres * 1000, 0)} mm`
    case 'in': return `${show(metres / INCH, 1)}"`
    case 'ft': {
      const total = tokenRound(metres / INCH, 1)
      const feet = Math.floor(Math.abs(total) / 12)
      const inches = tokenRound(Math.abs(total) - feet * 12, 1)
      return `${total < 0 ? '-' : ''}${feet}'-${String(inches)}"`
    }
    default: return `${show(metres, 3)} m`
  }
}

const SHAPE_TYPES = new Set(['oblong', 'ellipse', 'grid', 'trapezoid'])
const SHAPE_TOKENS = new Set(['a', 'p', 'b', 't', 'sl', 'sr', 's'])

// Whether an element is a shape, some of whose tokens are read from its outline,
// which is converted with the shapes.
export const isShape = (el: JsonObject): boolean => el.type === 'item' && typeof el.itemType === 'string' && SHAPE_TYPES.has(el.itemType)

// What a door's `{h}` shows: its own height, else the drawing's default, at most
// the wall's top; an arch's apex, its height clamped to the arch's range.
function doorTokenHeight (door: JsonObject, ctx: TokenContext): number {
  const attrs = isJsonObject(door.itemAttributes) ? door.itemAttributes : {}
  const h = isNumber(attrs.height) ? attrs.height : doorHeight(ctx.opening)
  if (doorKindOf(door) === 'arch') return Math.min(WALL_TOP, Math.max(ARCH_MIN_TOP, h))
  return Math.min(WALL_TOP, h)
}

// The length a token names on an element, or undefined when it has none there, so
// that it shows as typed.
function tokenValue (token: string, el: JsonObject, ctx: TokenContext): number | undefined {
  if (el.type === 'item') {
    if (SHAPE_TOKENS.has(token)) {
      // Areas, perimeters and a trapezoid's sides are computed from the shape's
      // outline, which is converted with the shapes.
      if (isShape(el)) throw new Error(`the {${token}} token of a shape is not converted yet`)
      return undefined
    }
    const v = token === 'w' ? el.width : token === 'l' || token === 'h' ? el.length : undefined
    return isNumber(v) ? v : undefined
  }
  if (el.type === 'lineItem' && (el.itemType === 'door' || el.itemType === 'window')) {
    if (token === 'w') return isNumber(el.width) ? el.width : undefined
    if (token === 'h' && el.itemType === 'door') return doorTokenHeight(el, ctx)
  }
  return undefined
}

const TOKEN = /^\{(sl|sr|w|l|h|a|p|b|t|s)\}/
const TOKENS = /\{(sl|sr|w|l|h|a|p|b|t|s)\}/g

// The tokens a shown text holds as typed, in order.
export const tokensShownAsTyped = (shown: string): string[] => shown.match(TOKENS) ?? []

// A text's content as SimpleDraw shows it. Without a reference it is shown as
// typed. With one, `\{` shows `{` and `\\` shows `\`, and each token with a value
// on the element named shows that value; a token with none, an unknown token and
// an unclosed `{` show as typed.
export function shownContent (t: JsonObject, ctx: TokenContext): string {
  const content = typeof t.content === 'string' ? t.content : ''
  if (!hasReference(t)) return content
  const el = referenced(t, ctx)
  let out = ''
  let i = 0
  while (i < content.length) {
    const c = content[i]
    if (c === '\\' && (content[i + 1] === '{' || content[i + 1] === '\\')) {
      out += content[i + 1]
      i += 2
      continue
    }
    if (c === '{' && el !== undefined) {
      const m = TOKEN.exec(content.slice(i))
      const v = m === null ? undefined : tokenValue(m[1], el, ctx)
      if (m !== null && v !== undefined) {
        out += formatLength(v, ctx.units)
        i += m[0].length
        continue
      }
    }
    out += c
    i++
  }
  return out
}
