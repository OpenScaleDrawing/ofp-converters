// The model: levels, views, hosting, attachment and what each plan shows.
// Every expected value is worked out by hand from the spec, in the comment
// beside it, or taken from the example file's own `derived` values.

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { itemCategory, itemTypes } from '../../src/model/categories.ts'
import { exampleText } from '../lib/examples.ts'
import { get, hidden, modelOf, modelOfText, near } from '../lib/model.ts'

const require = createRequire(import.meta.url)
type Obj = Record<string, unknown>

// ---- levels ----

test('a file with no levels has one implied level: elevation 0, height 2.4, cut height 1.2', () => {
  const m = modelOf({ openfloorplan: '0.0.1', walls: [{ id: 'w', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1 }] })
  assert.equal(m.levels.length, 1)
  assert.deepEqual({ ...m.levels[0] }, { id: null, elevation: 0, height: 2.4, cutHeight: 1.2, offset: [0, 0] })
  assert.equal(m.levelOf(get(m, 'w')), m.levels[0])
})

test('each element\'s level: named, the first level, its wall\'s, its stair\'s landing\'s, or the sheet', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3, height: 2.5, cutHeight: 1, offset: [9, 1] }],
    walls: [
      { id: 'wg', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'wf', level: 'f', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }
    ],
    openings: [{ id: 'd', wall: 'wf', kind: 'door', position: 1, width: 0.8 }],
    items: [{ id: 'h', type: 'radiator', width: 1, depth: 0.1, host: { wall: 'wf', position: 2, face: 'left' } }],
    stairs: [
      { id: 's1', from: 'f', start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 3, length: 1 }, { type: 'landing', length: 1 }] },
      { id: 's2', from: { stair: 's1', segment: 1 }, start: [1, 2], direction: 90, width: 1, segments: [{ type: 'flight', risers: 3, length: 1 }] },
      { id: 's3', start: [3, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 3, length: 1 }] }
    ],
    shapes: [
      { id: 'sheet-line', kind: 'polyline', points: [[0, 0], [1, 1]] },
      { id: 'level-line', level: 'f', kind: 'polyline', points: [[0, 0], [1, 1]] }
    ],
    labels: [
      { id: 'on-door', text: 'x', size: 0.1, attachment: { element: 'd' } },
      { id: 'on-sheet-line', text: 'x', size: 0.1, attachment: { element: 'sheet-line' } }
    ],
    dimensions: [{ id: 'dim', of: { element: 'wf' } }]
  })
  const [g, f] = m.levels
  assert.deepEqual({ ...f }, { id: 'f', elevation: 3, height: 2.5, cutHeight: 1, offset: [9, 1] })
  const level = (id: string): string | null | undefined => { const l = m.levelOf(get(m, id)); return l === null ? null : l.id }
  assert.equal(m.levelOf(get(m, 'wg')), g)
  assert.equal(level('wf'), 'f')
  assert.equal(level('d'), 'f', 'an opening is on its wall\'s level')
  assert.equal(level('h'), 'f', 'a hosted item is on its wall\'s level')
  assert.equal(level('s1'), 'f')
  assert.equal(level('s2'), 'f', 'a stair starting on a landing is on that stair\'s level')
  assert.equal(level('s3'), 'g', 'a stair with no from is on the first level')
  assert.equal(level('sheet-line'), null, 'a drawing-layer element with no level is on the sheet')
  assert.equal(level('level-line'), 'f')
  assert.equal(level('on-door'), 'f', 'an attached label takes its element\'s level')
  assert.equal(level('on-sheet-line'), null)
  assert.equal(level('dim'), 'f', 'a dimension of a wall takes the wall\'s level')
})

// ---- views ----

test('example 01: the default view "Proposed" hides nothing; "Existing" hides only the new window', () => {
  const text = exampleText('01-single-room.json')
  const proposed = modelOfText(text)
  assert.equal(proposed.view, 'view-proposed')
  assert.deepEqual(hidden(proposed), [])
  const existing = modelOfText(text, { view: 'view-existing' })
  assert.deepEqual(hidden(existing), ['window-1'])
  assert.deepEqual(hidden(modelOfText(text, { view: null })), [])
})

