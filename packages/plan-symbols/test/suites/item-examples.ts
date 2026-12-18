// Items: the specification's worked examples as known answers, door counts,
// hob rings, the one rule that keeps a symbol inside its rectangle (and the
// box it falls back to), the caller's side, and the guards.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawingBounds } from '../../src/bounds.ts'
import { MAX_LENGTH } from '../../src/guard.ts'
import { ITEM_SYMBOLS, hobRings } from '../../src/ofp/items.ts'
import { placePoint } from '../../src/svg.ts'
import { drawOfpItem } from '../../src/index.ts'
import type { Bounds, Primitive, SymbolDrawing } from '../../src/index.ts'
import { assertClose, noSafetyNet, samePoint } from '../lib/check.ts'
import { TYPICAL, assertRectangle, boxOf, codes, drawItem, sameBox } from '../lib/items.ts'

type Box = readonly [number, number, number, number]

const bounds = (p: Primitive): Bounds => {
  const b = drawingBounds([p])
  assert.ok(b !== null)
  return b
}

/** Asserts the primitives' exact bounds equal the listed boxes, as a multiset. */
function assertBoxes (ps: readonly Primitive[], expected: readonly Box[], label: string): void {
  const left = ps.map(bounds)
  const missing: string[] = []
  for (const e of expected) {
    const i = left.findIndex(b => sameBox(b, e))
    if (i < 0) missing.push(JSON.stringify(e))
    else left.splice(i, 1)
  }
  assert.ok(missing.length === 0 && left.length === 0, `${label}: missing ${missing.join(' ') || 'none'}; unexpected ${left.map(b => JSON.stringify(b)).join(' ') || 'none'}`)
}

const circles = (d: SymbolDrawing): Array<Extract<Primitive, { kind: 'circle' }>> =>
  d.primitives.filter((p): p is Extract<Primitive, { kind: 'circle' }> => p.kind === 'circle')

function assertRings (d: SymbolDrawing, centres: ReadonlyArray<[number, number]>, label: string): void {
  const rings = circles(d)
  assert.equal(rings.length, centres.length, `${label}: ${rings.length} rings`)
  for (const [x, y] of centres) assert.ok(rings.some(c => samePoint(c.center, { x, y })), `${label}: no ring at (${x}, ${y})`)
  for (const c of rings) {
    assertClose(c.radius, 0.07, `${label} ring radius`)
    assert.ok(c.fill !== undefined && c.stroke === undefined, `${label}: a ring is filled, not stroked`)
    assert.equal(c.part, 'detail')
  }
}

const within = (b: Bounds | null, w: number, d: number): boolean =>
  b !== null && b.minX >= -w / 2 - 1e-9 && b.maxX <= w / 2 + 1e-9 && b.minY >= -d / 2 - 1e-9 && b.maxY <= d / 2 + 1e-9

test('doubleBed 1.4 × 2.0: a rounded mattress, a cover band, and two pillows at the back', () => {
  const d = drawItem('doubleBed', 1.4, 2)
  assert.deepEqual(codes(d), [])
  assert.deepEqual(d.primitives.map(p => [p.kind, p.part]), [['path', 'body'], ['polyline', 'detail'], ['path', 'detail'], ['path', 'detail']])
  assert.ok(sameBox(bounds(d.primitives[0]), [-0.7, -1, 0.7, 1]), 'the mattress is the rectangle')
  assert.ok(d.primitives[0].kind === 'path' && d.primitives[0].segments.some(g => g.kind === 'arc'), 'its corners are rounded')
  assertBoxes(d.primitives.slice(1), [[-0.7, 0.4, 0.7, 0.6], [-0.65, 0.65, -0.05, 0.95], [0.05, 0.65, 0.65, 0.95]], 'band and pillows')
})

test('singleBed 0.9 × 2.0: the same with one centred pillow', () => {
  const d = drawItem('singleBed', 0.9, 2)
  assert.deepEqual(codes(d), [])
  assertBoxes(d.primitives.slice(1), [[-0.45, 0.4, 0.45, 0.6], [-0.3, 0.65, 0.3, 0.95]], 'band and pillow')
})

