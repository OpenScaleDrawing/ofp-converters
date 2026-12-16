// The SVG writer. Every string the SVG carries passes through here, so this is
// where characters XML cannot hold are replaced and where text and attribute
// values are escaped: no file can make the output unparseable or inject
// markup. Numbers are written here too, to 4 decimals, so output is
// deterministic. Element and attribute names come only from this code.

import { normaliseAngle } from './geometry.ts'

// C0 controls other than tab, newline and carriage return; U+FFFE and U+FFFF;
// and surrogates not in a pair.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu

/** The text with each character XML cannot carry replaced by U+FFFD, and how many were replaced. */
export function cleanXmlText (text: string): { text: string, replaced: number } {
  let replaced = 0
  const out = text.replace(NOT_XML, () => { replaced++; return '�' })
  return { text: out, replaced }
}

/** Text cleaned and escaped for an attribute value or element content. */
export function escapeXml (text: string): string {
  return escapeClean(cleanXmlText(text).text)
}

function escapeClean (text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/**
 * A number to at most 4 decimals, trailing zeros removed and never "-0". A
 * number that is not finite is written as 0; the writer counts it as a fault.
 */
export function formatNumber (n: number): string {
  if (!Number.isFinite(n)) return '0'
  let s = n.toFixed(4)
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

/** An attribute value: a string (cleaned and escaped), a number, or a list of numbers written space-separated. */
export type AttrValue = string | number | readonly number[] | undefined

/** Attributes in the order written; an undefined value is left out. */
export type Attrs = ReadonlyArray<readonly [string, AttrValue]>

/** A piece of SVG: an element with attributes and children, or text. */
export type SvgNode =
  | { readonly name: string, readonly attrs?: Attrs, readonly children?: readonly SvgNode[] }
  | { readonly text: string }

const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/

/** Builds an element node. */
export function el (name: string, attrs: Attrs = [], children: readonly SvgNode[] = []): SvgNode {
  return { name, attrs, children }
}

/** A text node. */
export function text (s: string): SvgNode {
  return { text: s }
}

/** The SVG transform placing something at p with OFP rotation r: translate, then rotate(−r) inside the flipped group. */
export function placement (p: readonly [number, number], r: number): string {
  const t = `translate(${formatNumber(p[0])},${formatNumber(p[1])})`
  // Reduced to [0, 360) first, as the geometry reduces it, so a viewer turns it by the same angle its box was found with.
  const rr = formatNumber(-normaliseAngle(r))
  return rr === '0' ? t : `${t} rotate(${rr})`
}

/**
 * The transform for text and images at p with OFP rotation r: placed by the
 * same rule, then flipped back so they read the right way up.
 */
export function placementUnflipped (p: readonly [number, number], r: number): string {
  return `${placement(p, r)} scale(1,-1)`
}

/** Writes nodes as SVG text, counting what it had to replace or could not write. */
export class Writer {
  /** Characters XML cannot carry that were replaced by U+FFFD. */
  replaced = 0
  /** Numbers that were not finite, written as 0: always a fault of the renderer. */
  nonFinite = 0

  write (node: SvgNode): string {
    const parts: string[] = []
    this.writeInto(node, parts)
    return parts.join('')
  }

  string (s: string): string {
    const c = cleanXmlText(s)
    this.replaced += c.replaced
    return escapeClean(c.text)
  }

  number (n: number): string {
    if (!Number.isFinite(n)) this.nonFinite++
    return formatNumber(n)
  }

  private writeInto (node: SvgNode, parts: string[]): void {
    if ('text' in node) {
      parts.push(this.string(node.text))
      return
    }
    if (!NAME.test(node.name)) throw new Error(`not an element name: ${node.name}`)
    parts.push('<', node.name)
    for (const [k, v] of node.attrs ?? []) {
      if (v === undefined) continue
      if (!NAME.test(k)) throw new Error(`not an attribute name: ${k}`)
      const value = typeof v === 'string' ? this.string(v) : typeof v === 'number' ? this.number(v) : v.map(n => this.number(n)).join(' ')
      parts.push(' ', k, '="', value, '"')
    }
    const children = node.children ?? []
    if (children.length === 0) {
      parts.push('/>')
      return
    }
    parts.push('>')
    for (const c of children) this.writeInto(c, parts)
    parts.push('</', node.name, '>')
  }
}

/** How lines with no width of their own are drawn. */
export type Hairline = 'non-scaling' | 'fixed'

/** The fixed hairline's width, in metres. */
export const FIXED_HAIRLINE = 0.005

/** The spec's dash patterns (section 5.2), as multiples of the line's width. */
export const DASH_PATTERNS: Readonly<Record<string, readonly number[]>> = Object.freeze({
  solid: [],
  dotted: [1, 2],
  dashed: [4, 3],
  longDash: [8, 4],
  dashDot: [6, 3, 1, 3],
  dashDotDot: [6, 3, 1, 3, 1, 3],
  sparseDotted: [1, 5],
  longDashShortDash: [8, 3, 2, 3]
})

/**
 * The attributes for a stroke. With a `width` in metres, it scales with the
 * drawing. Without one it is the hairline: 1 px that does not scale, or a
 * fixed 0.005 m. A dash pattern is in multiples of the width, in the same
 * units as the width.
 */
export function strokeAttrs (hairline: Hairline, width?: number, dash?: string): Attrs {
  const pattern = dash === undefined ? [] : DASH_PATTERNS[dash] ?? []
  if (width !== undefined) {
    return [['stroke-width', width], ['stroke-dasharray', pattern.length ? pattern.map(k => k * width) : undefined]]
  }
  if (hairline === 'fixed') {
    return [['stroke-width', FIXED_HAIRLINE], ['stroke-dasharray', pattern.length ? pattern.map(k => k * FIXED_HAIRLINE) : undefined]]
  }
  return [['stroke-width', 1], ['vector-effect', 'non-scaling-stroke'], ['stroke-dasharray', pattern.length ? pattern : undefined]]
}
