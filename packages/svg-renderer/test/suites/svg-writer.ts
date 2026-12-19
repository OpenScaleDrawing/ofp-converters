// The SVG writer and the coordinate rules: numbers, escaping, the placement
// rule, strokes, the drawing's structure, and deterministic, well-formed
// output. Placements are checked by evaluating the written transform as SVG
// defines it, with a matrix evaluator written here, not the writer's code.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Drawing } from '../../src/drawing.ts'
import { render } from '../../src/index.ts'
import type { LevelInfo } from '../../src/model/model.ts'
import { addedTextKey } from '../../src/order.ts'
import { gapPlacement, placedGaps } from '../../src/symbols.ts'
import { el, formatNumber, placement, placementUnflipped, strokeAttrs, text, Writer } from '../../src/svg.ts'
import { exampleText } from '../lib/examples.ts'
import { modelOf, near } from '../lib/model.ts'
import { assertWellFormedXml } from '../lib/xml.ts'

type M = [number, number, number, number, number, number]

/** The matrix of an SVG transform list, applied left to right as SVG composes them. */
function matrixOf (transform: string): M {
  let m: M = [1, 0, 0, 1, 0, 0]
  for (const [, fn, args] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const a = args.split(/[ ,]+/).map(Number)
    let t: M
    if (fn === 'translate') t = [1, 0, 0, 1, a[0], a[1] ?? 0]
    else if (fn === 'scale') t = [a[0], 0, 0, a[1] ?? a[0], 0, 0]
    else if (fn === 'rotate') { const r = a[0] * Math.PI / 180; t = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0] } else throw new Error(fn)
    m = [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]]
  }
  return m
}
const apply = (m: M, p: number[]): number[] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]
/** Where a local point lands in OFP drawing coordinates, through the flipped group and a placement. */
const toDrawing = (place: string, local: number[]): number[] => {
  const svg = apply(matrixOf(`scale(1,-1) ${place}`), local)
  return [svg[0], -svg[1]]
}

test('numbers: at most 4 decimals, trailing zeros removed, never -0', () => {
  assert.equal(formatNumber(1.23456), '1.2346')
  assert.equal(formatNumber(2.5), '2.5')
  assert.equal(formatNumber(100), '100')
  assert.equal(formatNumber(-1.5), '-1.5')
  assert.equal(formatNumber(1.00001), '1')
  assert.equal(formatNumber(-0), '0')
  assert.equal(formatNumber(-0.00001), '0')
  assert.equal(formatNumber(-0.0001), '-0.0001')
  assert.equal(formatNumber(1e6), '1000000')
  assert.equal(formatNumber(Number.NaN), '0')
})

test('a number that is not finite is counted as a fault', () => {
  const w = new Writer()
  assert.equal(w.write(el('line', [['x1', Infinity], ['x2', 1]])), '<line x1="0" x2="1"/>')
  assert.equal(w.nonFinite, 1)
})

test('hostile strings are cleaned and escaped in attribute values and text', () => {
  const w = new Writer()
  const out = w.write(el('g', [['data-ofp-id', '"><script>alert(\'x\')</script>&\u0001']], [text('<b>&\uD800</b>')]))
  assert.equal(out, '<g data-ofp-id="&quot;&gt;&lt;script&gt;alert(&apos;x&apos;)&lt;/script&gt;&amp;�">&lt;b&gt;&amp;�&lt;/b&gt;</g>')
  assert.equal(w.replaced, 2)
  assertWellFormedXml(out)
})

test('element and attribute names never come from data', () => {
  assert.throws(() => new Writer().write(el('g onload=x', [])))
  assert.throws(() => new Writer().write(el('g', [['x" onload="y', '1']])))
})

test('undefined attributes are left out; number lists are space-separated', () => {
  assert.equal(new Writer().write(el('polygon', [['points', [0, 0.5, -0, 1.23456]], ['fill', undefined]])), '<polygon points="0 0.5 0 1.2346"/>')
})