test('doubleBed 1.4 × 0.5: too shallow for its pillows and cover band, so a plain box, noted', () => {
  const d = drawItem('doubleBed', 1.4, 0.5)
  assert.deepEqual(codes(d), ['drawn-as-box'])
  const p = assertRectangle(d, 1.4, 0.5, 'the box')
  assert.ok(p.kind === 'polyline' && p.stroke !== undefined)
  assert.equal(p.part, 'body')
  assert.equal(p.stroke.role, 'outline')
  assert.equal(p.stroke.side, 'inside')
})

test('sofa 2.4 × 0.9: two arms of fixed width and two seats between them, each with its back along the back', () => {
  const d = drawItem('sofa', 2.4, 0.9)
  assert.deepEqual(codes(d), [])
  assert.ok(d.primitives.every(p => p.part === 'body'))
  assertBoxes(d.primitives, [
    [-1.2, -0.45, -1.05, 0.45], [1.05, -0.45, 1.2, 0.45],
    [-1.05, 0.2, 0, 0.45], [-1.05, -0.45, 0, 0.2],
    [0, 0.2, 1.05, 0.45], [0, -0.45, 1.05, 0.2]
  ], 'arms, backs and seats')
})

test('sofa 3.2 × 0.9: three seats', () => {
  const d = drawItem('sofa', 3.2, 0.9)
  assert.deepEqual(codes(d), [])
  const s = 2.9 / 3
  assertBoxes(d.primitives, [
    [-1.6, -0.45, -1.45, 0.45], [1.45, -0.45, 1.6, 0.45],
    ...[0, 1, 2].flatMap(i => [[-1.45 + s * i, 0.2, -1.45 + s * (i + 1), 0.45], [-1.45 + s * i, -0.45, -1.45 + s * (i + 1), 0.2]] as Box[])
  ], 'three seats')
})

test('sofa seat counts follow width: one below 1.9 m, two at 2.0 and 2.4 m, three at 3.2 m', () => {
  // A sofa is two arms plus, per seat, a back and a seat: 2 + 2 × seats boxes.
  for (const [w, seats] of [[1.8, 1], [2.0, 2], [2.4, 2], [3.2, 3]] as const) {
    assert.equal(drawItem('sofa', w, 0.9).primitives.length, 2 + 2 * seats, `${w} wide`)
  }
})

test('twoSeatSofa: two seats whatever its width', () => {
  for (const w of [1.2, 1.6, 3.2]) assert.equal(drawItem('twoSeatSofa', w, 0.9).primitives.length, 6, `${w} wide`)
})

test('armchair 0.25 × 0.8: too narrow for its arms, so one rounded box, with no note', () => {
  const d = drawItem('armchair', 0.25, 0.8)
  assert.deepEqual(codes(d), [])
  assert.equal(d.primitives.length, 1)
  assert.equal(d.primitives[0].kind, 'path')
  assert.ok(sameBox(bounds(d.primitives[0]), [-0.125, -0.4, 0.125, 0.4]))
})

test('stovetop 0.6 × 0.6: a rounded outline with four filled rings', () => {
  const d = drawItem('stovetop', 0.6, 0.6)
  assert.deepEqual(codes(d), [])
  assert.equal(d.primitives[0].kind, 'path')
  assert.equal(d.primitives[0].part, 'body')
  assertRings(d, [[-0.15, 0.15], [-0.15, -0.15], [0.15, 0.15], [0.15, -0.15]], '0.6 × 0.6')
})

test('stovetop 0.3 × 0.5: two rings, one above the other', () => {
  const d = drawItem('stovetop', 0.3, 0.5)
  assert.deepEqual(codes(d), [])
  assertRings(d, [[0, 0.125], [0, -0.125]], '0.3 × 0.5')
})

test('stovetop 0.2 × 0.2: too small for rings, so a plain box, centred as a run unit, noted', () => {
  const d = drawItem('stovetop', 0.2, 0.2)
  assert.deepEqual(codes(d), ['drawn-as-box'])
  const p = assertRectangle(d, 0.2, 0.2, 'the box')
  assert.ok(p.kind === 'polyline' && p.stroke !== undefined)
  assert.equal(p.stroke.role, 'outline')
  assert.equal(p.stroke.side, undefined, 'centred')
})

test('stovetop 0.9 × 0.6: five rings', () => {
  const d = drawItem('stovetop', 0.9, 0.6)
  assert.deepEqual(codes(d), [])
  assertRings(d, [[-0.3, 0.15], [-0.3, -0.15], [0.3, 0.15], [0.3, -0.15], [0, 0]], '0.9 × 0.6')
})

