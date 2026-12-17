// The generic layer's settings beyond SimpleDraw's, each on its own. Doors are
// set up as OpenFloorPlan draws them by default: hinged at the start jamb and
// opening to the left (SimpleDraw's hinge 'right', opening 'outward'), walls
// 0.05 m either side of the reference line, the wall's swing limit, the dashed
// pocket leaf, rising doors drawn by the cut plane, no overhead tracks.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawDoor } from '../../src/index.ts'
import type { DoorParams, Primitive, SymbolDrawing, SymbolPaint } from '../../src/index.ts'
import {
  assertArc, assertClose, assertCorners, assertSegments, beyond, byPart, flagged, noSafetyNet, segmentsOf
} from '../lib/check.ts'

const OFP_LOOK: DoorParams = {
  width: 0.8, insideWidth: 0.05, outsideWidth: 0.05, kind: 'hinged', leaves: 1, percentOpen: 50,
  offset: 0, hinge: 'right', opening: 'outward', arrows: true,
  pocketLeaf: 'dashed', verticalLeaf: 'belowCut', overheadTracks: false, swingLimit: 'wall'
}

function door (settings: Partial<DoorParams>, paint?: SymbolPaint): SymbolDrawing {
  return noSafetyNet(drawDoor({ ...OFP_LOOK, ...settings }, paint))
}

const strokeOf = (p: Primitive): unknown => p.kind === 'text' ? undefined : p.stroke
const codes = (d: SymbolDrawing): string[] => d.notes.map(n => n.code)

// Leaf groups and stack depth

test('three swing leaves hang in two groups, the larger at the hinge jamb, with a seam at the join', () => {
  const d = door({ width: 1.2, leaves: 3 })
  const leaves = byPart(d.primitives, 'leaf')
  assert.equal(leaves.length, 2)
  assertCorners(leaves[0], [[-0.6, 0.05], [-0.6, 0.85], [-0.57, 0.85], [-0.57, 0.05]], 'first group')
  assertCorners(leaves[1], [[0.6, 0.05], [0.6, 0.45], [0.57, 0.45], [0.57, 0.05]], 'second group')
  const seams = byPart(d.primitives, 'seam')
  assertSegments(segmentsOf(seams), [[[-0.6, 0.45], [-0.57, 0.45]]], 'seam')
  assert.deepEqual(strokeOf(seams[0]), { color: '#ffffff', width: 0.004, dash: 'solid' })
  assert.ok(d.primitives.indexOf(seams[0]) > d.primitives.indexOf(leaves[0]), 'the seam is drawn after its leaf')
  const arcs = byPart(d.primitives, 'swing')
  assertArc(arcs[0], { center: [-0.6, 0.05], radius: 0.8, from: [0.2, 0.05], to: [-0.6, 0.85] }, 'first arc')
  assertArc(arcs[1], { center: [0.6, 0.05], radius: 0.4, from: [0.2, 0.05], to: [0.6, 0.45] }, 'second arc')
  assert.deepEqual(d.primitives.map(p => p.mark), [0, 0, 0, 1, 1])
  assert.equal(flagged(d.primitives).length, 5)
  assert.deepEqual(strokeOf(byPart(door({ width: 1.2, leaves: 3 }, { fill: null }).primitives, 'seam')[0]), { color: '#000000', width: 0.004, dash: 'solid' })
  assert.deepEqual(byPart(door({ width: 1.2, leaves: 3 }, { background: null }).primitives, 'seam'), [])
})

test('four swing leaves: two groups of two, each with one seam', () => {
  const d = door({ width: 1.6, leaves: 4 })
  assert.equal(byPart(d.primitives, 'leaf').length, 2)
  assertSegments(segmentsOf(byPart(d.primitives, 'seam')), [[[-0.8, 0.45], [-0.77, 0.45]], [[0.8, 0.45], [0.77, 0.45]]], 'seams')
})

