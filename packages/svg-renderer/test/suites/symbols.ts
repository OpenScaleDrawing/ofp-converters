// The plan symbols as the renderer draws them: the primitive writer (one
// known answer per primitive and path-segment kind), placement in the gap
// frame and the stair frame, jambs, the parts drawn over the wall fill, paint,
// and the caps the renderer applies before calling the library. Placements
// are checked by evaluating the written transform, not with the renderer's
// own geometry.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { primitiveNodes, symbolGroup } from '../../src/draw/symbols-svg.ts'
import { stairBox } from '../../src/model/stair-outline.ts'
import { drawOfpCompass, drawOfpItem, drawOfpScaleBar, paintFromStyle, stairFootprint, type Primitive } from '../../src/plan-symbols.ts'
import { Writer } from '../../src/svg.ts'
import { placedGaps } from '../../src/symbols.ts'
import { modelOf } from '../lib/model.ts'
import { attrs, band, drawn, groups, texts } from '../lib/svg.ts'
import { exampleText } from '../lib/examples.ts'

type Obj = Record<string, unknown>

const write = (p: Primitive[], mode: Parameters<typeof primitiveNodes>[1] = { scaling: false, hairline: 'non-scaling' }): string[] =>
  primitiveNodes(p, mode).map(n => new Writer().write(n))
const black = { color: '#000000', width: 0.005, dash: 'solid' as const }
const base = { mark: 0, part: 'leaf' as const, stroke: black }
const HAIRLINE = 'stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" stroke-linecap="butt" stroke-linejoin="miter"'

// ---- the primitive writer ----

test('a line and a polyline, open and closed', () => {
  assert.deepEqual(write([
    { ...base, kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0.5 } },
    { ...base, kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: false },
    { ...base, kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true }
  ]), [
    `<path d="M0 0L1 0.5" fill="none" ${HAIRLINE} data-ofp-part="leaf"/>`,
    `<path d="M0 0L1 0L1 1" fill="none" ${HAIRLINE} data-ofp-part="leaf"/>`,
    `<path d="M0 0L1 0L1 1Z" fill="none" ${HAIRLINE} data-ofp-part="leaf"/>`
  ])
})

test('arcs: counter-clockwise in the y-up frame is sweep flag 1, clockwise 0, more than half a turn the large arc, a whole turn in two', () => {
  const arc = (start: number, sweep: number): Primitive => ({ ...base, kind: 'arc', center: { x: 0, y: 0 }, radius: 1, start, sweep })
  const d = (p: Primitive): string => attrs(write([p])[0], 'd')[0]
  // From (1, 0) a quarter turn anticlockwise to (0, 1); clockwise to (0, −1).
  assert.equal(d(arc(0, Math.PI / 2)), 'M1 0A1 1 0 0 1 0 1')
  assert.equal(d(arc(0, -Math.PI / 2)), 'M1 0A1 1 0 0 0 0 -1')
  // Three quarters anticlockwise ends at (0, −1), the long way round.
  assert.equal(d(arc(0, 1.5 * Math.PI)), 'M1 0A1 1 0 1 1 0 -1')
  assert.equal(d(arc(0, 2 * Math.PI)), 'M1 0A1 1 0 0 1 -1 0A1 1 0 0 1 1 0')
})

test('a circle, and a path of a line, an arc from the current point and a cubic, closed', () => {
  const [circle, path] = write([
    { ...base, kind: 'circle', center: { x: 1, y: 2 }, radius: 0.5 },
    {
      ...base,
      kind: 'path',
      start: { x: 0, y: 0 },
      segments: [
        { kind: 'line', to: { x: 1, y: 0 } },
        // About (1, 1) from (1, 0), a quarter turn anticlockwise: to (2, 1).
        { kind: 'arc', center: { x: 1, y: 1 }, sweep: Math.PI / 2 },
        { kind: 'cubic', c1: { x: 2, y: 2 }, c2: { x: 1, y: 2 }, to: { x: 0, y: 1 } }
      ],
      closed: true
    }
  ])
  assert.equal(circle, `<circle cx="1" cy="2" r="0.5" fill="none" ${HAIRLINE} data-ofp-part="leaf"/>`)
  assert.equal(attrs(path, 'd')[0], 'M0 0L1 0A1 1 0 0 1 2 1C2 2 1 2 0 1Z')
})