test('hob rings: below 0.75 m wide no more than four; every layout inside the hob with 0.02 m between rings', () => {
  for (let w = 0.1; w <= 1.5 + 1e-9; w += 0.05) {
    for (let depth = 0.1; depth <= 1.5 + 1e-9; depth += 0.05) {
      const label = `${w.toFixed(2)} × ${depth.toFixed(2)}`
      const d = drawItem('stovetop', w, depth)
      const rings = circles(d)
      assert.equal(rings.length, hobRings(w, depth), label)
      if (w < 0.75) assert.ok(rings.length <= 4, label)
      assert.equal(codes(d).includes('drawn-as-box'), rings.length === 0, label)
      for (const c of rings) {
        assert.ok(Math.abs(c.center.x) + c.radius <= w / 2 + 1e-9 && Math.abs(c.center.y) + c.radius <= depth / 2 + 1e-9, `${label}: a ring outside`)
      }
      for (let i = 0; i < rings.length; i++) {
        for (let j = i + 1; j < rings.length; j++) {
          const gap = Math.hypot(rings[i].center.x - rings[j].center.x, rings[i].center.y - rings[j].center.y) - 0.14
          assert.ok(gap >= 0.02 - 1e-9, `${label}: rings ${gap} apart`)
        }
      }
    }
  }
})

test('fridgeFreezer 0.6 × 0.65: a box with its doors closed across the front, nothing past the front edge, and its snowflake', () => {
  const d = drawItem('fridgeFreezer', 0.6, 0.65)
  assert.deepEqual(codes(d), [])
  assert.ok(d.bounds !== null && sameBox(d.bounds, [-0.3, -0.325, 0.3, 0.325]))
  const [carcass, ...rest] = d.primitives
  assert.equal(carcass.part, 'body')
  assert.ok(sameBox(boxOf(carcass), [-0.3, -0.225, 0.3, 0.325]))
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined, 'the carcass is centred, as a run unit')
  const doors = rest.filter(p => p.part === 'detail')
  assertBoxes(doors, [[-0.3, -0.325, 0, -0.225], [0, -0.325, 0.3, -0.225]], 'two closed doors')
  assert.equal(rest.filter(p => p.kind === 'arc').length, 0, 'no swing')
  const icon = rest.filter(p => p.part === 'icon')
  assert.equal(icon.length, 18, 'six spokes, each with a V')
  assert.ok(icon.every(p => p.kind === 'line' && p.stroke?.artwork === true && p.stroke.role === 'mark'))
})

test('fridgeFreezer with a shorter side under 0.2 m shows no snowflake', () => {
  const d = drawItem('fridgeFreezer', 0.6, 0.15)
  assert.deepEqual(codes(d), [])
  assert.equal(d.primitives.filter(p => p.part === 'icon').length, 0)
})

test('kitchenSink 0.8 × 0.6: the bowl on the left half and the drainer grooves on the right; mirrored, the other way round', () => {
  const d = drawItem('kitchenSink', 0.8, 0.6)
  assert.deepEqual(codes(d), [])
  const bowl = d.primitives.find(p => p.kind === 'path')
  assert.ok(bowl !== undefined)
  assert.ok(sameBox(bounds(bowl), [-0.35, -0.23, 0, 0.25]), 'the bowl')
  const grooves = d.primitives.filter((p): p is Extract<Primitive, { kind: 'line' }> => p.kind === 'line')
  assert.equal(grooves.length, 5)
  for (const [i, g] of grooves.entries()) {
    assertClose(g.from.y, 0.2 - 0.1 * i, `groove ${i}`)
    assertClose(g.from.x, 0.05, `groove ${i} start`)
    assertClose(g.to.x, 0.35, `groove ${i} end`)
  }
  const mirrored = { origin: { x: 0, y: 0 }, rotation: 0, mirror: true }
  const b = bounds(bowl)
  assert.ok(placePoint(mirrored, { x: (b.minX + b.maxX) / 2, y: 0 }).x > 0, 'mirrored, the bowl is on the right')
  assert.ok(grooves.every(g => placePoint(mirrored, g.from).x < 0 && placePoint(mirrored, g.to).x < 0), 'and the grooves on the left')
})

