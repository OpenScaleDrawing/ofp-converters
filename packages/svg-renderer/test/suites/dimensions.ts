// Dimensions (spec section 9), worked by hand. The dimension line is the
// measured line moved `offset` to its left (left of `from` → `to`); a face
// dimension's offset counts from the face. Extension lines run from the
// measured points 0.05 m past the line; ticks are 0.1 m long at 45°; the
// 0.1 m figure is centred 0.03 + 0.05 = 0.08 m above the line, reading left
// to right, or upwards on a vertical line.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { dimensionGeometry } from '../../src/draw/dimensions.ts'
import { exampleText } from '../lib/examples.ts'
import { attrs, drawn, texts } from '../lib/svg.ts'
import { assertWellFormedXml } from '../lib/xml.ts'

type Obj = Record<string, unknown>
const file = (extra: Obj): Obj => ({ openfloorplan: '0.0.1', ...extra })
const rendered = (f: Obj): ReturnType<typeof render> => render(JSON.stringify(f))

const close = (actual: readonly number[], expected: readonly number[], what: string): void => {
  assert.equal(actual.length, expected.length, what)
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${what}: ${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`))
}

/**
 * The figure's placement: its translate and its rotate (0 when none). The
 * rotate is −r for the OFP rotation r reduced to [0, 360), so a figure turned
 * a quarter anticlockwise (r = −90) is written rotate(-270).
 */
function figure (group: string): { at: number[], rotate: number, text: string } {
  const m = /<g transform="translate\(([-\d.]+),([-\d.]+)\)(?: rotate\(([-\d.]+)\))? scale\(1,-1\)"/.exec(group)
  if (!m) throw new Error(`no figure in ${group}`)
  return { at: [Number(m[1]), Number(m[2])], rotate: m[3] === undefined ? 0 : Number(m[3]), text: texts(group)[0] }
}

test('free, running east, offset 0.5: the line along y = 0.5, the figure above it (the spec\'s own example)', () => {
  const g = dimensionGeometry([0, 0], [3, 0], 0.5)!
  close(g.line.flat(), [0, 0.5, 3, 0.5], 'line')
  close(g.extensions.flat(2), [0, 0, 0, 0.55, 3, 0, 3, 0.55], 'extensions')
  // Each tick runs from p − t to p + t, t = 0.05 × (1, 1)/√2.
  const t = 0.05 / Math.SQRT2
  close(g.ticks.flat(2), [-t, 0.5 - t, t, 0.5 + t, 3 - t, 0.5 - t, 3 + t, 0.5 + t], 'ticks')
  close(g.figureAt, [1.5, 0.58], 'figure')
  assert.equal(g.figureRotation, 0)
  assert.equal(g.length, 3)
})

test('a negative offset puts the line on the right: y = −0.5, extensions running down to it, the figure still above', () => {
  const g = dimensionGeometry([0, 0], [3, 0], -0.5)!
  close(g.line.flat(), [0, -0.5, 3, -0.5], 'line')
  close(g.extensions.flat(2), [0, 0, 0, -0.55, 3, 0, 3, -0.55], 'extensions')
  close(g.figureAt, [1.5, -0.42], 'figure')
})

test('running west, offset 0.5: left is south, so y = −0.5; the figure still reads left to right', () => {
  const g = dimensionGeometry([3, 0], [0, 0], 0.5)!
  close(g.line.flat(), [3, -0.5, 0, -0.5], 'line')
  close(g.figureAt, [1.5, -0.42], 'figure')
  assert.equal(g.figureRotation, 0)
})

test('vertical lines read upwards, whichever way they were measured, the figure to the line\'s west', () => {
  for (const [from, to] of [[[0, 0], [0, 3]], [[0, 3], [0, 0]]] as const) {
    const g = dimensionGeometry(from, to, 0)!
    close(g.figureAt, [-0.08, 1.5], `figure ${JSON.stringify(from)}`)
    assert.equal(g.figureRotation, -90)
  }
})

test('a rotated line, 45°: the line moved along its left normal, the figure turned to it', () => {
  const g = dimensionGeometry([0, 0], [2, 2], 0.5)!
  const k = 0.5 / Math.SQRT2
  close(g.line.flat(), [-k, k, 2 - k, 2 + k], 'line')
  assert.equal(g.figureRotation, -45)
  const m = 0.08 / Math.SQRT2
  close(g.figureAt, [1 - k - m, 1 + k + m], 'figure')
  // Running south-west it reads the same way.
  assert.equal(dimensionGeometry([2, 2], [0, 0], 0.5)!.figureRotation, -45)
})

test('a zero offset draws no extension lines; coinciding ends draw nothing', () => {
  assert.deepEqual(dimensionGeometry([0, 0], [3, 0], 0)!.extensions, [])
  assert.equal(dimensionGeometry([1, 1], [1, 1], 0.5), undefined)
})

// ---- attached dimensions, through render ----

// An L corner: a runs east, b north from a's end, both 0.1 each side, so a's
// left (north) face is the inside one and stops at the mitre, x = 3.9, and
// its right face runs to the outside corner, x = 4.1.
const corner: Obj = file({
  walls: [
    { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
    { id: 'b', start: [4, 0], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'a', toEnd: 'end' }] },
    { id: 'slant', start: [10, 0], end: [12, 2], leftWidth: 0.1, rightWidth: 0.1 },
    { id: 'zero', start: [20, 0], end: [20, 0], leftWidth: 0.1, rightWidth: 0.1 }
  ],
  dimensions: [
    { id: 'd-ref', of: { element: 'a' }, offset: 0.5 },
    { id: 'd-left', of: { element: 'a', edge: 'left' }, offset: 0.3 },
    { id: 'd-right', of: { element: 'a', edge: 'right' }, offset: -0.3 },
    { id: 'd-b-left', of: { element: 'b', edge: 'left' }, offset: 0.2 },
    { id: 'd-slant', of: { element: 'slant', edge: 'left' }, offset: 0.5 },
    { id: 'd-zero', of: { element: 'zero', edge: 'left' } },
    { id: 'd-zero-ref', of: { element: 'zero' } },
    { id: 'd-free-zero', from: [1, 1], to: [1, 1], offset: 0.5 }
  ]
})
const cornerResult = rendered(corner)
const cornerSvg = cornerResult.svg ?? ''
const lineOf = (id: string): string => attrs(drawn(cornerSvg, id), 'd')[0].split('M')[1]

test('attached to the reference line: the wall\'s start and end, offset from the line', () => {
  assert.equal(lineOf('d-ref'), '0 0.5L4 0.5')
  assert.equal(figure(drawn(cornerSvg, 'd-ref')).text, '4.00 m')
})

test('attached to a face: the joined face from the wall geometry, the offset measured from the face', () => {
  // Left face y = 0.1, from the free end to the inside mitre; 0.3 further left is y = 0.4.
  assert.equal(lineOf('d-left'), '0 0.4L3.9 0.4')
  assert.equal(figure(drawn(cornerSvg, 'd-left')).text, '3.90 m')
  // Right face y = −0.1, to the outside corner; −0.3 is 0.3 further right, y = −0.4.
  assert.equal(lineOf('d-right'), '0 -0.4L4.1 -0.4')
  assert.equal(figure(drawn(cornerSvg, 'd-right')).text, '4.10 m')
  // Extension lines start on the face, not the reference line.
  assert.match(attrs(drawn(cornerSvg, 'd-left'), 'd')[0], /M0 0\.1L0 0\.45M3\.9 0\.1L3\.9 0\.45/)
  // b runs north: its left face is x = 3.9, from the inside mitre y = 0.1 to y = 3; 0.2 further west is x = 3.7.
  assert.equal(lineOf('d-b-left'), '3.7 0.1L3.7 3')
  const fb = figure(drawn(cornerSvg, 'd-b-left'))
  assert.deepEqual([fb.text, fb.rotate], ['2.90 m', -270])
})

test('attached to a face of a rotated wall: the face and offset along the wall\'s left normal', () => {
  // Left normal (−1, 1)/√2; the face 0.1 out, the line 0.5 beyond: 0.6/√2 = 0.4243 in each axis.
  assert.equal(lineOf('d-slant'), '9.5757 0.4243L11.5757 2.4243')
  const f = figure(drawn(cornerSvg, 'd-slant'))
  assert.deepEqual([f.text, f.rotate], ['2.828 m', -315])
})

test('nothing to measure: not drawn, and each reported once', () => {
  for (const id of ['d-zero', 'd-zero-ref', 'd-free-zero']) {
    assert.equal(cornerSvg.includes(`data-ofp-id="${id}"`), false, id)
    assert.equal(cornerResult.report.notDrawn.filter(e => e.id === id && e.row === 'not-drawn').length, 1, id)
  }
  assert.match(cornerResult.report.notDrawn.find(e => e.id === 'd-zero')!.message, /left face has no extent/)
  assertWellFormedXml(cornerSvg)
})

test('figures in the file\'s displayUnits: m, mm, cm and feet and inches', () => {
  const dim = { id: 'd', from: [0, 0], to: [3, 0], offset: 0.5 }
  const want: Array<[string | undefined, string]> = [[undefined, '3.00 m'], ['m', '3.00 m'], ['mm', '3000 mm'], ['cm', '300 cm'], ['ft', '9.84 ft'], ['in', '118 1/8 in'], ['ftIn', '9′ 10 1/8″']]
  for (const [unit, text] of want) {
    const svg = rendered(file({ ...(unit ? { displayUnits: unit } : {}), dimensions: [dim] })).svg ?? ''
    assert.equal(figure(drawn(svg, 'd')).text, text, String(unit))
  }
})

test('a dimension\'s style.stroke colours its lines and figure', () => {
  const svg = rendered(file({ dimensions: [{ id: 'd', from: [0, 0], to: [1, 0], style: { stroke: '#336699' } }] })).svg ?? ''
  const g = drawn(svg, 'd')
  assert.deepEqual(attrs(g, 'stroke'), ['#336699'])
  assert.match(g, /fill="#336699"/)
})

test('example 04: three dimensions in metres, where the file puts them', () => {
  const r = render(exampleText('04-basic-shed-base.json'))
  const svg = r.svg ?? ''
  const at = (id: string): string => attrs(drawn(svg, id), 'd')[0].split('M')[1]
  // dim-width: [0, 2.4] → [3, 2.4], offset 0.5 to the north.
  assert.equal(at('dim-width'), '0 2.9L3 2.9')
  assert.deepEqual(figure(drawn(svg, 'dim-width')), { at: [1.5, 2.98], rotate: 0, text: '3.00 m' })
  // dim-depth: [3, 0] → [3, 2.4] runs north; −0.5 is east, x = 3.5; it reads upwards, figure to the west.
  assert.equal(at('dim-depth'), '3.5 0L3.5 2.4')
  assert.deepEqual(figure(drawn(svg, 'dim-depth')), { at: [3.42, 1.2], rotate: -270, text: '2.40 m' })
  // dim-to-tree: [3, 1.6] → [4.1, 1.6], offset 0: on the measured line, no extension lines.
  assert.equal(attrs(drawn(svg, 'dim-to-tree'), 'd')[0].startsWith('M3 1.6L4.1 1.6M'), true)
  assert.deepEqual(figure(drawn(svg, 'dim-to-tree')), { at: [3.55, 1.68], rotate: 0, text: '1.10 m' })
  assert.equal(r.report.notDrawn.filter(e => e.id?.startsWith('dim-')).length, 0)
})