test('a fill is even-odd; a shape with no stroke says so', () => {
  const [node] = write([{ mark: 0, part: 'leaf', kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true, fill: { color: '#123456' } }])
  assert.match(node, /fill="#123456" fill-rule="evenodd" stroke="none"/)
})

test('text: un-flipped about its anchor, turned, in hundredths of a metre, its baseline 0.3 em below the middle of its em box', () => {
  const [node] = write([{ kind: 'text', mark: 0, part: 'label', text: 'N & S', at: { x: 1, y: 2 }, height: 0.2, anchor: 'middle', rotation: 30, color: '#000000' }])
  assert.equal(node, '<text transform="translate(1,2) scale(1,-1) rotate(30) scale(0.01)" y="6" font-family="sans-serif" font-size="20" text-anchor="middle" fill="#000000" data-ofp-part="label">N &amp; S</text>')
})

test('widths: the hairline is 1 pixel per 0.005 m, so thinner interior lines stay thinner; the fixed hairline and a styled width are in metres', () => {
  const interior: Primitive = { ...base, kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { color: '#000000', width: 0.004, dash: 'dashed' } }
  assert.match(write([interior])[0], /stroke-width="0\.8" vector-effect="non-scaling-stroke" stroke-dasharray="3\.2 2\.4"/)
  const fixed = write([interior], { scaling: false, hairline: 'fixed' })[0]
  assert.match(fixed, /stroke-width="0\.004" stroke-dasharray="0\.016 0\.012"/)
  assert.doesNotMatch(fixed, /vector-effect/)
  assert.match(write([interior], { scaling: true })[0], /stroke-width="0\.004" stroke-dasharray/)
})

test('a CSS variable with a fallback is written as the fallback, with the variable in style', () => {
  const [node] = write([{ ...base, kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { ...black, color: 'var(--ofp-background, #ffffff)' } }])
  assert.match(node, /stroke="#ffffff"/)
  assert.match(node, /style="stroke:var\(--ofp-background, #ffffff\)"/)
})

test('paint every part shares is written once on the symbol\'s group; vector-effect, which is not inherited, stays on each', () => {
  const line = (y: number, part: 'sill' | 'frame'): Primitive => ({ ...base, part, kind: 'line', from: { x: 0, y }, to: { x: 1, y } })
  const g = new Writer().write(symbolGroup([['transform', 'translate(1,2)']], [line(0, 'sill'), line(1, 'frame')], { scaling: false, hairline: 'non-scaling' }))
  assert.equal(g, '<g transform="translate(1,2)" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="butt" stroke-linejoin="miter">' +
    '<path d="M0 0L1 0" vector-effect="non-scaling-stroke" data-ofp-part="sill"/><path d="M0 1L1 1" vector-effect="non-scaling-stroke" data-ofp-part="frame"/></g>')
})

// ---- placement ----

type M = [number, number, number, number, number, number]

/** The matrix of an SVG transform list, as SVG composes it (translate, rotate and scale only). */
function matrixOf (transform: string): M {
  let m: M = [1, 0, 0, 1, 0, 0]
  for (const [, fn, args] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const a = args.split(/[ ,]+/).map(Number)
    const r = (a[0] ?? 0) * Math.PI / 180
    const t: M = fn === 'translate' ? [1, 0, 0, 1, a[0], a[1] ?? 0]
      : fn === 'rotate' ? [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
        : fn === 'scale' ? [a[0], 0, 0, a[1] ?? a[0], 0, 0] : (() => { throw new Error(fn) })()
    m = [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]]
  }
  return m
}
const apply = (m: M, p: [number, number]): [number, number] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]
/** Equal as written: the SVG carries 4 decimals. */
const close = (a: [number, number], b: [number, number], what: string): void =>
  assert.ok(Math.abs(a[0] - b[0]) <= 5e-5 && Math.abs(a[1] - b[1]) <= 5e-5, `${what}: [${a.join(', ')}] is not [${b.join(', ')}]`)

const file = (body: Obj): string => JSON.stringify({ openfloorplan: '0.0.1', ...body })

