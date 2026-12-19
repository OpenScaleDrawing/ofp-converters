// Level layout and the frame: each level at its offset unless the plans
// overlap, then all in a row. Extents are worked out by hand from items
// (a w × d rectangle round its position) and walls with free, square ends.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { layoutLevels, planExtent } from '../../src/layout.ts'
import { exampleText } from '../lib/examples.ts'
import { modelOf, modelOfText, near } from '../lib/model.ts'

type Obj = Record<string, unknown>
const item = (id: string, position: number[], width: number, depth: number, level?: string): Obj =>
  ({ id, type: 'other', name: id, position, width, depth, ...(level ? { level } : {}) })
const offsets = (file: object, levels?: string[]): number[][] =>
  layoutLevels(modelOf(file, levels ? { levels } : {})).levels.map(l => [...l.offset])
const viewBox = (svg: string | undefined): string => /viewBox="([^"]*)"/.exec(svg ?? '')?.[1] ?? ''

test('example 03: two plans side by side by their offsets, no automatic layout', () => {
  const m = modelOfText(exampleText('03-two-level-house.json'))
  const layout = layoutLevels(m)
  assert.equal(layout.automatic, false)
  assert.deepEqual(layout.levels.map(l => [l.level.id, ...l.offset]), [['ground', 0, 0], ['first', 7, 0]])
  // Walls traced on their inner faces, 0.3 thick outside a 5 × 4 room, mitred: −0.3 to 5.3 by −0.3 to 4.3.
  assert.deepEqual(layout.levels.map(l => l.extent), [
    { minX: -0.3, minY: -0.3, maxX: 5.3, maxY: 4.3 },
    { minX: -0.3, minY: -0.3, maxX: 5.3, maxY: 4.3 }
  ])
  assert.deepEqual(render(exampleText('03-two-level-house.json')).report.layout, [])
})

test('example 03 with a compass on the sheet: still no automatic layout', () => {
  const file = JSON.parse(exampleText('03-two-level-house.json')) as Obj
  file.compasses = [{ id: 'c', position: [3, 2], size: 1 }]
  assert.equal(layoutLevels(modelOf(file)).automatic, false)
  assert.deepEqual(render(JSON.stringify(file)).report.layout, [])
})

const threeLevels = {
  openfloorplan: '0.0.1',
  levels: [{ id: 'l0', elevation: 0 }, { id: 'l1', elevation: 3 }, { id: 'l2', elevation: 6, offset: [20, 0] }],
  // l0: item 0..4 × 0..2 and a wall 0..4 × 2.9..3.1; l1: 0..2 × 0..2; l2: 0..1 × 0..1.
  walls: [{ id: 'w0', level: 'l0', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 }],
  items: [item('i0', [2, 1], 4, 2, 'l0'), item('i1', [1, 1], 2, 2, 'l1'), item('i2', [0.5, 0.5], 1, 1, 'l2')],
  compasses: [{ id: 'compass', position: [10, 10], size: 1 }]
}

test('the spec\'s three levels: two at [0, 0] overlap, so all three go in a row from the lowest; the sheet compass stays', () => {
  const m = modelOf(threeLevels)
  const layout = layoutLevels(m)
  assert.equal(layout.automatic, true)
  near(planExtent(m, m.levels[0]).maxY, 3.1, 'the wall is part of the extent')
  // l0 stays at [0, 0], right edge 4; l1 at 4 + 1 − 0 = 5, right edge 7; l2 at 7 + 1 − 0 = 8.
  assert.deepEqual(layout.levels.map(l => [...l.offset]), [[0, 0], [5, 0], [8, 0]])
  const result = render(JSON.stringify(threeLevels))
  assert.equal(result.report.layout.length, 1)
  assert.match(result.report.layout[0].message, /laid out in a row/)
  // The compass is drawn once, on the sheet, at its own coordinates. Frame: plans 0..9 × 0..3.1, each
  // level's name (0.35 m, centred 0.5 above its plan, so its top at 3.1 + 0.5 + 0.175), and the
  // compass as drawn, inside its 1 m circle about [10, 10] (the rose's box is 0.975 of it); plus 0.5.
  assert.equal(result.report.notDrawn.filter(e => e.id === 'compass').length, 0)
  assert.match(result.svg ?? '', /<g data-ofp-id="compass"><g transform="translate\(10,10\)">/)
  assert.equal(viewBox(result.svg), '-0.5 -10.9856 11.4875 11.4856')
})

test('a level moved into the row keeps its own y offset', () => {
  const file = { ...threeLevels, levels: [{ id: 'l0', elevation: 0 }, { id: 'l1', elevation: 3, offset: [0, 3] }] }
  // l1 at [0, 3] covers 0..2 × 3..5, overlapping the wall's 2.9..3.1: in a row, at [5, 3].
  assert.deepEqual(offsets({ ...file, items: threeLevels.items.slice(0, 2), compasses: [] }), [[0, 0], [5, 3]])
})

test('an empty level keeps its slot in the row, a zero-size box', () => {
  const file = {
    openfloorplan: '0.0.1',
    levels: [{ id: 'a', elevation: 0 }, { id: 'b', elevation: 1 }, { id: 'c', elevation: 2 }],
    items: [item('ia', [2, 1], 4, 2, 'a'), item('ic', [1, 1], 2, 2, 'c')]
  }
  // a: 0..4 stays; b: empty, at 4 + 1 = 5; c: at 5 + 1 − 0 = 6.
  assert.deepEqual(offsets(file), [[0, 0], [5, 0], [6, 0]])
})