test('wallCabinet 0.6 × 0.3: dashed outline and door line, so the worktop below shows through', () => {
  for (const paint of [undefined, { dash: 'solid' as const }, { dash: 'dotted' as const }]) {
    const d = drawItem('wallCabinet', 0.6, 0.3, paint)
    assert.deepEqual(codes(d), [])
    assert.equal(d.primitives.length, 2)
    for (const p of d.primitives) {
      assert.ok(p.kind === 'polyline' && p.stroke !== undefined)
      assert.equal(p.stroke.dash, 'dashed')
      assert.equal(p.stroke.role, 'hidden')
    }
    assertBoxes(d.primitives, [[-0.3, -0.13, 0.3, 0.15], [-0.3, -0.15, 0.3, -0.13]], 'carcass and closed door')
  }
})

test('other 1.0 × 0.5: a rectangle, with no note; the renderer adds the label', () => {
  const d = drawItem('other', 1, 0.5)
  assert.deepEqual(codes(d), [])
  const p = assertRectangle(d, 1, 0.5, 'other')
  assert.equal(p.part, 'body')
})

test('an unknown type, or a type that is not a string, draws the rectangle, noted unknown-type', () => {
  for (const type of ['hotTub', '', 'Bed', 42, null, undefined]) {
    const d = drawItem(type as string, 1, 0.5)
    assert.deepEqual(codes(d), ['unknown-type'], String(type))
    assertRectangle(d, 1, 0.5, String(type))
  }
})

test('cupboard: hinged doors, one per 0.6 m and at least one, closed across the front', () => {
  const cases: Array<[number, Box[]]> = [
    [0.5, [[-0.25, -0.2, 0.25, -0.17]]],
    [1.2, [[-0.6, -0.2, 0, -0.17], [0, -0.2, 0.6, -0.17]]],
    [1.79, [[-0.895, -0.2, 0, -0.17], [0, -0.2, 0.895, -0.17]]],
    [1.8, [[-0.9, -0.2, -0.3, -0.17], [-0.3, -0.2, 0.3, -0.17], [0.3, -0.2, 0.9, -0.17]]]
  ]
  for (const [w, doors] of cases) {
    const d = drawItem('cupboard', w, 0.4)
    assert.deepEqual(codes(d), [], `${w}`)
    assert.ok(sameBox(boxOf(d.primitives[0]), [-w / 2, -0.17, w / 2, 0.2]), `${w}: the carcass`)
    assertBoxes(d.primitives.slice(1), doors, `${w} wide`)
  }
})

test('sideboard and wardrobe: sliding doors, one per 0.9 m and at least two, closed across the front', () => {
  const cases: Array<[string, number, number, Box[]]> = [
    ['sideboard', 1.2, 0.5, [[-0.6, -0.25, 0, -0.22], [0, -0.25, 0.6, -0.22]]],
    ['sideboard', 1.7, 0.5, [[-0.85, -0.25, 0, -0.22], [0, -0.25, 0.85, -0.22]]],
    ['sideboard', 2.7, 0.5, [[-1.35, -0.25, -0.45, -0.22], [-0.45, -0.25, 0.45, -0.22], [0.45, -0.25, 1.35, -0.22]]],
    ['wardrobe', 1.5, 0.6, [[-0.75, -0.3, 0, -0.27], [0, -0.3, 0.75, -0.27]]],
    ['wardrobe', 2.7, 0.6, [[-1.35, -0.3, -0.45, -0.27], [-0.45, -0.3, 0.45, -0.27], [0.45, -0.3, 1.35, -0.27]]]
  ]
  for (const [type, w, depth, doors] of cases) {
    const d = drawItem(type, w, depth)
    assert.deepEqual(codes(d), [], `${type} ${w}`)
    assertBoxes(d.primitives.slice(1), doors, `${type} ${w} wide`)
  }
})

test('kitchenCabinet: hinged doors closed across the front, the carcass centred', () => {
  const d = drawItem('kitchenCabinet', 1.2, 0.6)
  assert.deepEqual(codes(d), [])
  const carcass = d.primitives[0]
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined && carcass.part === 'body')
  assertBoxes(d.primitives.slice(1), [[-0.6, -0.3, 0, -0.28], [0, -0.3, 0.6, -0.28]], 'two doors')
})

