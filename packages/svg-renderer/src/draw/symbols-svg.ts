// Writes the plan symbol library's primitives as SVG nodes, in the symbol's
// own frame (y up, metres), for a group the caller places. Numbers, escaping
// and element ids stay with svg.ts: this module only builds nodes.
//
// Strokes are centred, with butt caps and mitre joins, as the library draws
// them. A primitive's stroke width is in metres. When the element's style
// gives no width the renderer passes the library SYMBOL_LINE_WIDTH, and the
// line is then drawn as the renderer's hairline: 1 non-scaling pixel per
// SYMBOL_LINE_WIDTH (so the library's thinner interior lines stay thinner),
// or the width itself in metres for the fixed hairline. A width the style
// gives scales with the drawing, as every styled stroke does.

import { DASH_PATTERNS, el, formatNumber as fmt, text as textNode, type Attrs, type AttrValue, type Hairline, type SvgNode } from '../svg.ts'
import { SYMBOL_LINE_WIDTH, type PathSegment, type Primitive, type ShapePrimitive, type TextPrimitive } from '../plan-symbols.ts'
import { FONT_FAMILY } from './text.ts'

/** How strokes are written: in metres, scaling with the drawing, or as the renderer's hairline. */
export type SymbolStrokes = { scaling: true } | { scaling: false, hairline: Hairline }

type V = { x: number, y: number }

const TWO_PI = 2 * Math.PI

/** Text in hundredths of a metre, as the renderer writes all text (see draw/text.ts). */
const TEXT_UNITS_PER_METRE = 100

/**
 * A colour as attributes. A CSS variable with a fallback, as the renderer
 * passes for the page's background, is written as the fallback in the
 * attribute and the variable in `style`, so a viewer without CSS variables
 * still draws the fallback.
 */
function paint (name: 'stroke' | 'fill', colour: string, style: string[]): Attrs {
  const m = /^var\(\s*(--[A-Za-z0-9_-]+)\s*,\s*([^()]*?)\s*\)$/.exec(colour)
  if (!m) return [[name, colour]]
  style.push(`${name}:${colour}`)
  return [[name, m[2]]]
}

function strokeAttrs (p: ShapePrimitive, mode: SymbolStrokes, style: string[]): Attrs {
  if (p.stroke === undefined) return [['stroke', 'none']]
  const pattern = DASH_PATTERNS[p.stroke.dash] ?? []
  let width: number
  let extra: Attrs = []
  if (mode.scaling || mode.hairline === 'fixed') {
    width = p.stroke.width
  } else {
    width = p.stroke.width / SYMBOL_LINE_WIDTH
    extra = [['vector-effect', 'non-scaling-stroke']]
  }
  return [
    ...paint('stroke', p.stroke.color, style),
    ['stroke-width', width],
    ...extra,
    ['stroke-dasharray', pattern.length ? pattern.map(k => k * width) : undefined],
    ['stroke-linecap', 'butt'],
    ['stroke-linejoin', 'miter']
  ]
}

function fillAttrs (p: ShapePrimitive, style: string[]): Attrs {
  return p.fill === undefined ? [['fill', 'none']] : [...paint('fill', p.fill.color, style), ['fill-rule', 'evenodd']]
}

const pt = (p: V): string => `${fmt(p.x)} ${fmt(p.y)}`

/**
 * Arc commands from the point at angle `start` about `c`, radians
 * counter-clockwise in the y-up frame (SVG's sweep flag 1 there). A sweep of
 * a whole turn or more is one whole turn, split in two.
 */
function arcCommands (c: V, r: number, start: number, sweep: number): string {
  const whole = Math.abs(sweep) >= TWO_PI
  const total = whole ? Math.sign(sweep) * TWO_PI : sweep
  const pieces = whole ? 2 : 1
  const step = total / pieces
  let out = ''
  for (let i = 1; i <= pieces; i++) {
    const a = start + step * i
    out += `A${fmt(r)} ${fmt(r)} 0 ${Math.abs(step) > Math.PI ? 1 : 0} ${step > 0 ? 1 : 0} ${pt({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })}`
  }
  return out
}

