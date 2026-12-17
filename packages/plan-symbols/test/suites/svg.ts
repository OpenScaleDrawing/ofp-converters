// The SVG writer and document.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeSvgDocument, writeSvgFragment } from '../../src/index.ts'
import type { Primitive, StrokePaint, SymbolDrawing } from '../../src/index.ts'

const stroke = (width = 0.01, dash: StrokePaint['dash'] = 'solid'): StrokePaint => ({ color: '#000000', width, dash })
const drawing = (...primitives: Primitive[]): SymbolDrawing => ({ primitives, notes: [], bounds: null })
const arc = (start: number, sweep: number): Primitive => ({ kind: 'arc', mark: 0, part: 'swing', stroke: stroke(), center: { x: 0, y: 0 }, radius: 1, start, sweep })
const text = (rotation = 0): Primitive => ({ kind: 'text', mark: 0, part: 'label', text: 'N', at: { x: 1, y: 2 }, height: 0.1, anchor: 'middle', rotation, color: '#000' })

test('an arc is one A command from its start, flagged by the sign and size of its sweep', () => {
  assert.match(writeSvgFragment(drawing(arc(0, Math.PI / 2))), /d="M 1 0 A 1 1 0 0 1 0 1"/)
  assert.match(writeSvgFragment(drawing(arc(0, -Math.PI / 2))), /d="M 1 0 A 1 1 0 0 0 0 -1"/)
  assert.match(writeSvgFragment(drawing(arc(0, 1.5 * Math.PI))), /d="M 1 0 A 1 1 0 1 1 0 -1"/)
})

test('an arc of a whole turn or more is split in two', () => {
  assert.match(writeSvgFragment(drawing(arc(0, 2 * Math.PI))), /d="M 1 0 A 1 1 0 0 1 -1 0 A 1 1 0 0 1 1 0"/)
  assert.match(writeSvgFragment(drawing(arc(0, -7))), /d="M 1 0 A 1 1 0 0 0 -1 0 A 1 1 0 0 0 1 0"/)
})

test("dash arrays are the OpenFloorPlan pattern times the stroke width (dashed at 0.01: 0.04 0.03); solid has none", () => {
  const line = (dash: StrokePaint['dash'], width = 0.01): Primitive => ({ kind: 'line', mark: 0, part: 'head', stroke: stroke(width, dash), from: { x: 0, y: 0 }, to: { x: 1, y: 0 } })
  assert.match(writeSvgFragment(drawing(line('dashed'))), /stroke-dasharray="0.04 0.03"/)
  assert.match(writeSvgFragment(drawing(line('dashDot', 0.02))), /stroke-dasharray="0.12 0.06 0.02 0.06"/)
  assert.doesNotMatch(writeSvgFragment(drawing(line('solid'))), /dasharray/)
  assert.match(writeSvgFragment(drawing(line('solid'))), /stroke-linecap="butt" stroke-linejoin="miter"/)
})

test('non-scaling strokes are drawn in device pixels, with dashes in the same pixels', () => {
  const p: Primitive = { kind: 'line', mark: 0, part: 'head', stroke: stroke(0.01, 'dashed'), from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }
  const out = writeSvgFragment(drawing(p), { nonScalingStroke: { pixels: 2 } })
  assert.match(out, /stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="8 6"/)
})

test('fills use the even-odd rule; a shape with no stroke says so', () => {
  const p: Primitive = { kind: 'polyline', mark: 0, part: 'leaf', fill: { color: '#123456' }, closed: true, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }
  assert.match(writeSvgFragment(drawing(p)), /<path d="M 0 0 L 1 0 L 1 1 Z" stroke="none" fill="#123456" fill-rule="evenodd"\/>/)
})

