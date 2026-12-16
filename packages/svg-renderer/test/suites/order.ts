// Drawing order (spec section 6.3): bands, order, area rounded to 0.001 m²,
// then id by code unit; list order never matters.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addedTextKey, bandOf, compareOrder, orderKey, planArea } from '../../src/order.ts'
import { exampleText } from '../lib/examples.ts'

type Obj = Record<string, unknown>
const sortIds = (els: Array<[string, Obj]>, styleOn = true): string[] =>
  els.map(([list, el]) => orderKey(list, el, styleOn)).sort(compareOrder).map(k => k.id)

test('each list draws in its own band; a closed shape with a fill is a filled shape', () => {
  assert.equal(bandOf('walls', { id: 'w' }, true), 'walls')
  assert.equal(bandOf('floorOpenings', { id: 'f' }, true), 'floorOpenings')
  assert.equal(bandOf('shapes', { id: 's', kind: 'polygon', style: { fill: '#000000' } }, true), 'filledShapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'polygon' }, true), 'shapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'ellipse', style: { fill: '#000000' } }, true), 'filledShapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'ellipse', startAngle: 0, sweep: 90, style: { fill: '#000000' } }, true), 'shapes', 'an arc is open')
  assert.equal(bandOf('shapes', { id: 's', kind: 'polyline', style: { fill: '#000000' } }, true), 'shapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'curve', closed: true, style: { fill: '#000000' } }, true), 'filledShapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'curve', style: { fill: '#000000' } }, true), 'shapes')
  assert.equal(bandOf('shapes', { id: 's', kind: 'polygon', style: { fill: '#000000' } }, false), 'shapes', 'with style off there is no fill')
  assert.equal(bandOf('shapes', { id: 's', kind: 'polygon', stacking: { band: 'front' } }, true), 'front')
  assert.equal(bandOf('images', { id: 'i', stacking: { band: 'back', order: 2 } }, true), 'back')
})

test('bands first, then order, lowest first, then larger area, then id', () => {
  assert.deepEqual(sortIds([
    ['labels', { id: 'label' }],
    ['walls', { id: 'wall' }],
    ['items', { id: 'big', width: 2, depth: 2 }],
    ['items', { id: 'small', width: 1, depth: 1 }],
    ['items', { id: 'raised', width: 0.1, depth: 0.1, stacking: { order: -1 } }],
    ['images', { id: 'back', width: 1, height: 1, stacking: { band: 'back' } }],
    ['rooms', { id: 'room' }]
  ]), ['back', 'room', 'wall', 'raised', 'big', 'small', 'label'])
})

test('areas equal after rounding to 0.001 m² fall back to id by code unit', () => {
  // 1.0004 and 1.0001 both round to 1.000: a tie, so by id, and "B" (66) is before "a" (97).
  assert.deepEqual(sortIds([['items', { id: 'a', width: 1.0004, depth: 1 }], ['items', { id: 'B', width: 1.0001, depth: 1 }]]), ['B', 'a'])
  // 1.0006 rounds to 1.001, above 1.000: drawn first whatever its id.
  assert.deepEqual(sortIds([['items', { id: 'a', width: 1.0004, depth: 1 }], ['items', { id: 'z', width: 1.0006, depth: 1 }]]), ['z', 'a'])
  // Code units, not locale: "Z" (90) before "ä" (228), and "é" (233) after "z" (122).
  assert.deepEqual(sortIds([['shapes', { id: 'ä', kind: 'polyline' }], ['shapes', { id: 'Z', kind: 'polyline' }], ['shapes', { id: 'é', kind: 'polyline' }], ['shapes', { id: 'z', kind: 'polyline' }]]), ['Z', 'z', 'ä', 'é'])
})

test('list order never matters', () => {
  const els: Array<[string, Obj]> = [
    ['items', { id: 'c', width: 1, depth: 1 }], ['items', { id: 'a', width: 1, depth: 1 }], ['items', { id: 'b', width: 3, depth: 1 }]
  ]
  assert.deepEqual(sortIds(els), sortIds([...els].reverse()))
  assert.deepEqual(sortIds(els), ['b', 'a', 'c'])
})

test('example 02: the rug (2 × 1.4) is drawn under the coffee table (1 × 0.5)', () => {
  const items = (JSON.parse(exampleText('02-open-plan-flat.json')) as { items: Obj[] }).items
  const ids = sortIds(items.filter(i => i.id === 'rug-1' || i.id === 'ctable-1').map(i => ['items', i]))
  assert.deepEqual(ids, ['rug-1', 'ctable-1'])
})

test('plan areas: shoelace less holes, whole ellipse π·rx·ry, closed curves flattened, open shapes and others 0', () => {
  const square = [[0, 0], [4, 0], [4, 4], [0, 4]]
  const hole = [[1, 1], [2, 1], [2, 2], [1, 2]]
  assert.equal(planArea('areas', { polygon: { outer: square, holes: [hole] } }), 15)
  assert.equal(planArea('worktops', { polygon: { outer: [...square].reverse() } }), 16, 'either direction')
  assert.equal(planArea('shapes', { kind: 'polygon', outer: square, holes: [hole] }), 15)
  assert.equal(planArea('shapes', { kind: 'ellipse', center: [0, 0], radiusX: 2, radiusY: 1 }), 2 * Math.PI)
  assert.equal(planArea('shapes', { kind: 'ellipse', center: [0, 0], radiusX: 2, radiusY: 1, startAngle: 0, sweep: 90 }), 0)
  assert.equal(planArea('shapes', { kind: 'curve', points: [{ at: [0, 0] }, { at: [2, 0] }, { at: [2, 1] }] }), 0, 'open')
  const straight = planArea('shapes', { kind: 'curve', closed: true, points: [{ at: [0, 0] }, { at: [2, 0] }, { at: [2, 1] }, { at: [0, 1] }] })
  assert.ok(Math.abs(straight - 2) < 1e-9, `a closed curve with no handles is its polygon: ${straight}`)
  // Under the Bézier (0,0) (0,1) (2,1) (2,0), closed by the straight line back:
  // ∫ y dx = ∫₀¹ 3t(1−t) · 12t(1−t) dt = 36/30 = 1.2. Flattened inside the
  // curve, chords no more than 0.001 m off, so a little less, by under 0.003.
  const curved = planArea('shapes', { kind: 'curve', closed: true, points: [{ at: [0, 0], out: [0, 1] }, { at: [2, 0], in: [0, 1] }] })
  assert.ok(curved <= 1.2 && curved > 1.197, `${curved}`)
  assert.equal(planArea('rooms', { point: [0, 0] }), 0)
  assert.equal(planArea('images', { width: 2, height: 3 }), 6)
})

test('text the renderer adds is in labels, order 0, area 0, by its element\'s id', () => {
  assert.deepEqual(addedTextKey('room-1'), { band: 'labels', order: 0, area: 0, id: 'room-1' })
  const keys = [addedTextKey('b'), orderKey('labels', { id: 'a', stacking: { order: 0 } }, true), addedTextKey('c')]
  assert.deepEqual(keys.sort(compareOrder).map(k => k.id), ['a', 'b', 'c'])
})