test('the stack depth is what is drawn: pocket and face-sliding leaves stack ⌈n/2⌉ deep, in-opening panels n deep', () => {
  // A pocket door's offset is clamped to the wall less its stack: 0.1 − 0.06.
  const pocket = door({ kind: 'pocket', width: 1.6, leaves: 4, opening: 'inward', hinge: 'left', offset: 0.5, percentOpen: 100 })
  const ys = segmentsOf(byPart(pocket.primitives, 'leafInWall')).flatMap(s => [s.a.y, s.b.y])
  assertClose(Math.min(...ys), -0.01, 'deepest track')
  const sliding = door({ kind: 'slidingInOpening', width: 1.2, leaves: 3, percentOpen: 0, offset: 0.5 }, { fill: null })
  const sy = segmentsOf(sliding.primitives).flatMap(s => [s.a.y, s.b.y])
  assertClose(Math.min(...sy), -0.05, 'three tracks from the right face')
  assertClose(Math.max(...sy), 0.04, 'offset clamped to 0.1 − 0.09')
})

test('a stack deeper than the wall is centred on the wall; a hinged leaf stays on its face', () => {
  const pocket = door({ kind: 'pocket', insideWidth: 0, outsideWidth: 0, leaves: 2, percentOpen: 0 })
  const fills = byPart(pocket.primitives, 'leaf')
  assertCorners(fills[0], [[-0.4, 0.015], [0, 0.015], [0, -0.015], [-0.4, -0.015]], 'centred in a zero wall')
  const hinged = door({ insideWidth: 0, outsideWidth: 0, percentOpen: 0 })
  assertCorners(byPart(hinged.primitives, 'leaf')[0], [[-0.4, 0], [0.4, 0], [0.4, -0.03], [-0.4, -0.03]], 'hinged from its face')
})

// Double-acting

test('a double-acting leaf has a dashed mark the other way, from where its arc leaves the wall, to 30°', () => {
  const d = door({ kind: 'doubleActing' })
  const other = byPart(d.primitives, 'swingOther')
  assert.equal(other.length, 1)
  assertArc(other[0], { center: [-0.4, 0.02], radius: 0.8, from: [0.396932, -0.05], to: [0.29282, -0.38] }, 'other way')
  assert.deepEqual(strokeOf(other[0]), { color: '#000000', width: 0.01, dash: 'dashed' })
  assert.deepEqual(d.primitives.map(p => p.mark), [0, 0, 0])
  assert.equal(flagged(d.primitives).length, 3)
})

test('in a thick wall the double-acting mark is an arc about the hinge jamb on the far face', () => {
  const d = door({ kind: 'doubleActing', leaves: 2, outsideWidth: 0.3, insideWidth: 0 })
  const other = byPart(d.primitives, 'swingOther')
  assertArc(other[0], { center: [-0.4, 0], radius: 0.4, from: [0, 0], to: [-0.05359, -0.2] }, 'start jamb')
  assertArc(other[1], { center: [0.4, 0], radius: 0.4, from: [0, 0], to: [0.05359, -0.2] }, 'end jamb')
  assert.deepEqual(d.primitives.map(p => p.mark), [0, 0, 0, 1, 1, 1])
})

test('a very short double-acting leaf: the mark is capped at 90°', () => {
  const d = door({ kind: 'doubleActing', width: 0.05 })
  assertArc(byPart(d.primitives, 'swingOther')[0], { center: [-0.025, -0.05], radius: 0.05, from: [0.025, -0.05], to: [-0.025, -0.1] }, 'capped')
})

test('in a wall thinner than the leaf the double-acting mark starts at the leaf\'s back surface', () => {
  const d = door({ kind: 'doubleActing', insideWidth: 0.01, outsideWidth: 0.01 })
  assertArc(byPart(d.primitives, 'swingOther')[0], { center: [-0.4, -0.02], radius: 0.8, from: [0.4, -0.02], to: [0.29282, -0.42] }, 'thin')
})