test('text is placed at its anchor and turns about it: un-flipped, rotated, baseline 0.3 em below the middle', () => {
  assert.match(writeSvgFragment(drawing(text())), /<text transform="translate\(1 2\) scale\(1,-1\) rotate\(0\) translate\(0 0.03\)" font-size="0.1" text-anchor="middle" fill="#000">N<\/text>/)
  assert.match(writeSvgFragment(drawing(text(90))), /transform="translate\(1 2\) scale\(1,-1\) rotate\(90\) translate\(0 0.03\)"/)
})

test('mirrored placement gives each text its own reflection, so it does not read backwards', () => {
  const out = writeSvgFragment(drawing(text()), { placement: { origin: { x: 0, y: 0 }, rotation: 0, mirror: true } })
  assert.match(out, /translate\(1 2\) scale\(-1,1\) scale\(1,-1\)/)
  assert.match(out, /<g transform="matrix\(-1 0 0 1 0 0\)">/)
})

test('placement is a matrix: rotation clockwise in OFP degrees, then the origin', () => {
  const out = writeSvgFragment(drawing(), { placement: { origin: { x: 1, y: 2 }, rotation: 90, mirror: false } })
  assert.match(out, /<g transform="matrix\(0 -1 1 0 1 2\)">/)
})

test('text and attribute values are escaped', () => {
  const t: Primitive = { ...(text() as Extract<Primitive, { kind: 'text' }>), text: `a&b<c>"d"'e'` }
  const out = writeSvgFragment(drawing(t), { attributes: { 'data-x': `"<&>'`, 'bad name': 'x', onload: 'ok' } })
  assert.match(out, />a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;</)
  assert.match(out, /data-x="&quot;&lt;&amp;&gt;&apos;"/)
  assert.doesNotMatch(out, /bad name/)
})

test('decimals 0, 4, 10, and 99 clamped to 10; trailing zeros and -0 removed', () => {
  const p: Primitive = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: 1 / 3, y: -0.00001 }, to: { x: 2.5, y: -0 } }
  assert.match(writeSvgFragment(drawing(p), { decimals: 0 }), /d="M 0 0 L 3 0"/)
  assert.match(writeSvgFragment(drawing(p)), /d="M 0.3333 0 L 2.5 0"/)
  assert.match(writeSvgFragment(drawing(p), { decimals: 10 }), /d="M 0.3333333333 -0.00001 L 2.5 0"/)
  assert.match(writeSvgFragment(drawing(p), { decimals: 99 }), /d="M 0.3333333333 -0.00001 L 2.5 0"/)
  assert.doesNotMatch(writeSvgFragment(drawing(p), { decimals: 0 }), /-0[ "]/)
})

test('a primitive holding a non-finite number, or a malformed one, is skipped; bad options take defaults', () => {
  const bad: Primitive = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: Number.NaN, y: 0 }, to: { x: 1, y: 0 } }
  const malformed = { kind: 'polyline', mark: 0, part: 'leaf', stroke: stroke(), closed: false } as unknown as Primitive
  const good: Primitive = { kind: 'circle', mark: 0, part: 'leaf', stroke: stroke(), center: { x: 0, y: 0 }, radius: 1 }
  const out = writeSvgFragment(drawing(bad, malformed, good), { decimals: Number.NaN, nonScalingStroke: { pixels: -1 }, placement: { origin: { x: Infinity, y: 0 }, rotation: 0, mirror: false } })
  assert.doesNotMatch(out, /NaN|Infinity/)
  assert.match(out, /<circle cx="0" cy="0" r="1"/)
  assert.match(out, /stroke-width="1" vector-effect/)
  const doc = writeSvgDocument(drawing(bad, malformed, good), { padding: -1, pixelsPerMetre: Number.NaN })
  assert.doesNotMatch(doc, /NaN|Infinity/)
})