test('example 02: "No appliances" hides the fridge freezer only, through the item category table', () => {
  const m = modelOfText(exampleText('02-open-plan-flat.json'), { view: 'view-no-appliances' })
  assert.deepEqual(hidden(m), ['fridge-1'])
})

test('example 02: "Empty flat" hides what is tagged Furniture; the untagged radiator stays', () => {
  const m = modelOfText(exampleText('02-open-plan-flat.json'), { view: 'view-empty' })
  assert.deepEqual(hidden(m), ['cab-1', 'ctable-1', 'fridge-1', 'rug-1', 'sink-1', 'sofa-1', 'table-1', 'worktop-1'])
})

test('the category table lists exactly the item types of the pinned schema', () => {
  const schema = require('openfloorplan-spec/schema') as Obj
  const enums: string[][] = []
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return }
    if (v === null || typeof v !== 'object') return
    const o = v as Obj
    if (Array.isArray(o.enum) && o.enum.includes('fridgeFreezer')) enums.push(o.enum as string[])
    Object.values(o).forEach(walk)
  }
  walk(schema)
  assert.equal(enums.length, 1, 'one enum of item types in the schema')
  assert.deepEqual(itemTypes().sort(), [...enums[0]].sort())
  assert.equal(itemCategory('radiator'), 'fixture')
  assert.equal(itemCategory('fridgeFreezer'), 'appliance')
  assert.equal(itemCategory('rug'), 'decor')
  assert.equal(itemCategory('sofa'), 'furniture')
  assert.equal(itemCategory('other'), 'other')
})

const hostedFile = (rules: unknown[]): object => ({
  openfloorplan: '0.0.1',
  views: [{ id: 'v', rules }],
  defaultView: 'v',
  walls: [
    { id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, tags: ['status:demolish', 'Phase 1'] },
    { id: 'w2', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 }
  ],
  openings: [
    { id: 'd-existing', wall: 'w', kind: 'door', position: 1, width: 0.8, tags: ['status:existing'] },
    { id: 'd-plain', wall: 'w', kind: 'door', position: 3, width: 0.8 },
    { id: 'd-own', wall: 'w', kind: 'door', position: 2, width: 0.5, inheritTags: false }
  ],
  items: [
    { id: 'rad', type: 'radiator', width: 1, depth: 0.1, host: { wall: 'w', position: 2, face: 'left' } },
    { id: 'sofa', type: 'sofa', width: 2, depth: 1, position: [2, 1.5] }
  ]
})

test('a view hiding demolition hides the wall, and the door with its own status:existing stays', () => {
  const m = modelOf(hostedFile([{ tag: 'status:demolish', visible: false }]))
  assert.deepEqual(hidden(m), ['d-plain', 'rad', 'w'], 'the plain door and the radiator inherit status:demolish')
})

test('a free tag is inherited alongside the element\'s own; inheritTags false keeps only its own', () => {
  const m = modelOf(hostedFile([{ tag: 'Phase 1', visible: false }]))
  assert.deepEqual(hidden(m), ['d-existing', 'd-plain', 'rad', 'w'])
})

test('a rule with no tag selecting walls reaches the openings and items hosted on them; a later rule wins', () => {
  assert.deepEqual(hidden(modelOf(hostedFile([{ elementType: 'walls', visible: false }]))), ['d-existing', 'd-own', 'd-plain', 'rad', 'w', 'w2'])
  assert.deepEqual(hidden(modelOf(hostedFile([{ elementType: 'walls', visible: false }, { elementType: 'openings', visible: true }]))), ['rad', 'w', 'w2'])
  assert.deepEqual(hidden(modelOf(hostedFile([{ visible: false }, { elementType: 'items', itemCategory: 'furniture', visible: true }]))),
    ['d-existing', 'd-own', 'd-plain', 'rad', 'w', 'w2'], 'a rule with no selector hides everything; the sofa is shown again')
})

