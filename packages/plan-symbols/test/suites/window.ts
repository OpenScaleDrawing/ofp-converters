// Windows from the generic layer: SimpleDraw's window on the line, and
// windows drawn into their wall (walls 0.05 m either side of the reference
// line, the frame line on the left face, as OpenFloorPlan places it by
// default, unless stated).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawWindow } from '../../src/index.ts'
import type { Primitive, SymbolDrawing, SymbolPaint, WindowParams } from '../../src/index.ts'
import { assertArc, assertCorners, assertSegments, byPart, flagged, noSafetyNet, segmentsOf, type SegSpec } from '../lib/check.ts'

const WALLED: WindowParams = { width: 1.2, segments: 2, insideWidth: 0.05, outsideWidth: 0.05, offset: 0.05, openFraction: 1 }

function win (settings: Partial<WindowParams>, paint?: SymbolPaint): SymbolDrawing {
  return noSafetyNet(drawWindow({ ...WALLED, ...settings }, paint))
}

const strokeOf = (p: Primitive): unknown => p.kind === 'text' ? undefined : p.stroke
const across = (xs: number[], y0: number, y1: number): SegSpec[] => xs.map(x => [[x, y0], [x, y1]])
const along = (y: number, spans: Array<[number, number]>): SegSpec[] => spans.map(([a, b]) => [[a, y], [b, y]])

test("SimpleDraw's window, with no wall widths: upright boxes drawn inside their edge and two glass lines per pane", () => {
  const d = noSafetyNet(drawWindow({ width: 1.2, segments: 2 }))
  const frames = byPart(d.primitives, 'frame')
  assert.equal(frames.length, 3)
  assertCorners(frames[0], [[-0.595, -0.045], [-0.555, -0.045], [-0.555, 0.045], [-0.595, 0.045]], 'first upright')
  assertCorners(frames[1], [[-0.02, -0.045], [0.02, -0.045], [0.02, 0.045], [-0.02, 0.045]], 'middle upright')
  assertCorners(frames[2], [[0.555, -0.045], [0.595, -0.045], [0.595, 0.045], [0.555, 0.045]], 'last upright')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.02, [[-0.55, -0.025], [0.025, 0.55]]), ...along(-0.02, [[-0.55, -0.025], [0.025, 0.55]])], 'glass')
  assert.deepEqual(flagged(d.primitives), [])
  for (const g of byPart(d.primitives, 'glass')) assert.deepEqual(strokeOf(g), { color: '#000000', width: 0.004, dash: 'solid' })
})

test('a fixed two-pane window: upright lines across the wall, the jamb-side lines left to the jambs, glass 0.02 either side of the clamped frame line', () => {
  const d = win({})
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.02, 0.02, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, [[-0.555, -0.02], [0.02, 0.555]]), ...along(-0.01, [[-0.555, -0.02], [0.02, 0.555]])], 'glass')
  assert.deepEqual(flagged(d.primitives), [])
  assert.equal(new Set(byPart(d.primitives, 'frame').map(p => p.mark)).size, 3, 'one mark per upright')
})

test("beside a jamb that is not drawn, the upright's outer line is drawn", () => {
  const d = win({ jambs: { start: false } })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.595, -0.555, -0.02, 0.02, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, [[-0.555, -0.02], [0.02, 0.555]]), ...along(-0.01, [[-0.555, -0.02], [0.02, 0.555]])], 'glass unchanged')
})

test('a window in a thick wall all on the left: glass near the frame line, kept 0.04 inside the face', () => {
  const d = win({ outsideWidth: 0.3, insideWidth: 0, offset: 0.3 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.02, 0.02, 0.555], 0, 0.3), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.28, [[-0.555, -0.02], [0.02, 0.555]]), ...along(0.24, [[-0.555, -0.02], [0.02, 0.555]])], 'glass')
})