test('a door in a wall running north: its frame\'s +x runs north along the wall and its +y west, to the wall\'s left', () => {
  const svg = render(file({
    walls: [{ id: 'w', start: [0, 0], end: [0, 4], leftWidth: 0.1, rightWidth: 0.1 }],
    openings: [{ id: 'd', wall: 'w', kind: 'door', position: 1, width: 0.8 }]
  })).svg ?? ''
  const m = matrixOf(attrs(drawn(svg, 'd'), 'transform')[0])
  close(apply(m, [0, 0]), [0, 1], 'the gap centre')
  close(apply(m, [1, 0]), [0, 2], '+x')
  close(apply(m, [0, 1]), [-1, 1], '+y')
})

test('a door in a wall whose joined end moved: placed on the joined reference line, where its gap is cut', () => {
  // B's start, 0.05 from A's end, is joined to it at [4, 0], so B's reference line leans: the gap is cut on that line.
  const doc = {
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0 },
      { id: 'B', start: [4.05, 0], end: [4.05, 4], leftWidth: 0.1, rightWidth: 0, connections: [{ at: 'start', to: 'A', toEnd: 'end' }] }
    ],
    openings: [{ id: 'd', wall: 'B', kind: 'door', position: 2, width: 0.8 }]
  }
  const svg = render(file(doc)).svg ?? ''
  const centre = apply(matrixOf(attrs(drawn(svg, 'd'), 'transform')[0]), [0, 0])
  const model = modelOf({ openfloorplan: '0.0.1', ...doc })
  const frame = model.planFor(model.levels[0]).geometry.gaps.find(g => g.id === 'd')
  assert.ok(frame)
  close(centre, [frame.centre[0], frame.centre[1]], 'the gap frame\'s centre')
  assert.ok(centre[0] < 4.05 - 0.01, `not on the file's line at x 4.05: ${centre[0]}`)
})

test('a staircase heading east (direction 90): placed at its start, +y up the flight to the east, and its box from the symbol\'s outline', () => {
  const stair = { id: 's', start: [1, 1], direction: 90, width: 1, segments: [{ type: 'flight', risers: 8, length: 2 }] }
  const svg = render(file({ stairs: [stair] })).svg ?? ''
  const m = matrixOf(attrs(drawn(svg, 's'), 'transform')[0])
  close(apply(m, [0, 0]), [1, 1], 'start')
  close(apply(m, [0, 1]), [2, 1], '+y')
  close(apply(m, [1, 0]), [1, 0], '+x, the walker\'s right')
  // The box is the symbol's footprint, not the renderer's own outlines.
  const footprint = stairFootprint(stair, true)
  assert.ok(footprint)
  const xs = footprint.flat().map(p => p[0])
  const ys = footprint.flat().map(p => p[1])
  assert.deepEqual([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], [1, 0.5, 3, 1.5])
  assert.deepEqual(stairBox(stair, true), { minX: 1, minY: 0.5, maxX: 3, maxY: 1.5 })
})

// ---- jambs ----

test('jambs: none where two gaps touch or overlap, none where a gap reaches the end of its wall', () => {
  const model = modelOf({
    openfloorplan: '0.0.1',
    walls: [{ id: 'w', start: [0, 0], end: [8, 0], leftWidth: 0.1, rightWidth: 0.1 }],
    openings: [
      { id: 'end', wall: 'w', kind: 'door', position: 0.45, width: 0.9 },
      { id: 'a', wall: 'w', kind: 'window', position: 2, width: 1 },
      { id: 'b', wall: 'w', kind: 'window', position: 3, width: 1 },
      { id: 'c', wall: 'w', kind: 'window', position: 5, width: 1 },
      { id: 'd', wall: 'w', kind: 'window', position: 5.8, width: 1 },
      { id: 'alone', wall: 'w', kind: 'window', position: 6.75, width: 0.3 },
      { id: 'far', wall: 'w', kind: 'door', position: 7.6, width: 0.8 }
    ]
  })
  const gaps = placedGaps(model.planFor(model.levels[0]).geometry, id => model.element(id), id => model.visible(id))
  const jambs = Object.fromEntries([...gaps].map(([id, g]) => [id, [g.jambs.start, g.jambs.end]]))
  assert.deepEqual(jambs, {
    end: [false, true],
    a: [true, false],
    b: [false, true],
    c: [true, false],
    d: [false, true],
    alone: [true, true],
    far: [true, false]
  })
})