test('lock rules do not change what is drawn, and itemCategory never selects a wall', () => {
  assert.deepEqual(hidden(modelOf(hostedFile([{ elementType: 'walls', lock: 'all' }]))), [])
  assert.deepEqual(hidden(modelOf(hostedFile([{ elementType: 'walls', itemCategory: 'fixture', visible: false }]))), [])
})

test('an unknown view asked for falls back to the default view, and is reported', () => {
  const m = modelOfText(exampleText('01-single-room.json'), { view: 'nope' })
  assert.equal(m.view, 'view-proposed')
  assert.deepEqual(m.repaired.map(e => [e.row, e.at]), [['dangling-reference', 'options.view']])
})

// ---- hosting ----

test('example 02\'s radiator: centre and rotation equal its derived values', () => {
  const text = exampleText('02-open-plan-flat.json')
  const m = modelOfText(text)
  const radiator = (JSON.parse(text) as { items: Obj[] }).items.find(i => i.id === 'radiator-1') as Obj
  const derived = radiator.derived as { position: [number, number], rotation: number }
  const p = m.hosted(get(m, 'radiator-1'))
  near(p?.position, derived.position, 'centre')
  near(p?.rotation, derived.rotation, 'rotation')
})

test('a hosted item on the right face, anchored at the end', () => {
  // Wall running east (90°), right is south. From the end, 1 m back: [3, 0].
  // Out from the reference line: right width 0.2 + distance 0.05 + depth/2 0.3 = 0.55.
  // Its back faces the wall (north), so rotation 90 − 90 = 0.
  const m = modelOf({
    openfloorplan: '0.0.1',
    walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.2 }],
    items: [{ id: 'i', type: 'kitchenCabinet', width: 0.6, depth: 0.6, host: { wall: 'w', anchor: 'end', position: 1, face: 'right', distance: 0.05 } }]
  })
  const p = m.hosted(get(m, 'i'))
  near(p?.position, [3, -0.55], 'centre')
  near(p?.rotation, 0, 'rotation')
})

// ---- attachment ----

const doorFile = {
  openfloorplan: '0.0.1',
  walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
  openings: [
    { id: 'd', wall: 'w', kind: 'door', position: 1, width: 0.8 },
    { id: 'd-end', wall: 'w', kind: 'door', anchor: 'end', position: 1, width: 0.8 }
  ],
  items: [{ id: 'chair', type: 'armchair', width: 0.8, depth: 0.8, position: [2, 2], rotation: 30 }],
  labels: [
    { id: 'turning', text: 'a', size: 0.1, rotation: 10, attachment: { element: 'd', offset: [0, 0.5], follows: 'positionAndRotation' } },
    { id: 'turning-end', text: 'a', size: 0.1, attachment: { element: 'd-end', offset: [0, 0.5], follows: 'positionAndRotation' } },
    { id: 'still', text: 'a', size: 0.1, rotation: 10, attachment: { element: 'd', offset: [0, 0.5] } },
    { id: 'on-chair', text: 'a', size: 0.1, attachment: { element: 'chair', offset: [1, 0], follows: 'positionAndRotation' } },
    { id: 'on-wall', text: 'a', size: 0.1, attachment: { element: 'w', follows: 'positionAndRotation' } }
  ]
}

test('a positionAndRotation label on a door in a wall running east turns with the wall\'s direction, 90', () => {
  // Door centre: 1 m from the start along the reference line, [1, 0]. The wall
  // runs east, so the door's rotation is 90; the offset [0, 0.5] turned
  // clockwise by 90 is [0.5, 0], and the label's rotation 10 + 90.
  const m = modelOf(doorFile)
  assert.equal(m.attachmentRotation(get(m, 'd')), 90)
  const p = m.labelPlacement(get(m, 'turning'))
  near(p?.position, [1.5, 0], 'position')
  near(p?.rotation, 100, 'rotation')
  near(m.labelPlacement(get(m, 'turning-end'))?.position, [3.5, 0], 'anchored at the end: centre [3, 0]')
})

