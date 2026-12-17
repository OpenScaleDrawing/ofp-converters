// Openings drawn from their OpenFloorPlan properties, against answers worked
// out by hand. Unless stated: a 0.1 m wall with the reference line in its
// middle, wall height 2.4, cut 1.2, sill 0 for doors, gates and doorways and
// 0.9 for windows, OpenFloorPlan's defaults, default paint (lines 0.01 m).
// Every case lists the primitives flagged as reaching beyond the opening's
// closed outline, exactly.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpOpening } from '../../src/index.ts'
import type { OfpOpeningInput, PartName, Primitive, SymbolDrawing, SymbolPaint } from '../../src/index.ts'
import { placePoint } from '../../src/svg.ts'
import {
  assertArc, assertClose, assertCorners, assertSegments, byPart, flagged, noSafetyNet, samePoint, segmentsOf, type SegSpec
} from '../lib/check.ts'
import { coincidences } from '../lib/coincidence.ts'

type Input = Partial<Omit<OfpOpeningInput, 'wall'>> & { wall?: Partial<OfpOpeningInput['wall']> }

function draw (input: Input, paint?: SymbolPaint): SymbolDrawing {
  const kind = input.kind ?? 'door'
  const full = {
    kind,
    width: 0.8,
    sillHeight: kind === 'window' ? 0.9 : 0,
    cutHeight: 1.2,
    ...input,
    wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4, ...input.wall }
  } as OfpOpeningInput
  return noSafetyNet(drawOfpOpening(full, paint), JSON.stringify(input))
}

const codes = (d: SymbolDrawing): string[] => d.notes.map(n => n.code)
const strokeOf = (p: Primitive): unknown => p.kind === 'text' ? undefined : p.stroke
const fillOf = (p: Primitive): unknown => p.kind === 'text' ? undefined : p.fill
const marks = (d: SymbolDrawing): number[] => d.primitives.map(p => p.mark)
const parts = (d: SymbolDrawing): PartName[] => d.primitives.map(p => p.part)
const across = (xs: number[], y0: number, y1: number): SegSpec[] => xs.map(x => [[x, y0], [x, y1]])
const along = (y: number, spans: Array<[number, number]>): SegSpec[] => spans.map(([a, b]) => [[a, y], [b, y]])
const WHITE = '#ffffff'
const BLACK = '#000000'

function assertFlagged (d: SymbolDrawing, expected: readonly Primitive[], label: string): void {
  const got = flagged(d.primitives)
  assert.equal(got.length, expected.length, `${label}: ${got.length} flagged, not ${expected.length}`)
  for (const p of expected) assert.ok(got.includes(p), `${label}: a ${p.part} is not flagged`)
}

function assertFillOnly (p: Primitive | undefined, label: string): void {
  assert.ok(p !== undefined && p.kind === 'polyline', label)
  assert.deepEqual(fillOf(p), { color: BLACK }, `${label}: filled`)
  assert.equal(strokeOf(p), undefined, `${label}: no outline`)
}

test('swing door 0.8 in a wall all on its left: the leaf at 90° and its arc; at openAngle 360, held flat on the face at 180°', () => {
  const d = draw({ wall: { leftWidth: 0.3, rightWidth: 0 } })
  const [leaf, arc] = d.primitives
  assertCorners(leaf, [[-0.4, 0.3], [-0.4, 1.1], [-0.37, 1.1], [-0.37, 0.3]], 'leaf')
  assertFillOnly(leaf, 'leaf')
  assertArc(arc, { center: [-0.4, 0.3], radius: 0.8, from: [0.4, 0.3], to: [-0.4, 1.1] }, 'arc')
  assert.deepEqual(parts(d), ['leaf', 'swing'])
  assert.deepEqual(codes(d), [])
  assertFlagged(d, [leaf, arc], 'flags')
  assert.deepEqual(marks(d), [0, 0])
  const flat = draw({ wall: { leftWidth: 0.3, rightWidth: 0 }, openAngle: 360 })
  assertCorners(flat.primitives[0], [[-0.4, 0.3], [-1.2, 0.3], [-1.2, 0.33], [-0.4, 0.33]], 'leaf at 180°')
  assertArc(flat.primitives[1], { center: [-0.4, 0.3], radius: 0.8, from: [0.4, 0.3], to: [-1.2, 0.3], sweepDeg: 180 }, 'arc to 180°')
  assert.deepEqual(codes(flat), ['swing-clamped'])
  assertFlagged(flat, flat.primitives, 'flags at 180°')
  assert.deepEqual(marks(flat), [0, 0])
})

test('the same door swinging right: its frame on the far face, so set back 0.27 and held at 90°', () => {
  const d = draw({ wall: { leftWidth: 0.3, rightWidth: 0 }, swingSide: 'right' })
  assertCorners(d.primitives[0], [[-0.4, 0.27], [-0.4, -0.53], [-0.37, -0.53], [-0.37, 0.27]], 'leaf')
  assertArc(d.primitives[1], { center: [-0.4, 0.27], radius: 0.8, from: [0.4, 0.27], to: [-0.4, -0.53] }, 'arc')
  assert.deepEqual(codes(d), [])
  assertFlagged(d, d.primitives, 'flags')
  const asked = draw({ wall: { leftWidth: 0.3, rightWidth: 0 }, swingSide: 'right', openAngle: 120 })
  assert.deepEqual(asked.primitives, d.primitives)
  assert.deepEqual(codes(asked), ['swing-clamped'])
})

test('swing door 0.8 at 30°', () => {
  const d = draw({ openAngle: 30 })
  assertCorners(d.primitives[0], [[-0.4, 0.05], [0.29282, 0.45], [0.30782, 0.424019], [-0.385, 0.024019]], 'leaf')
  assertArc(d.primitives[1], { center: [-0.4, 0.05], radius: 0.8, from: [0.4, 0.05], to: [0.29282, 0.45] }, 'arc')
  assertFlagged(d, d.primitives, 'flags')
})

test('double swing door 1.6: a leaf at each jamb, each 0.8 long', () => {
  const d = draw({ width: 1.6, leaves: 2 })
  const leaves = byPart(d.primitives, 'leaf')
  assertCorners(leaves[0], [[-0.8, 0.05], [-0.8, 0.85], [-0.77, 0.85], [-0.77, 0.05]], 'start leaf')
  assertCorners(leaves[1], [[0.8, 0.05], [0.8, 0.85], [0.77, 0.85], [0.77, 0.05]], 'end leaf')
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.8, 0.05], radius: 0.8, from: [0, 0.05], to: [-0.8, 0.85] }, 'start arc')
  assertArc(arcs[1], { center: [0.8, 0.05], radius: 0.8, from: [0, 0.05], to: [0.8, 0.85] }, 'end arc')
  assertFlagged(d, d.primitives, 'flags')
})