test('plans that only touch do not overlap; an empty level overlaps nothing', () => {
  const file = {
    openfloorplan: '0.0.1',
    levels: [{ id: 'a' }, { id: 'b', elevation: 1, offset: [4, 0] }, { id: 'e', elevation: 2, offset: [1, 1] }],
    items: [item('ia', [2, 1], 4, 2, 'a'), item('ib', [1, 1], 2, 2, 'b')]
  }
  assert.equal(layoutLevels(modelOf(file)).automatic, false)
})

test('layout is decided on the levels shown only', () => {
  const m = modelOf(threeLevels, { levels: ['l0', 'l2'] })
  const layout = layoutLevels(m)
  assert.equal(layout.automatic, false)
  assert.deepEqual(layout.levels.map(l => [l.level.id, ...l.offset]), [['l0', 0, 0], ['l2', 20, 0]])
})

test('labels and sheet elements are not part of a plan\'s extent; hidden elements are', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    views: [{ id: 'v', rules: [{ tag: 'hide', visible: false }] }],
    defaultView: 'v',
    levels: [{ id: 'a' }],
    items: [item('shown', [1, 1], 2, 2), { ...item('hidden', [10, 10], 2, 2), tags: ['hide'] }],
    labels: [{ id: 'l', level: 'a', text: 'far', size: 1, position: [50, 50] }],
    shapes: [{ id: 's', kind: 'polyline', points: [[-9, -9], [-8, -8]] }]
  })
  assert.deepEqual(planExtent(m, m.levels[0]), { minX: 0, minY: 0, maxX: 11, maxY: 11 })
})

test('a view hiding a level\'s only wall does not change the layout', () => {
  const file = {
    openfloorplan: '0.0.1',
    views: [{ id: 'bare', rules: [{ tag: 'hide', visible: false }] }],
    levels: [{ id: 'a', elevation: 0 }, { id: 'b', elevation: 3, offset: [5, 0] }],
    // a: the wall 0..6 × −0.1..0.1 reaches past b's offset; b: 0..2 × 0..2, at 5..7.
    walls: [{ id: 'w', level: 'a', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1, tags: ['hide'] }],
    items: [item('ib', [1, 1], 2, 2, 'b')]
  }
  const all = layoutLevels(modelOf(file, { view: null }))
  const bare = layoutLevels(modelOf(file, { view: 'bare' }))
  assert.equal(all.automatic, true)
  assert.deepEqual(bare, all)
  assert.deepEqual(bare.levels.map(l => [...l.offset]), [[0, 0], [7, 0]])
})

test('a file with nothing to draw gets a fixed frame, reported', () => {
  const result = render('{"openfloorplan": "0.0.1"}')
  assert.equal(viewBox(result.svg), '-0.5 -0.5 1 1')
  assert.equal(result.report.layout.length, 1)
  assert.match(result.report.layout[0].message, /nothing to draw/)
})

test('the frame is everything drawn plus 0.5 m', () => {
  // One free wall, square ends: 0..4 × −0.1..0.1; framed −0.5..4.5 × −0.6..0.6; the SVG's y is −y.
  const result = render(JSON.stringify({ openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }] }))
  assert.equal(viewBox(result.svg), '-0.5 -0.6 5 1.2')
})

test('with a coordinate of 1e300 the reader drops it and the frame stays finite', () => {
  const result = render(JSON.stringify({ openfloorplan: '0.0.1', items: [item('far', [1e300, 0], 1, 1), item('near', [0, 0], 1, 1)] }))
  assert.equal(viewBox(result.svg), '-1 -1 2 2')
})

const boundsFile = {
  openfloorplan: '0.0.1',
  views: [{ id: 'v', bounds: [[0, 0], [2, 0], [2, 1], [0, 1]] }],
  defaultView: 'v',
  walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }]
}

test('framed to bounds: the bounds\' box, with a clip path whose id takes the prefix', () => {
  const result = render(JSON.stringify(boundsFile), { bounds: true, idPrefix: 'p' })
  assert.equal(viewBox(result.svg), '0 -1 2 1')
  assert.match(result.svg ?? '', /<defs><clipPath id="p-bounds"><polygon points="0 0 2 0 2 1 0 1"\/><\/clipPath><\/defs>/)
  assert.match(result.svg ?? '', /<g transform="scale\(1,-1\)" clip-path="url\(#p-bounds\)"/)
  assert.deepEqual(result.report.layout, [])
})

test('bounds are not asked for by default, and are ignored, reported, when the layout is automatic or there are none', () => {
  assert.equal(viewBox(render(JSON.stringify(boundsFile)).svg), '-0.5 -0.6 5 1.2')
  const auto = render(JSON.stringify({ ...threeLevels, views: boundsFile.views, defaultView: 'v' }), { bounds: true })
  assert.doesNotMatch(auto.svg ?? '', /clipPath/)
  assert.equal(auto.report.layout.length, 2)
  const none = render(JSON.stringify({ ...boundsFile, views: [{ id: 'v' }] }), { bounds: true })
  assert.doesNotMatch(none.svg ?? '', /clipPath/)
  assert.match(none.report.layout[0].message, /no bounds/)
})
