// Shapes and drawn text, asserted on the SVG. Arc ends are worked out from
// the spec's formula: the point at angle t is centre + [rx sin t, ry cos t],
// turned clockwise by `rotation`.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { arcPath } from '../../src/draw/shapes.ts'
import { exampleText } from '../lib/examples.ts'
import { scripts, shapes } from '../lib/fixtures.ts'
import { attrs, band, drawn, texts } from '../lib/svg.ts'
import { assertWellFormedXml } from '../lib/xml.ts'

const shapesSvg = render(JSON.stringify(shapes)).svg ?? ''
const scriptsSvg = render(JSON.stringify(scripts)).svg ?? ''
const d = (id: string): string => attrs(drawn(shapesSvg, id), 'd')[0]

test('example 04\'s gate swing runs clockwise from [5.6, −2.4] to [6.5, −1.5]', () => {
  assert.equal(d('gate-swing'), 'M5.6 -2.4A0.9 0.9 0 0 0 6.5 -1.5')
  assert.match(render(exampleText('04-basic-shed-base.json')).svg ?? '', /<g data-ofp-id="gate-swing"><path d="M5\.6 -2\.4A0\.9 0\.9 0 0 0 6\.5 -1\.5"/)
})

test('a rotated elliptical arc: ends turned with the ellipse, x-axis-rotation −rotation', () => {
  // rx 2, ry 1, rotation 90: t = 0 is [0, 1] turned to [1, 0]; t = 90 is [2, 0] turned to [0, −2].
  assert.equal(d('tilted-arc'), 'M1 0A2 1 -90 0 0 0 -2')
})

test('an arc\'s rotation is reduced to [0, 360) before it is written: 450, −270 and 90 + 360 × 10⁶ draw as 90', () => {
  for (const rotation of [450, -270, 90 + 360 * 1e6]) {
    assert.equal(arcPath([0, 0], 2, 1, rotation, 0, 90), 'M1 0A2 1 -90 0 0 0 -2', String(rotation))
  }
})

test('a negative sweep runs anticlockwise: sweep-flag 1', () => {
  // t = 90 is [1, 0]; back to t = 0, [0, 1].
  assert.equal(d('back-arc'), 'M1 0A1 1 0 0 1 0 1')
})

test('a full turn is drawn as two half arcs, large-arc always 0', () => {
  assert.equal(d('full-arc'), 'M3 3.5A1 0.5 0 0 0 3 2.5A1 0.5 0 0 0 3 3.5')
  assert.equal(arcPath([0, 0], 1, 1, 0, 0, 270), 'M0 1A1 1 0 0 0 0.7071 -0.7071A1 1 0 0 0 -1 0')
})

test('a whole ellipse is placed by the placement rule and filled; an arc never is', () => {
  const pond = drawn(shapesSvg, 'pond')
  assert.match(pond, /<ellipse rx="1" ry="0\.5" transform="translate\(3,0\) rotate\(-30\)" fill="#88bbee"/)
  assert.ok(band(shapesSvg, 'filledShapes')?.includes('data-ofp-id="pond"'))
  for (const id of ['gate-swing', 'tilted-arc', 'full-arc', 'path', 'wave']) assert.equal(attrs(drawn(shapesSvg, id), 'fill')[0], 'none', id)
})

test('a polygon with a hole is filled even-odd', () => {
  const frame = drawn(shapesSvg, 'frame')
  assert.equal(attrs(frame, 'd')[0], 'M0 4L3 4L3 6L0 6ZM1 4.5L2 4.5L2 5.5L1 5.5Z')
  assert.deepEqual(attrs(frame, 'fill-rule'), ['evenodd'])
  assert.deepEqual(attrs(frame, 'stroke'), ['#333333'])
})

test('curves are cubic Béziers from each point\'s handles; a closed one is closed and filled', () => {
  assert.equal(d('wave'), 'M4 4C5 5 5 5 6 4')
  assert.equal(d('blob'), 'M5 6C5.5 6 6 6.5 6 7C6 7.5 5.5 8 5 8C4.5 8 4.5 6 5 6Z')
  assert.equal(attrs(drawn(shapesSvg, 'blob'), 'fill')[0], '#ffeeaa')
})

test('a polyline with a dash pattern: dashes in multiples of the hairline', () => {
  assert.equal(d('path'), 'M-2 -2L-1 -1.5L0 -2')
  assert.deepEqual(attrs(drawn(shapesSvg, 'path'), 'stroke-dasharray'), ['4 3'])
})

// ---- text ----

const line = (id: string): string[] => [...drawn(scriptsSvg, id).matchAll(/<text ([^>]*)>/g)].map(m => m[1])

test('right-to-left lines: Arabic and Hebrew are rtl; Chinese ltr', () => {
  assert.match(line('arabic')[0], /direction="rtl" text-anchor="middle" style="unicode-bidi:plaintext" xml:space="preserve"/)
  assert.match(line('hebrew')[0], /direction="rtl"/)
  assert.match(line('chinese')[0], /direction="ltr"/)
  assert.deepEqual(texts(drawn(scriptsSvg, 'chinese')), ['卧室'])
})

test('a line starting with Arabic-Indic digits takes the next strong character; one starting with an RLM is rtl', () => {
  assert.match(line('digits')[0], /direction="rtl"/)
  assert.match(line('rlm')[0], /direction="rtl"/)
})

test('several lines: each aligned to the block\'s start edge in its own direction', () => {
  // "Kitchen" is 7 × 0.55 × 0.2 = 0.77 wide, the widest: the block is −0.385..0.385.
  const [a, b] = line('mixed')
  assert.match(a, /x="-0\.385" y="-0\.06" direction="ltr" text-anchor="start"/)
  assert.match(b, /x="0\.385" y="0\.18" direction="rtl" text-anchor="start"/)
})

test('runs of spaces are kept; a CRLF label is two lines, with no replacement character', () => {
  assert.deepEqual(texts(drawn(scriptsSvg, 'spaces')), ['a   b'])
  assert.deepEqual(texts(drawn(scriptsSvg, 'crlf')), ['one', 'two'])
  assert.doesNotMatch(scriptsSvg, /�/)
  assert.match(drawn(scriptsSvg, 'crlf'), /transform="translate\(6,1\) rotate\(-30\) scale\(1,-1\)"/)
  assertWellFormedXml(scriptsSvg)
})

test('the frame includes text by its estimated box', () => {
  // One 0.2 m line "abcd" at [10, 10]: 4 × 0.11 = 0.44 wide, 0.2 high centred; plus 0.5.
  const svg = render(JSON.stringify({ openfloorplan: '0.0.1', labels: [{ id: 'l', text: 'abcd', size: 0.2, position: [10, 10] }] })).svg ?? ''
  assert.match(svg, /viewBox="9\.28 -10\.6 1\.44 1\.2"/)
})
