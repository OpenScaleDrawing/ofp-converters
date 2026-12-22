// Placeholder tokens. A text with a `reference` shows the sizes of the element it
// names in place of its tokens, in the drawing's display units, computed whenever
// it is drawn; OFP labels hold literal text, so the export writes the text as it
// currently shows, and the template comes back through the residue.

import { isJsonObject, isTruthy, type Json, type JsonObject } from '../../util/json.ts'
import { roundTo } from '../../util/round.ts'
import { OPENING_MIN_HEIGHT, WALL_TOP } from '../constants.ts'
import { ELEMENT_ARRAYS } from '../load.ts'
import { arcOf, cornerRadius, isFilled, isShape, trapezoidTop } from './shapes.ts'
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

// A figure a token shows. `unsettled`: nobody has said how SimpleDraw works it out, and
// this is the plain geometric one.
interface Figure { value: number, area?: boolean, unsettled?: boolean }

// Each family's area units, largest first, in m², and the least a value in the unit
// must be for the unit to be used; below every unit, the last is.
const AREA_UNITS = {
  metric: { threshold: 0.1, units: [['km', 1e6], ['m', 1], ['cm', 1e-4], ['mm', 1e-6]] },
  imperial: { threshold: 1, units: [['mi', 2589988.110336], ['ft', 0.09290304], ['in', 0.00064516]] }
} as const

// An area as a token shows it: in the largest unit of the drawing's family (inches or
// feet are imperial, anything else metric) in which it is at least the family's
// threshold, with trailing zeros, fewer decimals the larger it is in that unit.
// `unsettled` where SimpleDraw's maker has not said what it shows, and this is the plain
// reading: any imperial area (is there a space before the unit?); decimals chosen on the
// value where the printed figure rounds up to the next step (9.996 is `10.00`, not
// `10.0`); and an area so close to 100,000 m² that the arithmetic decides between m² and
// km².
function formatArea (metres: number, ctx: TokenContext): Figured {
  const imperial = ctx.units === 'ft' || ctx.units === 'in'
  const family = imperial ? AREA_UNITS.imperial : AREA_UNITS.metric
  const [name, size] = family.units.find(([, u]) => metres / u >= family.threshold) ?? family.units[family.units.length - 1]
  const a = metres / size
  const places = a < 10 ? 2 : a < 100 ? 1 : 0
  const shown = a.toFixed(places)
  const roundsUp = (places === 2 && Number(shown) >= 10) || (places === 1 && Number(shown) >= 100)
  const nearKm = !imperial && Math.abs(metres / KM_STEP - 1) < 1e-9
  return { text: `${shown} ${name}${ctx.legacyText ? '2' : '²'}`, unsettled: imperial || roundsUp || nearKm }
}

// Where metric areas change from m² to km².
const KM_STEP = 1e5

interface Figured { text: string, unsettled: boolean }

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
    const [a, b, arc] = [w / 2, l / 2, arcOf(it)]
    const at = isJsonObject(it.itemAttributes) ? it.itemAttributes : {}
    const [start, end] = [isNumber(at.angleStart) ? at.angleStart : 0, isNumber(at.angleEnd) ? at.angleEnd : 360]
    // Start and end the same: both tokens as typed, though the whole ellipse is drawn.
    if (start === end) return undefined
    // A sweep below 0, or of 360 or more other than from 0 to 360: nobody has said; the
    // plain figure is written, of what SimpleDraw draws.
    const unsettled = end - start < 0 || end - start > 360 || (end - start === 360 && start !== 0)
    if (arc === undefined) return area ? { value: Math.PI * a * b, area, unsettled } : { value: ellipsePerimeter(a, b), unsettled }
    // An arc with no fill has no area, and its perimeter is the arc alone; with one, it
    // is the part of the ellipse its chord cuts off.
    const filled = isFilled(it)
    if (area && !filled && !unsettled) return undefined
    const sweep = Math.abs(arc.sweep) * Math.PI / 180
    const [from, to] = [arc.start, arc.start + arc.sweep].map(d => d * Math.PI / 180)
    const chord = Math.hypot(a * (Math.cos(to) - Math.cos(from)), b * (Math.sin(to) - Math.sin(from)))
    return { value: area ? a * b * (sweep - Math.sin(sweep)) / 2 : ellipseLength(a, b, arc.sweep, arc.start) + (filled || unsettled ? chord : 0), area, unsettled }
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

// Whether a text shows a figure nobody has said how SimpleDraw works out.
export const showsUnsettled = (t: JsonObject, ctx: TokenContext): boolean => shown(t, ctx).unsettled

function shown (t: JsonObject, ctx: TokenContext): { text: string, unsettled: boolean } {
  const content = typeof t.content === 'string' ? t.content : ''
  if (!hasReference(t)) return { text: content, unsettled: false }
  const el = referenced(t, ctx)
  let out = ''
  let unsettled = false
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
        const area = v.area === true ? formatArea(v.value, ctx) : undefined
        out += area !== undefined ? area.text : formatLength(v.value, ctx.units)
        unsettled ||= v.unsettled === true || area?.unsettled === true
        i += m[0].length
        continue
      }
    }
    out += c
    i++
  }
  return { text: out, unsettled }
}