test('the placement rule: translate(p) rotate(−r), so OFP\'s clockwise rotation reads clockwise on the page', () => {
  assert.equal(placement([1, 2], 0), 'translate(1,2)')
  assert.equal(placement([1, 2], 90), 'translate(1,2) rotate(-90)')
  // An asymmetric marker pointing up its own +y (12 o'clock at rotation 0),
  // at rotation 90, points to 3 o'clock: its tip one unit east of p.
  near(toDrawing(placement([3, 4], 90), [0, 1]), [4, 4], 'tip')
  near(toDrawing(placement([3, 4], 90), [0.3, 0]), [3, 3.7], 'its right side, now south')
  near(toDrawing(placement([3, 4], 0), [0, 1]), [3, 5], 'unrotated')
})

test('an opening in a wall running east is placed at its gap centre with rotation 0: its x along the wall, its y to the wall\'s left', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    walls: [
      { id: 'east', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'north', start: [6, 0], end: [6, 4], leftWidth: 0.1, rightWidth: 0.1 }
    ],
    openings: [
      { id: 'd', wall: 'east', kind: 'door', anchor: 'end', position: 1, width: 0.8 },
      { id: 'n', wall: 'north', kind: 'window', position: 2, width: 1 }
    ]
  })
  const gaps = placedGaps(m.planFor(m.levels[0]).geometry, id => m.element(id), id => m.visible(id))
  const placed = (id: string) => { const g = gaps.get(id); assert.ok(g, id); return gapPlacement(g.frame) }
  const d = placed('d')
  near(d.position, [3, 0], 'gap centre, 1 m back from the end')
  near(d.rotation, 0, 'wall angle 90 − 90')
  near(toDrawing(placement(d.position, d.rotation), [1, 0]), [4, 0], 'x runs east, along the wall')
  near(toDrawing(placement(d.position, d.rotation), [0, 1]), [3, 1], 'y runs north, the wall\'s left')
  const n = placed('n')
  near(n.rotation, 270, 'wall angle 0 − 90')
  near(toDrawing(placement(n.position, n.rotation), [1, 0]), [6, 3], 'x runs north, along the wall')
  near(toDrawing(placement(n.position, n.rotation), [0, 1]), [5, 2], 'y runs west, the wall\'s left')
})

test('a rotated ellipse: radiusX along x before rotation, turned clockwise', () => {
  // radiusX 2 at rotation 30: its end is [2 cos 30, −2 sin 30] from the centre.
  near(toDrawing(placement([1, 1], 30), [2, 0]), [1 + Math.sqrt(3), 0])
})

test('a hosted radiator placed at its centre and rotation has its back against the wall', () => {
  // Example 02's radiator: [5.9, 2], rotation 90; depth 0.1, so its back
  // (local +y, half the depth) touches the wall's face at x = 6.
  near(toDrawing(placement([5.9, 2], 90), [0, 0.05]), [5.95, 2])
})

test('text and images are counter-flipped: their local "up" (SVG −y) is up the page', () => {
  near(toDrawing(placementUnflipped([2, 3], 0), [0, -1]), [2, 4], 'above the baseline is up')
  near(toDrawing(placementUnflipped([2, 3], 0), [1, 0]), [3, 3], 'text runs to the right')
  near(toDrawing(placementUnflipped([2, 3], 90), [1, 0]), [2, 2], 'turned clockwise by 90, text runs down the page')
  // An image drawn at x = −w/2, y = −h/2: its top-left corner is up and left.
  near(toDrawing(placementUnflipped([0, 0], 0), [-1, -0.5]), [-1, 0.5])
})

test('strokes: a non-scaling 1 px hairline, a fixed 0.005 m one, or the style\'s width, with dashes in multiples of it', () => {
  assert.deepEqual(strokeAttrs('non-scaling', undefined, 'dashed'), [['stroke-width', 1], ['vector-effect', 'non-scaling-stroke'], ['stroke-dasharray', [4, 3]]])
  assert.deepEqual(strokeAttrs('fixed', undefined, 'dotted'), [['stroke-width', 0.005], ['stroke-dasharray', [0.005, 0.01]]])
  // The spec's example: dashed at width 0.01 has 0.04 m dashes and 0.03 m gaps.
  const w = strokeAttrs('non-scaling', 0.01, 'dashed')
  assert.equal(new Writer().write(el('line', w)), '<line stroke-width="0.01" stroke-dasharray="0.04 0.03"/>')
  assert.deepEqual(strokeAttrs('fixed', undefined, 'solid'), [['stroke-width', 0.005], ['stroke-dasharray', undefined]])
})