test('double-acting door 0.8: a dashed mark the other way from where its arc leaves the wall, to 30°', () => {
  const d = draw({ operation: 'doubleActing' })
  const [leaf, arc, other] = d.primitives
  assertCorners(leaf, [[-0.4, 0.05], [-0.4, 0.85], [-0.37, 0.85], [-0.37, 0.05]], 'leaf')
  assertArc(arc, { center: [-0.4, 0.05], radius: 0.8, from: [0.4, 0.05], to: [-0.4, 0.85] }, 'arc')
  assert.equal(other.part, 'swingOther')
  assertArc(other, { center: [-0.4, 0.02], radius: 0.8, from: [0.396932, -0.05], to: [0.29282, -0.38] }, 'other way')
  assert.equal((strokeOf(other) as { dash: string }).dash, 'dashed')
  assertFlagged(d, [leaf, arc, other], 'flags')
  assert.deepEqual(marks(d), [0, 0, 0])
})

test('sliding door 1.6 of two leaves, half open: the fixed panel behind, the moving one over it, its arrow closing', () => {
  const d = draw({ width: 1.6, leaves: 2, operation: 'sliding', openFraction: 0.5 })
  const leaves = byPart(d.primitives, 'leaf')
  assert.equal(leaves.length, 2)
  assert.ok(leaves.some(l => { try { assertCorners(l, [[-0.8, -0.01], [0, -0.01], [0, 0.02], [-0.8, 0.02]], 'fixed'); return true } catch { return false } }), 'fixed panel')
  assert.ok(leaves.some(l => { try { assertCorners(l, [[-0.4, 0.02], [0.4, 0.02], [0.4, 0.05], [-0.4, 0.05]], 'moving'); return true } catch { return false } }), 'moving panel')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.45, 0.035], [0.75, 0.035]], [[0.75, 0.035], [0.72, 0.05]], [[0.75, 0.035], [0.72, 0.02]]], 'arrow')
  assertFlagged(d, [], 'flags')
})

test('a one-leaf sliding door is drawn sliding on the face, as a face-sliding door', () => {
  assert.deepEqual(draw({ operation: 'sliding' }).primitives, draw({ operation: 'slidingFace' }).primitives)
})

test('pocket door 0.8, fully open: the leaf over the wall fill, dashed in the background colour, two of its edges drawn', () => {
  const d = draw({ operation: 'pocket' })
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [[[-1.2, 0.02], [-0.4, 0.02]], [[-1.2, 0.02], [-1.2, 0.05]]], 'in-wall edges')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[-0.35, 0.035], [0.35, 0.035]], [[0.35, 0.035], [0.32, 0.05]], [[0.35, 0.035], [0.32, 0.02]]], 'arrow')
  assert.deepEqual(parts(d).filter(p => p !== 'leafInWall' && p !== 'slideArrow'), [])
  assertFlagged(d, inWall, 'flags')
  for (const p of byPart(draw({ operation: 'pocket' }, { background: null }).primitives, 'leafInWall')) assert.equal((strokeOf(p) as { color: string }).color, BLACK)
})

test('face-sliding door 0.8: open, slid past the start jamb; closed, its arrow over the leaf in the background colour', () => {
  const d = draw({ operation: 'slidingFace' })
  const leaf = byPart(d.primitives, 'leaf')[0]
  assertCorners(leaf, [[-1.2, 0.08], [-0.4, 0.08], [-0.4, 0.11], [-1.2, 0.11]], 'open leaf')
  assertFillOnly(leaf, 'open leaf')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[-0.35, 0.095], [0.35, 0.095]], [[0.35, 0.095], [0.32, 0.11]], [[0.35, 0.095], [0.32, 0.08]]], 'arrow')
  assertFlagged(d, [leaf], 'flags')
  const shut = draw({ operation: 'slidingFace', openFraction: 0 })
  assertCorners(byPart(shut.primitives, 'leaf')[0], [[-0.4, 0.08], [0.4, 0.08], [0.4, 0.11], [-0.4, 0.11]], 'closed leaf')
  const arrow = byPart(shut.primitives, 'slideArrow')
  assertSegments(segmentsOf(arrow), [[[0.35, 0.095], [-0.35, 0.095]], [[-0.35, 0.095], [-0.32, 0.11]], [[-0.35, 0.095], [-0.32, 0.08]]], 'closed arrow')
  for (const p of arrow) assert.equal((strokeOf(p) as { color: string }).color, WHITE)
  assert.ok(shut.primitives.indexOf(arrow[0]) > shut.primitives.indexOf(byPart(shut.primitives, 'leaf')[0]), 'drawn after the leaf')
  assertFlagged(shut, [], 'closed flags')
})

test('folding door 1.2 of four leaves, fully open: stacked at the start jamb', () => {
  const d = draw({ width: 1.2, leaves: 4, operation: 'folding' })
  const leaves = byPart(d.primitives, 'leaf')
  const xs = [[-0.6, -0.57], [-0.57, -0.54], [-0.54, -0.51], [-0.51, -0.48]]
  xs.forEach(([a, b], i) => assertCorners(leaves[i], [[a, 0.05], [a, 0.35], [b, 0.35], [b, 0.05]], `leaf ${i}`))
  assertFlagged(d, leaves, 'flags')
})

test('vertical sliding and roll-up doors: "door above" when raised to the head or clear of the cut, closed otherwise', () => {
  const up = draw({ width: 2.4, operation: 'verticalSliding' })
  assertSegments(segmentsOf(up.primitives), [[[-1.2, 0.03], [1.2, 0.03]]], 'raised')
  assert.equal(up.primitives[0].part, 'doorAbove')
  const half = draw({ width: 2.4, operation: 'verticalSliding', openFraction: 0.5 })
  assertCorners(half.primitives[0], [[-1.2, 0.05], [1.2, 0.05], [1.2, 0.02], [-1.2, 0.02]], 'closed leaf')
  assert.deepEqual(draw({ width: 2.4, operation: 'rollUp' }).primitives, up.primitives)
  assert.deepEqual(draw({ width: 2.4, operation: 'rollUp', openFraction: 0.5 }).primitives, half.primitives)
  const gate = { kind: 'gate', width: 2.4, operation: 'rollUp', wall: { height: 1 } }
  assert.deepEqual(parts(draw(gate)), ['doorAbove'], 'a gate in a 1.0 m wall, raised')
  const shut = parts(draw({ ...gate, openFraction: 0 }))
  assert.ok(shut.includes('leaf') && !shut.includes('doorAbove'), 'the same gate shut: its railings across the gap')
  for (const f of [0, 0.3, 1]) assert.deepEqual(parts(draw({ width: 2.4, operation: 'verticalSliding', sillHeight: 1.5, height: 1, openFraction: f })), ['sill', 'sill', 'doorAbove'], `high-level at ${f}`)
  for (const d of [up, half]) assertFlagged(d, [], 'flags')
  const thin = draw({ width: 2.4, operation: 'verticalSliding', wall: { leftWidth: 0.01, rightWidth: 0.01 } })
  assertSegments(segmentsOf(thin.primitives), [[[-1.2, 0], [1.2, 0]]], 'thin wall: the middle')
  const sills = draw({ width: 2.4, operation: 'verticalSliding', wall: { leftWidth: 0.01, rightWidth: 0.01 }, sillHeight: 0.8, height: 1.2 })
  assertSegments(segmentsOf(sills.primitives), [[[-1.2, 0.01], [1.2, 0.01]], [[-1.2, -0.01], [1.2, -0.01]]], 'sills keep first')
  assert.deepEqual(parts(sills), ['sill', 'sill'])
})