function pathData (start: V, segments: readonly PathSegment[], closed: boolean): string {
  let d = `M${pt(start)}`
  let cur = start
  for (const s of segments) {
    if (s.kind === 'line') {
      d += `L${pt(s.to)}`
      cur = s.to
    } else if (s.kind === 'cubic') {
      d += `C${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`
      cur = s.to
    } else {
      const r = Math.hypot(cur.x - s.center.x, cur.y - s.center.y)
      const a0 = Math.atan2(cur.y - s.center.y, cur.x - s.center.x)
      d += arcCommands(s.center, r, a0, s.sweep)
      const a1 = a0 + s.sweep
      cur = { x: s.center.x + r * Math.cos(a1), y: s.center.y + r * Math.sin(a1) }
    }
  }
  return closed ? d + 'Z' : d
}

function shapeNode (p: ShapePrimitive, mode: SymbolStrokes): SvgNode | undefined {
  const style: string[] = []
  const common = (): Attrs => {
    const a = [...fillAttrs(p, style), ...strokeAttrs(p, mode, style)]
    return [...a, ['style', style.length ? style.join(';') : undefined], ['data-ofp-part', p.part]]
  }
  switch (p.kind) {
    case 'line':
      return el('path', [['d', `M${pt(p.from)}L${pt(p.to)}`], ...common()])
    case 'polyline': {
      if (p.points.length === 0) return undefined
      const [first, ...rest] = p.points
      return el('path', [['d', pathData(first, rest.map(to => ({ kind: 'line' as const, to })), p.closed)], ...common()])
    }
    case 'arc': {
      const start = { x: p.center.x + p.radius * Math.cos(p.start), y: p.center.y + p.radius * Math.sin(p.start) }
      return el('path', [['d', `M${pt(start)}${arcCommands(p.center, p.radius, p.start, p.sweep)}`], ...common()])
    }
    case 'circle':
      return el('circle', [['cx', p.center.x], ['cy', p.center.y], ['r', Math.abs(p.radius)], ...common()])
    case 'path':
      return el('path', [['d', pathData(p.start, p.segments, p.closed)], ...common()])
  }
}

/** Text: un-flipped about its anchor, turned there (OFP degrees clockwise), baseline 0.3 em below the middle of its em box. */
function textPrimitiveNode (t: TextPrimitive): SvgNode {
  const k = TEXT_UNITS_PER_METRE
  const style: string[] = []
  return el('text', [
    ['transform', `translate(${fmt(t.at.x)},${fmt(t.at.y)}) scale(1,-1) rotate(${fmt(t.rotation)}) scale(${1 / k})`],
    ['y', 0.3 * t.height * k],
    ['font-family', FONT_FAMILY],
    ['font-size', t.height * k],
    ['text-anchor', t.anchor],
    ...paint('fill', t.color, style),
    ['style', style.length ? style.join(';') : undefined],
    ['data-ofp-part', t.part]
  ], [textNode(t.text)])
}

/** The primitives as SVG nodes, in paint order. */
export function primitiveNodes (primitives: readonly Primitive[], mode: SymbolStrokes): SvgNode[] {
  const out: SvgNode[] = []
  for (const p of primitives) {
    const node = p.kind === 'text' ? textPrimitiveNode(p) : shapeNode(p, mode)
    if (node) out.push(node)
  }
  return out
}

/** Paint attributes a group passes down to its children (vector-effect is not inherited, so it stays on each). */
const INHERITED = new Set(['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'fill', 'fill-rule', 'style'])

const same = (a: AttrValue, b: AttrValue): boolean =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]))

/**
 * A group of the primitives' nodes with `attrs` first. A paint attribute
 * every node has with one value is written once on the group instead: a
 * symbol is mostly lines of one stroke, and a plan has many symbols.
 */
export function symbolGroup (attrs: Attrs, primitives: readonly Primitive[], mode: SymbolStrokes): SvgNode {
  const nodes = primitiveNodes(primitives, mode)
  const elements = nodes.filter((n): n is Extract<SvgNode, { name: string }> => 'name' in n)
  if (elements.length < 2 || elements.length !== nodes.length) return el('g', attrs, nodes)
  const shared: Array<readonly [string, AttrValue]> = []
  for (const [name, value] of elements[0].attrs ?? []) {
    if (value === undefined || !INHERITED.has(name)) continue
    if (elements.every(e => (e.attrs ?? []).some(([n, v]) => n === name && same(v, value)))) shared.push([name, value])
  }
  if (shared.length === 0) return el('g', attrs, nodes)
  const names = new Set(shared.map(([n]) => n))
  const children = elements.map(e => el(e.name, (e.attrs ?? []).filter(([n]) => !names.has(n)), e.children ?? []))
  return el('g', [...attrs, ...shared], children)
}