test('a closed double-acting door draws no swing mark either way', () => {
  const d = door({ kind: 'doubleActing', percentOpen: 0 })
  assert.deepEqual(byPart(d.primitives, 'swing', 'swingOther'), [])
})

// The wall's swing limit

test("the wall's swing limit holds a face-hung leaf at 180° and a set-back one at 90°, noted", () => {
  const flat = door({ outsideWidth: 0.3, insideWidth: 0, percentOpen: 200 })
  assertCorners(byPart(flat.primitives, 'leaf')[0], [[-0.4, 0.3], [-1.2, 0.3], [-1.2, 0.33], [-0.4, 0.33]], 'at 180°')
  assert.deepEqual(codes(flat), ['swing-clamped'])
  const setBack = door({ outsideWidth: 0.3, insideWidth: 0, opening: 'inward', hinge: 'left', offset: 0.27, percentOpen: 120 / 1.8 })
  assertCorners(byPart(setBack.primitives, 'leaf')[0], [[-0.4, 0.27], [-0.4, -0.53], [-0.37, -0.53], [-0.37, 0.27]], 'at 90°')
  assert.deepEqual(codes(setBack), ['swing-clamped'])
  assert.deepEqual(codes(door({ percentOpen: 100 })), [], 'exactly 180° is not clamped')
})

test("SimpleDraw's swing limit holds only a set-back leaf", () => {
  const d = door({ swingLimit: 'simpledraw', outsideWidth: 0.3, insideWidth: 0, percentOpen: 150 })
  const leaf = byPart(d.primitives, 'leaf')[0]
  assert.ok(leaf.kind === 'polyline')
  assertClose(leaf.points[1].y, 0.3 - 0.8 * Math.sin(Math.PI / 2), 'swung through the face to 270°')
})

// Leaf appearance

test('a glazed leaf: its outline and a glass line along its middle, both at the interior width', () => {
  const d = door({ planGlazing: true })
  const leaf = byPart(d.primitives, 'leaf')[0]
  assertCorners(leaf, [[-0.4, 0.05], [-0.4, 0.85], [-0.37, 0.85], [-0.37, 0.05]], 'outline')
  assert.ok(leaf.kind === 'polyline' && leaf.fill === undefined)
  assert.deepEqual(strokeOf(leaf), { color: '#000000', width: 0.004, dash: 'solid' })
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [[[-0.385, 0.05], [-0.385, 0.85]]], 'glass')
})

test('railings: an outline and one tick per 0.1 m across it, all at the interior width; open wins over glazed', () => {
  const d = door({ width: 0.9, outsideWidth: 0.025, insideWidth: 0.025, leafConstruction: 'open', planGlazing: true })
  const parts = byPart(d.primitives, 'leaf')
  assert.equal(parts.length, 9)
  assertCorners(parts[0], [[-0.45, 0.025], [-0.45, 0.925], [-0.42, 0.925], [-0.42, 0.025]], 'outline')
  for (const p of parts) assert.deepEqual(strokeOf(p), { color: '#000000', width: 0.004, dash: 'solid' })
  assertSegments(segmentsOf(parts.slice(1)), Array.from({ length: 8 }, (_, i) => [[-0.45, 0.025 + 0.1 * (i + 1)], [-0.42, 0.025 + 0.1 * (i + 1)]]), 'ticks')
  assert.deepEqual(byPart(d.primitives, 'glass'), [])
  assert.equal(flagged(d.primitives).length, 10)
})

test('with no fill a solid leaf is stroked at the line width instead', () => {
  const d = door({}, { fill: null, width: 0.02 })
  const leaf = byPart(d.primitives, 'leaf')
  assert.equal(leaf.length, 1)
  assert.deepEqual(strokeOf(leaf[0]), { color: '#000000', width: 0.02, dash: 'solid' })
})

// The dashed pocket leaf