test('revolving door 2.0 of four wings in a 0.3 m wall; the same with leaves absent; and 0.06 wide', () => {
  const d = draw({ width: 2, operation: 'revolving', leaves: 4, wall: { leftWidth: 0.15, rightWidth: 0.15 } })
  const k = 0.692965
  const drum = byPart(d.primitives, 'drum')
  assertArc(drum[0], { center: [0, 0], radius: 0.98, from: [k, -k], to: [k, k] }, 'drum +x')
  assertArc(drum[1], { center: [0, 0], radius: 0.98, from: [-k, k], to: [-k, -k] }, 'drum −x')
  assertSegments(segmentsOf(byPart(d.primitives, 'wing')), [[[0, 0], [k, k]], [[0, 0], [-k, k]], [[0, 0], [-k, -k]], [[0, 0], [k, -k]]], 'wings')
  assertFlagged(d, d.primitives, 'flags')
  assert.deepEqual(draw({ width: 2, operation: 'revolving', wall: { leftWidth: 0.15, rightWidth: 0.15 } }).primitives, d.primitives)
  const small = draw({ width: 0.06, operation: 'revolving', wall: { leftWidth: 0.15, rightWidth: 0.15 } })
  const j = 0.010607
  assertArc(byPart(small.primitives, 'drum')[0], { center: [0, 0], radius: 0.015, from: [j, -j], to: [j, j] }, 'small drum')
  assertSegments(segmentsOf(byPart(small.primitives, 'wing')), [[[0, 0], [j, j]], [[0, 0], [-j, j]], [[0, 0], [-j, -j]], [[0, 0], [j, -j]]], 'small wings')
  assertFlagged(small, [], 'small flags')
})

test('an operation not among the kind\'s own: closed leaves, no arc, no arrow, noted', () => {
  const d = draw({ operation: 'trapdoor' })
  assertCorners(d.primitives[0], [[-0.4, 0.05], [0.4, 0.05], [0.4, 0.02], [-0.4, 0.02]], 'leaf')
  assertFillOnly(d.primitives[0], 'leaf')
  assert.equal(d.primitives.length, 1)
  assert.deepEqual(codes(d), ['unknown-operation'])
  assertFlagged(d, [], 'flags')
  assert.deepEqual(draw({ operation: 'fixed' }).primitives, d.primitives)
  assert.deepEqual(codes(draw({ operation: 'fixed' })), ['unknown-operation'])
  const w = draw({ kind: 'window', width: 1.2, leaves: 2, operation: 'swing' })
  assert.deepEqual(w.primitives, draw({ kind: 'window', width: 1.2, leaves: 2 }).primitives)
  assert.deepEqual(codes(w), ['unknown-operation'])
})

test('gate 0.9 of railings in a 0.05 m wall: an unfilled leaf with 8 ticks, all at the interior width', () => {
  const d = draw({ kind: 'gate', width: 0.9, leafConstruction: 'open', wall: { leftWidth: 0.025, rightWidth: 0.025 } })
  const leaf = byPart(d.primitives, 'leaf')
  assertCorners(leaf[0], [[-0.45, 0.025], [-0.45, 0.925], [-0.42, 0.925], [-0.42, 0.025]], 'outline')
  assert.equal(leaf.length, 9)
  for (const p of leaf) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.004, dash: 'solid' })
  assert.equal(fillOf(leaf[0]), undefined)
  assertFlagged(d, d.primitives, 'flags')
  assert.deepEqual(draw({ kind: 'gate', width: 0.9, wall: { leftWidth: 0.025, rightWidth: 0.025 } }).primitives, d.primitives, 'a gate is railings by default')
})

test('doorway 0.9 with wall above: dashed heads 0.02 inside the faces; none without; one on the middle of a thin or zero wall; sills keep first', () => {
  const heads: SegSpec[] = [[[-0.45, 0.03], [0.45, 0.03]], [[-0.45, -0.03], [0.45, -0.03]]]
  const d = draw({ kind: 'doorway', width: 0.9, height: 2, wall: { height: 2.5 } })
  assertSegments(segmentsOf(d.primitives), heads, 'heads')
  for (const p of d.primitives) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.01, dash: 'dashed' })
  assert.deepEqual(parts(d), ['head', 'head'])
  assertFlagged(d, [], 'flags')
  const none = draw({ kind: 'doorway', width: 0.9, height: 2, wall: { height: 2 } })
  assert.deepEqual(none.primitives, [])
  assert.deepEqual(codes(none), [])
  assertSegments(segmentsOf(draw({ kind: 'doorway', width: 0.9, height: 2.4, wall: { height: 2.7 } }).primitives), heads, 'height 2.4 in a 2.7 m wall')
  const thin = { kind: 'doorway', width: 0.9, height: 2, wall: { height: 2.5, leftWidth: 0.01, rightWidth: 0.01 } }
  assertSegments(segmentsOf(draw(thin).primitives), [[[-0.45, 0], [0.45, 0]]], 'thin')
  assertSegments(segmentsOf(draw({ ...thin, wall: { height: 2.5, leftWidth: 0, rightWidth: 0 } }).primitives), [[[-0.45, 0], [0.45, 0]]], 'zero')
  const sills = draw({ ...thin, sillHeight: 0.8, height: 1.2 })
  assertSegments(segmentsOf(sills.primitives), [[[-0.45, 0.01], [0.45, 0.01]], [[-0.45, -0.01], [0.45, -0.01]]], 'sills, no head')
  assert.deepEqual(parts(sills), ['sill', 'sill'])
})

