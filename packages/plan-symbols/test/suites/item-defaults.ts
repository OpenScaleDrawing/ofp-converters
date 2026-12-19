// The parameters the shared definitions gained (seats, drawerOpening,
// doorsOpen, screens): each at its default draws what SimpleDraw's definition
// draws without it, as does an item that lacks the key; each is clamped by
// the definition; and every shower screen stays inside the tray.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultEnv, defaultParams, type Drawn, type ItemDefinition } from '../../src/format/define.ts'
import type { Primitive } from '../../src/format/format.ts'
import { cupboard, drawers, kitchenCabinet, shower, sideTable, SHOWER_SCREENS } from '../../src/format/definitions/furniture.ts'
import { armchair, sofa } from '../../src/format/definitions/sofa.ts'
import { drawingBounds } from '../../src/bounds.ts'
import { Report } from '../../src/guard.ts'
import { itemPart, lowerDrawn } from '../../src/ofp/lower.ts'
import { ofpMapping } from '../../src/ofp/mapping.ts'
import { assertClose } from '../lib/check.ts'

type Box = readonly [number, number, number, number]

function draw (def: ItemDefinition<unknown>, over: Record<string, unknown> = {}, without?: string): Drawn {
  const params: Record<string, unknown> = { ...defaultParams(def), ...over }
  if (without !== undefined) delete params[without]
  return def.draw(params, defaultEnv(def))
}