test('jambs: a gap reaching an end joined to another wall keeps its jamb there, whichever wall declares the join', () => {
  for (const [aConn, bConn] of [[[{ at: 'end', to: 'B', toEnd: 'start' }], []], [[], [{ at: 'start', to: 'A', toEnd: 'end' }]]]) {
    const model = modelOf({
      openfloorplan: '0.0.1',
      walls: [
        { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: aConn },
        { id: 'B', start: [4, 0], end: [8, 0], leftWidth: 0.1, rightWidth: 0.1, connections: bConn }
      ],
      openings: [{ id: 'p', wall: 'A', kind: 'door', position: 3.6, width: 0.8, operation: 'pocket', hingeEnd: 'end' }]
    })
    const gap = placedGaps(model.planFor(model.levels[0]).geometry, id => model.element(id), id => model.visible(id)).get('p')
    assert.deepEqual(gap?.jambs, { start: true, end: true })
  }
})

test('jambs: an end joined to a wall the view hides is a free end', () => {
  const model = modelOf({
    openfloorplan: '0.0.1',
    views: [{ id: 'v', rules: [{ tag: 'status:demolish', visible: false }] }],
    defaultView: 'v',
    walls: [
      { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'B', toEnd: 'start' }] },
      { id: 'B', start: [4, 0], end: [8, 0], leftWidth: 0.1, rightWidth: 0.1, tags: ['status:demolish'] }
    ],
    openings: [{ id: 'p', wall: 'A', kind: 'door', position: 3.6, width: 0.8, operation: 'pocket', hingeEnd: 'end' }]
  })
  const gap = placedGaps(model.planFor(model.levels[0]).geometry, id => model.element(id), id => model.visible(id)).get('p')
  assert.deepEqual(gap?.jambs, { start: true, end: false })
})

// ---- paint, and the parts over the wall fill ----

const pocket = (wallExtra: Obj = {}, door: Obj = {}): string => file({
  walls: [{ id: 'w', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1, ...wallExtra }],
  openings: [{ id: 'p', wall: 'w', kind: 'door', position: 3, width: 0.8, operation: 'pocket', ...door }]
})

test('a pocket door: the leaf in its pocket is drawn in the walls band between the walls\' fills and their outlines, in the page\'s colour', () => {
  const svg = render(pocket()).svg ?? ''
  const walls = band(svg, 'walls') ?? ''
  const fill = walls.indexOf('<g data-ofp-id="w">')
  const inWall = walls.indexOf('<g data-ofp-id="p" data-ofp-part="inWall">')
  const outline = walls.indexOf('<g data-ofp-id="w" data-ofp-part="outline">')
  assert.ok(fill >= 0 && fill < inWall && inWall < outline, `${fill} ${inWall} ${outline}`)
  const parts = groups(svg, 'p')
  assert.equal(parts.length, 2)
  assert.match(parts[0], /data-ofp-part="leafInWall"/)
  assert.match(parts[0], /stroke="#ffffff"[^>]*style="stroke:var\(--ofp-background, #ffffff\)"/)
  assert.doesNotMatch(parts[1], /InWall"/)
})

test('a pocket door in a wall drawn without fill: the leaf in its pocket in the door\'s own ink', () => {
  const parts = groups(render(pocket({ style: { stroke: '#336699' } })).svg ?? '', 'p')
  assert.match(parts[0], /data-ofp-part="leafInWall"/)
  assert.match(parts[0], /stroke="#000000"/)
  assert.doesNotMatch(parts[0], /ofp-background/)
  const styled = groups(render(pocket({ style: { stroke: '#336699' } }, { style: { stroke: '#aa0000' } })).svg ?? '', 'p')
  assert.match(styled[0], /stroke="#aa0000"/)
})

test('a pocket door in a wall with a light fill: the leaf in its pocket in ink, not the page\'s colour', () => {
  const parts = groups(render(pocket({ style: { fill: '#eeeeee' } })).svg ?? '', 'p')
  assert.match(parts[0], /data-ofp-part="leafInWall"/)
  assert.match(parts[0], /stroke="#000000"/)
  assert.doesNotMatch(parts[0], /ofp-background/)
})

test('a styled door: its stroke and fill, and its width in metres, scaling with the drawing', () => {
  const door = drawn(render(file({
    walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
    openings: [{ id: 'd', wall: 'w', kind: 'door', position: 2, width: 0.8, style: { stroke: '#aa0000', fill: '#00aa00', width: 0.02 } }]
  })).svg ?? '', 'd')
  assert.match(door, /fill="#00aa00"[^>]*data-ofp-part="leaf"/)
  assert.match(door, /stroke="#aa0000" stroke-width="0\.02"/)
  assert.doesNotMatch(door, /vector-effect/)
})

// ---- caps ----

test('a door with more leaves than the cap: drawn as with 8, and one limit line', () => {
  const folding = (leaves: number) => render(file({
    walls: [{ id: 'w', start: [0, 0], end: [12, 0], leftWidth: 0.1, rightWidth: 0.1 }],
    openings: [{ id: 'd', wall: 'w', kind: 'door', position: 6, width: 8, leaves, operation: 'folding' }]
  }))
  const r = folding(50)
  assert.deepEqual(r.report.limits.map(e => [e.row, e.id, e.message]), [['limit', 'd', 'openings/d: 50 leaves; the first 8 are drawn']])
  assert.deepEqual(r.report.rendererFaults, [])
  assert.equal(drawn(r.svg ?? '', 'd'), drawn(folding(8).svg ?? '', 'd'))
})

test('a flight with more risers than the cap: 200 drawn (a tread line at the bottom and between each pair), and one limit line', () => {
  const r = render(file({ stairs: [{ id: 's', start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 5000, length: 400 }] }] }))
  assert.deepEqual(r.report.limits.map(e => [e.row, e.id]), [['limit', 's']])
  const treads = attrs(drawn(r.svg ?? '', 's'), 'data-ofp-part').filter(p => p === 'tread').length
  assert.equal(treads, 199)
})