test('fixed window 1.2 of two panes, with sills: upright lines, glass 0.02 from the sills; a jamb not drawn gives back the outer line', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 2 })
  const uprights = across([-0.555, -0.02, 0.02, 0.555], -0.05, 0.05)
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), uprights, 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, [[-0.555, -0.02], [0.02, 0.555]]), ...along(-0.01, [[-0.555, -0.02], [0.02, 0.555]])], 'glass')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), along(0.05, [[-0.6, 0.6]]).concat(along(-0.05, [[-0.6, 0.6]])), 'sills')
  assertFlagged(d, [], 'flags')
  const open = draw({ kind: 'window', width: 1.2, leaves: 2, jambs: { start: false } })
  assertSegments(segmentsOf(byPart(open.primitives, 'frame')), [...uprights, ...across([-0.595], -0.05, 0.05)], 'uprights with the jamb gone')
  assert.deepEqual(byPart(open.primitives, 'glass', 'sill'), byPart(d.primitives, 'glass', 'sill'))
})

test('the same window in a wall all on its left', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.3, rightWidth: 0 } })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.02, 0.02, 0.555], 0, 0.3), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.28, [[-0.555, -0.02], [0.02, 0.555]]), ...along(0.24, [[-0.555, -0.02], [0.02, 0.555]])], 'glass')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.3, [[-0.6, 0.6]]), ...along(0, [[-0.6, 0.6]])], 'sills')
  assertFlagged(d, [], 'flags')
})

test('side-hung window 1.2 of two panes swinging right: panes hinged on their upright lines, seven marks', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 2, operation: 'sideHung', swingSide: 'right' })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.02, 0.02, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.6, 0.6]]), ...along(-0.05, [[-0.6, 0.6]])], 'sills')
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [
    [[-0.555, -0.05], [-0.555, -0.55]], [[-0.555, -0.55], [-0.505, -0.55]], [[-0.505, -0.55], [-0.505, -0.015]], [[-0.505, -0.015], [-0.555, -0.015]],
    [[0.555, -0.05], [0.555, -0.55]], [[0.555, -0.55], [0.505, -0.55]], [[0.505, -0.55], [0.505, -0.015]], [[0.505, -0.015], [0.555, -0.015]]
  ], 'panes')
  for (const p of byPart(d.primitives, 'pane')) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.01, dash: 'solid' })
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.555, -0.015], radius: 0.535, from: [-0.02, -0.015], to: [-0.555, -0.55] }, 'arc 0')
  assertArc(arcs[1], { center: [0.555, -0.015], radius: 0.535, from: [0.02, -0.015], to: [0.555, -0.55] }, 'arc 1')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  // Seven marks: two sills, three uprights (the middle one's two lines one
  // mark), two panes each with its arc.
  const byMark = new Map<number, PartName[]>()
  for (const p of d.primitives) byMark.set(p.mark, [...(byMark.get(p.mark) ?? []), p.part])
  assert.equal(byMark.size, 7)
  const groups = [...byMark.values()].map(ps => [...new Set(ps)].sort().join('+') + ':' + ps.length).sort()
  assert.deepEqual(groups, ['frame:1', 'frame:1', 'frame:2', 'pane+swing:5', 'pane+swing:5', 'sill:1', 'sill:1'])
  const outside = byPart(d.primitives, 'pane', 'swing').filter(p => p.kind === 'arc' || segmentsOf([p]).some(q => Math.min(q.a.y, q.b.y) < -0.05 - 1e-9))
  assertFlagged(d, outside, 'flags: the panes where they leave the gap, and the arcs')
})

test('doorway 0.9 with a sill at 0.8 and height 1.2 (a window with no panes): sills and heads', () => {
  const d = draw({ kind: 'doorway', width: 0.9, sillHeight: 0.8, height: 1.2 })
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [[[-0.45, 0.05], [0.45, 0.05]], [[-0.45, -0.05], [0.45, -0.05]]], 'sills')
  for (const p of byPart(d.primitives, 'sill')) assert.equal((strokeOf(p) as { dash: string }).dash, 'solid')
  assertSegments(segmentsOf(byPart(d.primitives, 'head')), [[[-0.45, 0.03], [0.45, 0.03]], [[-0.45, -0.03], [0.45, -0.03]]], 'heads')
  assertFlagged(d, [], 'flags')
})

test('pocket door 1.6 of four leaves opening right: two tracks from the right face, both groups in their pockets', () => {
  const d = draw({ operation: 'pocket', width: 1.6, leaves: 4, swingSide: 'right' })
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [
    [[-1.2, -0.01], [-0.8, -0.01]], [[-1.2, 0.02], [-0.8, 0.02]], [[-1.2, -0.01], [-1.2, 0.02]], [[-1.2, 0.02], [-1.2, 0.05]],
    [[1.2, -0.01], [0.8, -0.01]], [[1.2, 0.02], [0.8, 0.02]], [[1.2, -0.01], [1.2, 0.02]], [[1.2, 0.02], [1.2, 0.05]]
  ], 'in-wall edges')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')).filter(s => s.a.y === s.b.y), [
    [[-0.75, 0.005], [-0.45, 0.005]], [[-0.75, 0.035], [-0.05, 0.035]], [[0.75, 0.005], [0.45, 0.005]], [[0.75, 0.035], [0.05, 0.035]]
  ], 'arrow shafts')
  assertFlagged(d, inWall, 'flags')
})

test('pocket door 1.2 of three leaves: two at the start jamb on two tracks, one at the end', () => {
  const d = draw({ operation: 'pocket', width: 1.2, leaves: 3 })
  assertSegments(segmentsOf(byPart(d.primitives, 'leafInWall')), [
    [[-1, 0.02], [-0.6, 0.02]], [[-1, -0.01], [-0.6, -0.01]], [[-1, 0.02], [-1, 0.05]], [[-1, -0.01], [-1, 0.02]],
    [[0.6, 0.02], [1, 0.02]], [[1, 0.02], [1, 0.05]]
  ], 'in-wall edges')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')).filter(s => s.a.y === s.b.y), [
    [[-0.55, 0.035], [-0.25, 0.035]], [[-0.55, 0.005], [0.15, 0.005]], [[0.55, 0.035], [0.25, 0.035]]
  ], 'arrow shafts')
  assertFlagged(d, byPart(d.primitives, 'leafInWall'), 'flags')
})