/** A primitive's box in the item frame, from the format's own corners. */
function boxOf (p: Primitive): Box {
  if (p.kind === 'line') return [Math.min(p.from.x, p.to.x), Math.min(p.from.y, p.to.y), Math.max(p.from.x, p.to.x), Math.max(p.from.y, p.to.y)]
  if (p.kind === 'polygon') {
    const xs = p.points.map(q => q.x)
    const ys = p.points.map(q => q.y)
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  assert.ok(p.kind === 'roundedRect', `${p.kind} has no box here`)
  return [p.x0, p.y0, p.x1, p.y1]
}

function assertBoxes (ps: readonly Primitive[], expected: readonly Box[], label: string): void {
  assert.equal(ps.length, expected.length, `${label}: ${ps.length} pieces`)
  ps.forEach((p, i) => boxOf(p).forEach((v, k) => assertClose(v, expected[i][k], `${label} #${i}[${k}]`, 1e-12)))
}

test('seats: the sofa draws two and the armchair one at the default, as SimpleDraw does, and so does an item without the key', () => {
  for (const without of [undefined, 'seats']) {
    assertBoxes(draw(sofa, {}, without).primitives, [
      [-1, -0.45, -0.85, 0.45], [0.85, -0.45, 1, 0.45],
      [-0.85, 0.2, 0, 0.45], [-0.85, -0.45, 0, 0.2],
      [0, 0.2, 0.85, 0.45], [0, -0.45, 0.85, 0.2]
    ], `sofa${without !== undefined ? ' without seats' : ''}`)
    assertBoxes(draw(armchair, {}, without).primitives, [
      [-0.45, -0.45, -0.3, 0.45], [0.3, -0.45, 0.45, 0.45], [-0.3, 0.2, 0.3, 0.45], [-0.3, -0.45, 0.3, 0.2]
    ], 'armchair')
  }
})

test('seats is clamped by the definition: a whole number, at least 1, at most 1000', () => {
  const seatsDrawn = (seats: unknown): number => (draw(sofa, { seats }).primitives.length - 2) / 2
  assert.equal(seatsDrawn(0), 1)
  assert.equal(seatsDrawn(-3), 1)
  assert.equal(seatsDrawn(2.7), 2)
  assert.equal(seatsDrawn(3), 3)
  assert.equal(seatsDrawn(1e9), 1000)
  assert.equal(seatsDrawn(Number.NaN), 2, 'an unusable value is the type\'s own')
})

test('drawerOpening: at each type\'s default the drawer is out, with its box, as SimpleDraw draws it, and so without the key', () => {
  for (const without of [undefined, 'drawerOpening']) {
    // Side table 0.4 × 0.4, pen 0.01: the carcass, the front panel 0.05 out, the drawer behind it.
    assertBoxes(draw(sideTable, {}, without).primitives, [
      [-0.2, -0.17, 0.2, 0.2], [-0.17, -0.25, 0.17, -0.22], [-0.14, -0.23, 0.14, -0.16]
    ], 'sideTable')
    assertBoxes(draw(drawers, {}, without).primitives, [
      [-0.6, -0.27, 0.6, 0.3], [-0.57, -0.4, 0.57, -0.37], [-0.54, -0.38, 0.54, -0.26]
    ], 'drawers')
    assertBoxes(draw(kitchenCabinet, {}, without).primitives, [
      [-0.3, -0.28, 0.3, 0.3], [-0.3, -0.4, 0.3, -0.38], [-0.26, -0.39, 0.26, -0.27]
    ], 'kitchenCabinet')
  }
})

test('drawerOpening 0 closes the drawer: the front panel in the front strip, and no drawer box; below 0 is 0', () => {
  for (const opening of [0, -1]) {
    // Closed, the carcass is the whole rectangle, with single lines for the front: across it, and at its sides.
    assertBoxes(draw(sideTable, { drawerOpening: opening }).primitives, [[-0.2, -0.2, 0.2, 0.2], [-0.2, -0.17, 0.2, -0.17], [-0.17, -0.2, -0.17, -0.17], [0.17, -0.2, 0.17, -0.17]], `sideTable ${opening}`)
    assertBoxes(draw(kitchenCabinet, { drawerOpening: opening }).primitives, [[-0.3, -0.28, 0.3, 0.3], [-0.3, -0.3, 0.3, -0.28]], `kitchenCabinet ${opening}`)
  }
})

test('doorsOpen: true by default, so hinged doors stand open with their swings, as SimpleDraw draws them, and so without the key', () => {
  for (const without of [undefined, 'doorsOpen']) {
    const d = draw(cupboard, { doorType: 'hinged', doors: 2, doorWidth: 0.5 }, without).primitives
    assertBoxes(d.slice(0, 3), [[-0.5, -0.17, 0.5, 0.2], [-0.5, -0.67, -0.47, -0.17], [0.47, -0.67, 0.5, -0.17]], 'carcass and open leaves')
    const arcs = d.slice(3)
    assert.equal(arcs.length, 2)
    for (const a of arcs) {
      assert.ok(a.kind === 'arc' && a.drawingOnly === true && a.stroke !== undefined && 'role' in a.stroke && a.stroke.role === 'mark')
      assertClose(a.radius, 0.5, 'swing radius')
      assertClose(a.center.y, -0.17, 'swing centre')
    }
  }
})

test('doorsOpen false lays hinged doors closed across the front, with no swing', () => {
  const d = draw(cupboard, { doorType: 'hinged', doors: 2, doorWidth: 0.5, doorsOpen: false }).primitives
  // The carcass is the whole rectangle, with single lines for the doors: across them, and between them.
  assertBoxes(d, [[-0.5, -0.2, 0.5, 0.2], [-0.5, -0.17, 0.5, -0.17], [0, -0.2, 0, -0.17]], 'closed')
})

test('screens: none by default, so the shower is SimpleDraw\'s tray, falls and drain, and so without the key', () => {
  for (const without of [undefined, 'screens']) {
    const d = draw(shower, {}, without).primitives
    assert.deepEqual(d.map(p => p.kind), ['polygon', 'line', 'line', 'line', 'line', 'polygon'])
    assertBoxes([d[0], d[5]], [[-0.45, -0.45, 0.45, 0.45], [-0.05, -0.05, 0.05, 0.05]], 'tray and drain')
  }
})

test('every screens choice draws its screens as detail lines inside the tray, at any size', () => {
  const expected: Record<string, number> = { none: 0, front: 1, frontAndLeft: 2, frontAndRight: 2, enclosed: 3 }
  assert.deepEqual(Object.keys(expected), [...SHOWER_SCREENS])
  const mapping = ofpMapping(new Report(), {}, 'item')
  for (const screens of SHOWER_SCREENS) {
    for (const [w, l] of [[0.9, 0.9], [0.8, 1.2], [1.6, 0.8], [0.12, 0.12], [3, 0.3]]) {
      const label = `${screens} ${w} × ${l}`
      const d = draw(shower, { screens, width: w, length: l })
      const lines = d.primitives.slice(6)
      assert.equal(lines.length, expected[screens], label)
      assert.ok(lines.every(p => p.kind === 'line' && p.stroke !== undefined && 'role' in p.stroke && p.stroke.role === 'detail'), label)
      if (lines.length === 0) continue
      const b = drawingBounds(lowerDrawn({ primitives: lines }, mapping, itemPart))
      assert.ok(b !== null && b.minX >= -w / 2 && b.maxX <= w / 2 && b.minY >= -l / 2 && b.maxY <= l / 2, `${label}: outside the tray`)
      // The front screen stands just inside the front edge.
      const front = lines[0]
      assert.ok(front.kind === 'line' && front.from.y > -l / 2 && front.from.y === front.to.y, `${label}: the front screen`)
    }
  }
})