// ---- items ----

/** The transform of an item's symbol: the group inside its element group. */
const itemMatrix = (svg: string, id: string): M => matrixOf(attrs(drawn(svg, id), 'transform')[0])

test('an item at rotation 90 has its back at 3 o\'clock: the library\'s +y (the back) runs east', () => {
  const svg = render(file({ items: [{ id: 'b', type: 'bed', position: [2, 3], width: 1.4, depth: 2, rotation: 90 }] })).svg ?? ''
  const m = itemMatrix(svg, 'b')
  close(apply(m, [0, 0]), [2, 3], 'the centre')
  close(apply(m, [0, 1]), [3, 3], 'the back, +y, to the east')
  close(apply(m, [1, 0]), [2, 2], '+x, across, to the south')
})

test('a mirrored item is reflected across its back-to-front line before it is turned', () => {
  const item = { id: 's', type: 'sofa', position: [1, 1], width: 2, depth: 0.9, rotation: 90, mirror: true }
  const svg = render(file({ items: [item] })).svg ?? ''
  const m = itemMatrix(svg, 's')
  close(apply(m, [0, 1]), [2, 1], 'the back stays at the back, to the east')
  close(apply(m, [1, 0]), [1, 2], '+x, mirrored to −x, then turned: to the north')
  // The same item unmirrored has its +x to the south: only x is reflected.
  close(apply(itemMatrix(render(file({ items: [{ ...item, mirror: false }] })).svg ?? '', 's'), [1, 0]), [1, 0], 'unmirrored +x')
})

test('example 02 with item symbols: eight items drawn by the library, only the dining table labelled', () => {
  const ex02 = exampleText('02-open-plan-flat.json')
  const result = render(ex02)
  const svg = result.svg ?? ''
  for (const id of ['cab-1', 'sink-1', 'fridge-1', 'table-1', 'sofa-1', 'rug-1', 'ctable-1', 'radiator-1']) {
    assert.doesNotMatch(drawn(svg, id), /<rect /, id)
    assert.ok(attrs(drawn(svg, id), 'data-ofp-part').length > 0, `${id}: drawn by the library`)
  }
  assert.deepEqual(
    ['cab-1', 'sink-1', 'fridge-1', 'table-1', 'sofa-1', 'rug-1', 'ctable-1', 'radiator-1'].flatMap(id => groups(svg, id).flatMap(texts)),
    ['Dining table'])
  assert.deepEqual(result.report.notDrawn, [])
})

test('an item\'s symbol is the library\'s, placed: the same primitives, written in its group', () => {
  const item = { id: 'c', type: 'coffeeTable', position: [0, 0], width: 1, depth: 0.5 }
  const svg = render(file({ items: [item] })).svg ?? ''
  const d = drawOfpItem({ type: 'coffeeTable', width: 1, depth: 0.5 }, paintFromStyle(undefined))
  assert.equal(attrs(drawn(svg, 'c'), 'data-ofp-part').length, d.primitives.length)
})