test('fixed window 1.2 in a 0.02 m wall: no glass, the outer uprights as ticks; without a sill, no sills; in a zero wall, the ticks only', () => {
  const thin = { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.01, rightWidth: 0.01 } }
  const d = draw(thin)
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), [...across([-0.555, 0.555], -0.02, 0.02), ...across([-0.02, 0.02], -0.01, 0.01)], 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.01, [[-0.6, 0.6]]), ...along(-0.01, [[-0.6, 0.6]])], 'sills')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  assertFlagged(d, [], 'flags')
  assert.deepEqual(byPart(draw({ ...thin, sillHeight: 0 }).primitives, 'sill'), [])
  assertSegments(segmentsOf(byPart(draw({ ...thin, sillHeight: 0 }).primitives, 'frame')), [...across([-0.555, 0.555], -0.02, 0.02), ...across([-0.02, 0.02], -0.01, 0.01)], 'uprights without sills')
  const zero = draw({ ...thin, wall: { leftWidth: 0, rightWidth: 0 } })
  assertSegments(segmentsOf(zero.primitives), across([-0.555, 0.555], -0.02, 0.02), 'ticks only')
})

test('a swing door placed by its caller: wall running north, centre (1, 1); the gap centroid would put it 0.15 m west', () => {
  const d = draw({ wall: { leftWidth: 0.3, rightWidth: 0 } })
  const placement = { origin: { x: 1, y: 1 }, rotation: 0 - 90, mirror: false }
  const leaf = d.primitives[0]
  assert.ok(leaf.kind === 'polyline')
  const placed = leaf.points.map(q => placePoint(placement, q))
  for (const [x, y] of [[0.7, 0.6], [-0.1, 0.6], [-0.1, 0.63], [0.7, 0.63]]) assert.ok(placed.some(q => samePoint(q, { x, y })), `corner (${x}, ${y})`)
  const arc = d.primitives[1]
  assert.ok(arc.kind === 'arc')
  const ends = [arc.start, arc.start + arc.sweep].map(a => placePoint(placement, { x: arc.center.x + arc.radius * Math.cos(a), y: arc.center.y + arc.radius * Math.sin(a) }))
  assert.ok(samePoint(placePoint(placement, arc.center), { x: 0.7, y: 0.6 }))
  assert.ok(samePoint(ends[0], { x: 0.7, y: 1.4 }) && samePoint(ends[1], { x: -0.1, y: 0.6 }), 'arc ends')
  const atCentroid = placePoint({ ...placement, origin: { x: 0.85, y: 1 } }, { x: -0.4, y: 0.3 })
  assert.ok(samePoint(atCentroid, { x: 0.55, y: 0.6 }), 'pivot 0.15 m west')
  assertFlagged(d, d.primitives, 'flags')
})

test('sliding window 1.2 of two panes half open: rectangles on 0.025 m tracks, shared edge drawn once, sills', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 2, operation: 'sliding', openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [
    [[-0.2775, 0.01], [0.2775, 0.01]], [[0.2775, 0.01], [0.2775, 0.035]], [[0.2775, 0.035], [-0.2775, 0.035]], [[-0.2775, 0.035], [-0.2775, 0.01]],
    [[-0.555, -0.015], [0, -0.015]], [[0, -0.015], [0, 0.01]], [[-0.2775, 0.01], [-0.555, 0.01]]
  ], 'panes')
  for (const p of byPart(d.primitives, 'pane')) assert.equal(fillOf(p), undefined)
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.3275, 0.0225], [0.505, 0.0225]], [[0.505, 0.0225], [0.48, 0.035]], [[0.505, 0.0225], [0.48, 0.01]]], 'arrow')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.6, 0.6]]), ...along(-0.05, [[-0.6, 0.6]])], 'sills')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  assertFlagged(d, [], 'flags')
})

test('sliding window 1.2 of three panes half open: tracks 0.02 deep, single lines, arrows beside', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 3, operation: 'sliding', openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'pane')), [[[-0.555, -0.015], [-0.185, -0.015]], [[-0.37, 0.005], [0, 0.005]], [[-0.185, 0.025], [0.185, 0.025]]], 'panes')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [
    [[0.05, 0.01], [0.135, 0.01]], [[0.135, 0.01], [0.125, 0.015]], [[0.135, 0.01], [0.125, 0.005]],
    [[0.235, 0.03], [0.505, 0.03]], [[0.505, 0.03], [0.495, 0.035]], [[0.505, 0.03], [0.495, 0.025]]
  ], 'arrows')
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, 0.555], -0.05, 0.05), 'uprights')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.6, 0.6]]), ...along(-0.05, [[-0.6, 0.6]])], 'sills')
  assertFlagged(d, [], 'flags')
})

test('sliding window 1.2 of four panes half open in a 0.1 m wall: tracks would be under 0.02, so the closed look', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 4, operation: 'sliding', openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, -0.3075, -0.2675, -0.02, 0.02, 0.2675, 0.3075, 0.555], -0.05, 0.05), 'uprights')
  const spans: Array<[number, number]> = [[-0.555, -0.3075], [-0.2675, -0.02], [0.02, 0.2675], [0.3075, 0.555]]
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, spans), ...along(-0.01, spans)], 'glass')
  assert.deepEqual(byPart(d.primitives, 'slideArrow', 'pane'), [])
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.6, 0.6]]), ...along(-0.05, [[-0.6, 0.6]])], 'sills')
  assertFlagged(d, [], 'flags')
})

test('double-acting door 0.8 of two leaves in a wall all on its left: each mark an arc about its hinge jamb on the far face', () => {
  const d = draw({ operation: 'doubleActing', leaves: 2, wall: { leftWidth: 0.3, rightWidth: 0 } })
  const leaves = byPart(d.primitives, 'leaf')
  assertCorners(leaves[0], [[-0.4, 0.3], [-0.4, 0.7], [-0.37, 0.7], [-0.37, 0.3]], 'start leaf')
  assertCorners(leaves[1], [[0.4, 0.3], [0.4, 0.7], [0.37, 0.7], [0.37, 0.3]], 'end leaf')
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.4, 0.3], radius: 0.4, from: [0, 0.3], to: [-0.4, 0.7] }, 'swing 0')
  assertArc(arcs[1], { center: [0.4, 0.3], radius: 0.4, from: [0, 0.3], to: [0.4, 0.7] }, 'swing 1')
  const other = byPart(d.primitives, 'swingOther')
  assertArc(other[0], { center: [-0.4, 0], radius: 0.4, from: [0, 0], to: [-0.05359, -0.2] }, 'other 0')
  assertArc(other[1], { center: [0.4, 0], radius: 0.4, from: [0, 0], to: [0.05359, -0.2] }, 'other 1')
  for (const o of other) assert.ok(o.kind === 'arc' && Math.abs(Math.abs(o.sweep) * o.radius - 0.20944) < 1e-5, '30°, 0.209 m')
  assert.deepEqual(marks(d), [0, 0, 0, 1, 1, 1])
  assertFlagged(d, d.primitives, 'flags')
})

