// Files a stranger could drop into a viewer. Each renders without throwing,
// its output is well-formed XML with no markup, script or link from the
// file, and whatever was cut or repaired is reported.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, type RenderResult } from '../../src/index.ts'
import { assertWellFormedXml } from '../lib/xml.ts'

type Obj = Record<string, unknown>
const file = (lists: Obj): string => JSON.stringify({ openfloorplan: '0.0.1', ...lists })
const label = (id: string, text: string, extra: Obj = {}): Obj => ({ id, text, size: 0.2, position: [0, 0], ...extra })

/** Renders, and asserts what every untrusted render must hold. */
function safe (input: string | object): RenderResult {
  const r = render(input)
  assert.equal(typeof r.svg, 'string')
  const svg = r.svg ?? ''
  const names = assertWellFormedXml(svg)
  assert.deepEqual([...new Set(names)].filter(n => !['svg', 'g', 'defs', 'clipPath', 'polygon', 'path', 'rect', 'ellipse', 'text'].includes(n)), [])
  assert.doesNotMatch(svg, /<script|\son[a-z]+=|href=/i)
  assert.deepEqual(r.report.rendererFaults, [])
  return r
}

test('markup and quotes in a label, a room name and an item name are written as text', () => {
  const evil = '<script>alert("x")</script> \' " & </text>'
  const r = safe(file({
    labels: [label('l', evil)],
    rooms: [{ id: 'r', name: evil, point: [1, 1] }],
    items: [{ id: 'i', type: 'sofa', name: evil, position: [2, 2], width: 1, depth: 1 }]
  }))
  assert.equal((r.svg ?? '').split('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &apos; &quot; &amp; &lt;/text&gt;').length, 4)
})

test('a colour with a quote in it is not a colour: read as absent and reported', () => {
  const r = safe(file({ labels: [label('l', 'x', { style: { fill: '#000" onload="alert(1)' } })], walls: [{ id: 'w', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1, style: { stroke: 'red"/><script>' } }] }))
  assert.deepEqual(r.report.repaired.map(e => [e.id, e.at]).sort(), [['l', 'style.fill'], ['w', 'style.stroke']])
})

test('a control character and a lone surrogate become U+FFFD, reported', () => {
  const r = safe(file({ labels: [label('a', 'bell\u0007'), label('b', 'half \uD800 pair')] }))
  assert.match(r.svg ?? '', /bell�/)
  assert.match(r.svg ?? '', /half � pair/)
  assert.ok(r.report.repaired.some(e => e.row === 'xml-characters'))
})

test('CRLF and runs of spaces in a label', () => {
  const r = safe(file({ labels: [label('l', 'a  \r\n  b')] }))
  assert.match(r.svg ?? '', />a {2}<\/text><text [^>]*> {2}b</)
})

test('a scale bar with 1e9 divisions: capped at its limit before the library is called, reported', () => {
  const t = performance.now()
  const r = safe(file({ scaleBars: [{ id: 'sb', position: [0, 0], length: 5, divisions: 1e9 }] }))
  assert.ok(performance.now() - t < 1000)
  assert.deepEqual(r.report.notDrawn, [])
  assert.deepEqual(r.report.limits.map(e => [e.row, e.id, e.message]), [['limit', 'sb', 'scaleBars/sb: 1000000000 divisions; 100 are drawn']])
  // 100 blocks: the bar is divided at the limit, not at 1e9.
  assert.equal((r.svg ?? '').match(/data-ofp-part="block"/g)?.length ?? 0, 50)
})

test('30,000 walls: the list is cut at its limit, reported, and the rest drawn in time', () => {
  const walls: Obj[] = []
  for (let i = 0; i < 30_000; i++) walls.push({ id: `w${i}`, start: [i % 100, Math.floor(i / 100)], end: [i % 100 + 0.5, Math.floor(i / 100)], leftWidth: 0.05, rightWidth: 0.05 })
  const t = performance.now()
  const r = safe(file({ walls }))
  assert.ok(performance.now() - t < 30_000)
  assert.ok(r.report.limits.length > 0)
})

test('a 6,000 point ring: cut at its limit, reported', () => {
  const outer: number[][] = []
  for (let i = 0; i < 6_000; i++) outer.push([Math.cos(i / 6000 * 2 * Math.PI), Math.sin(i / 6000 * 2 * Math.PI)])
  const r = safe(file({ areas: [{ id: 'a', polygon: { outer } }] }))
  assert.ok([...r.report.limits, ...r.report.dropped, ...r.report.repaired].some(e => e.id === 'a' || /a\b/.test(e.message)), JSON.stringify(r.report))
})

test('a deeply nested extensions value', () => {
  const deep = '['.repeat(100_000) + ']'.repeat(100_000)
  const input = `{"openfloorplan":"0.0.1","walls":[{"id":"w","start":[0,0],"end":[1,0],"leftWidth":0.1,"rightWidth":0.1,"extensions":{"x":${deep}}}]}`
  assert.deepEqual(safe(input).report.limits.map(e => [e.row, e.id]), [['limit', 'w']])
})

test('a cyclic parsed object', () => {
  const ext: Obj = {}
  ext.self = ext
  const doc: Obj = { openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1, extensions: { t: ext } }] }
  assert.deepEqual(safe(doc).report.limits.map(e => [e.row, e.id]), [['limit', 'w']])
})

test('ids __proto__ and constructor are ordinary ids', () => {
  const r = safe('{"openfloorplan":"0.0.1","walls":[{"id":"__proto__","start":[0,0],"end":[1,0],"leftWidth":0.1,"rightWidth":0.1},{"id":"constructor","start":[0,1],"end":[1,1],"leftWidth":0.1,"rightWidth":0.1}],"labels":[{"id":"toString","text":"t","size":0.2,"attachment":{"element":"__proto__"}}]}')
  assert.match(r.svg ?? '', /data-ofp-id="__proto__"/)
  assert.match(r.svg ?? '', /data-ofp-id="constructor"/)
  assert.match(r.svg ?? '', /data-ofp-id="toString"><g transform="translate\(0\.5,0\) scale/)
})

test('a coordinate of 1e300: dropped, and the frame stays finite', () => {
  const r = safe(file({ walls: [{ id: 'w', start: [0, 0], end: [1e300, 0], leftWidth: 0.1, rightWidth: 0.1 }], labels: [label('l', 'x')] }))
  assert.match(r.svg ?? '', /viewBox="[-0-9. ]+"/)
})

test('a chain of 20,000 labels, each attached to the next, is drawn in time', () => {
  const labels: Obj[] = [label('l0', '0')]
  for (let i = 1; i < 20_000; i++) labels.push({ id: `l${i}`, text: String(i), size: 0.2, attachment: { element: `l${i - 1}`, offset: [0, 0.001] } })
  const t = performance.now()
  const r = safe(file({ labels }))
  assert.ok(performance.now() - t < 10_000)
  assert.match(r.svg ?? '', /data-ofp-id="l19999"><g transform="translate\(0,19\.999\) scale/)
})
