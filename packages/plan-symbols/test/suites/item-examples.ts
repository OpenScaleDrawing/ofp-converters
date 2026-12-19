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

/**
 * A unit stroked inside with its front closed, `t` deep: the whole rectangle,
 * one line across where the front meets the carcass, and one in the front strip
 * at each of `edges`: no two strokes side by side.
 */
function assertClosedFront (d: SymbolDrawing, w: number, depth: number, t: number, edges: readonly number[], label: string): void {
  const [carcass, ...rest] = d.primitives
  assert.ok(sameBox(boxOf(carcass), [-w / 2, -depth / 2, w / 2, depth / 2]), `${label}: the carcass is the whole rectangle`)
  assert.ok(carcass.kind !== 'text' && carcass.stroke?.side === 'inside', `${label}: stroked inside`)
  const front = -depth / 2
  assertBoxes(rest, [[-w / 2, front + t, w / 2, front + t], ...edges.map((x): Box => [x, front, x, front + t])], label)
  assert.ok(rest.every(p => p.kind === 'line'), `${label}: single lines`)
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

test('fridgeFreezer 0.6 × 0.65: a box with its one door closed across the front, nothing past the front edge, and its snowflake', () => {
  const d = drawItem('fridgeFreezer', 0.6, 0.65)
  assert.deepEqual(codes(d), [])
  assert.ok(d.bounds !== null && sameBox(d.bounds, [-0.3, -0.325, 0.3, 0.325]))
  const [carcass, ...rest] = d.primitives
  assert.equal(carcass.part, 'body')
  assert.ok(sameBox(boxOf(carcass), [-0.3, -0.225, 0.3, 0.325]))
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined, 'the carcass is centred, as a run unit')
  const doors = rest.filter(p => p.part === 'detail')
  assertBoxes(doors, [[-0.3, -0.325, 0.3, -0.225]], 'one closed door, up to 0.6 m wide')
  assert.ok(doors.every(p => p.kind !== 'text' && p.stroke?.side === undefined), 'the door centred, as the carcass, so they share one line')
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

test('kitchenSink with no doors: its carcass runs to the item\'s front, where a kitchen cabinet\'s front is, so a run lines up', () => {
  const sink = drawItem('kitchenSink', 0.6, 0.6)
  const carcass = sink.primitives.find(p => p.part === 'body')
  assert.ok(carcass !== undefined)
  assert.ok(sameBox(bounds(carcass), [-0.3, -0.3, 0.3, 0.3]), 'the carcass is the item\'s rectangle')
  const cabinet = drawingBounds(drawItem('kitchenCabinet', 0.6, 0.6).primitives)
  assert.ok(cabinet !== null)
  assertClose(bounds(carcass).minY, cabinet.minY, 'the same front line')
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
  const cases: Array<[number, number[]]> = [
    [0.5, []],
    [1.2, [0]],
    [1.79, [0]],
    [1.8, [-0.3, 0.3]]
  ]
  for (const [w, edges] of cases) {
    const d = drawItem('cupboard', w, 0.4)
    assert.deepEqual(codes(d), [], `${w}`)
    assertClosedFront(d, w, 0.4, 0.03, edges, `cupboard ${w}`)
  }
})

test('sideboard and wardrobe: sliding doors, one per 0.9 m and at least two, closed across the front', () => {
  const cases: Array<[string, number, number, number[]]> = [
    ['sideboard', 1.2, 0.5, [0]],
    ['sideboard', 1.7, 0.5, [0]],
    ['sideboard', 2.7, 0.5, [-0.45, 0.45]],
    ['wardrobe', 1.5, 0.6, [0]],
    ['wardrobe', 2.7, 0.6, [-0.45, 0.45]]
  ]
  for (const [type, w, depth, edges] of cases) {
    const d = drawItem(type, w, depth)
    assert.deepEqual(codes(d), [], `${type} ${w}`)
    assertClosedFront(d, w, depth, 0.03, edges, `${type} ${w}`)
  }
})

test('kitchenCabinet: hinged doors closed across the front, the carcass centred', () => {
  const d = drawItem('kitchenCabinet', 1.2, 0.6)
  assert.deepEqual(codes(d), [])
  const carcass = d.primitives[0]
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined && carcass.part === 'body')
  assertBoxes(d.primitives.slice(1), [[-0.6, -0.3, 0, -0.28], [0, -0.3, 0.6, -0.28]], 'two doors')
  assert.ok(d.primitives.slice(1).every(p => p.kind !== 'text' && p.stroke?.side === undefined), 'the doors centred, as the carcass, so they share one line')
})

test('side tables and chests of drawers: the drawer closed, its front panel only', () => {
  for (const type of ['sideTable', 'bedsideTable', 'chestOfDrawers']) {
    const d = drawItem(type, 0.5, 0.5)
    assert.deepEqual(codes(d), [], type)
    assertClosedFront(d, 0.5, 0.5, 0.03, [-0.22, 0.22], type)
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

test('fridge and fridgeFreezer: one door up to 0.6 m wide, two side by side wider, whether or not there is a freezer', () => {
  for (const type of ['fridge', 'fridgeFreezer']) {
    const doors = (w: number) => drawItem(type, w, 0.65).primitives.filter(p => p.part === 'detail')
    assertBoxes(doors(0.6), [[-0.3, -0.325, 0.3, -0.225]], `${type} 0.6: one door`)
    assertBoxes(doors(0.5), [[-0.25, -0.325, 0.25, -0.225]], `${type} 0.5: one door`)
    assertBoxes(doors(0.9), [[-0.45, -0.325, 0, -0.225], [0, -0.325, 0.45, -0.225]], `${type} 0.9: two doors`)
  }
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
  assertClosedFront({ ...d, primitives: d.primitives.slice(0, -1) }, 0.47, 0.62, 0.03, [-0.205, 0.205], 'filingCabinet')
  assertBoxes(d.primitives.slice(-1), [[-0.47 / 6, -0.295, 0.47 / 6, -0.295]], 'the handle')
})

test('kitchenIsland: doors closed on both long sides, the carcass centred', () => {
  const d = drawItem('kitchenIsland', 1.2, 0.9)
  assert.deepEqual(codes(d), [])
  const carcass = d.primitives[0]
  assert.ok(carcass.kind === 'polyline' && carcass.stroke?.side === undefined && carcass.part === 'body')
  assert.ok(sameBox(boxOf(carcass), [-0.6, -0.43, 0.6, 0.43]))
  assertBoxes(d.primitives.slice(1), [[-0.6, -0.45, 0, -0.43], [0, -0.45, 0.6, -0.43], [-0.6, 0.43, 0, 0.45], [0, 0.43, 0.6, 0.45]], 'four doors')
})

test('kitchenIsland deeper than it is wide: its doors are on the long sides, left and right', () => {
  const d = drawItem('kitchenIsland', 0.9, 1.8)
  assert.deepEqual(codes(d), [])
  assert.ok(sameBox(boxOf(d.primitives[0]), [-0.43, -0.9, 0.43, 0.9]))
  assertBoxes(d.primitives.slice(1), [
    [-0.45, -0.9, -0.43, -0.3], [-0.45, -0.3, -0.43, 0.3], [-0.45, 0.3, -0.43, 0.9],
    [0.43, -0.9, 0.45, -0.3], [0.43, -0.3, 0.45, 0.3], [0.43, 0.3, 0.45, 0.9]
  ], 'three doors a side')
})

test('diningChair: the back across the whole width, and the seat flaring from narrower to the whole width, rounded at the front only, ending square on the back', () => {
  const d = drawItem('diningChair', 0.45, 0.5)
  assert.deepEqual(codes(d), [])
  assert.deepEqual(d.primitives.map(p => p.part), ['body', 'body'])
  assert.ok(sameBox(boxOf(d.primitives[0]), [-0.225, 0.2, 0.225, 0.25]), 'the back')
  const seat = d.primitives[1]
  assert.ok(seat.kind === 'path' && !seat.closed && seat.stroke?.side === undefined, 'the seat: sides and front, open, centred')
  // Where it meets the back the seat is 0.85 of the width; at the front, the whole
  // width less half the 0.01 m pen each side, so its ink stays inside.
  assert.ok(samePoint(seat.start, { x: -0.19125, y: 0.2 }), 'starts on the back\'s front edge')
  const last = seat.segments[seat.segments.length - 1]
  assert.ok(last.kind === 'line' && samePoint(last.to, { x: 0.19125, y: 0.2 }), 'ends on the back\'s front edge')
  const b = bounds(seat)
  assertClose(b.minY, -0.245, 'the front, half a pen inside the rectangle')
  assert.ok(b.minX >= -0.22 - 1e-9 && b.maxX <= 0.22 + 1e-9 && b.maxX > 0.21, 'the sides, at least half a pen inside, flaring nearly to it')
  const arcs = seat.segments.filter(g => g.kind === 'arc')
  assert.equal(arcs.length, 2)
  assert.ok(arcs.every(g => g.kind === 'arc' && g.center.y < -0.2), 'rounded at the front')
})

test('deskChair: a rounded seat, an arm either side and a curved back, in the square of its shorter side', () => {
  for (const [w, depth] of [[0.6, 0.6], [0.4, 0.6]]) {
    const d = drawItem('deskChair', w, depth)
    assert.deepEqual(codes(d), [])
    const s = Math.min(w, depth)
    const k = s / 0.6
    assert.equal(d.primitives.length, 4, 'seat, two arms and the back')
    assert.ok(d.primitives.every(p => p.part === 'body' && p.kind !== 'text' && p.stroke?.side === 'inside'))
    const [seat, left, right, back] = d.primitives.map(p => bounds(p))
    assert.ok(sameBox(seat, [-0.22 * k, -0.28 * k, 0.22 * k, 0.16 * k]), 'the seat')
    assert.ok(sameBox(left, [-0.3 * k, -0.14 * k, -0.24 * k, 0.1 * k]), 'the left arm')
    assert.ok(sameBox(right, [0.24 * k, -0.14 * k, 0.3 * k, 0.1 * k]), 'the right arm')
    assertClose(back.maxY, s / 2, 'the back reaches the back of the square')
    assert.ok(back.minX >= -s / 2 && back.maxX <= s / 2 && back.minY > seat.minY, 'the back, behind the seat\'s front')
    const p = d.primitives[3]
    assert.ok(p.kind === 'path' && p.closed && p.segments.filter(g => g.kind === 'arc').length === 2, 'a curved band')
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

test('shelves, bookcase and wall shelf: their box, with no shelf lines, which plan cannot see; the wall shelf hidden', () => {
  for (const depth of [0.2, 0.3, 0.9]) {
    const d = drawItem('shelves', 0.8, depth)
    assert.deepEqual(codes(d), [], `${depth}`)
    assert.equal(d.primitives.length, 1, `${depth}: the box alone`)
    assert.ok(sameBox(boxOf(d.primitives[0]), [-0.4, -depth / 2, 0.4, depth / 2]), `${depth}: the box`)
  }
  assertRectangle(drawItem('bookcase', 0.8, 0.3), 0.8, 0.3, 'the bookcase: its box alone')
  const wall = drawItem('wallShelf', 0.8, 0.25)
  assert.equal(wall.primitives.length, 1, 'the wall shelf: its box alone')
  assert.ok(wall.primitives.every(p => p.kind !== 'text' && p.stroke?.role === 'hidden' && p.stroke.dash === 'dashed' && p.part === 'detail'))
})

test('tv, mirror and picture: a thin box, hidden, all in the detail part', () => {
  for (const [type, w, depth] of [['tv', 1.2, 0.08], ['mirror', 0.6, 0.03], ['picture', 0.6, 0.03]] as const) {
    const d = drawItem(type, w, depth)
    assert.deepEqual(codes(d), [], type)
    const p = assertRectangle(d, w, depth, type)
    assert.ok(p.kind === 'polyline' && p.stroke?.role === 'hidden' && p.stroke.dash === 'dashed' && p.stroke.side === 'inside', type)
    assert.equal(p.part, 'detail')
  }
})

test('gardenTable: round when width and depth agree within 1%, otherwise a rounded rectangle', () => {
  for (const [w, depth] of [[1, 1], [1, 0.995], [0.995, 1]] as const) {
    const d = drawItem('gardenTable', w, depth)
    assert.equal(d.primitives.length, 1)
    const c = d.primitives[0]
    assert.ok(c.kind === 'circle' && c.part === 'body', `${w} × ${depth}`)
    assertClose(c.radius, Math.min(w, depth) / 2, 'inscribed')
  }
  const rect = drawItem('gardenTable', 1, 0.98)
  assert.ok(rect.primitives[0].kind === 'path' && sameBox(bounds(rect.primitives[0]), [-0.5, -0.49, 0.5, 0.49]))
})

test('desk: a drawer pedestal at the right-hand end only when wider than 1 m', () => {
  assert.equal(drawItem('desk', 1, 0.6).primitives.length, 1)
  const d = drawItem('desk', 1.2, 0.6)
  assertBoxes(d.primitives, [[-0.6, -0.3, 0.6, 0.3], [0.17, -0.27, 0.57, 0.27]], 'top and pedestal')
  const pedestal = d.primitives[1]
  assert.ok(pedestal.kind !== 'text' && pedestal.stroke?.role === 'hidden' && pedestal.stroke.dash === 'dashed', 'the pedestal is under the top: hidden')
})

test('ottoman: a rounded top, its seam, and buttons tufted in a diamond pattern, pinched into tapering creases', () => {
  for (const [w, depth, buttons] of [[0.6, 0.6, 5], [0.4, 0.4, 1], [1.2, 0.6, 14]] as const) {
    const d = drawItem('ottoman', w, depth)
    assert.deepEqual(codes(d), [], `${w} × ${depth}`)
    const circles = d.primitives.filter(p => p.kind === 'circle')
    assert.equal(circles.length, buttons, `${w} × ${depth}: buttons`)
    for (const c of circles) {
      assert.ok(c.kind === 'circle' && c.stroke?.role === 'detail', 'a button is a detail')
      assert.ok(Math.abs(c.center.x) < w / 2 - 0.05 && Math.abs(c.center.y) < depth / 2 - 0.05, 'inside the seam')
    }
  }
  const typical = drawItem('ottoman', 0.6, 0.6).primitives
  assert.ok(typical.some(c => c.kind === 'circle' && samePoint(c.center, { x: 0, y: 0 })), 'the middle button of five')
  // Four creases a button, each a wedge: pen-wide at the button, a point at its tip.
  const wedges = typical.filter(p => p.kind === 'polyline' && p.closed && p.fill !== undefined)
  assert.equal(wedges.length, 4 * 5, 'four creases a button')
  for (const p of wedges) {
    assert.ok(p.kind === 'polyline' && p.points.length === 3 && p.stroke === undefined, 'a filled wedge, unstroked')
    const [a, tip, b] = p.points
    assertClose(Math.hypot(a.x - b.x, a.y - b.y), 0.01, 'as wide as the pen at the button')
    assert.ok(Math.hypot(tip.x - (a.x + b.x) / 2, tip.y - (a.y + b.y) / 2) > 0.01, 'narrowing to a point')
  }
})

test('coffeeTable: the shelf below the top is hidden', () => {
  const d = drawItem('coffeeTable', 1.1, 0.6)
  assert.equal(d.primitives.length, 2)
  const [top, shelf] = d.primitives
  assert.ok(top.kind !== 'text' && top.stroke?.role === 'outline', 'the top')
  assert.ok(shelf.kind !== 'text' && shelf.stroke?.role === 'hidden' && shelf.stroke.dash === 'dashed', 'the shelf')
})

test('rangeCooker: a centred box, the oven door line 0.06 m behind the front, and hob rings by the stovetop rule behind it', () => {
  const d = drawItem('rangeCooker', 1, 0.6)
  assert.deepEqual(codes(d), [])
  const box = d.primitives[0]
  assert.ok(box.kind === 'polyline' && box.stroke?.side === undefined && box.part === 'body', 'centred, as a run unit')
  assertBoxes([d.primitives[1]], [[-0.5, -0.24, 0.5, -0.24]], 'the door line')
  // The hob is 1 × 0.54, centred 0.03 behind the item's centre: five rings.
  const top = 0.27 - 1 / 6 + 0.03
  const bottom = -0.27 + 1 / 6 + 0.03
  assertRings(d, [[-1 / 3, top], [-1 / 3, bottom], [1 / 3, top], [1 / 3, bottom], [0, 0.03]], '1 × 0.6')
  assertRings(drawItem('rangeCooker', 0.6, 0.6), [[-0.15, 0.165], [-0.15, -0.105], [0.15, 0.165], [0.15, -0.105]], '0.6 × 0.6')
  const small = drawItem('rangeCooker', 0.2, 0.2)
  assert.deepEqual(codes(small), ['drawn-as-box'])
  const p = assertRectangle(small, 0.2, 0.2, 'the box')
  assert.ok(p.kind === 'polyline' && p.stroke?.role === 'outline' && p.stroke.side === undefined)
})

test('rug: a fringe of ticks at both short ends, between the body and the edge', () => {
  const across = drawItem('rug', 2, 1.4)
  assert.deepEqual(codes(across), [])
  assert.ok(sameBox(boxOf(across.primitives[0]), [-0.95, -0.7, 0.95, 0.7]), 'the body')
  const ticks = across.primitives.slice(1)
  assert.equal(ticks.length, 2 * 46)
  assert.ok(ticks.every(p => p.kind === 'line' && p.part === 'detail' && Math.abs(p.from.y - p.to.y) < 1e-12 && Math.abs(Math.abs(p.from.x - p.to.x) - 0.05) < 1e-12))
  const along = drawItem('rug', 1, 1.6)
  assert.ok(sameBox(boxOf(along.primitives[0]), [-0.5, -0.75, 0.5, 0.75]), 'set the other way, the fringe is at front and back')
})

test('round symbols are inscribed in their rectangle: bar stool, floor lamp, plant, and the shrub\'s lobes', () => {
  for (const type of ['barStool', 'floorLamp', 'plant', 'shrub']) {
    for (const [w, depth] of [[0.6, 0.6], [1, 0.5]] as const) {
      const d = drawItem(type, w, depth)
      assert.deepEqual(codes(d), [], type)
      const r = Math.min(w, depth) / 2
      const b = bounds(d.primitives[0])
      if (type === 'shrub') {
        // Its lobes touch the circle only on their own axes, one of them straight back.
        assertClose(b.maxY, r, `${type} ${w} × ${depth}: the back lobe`)
        assert.ok(b.minX >= -r && b.maxX <= r && b.minY >= -r, `${type} ${w} × ${depth}: inside the circle's box`)
      } else {
        assert.ok(sameBox(b, [-r, -r, r, r]), `${type} ${w} × ${depth}: the outline`)
      }
      assert.equal(d.primitives[0].part, 'body')
    }
  }
  const lamp = drawItem('floorLamp', 0.4, 0.4)
  assert.ok(lamp.primitives.slice(1).every(p => p.kind === 'line' && p.stroke?.role === 'mark'), 'the lamp\'s cross is a drafting mark')
  const shrub = drawItem('shrub', 1, 1).primitives[0]
  assert.ok(shrub.kind === 'path' && shrub.closed && shrub.segments.length === 9 && shrub.segments.every(g => g.kind === 'arc'), 'nine lobes')
  assert.equal(shrub.stroke?.side, 'inside')
})

test('tree: a ring of lobes inside the canopy circle, meeting at right-angled Ts that run on both ways round, and a hidden trunk that scales with it', () => {
  for (const [w, depth] of [[3, 3], [4, 2], [0.3, 0.3]] as const) {
    const d = drawItem('tree', w, depth)
    assert.deepEqual(codes(d), [], `${w} × ${depth}`)
    const r = Math.min(w, depth) / 2
    const arcs = d.primitives.filter(p => p.kind === 'arc')
    assert.equal(arcs.length, d.primitives.length - 1, 'lobes, then the trunk')
    assert.ok(arcs.length >= 8, 'a ring of lobes')
    const radii = new Set(arcs.map(a => a.kind === 'arc' ? a.radius.toFixed(9) : ''))
    assert.ok(radii.size > 3, 'lobes of varied sizes')
    const runsOn = new Set<string>()
    for (const [i, a] of arcs.entries()) {
      assert.ok(a.kind === 'arc' && a.part === 'body' && a.stroke?.side === 'inside', `lobe ${i}`)
      if (a.kind !== 'arc') continue
      assertClose(Math.hypot(a.center.x, a.center.y) + a.radius, r, `lobe ${i} reaches the canopy circle`)
      const b = arcs[(i + 1) % arcs.length]
      if (b.kind !== 'arc') continue
      const point = (c: typeof a, t: number) => ({ x: c.center.x + c.radius * Math.cos(t), y: c.center.y + c.radius * Math.sin(t) })
      const onCircle = (c: typeof a, q: { x: number, y: number }) => Math.abs(Math.hypot(q.x - c.center.x, q.y - c.center.y) - c.radius) < 1e-9
      // Where along an arc a point on its circle is, as a share of its sweep.
      const along = (c: typeof a, q: { x: number, y: number }) => {
        let t = Math.atan2(q.y - c.center.y, q.x - c.center.x) - c.start
        while (t < -1e-9) t += 2 * Math.PI
        return t / c.sweep
      }
      // At each joint one lobe stops on the other, which runs on past it.
      const aEnd = point(a, a.start + a.sweep)
      const bStart = point(b, b.start)
      let joint
      if (onCircle(b, aEnd)) {
        runsOn.add('later')
        joint = aEnd
        // A seventh of its span: 1/8 of its sweep, or 1/9 when it also runs on at its other end.
        const f = along(b, joint)
        assert.ok(f > 1 / 9 - 1e-9 && f < 1 / 8 + 1e-9, `lobe ${i} stops on lobe ${i + 1}, which runs on back past it`)
      } else {
        runsOn.add('earlier')
        joint = bStart
        assert.ok(onCircle(a, bStart), `lobe ${i + 1} starts on lobe ${i}`)
        const f = along(a, joint)
        assert.ok(f > 0.5 && f < 0.95, `lobe ${i} runs on past the start of lobe ${i + 1}`)
      }
      // Crossing circles meet at right angles when the radii to the joint are perpendicular.
      const dot = (joint.x - a.center.x) * (joint.x - b.center.x) + (joint.y - a.center.y) * (joint.y - b.center.y)
      assertClose(dot / (a.radius * b.radius), 0, `lobes ${i} and ${i + 1} meet as a T`)
    }
    assert.deepEqual([...runsOn].sort(), ['earlier', 'later'], 'overlaps both ways round')
    const b = bounds(d.primitives[0])
    assert.ok(b.minX >= -r - 1e-9 && b.maxX <= r + 1e-9 && b.minY >= -r - 1e-9 && b.maxY <= r + 1e-9, 'inside the canopy\'s box')
    const trunk = d.primitives[d.primitives.length - 1]
    assert.ok(trunk.kind === 'circle' && trunk.stroke?.role === 'hidden' && trunk.stroke.dash === 'dashed', 'the trunk is under the canopy: hidden')
    assertClose(trunk.radius, r / 10, 'the trunk scales with the canopy')
  }
})

test('radiator, piano and tv unit: fins every 0.05 m, a key per 0.0235 m, a door per 0.6 m', () => {
  assert.equal(drawItem('radiator', 1, 0.1).primitives.length, 1 + 19)
  // The piano: case, keyboard line, two cheeks and a line between each of its 59 keys.
  assert.equal(drawItem('uprightPiano', 1.5, 0.6).primitives.length, 4 + 58)
  const unit = drawItem('tvUnit', 1.6, 0.45)
  assertBoxes(unit.primitives.slice(1), [[-0.8, -0.195, 0.8, -0.195], [0, -0.225, 0, -0.195]], 'the door line and one divider')
})

test('counts that follow size are capped at 1000 before drawing, with one count-capped note', () => {
  const wardrobe = drawItem('wardrobe', MAX_LENGTH, 0.6)
  assert.deepEqual(codes(wardrobe), ['count-capped'])
  assert.equal(wardrobe.primitives.length, 1001)
  const sink = drawItem('kitchenSink', 0.8, MAX_LENGTH)
  assert.deepEqual(codes(sink), ['count-capped'])
  for (const [type, w, depth, length] of [
    ['radiator', MAX_LENGTH, 0.1, 1001], ['uprightPiano', MAX_LENGTH, 0.6, 1003], ['tvUnit', MAX_LENGTH, 0.45, 1001],
    ['rug', MAX_LENGTH, MAX_LENGTH, 2001]
  ] as const) {
    const d = drawItem(type, w, depth)
    assert.deepEqual(codes(d), ['count-capped'], type)
    assert.equal(d.primitives.length, length, type)
  }
  // The ottoman's buttons follow both sides: coarser cells keep them within the cap.
  const ottoman = drawItem('ottoman', MAX_LENGTH, MAX_LENGTH)
  assert.deepEqual(codes(ottoman), ['count-capped'])
  const buttons = ottoman.primitives.filter(p => p.kind === 'circle').length
  assert.ok(buttons > 500 && buttons <= 1000, `ottoman buttons: ${buttons}`)
  const sofa = drawItem('sofa', 2 * MAX_LENGTH, 0.9)
  assert.deepEqual(codes(sofa), ['invalid-value', 'count-capped'])
  assert.equal(sofa.primitives.length, 2 + 2 * 1000)
})
