// The drawing's worked examples, asserted on the SVG. Expected coordinates
// are worked out by hand from each file, in the comment beside them.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { exampleText } from '../lib/examples.ts'
import { blueWall, demolish, redLabel, room, separatorAcrossWall, threeWay, tJunction } from '../lib/fixtures.ts'
import { attrs, band, drawn, groups, inMetres, pathPoints, ringArea, texts } from '../lib/svg.ts'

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

const areaOf = (polygon: object, rest: object = {}): string => svgOf({ openfloorplan: '0.0.1', areas: [{ id: 'a', name: 'Terrace', polygon, ...rest }] })
const nameAt = (svg: string): string | undefined => /data-ofp-text="name"><g transform="translate\(([^)]*)\)/.exec(svg)?.[1]

test('an area shows its name at its centre, 0.2 m text, in the labels band', () => {
  const svg = areaOf({ outer: [[0, 0], [6, 0], [6, 2], [0, 2]] })
  assert.equal(nameAt(svg), '3,1')
  const [outline, name] = groups(svg, 'a')
  assert.deepEqual(ds(outline), ['M0 0L6 0L6 2L0 2Z'])
  assert.match(name, /font-size="0\.2"/)
  assert.deepEqual(texts(name), ['Terrace'])
  assert.ok(band(svg, 'labels')?.includes('Terrace'))
})

test('an area\'s name stays inside an L-shaped outline and out of a hole', () => {
  // The L's box is 0..6 by 0..4, centre (3, 2), outside it: level with y 2 the area runs 0..1, middle 0.5.
  assert.equal(nameAt(areaOf({ outer: [[0, 0], [6, 0], [6, 1], [1, 1], [1, 4], [0, 4]] })), '0.5,2')
  // The hole 2..5 covers the centre (3, 2): of the stretches 0..2 and 5..6 the wider is 0..2, middle 1.
  assert.equal(nameAt(areaOf({ outer: [[0, 0], [6, 0], [6, 4], [0, 4]], holes: [[[2, 1], [5, 1], [5, 3], [2, 3]]] })), '1,2')
})

test('an area with no name shows none, and nor does a named floor opening or worktop', () => {
  const polygon = { outer: [[0, 0], [2, 0], [2, 2], [0, 2]] }
  assert.deepEqual(texts(areaOf(polygon, { name: undefined })), [])
  const svg = svgOf({ openfloorplan: '0.0.1', floorOpenings: [{ id: 'f', name: 'Void', polygon }], worktops: [{ id: 'w', name: 'Island', polygon }] })
  assert.equal(groups(svg, 'f').length, 1)
  assert.equal(groups(svg, 'w').length, 1)
  assert.deepEqual(texts(svg), [])
})

