// The SVG writer, for callers that want SVG, the package's golden tests and
// its review page. A caller-built drawing may hold anything, so every option
// is guarded and a primitive holding a non-finite number is skipped: nothing
// here throws or writes NaN.

import { drawingBounds } from './bounds.ts'
import { DASH_PATTERNS } from './dash.ts'
import { isFinitePrimitive } from './drawing.ts'
import { addPoint, emptyBox } from './geometry.ts'
import { offsetForSide } from './side.ts'
import type { Bounds, PathSegment, Placement, Primitive, ShapePrimitive, SvgFragmentOptions, SymbolDrawing, TextPrimitive, Vec } from './types.ts'

const TWO_PI = 2 * Math.PI

/** Characters XML 1.0 does not allow: C0 controls other than tab, newline
 *  and return; lone surrogates; U+FFFE and U+FFFF. */
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** Escapes text for XML, dropping characters XML does not allow. */
export function escapeXml (s: string): string {
  return s.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

const finitePositive = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : fallback

function decimalsOf (x: unknown): number {
  if (typeof x !== 'number' || Number.isNaN(x)) return 4
  return Math.min(10, Math.max(0, Math.round(x)))
}

function formatter (decimals: number): (x: number) => string {
  return (x: number) => {
    let s = x.toFixed(decimals)
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
    if (s === '-0') s = '0'
    return s
  }
}

function validPlacement (p: unknown): Placement | undefined {
  if (typeof p !== 'object' || p === null) return undefined
  const q = p as Partial<Placement>
  const o = q.origin
  if (typeof o !== 'object' || o === null || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return undefined
  if (typeof q.rotation !== 'number' || !Number.isFinite(q.rotation)) return undefined
  return { origin: { x: o.x, y: o.y }, rotation: q.rotation, mirror: q.mirror === true }
}

/** The placement as an SVG matrix: local x reflected when mirrored, then
 *  turned clockwise by `rotation` OFP degrees, then moved to `origin`. */
function placementMatrix (p: Placement): [number, number, number, number, number, number] {
  const a = p.rotation * Math.PI / 180
  const m = p.mirror ? -1 : 1
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [m * c, -m * s, s, c, p.origin.x, p.origin.y]
}

export function placePoint (p: Placement, q: Vec): Vec {
  const [a, b, c, d, e, f] = placementMatrix(p)
  return { x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f }
}

const ATTRIBUTE_NAME = /^[A-Za-z_:][-A-Za-z0-9_.:]*$/

interface Writer {
  n: (x: number) => string
  pt: (p: Vec) => string
  nonScaling: number | undefined
  mirror: boolean
}

function strokeAttrs (w: Writer, p: ShapePrimitive): string {
  const out: string[] = []
  if (p.stroke !== undefined) {
    const width = w.nonScaling ?? p.stroke.width
    out.push(`stroke="${escapeXml(String(p.stroke.color))}"`, `stroke-width="${w.n(width)}"`)
    if (w.nonScaling !== undefined) out.push('vector-effect="non-scaling-stroke"')
    const pattern = DASH_PATTERNS[p.stroke.dash] ?? []
    if (pattern.length > 0) out.push(`stroke-dasharray="${pattern.map(k => w.n(k * width)).join(' ')}"`)
    out.push('stroke-linecap="butt"', 'stroke-linejoin="miter"')
  } else {
    out.push('stroke="none"')
  }
  if (p.fill !== undefined) out.push(`fill="${escapeXml(String(p.fill.color))}"`, 'fill-rule="evenodd"')
  else out.push('fill="none"')
  return out.join(' ')
}

/** Arc commands from the point at `start`; a sweep of a whole turn or more is
 *  one whole turn, split in two (an arc whose ends meet draws nothing). */
function arcCommands (w: Writer, c: Vec, r: number, start: number, sweep: number): string {
  const whole = Math.abs(sweep) >= TWO_PI
  const total = whole ? Math.sign(sweep) * TWO_PI : sweep
  const pieces = whole ? 2 : 1
  const step = total / pieces
  let out = ''
  for (let i = 1; i <= pieces; i++) {
    const a = start + step * i
    const end = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }
    out += ` A ${w.n(r)} ${w.n(r)} 0 ${Math.abs(step) > Math.PI ? 1 : 0} ${step > 0 ? 1 : 0} ${w.pt(end)}`
  }
  return out
}

function pathData (w: Writer, start: Vec, segments: readonly PathSegment[], closed: boolean): string {
  let d = `M ${w.pt(start)}`
  let cur = start
  for (const s of segments) {
    if (s.kind === 'line') {
      d += ` L ${w.pt(s.to)}`
      cur = s.to
    } else if (s.kind === 'cubic') {
      d += ` C ${w.pt(s.c1)} ${w.pt(s.c2)} ${w.pt(s.to)}`
      cur = s.to
    } else {
      const r = Math.hypot(cur.x - s.center.x, cur.y - s.center.y)
      const a0 = Math.atan2(cur.y - s.center.y, cur.x - s.center.x)
      d += arcCommands(w, s.center, r, a0, s.sweep)
      const a1 = a0 + s.sweep
      cur = { x: s.center.x + r * Math.cos(a1), y: s.center.y + r * Math.sin(a1) }
    }
  }
  return closed ? d + ' Z' : d
}

function textElement (w: Writer, t: TextPrimitive): string {
  const flip = w.mirror ? ' scale(-1,1)' : ''
  const transform = `translate(${w.n(t.at.x)} ${w.n(t.at.y)})${flip} scale(1,-1) rotate(${w.n(t.rotation)}) translate(0 ${w.n(0.3 * t.height)})`
  return `<text transform="${transform}" font-size="${w.n(t.height)}" text-anchor="${t.anchor === 'start' || t.anchor === 'end' ? t.anchor : 'middle'}" fill="${escapeXml(String(t.color))}">${escapeXml(String(t.text))}</text>`
}

function element (w: Writer, p: Primitive): string {
  switch (p.kind) {
    case 'line':
      return `<path d="M ${w.pt(p.from)} L ${w.pt(p.to)}" ${strokeAttrs(w, p)}/>`
    case 'polyline': {
      if (p.points.length === 0) return ''
      const [first, ...rest] = p.points
      return `<path d="${pathData(w, first, rest.map(to => ({ kind: 'line' as const, to })), p.closed)}" ${strokeAttrs(w, p)}/>`
    }
    case 'arc': {
      const start = { x: p.center.x + p.radius * Math.cos(p.start), y: p.center.y + p.radius * Math.sin(p.start) }
      return `<path d="M ${w.pt(start)}${arcCommands(w, p.center, p.radius, p.start, p.sweep)}" ${strokeAttrs(w, p)}/>`
    }
    case 'circle':
      return `<circle cx="${w.n(p.center.x)}" cy="${w.n(p.center.y)}" r="${w.n(Math.abs(p.radius))}" ${strokeAttrs(w, p)}/>`
    case 'path':
      return `<path d="${pathData(w, p.start, p.segments, p.closed)}" ${strokeAttrs(w, p)}/>`
    case 'text':
      return textElement(w, p)
    default:
      return ''
  }
}

/** A stroke with a side is drawn centred on its shape moved by half the
 *  width written; a fill stays on the measured shape, so a filled shape with
 *  a moved stroke is written as its fill, then its stroke. Strokes that do
 *  not scale have no width in metres, so they are drawn centred. */
function placed (w: Writer, p: Primitive): string {
  if (p.kind === 'text' || p.stroke === undefined || w.nonScaling !== undefined) return element(w, p)
  const moved = offsetForSide(p, p.stroke.width)
  if (moved === p) return element(w, p)
  if (p.fill === undefined) return element(w, moved)
  const { stroke: _stroke, ...fillOnly } = p
  const { fill: _fill, ...strokeOnly } = moved as ShapePrimitive
  return element(w, fillOnly as ShapePrimitive) + '\n' + element(w, strokeOnly as ShapePrimitive)
}

/** A primitive holding a non-finite number, or a malformed caller-built one
 *  (a missing field, a cycle, a getter that throws), is skipped. */
function safeElement (w: Writer, p: Primitive): string {
  try {
    return isFinitePrimitive(p) ? placed(w, p) : ''
  } catch {
    return ''
  }
}

/** Whether a primitive is finite and can be boxed; never throws. */
function usable (p: Primitive): boolean {
  try {
    return isFinitePrimitive(p) && drawingBounds([p]) !== null
  } catch {
    return false
  }
}

function makeWriter (decimals: unknown, nonScaling: unknown, mirror: boolean): Writer {
  const n = formatter(decimalsOf(decimals))
  let pixels: number | undefined
  if (typeof nonScaling === 'object' && nonScaling !== null) pixels = finitePositive((nonScaling as { pixels?: unknown }).pixels, 1)
  return { n, pt: (p: Vec) => `${n(p.x)} ${n(p.y)}`, nonScaling: pixels, mirror }
}

/** A <g> in the drawing's y-up coordinates, for a caller's group that flips y. */
export function writeSvgFragment (d: SymbolDrawing, options?: SvgFragmentOptions): string {
  const o: Partial<SvgFragmentOptions> = typeof options === 'object' && options !== null ? options : {}
  const placement = validPlacement(o.placement)
  const w = makeWriter(o.decimals, o.nonScalingStroke, placement?.mirror === true)
  const attrs: string[] = []
  if (placement !== undefined) attrs.push(`transform="matrix(${placementMatrix(placement).map(w.n).join(' ')})"`)
  if (typeof o.attributes === 'object' && o.attributes !== null) {
    for (const [k, val] of Object.entries(o.attributes)) {
      if (ATTRIBUTE_NAME.test(k) && k !== 'transform') attrs.push(`${k}="${escapeXml(String(val))}"`)
    }
  }
  const primitives = Array.isArray(d?.primitives) ? d.primitives : []
  const body = primitives.map(p => safeElement(w, p)).filter(s => s !== '')
  return `<g${attrs.length > 0 ? ' ' + attrs.join(' ') : ''}>${body.length > 0 ? '\n' + body.join('\n') + '\n' : ''}</g>`
}

/** A whole SVG document (it flips y itself), for galleries and tests. When
 *  the options and the drawing's extent give a size that is not a finite
 *  number, the default padding and scale are used, and failing that an empty
 *  frame; a comment in the document says so. */
export function writeSvgDocument (d: SymbolDrawing, options?: { padding?: number, pixelsPerMetre?: number, decimals?: number, placement?: Placement }): string {
  const o = typeof options === 'object' && options !== null ? options : {}
  const placement = validPlacement(o.placement)
  const primitives = Array.isArray(d?.primitives) ? d.primitives.filter(usable) : []
  let box: Bounds | null = drawingBounds(primitives)
  if (box !== null && placement !== undefined) {
    const placed = emptyBox()
    for (const q of [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }]) {
      addPoint(placed, placePoint(placement, q))
    }
    box = placed
  }
  const given = { padding: finitePositive(o.padding, DEFAULT_PADDING), ppm: finitePositive(o.pixelsPerMetre, DEFAULT_PPM) }
  const defaults = { padding: DEFAULT_PADDING, ppm: DEFAULT_PPM }
  const empty = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const b = box ?? empty
  let frame = frameOf(b, given)
  let comment = ''
  if (frame === null) {
    frame = frameOf(b, defaults)
    comment = frame !== null
      ? 'The padding and scale asked for give a document size that is not a finite number, so the default padding and scale are used.'
      : 'The drawing is too large for a document size that is a finite number, so the default frame is used and the drawing lies outside it.'
    frame ??= frameOf(empty, defaults) as Frame
  }
  const w = makeWriter(o.decimals, undefined, false)
  const fragment = writeSvgFragment({ primitives, notes: [], bounds: null }, { decimals: o.decimals, placement })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w.n(frame.pxWidth)}" height="${w.n(frame.pxHeight)}" viewBox="${w.n(frame.minX)} ${w.n(-frame.maxY)} ${w.n(frame.width)} ${w.n(frame.height)}">\n` +
    (comment === '' ? '' : `<!-- ${comment} -->\n`) +
    `<g transform="scale(1,-1)">\n${fragment}\n</g>\n</svg>\n`
}

const DEFAULT_PADDING = 0.1
const DEFAULT_PPM = 200

interface Frame { minX: number, maxY: number, width: number, height: number, pxWidth: number, pxHeight: number }

/** The document's frame, or null when any of its numbers is not finite. */
function frameOf (b: Bounds, o: { padding: number, ppm: number }): Frame | null {
  const width = b.maxX - b.minX + 2 * o.padding
  const height = b.maxY - b.minY + 2 * o.padding
  const f = { minX: b.minX - o.padding, maxY: b.maxY + o.padding, width, height, pxWidth: width * o.ppm, pxHeight: height * o.ppm }
  return Object.values(f).every(Number.isFinite) ? f : null
}