test('side-hung panes swing from the band\'s swing-side edge, hinged on their upright\'s line, which keeps its own length', () => {
  const d = win({ operation: 'sideHung', swingSide: 'right' })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.02, 0.02, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [
    [[-0.555, -0.05], [-0.555, -0.55]], [[-0.555, -0.55], [-0.505, -0.55]], [[-0.505, -0.55], [-0.505, -0.015]], [[-0.505, -0.015], [-0.555, -0.015]],
    [[0.555, -0.05], [0.555, -0.55]], [[0.555, -0.55], [0.505, -0.55]], [[0.505, -0.55], [0.505, -0.015]], [[0.505, -0.015], [0.555, -0.015]]
  ], 'panes')
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.555, -0.015], radius: 0.535, from: [-0.02, -0.015], to: [-0.555, -0.55] }, 'first arc')
  assertArc(arcs[1], { center: [0.555, -0.015], radius: 0.535, from: [0.02, -0.015], to: [0.555, -0.55] }, 'second arc')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  // Flagged: every piece that leaves the gap; the pane's edge across the band stays inside it.
  const outside = byPart(d.primitives, 'pane', 'swing').filter(p => p.kind === 'arc' || segmentsOf([p]).some(q => q.a.y < -0.05 - 1e-9 || q.b.y < -0.05 - 1e-9))
  assert.deepEqual(flagged(d.primitives), outside)
  assert.equal(outside.length, 8)
  assert.equal(new Set(d.primitives.map(p => p.mark)).size, 5, 'three uprights and two panes with their arcs')
  for (const p of byPart(d.primitives, 'pane')) assert.deepEqual(strokeOf(p), { color: '#000000', width: 0.01, dash: 'solid' })
})

test('tilt-and-turn draws as side-hung; top-hung, bottom-hung and vertical sliding draw closed', () => {
  assert.deepEqual(win({ operation: 'tiltAndTurn' }).primitives, win({ operation: 'sideHung' }).primitives)
  for (const op of ['topHung', 'bottomHung', 'verticalSliding', 'fixed'] as const) assert.deepEqual(win({ operation: op }).primitives, win({}).primitives, op)
  assert.deepEqual(win({ operation: 'sideHung', openFraction: 0 }).primitives, win({}).primitives, 'side-hung, shut')
})

test('a pivot pane turns about its centre, its +x half to the swing side, with an arc from each end', () => {
  const d = win({ operation: 'pivot', segments: 1, openFraction: 1 })
  const p = byPart(d.primitives, 'pane')[0]
  assertCorners(p, [[0.025, -0.545], [0.025, 0.565], [-0.025, 0.565], [-0.025, -0.545]], 'turned 90°')
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [0, 0.01], radius: 0.555, from: [0.555, 0.01], to: [0, 0.565] }, '+x end')
  assertArc(arcs[1], { center: [0, 0.01], radius: 0.555, from: [-0.555, 0.01], to: [0, -0.545] }, '−x end')
})

test('a narrow window: narrow uprights are one line, those within 0.02 of a jamb left to it; glass from the jambs', () => {
  const d = win({ width: 0.2, segments: 4, openFraction: 0 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.044444, 0, 0.044444], -0.05, 0.05), 'uprights')
  const spans: Array<[number, number]> = [[-0.1, -0.044444], [-0.044444, 0], [0, 0.044444], [0.044444, 0.1]]
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, spans), ...along(-0.01, spans)], 'glass')
  const tiny = win({ width: 0.08, segments: 4, openFraction: 0 })
  assert.deepEqual(byPart(tiny.primitives, 'frame'), [])
  assertSegments(segmentsOf(byPart(tiny.primitives, 'glass')), [...along(0.03, [[-0.04, 0.04]]), ...along(-0.01, [[-0.04, 0.04]])], 'glass jamb to jamb')
})

test('in a wall under 0.024 m: no glass, the outer uprights as 0.04 m ticks on the wall\'s middle', () => {
  const d = win({ insideWidth: 0.01, outsideWidth: 0.01, offset: 0.01 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), [...across([-0.555, 0.555], -0.02, 0.02), ...across([-0.02, 0.02], -0.01, 0.01)], 'ticks and middle lines')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  const zero = win({ insideWidth: 0, outsideWidth: 0, offset: 0 })
  assertSegments(segmentsOf(zero.primitives), across([-0.555, 0.555], -0.02, 0.02), 'zero wall: the ticks only')
})

test('one glass line on the wall\'s middle in a wall from 0.024 to 0.08 m', () => {
  const d = win({ insideWidth: 0.02, outsideWidth: 0.02, offset: 0.02 })
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), along(0, [[-0.555, -0.02], [0.02, 0.555]]), 'middle glass')
})