test('fixed window 0.2 of four panes: narrow uprights are one line each, the outer two left to the jambs; at 0.08, no upright lines', () => {
  const d = draw({ kind: 'window', width: 0.2, leaves: 4 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.044444, 0, 0.044444], -0.05, 0.05), 'uprights')
  const spans: Array<[number, number]> = [[-0.1, -0.044444], [-0.044444, 0], [0, 0.044444], [0.044444, 0.1]]
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(0.03, spans), ...along(-0.01, spans)], 'glass')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.1, 0.1]]), ...along(-0.05, [[-0.1, 0.1]])], 'sills')
  assertFlagged(d, [], 'flags')
  const tiny = draw({ kind: 'window', width: 0.08, leaves: 4 })
  assert.deepEqual(byPart(tiny.primitives, 'frame'), [])
  assertSegments(segmentsOf(byPart(tiny.primitives, 'glass')), [...along(0.03, [[-0.04, 0.04]]), ...along(-0.01, [[-0.04, 0.04]])], 'glass jamb to jamb')
})

test('pocket door 0.8 half open with no fill: stroked in the gap, dashed over the wall fill', () => {
  const d = draw({ operation: 'pocket', openFraction: 0.5 }, { fill: null })
  const gapParts = byPart(d.primitives, 'leaf')
  assertSegments(segmentsOf(gapParts), [[[-0.4, 0.02], [0, 0.02]], [[-0.4, 0.05], [0, 0.05]], [[0, 0.02], [0, 0.05]]], 'in the gap')
  for (const p of gapParts) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.01, dash: 'solid' })
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [[[-0.8, 0.02], [-0.4, 0.02]], [[-0.8, 0.02], [-0.8, 0.05]]], 'in the wall')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.05, 0.035], [0.35, 0.035]], [[0.35, 0.035], [0.32, 0.05]], [[0.35, 0.035], [0.32, 0.02]]], 'arrow')
  assertFlagged(d, inWall, 'flags: the two dashed edges')
})

test('sliding window 1.2 of one pane half open: dashed behind its upright, painted over the wall fill beyond the jamb', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 1, operation: 'sliding', openFraction: 0.5 })
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, 0.555], -0.05, 0.05), 'uprights')
  const panes = byPart(d.primitives, 'pane')
  const solid = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'solid')
  const dashed = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'dashed')
  assertSegments(segmentsOf(solid), [[[-0.555, -0.015], [0, -0.015]], [[-0.555, 0.035], [0, 0.035]], [[0, -0.015], [0, 0.035]]], 'solid')
  assertSegments(segmentsOf(dashed), [[[-0.6, -0.015], [-0.555, -0.015]], [[-0.6, 0.035], [-0.555, 0.035]]], 'dashed behind the upright')
  for (const p of dashed) assert.equal((strokeOf(p) as { color: string }).color, BLACK)
  const inWall = byPart(d.primitives, 'paneInWall')
  assertSegments(segmentsOf(inWall), [[[-1.11, -0.015], [-0.6, -0.015]], [[-1.11, 0.035], [-0.6, 0.035]], [[-1.11, -0.015], [-1.11, 0.035]]], 'over the wall fill')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.05, 0.01], [0.505, 0.01]], [[0.505, 0.01], [0.455, 0.035]], [[0.505, 0.01], [0.455, -0.015]]], 'arrow')
  assertSegments(segmentsOf(byPart(d.primitives, 'sill')), [...along(0.05, [[-0.6, 0.6]]), ...along(-0.05, [[-0.6, 0.6]])], 'sills')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  assertFlagged(d, inWall, 'flags: the three in-wall edges')
})

test('sliding window 1.2 of one pane a quarter open: its arrow wholly over the wall fill, solid, in the background colour', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 1, operation: 'sliding', openFraction: 0.25 })
  const panes = byPart(d.primitives, 'pane')
  const solid = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'solid')
  const dashed = panes.filter(p => (strokeOf(p) as { dash: string }).dash === 'dashed')
  assertSegments(segmentsOf(solid), [[[-0.555, -0.015], [0.2775, -0.015]], [[-0.555, 0.035], [0.2775, 0.035]], [[0.2775, -0.015], [0.2775, 0.035]]], 'solid')
  assertSegments(segmentsOf(dashed), [[[-0.6, -0.015], [-0.555, -0.015]], [[-0.6, 0.035], [-0.555, 0.035]]], 'dashed behind the upright')
  const inWall = byPart(d.primitives, 'paneInWall')
  assertSegments(segmentsOf(inWall), [[[-0.8325, -0.015], [-0.6, -0.015]], [[-0.8325, 0.035], [-0.6, 0.035]], [[-0.8325, -0.015], [-0.8325, 0.035]]], 'pane over the wall fill')
  const arrow = byPart(d.primitives, 'slideArrowInWall')
  assertSegments(segmentsOf(arrow), [[[-0.8825, 0.01], [-1.615, 0.01]], [[-1.615, 0.01], [-1.565, 0.035]], [[-1.615, 0.01], [-1.565, -0.015]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.004, dash: 'solid' })
  assert.deepEqual(byPart(d.primitives, 'slideArrow'), [])
  for (const p of byPart(draw({ kind: 'window', width: 1.2, leaves: 1, operation: 'sliding', openFraction: 0.25 }, { background: null }).primitives, 'slideArrowInWall')) {
    assert.equal((strokeOf(p) as { color: string }).color, BLACK)
  }
  assertFlagged(d, [...inWall, ...arrow], 'flags: the in-wall edges and the arrow')
})

test('swing door 0.8 set in 0.02 from its face in a 0.2 m wall: from the swing face, from the other face, and swinging the other way', () => {
  const wall = { leftWidth: 0.1, rightWidth: 0.1 }
  // From the left face, swinging left: the leaf's near face 0.02 inside it.
  const a = draw({ inset: 0.02, wall })
  assertCorners(byPart(a.primitives, 'leaf')[0], [[-0.4, 0.08], [-0.4, 0.88], [-0.37, 0.88], [-0.37, 0.08]], 'from the swing face')
  assertArc(byPart(a.primitives, 'swing')[0], { center: [-0.4, 0.08], radius: 0.8, from: [0.4, 0.08], to: [-0.4, 0.88] }, 'from the swing face')
  assertCorners(byPart(draw({ inset: 0.02, wall, openAngle: 0 }).primitives, 'leaf')[0], [[-0.4, 0.08], [0.4, 0.08], [0.4, 0.05], [-0.4, 0.05]], 'closed')
  // From the right face, swinging left: the leaf's far face 0.02 inside the
  // right face, so it swings from 0.2 − 0.02 − 0.03 = 0.15 below the left.
  const b = draw({ inset: 0.02, insetFace: 'right', wall })
  assertCorners(byPart(b.primitives, 'leaf')[0], [[-0.4, -0.05], [-0.4, 0.75], [-0.37, 0.75], [-0.37, -0.05]], 'from the other face')
  assertArc(byPart(b.primitives, 'swing')[0], { center: [-0.4, -0.05], radius: 0.8, from: [0.4, -0.05], to: [-0.4, 0.75] }, 'from the other face')
  assertCorners(byPart(draw({ inset: 0.02, insetFace: 'right', wall, openAngle: 0 }).primitives, 'leaf')[0], [[-0.4, -0.05], [0.4, -0.05], [0.4, -0.08], [-0.4, -0.08]], 'closed')
  // From the right face, swinging right.
  const c = draw({ inset: 0.02, insetFace: 'right', swingSide: 'right', wall })
  assertCorners(byPart(c.primitives, 'leaf')[0], [[-0.4, -0.08], [-0.4, -0.88], [-0.37, -0.88], [-0.37, -0.08]], 'swinging right')
  assertArc(byPart(c.primitives, 'swing')[0], { center: [-0.4, -0.08], radius: 0.8, from: [0.4, -0.08], to: [-0.4, -0.88] }, 'swinging right')
  for (const d of [a, b, c]) assert.deepEqual(codes(d), [])
})