test('a position label keeps its offset and rotation', () => {
  const m = modelOf(doorFile)
  const p = m.labelPlacement(get(m, 'still'))
  near(p?.position, [1, 0.5], 'position')
  near(p?.rotation, 10, 'rotation')
})

test('a positionAndRotation label on an item at rotation 30 and on a wall', () => {
  // [1, 0] turned clockwise by 30: [cos 30, −sin 30].
  const m = modelOf(doorFile)
  const p = m.labelPlacement(get(m, 'on-chair'))
  near(p?.position, [2 + Math.sqrt(3) / 2, 2 - 0.5], 'position')
  near(p?.rotation, 30, 'rotation')
  // The wall's midpoint, turned by its direction, 90.
  near(m.labelPlacement(get(m, 'on-wall'))?.position, [2, 0])
  near(m.labelPlacement(get(m, 'on-wall'))?.rotation, 90)
})

test('example 04: the tree label sits at its derived position, 1.4 m below the canopy\'s box centre', () => {
  const m = modelOfText(exampleText('04-basic-shed-base.json'))
  near(m.labelPlacement(get(m, 'label-tree'))?.position, [5.2, 0.2])
})

test('attachment centres of arcs, rotated ellipses, curves, stairs and dimensions are their boxes\' centres, stroke excluded', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    shapes: [
      // Example 04's gate swing: from [5.6, −2.4] clockwise to [6.5, −1.5]; x and y rise all the way.
      { id: 'gate', kind: 'ellipse', center: [6.5, -2.4], radiusX: 0.9, radiusY: 0.9, startAngle: 270, sweep: 90 },
      // Own frame (2 sin t, cos t) for t in [0, 90], turned clockwise by 90: (cos t, −2 sin t): box [0, 1] × [−2, 0].
      { id: 'arc', kind: 'ellipse', center: [10, 10], radiusX: 2, radiusY: 1, rotation: 90, startAngle: 0, sweep: 90 },
      // The same arc the other way, anticlockwise from 90 to 0: the same box.
      { id: 'arc-back', kind: 'ellipse', center: [10, 10], radiusX: 2, radiusY: 1, rotation: 90, startAngle: 90, sweep: -90 },
      // Whole, turned by 90: half-widths 1 across, 2 up.
      { id: 'whole', kind: 'ellipse', center: [3, 3], radiusX: 2, radiusY: 1, rotation: 90 },
      // Control points (0,0), (1,1), (1,1), (2,0): y = 3t(1 − t), top 0.75 at t = ½; x runs 0 to 2.
      { id: 'curve', kind: 'curve', points: [{ at: [0, 0], out: [1, 1] }, { at: [2, 0], in: [-1, 1] }] }
    ],
    stairs: [{ id: 'st', start: [0.45, 0.2], direction: 0, width: 0.9, segments: [{ type: 'flight', risers: 14, length: 3.25 }] }],
    dimensions: [{ id: 'dim', from: [0, 0], to: [2, 0], offset: 0.5 }]
  })
  near(m.centre(get(m, 'gate')), [6.05, -1.95], 'gate swing')
  near(m.centre(get(m, 'arc')), [10.5, 9], 'rotated arc')
  near(m.centre(get(m, 'arc-back')), [10.5, 9], 'rotated arc, negative sweep')
  near(m.centre(get(m, 'whole')), [3, 3], 'whole ellipse')
  near(m.centre(get(m, 'curve')), [1, 0.375], 'curve')
  near(m.centre(get(m, 'st')), [0.45, 0.2 + 3.25 / 2], 'stair')
  near(m.centre(get(m, 'dim')), [1, 0], 'dimension: the midpoint of what it measures')
})