test('side tables and chests of drawers: the drawer closed, its front panel only', () => {
  for (const type of ['sideTable', 'bedsideTable', 'chestOfDrawers']) {
    const d = drawItem(type, 0.5, 0.5)
    assert.deepEqual(codes(d), [], type)
    assert.equal(d.primitives.length, 2, type)
    assertBoxes(d.primitives, [[-0.25, -0.22, 0.25, 0.25], [-0.22, -0.25, 0.22, -0.22]], type)
  }
})

test('shower and showerTray draw alike: the tray, the falls as drafting marks, the drain, and no screen', () => {
  const shower = drawItem('shower', 0.9, 0.9)
  assert.deepEqual(drawItem('showerTray', 0.9, 0.9).primitives, shower.primitives)
  assert.equal(shower.primitives.length, 6)
  const marks = shower.primitives.filter(p => p.kind === 'line')
  assert.equal(marks.length, 4)
  assert.ok(marks.every(p => p.kind === 'line' && p.stroke?.role === 'mark' && p.part === 'detail'))
})

test('the extractor hood is hidden throughout', () => {
  const d = drawItem('extractorHood', 0.6, 0.5)
  assert.deepEqual(codes(d), [])
  assert.ok(d.primitives.every(p => p.kind !== 'text' && p.stroke?.role === 'hidden' && p.stroke.dash === 'dashed'))
})

test('diningTable 1.8 × 0.9: a plain table, no chairs; any chairs are their own items', () => {
  const d = drawItem('diningTable', 1.8, 0.9)
  assert.deepEqual(codes(d), [])
  const p = assertRectangle(d, 1.8, 0.9, 'the table')
  assert.equal(p.part, 'body')
})

test('fridge: one door, closed across the front, and the snowflake', () => {
  const d = drawItem('fridge', 0.6, 0.65)
  assert.deepEqual(codes(d), [])
  assert.ok(sameBox(boxOf(d.primitives[0]), [-0.3, -0.225, 0.3, 0.325]))
  assertBoxes(d.primitives.filter(p => p.part === 'detail'), [[-0.3, -0.325, 0.3, -0.225]], 'one door')
  assert.equal(d.primitives.filter(p => p.part === 'icon').length, 18)
  assert.equal(d.primitives.filter(p => p.kind === 'arc').length, 0)
})

test('cotBed: the bed with no pillow, and its bars along both long sides, 0.05 m in', () => {
  const d = drawItem('cotBed', 0.7, 1.4)
  assert.deepEqual(codes(d), [])
  assert.deepEqual(d.primitives.map(p => [p.kind, p.part]), [['path', 'body'], ['polyline', 'detail'], ['line', 'detail'], ['line', 'detail']])
  assertBoxes(d.primitives.slice(1), [[-0.35, 0.1, 0.35, 0.3], [-0.3, -0.65, -0.3, 0.65], [0.3, -0.65, 0.3, 0.65]], 'band and bars')
  const across = drawItem('cotBed', 1.4, 0.7)
  assertBoxes(across.primitives.slice(2), [[-0.65, 0.3, 0.65, 0.3], [-0.65, -0.3, 0.65, -0.3]], 'bars along the long sides of a cot set across')
})

test('filingCabinet: one drawer, closed, with a handle across the middle of its front panel', () => {
  const d = drawItem('filingCabinet', 0.47, 0.62)
  assert.deepEqual(codes(d), [])
  assertBoxes(d.primitives, [[-0.235, -0.28, 0.235, 0.31], [-0.205, -0.31, 0.205, -0.28], [-0.47 / 6, -0.295, 0.47 / 6, -0.295]], 'carcass, front and handle')
})

test('kitchenIsland: doors closed on both long sides, the carcass centred', () => {
  const d = drawItem('kitchenIsland', 1.2, 0.9)
  assert.deepEqual(codes(d), [])
  const carcass = d.primitives[0]
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined && carcass.part === 'body')
  assert.ok(sameBox(boxOf(carcass), [-0.6, -0.43, 0.6, 0.43]))
  assertBoxes(d.primitives.slice(1), [[-0.6, -0.45, 0, -0.43], [0, -0.45, 0.6, -0.43], [-0.6, 0.43, 0, 0.45], [0, 0.43, 0.6, 0.45]], 'four doors')
})