test('the drawing is written band by band, each level moved by its offset, then the sheet; empty groups left out', () => {
  const ground: LevelInfo = { id: 'ground', elevation: 0, height: 2.4, cutHeight: 1.2, offset: [0, 0] }
  const first: LevelInfo = { id: 'first', elevation: 3, height: 2.4, cutHeight: 1.2, offset: [7, 0] }
  const d = new Drawing()
  const node = (id: string): ReturnType<typeof el> => el('g', [['data-ofp-id', id]])
  d.add('sheet', { band: 'back', order: 0, area: 0, id: 'bg' }, node('bg'))
  d.add(first, addedTextKey('name-first'), node('name-first'))
  d.add(ground, { band: 'walls', order: 0, area: 0, id: 'w2' }, node('w2'))
  d.add(ground, { band: 'walls', order: 0, area: 0, id: 'w1' }, node('w1'))
  d.add(first, { band: 'walls', order: 0, area: 0, id: 'fw' }, node('fw'))
  d.add('sheet', addedTextKey('note'), node('note'))
  const out = d.nodes([{ level: ground, offset: [0, 0] }, { level: first, offset: [7, 0] }]).map(n => new Writer().write(n)).join('')
  assert.equal(out,
    '<g data-ofp-band="back"><g data-ofp-sheet=""><g data-ofp-id="bg"/></g></g>' +
    '<g data-ofp-band="walls"><g data-ofp-level="ground"><g data-ofp-id="w1"/><g data-ofp-id="w2"/></g>' +
    '<g data-ofp-level="first" transform="translate(7,0)"><g data-ofp-id="fw"/></g></g>' +
    '<g data-ofp-band="labels"><g data-ofp-level="first" transform="translate(7,0)"><g data-ofp-id="name-first"/></g>' +
    '<g data-ofp-sheet=""><g data-ofp-id="note"/></g></g>')
})

test('render gives an svg element with a viewBox in metres and the flipped group', () => {
  const svg = render(exampleText('03-two-level-house.json')).svg ?? ''
  // Walls −0.3..5.3 on the ground floor and 6.7..12.3 on the first, −0.3..4.3 up; each level's
  // name (0.35 m) centred 0.5 above, its top at 4.975; plus 0.5.
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="-0\.8 -5\.475 13\.6 6\.275"><g transform="scale\(1,-1\)"/)
})

test('output is deterministic and well-formed for every example', () => {
  for (const name of ['01-single-room.json', '02-open-plan-flat.json', '03-two-level-house.json', '04-basic-shed-base.json']) {
    const text = exampleText(name)
    const a = render(text).svg ?? ''
    assert.equal(render(text).svg, a, name)
    assert.equal(render(JSON.parse(text) as object).svg, render(JSON.parse(text) as object).svg, `${name}, parsed`)
    assertWellFormedXml(a)
  }
})

test('the id prefix: a hash of the input by default, different for different inputs; a caller\'s prefix made safe', () => {
  const file = (n: number): string => JSON.stringify({ openfloorplan: '0.0.1', views: [{ id: 'v', bounds: [[0, 0], [n, 0], [n, 1]] }], defaultView: 'v' })
  const id = (svg: string | undefined): string => /clipPath id="([^"]*)"/.exec(svg ?? '')?.[1] ?? ''
  assert.match(id(render(file(1), { bounds: true }).svg), /^ofp-[0-9a-f]{16}-bounds$/)
  assert.equal(id(render(file(1), { bounds: true }).svg), id(render(file(1), { bounds: true }).svg))
  assert.notEqual(id(render(file(1), { bounds: true }).svg), id(render(file(2), { bounds: true }).svg))
  const hostile = render(file(1), { bounds: true, idPrefix: '"><script>' })
  assert.equal(id(hostile.svg), '___script_-bounds')
  assert.equal(id(render(file(1), { bounds: true, idPrefix: '9 lives' }).svg), 'ofp-9_lives-bounds', 'an id cannot start with a digit')
  assertWellFormedXml(hostile.svg ?? '')
})
