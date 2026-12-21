// How SimpleDraw draws a text, worked out from SimpleDraw's own rules (format
// reference §4, §10-§13 and answer 1, and SimpleDraw's answers 41-48 and 70) and
// from nothing the converter does. The converter's output is compared with this by
// the drawn-geometry check, so anything this file cannot settle from those rules
// throws NotDrawn rather than guessing: the check then did not run for that text.

import { NotDrawn, turn, type DrawnText } from './drawn-text.ts'

type Obj = Record<string, unknown>

// Format reference §3: the element arrays a reference or attachment may name.
const ARRAYS = ['points', 'lines', 'curves', 'lineItems', 'items', 'texts', 'ellipses'] as const

// Answer 1: the em constant, 42 / 23.583984375 (the Roboto MSDF font asset).
const EM_CONSTANT = 42 / 23.583984375

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The elements a load keeps: §3 removes drafts, and anything flagged `delete`. */
function kept (data: Obj, key: string): Obj[] {
  const arr = data[key]
  if (arr === undefined) return []
  if (!Array.isArray(arr)) throw new NotDrawn(`data.${key} is not an array`)
  return arr.filter((e): e is Obj => isObj(e) && e.draft !== true && e.delete !== true)
}

interface Found { readonly kind: (typeof ARRAYS)[number]; readonly element: Obj }

/** Finds an element by id across the arrays; one id space (§5), so two hits is not settled. */
function lookup (data: Obj, id: string): Found | undefined {
  const hits: Found[] = []
  for (const kind of ARRAYS) {
    for (const element of kept(data, kind)) if (element.id === id) hits.push({ kind, element })
  }
  if (hits.length > 1) throw new NotDrawn(`id ${id} is used by more than one element`)
  return hits[0]
}

// ---- Number formats (answers 41 and 47, §13) ----------------------------------

function trimNumber (n: number): string {
  return String(n === 0 ? 0 : n) // -0 prints as 0
}

/** A length in metres, printed in the drawing's units. */
function formatLength (metres: number, units: string): string {
  if (metres < 0) throw new NotDrawn('a negative length token is not settled by the rules')
  switch (units) {
    case 'cm': return `${trimNumber(Math.round(metres * 100 * 10) / 10)} cm`
    case 'mm': return `${trimNumber(Math.round(metres * 1000))} mm`
    case 'in': return `${trimNumber(Math.round(metres / 0.0254 * 100) / 100)}"`
    case 'ft': {
      const inches = Math.round(metres / 0.0254 * 1000) / 1000
      const feet = Math.floor(inches / 12)
      const rest = Math.round((inches - feet * 12) * 1000) / 1000
      return `${feet}'-${trimNumber(rest)}"`
    }
    default: return `${trimNumber(Math.round(metres * 1000) / 1000)} m` // m, and any other value (answer 41)
  }
}

/**
 * An area in square metres. §13 says areas pick a sensible unit within the unit
 * family and fixes the decimals (2 under 10, 1 under 100, none above); it does not
 * give the points where the unit changes, so only the range where square metres is
 * plainly the sensible unit is drawn here, and only for metric drawings.
 */
function formatArea (squareMetres: number, units: string, legacyText: boolean): string {
  if (units === 'ft' || units === 'in') throw new NotDrawn('imperial area units: where the unit changes is not settled')
  if (!(squareMetres >= 1 && squareMetres < 1e6)) throw new NotDrawn('area outside the range where square metres is plainly the unit shown')
  const digits = squareMetres < 10 ? 2 : squareMetres < 100 ? 1 : 0
  return `${squareMetres.toFixed(digits)} m${legacyText ? '2' : '²'}`
}

// ---- Token values (§13) ---------------------------------------------------------