test('an item too small for its symbol: drawn as its box by the library, labelled with its type, and reported once', () => {
  const r = render(file({ items: [{ id: 'p', type: 'stovetop', position: [0, 0], width: 0.2, depth: 0.2 }] }))
  const svg = r.svg ?? ''
  assert.deepEqual(groups(svg, 'p').flatMap(texts), ['stovetop'])
  assert.deepEqual(r.report.notDrawn.map(e => [e.row, e.id]), [['fallback', 'p']])
  assert.match(r.report.notDrawn[0].message, /too small for its symbol/)
})

test('an unknown item type: reported exactly once, drawn as its rectangle and labelled', () => {
  const r = render(file({ items: [{ id: 'h', type: 'hotTub', position: [0, 0], width: 2, depth: 2 }] }))
  const lines = [...r.report.repaired, ...r.report.dropped, ...r.report.notDrawn, ...r.report.rendererFaults].filter(e => e.id === 'h')
  assert.equal(lines.length, 1, JSON.stringify(lines))
  assert.deepEqual(groups(r.svg ?? '', 'h').flatMap(texts), ['other'])
})

test('an item\'s style.fill fills its rectangle under the symbol, which keeps its own stroke', () => {
  const svg = render(file({ items: [{ id: 'b', type: 'bed', position: [0, 0], width: 1, depth: 2, style: { fill: '#ffcc00', stroke: '#336699' } }] })).svg ?? ''
  const g = drawn(svg, 'b')
  assert.match(g, /^<g data-ofp-id="b"><rect x="-0.5" y="-1" width="1" height="2" transform="translate\(0,0\)" fill="#ffcc00" stroke="none"\/><g /)
  assert.ok(attrs(g, 'stroke').includes('#336699'))
})

// ---- compasses and scale bars ----

test('a compass at northAngle 20: translated only, with north drawn in by the library', () => {
  const svg = render(file({ metadata: { northAngle: 20 }, compasses: [{ id: 'c', position: [7.5, 2.5], size: 0.8 }] })).svg ?? ''
  const g = drawn(svg, 'c')
  assert.equal(attrs(g, 'transform')[0], 'translate(7.5,2.5)')
  const d = drawOfpCompass({ size: 0.8, northAngle: 20 }, paintFromStyle(undefined))
  assert.equal(attrs(g, 'data-ofp-part').length, d.primitives.length)
  assert.doesNotMatch(g, /data-ofp-part="unknownMark"/)
})

test('a compass with no northAngle points up and marks north unknown', () => {
  const g = drawn(render(file({ compasses: [{ id: 'c', position: [0, 0], size: 1, symbol: 'arrow' }] })).svg ?? '', 'c')
  assert.match(g, /data-ofp-part="unknownMark"/)
})

test('a scale bar: centred on its position along x, labelled in its units, else the file\'s displayUnits', () => {
  const bar = { id: 's', position: [1.5, -4], length: 2, divisions: 4 }
  const svg = render(file({ displayUnits: 'cm', scaleBars: [bar] })).svg ?? ''
  const g = drawn(svg, 's')
  assert.equal(attrs(g, 'transform')[0], 'translate(1.5,-4)')
  const d = drawOfpScaleBar({ length: 2, divisions: 4, units: 'cm' }, paintFromStyle(undefined))
  assert.deepEqual(texts(g), d.primitives.flatMap(p => p.kind === 'text' ? [p.text] : []))
  assert.match(texts(g).at(-1) ?? '', / cm$/)
  assert.match(texts(drawn(render(file({ displayUnits: 'cm', scaleBars: [{ ...bar, units: 'ft' }] })).svg ?? '', 's')).at(-1) ?? '', / ft$/)
})

test('example 04: the compass rose and scale bar drawn, nothing reported as not drawn', () => {
  const r = render(exampleText('04-basic-shed-base.json'))
  assert.deepEqual(r.report.notDrawn, [])
  for (const id of ['compass-1', 'scale-1']) assert.ok(attrs(drawn(r.svg ?? '', id), 'data-ofp-part').length > 0, id)
})