test('fixed window 1.2 set in 0.05 from the right face of a 0.3 m wall: its glass either side of 0.1 to the right of the reference line', () => {
  const d = draw({ kind: 'window', width: 1.2, leaves: 1, inset: 0.05, insetFace: 'right', wall: { leftWidth: 0.15, rightWidth: 0.15 } })
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [...along(-0.08, [[-0.555, 0.555]]), ...along(-0.12, [[-0.555, 0.555]])], 'glass')
  assertSegments(segmentsOf(byPart(d.primitives, 'frame')), across([-0.555, 0.555], -0.15, 0.15), 'uprights')
  assert.deepEqual(codes(d), [])
})

test('narrow casement and pivot windows barely open: panes sharing an upright line never draw it twice', () => {
  const cases: Array<{ width: number, leaves: number }> = [{ width: 0.2, leaves: 4 }, { width: 0.05, leaves: 7 }]
  for (const operation of ['pivot', 'sideHung'] as const) {
    for (const { width, leaves } of cases) {
      for (const openFraction of [1e-4, 0.001, 0.002, 0.005, 0.01, 0.02]) {
        const d = draw({ kind: 'window', operation, width, leaves, openFraction })
        assert.deepEqual(coincidences(d.primitives, { W: width / 2, L: 0.05, R: 0.05 }), [], `${operation} ${width} × ${leaves} at ${openFraction}`)
      }
    }
  }
})

test('pivot and side-hung windows turned less than 1e-4 rad draw no swing arc, as doors do', () => {
  for (const operation of ['pivot', 'sideHung'] as const) {
    // 6e-5 × 90° is 9.4e-5 rad; 7e-5 × 90° is 1.1e-4 rad.
    assert.deepEqual(byPart(draw({ kind: 'window', operation, width: 1.2, openFraction: 6e-5 }).primitives, 'swing'), [], `${operation} below`)
    assert.ok(byPart(draw({ kind: 'window', operation, width: 1.2, openFraction: 7e-5 }).primitives, 'swing').length > 0, `${operation} above`)
  }
})

test('closed glazed face-sliding door 0.8: the glass kept, the arrow beside it in the stroke colour, no two lines on one line', () => {
  const d = draw({ operation: 'slidingFace', glazed: true, openFraction: 0 })
  const leaf = byPart(d.primitives, 'leaf')[0]
  assertCorners(leaf, [[-0.4, 0.08], [0.4, 0.08], [0.4, 0.11], [-0.4, 0.11]], 'leaf')
  assert.deepEqual(strokeOf(leaf), { color: BLACK, width: 0.004, dash: 'solid' })
  assert.equal(fillOf(leaf), undefined)
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [[[-0.4, 0.095], [0.4, 0.095]]], 'glass')
  const arrow = byPart(d.primitives, 'slideArrow')
  assertSegments(segmentsOf(arrow), [[[0.35, 0.1025], [-0.35, 0.1025]], [[-0.35, 0.1025], [-0.335, 0.11]], [[-0.35, 0.1025], [-0.335, 0.095]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.004, dash: 'solid' })
  assertFlagged(d, [], 'flags')
  assert.deepEqual(coincidences(d.primitives, { W: 0.4, L: 0.05, R: 0.05 }), [])
})

test('swing door 1.2 of three leaves: two groups, one seam in the background colour; stroke colour with no fill; none with no background', () => {
  const d = draw({ width: 1.2, leaves: 3 })
  const leaves = byPart(d.primitives, 'leaf')
  assertCorners(leaves[0], [[-0.6, 0.05], [-0.6, 0.85], [-0.57, 0.85], [-0.57, 0.05]], 'group of two')
  assertCorners(leaves[1], [[0.6, 0.05], [0.6, 0.45], [0.57, 0.45], [0.57, 0.05]], 'group of one')
  for (const l of leaves) assertFillOnly(l, 'leaf')
  const seams = byPart(d.primitives, 'seam')
  assertSegments(segmentsOf(seams), [[[-0.6, 0.45], [-0.57, 0.45]]], 'seam')
  assert.deepEqual(strokeOf(seams[0]), { color: WHITE, width: 0.004, dash: 'solid' })
  assert.ok(d.primitives.indexOf(seams[0]) > d.primitives.indexOf(leaves[0]))
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.6, 0.05], radius: 0.8, from: [0.2, 0.05], to: [-0.6, 0.85] }, 'arc 0')
  assertArc(arcs[1], { center: [0.6, 0.05], radius: 0.4, from: [0.2, 0.05], to: [0.6, 0.45] }, 'arc 1')
  assertFlagged(d, [...leaves, seams[0], ...arcs], 'flags')
  assert.deepEqual(marks(d), [0, 0, 0, 1, 1])
  assert.deepEqual(strokeOf(byPart(draw({ width: 1.2, leaves: 3 }, { fill: null }).primitives, 'seam')[0]), { color: BLACK, width: 0.004, dash: 'solid' })
  assert.deepEqual(byPart(draw({ width: 1.2, leaves: 3 }, { background: null }).primitives, 'seam'), [])
})