/** A token's text for the referenced element, or undefined when it shows as typed. */
function tokenValue (name: string, ref: Found, units: string, legacyText: boolean): string | undefined {
  const e = ref.element
  if (ref.kind === 'lineItems') {
    if (e.itemType !== 'door' && e.itemType !== 'window') throw new NotDrawn(`line item of type ${String(e.itemType)}`)
    if (name === 'w') {
      if (!isNum(e.width)) throw new NotDrawn('opening has no numeric width')
      return formatLength(e.width, units)
    }
    if (name === 'h' && e.itemType === 'door') {
      // §13 and answer 43: own height, else 2.0 m (80 in on imperial drawings); at
      // most 2.4 m and at least 0.1 m, for every door kind.
      const attrs = isObj(e.itemAttributes) ? e.itemAttributes : {}
      const imperial = units === 'ft' || units === 'in'
      const raw = attrs.height === undefined ? (imperial ? 80 * 0.0254 : 2) : attrs.height
      if (!isNum(raw)) throw new NotDrawn('door height is not a number')
      return formatLength(Math.min(2.4, Math.max(0.1, raw)), units)
    }
    return undefined
  }
  if (ref.kind !== 'items') return undefined // a wall, point, curve: resolves as missing (answer 48)

  const width = e.width
  const length = e.length
  if (name === 'w' || name === 'l' || name === 'h') {
    const v = name === 'w' ? width : length
    if (!isNum(v)) throw new NotDrawn(`item ${String(e.id)} has no numeric ${name === 'w' ? 'width' : 'length'}`)
    return formatLength(v, units)
  }
  const attrs = isObj(e.itemAttributes) ? e.itemAttributes : {}
  const type = e.itemType
  const areaTypes = ['oblong', 'grid', 'ellipse', 'trapezoid']
  const isShape = typeof type === 'string' && areaTypes.includes(type)
  if (!isShape) return undefined // every other token is typed for other item types
  if (!isNum(width) || !isNum(length)) throw new NotDrawn(`item ${String(e.id)} has no numeric size`)

  if (type === 'oblong' || type === 'grid') {
    if (name === 'a') return formatArea(width * length, units, legacyText)
    if (name === 'p') {
      // The perimeter of a rounded oblong, and of a grid's inner lines, is not given.
      if (type === 'grid') throw new NotDrawn('grid perimeter is not settled')
      if (attrs.cornerRadius !== undefined && attrs.cornerRadius !== 0) throw new NotDrawn('rounded oblong perimeter is not settled')
      return formatLength(2 * (width + length), units)
    }
    return undefined
  }

  if (type === 'ellipse') {
    // Every other token is a trapezoid's.
    if (name !== 'a' && name !== 'p') return undefined
    const start = attrs.angleStart === undefined ? 0 : attrs.angleStart
    const end = attrs.angleEnd === undefined ? 360 : attrs.angleEnd
    if (!isNum(start) || !isNum(end)) throw new NotDrawn('ellipse arc angles are not numbers')
    // §11.5: a sweep of 0 draws the full ellipse; the sweep is clamped to ±360.
    const sweep = Math.max(-360, Math.min(360, end - start))
    if (sweep !== 0 && Math.abs(sweep) !== 360) throw new NotDrawn('area and perimeter of a partial arc are not settled')
    if (name === 'a') return formatArea(Math.PI * width * length / 4, units, legacyText)
    if (name === 'p') {
      if (width !== length) throw new NotDrawn('the perimeter of a non-circular ellipse is not settled')
      return formatLength(Math.PI * width, units)
    }
    return undefined
  }

  // Trapezoid (§11.5): `width` the base B, `length` the height H, `topWidth` the top T,
  // `topOffset` the middle of the top minus the middle of the base.
  const form = attrs.form
  if (form !== 'trapezoid' && form !== 'triangle' && form !== 'parallelogram') throw new NotDrawn('trapezoid form is not stated')
  const symmetric = attrs.symmetric === true
  const baseLen = width
  let top: number
  if (form === 'triangle') top = 0
  else if (form === 'parallelogram') top = baseLen
  else {
    if (!isNum(attrs.topWidth)) throw new NotDrawn('trapezoid has no numeric topWidth')
    top = attrs.topWidth
  }
  let offset: number
  if (symmetric) offset = 0
  else if (attrs.topOffset === undefined) throw new NotDrawn('trapezoid has no topOffset')
  else if (!isNum(attrs.topOffset)) throw new NotDrawn('topOffset is not a number')
  else offset = attrs.topOffset
  // Base corners at (∓B/2, 0), top corners at (offset ∓ T/2, H).
  const left = Math.hypot(offset - top / 2 + baseLen / 2, length)
  const right = Math.hypot(baseLen / 2 - offset - top / 2, length)
  switch (name) {
    case 'a': return formatArea((baseLen + top) / 2 * length, units, legacyText)
    case 'p': return formatLength(baseLen + top + left + right, units)
    case 'b': return formatLength(baseLen, units)
    case 't': return form === 'triangle' ? undefined : formatLength(top, units)
    case 'sl': return formatLength(left, units)
    case 'sr': return formatLength(right, units)
    case 's': return form === 'parallelogram' || symmetric ? formatLength(left, units) : undefined
    default: return undefined
  }
}