test('diningChair: the seat fills its rectangle, rounded, with the back rail across the back', () => {
  const d = drawItem('diningChair', 0.45, 0.5)
  assert.deepEqual(codes(d), [])
  assert.deepEqual(d.primitives.map(p => [p.kind, p.part]), [['path', 'body'], ['line', 'detail']])
  assert.ok(sameBox(bounds(d.primitives[0]), [-0.225, -0.25, 0.225, 0.25]))
  assertBoxes([d.primitives[1]], [[-0.225, 0.17, 0.225, 0.17]], 'the rail')
})

test('deskChair: a round seat inscribed in its rectangle, and the back as an arc at the back', () => {
  for (const [w, depth] of [[0.6, 0.6], [0.4, 0.6]]) {
    const d = drawItem('deskChair', w, depth)
    assert.deepEqual(codes(d), [])
    const [seat, back] = d.primitives
    const r = Math.min(w, depth) / 2
    assert.ok(seat.kind === 'circle' && seat.part === 'body' && samePoint(seat.center, { x: 0, y: 0 }))
    assertClose(seat.radius, r, 'seat')
    assert.ok(back.kind === 'arc' && back.part === 'detail')
    assertClose(back.radius, 0.85 * r, 'back radius')
    assertClose(back.start + back.sweep / 2, Math.PI / 2, 'centred on the back')
  }
})

test('oven, dishwasher, washing machine and tumble dryer: a centred box and the pictogram, two-thirds of the shorter side', () => {
  for (const type of ['oven', 'dishwasher', 'washingMachine', 'tumbleDryer']) {
    const d = drawItem(type, 0.6, 0.9)
    assert.deepEqual(codes(d), [], type)
    const box = assertRectangle({ ...d, primitives: d.primitives.filter(p => p.part === 'body') }, 0.6, 0.9, type)
    assert.ok(box.kind === 'polyline' && box.stroke?.side === undefined, `${type}: centred`)
    const icon = d.primitives.filter(p => p.part === 'icon')
    assert.equal(icon.length, d.primitives.length - 1, type)
    const b = drawingBounds(icon)
    assert.ok(b !== null && b.minX >= -0.2 - 1e-9 && b.maxX <= 0.2 + 1e-9 && b.minY >= -0.2 - 1e-9 && b.maxY <= 0.2 + 1e-9, `${type}: the pictogram's square`)
    for (const p of icon) {
      if (p.kind === 'text' || p.stroke === undefined) continue
      assert.equal(p.stroke.artwork, true, `${type}: an icon line keeps its own pen`)
      assert.equal(p.stroke.dash, 'solid')
    }
    const small = drawItem(type, 0.6, 0.15)
    assert.deepEqual(codes(small), ['drawn-as-box'], `${type} 0.6 × 0.15`)
    assertRectangle(small, 0.6, 0.15, `${type} 0.6 × 0.15`)
  }
})

test('the washing machine\'s door rings lower to annuli of the ring\'s width, at a pictogram of side 0.4', () => {
  const d = drawItem('washingMachine', 0.6, 0.6)
  const k = 0.4 / 512
  const rings = circles(d).filter(c => c.stroke !== undefined && c.stroke.width > 0.0124)
  assert.equal(rings.length, 2)
  for (const [c, mid] of rings.map((c, i) => [c, [120, 83][i]] as const)) {
    assertClose(c.radius, mid * k, 'ring middle')
    assertClose(c.stroke?.width ?? 0, 16 * k, 'ring width')
    assert.ok(samePoint(c.center, { x: 0, y: (0.5 - 283 / 512) * 0.4 }))
    assert.equal(c.stroke?.artwork, true)
  }
})

test('every type at its typical size draws its symbol inside its rectangle, at every line width and side', () => {
  assert.deepEqual(Object.keys(TYPICAL).sort(), Object.keys(ITEM_SYMBOLS).sort(), 'every type with a symbol has a typical size')
  for (const [type, [w, depth]] of Object.entries(TYPICAL)) {
    for (const width of [0.005, 0.01, 0.02, 0.03]) {
      for (const side of [undefined, 'inside', 'centered', 'outside'] as const) {
        const label = `${type} at ${width}${side !== undefined ? `, ${side}` : ''}`
        const d = drawItem(type, w, depth, { width, ...(side !== undefined ? { side } : {}) })
        assert.deepEqual(codes(d), [], `${label}: boxed or noted`)
        assert.ok(within(d.bounds, w, depth), `${label}: outside its rectangle`)
        assert.ok(d.primitives.every(p => p.kind !== 'text' && p.beyondOutline !== true), `${label}: beyond the outline`)
      }
    }
  }
})