test('a loop of attached labels is treated as dangling: derived position if it has one, else left out; a label attached into the loop follows', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    levels: [{ id: 'g' }],
    labels: [
      { id: 'c', text: 'c', size: 0.1, attachment: { element: 'a', offset: [0, 1] } },
      { id: 'a', text: 'a', size: 0.1, attachment: { element: 'b' }, derived: { position: [1, 1] } },
      { id: 'b', text: 'b', size: 0.1, attachment: { element: 'a' } }
    ]
  })
  near(m.labelPlacement(get(m, 'a'))?.position, [1, 1])
  assert.equal(m.labelPlacement(get(m, 'b')), undefined)
  near(m.labelPlacement(get(m, 'c'))?.position, [1, 2])
  assert.equal(m.levelOf(get(m, 'a')), null, 'placed by derived.position, on the sheet')
  assert.deepEqual(m.repaired.map(e => [e.row, e.id]), [['dangling-reference', 'a']])
  assert.deepEqual(m.dropped.map(e => [e.row, e.id]), [['dangling-reference', 'b']])
})

test('a chain of 20,000 attached labels is placed without recursion', () => {
  const n = 20_000
  const labels = Array.from({ length: n }, (_, i) => i === n - 1
    ? { id: `l${i}`, text: 'x', size: 0.1, position: [0, 0] }
    : { id: `l${i}`, text: 'x', size: 0.1, attachment: { element: `l${i + 1}`, offset: [0.001, 0] } })
  const m = modelOf({ openfloorplan: '0.0.1', labels })
  near(m.labelPlacement(get(m, 'l0'))?.position, [(n - 1) * 0.001, 0].map(v => v), 'the first label, n − 1 offsets along')
})

// ---- what each plan shows ----

const twoLevels = {
  openfloorplan: '0.0.1',
  // Ground cut plane 0 + 1.2 = 1.2; first floor's 2.65 + 1.2 = 3.85.
  levels: [{ id: 'ground', elevation: 0, height: 2.4 }, { id: 'first', elevation: 2.65, height: 2.3 }],
  walls: [
    // 0 to 5.5: crosses 3.85, so drawn on the first floor too.
    { id: 'tall', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, height: 5.5 },
    // 0 to 3.85: its top is at the cut plane, not above it.
    { id: 'exact', start: [0, 2], end: [4, 2], leftWidth: 0.1, rightWidth: 0.1, height: 3.85 },
    // 0 to 2.4 (the level's height).
    { id: 'normal', start: [0, 4], end: [4, 4], leftWidth: 0.1, rightWidth: 0.1 },
    // 2.65 to 4.95: its bottom is above the ground floor's cut plane.
    { id: 'upper', level: 'first', start: [0, 6], end: [4, 6], leftWidth: 0.1, rightWidth: 0.1 }
  ],
  separators: [{ id: 'sep', start: [0, 1], end: [4, 1] }],
  openings: [
    // 0 to 2.0: not across 3.85.
    { id: 'door', wall: 'tall', kind: 'door', position: 1, width: 0.9 },
    // 3.5 to 4.7: across 3.85.
    { id: 'high', wall: 'tall', kind: 'window', position: 3, width: 0.6, sillHeight: 3.5, height: 1.2 },
    // 3.86 to 4.86: wholly above 3.85.
    { id: 'higher', wall: 'tall', kind: 'window', position: 2, width: 0.5, sillHeight: 3.86, height: 1 }
  ],
  rooms: [{ id: 'room-up', level: 'first', point: [2, 7] }, { id: 'room-down', point: [2, 3] }],
  items: [{ id: 'rad', type: 'radiator', width: 0.5, depth: 0.1, host: { wall: 'tall', position: 2, face: 'left' } }],
  shapes: [{ id: 'sheet', kind: 'polyline', points: [[0, 0], [1, 0]] }]
}

test('a tall ground-floor wall is on the first-floor plan; its door is not, a high window crossing the cut plane is', () => {
  const m = modelOf(twoLevels)
  const [ground, first] = m.levels
  const members = (l: typeof ground): string[] => [...m.planFor(l).members].sort()
  assert.deepEqual(members(ground), ['door', 'exact', 'high', 'higher', 'normal', 'rad', 'room-down', 'sep', 'tall'])
  assert.deepEqual(members(first), ['high', 'room-up', 'tall', 'upper'])
})

