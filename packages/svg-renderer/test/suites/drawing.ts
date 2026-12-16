// The drawing's worked examples, asserted on the SVG. Expected coordinates
// are worked out by hand from each file, in the comment beside them.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { exampleText } from '../lib/examples.ts'
import { blueWall, demolish, redLabel, room, separatorAcrossWall, threeWay, tJunction } from '../lib/fixtures.ts'
import { attrs, band, drawn, groups, pathPoints, ringArea, texts } from '../lib/svg.ts'

const svgOf = (file: object | string, options = {}): string => render(typeof file === 'string' ? file : JSON.stringify(file), options).svg ?? ''
const ds = (g: string): string[] => attrs(g, 'd')
const near = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a} is not ${b}`)

// ---- example 01 ----

const ex01 = exampleText('01-single-room.json')

test('example 01: four walls joined as one solid, each filled, mitres not stroked, the door\'s gap cut', () => {
  const svg = svgOf(ex01)
  // w-south runs east 0..4, 0.3 thick to the south; the door's gap is 0.6 ± 0.45 = 0.15..1.05.
  const south = drawn(svg, 'w-south')
  assert.deepEqual(ds(south), [
    'M-0.3 -0.3L0.15 -0.3L0.15 0L0 0ZM1.05 -0.3L4.3 -0.3L4 0L1.05 0Z',
    // Outer face, jamb and inner face of each piece; the mitre edges (0 0)–(−0.3 −0.3) and (4 0)–(4.3 −0.3) are not stroked.
    'M-0.3 -0.3L0.15 -0.3L0.15 0L0 0M4 0L1.05 0L1.05 -0.3L4.3 -0.3'
  ])
  assert.deepEqual(attrs(south, 'fill'), ['#4d4d4d', 'none'])
  for (const id of ['w-east', 'w-north', 'w-west']) assert.equal(attrs(drawn(svg, id), 'fill')[0], '#4d4d4d', id)
  // Every corner is mitred: each wall's polygon has the outer corner (±0.3 past the room) as a vertex.
  assert.match(ds(drawn(svg, 'w-east'))[0], /^M4\.3 -0\.3L4\.3 3\.3L4 3L4 0Z$/)
})

test('example 01: "Bedroom" at the room\'s point, 0.2 m text, in the labels band', () => {
  const svg = svgOf(ex01)
  const name = groups(svg, 'room-1')
  assert.equal(name.length, 1)
  assert.match(name[0], /transform="translate\(2,1\.5\) scale\(1,-1\)" font-family="sans-serif" font-size="0\.2"/)
  assert.deepEqual(texts(name[0]), ['Bedroom'])
  assert.ok(band(svg, 'labels')?.includes('Bedroom'))
})

test('example 01, "Existing": the window is hidden and that stretch of wall is unbroken', () => {
  const proposed = svgOf(ex01)
  const existing = svgOf(ex01, { view: 'view-existing' })
  assert.equal(groups(existing, 'window-1').length, 0)
  assert.equal(groups(proposed, 'window-1').length, 1)
  // w-north runs west 4..0 at y 3, 0.3 thick to the north: one ring, no gap.
  assert.equal(ds(drawn(existing, 'w-north'))[0], 'M4.3 3.3L-0.3 3.3L0 3L4 3Z')
  assert.equal(pathPoints(ds(drawn(proposed, 'w-north'))[0]).length, 2, 'two pieces round the window\'s gap')
  assert.deepEqual(texts(existing).filter(t => t === 'Bedroom'), ['Bedroom'])
})

test('a door before the opening symbols: a closed leaf across its gap, no movement mark, one report line', () => {
  const result = render(ex01)
  const door = drawn(result.svg ?? '', 'door-1')
  // The leaf: 0.9 wide across the gap, 0.04 thick, centred between the faces (y −0.15), at the gap centre [0.6, 0].
  assert.deepEqual(ds(door), ['M-0.45 -0.17L0.45 -0.17L0.45 -0.13L-0.45 -0.13Z'])
  assert.deepEqual(attrs(door, 'transform'), ['translate(0.6,0)'])
  assert.doesNotMatch(door, /[AC]\d|<circle|<line/, 'no arc or arrow')
  const lines = result.report.notDrawn.filter(e => e.id === 'door-1')
  assert.equal(lines.length, 1)
  assert.equal(lines[0].row, 'fallback')
})

// ---- example 02 ----

const ex02 = exampleText('02-open-plan-flat.json')

test('example 02: walls joined and filled, the entry door\'s gap 1.0 from the end of w1', () => {
  const svg = svgOf(ex02)
  // w1 runs east 0..6; anchor end, position 1.0, width 0.9: the gap is 4.55..5.45.
  assert.equal(ds(drawn(svg, 'w1'))[0], 'M-0.25 -0.25L4.55 -0.25L4.55 0L0 0ZM5.45 -0.25L6.25 -0.25L6 0L5.45 0Z')
  for (const id of ['w1', 'w2', 'w3', 'w4']) assert.equal(attrs(drawn(svg, id), 'fill')[0], '#4d4d4d', id)
})

test('example 02: the separator is a light dashed line', () => {
  const sep = drawn(svgOf(ex02), 'sep-1')
  assert.deepEqual(ds(sep), ['M2.6 0L2.6 4'])
  assert.deepEqual(attrs(sep, 'stroke'), ['#a6a6a6'])
  assert.deepEqual(attrs(sep, 'stroke-dasharray'), ['4 3'])
})

test('a separator is cut where it runs over a wall', () => {
  // The wall covers y 0.9..1.1; the separator runs x = 2 from y 0 to 2.
  assert.deepEqual(ds(drawn(svgOf(separatorAcrossWall), 's')), ['M2 0L2 0.9M2 1.1L2 2'])
})

test('example 02: the rug is drawn under the coffee table, by the larger-area-first rule', () => {
  const items = band(svgOf(ex02), 'items') ?? ''
  // Rug 2 × 1.4 = 2.8 m², coffee table 1 × 0.5 = 0.5 m²; equal band and order.
  assert.ok(items.indexOf('data-ofp-id="rug-1"') < items.indexOf('data-ofp-id="ctable-1"'))
})

test('example 02: the worktop is an outline over the units', () => {
  const svg = svgOf(ex02)
  const worktop = drawn(svg, 'worktop-1')
  assert.deepEqual(ds(worktop), ['M0 0.7L0.62 0.7L0.62 1.9L0 1.9Z'])
  assert.deepEqual(attrs(worktop, 'fill'), ['none'])
  assert.ok(svg.indexOf('data-ofp-band="worktops"') > svg.indexOf('data-ofp-band="items"'))
})

test('example 02, "No appliances": the fridge freezer is not drawn; everything else is', () => {
  const svg = svgOf(ex02, { view: 'view-no-appliances' })
  assert.equal(groups(svg, 'fridge-1').length, 0)
  for (const id of ['cab-1', 'sink-1', 'table-1', 'sofa-1', 'rug-1', 'ctable-1', 'radiator-1', 'worktop-1']) {
    assert.ok(groups(svg, id).length > 0, id)
  }
})

test('example 02, symbols off: every item a rectangle labelled with its name or its type in words', () => {
  const result = render(ex02, { itemSymbols: false })
  const svg = result.svg ?? ''
  const labels: Record<string, string> = {
    'cab-1': 'kitchen cabinet',
    'sink-1': 'kitchen sink',
    'fridge-1': 'fridge freezer',
    'table-1': 'Dining table',
    'sofa-1': 'sofa',
    'rug-1': 'rug',
    'ctable-1': 'coffee table',
    'radiator-1': 'radiator'
  }
  for (const [id, label] of Object.entries(labels)) {
    assert.match(drawn(svg, id), /<rect /, id)
    assert.deepEqual(groups(svg, id).flatMap(texts), [label], id)
  }
  // The radiator: 1 × 0.1 at its derived centre [5.9, 2], rotation 90.
  assert.deepEqual(attrs(drawn(svg, 'radiator-1'), 'transform'), ['translate(5.9,2) rotate(-90)'])
  assert.equal(result.report.notDrawn.filter(e => e.row === 'fallback' && e.id === undefined).length, 0, 'symbols off is no fallback')
})

// ---- example 03 ----

const ex03 = exampleText('03-two-level-house.json')

test('example 03: each plan at its offset, its walls joined, each plan named above it', () => {
  const svg = svgOf(ex03)
  const walls = band(svg, 'walls') ?? ''
  assert.match(walls, /^<g data-ofp-band="walls"><g data-ofp-level="ground"><g data-ofp-id="g-w1">/)
  assert.match(walls, /<g data-ofp-level="first" transform="translate\(7,0\)"><g data-ofp-id="f-balustrade">/)
  assert.equal(ds(drawn(svg, 'f-w1'))[0], 'M-0.3 -0.3L5.3 -0.3L5 0L0 0Z')
  // The balustrade is open: outlined, no fill.
  assert.deepEqual(attrs(drawn(svg, 'f-balustrade'), 'fill'), ['none'])
  // Each extent is −0.3..5.3 × −0.3..4.3; the name is centred 0.5 above it, at [2.5, 4.8].
  const names = [...svg.matchAll(/<g data-ofp-level-name="([^"]*)"><g transform="([^"]*)"[^>]*font-size="0\.35"[^>]*><text[^>]*>([^<]*)<\/text>/g)].map(m => [m[1], m[2], m[3]])
  assert.deepEqual(names, [['ground', 'translate(2.5,4.8) scale(1,-1)', 'Ground floor'], ['first', 'translate(2.5,4.8) scale(1,-1)', 'First floor']])
  assert.equal(render(ex03).report.layout.length, 0)
})

test('example 03: the floor opening on the first floor, the stair on the ground floor', () => {
  const svg = svgOf(ex03)
  const fo = band(svg, 'floorOpenings') ?? ''
  assert.match(fo, /^<g data-ofp-band="floorOpenings"><g data-ofp-level="first" transform="translate\(7,0\)"><g data-ofp-id="f-stairwell"><path d="M0 1L0\.9 1L0\.9 3\.45L0 3\.45Z"/)
  // The stair's outline: 0.9 wide centred on x 0.45, from y 0.2 for 3.25.
  assert.match(band(svg, 'stairs') ?? '', /^<g data-ofp-band="stairs"><g data-ofp-level="ground"><g data-ofp-id="stair-1"><path d="M0\.9 0\.2L0\.9 3\.45L0 3\.45L0 0\.2Z"/)
  assert.equal(render(ex03).report.notDrawn.filter(e => e.id === 'stair-1' && e.row === 'fallback').length, 1)
})

test('one level drawn: no level name', () => {
  assert.doesNotMatch(svgOf(ex03, { levels: ['first'] }), /data-ofp-level-name/)
})

// ---- the other worked examples ----

test('a status:existing door in a status:demolish wall: the wall hidden, its neighbours keep their mitres, the door drawn on its own', () => {
  const svg = svgOf(demolish)
  assert.equal(groups(svg, 'w-south').length, 0)
  const all = svgOf(demolish, { view: null })
  for (const id of ['w-east', 'w-west']) {
    assert.equal(ds(drawn(svg, id))[0], ds(drawn(all, id))[0], `${id} keeps its mitre`)
  }
  // With the wall hidden, its neighbour's mitre edge is outlined.
  assert.equal(ds(drawn(svg, 'w-east'))[1], 'M4 3L4 0L4.3 -0.3L4.3 3.3')
  assert.deepEqual(attrs(drawn(svg, 'door-1'), 'transform'), ['translate(2,0)'])
})

test('a label attached to a hidden wall is still drawn, placed from the wall', () => {
  // The wall's midpoint [2, 0] plus the offset [0, −1].
  assert.match(drawn(svgOf(demolish), 'note'), /transform="translate\(2,-1\) scale\(1,-1\)"/)
})

test('a wall styled with a stroke only: outlined in that colour, no fill; unstyled walls beside it filled grey', () => {
  const svg = svgOf(blueWall)
  const east = drawn(svg, 'w-east')
  assert.deepEqual(attrs(east, 'fill'), ['none'])
  assert.deepEqual(attrs(east, 'stroke'), ['#336699'])
  for (const id of ['w-south', 'w-north', 'w-west']) assert.equal(attrs(drawn(svg, id), 'fill')[0], '#4d4d4d', id)
  // With styling off it is a plain wall.
  assert.equal(attrs(drawn(svgOf(blueWall, { style: false }), 'w-east'), 'fill')[0], '#4d4d4d')
})

test('a label whose fill is "red" is drawn in the default colour, and reported', () => {
  const result = render(JSON.stringify(redLabel))
  assert.match(drawn(result.svg ?? '', 'red'), /fill="#000000"/)
  assert.deepEqual(result.report.repaired.map(e => [e.row, e.id, e.at]), [['optional-invalid', 'red', 'style.fill']])
})

test('the T-junction: B runs to A\'s near face; A is unchanged and its face is not stroked across B', () => {
  const svg = svgOf(tJunction)
  const [bFill] = ds(drawn(svg, 'B'))
  const b = pathPoints(bFill)[0]
  assert.deepEqual([Math.min(...b.map(p => p[0])), Math.max(...b.map(p => p[0])), Math.min(...b.map(p => p[1])), Math.max(...b.map(p => p[1]))], [1.95, 2.05, 0.1, 2])
  const [aFill, aStroke] = ds(drawn(svg, 'A'))
  assert.equal(aFill, 'M0 -0.2L4 -0.2L4 0.1L0 0.1Z')
  assert.equal(aStroke, 'M1.95 0.1L0 0.1L0 -0.2L4 -0.2L4 0.1L2.05 0.1')
})

test('three walls at 120°: mitred halfway between, meeting at the centre with no gap or overlap', () => {
  const svg = svgOf(threeWay)
  // Each: the strip 2 × 0.2 less the end cut by the two mitres at 60° to it: 0.4 − 0.1 × 0.1 / tan 60°.
  const expected = 0.4 - 0.01 / Math.tan(Math.PI / 3)
  let total = 0
  for (const id of ['w0', 'w120', 'w240']) {
    const [fill, stroke] = ds(drawn(svg, id))
    const ring = pathPoints(fill)[0]
    assert.deepEqual(ring[0], [0, 0], `${id} reaches the centre`)
    near(ringArea(ring), expected, id)
    total += ringArea(ring)
    assert.ok(!pathPoints(stroke).some(run => run.some(p => p[0] === 0 && p[1] === 0)), `${id}: no stroke at the centre`)
  }
  near(total, 3 * expected, 'together')
})

test('walls are drawn from the plan geometry\'s notes: a wall left with nothing is reported, not drawn', () => {
  const result = render(JSON.stringify({ openfloorplan: '0.0.1', walls: [{ ...room()[0], connections: [] }, { id: 'dot', start: [9, 9], end: [9, 9], leftWidth: 0.1, rightWidth: 0.1 }] }))
  assert.equal(groups(result.svg ?? '', 'dot').length, 0)
  assert.ok(result.report.dropped.some(e => e.row === 'wall-geometry' && e.id === 'dot'), JSON.stringify(result.report))
})