test('double-acting door 0.05 wide: the far-face mark capped at 90°', () => {
  const d = draw({ operation: 'doubleActing', width: 0.05 })
  assertCorners(byPart(d.primitives, 'leaf')[0], [[-0.025, 0.05], [-0.025, 0.1], [0.005, 0.1], [0.005, 0.05]], 'leaf')
  assertArc(byPart(d.primitives, 'swing')[0], { center: [-0.025, 0.05], radius: 0.05, from: [0.025, 0.05], to: [-0.025, 0.1] }, 'swing')
  const other = byPart(d.primitives, 'swingOther')[0]
  assertArc(other, { center: [-0.025, -0.05], radius: 0.05, from: [0.025, -0.05], to: [-0.025, -0.1] }, 'other')
  assert.ok(other.kind === 'arc')
  assertClose(Math.abs(other.sweep) * other.radius, 0.0785398, '0.0785 m long')
  assertFlagged(d, d.primitives, 'flags')
})

test('pocket door 0.8 a quarter open: filled in the gap; dashed over the wall fill; its arrow wholly in the wall, solid, background colour', () => {
  const d = draw({ operation: 'pocket', openFraction: 0.25 })
  const leaf = byPart(d.primitives, 'leaf')[0]
  assertCorners(leaf, [[-0.4, 0.02], [0.2, 0.02], [0.2, 0.05], [-0.4, 0.05]], 'in the gap')
  assertFillOnly(leaf, 'in the gap')
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [[[-0.6, 0.02], [-0.4, 0.02]], [[-0.6, 0.02], [-0.6, 0.05]]], 'over the wall fill')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.01, dash: 'dashed' })
  const arrow = byPart(d.primitives, 'slideArrowInWall')
  assertSegments(segmentsOf(arrow), [[[-0.65, 0.035], [-1.15, 0.035]], [[-1.15, 0.035], [-1.12, 0.05]], [[-1.15, 0.035], [-1.12, 0.02]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: WHITE, width: 0.004, dash: 'solid' })
  assert.deepEqual(byPart(d.primitives, 'slideArrow'), [])
  for (const p of byPart(draw({ operation: 'pocket', openFraction: 0.25 }, { background: null }).primitives, 'slideArrowInWall')) assert.equal((strokeOf(p) as { color: string }).color, BLACK)
  assertFlagged(d, inWall, 'flags: the two in-wall edges')
})

test('pocket door 1.6 of four leaves a quarter open: the inner leaves\' arrows cross the jambs, cut there', () => {
  const d = draw({ operation: 'pocket', width: 1.6, leaves: 4, openFraction: 0.25 })
  const fills = byPart(d.primitives, 'leaf')
  assert.equal(fills.length, 4)
  assertCorners(fills[0], [[-0.8, 0.05], [-0.5, 0.05], [-0.5, 0.02], [-0.8, 0.02]], 'start group, front leaf, in the gap')
  assertCorners(fills[1], [[-0.6, 0.02], [-0.2, 0.02], [-0.2, -0.01], [-0.6, -0.01]], 'start group, back leaf')
  assertCorners(fills[2], [[0.8, 0.05], [0.5, 0.05], [0.5, 0.02], [0.8, 0.02]], 'end group, front leaf, in the gap')
  assertCorners(fills[3], [[0.6, 0.02], [0.2, 0.02], [0.2, -0.01], [0.6, -0.01]], 'end group, back leaf')
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [[[-0.9, 0.02], [-0.8, 0.02]], [[-0.9, 0.02], [-0.9, 0.05]], [[0.9, 0.02], [0.8, 0.02]], [[0.9, 0.02], [0.9, 0.05]]], 'in-wall edges')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[-0.65, 0.005], [-0.8, 0.005]], [[0.65, 0.005], [0.8, 0.005]]], 'shafts in the gap')
  for (const p of byPart(d.primitives, 'slideArrow')) assert.deepEqual(strokeOf(p), { color: BLACK, width: 0.004, dash: 'solid' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrowInWall')), [
    [[-0.95, 0.035], [-1.15, 0.035]], [[-1.15, 0.035], [-1.12, 0.05]], [[-1.15, 0.035], [-1.12, 0.02]],
    [[-0.8, 0.005], [-1.15, 0.005]], [[-1.15, 0.005], [-1.12, 0.02]], [[-1.15, 0.005], [-1.12, -0.01]],
    [[0.95, 0.035], [1.15, 0.035]], [[1.15, 0.035], [1.12, 0.05]], [[1.15, 0.035], [1.12, 0.02]],
    [[0.8, 0.005], [1.15, 0.005]], [[1.15, 0.005], [1.12, 0.02]], [[1.15, 0.005], [1.12, -0.01]]
  ], 'over the wall fill')
  assertFlagged(d, inWall, 'flags: the four in-wall edges')
  // Each leaf one mark with its arrow: the front leaves' in-wall edges and
  // three arrow strokes, the back leaves' one stroke in the gap and three in the wall.
  assert.deepEqual(marks(d), [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3])
})

test('notes: an unknown kind is drawn as a doorway; a kind not a string, a missing wall or a zero width draws nothing', () => {
  const d = draw({ kind: 'hatch', width: 0.9, height: 2, wall: { height: 2.5 }, operation: 'swing', leaves: 3 })
  assert.deepEqual(codes(d), ['unknown-kind'])
  assert.deepEqual(d.primitives, draw({ kind: 'doorway', width: 0.9, height: 2, wall: { height: 2.5 } }).primitives)
  for (const bad of [{ kind: 3 }, { width: 0 }, { cutHeight: Number.NaN }, { sillHeight: -0.1 }, { wall: { height: 0 } }]) {
    const e = drawOfpOpening({ kind: 'door', width: 0.8, wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 }, sillHeight: 0, cutHeight: 1.2, ...bad } as OfpOpeningInput)
    assert.deepEqual(e.primitives, [])
    assert.deepEqual(codes(e), ['invalid-value'], JSON.stringify(bad))
  }
  assert.deepEqual(codes(drawOfpOpening({ kind: 'door', width: 0.8, sillHeight: 0, cutHeight: 1.2 } as never)), ['invalid-value'])
  assert.deepEqual(codes(drawOfpOpening(undefined as never)), ['invalid-value'])
})

test('notes: optional values that cannot be used take OpenFloorPlan\'s defaults, noted; a door is never asked to repeat them', () => {
  assert.deepEqual(codes(draw({ openAngle: 400 })), ['invalid-value', 'swing-clamped'])
  assert.deepEqual(draw({ openAngle: 400 }).primitives, draw({ openAngle: 360 }).primitives)
  assert.deepEqual(codes(draw({ swingSide: 'up', leaves: 2.5 })), ['invalid-value', 'unknown-value'])
  assert.deepEqual(codes(draw({ operation: 'pocket', openFraction: -1 })), ['invalid-value'])
  assert.deepEqual(codes(draw({ inset: Number.NaN, insetFace: 'middle', glazed: 'yes' as never })), ['invalid-value', 'unknown-value', 'unknown-value'])
  assert.deepEqual(codes(draw({ leaves: 5000, width: 2 })), ['count-capped'])
})
