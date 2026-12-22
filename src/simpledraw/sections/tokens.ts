// Placeholder tokens. A text with a `reference` shows the sizes of the element it
// names in place of its tokens, in the drawing's display units, computed whenever
// it is drawn; OFP labels hold literal text, so the export writes the text as it
// currently shows, and the template comes back through the residue.

import { isJsonObject, isTruthy, type Json, type JsonObject } from '../../util/json.ts'
import { roundTo } from '../../util/round.ts'
import { OPENING_MIN_HEIGHT, WALL_TOP } from '../constants.ts'
import { ELEMENT_ARRAYS } from '../load.ts'
import { cornerRadius, isFilled, isShape, trapezoidTop } from './shapes.ts'
import { doorHeight, openingContext, type OpeningContext } from './openings.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

// The drawing a text is resolved in: its display units, its elements by id (the
// first element with each id, in the format's array order), and its door defaults.
export interface TokenContext {
  units: string
  elements: ReadonlyMap<string, JsonObject>
  opening: OpeningContext
  // The older text renderer, which writes a square as a plain 2.
  legacyText: boolean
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
  return { units, elements, opening: openingContext(view), legacyText: isTruthy(view.legacyText) }
}

// Whether a text's tokens are live: it names an element by a non-empty string.
export const hasReference = (t: JsonObject): boolean => typeof t.reference === 'string' && t.reference !== ''

// The element a text's `reference` names, if the drawing holds one.
export function referenced (t: JsonObject, ctx: TokenContext): JsonObject | undefined {
  return hasReference(t) ? ctx.elements.get(t.reference as string) : undefined
}

const INCH = 0.0254

// The rounding every token value is shown by, in every unit and of either sign:
// SimpleDraw's `Math.round` to a fixed step, so a half-way value goes towards
// +infinity (0.0045 m shows as 0.005 m) and -0.0005 m shows as 0 m, never -0.
export const tokenRound = (x: number, places: number): number => roundTo(x, places)

// A length in metres as a token shows it in `units`, printed as a number, so with no
// trailing zeros: metres to the millimetre, centimetres to 0.1, millimetres whole,
// inches to 0.01, and feet and inches with the inches to 0.001. Feet and inches
// round the signed inches, then split what is left into feet and inches.
export function formatLength (metres: number, units: string): string {
  const show = (x: number, places: number): string => String(tokenRound(x, places))
  switch (units) {
    case 'cm': return `${show(metres * 100, 1)} cm`
    case 'mm': return `${show(metres * 1000, 0)} mm`
    case 'in': return `${show(metres / INCH, 2)}"`
    case 'ft': {
      const total = tokenRound(metres / INCH, 3)
      const feet = Math.floor(Math.abs(total) / 12)
      const inches = tokenRound(Math.abs(total) - feet * 12, 3)
      return `${total < 0 ? '-' : ''}${feet}'-${String(inches)}"`
    }
    default: return `${show(metres, 3)} m`
  }
}

// ---- A shape's own figures ------------------------------------------------------------

// A figure a token shows.
interface Figure { value: number, area?: boolean }

// Each family's area units, largest first, in m², and the least a value in the unit
// must be for the unit to be used; below every unit, the last is.
const AREA_UNITS = {
  metric: { threshold: 0.1, units: [['km', 1e6], ['m', 1], ['cm', 1e-4], ['mm', 1e-6]] },
  imperial: { threshold: 1, units: [['mi', 2589988.110336], ['ft', 0.09290304], ['in', 0.00064516]] }
} as const

// An area as a token shows it: in the largest unit of the drawing's family (inches or
// feet are imperial, anything else metric) in which it is at least the family's
// threshold, then a space and the unit, with trailing zeros. The decimals are chosen
// after rounding, at the precision each test would print: 2 if the value rounded to 0.01
// is under 10, else 1 if rounded to 0.1 it is under 100, else none (9.996 is `10.0`).
function formatArea (metres: number, ctx: TokenContext): string {
  const family = ctx.units === 'ft' || ctx.units === 'in' ? AREA_UNITS.imperial : AREA_UNITS.metric
  const [name, size] = family.units.find(([, u]) => metres / u >= family.threshold) ?? family.units[family.units.length - 1]
  const a = metres / size
  const places = Math.round(a * 100) / 100 < 10 ? 2 : Math.round(a * 10) / 10 < 100 ? 1 : 0
  return `${a.toFixed(places)} ${name}${ctx.legacyText ? '2' : '²'}`
}

// A whole ellipse's perimeter, by Ramanujan's second approximation.
function ellipsePerimeter (a: number, b: number): number {
  if (a + b === 0) return 0
  const h = ((a - b) / (a + b)) ** 2
  return Math.PI * (a + b) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h)))
}

// The length of an ellipse from one angle of its own parameter to another (degrees), by
// Simpson's rule in 1024 steps.
function ellipseLength (a: number, b: number, sweep: number, start: number): number {
  const n = 1024
  const speed = (k: number): number => { const t = (start + sweep * k / n) * Math.PI / 180; return Math.hypot(a * Math.sin(t), b * Math.cos(t)) }
  let sum = speed(0) + speed(n)
  for (let k = 1; k < n; k++) sum += speed(k) * (k % 2 === 1 ? 4 : 2)
  return sum * Math.abs(sweep) * Math.PI / 180 / n / 3
}