const TOKEN_NAMES = ['w', 'l', 'h', 'a', 'p', 'b', 't', 'sl', 'sr', 's']

/**
 * Fills the tokens and applies the escapes (§13, answer 42). `ref` is undefined when
 * the reference names nothing usable: escapes are still processed, tokens show as typed.
 */
function fill (content: string, ref: Found | undefined, units: string, legacyText: boolean): string {
  let out = ''
  let i = 0
  while (i < content.length) {
    const c = content[i]
    if (c === '\\') {
      const next = content[i + 1]
      if (next === '{' || next === '\\') { out += next; i += 2 } else { out += '\\'; i += 1 } // answer 42
      continue
    }
    if (c === '{') {
      const close = content.indexOf('}', i + 1)
      if (close > 0) {
        const name = content.slice(i + 1, close)
        if (TOKEN_NAMES.includes(name)) {
          const value = ref === undefined ? undefined : tokenValue(name, ref, units, legacyText)
          if (value !== undefined) { out += value; i = close + 1; continue }
        }
      }
    }
    out += c
    i += 1
  }
  return out
}

// ---- The drawing ------------------------------------------------------------------

export function drawSdText (file: unknown, id: string): DrawnText {
  if (!isObj(file) || !isObj(file.data)) throw new NotDrawn('not a SimpleDraw drawing')
  const data = file.data
  const units = file.units === undefined ? 'm' : file.units
  if (typeof units !== 'string') throw new NotDrawn('units is not a string')
  const legacyText = file.legacyText === true

  const texts = kept(data, 'texts').filter(t => t.id === id)
  if (texts.length === 0) throw new NotDrawn(`${id} is not a kept text in data.texts`)
  if (texts.length > 1) throw new NotDrawn(`${id} names more than one text`)
  const text = texts[0]
  if (!isNum(text.x) || !isNum(text.y)) throw new NotDrawn('text has no numeric x, y (a load would fail)')
  if (!isNum(text.fontSize)) throw new NotDrawn('text has no numeric fontSize (a load would fail)')
  if (text.fontSize <= 0) throw new NotDrawn('a text with fontSize 0 or less draws nothing (answer 15)')
  if (typeof text.content !== 'string') throw new NotDrawn('text content is not a string')
  if (text.angle !== undefined && !isNum(text.angle)) throw new NotDrawn('text angle is not a number')

  // Load: an attachment is kept when its target is a string, deps is a non-empty
  // string array led by the target, and every dep is an item (answers 45, 46, §12).
  let x = text.x
  let y = text.y
  const att = text.attachment
  if (att !== undefined && att !== null) {
    if (!isObj(att)) throw new NotDrawn('attachment is not an object')
    const deps = att.deps
    const valid = typeof att.target === 'string' &&
      Array.isArray(deps) && deps.length > 0 && deps.every(d => typeof d === 'string') && deps[0] === att.target &&
      deps.every(d => lookup(data, d as string)?.kind === 'items')
    if (valid && att.kind === 'centerOffset') {
      // §12: params is the truth. A non-numeric params.x or params.y detaches the text (answer 44).
      if (!isObj(att.params)) throw new NotDrawn('attachment params is not an object')
      if (isNum(att.params.x) && isNum(att.params.y)) {
        const target = lookup(data, att.target as string)!.element
        if (!isNum(target.x) || !isNum(target.y)) throw new NotDrawn('attachment target has no numeric x, y')
        x = target.x + att.params.x
        y = target.y + att.params.y
      }
    }
  }

  // Reference (§12, answers 42, 48, 70): kept unless it is not a string or names a
  // text. Draft elements are already gone, so a draft text is "missing", not a text.
  let ref: Found | undefined
  let tokensLive = false
  const reference = text.reference
  if (typeof reference === 'string') {
    const found = lookup(data, reference)
    if (found?.kind !== 'texts') {
      tokensLive = true
      ref = found
    }
  }
  const shown = tokensLive ? fill(text.content, ref, units, legacyText) : text.content
  const lines = shown.split('\n')

  // Answer 1: em = fontSize × c × 1.6L / (1.6L + 0.5), L the longest line in UTF-16 units, at least 1.
  const longest = Math.max(1, ...lines.map(l => l.length))
  const em = text.fontSize * EM_CONSTANT * (1.6 * longest) / (1.6 * longest + 0.5)

  const angle = text.angle === undefined ? 0 : text.angle
  return { centre: [x, y], em, direction: turn(angle * 180 / Math.PI), lines }
}