test('a pocket leaf slid into the wall: a dashed outline over the wall fill, in the background colour, its face and jamb edges left to the renderer', () => {
  const d = door({ kind: 'pocket', percentOpen: 100 })
  const inWall = byPart(d.primitives, 'leafInWall')
  assertSegments(segmentsOf(inWall), [[[-1.2, 0.02], [-0.4, 0.02]], [[-1.2, 0.02], [-1.2, 0.05]]], 'in-wall edges')
  for (const p of inWall) assert.deepEqual(strokeOf(p), { color: '#ffffff', width: 0.01, dash: 'dashed' })
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[-0.35, 0.035], [0.35, 0.035]], [[0.35, 0.035], [0.32, 0.05]], [[0.35, 0.035], [0.32, 0.02]]], 'arrow')
  assert.deepEqual(flagged(d.primitives), inWall)
  for (const p of byPart(door({ kind: 'pocket', percentOpen: 100 }, { background: null }).primitives, 'leafInWall')) assert.equal((strokeOf(p) as { color: string }).color, '#000000')
  for (const p of byPart(door({ kind: 'pocket', percentOpen: 100 }, { inWall: '#00ff00' }).primitives, 'leafInWall')) assert.equal((strokeOf(p) as { color: string }).color, '#00ff00')
})

test('beyond a jamb that is not drawn, the pocket leaf keeps its ordinary paint and all its edges', () => {
  const d = door({ kind: 'pocket', percentOpen: 100, jambs: { start: false } })
  assert.deepEqual(byPart(d.primitives, 'leafInWall'), [])
  const leaf = byPart(d.primitives, 'leaf')
  assertSegments(segmentsOf(leaf), [[[-1.2, 0.02], [-0.4, 0.02]], [[-0.4, 0.05], [-1.2, 0.05]], [[-1.2, 0.05], [-1.2, 0.02]], [[-0.4, 0.02], [-0.4, 0.05]]], 'edges')
  for (const p of leaf) assert.deepEqual(strokeOf(p), { color: '#000000', width: 0.01, dash: 'dashed' })
})

test('a pocket leaf half open with no fill: solid in the gap, dashed over the wall fill, no edge where the jamb cuts it', () => {
  const d = door({ kind: 'pocket', percentOpen: 50 }, { fill: null })
  assertSegments(segmentsOf(byPart(d.primitives, 'leaf')), [[[-0.4, 0.05], [0, 0.05]], [[-0.4, 0.02], [0, 0.02]], [[0, 0.02], [0, 0.05]]], 'in the gap')
  assertSegments(segmentsOf(byPart(d.primitives, 'leafInWall')), [[[-0.8, 0.02], [-0.4, 0.02]], [[-0.8, 0.02], [-0.8, 0.05]]], 'over the wall fill')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')), [[[0.05, 0.035], [0.35, 0.035]], [[0.35, 0.035], [0.32, 0.05]], [[0.35, 0.035], [0.32, 0.02]]], 'arrow')
  assert.deepEqual(flagged(d.primitives), byPart(d.primitives, 'leafInWall'))
})