test('a document whose size overflows falls back to the default frame, says so in a comment, and never writes Infinity', () => {
  const p: Primitive = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: 0, y: 0 }, to: { x: 1, y: 2 } }
  for (const options of [{ padding: 1e308 }, { pixelsPerMetre: 1e308 }, { padding: 1e308, pixelsPerMetre: 1e308 }]) {
    const doc = writeSvgDocument(drawing(p), options)
    assert.doesNotMatch(doc, /NaN|Infinity/, JSON.stringify(options))
    assert.match(doc, /width="240" height="440" viewBox="-0.1 -2.1 1.2 2.2"/, JSON.stringify(options))
    assert.match(doc, /<!-- [^>]*default[^>]* -->/)
  }
  const wide: Primitive = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: -1e308, y: 0 }, to: { x: 1e308, y: 0 } }
  const doc = writeSvgDocument(drawing(wide))
  assert.doesNotMatch(doc, /NaN|Infinity/)
  assert.match(doc, /width="40" height="40" viewBox="-0.1 -0.1 0.2 0.2"/)
  assert.match(doc, /<!-- [^>]* -->/)
  assert.doesNotMatch(writeSvgDocument(drawing(p)), /<!--/, 'no comment when nothing overflows')
})

test('the writers never throw: a cyclic primitive, or one whose getter throws, is skipped', () => {
  const good: Primitive = { kind: 'circle', mark: 0, part: 'leaf', stroke: stroke(), center: { x: 0, y: 0 }, radius: 1 }
  const cyclic = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: 0, y: 0 }, to: { x: 1, y: 1 } } as Record<string, unknown>
  cyclic.self = cyclic
  const getter = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: 0, y: 0 }, get to (): never { throw new Error('g') } }
  for (const bad of [cyclic, getter] as unknown as Primitive[]) {
    let fragment = ''
    let doc = ''
    assert.doesNotThrow(() => { fragment = writeSvgFragment(drawing(bad, good)) })
    assert.doesNotThrow(() => { doc = writeSvgDocument(drawing(bad, good)) })
    assert.match(fragment, /<circle cx="0" cy="0" r="1"/)
    assert.doesNotMatch(fragment, /<path/)
    assert.match(doc, /<circle cx="0" cy="0" r="1"/)
  }
})

test('text loses characters XML does not allow: C0 controls other than tab, newline and return, and lone surrogates', () => {
  const t: Primitive = { ...(text() as Extract<Primitive, { kind: 'text' }>), text: 'a\u0001b\uD800c\tdé😀\uFFFE' }
  const out = writeSvgFragment(drawing(t))
  assert.ok(out.includes('>ab' + 'c\tdé😀<'), out)
})

test('a document flips y itself and frames the drawing with padding', () => {
  const p: Primitive = { kind: 'line', mark: 0, part: 'leaf', stroke: stroke(), from: { x: 0, y: 0 }, to: { x: 1, y: 2 } }
  const doc = writeSvgDocument(drawing(p), { padding: 0.5, pixelsPerMetre: 10 })
  assert.match(doc, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="20" height="30" viewBox="-0.5 -2.5 2 3">\n<g transform="scale\(1,-1\)">\n<g>/)
  const empty = writeSvgDocument(drawing())
  assert.match(empty, /viewBox="-0.1 -0.1 0.2 0.2"/)
  const placed = writeSvgDocument(drawing(p), { padding: 0.5, pixelsPerMetre: 10, placement: { origin: { x: 10, y: 0 }, rotation: 90, mirror: false } })
  assert.match(placed, /viewBox="9.5 -0.5 3 2"/)
})

test('output is stable: the same drawing writes the same string', () => {
  const d = drawing(arc(0.3, 1.2), text(), { kind: 'path', mark: 1, part: 'body', stroke: stroke(), closed: true, start: { x: 0, y: 0 }, segments: [{ kind: 'cubic', c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }, { kind: 'arc', center: { x: 0.5, y: 0 }, sweep: -Math.PI }] })
  assert.equal(writeSvgFragment(d), writeSvgFragment(structuredClone(d)))
  assert.equal(writeSvgDocument(d), writeSvgDocument(d))
  assert.match(writeSvgFragment(d), /d="M 0 0 C 0 1 1 1 1 0 A 0.5 0.5 0 0 0 0 0 Z"/)
})