test('two sliding panes half open: tracks 0.025 deep, rectangles, the shared track edge drawn once, the arrow on the moving track', () => {
  const d = win({ operation: 'sliding', openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, 0.555], -0.05, 0.05), 'outer uprights only')
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [
    [[-0.2775, 0.01], [0.2775, 0.01]], [[0.2775, 0.01], [0.2775, 0.035]], [[0.2775, 0.035], [-0.2775, 0.035]], [[-0.2775, 0.035], [-0.2775, 0.01]],
    [[-0.555, -0.015], [0, -0.015]], [[0, -0.015], [0, 0.01]], [[-0.2775, 0.01], [-0.555, 0.01]]
  ], 'panes')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.3275, 0.0225], [0.505, 0.0225]], [[0.505, 0.0225], [0.48, 0.035]], [[0.505, 0.0225], [0.48, 0.01]]], 'arrow')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  assert.deepEqual(flagged(d.primitives), [])
})

test('three sliding panes: tracks 0.02 deep, single lines, each arrow beside its pane', () => {
  const d = win({ operation: 'sliding', segments: 3, openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [[[-0.555, -0.015], [-0.185, -0.015]], [[-0.37, 0.005], [0, 0.005]], [[-0.185, 0.025], [0.185, 0.025]]], 'panes')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [
    [[0.05, 0.01], [0.135, 0.01]], [[0.135, 0.01], [0.125, 0.015]], [[0.135, 0.01], [0.125, 0.005]],
    [[0.235, 0.03], [0.505, 0.03]], [[0.505, 0.03], [0.495, 0.035]], [[0.505, 0.03], [0.495, 0.025]]
  ], 'arrows')
})

test('four sliding panes in a 0.1 m wall: tracks under 0.02, so the closed look', () => {
  const d = win({ operation: 'sliding', segments: 4, openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.3075, -0.2675, -0.02, 0.02, 0.2675, 0.3075, 0.555], -0.05, 0.05), 'uprights')
  const spans: Array<[number, number]> = [[-0.555, -0.3075], [-0.2675, -0.02], [0.02, 0.2675], [0.3075, 0.555]]
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, spans), ...along(-0.01, spans)], 'glass')
  assert.deepEqual(byPart(d.primitives, 'slideArrow', 'pane'), [])
})

test('one sliding pane half open: behind its upright dashed, beyond the jamb painted over the wall fill', () => {
  const d = win({ operation: 'sliding', segments: 1, openFraction: 0.5 })
  const panes = byPart(d.primitives, 'pane')
  const solid = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'solid')
  const dashed = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'dashed')
  assertSegments(segmentsOf(solid), [[[-0.555, -0.015], [0, -0.015]], [[0, -0.015], [0, 0.035]], [[0, 0.035], [-0.555, 0.035]]], 'in the gap')
  assertSegments(segmentsOf(dashed), [[[-0.6, -0.015], [-0.555, -0.015]], [[-0.555, 0.035], [-0.6, 0.035]]], 'behind the upright')
  for (const p of dashed) assert.equal((strokeOf(p) as { color: string }).color, '#000000')
  const inWall = byPart(d.primitives, 'paneInWall')
  assertSegments(segmentsOf(inWall), [[[-1.11, -0.015], [-0.6, -0.015]], [[-0.6, 0.035], [-1.11, 0.035]], [[-1.11, 0.035], [-1.11, -0.015]]], 'over the wall fill')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: '#ffffff', width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.05, 0.01], [0.505, 0.01]], [[0.505, 0.01], [0.455, 0.035]], [[0.505, 0.01], [0.455, -0.015]]], 'arrow')
  assert.deepEqual(flagged(d.primitives), inWall)
})

test('a window of no panes draws nothing, noted not-drawn', () => {
  const d = drawWindow({ width: 1, segments: 0 })
  assert.deepEqual(d.primitives, [])
  assert.deepEqual(d.notes.map(n => n.code), ['not-drawn'])
})

test('a window setting that cannot be used: required gives an empty drawing; optional its default', () => {
  assert.deepEqual(drawWindow({ width: -1, segments: 2 }).notes.map(n => n.code), ['invalid-value'])
  assert.deepEqual(drawWindow({ width: 1, segments: Number.NaN }).notes.map(n => n.code), ['invalid-value'])
  assert.deepEqual(win({ operation: 'casement' as never, openFraction: 2 }).notes.map(n => n.code), ['unknown-value', 'invalid-value'])
  assert.deepEqual(drawWindow({ width: 1, segments: 2.5 }).notes.map(n => n.code), ['invalid-value'])
})