test('the box a symbol falls back to takes the type\'s own outline role and side', () => {
  for (const [type, symbol] of Object.entries(ITEM_SYMBOLS)) {
    const d = drawItem(type, 1e-5, 1e-5)
    assert.deepEqual(codes(d), ['drawn-as-box'], type)
    const box = assertRectangle(d, 1e-5, 1e-5, type)
    assert.ok(box.kind === 'polyline' && box.stroke !== undefined)
    assert.equal(box.stroke.role, symbol.box.role, `${type}: role`)
    assert.equal(box.stroke.side ?? 'centered', symbol.box.side ?? 'centered', `${type}: side`)
    // The same as the symbol's own first line at its typical size: its outline.
    const [w, depth] = TYPICAL[type]
    const first = drawItem(type, w, depth).primitives[0]
    assert.ok(first.kind !== 'text' && first.stroke !== undefined)
    assert.equal(first.stroke.role, symbol.box.role, `${type}: the symbol's outline role`)
    assert.equal(first.stroke.side ?? 'centered', symbol.box.side ?? 'centered', `${type}: the symbol's outline side`)
  }
})

test('the caller\'s side replaces the side of every outline of a closed shape, and nothing else; it moves no geometry and boxes nothing', () => {
  const plain = drawItem('doubleBed', 1.4, 2)
  const outside = drawItem('doubleBed', 1.4, 2, { side: 'outside' })
  assert.deepEqual(codes(outside), [])
  assert.deepEqual(outside.bounds, plain.bounds)
  outside.primitives.forEach((p, i) => {
    const q = plain.primitives[i]
    assert.ok(p.kind !== 'text' && q.kind !== 'text' && p.stroke !== undefined && q.stroke !== undefined)
    assert.equal(p.stroke.side, p.stroke.role === 'outline' ? 'outside' : q.stroke.side, `#${i}`)
    assert.deepEqual({ ...p, stroke: undefined }, { ...q, stroke: undefined }, `#${i} geometry`)
  })
  // The toilet's pan is an open outline: it has no side to replace.
  const pan = drawItem('toilet', 0.4, 0.65, { side: 'inside' }).primitives[1]
  assert.ok(pan.kind === 'path' && !pan.closed && pan.stroke?.side === undefined)
  // The box takes it too.
  const box = drawItem('stovetop', 0.2, 0.2, { side: 'inside' }).primitives[0]
  assert.ok(box.kind === 'polyline' && box.stroke?.side === 'inside')
  // An unknown side is ignored, noted.
  const odd = drawItem('bath', 1.7, 0.75, { side: 'middle' as never })
  assert.deepEqual(codes(odd), ['unknown-value'])
  assert.deepEqual(odd.primitives, drawItem('bath', 1.7, 0.75).primitives)
})

test('a width or depth that cannot be used draws nothing, noted invalid-value', () => {
  for (const bad of [0, -1, Number.NaN, Infinity, '1', undefined, null]) {
    for (const d of [drawItem('bed', bad as number, 2), drawItem('bed', 1.4, bad as number)]) {
      assert.deepEqual(d.primitives, [])
      assert.equal(d.bounds, null)
      assert.deepEqual(codes(d), ['invalid-value'], String(bad))
    }
  }
  for (const input of [null, undefined, 3, 'bed', []]) {
    const d = noSafetyNet(drawOfpItem(input as never), String(input))
    assert.deepEqual(d.primitives, [])
    assert.deepEqual(codes(d), ['invalid-value'], String(input))
  }
})

test('counts that follow size are capped at 1000 before drawing, with one count-capped note', () => {
  const wardrobe = drawItem('wardrobe', MAX_LENGTH, 0.6)
  assert.deepEqual(codes(wardrobe), ['count-capped'])
  assert.equal(wardrobe.primitives.length, 1001)
  const sink = drawItem('kitchenSink', 0.8, MAX_LENGTH)
  assert.deepEqual(codes(sink), ['count-capped'])
  const sofa = drawItem('sofa', 2 * MAX_LENGTH, 0.9)
  assert.deepEqual(codes(sofa), ['invalid-value', 'count-capped'])
  assert.equal(sofa.primitives.length, 2 + 2 * 1000)
})