// What a token of a shape's own shows, or undefined for one the shape does not have.
function shapeFigure (token: string, it: JsonObject): Figure | undefined {
  if (!isNumber(it.width) || !isNumber(it.length)) return undefined
  const [w, l] = [it.width, it.length]
  if (it.itemType === 'trapezoid') {
    const t = trapezoidTop(it)
    if (t === undefined) return undefined
    // Each sloping side, by how far its two ends are apart across.
    const [left, right] = [t.offset - (t.top - w) / 2, t.offset + (t.top - w) / 2].map(d => Math.hypot(l, d))
    const form = isJsonObject(it.itemAttributes) ? it.itemAttributes.form : undefined
    switch (token) {
      case 'a': return { value: (w + t.top) / 2 * l, area: true }
      case 'p': return { value: w + t.top + left + right }
      case 'b': return { value: w }
      case 't': return form === 'triangle' ? undefined : { value: t.top }
      case 'sl': return { value: left }
      case 'sr': return { value: right }
      default: return t.offset === 0 || form === 'parallelogram' ? { value: left } : undefined
    }
  }
  if (token !== 'a' && token !== 'p') return undefined
  const area = token === 'a'
  if (it.itemType === 'ellipse') {
    const [a, b] = [w / 2, l / 2]
    const at = isJsonObject(it.itemAttributes) ? it.itemAttributes : {}
    const [start, end] = [isNumber(at.angleStart) ? at.angleStart : 0, isNumber(at.angleEnd) ? at.angleEnd : 360]
    const turn = end - start
    // Start and end the same: both tokens as typed, though the whole ellipse is drawn.
    if (turn === 0) return undefined
    // A whole number of turns, from any start, is the whole ellipse.
    if (turn % 360 === 0) return area ? { value: Math.PI * a * b, area } : { value: ellipsePerimeter(a, b) }
    // Otherwise the part swept, |end − start| capped at a turn, walked from the start the
    // way the angles go, and positive. Past a turn it is a partial one of 360 degrees,
    // though the whole ellipse is drawn, so its tokens are not the whole ellipse's. An
    // arc with no fill has no area, and its perimeter is the arc alone; with one, it is
    // the part of the ellipse its chord cuts off.
    const sweep = Math.sign(turn) * Math.min(Math.abs(turn), 360)
    const filled = isFilled(it)
    if (area && !filled) return undefined
    const delta = Math.abs(sweep) * Math.PI / 180
    if (area) return { value: a * b * (delta - Math.sin(delta)) / 2, area }
    const [from, to] = [start, start + sweep].map(d => d * Math.PI / 180)
    const chord = filled ? Math.hypot(a * (Math.cos(to) - Math.cos(from)), b * (Math.sin(to) - Math.sin(from))) : 0
    return { value: ellipseLength(a, b, sweep, start) + chord }
  }
  const r = cornerRadius(it)
  const value = area ? w * l - (4 - Math.PI) * r * r : 2 * (w + l) - (8 - 2 * Math.PI) * r
  return { value, area }
}

// What a door's `{h}` shows, whatever its kind: its own height, else the
// drawing's default, clamped to the height the app draws it (at least 0.1 m and at
// most the wall's top).
function doorTokenHeight (door: JsonObject, ctx: TokenContext): number {
  const attrs = isJsonObject(door.itemAttributes) ? door.itemAttributes : {}
  const h = isNumber(attrs.height) ? attrs.height : doorHeight(ctx.opening)
  return Math.min(WALL_TOP, Math.max(OPENING_MIN_HEIGHT, h))
}

// The figure a token names on an element, or undefined when it has none there, so
// that it shows as typed.
function tokenValue (token: string, el: JsonObject, ctx: TokenContext): Figure | undefined {
  const length = (value: number | undefined): Figure | undefined => (value === undefined ? undefined : { value })
  if (el.type === 'item') {
    const v = token === 'w' ? el.width : token === 'l' || token === 'h' ? el.length : undefined
    if (isNumber(v)) return { value: v }
    if (['w', 'l', 'h'].includes(token) || !isShape(el)) return undefined
    return shapeFigure(token, el)
  }
  if (el.type === 'lineItem' && (el.itemType === 'door' || el.itemType === 'window')) {
    if (token === 'w') return length(isNumber(el.width) ? el.width : undefined)
    if (token === 'h' && el.itemType === 'door') return length(doorTokenHeight(el, ctx))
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
export const shownContent = (t: JsonObject, ctx: TokenContext): string => shown(t, ctx).text

function shown (t: JsonObject, ctx: TokenContext): { text: string } {
  const content = typeof t.content === 'string' ? t.content : ''
  if (!hasReference(t)) return { text: content }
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
        out += v.area === true ? formatArea(v.value, ctx) : formatLength(v.value, ctx.units)
        i += m[0].length
        continue
      }
    }
    out += c
    i++
  }
  return { text: out }
}