test('text is written in hundredths of a metre inside scale(0.01), so a text caret is a hairline, not a metre-wide block', () => {
  // The raw SVG, not read back into metres: "Bedroom" is 0.2 m, so font-size 20 under a group ending in scale(0.01).
  const raw = svgOf(ex01)
  assert.match(raw, /<g transform="translate\(2,1\.5\) scale\(1,-1\) scale\(0\.01\)" font-family="sans-serif" font-size="20" /)
  const blocks = [...raw.matchAll(/<g transform="([^"]*)"[^>]*font-size="([^"]*)"[^>]*><text/g)]
  assert.ok(blocks.length > 0)
  for (const [, transform, size] of blocks) {
    assert.match(transform, / scale\(0\.01\)$/)
    assert.ok(Number(size) >= 1, `font-size ${size} is in hundredths of a metre`)
  }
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

test('example 01: the door and the two-pane window drawn by the plan symbols, each in its gap, with no report line', () => {
  const result = render(ex01)
  const svg = result.svg ?? ''
  const door = drawn(svg, 'door-1')
  // The gap frame: centre [0.6, 0] on w-south's reference line, which runs east, so the frame is not turned.
  assert.deepEqual(attrs(door, 'transform'), ['translate(0.6,0)'])
  // The leaf, 0.03 thick, hinged at the gap's start (x −0.45) and swung 90° to the wall's left (+y, into the room); its arc from the far jamb.
  assert.deepEqual(attrs(door, 'data-ofp-part'), ['leaf', 'swing'])
  assert.deepEqual(ds(door), ['M-0.45 0L-0.45 0.9L-0.42 0.9L-0.42 0Z', 'M0.45 0A0.9 0.9 0 0 1 -0.45 0.9'])
  const window = drawn(svg, 'window-1')
  // w-north runs west from [4, 3], so the frame is turned 180°; the gap is 2 ± 0.6 along it.
  assert.deepEqual(attrs(window, 'transform'), ['translate(2,3) rotate(-180)'])
  const parts = attrs(window, 'data-ofp-part')
  assert.equal(parts.filter(p => p === 'swing').length, 2, 'two casements, each with its arc')
  assert.equal(parts.filter(p => p === 'sill').length, 2, 'a line at each face')
  // Every sill and frame line lies in the gap, between the faces (the wall is 0.3 thick to the frame's −y).
  for (const [i, d] of ds(window).entries()) {
    if (parts[i] !== 'sill' && parts[i] !== 'frame') continue
    for (const [x, y] of pathPoints(d)[0]) assert.ok(Math.abs(x) <= 0.6 + 1e-9 && y >= -0.3 - 1e-9 && y <= 1e-9, `${parts[i]} ${d}`)
  }
  const all = [...result.report.repaired, ...result.report.notDrawn, ...result.report.limits, ...result.report.rendererFaults]
  assert.deepEqual(all.filter(e => e.id === 'door-1' || e.id === 'window-1'), [])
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
  assert.deepEqual(ds(worktop), ['M0 0.7L0.6 0.7L0.6 1.9L0 1.9Z'])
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
  assert.match(walls, /<g data-ofp-level="first" transform="translate\(7,0\)"><g data-ofp-id="f-w1">/)
  assert.equal(ds(drawn(svg, 'f-w1'))[0], 'M-0.3 -0.3L5.3 -0.3L5 0L0 0Z')
  // The balustrade is open: outlined, no fill.
  assert.deepEqual(attrs(drawn(svg, 'f-balustrade'), 'fill'), ['none'])
  // Each extent is −0.3..5.3 × −0.3..4.3; the name is centred 0.5 above it, at [2.5, 4.8].
  const names = [...inMetres(svg).matchAll(/<g data-ofp-level-name="([^"]*)"><g transform="([^"]*)"[^>]*font-size="0\.35"[^>]*><text[^>]*>([^<]*)<\/text>/g)].map(m => [m[1], m[2], m[3]])
  assert.deepEqual(names, [['ground', 'translate(2.5,4.8) scale(1,-1)', 'Ground floor'], ['first', 'translate(2.5,4.8) scale(1,-1)', 'First floor']])
  assert.equal(render(ex03).report.layout.length, 0)
})

test('example 03: the floor opening on the first floor, the stair on the ground floor', () => {
  const svg = svgOf(ex03)
  const fo = band(svg, 'floorOpenings') ?? ''
  assert.match(fo, /^<g data-ofp-band="floorOpenings"><g data-ofp-level="first" transform="translate\(7,0\)"><g data-ofp-id="f-stairwell"><path d="M0 1L0\.9 1L0\.9 3\.45L0 3\.45Z"/)
  // The stair symbol at its start [0.45, 0.2], heading north, so not turned.
  assert.match(band(svg, 'stairs') ?? '', /^<g data-ofp-band="stairs"><g data-ofp-level="ground"><g data-ofp-id="stair-1"><g transform="translate\(0\.45,0\.2\)"/)
  const stair = drawn(svg, 'stair-1')
  const parts = attrs(stair, 'data-ofp-part')
  // Its outline: 0.9 wide centred on the start, 3.25 long.
  const outline = ds(stair).filter((_, i) => parts[i] === 'outline').flatMap(d => pathPoints(d)[0])
  assert.deepEqual([Math.min(...outline.map(p => p[0])), Math.max(...outline.map(p => p[0])), Math.min(...outline.map(p => p[1])), Math.max(...outline.map(p => p[1]))], [-0.45, 0.45, 0, 3.25])
  // 14 risers: a tread line at the bottom and at each of the 12 steps between, 0.25 apart; and the direction-of-travel line.
  assert.equal(parts.filter(p => p === 'tread').length, 13)
  assert.ok(parts.includes('travel'))
  const result = render(ex03)
  assert.deepEqual([...result.report.notDrawn, ...result.report.repaired].filter(e => e.id === 'stair-1'), [])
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
  // Each pair of neighbours shares the mitre from the centre along their bisector, 0.1 / sin 60° long:
  // between 0° and 120° at bearing 60°, (0.1, 0.0577); between 120° and 240° at 180°, (0, −0.1155);
  // between 240° and 0° at 300°, (−0.1, 0.0577). Each wall is the centre, its two mitre ends and its far corners.
  const m60 = [0.1, 0.0577]
  const m180 = [0, -0.1155]
  const m300 = [-0.1, 0.0577]
  const expected: Record<string, number[][]> = {
    w0: [[0, 0], m60, [0.1, 2], [-0.1, 2], m300],
    w120: [[0, 0], m180, [1.6821, -1.0866], [1.7821, -0.9134], m60],
    w240: [[0, 0], m300, [-1.7821, -0.9134], [-1.6821, -1.0866], m180]
  }
  for (const [id, ring] of Object.entries(expected)) {
    const [fill, stroke] = ds(drawn(svg, id))
    assert.deepEqual(pathPoints(fill), [ring], id)
    near(ringArea(ring), 0.4 - 0.01 / Math.tan(Math.PI / 3), `${id} area`)
    // The mitres are shared, so not stroked: the outline runs from one mitre end round the far end to the other.
    assert.deepEqual(pathPoints(stroke), [ring.slice(1)], `${id} outline`)
  }
})

test('joined walls with a styled width: outlines written after every fill, square caps covering the corner', () => {
  const svg = svgOf({
    openfloorplan: '0.0.1',
    walls: [
      { id: 'a', start: [0, 0], end: [3, 0], leftWidth: 0, rightWidth: 0.3, style: { stroke: '#cc0000', fill: '#dddddd', width: 0.06 }, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
      { id: 'b', start: [3, 0], end: [3, 2], leftWidth: 0, rightWidth: 0.3, style: { stroke: '#cc0000', fill: '#dddddd', width: 0.06 } }
    ]
  })
  const walls = band(svg, 'walls') ?? ''
  // Both fills, then both outlines.
  assert.deepEqual([...walls.matchAll(/<g data-ofp-id="(\w)"( data-ofp-part="outline")?>/g)].map(m => m[1] + (m[2] ? ':outline' : '')), ['a', 'b', 'a:outline', 'b:outline'])
  // a's outer face ends at the outer corner (3.3, −0.3) and b's starts there; with square caps each runs on
  // 0.03 past it, so the corner square 3.3..3.33 × −0.33..−0.3 is covered by both.
  assert.deepEqual(pathPoints(ds(drawn(svg, 'a'))[1]), [[[3, 0], [0, 0], [0, -0.3], [3.3, -0.3]]])
  assert.deepEqual(pathPoints(ds(drawn(svg, 'b'))[1]), [[[3.3, -0.3], [3.3, 2], [3, 2], [3, 0]]])
  for (const id of ['a', 'b']) {
    assert.deepEqual(attrs(drawn(svg, id), 'stroke-linecap'), ['square'])
    assert.deepEqual(attrs(drawn(svg, id), 'stroke-width'), ['0.06'])
  }
})

test('a dashed wall outline ends in butt caps, so its dashes keep the pattern\'s lengths', () => {
  const svg = svgOf({
    openfloorplan: '0.0.1',
    walls: [{ id: 'a', start: [0, 0], end: [3, 0], leftWidth: 0, rightWidth: 0.3, style: { stroke: '#cc0000', width: 0.06, dash: 'dashed' } }]
  })
  assert.deepEqual(attrs(drawn(svg, 'a'), 'stroke-linecap'), ['butt'])
  assert.equal(attrs(drawn(svg, 'a'), 'stroke-dasharray').length, 1)
})

test('rotations are written reduced to 0..360, as their boxes are computed', () => {
  const svg = svgOf({
    openfloorplan: '0.0.1',
    items: [{ id: 'i', type: 'sofa', position: [0, 0], width: 1, depth: 1, rotation: 1e20 }],
    labels: [{ id: 'l', text: 'x', size: 0.2, position: [2, 0], rotation: -450 }],
    shapes: [{ id: 's', kind: 'ellipse', center: [4, 0], radiusX: 1, radiusY: 0.5, rotation: 1e300 }]
  })
  // 1e20 mod 360 is 280; −450 is 270; 1e300 mod 360 is 0 in doubles, so no rotate at all.
  assert.deepEqual(attrs(drawn(svg, 'i'), 'transform'), ['translate(0,0) rotate(-280)'])
  assert.match(drawn(svg, 'l'), /transform="translate\(2,0\) rotate\(-270\) scale\(1,-1\)"/)
  assert.equal(1e300 % 360, 0)
  assert.match(drawn(svg, 's'), /<ellipse rx="1" ry="0\.5" transform="translate\(4,0\)"/)
})

test('a label attached to a label on a level is drawn on that level, moved with it, and not when it is hidden', () => {
  const file = {
    openfloorplan: '0.0.1',
    levels: [{ id: 'g', elevation: 0 }, { id: 'u', elevation: 3, offset: [20, 0] }],
    walls: [{ id: 'w', level: 'u', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
    labels: [
      { id: 'A', level: 'u', text: 'A', size: 0.2, position: [1, 1] },
      { id: 'B', text: 'B', size: 0.2, attachment: { element: 'A', offset: [0, -0.5] } },
      { id: 'C', text: 'C', size: 0.2, attachment: { element: 'B', offset: [0, -0.5] } }
    ]
  }
  const labels = band(svgOf(file), 'labels') ?? ''
  // In level u's group (moved by [20, 0]) at [1, 0.5] and [1, 0], not on the sheet.
  assert.match(labels, /<g data-ofp-level="u" transform="translate\(20,0\)">.*<g data-ofp-id="B"><g transform="translate\(1,0\.5\) scale/)
  assert.match(labels, /<g data-ofp-id="C"><g transform="translate\(1,0\) scale/)
  assert.doesNotMatch(labels, /data-ofp-sheet/)
  const onlyG = svgOf(file, { levels: ['g'] })
  for (const id of ['A', 'B', 'C']) assert.equal(groups(onlyG, id).length, 0, id)
})

test('a tall wall drawn on another level\'s plan joins only walls of that plan, with no report line', () => {
  const result = render(JSON.stringify({
    openfloorplan: '0.0.1',
    levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 2.7, offset: [10, 0] }],
    walls: [
      { id: 'tall', level: 'g', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, height: 5.4, connections: [{ at: 'end', to: 'low', toEnd: 'start' }] },
      { id: 'low', level: 'g', start: [4, 0], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 }
    ]
  }))
  assert.deepEqual([result.report.repaired, result.report.dropped], [[], []])
  // On f the tall wall's end is square: 0..4 × −0.1..0.1. On g it is mitred into low.
  const fWalls = /<g data-ofp-level="f" transform="translate\(10,0\)">(.*)/.exec(band(result.svg ?? '', 'walls') ?? '')?.[1] ?? ''
  assert.match(fWalls, /<g data-ofp-id="tall"><path d="M0 -0\.1L4 -0\.1L4 0\.1L0 0\.1Z"/)
})

test('the clip-path id is the same whether the file is passed as text, bytes with a byte-order mark, or parsed', () => {
  const doc = { openfloorplan: '0.0.1', views: [{ id: 'v', name: 'Été', bounds: [[0, 0], [2, 0], [2, 1]] }], defaultView: 'v', labels: [{ id: 'l', text: 'é', size: 0.2, position: [1, 0.5] }] }
  const text = JSON.stringify(doc)
  const ids = [
    render(text, { bounds: true }),
    render(new TextEncoder().encode(`\uFEFF${text}`), { bounds: true }),
    render(doc, { bounds: true })
  ].map(r => /<clipPath id="([^"]*)"/.exec(r.svg ?? '')?.[1])
  assert.ok(ids[0])
  assert.deepEqual(ids, [ids[0], ids[0], ids[0]])
})

test('walls are drawn from the plan geometry\'s notes: a wall left with nothing is reported, not drawn', () => {
  const result = render(JSON.stringify({ openfloorplan: '0.0.1', walls: [{ ...room()[0], connections: [] }, { id: 'dot', start: [9, 9], end: [9, 9], leftWidth: 0.1, rightWidth: 0.1 }] }))
  assert.equal(groups(result.svg ?? '', 'dot').length, 0)
  assert.ok(result.report.dropped.some(e => e.row === 'wall-geometry' && e.id === 'dot'), JSON.stringify(result.report))
})