test('a pocket leaf a quarter open: its arrow, wholly over the wall fill, is solid in the background colour', () => {
  const d = door({ kind: 'pocket', percentOpen: 25 })
  assertCorners(byPart(d.primitives, 'leaf')[0], [[-0.4, 0.05], [0.2, 0.05], [0.2, 0.02], [-0.4, 0.02]], 'filled part in the gap')
  const arrow = byPart(d.primitives, 'slideArrowInWall')
  assertSegments(segmentsOf(arrow), [[[-0.65, 0.035], [-1.15, 0.035]], [[-1.15, 0.035], [-1.12, 0.05]], [[-1.15, 0.035], [-1.12, 0.02]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: '#ffffff', width: 0.004, dash: 'solid' })
  assert.deepEqual(flagged(d.primitives), byPart(d.primitives, 'leafInWall'))
})

test('a pocket arrow crossing a jamb is cut there: ordinary in the gap, painted over the wall fill', () => {
  const d = door({ kind: 'pocket', width: 1.6, leaves: 4, percentOpen: 25 })
  const across = segmentsOf(byPart(d.primitives, 'slideArrow')).filter(s => Math.abs(s.a.y - 0.005) < 1e-9 && Math.abs(s.b.y - 0.005) < 1e-9)
  const over = segmentsOf(byPart(d.primitives, 'slideArrowInWall')).filter(s => Math.abs(s.a.y - 0.005) < 1e-9 && Math.abs(s.b.y - 0.005) < 1e-9)
  assertSegments(across, [[[-0.65, 0.005], [-0.8, 0.005]], [[0.65, 0.005], [0.8, 0.005]]], 'shafts in the gap')
  assertSegments(over, [[[-0.8, 0.005], [-1.15, 0.005]], [[0.8, 0.005], [1.15, 0.005]]], 'shafts over the wall fill')
})

test('four pocket leaves, opening right: tracks from the right face, each leaf\'s face and jamb edges left to the renderer', () => {
  const d = door({ kind: 'pocket', width: 1.6, leaves: 4, percentOpen: 100, opening: 'inward', hinge: 'left', offset: 0.04 })
  assertSegments(segmentsOf(byPart(d.primitives, 'leafInWall')), [
    [[-1.2, -0.01], [-0.8, -0.01]], [[-1.2, 0.02], [-0.8, 0.02]], [[-1.2, -0.01], [-1.2, 0.02]], [[-1.2, 0.02], [-1.2, 0.05]],
    [[1.2, -0.01], [0.8, -0.01]], [[1.2, 0.02], [0.8, 0.02]], [[1.2, -0.01], [1.2, 0.02]], [[1.2, 0.02], [1.2, 0.05]]
  ], 'in-wall edges')
  assertSegments(segmentsOf(byPart(d.primitives, 'slideArrow')).filter(s => s.a.y === s.b.y), [
    [[-0.75, 0.005], [-0.45, 0.005]], [[-0.75, 0.035], [-0.05, 0.035]], [[0.75, 0.005], [0.45, 0.005]], [[0.75, 0.035], [0.05, 0.035]]
  ], 'arrow shafts')
})

test("SimpleDraw's solid pocket leaf is drawn filled wherever it is", () => {
  const d = door({ kind: 'pocket', percentOpen: 100, pocketLeaf: 'solid' })
  assertCorners(byPart(d.primitives, 'leaf')[0], [[-1.2, 0.05], [-0.4, 0.05], [-0.4, 0.02], [-1.2, 0.02]], 'whole leaf')
  assert.deepEqual(byPart(d.primitives, 'leafInWall'), [])
})

// Face sliding

test('a closed face-sliding door: its arrow runs over its own leaf to the parking jamb, in the background colour, after the leaf', () => {
  const d = door({ kind: 'slidingFront', percentOpen: 0 })
  const arrow = byPart(d.primitives, 'slideArrow')
  assertSegments(segmentsOf(arrow), [[[0.35, 0.095], [-0.35, 0.095]], [[-0.35, 0.095], [-0.32, 0.11]], [[-0.35, 0.095], [-0.32, 0.08]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: '#ffffff', width: 0.004, dash: 'solid' })
  assert.ok(d.primitives.indexOf(arrow[0]) > d.primitives.indexOf(byPart(d.primitives, 'leaf')[0]))
  assert.deepEqual(flagged(d.primitives), [])
  assert.deepEqual(byPart(door({ kind: 'slidingFront', percentOpen: 0 }, { background: null }).primitives, 'slideArrow'), [])
  for (const p of byPart(door({ kind: 'slidingFront', percentOpen: 0 }, { fill: null }).primitives, 'slideArrow')) assert.equal((strokeOf(p) as { color: string }).color, '#000000')
})

test('a closed glazed face-sliding door keeps its glass; its arrow sits beside it, half size, in the stroke colour', () => {
  const d = door({ kind: 'slidingFront', percentOpen: 0, planGlazing: true })
  assertSegments(segmentsOf(byPart(d.primitives, 'glass')), [[[-0.4, 0.095], [0.4, 0.095]]], 'glass')
  const arrow = byPart(d.primitives, 'slideArrow')
  assertSegments(segmentsOf(arrow), [[[0.35, 0.1025], [-0.35, 0.1025]], [[-0.35, 0.1025], [-0.335, 0.11]], [[-0.35, 0.1025], [-0.335, 0.095]]], 'arrow')
  for (const p of arrow) assert.deepEqual(strokeOf(p), { color: '#000000', width: 0.004, dash: 'solid' })
})

// Rising doors

test('a door that rises is drawn "door above" once raised to its head or clear of the cut, otherwise closed', () => {
  const up = door({ kind: 'verticalSliding', width: 2.4, percentOpen: 100 })
  assertSegments(segmentsOf(byPart(up.primitives, 'doorAbove')), [[[-1.2, 0.03], [1.2, 0.03]]], 'raised')
  assert.equal((strokeOf(byPart(up.primitives, 'doorAbove')[0]) as { dash: string }).dash, 'dashed')
  assert.deepEqual(byPart(up.primitives, 'leaf'), [])
  const half = door({ kind: 'verticalSliding', width: 2.4, percentOpen: 50 })
  assertCorners(byPart(half.primitives, 'leaf')[0], [[-1.2, 0.05], [1.2, 0.05], [1.2, 0.02], [-1.2, 0.02]], 'below the cut')
  assert.deepEqual(byPart(door({ kind: 'rollUp', width: 2.4, percentOpen: 100 }).primitives, 'doorAbove').length, 1)
  const gate = door({ kind: 'rollUp', width: 2.4, top: 1, wallHeight: 1, percentOpen: 100 })
  assert.equal(byPart(gate.primitives, 'doorAbove').length, 1, 'a gate in a low wall raised to its head')
  assert.equal(byPart(door({ kind: 'rollUp', width: 2.4, top: 1, wallHeight: 1, percentOpen: 0 }).primitives, 'leaf').length, 1)
  for (const p of [0, 30, 100]) {
    assert.equal(byPart(door({ kind: 'verticalSliding', width: 2.4, sillHeight: 1.5, top: 2.5, percentOpen: p }).primitives, 'doorAbove').length, 1, `high-level at ${p}`)
  }
  for (const d of [up, half, gate]) assert.deepEqual(flagged(d.primitives), [])
})

test('"door above" in a thin wall lies on the wall\'s middle, and gives way to sill lines', () => {
  const thin = door({ kind: 'verticalSliding', width: 2.4, insideWidth: 0.01, outsideWidth: 0.01, percentOpen: 100 })
  assertSegments(segmentsOf(byPart(thin.primitives, 'doorAbove')), [[[-1.2, 0], [1.2, 0]]], 'middle')
  const sills = door({ kind: 'verticalSliding', width: 2.4, insideWidth: 0.01, outsideWidth: 0.01, percentOpen: 100, sillHeight: 0.8, top: 2, sillLines: true })
  assert.deepEqual(byPart(sills.primitives, 'doorAbove'), [])
  assertSegments(segmentsOf(byPart(sills.primitives, 'sill')), [[[-1.2, 0.01], [1.2, 0.01]], [[-1.2, -0.01], [1.2, -0.01]]], 'sills')
})

test("SimpleDraw's vertical door with overhead tracks is not drawn by the cut", () => {
  const d = door({ kind: 'verticalSliding', verticalLeaf: 'always', overheadTracks: true, percentOpen: 100 })
  assert.equal(byPart(d.primitives, 'leaf').length, 1)
  assert.equal(byPart(d.primitives, 'track').length, 3)
})

// Revolving

test('a revolving door: a drum of two arcs facing the jambs and its wings, flagged where they leave the gap', () => {
  const d = door({ kind: 'revolving', width: 2, leaves: 4, insideWidth: 0.15, outsideWidth: 0.15 })
  const k = 0.98 * Math.SQRT1_2
  const drum = byPart(d.primitives, 'drum')
  assertArc(drum[0], { center: [0, 0], radius: 0.98, from: [k, -k], to: [k, k] }, 'facing the end jamb')
  assertArc(drum[1], { center: [0, 0], radius: 0.98, from: [-k, k], to: [-k, -k] }, 'facing the start jamb')
  assertSegments(segmentsOf(byPart(d.primitives, 'wing')), [[[0, 0], [k, k]], [[0, 0], [-k, k]], [[0, 0], [-k, -k]], [[0, 0], [k, -k]]], 'wings')
  assert.equal(flagged(d.primitives).length, 6)
  assert.ok(d.primitives.every(p => p.mark === 0))
  const small = door({ kind: 'revolving', width: 0.06, leaves: 4, insideWidth: 0.15, outsideWidth: 0.15 })
  assertClose((byPart(small.primitives, 'drum')[0] as { radius: number }).radius, 0.015, 'radius')
  assert.deepEqual(flagged(small.primitives), [])
  const odd = door({ kind: 'revolving', width: 2, leaves: 3 })
  const wings = byPart(odd.primitives, 'wing')
  assert.equal(wings.length, 3)
  assert.ok(!beyond(wings[1]), 'a wing lying along the wall is inside the gap')
})

// Sill lines

test('sill lines at both faces when the wall is at least 0.015 m thick', () => {
  assertSegments(segmentsOf(byPart(door({ sillLines: true, percentOpen: 0 }).primitives, 'sill')), [[[-0.4, 0.05], [0.4, 0.05]], [[-0.4, -0.05], [0.4, -0.05]]], 'sills')
  assert.deepEqual(byPart(door({ sillLines: true, insideWidth: 0.007, outsideWidth: 0.007 }).primitives, 'sill'), [])
  assert.equal(byPart(door({ sillLines: true, insideWidth: 0.0075, outsideWidth: 0.0075 }).primitives, 'sill').length, 2)
})

test('a stroked closed leaf: its edge on the sill is the sill\'s, its ends on the jambs the renderer\'s', () => {
  const d = door({ sillLines: true, percentOpen: 0 }, { fill: null })
  assertSegments(segmentsOf(byPart(d.primitives, 'leaf')), [[[0.4, 0.02], [-0.4, 0.02]]], 'leaf less its top and ends')
  const open = door({ sillLines: true, percentOpen: 0, jambs: { start: false, end: false } }, { fill: null })
  assertSegments(segmentsOf(byPart(open.primitives, 'leaf')), [[[0.4, 0.05], [0.4, 0.02]], [[0.4, 0.02], [-0.4, 0.02]], [[-0.4, 0.02], [-0.4, 0.05]]], 'with no jambs drawn')
})

// Guarded settings

test('a required setting that cannot be used gives an empty drawing naming it', () => {
  for (const bad of [{ width: 0 }, { kind: 'trapdoor' as never }, { leaves: 0 }, { hinge: 'up' as never }, { insideWidth: -1 }, { percentOpen: Number.NaN }, { arrows: 'yes' as never }]) {
    const d = drawDoor({ ...OFP_LOOK, ...bad })
    assert.deepEqual(d.primitives, [])
    assert.equal(d.bounds, null)
    assert.deepEqual(codes(d), ['invalid-value'], JSON.stringify(bad))
  }
  assert.deepEqual(codes(drawDoor(undefined as never)), ['invalid-value'])
})

test('an optional setting that cannot be used takes its default, noted', () => {
  assert.deepEqual(codes(door({ top: -2, pocketLeaf: 'stripy' as never, jambs: 3 as never })), ['invalid-value', 'unknown-value', 'invalid-value'])
  assert.deepEqual(codes(door({ percentOpen: 250 })), ['invalid-value', 'swing-clamped'], 'clamped to 200, then held at 180°')
})