test('gaps are cut on each plan for the openings that plan shows', () => {
  const m = modelOf(twoLevels)
  const [ground, first] = m.levels
  assert.deepEqual(m.planFor(ground).geometry.gaps.map(g => g.id).sort(), ['door', 'high', 'higher'])
  assert.deepEqual(m.planFor(first).geometry.gaps.map(g => g.id), ['high'])
  assert.deepEqual(m.planFor(first).geometry.walls.map(w => w.id), ['tall', 'upper'])
})

test('a hidden opening cuts no gap', () => {
  const m = modelOf({ ...twoLevels, views: [{ id: 'v', rules: [{ elementType: 'openings', visible: false }] }], defaultView: 'v' })
  assert.deepEqual(m.planFor(m.levels[0]).geometry.gaps, [])
})

test('a footprint keeps what lies within or on it: a wall by any part of its line, other elements by their position', () => {
  const m = modelOf({
    openfloorplan: '0.0.1',
    levels: [{ id: 'mezz', footprint: [[0, 0], [3, 0], [3, 3], [0, 3]] }],
    walls: [
      { id: 'crossing', start: [2, 1], end: [5, 1], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'touching', start: [3, -1], end: [3, 0], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'through', start: [-1, 2], end: [4, 2], leftWidth: 0.1, rightWidth: 0.1 },
      { id: 'outside', start: [4, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }
    ],
    openings: [{ id: 'door-out', wall: 'outside', kind: 'door', position: 1, width: 0.8 }],
    rooms: [{ id: 'in', point: [1, 1] }, { id: 'edge', point: [3, 1.5] }, { id: 'out', point: [4, 4] }],
    areas: [{ id: 'area-out', polygon: { outer: [[2, 2], [6, 2], [6, 6], [2, 6]] } }],
    shapes: [{ id: 'on-level', level: 'mezz', kind: 'ellipse', center: [1, 1], radiusX: 5, radiusY: 5 }, { id: 'sheet', kind: 'polyline', points: [[9, 9], [10, 9]] }]
  })
  assert.deepEqual([...m.planFor(m.levels[0]).members].sort(), ['crossing', 'edge', 'in', 'on-level', 'through', 'touching'],
    'the area\'s box centre [4, 4] is outside; the sheet shape is on no plan')
})

test('a chain of 20,000 staircases, each starting on the next one\'s landing: each one\'s level is found in time, and the file renders', () => {
  const stairs: Obj[] = []
  for (let i = 0; i < 20_000; i++) {
    const s: Obj = { id: `s${i}`, start: [0, 0], direction: 0, width: 1, segments: [{ type: 'landing', length: 1 }] }
    if (i + 1 < 20_000) s.from = { stair: `s${i + 1}`, segment: 0 }
    stairs.push(s)
  }
  const file = { openfloorplan: '0.0.1', levels: [{ id: 'a' }, { id: 'b', elevation: 3 }], stairs }
  // The walk along the chain is timed on its own: drawing 20,000 stair symbols takes seconds by itself.
  const chain = modelOf(file)
  const t = performance.now()
  for (const s of stairs) assert.equal(chain.levelOf(get(chain, s.id as string))?.id, 'a')
  const ms = performance.now() - t
  assert.ok(ms < 1000, `the walk took ${Math.round(ms)} ms`)
  // The whole render is bounded loosely (about 3 s on a laptop): a cost quadratic in the stairs would take far longer.
  const r0 = performance.now()
  const result = render(JSON.stringify(file))
  const renderMs = performance.now() - r0
  assert.ok(renderMs < 20_000, `the render took ${Math.round(renderMs)} ms`)
  assert.deepEqual(result.report.rendererFaults, [])
  assert.equal(typeof result.svg, 'string')
  const m = modelOf({ ...file, stairs: stairs.slice(0, 3).map((s, i) => i === 2 ? { ...s, from: 'b' } : s) })
  assert.deepEqual(['s0', 's1', 's2'].map(id => m.levelOf(get(m, id))?.id), ['b', 'b', 'b'])
})
