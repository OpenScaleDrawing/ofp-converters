// The geometry under every drawing: bounds, the guard, the output budget and
// the two safety nets, interval cover and the opening region, and the
// coincidence check the drawing suites rely on, on fixed cases.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { budget, finiteOnly, runStair, runSymbol, setStrictFinite, type StairBuild } from '../../src/drawing.ts'
import { arcBox, BoxIndex, segmentCovered } from '../../src/geometry.ts'
import {
  clampedNumber, MAX_PRIMITIVES, optionalEnum, optionalNumber, readCount, readJambs, Report,
  requireEnum, requireNumber, requireRecord, Unusable
} from '../../src/guard.ts'
import { drawingBounds } from '../../src/index.ts'
import type { Bounds, Primitive, Vec } from '../../src/index.ts'
import { flagBeyond, regionBoxes } from '../../src/opening/region.ts'
import { resolvePaint } from '../../src/paint.ts'
import { assertArc, assertClose, beyond, rng } from '../lib/check.ts'
import { coincidences } from '../lib/coincidence.ts'

const black = { color: '#000000', width: 0.01, dash: 'solid' as const }
const line = (a: [number, number], b: [number, number]): Primitive =>
  ({ kind: 'line', mark: 0, part: 'leaf', stroke: black, from: { x: a[0], y: a[1] }, to: { x: b[0], y: b[1] } })
const arc = (c: [number, number], radius: number, start: number, sweep: number): Primitive =>
  ({ kind: 'arc', mark: 0, part: 'swing', stroke: black, center: { x: c[0], y: c[1] }, radius, start, sweep })
const rect = (x0: number, y0: number, x1: number, y1: number): Primitive =>
  ({ kind: 'polyline', mark: 0, part: 'leaf', stroke: black, closed: true, points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] })

function assertBox (b: Bounds | null, expected: [number, number, number, number], label: string): void {
  assert.ok(b !== null, `${label}: null`)
  assertClose(b.minX, expected[0], `${label} minX`, 1e-9)
  assertClose(b.minY, expected[1], `${label} minY`, 1e-9)
  assertClose(b.maxX, expected[2], `${label} maxX`, 1e-9)
  assertClose(b.maxY, expected[3], `${label} maxY`, 1e-9)
}

// Bounds

test('an arc is boxed by its ends and the axis points it passes, either way round', () => {
  assertBox(drawingBounds([arc([0, 0], 1, -0.1, Math.PI)]), [Math.cos(Math.PI - 0.1), Math.sin(-0.1), 1, 1], 'anticlockwise')
  assertBox(drawingBounds([arc([0, 0], 1, Math.PI - 0.1, -Math.PI)]), [Math.cos(Math.PI - 0.1), Math.sin(-0.1), 1, 1], 'clockwise')
  assertBox(drawingBounds([arc([0, 0], 1, 0.1, -Math.PI)]), [-Math.cos(0.1), -1, 1, Math.sin(0.1)], 'clockwise through 270° and 0°')
  assertBox(drawingBounds([arc([1, 2], 0.5, 0.2, 0.3)]), [1 + 0.5 * Math.cos(0.5), 2 + 0.5 * Math.sin(0.2), 1 + 0.5 * Math.cos(0.2), 2 + 0.5 * Math.sin(0.5)], 'inside one quadrant')
  assertBox(drawingBounds([arc([0, 0], 2, 1, 7)]), [-2, -2, 2, 2], 'a whole turn or more')
  assertBox(drawingBounds([arc([0, 0], 1, 3 * Math.PI / 2, Math.PI)]), [0, -1, 1, 1], 'across the start of the angle range')
})

test('a cubic path is boxed by its curve, not its control points', () => {
  const p: Primitive = { kind: 'path', mark: 0, part: 'body', stroke: black, closed: false, start: { x: 0, y: 0 }, segments: [{ kind: 'cubic', c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }] }
  assertBox(drawingBounds([p]), [0, 0, 1, 0.75], 'cubic')
})

test('a path arc segment is boxed from the current point about its centre', () => {
  const p: Primitive = { kind: 'path', mark: 0, part: 'body', stroke: black, closed: true, start: { x: 1, y: 0 }, segments: [{ kind: 'arc', center: { x: 0, y: 0 }, sweep: Math.PI / 2 }, { kind: 'line', to: { x: 0, y: 0 } }] }
  assertBox(drawingBounds([p]), [0, 0, 1, 1], 'quarter')
})

test('text is boxed by its estimated width by one em, by its anchor, and turned with it', () => {
  const t = (anchor: 'start' | 'middle' | 'end', rotation = 0): Primitive =>
    ({ kind: 'text', mark: 0, part: 'label', text: 'Nw', at: { x: 1, y: 1 }, height: 0.1, anchor, rotation, color: '#000' })
  const w = (0.61 + 1.69) * 0.1
  assertBox(drawingBounds([t('start')]), [1, 0.95, 1 + w, 1.05], 'start')
  assertBox(drawingBounds([t('middle')]), [1 - w / 2, 0.95, 1 + w / 2, 1.05], 'middle')
  assertBox(drawingBounds([t('end')]), [1 - w, 0.95, 1, 1.05], 'end')
  assertBox(drawingBounds([t('start', 90)]), [0.95, 1 - w, 1.05, 1], 'turned 90 degrees clockwise')
  assertBox(drawingBounds([{ kind: 'text', mark: 0, part: 'label', text: "m.'", at: { x: 0, y: 0 }, height: 1, anchor: 'start', rotation: 0, color: '#000' }]), [0, -0.5, 1.69 + 0.43 + 0.43, 0.5], 'proxy widths')
})

test('nothing drawn has no bounds', () => {
  assert.equal(drawingBounds([]), null)
})

test('a circle and lines are boxed by their geometry, stroke width excluded', () => {
  const c: Primitive = { kind: 'circle', mark: 0, part: 'background', stroke: { ...black, width: 0.5 }, center: { x: 1, y: 1 }, radius: 0.25 }
  assertBox(drawingBounds([c, line([-1, 0], [0, 3])]), [-1, 0, 1.25, 3], 'circle and line')
})

// The guard

test('a required container or number that cannot be used makes the drawing empty, noted invalid-value', () => {
  for (const [x, rule] of [[undefined, {}], [Number.NaN, {}], [Infinity, {}], ['1', {}], [0, { positive: true }], [-1, { min: 0 }]] as const) {
    const r = new Report()
    assert.throws(() => requireNumber(r, x, 'width', rule), Unusable)
    assert.deepEqual(r.notes.map(n => n.code), ['invalid-value'])
    assert.match(r.notes[0].message, /width/)
  }
  const r = new Report()
  assert.throws(() => requireRecord(r, [1], 'wall'), Unusable)
  assert.throws(() => requireRecord(r, null, 'wall'), Unusable)
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'invalid-value'])
})

test('a required enumeration or boolean not recognised makes the drawing empty, noted invalid-value', () => {
  const r = new Report()
  assert.equal(requireEnum(r, 'left', 'hinge', ['left', 'right']), 'left')
  assert.throws(() => requireEnum(r, 'up', 'hinge', ['left', 'right']), Unusable)
  assert.throws(() => requireEnum(r, 'true', 'arrows', [true, false]), Unusable)
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'invalid-value'])
})

test('an optional number that cannot be used takes its default, noted invalid-value; absent, silently', () => {
  const r = new Report()
  assert.equal(optionalNumber(r, undefined, 'inset', 0, { length: true }), 0)
  assert.equal(r.notes.length, 0)
  assert.equal(optionalNumber(r, Number.NaN, 'inset', 0, { length: true }), 0)
  assert.equal(optionalNumber(r, 'x', 'height', 2, { positive: true, length: true }), 2)
  assert.equal(optionalNumber(r, 0, 'height', 2, { positive: true, length: true }), 2)
  assert.equal(optionalNumber(r, -0.2, 'inset', 0, { length: true }), 0)
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'invalid-value', 'invalid-value', 'invalid-value'])
})

test('an optional enumeration not known takes its default, noted unknown-value', () => {
  const r = new Report()
  assert.equal(optionalEnum(r, undefined, 'hingeEnd', ['start', 'end'], 'start'), 'start')
  assert.equal(optionalEnum(r, 'middle', 'hingeEnd', ['start', 'end'], 'start'), 'start')
  assert.equal(optionalEnum(r, 1, 'glazed', [true, false], false), false)
  assert.deepEqual(r.notes.map(n => n.code), ['unknown-value', 'unknown-value'])
})

test('an amount angle is clamped to its range, noted, and never reduced modulo', () => {
  const r = new Report()
  assert.equal(clampedNumber(r, 400, 'openAngle', 90, 0, 360), 360)
  assert.equal(clampedNumber(r, -10, 'openAngle', 90, 0, 360), 0)
  assert.equal(clampedNumber(r, 720, 'openAngle', 90, 0, 360), 360)
  assert.equal(clampedNumber(r, Number.NaN, 'openAngle', 90, 0, 360), 90)
  assert.equal(clampedNumber(r, 120, 'openAngle', 90, 0, 360), 120)
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'invalid-value', 'invalid-value', 'invalid-value'])
})

test('a usable length is clamped to 1e6 m, noted invalid-value', () => {
  const r = new Report()
  assert.equal(requireNumber(r, 1e12, 'width', { positive: true, length: true }), 1e6)
  assert.equal(optionalNumber(r, 5e6, 'inset', 0, { length: true }), 1e6)
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'invalid-value'])
})

test('a count is rounded with a note, capped at 1000 with one count-capped, and below 0.5 is unusable', () => {
  const r = new Report()
  assert.equal(readCount(r, 3, 'leaves', { fallback: 1 }), 3)
  assert.equal(readCount(r, 2.4, 'leaves', { fallback: 1 }), 2)
  assert.equal(readCount(r, 0.3, 'leaves', { fallback: 1 }), 1)
  assert.equal(readCount(r, undefined, 'leaves', { fallback: 1 }), 1)
  assert.equal(readCount(r, 1e9, 'leaves', { fallback: 1 }), 1000)
  assert.equal(readCount(r, 5000, 'risers'), 1000)
  assert.throws(() => readCount(r, Number.NaN, 'risers'), Unusable)
  assert.equal(readCount(r, 0, 'segments', { zeroAllowed: true }), 0)
  const notes = r.finish()
  assert.deepEqual(notes.map(n => n.code), ['invalid-value', 'invalid-value', 'invalid-value', 'count-capped'])
  assert.match(notes[3].message, /leaves.*risers/)
})

test('jambs of the wrong type are taken as drawn, with a note', () => {
  const r = new Report()
  assert.deepEqual(readJambs(r, undefined, 'jambs'), { start: true, end: true })
  assert.deepEqual(readJambs(r, { start: false }, 'jambs'), { start: false, end: true })
  assert.deepEqual(readJambs(r, 7, 'jambs'), { start: true, end: true })
  assert.deepEqual(readJambs(r, { end: 'no' }, 'jambs'), { start: true, end: true })
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'unknown-value'])
})

test('paint: colours pass through unchanged, a bad width takes the default, inWall falls back to background then stroke', () => {
  const r = new Report()
  const p = resolvePaint(r, { stroke: 'var(--ink, #111)', width: -1, dash: 'wavy' }, 0.01)
  assert.equal(p.stroke, 'var(--ink, #111)')
  assert.equal(p.width, 0.01)
  assert.equal(p.dash, 'solid')
  assert.equal(p.inWall, '#ffffff')
  assert.deepEqual(r.notes.map(n => n.code), ['invalid-value', 'unknown-value'])
  assert.equal(resolvePaint(new Report(), { background: null }, 0.01).inWall, '#000000')
  assert.equal(resolvePaint(new Report(), { background: null, inWall: '#888' }, 0.01).inWall, '#888')
  assert.equal(resolvePaint(new Report(), undefined, 0.01).fill, '#000000')
  assert.equal(resolvePaint(new Report(), { fill: null }, 0.01).fill, null)
})

// Budget and the safety nets

test('the output budget keeps 20,000 primitives and notes count-capped once', () => {
  const r = new Report()
  const many = Array.from({ length: MAX_PRIMITIVES + 5 }, (_, i) => line([i, 0], [i, 1]))
  assert.equal(budget(many, r).length, MAX_PRIMITIVES)
  r.capped('a second cause')
  const notes = r.finish()
  assert.deepEqual(notes.map(n => n.code), ['count-capped'])
})

test('a non-finite primitive is dropped and noted non-finite-output (strict mode off)', () => {
  setStrictFinite(false)
  try {
    const r = new Report()
    const kept = finiteOnly([line([0, 0], [1, 1]), line([0, 0], [Number.NaN, 1])], r)
    assert.equal(kept.length, 1)
    assert.deepEqual(r.notes.map(n => n.code), ['non-finite-output'])
  } finally {
    setStrictFinite(true)
  }
})

test('in strict mode a non-finite primitive throws, and the entry point reports internal-error', () => {
  const d = runSymbol(() => [line([0, 0], [Infinity, 1])])
  assert.deepEqual(d.primitives, [])
  assert.equal(d.bounds, null)
  assert.deepEqual(d.notes.map(n => n.code), ['internal-error'])
})

test('a stair\'s outlines and travel pass the same finiteness check: a non-finite outline becomes null and travel empty, noted; strict mode throws', () => {
  const build = (): StairBuild => ({
    primitives: [line([0, 0], [1, 1])],
    outlines: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], [{ x: Number.NaN, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], null],
    travel: [{ x: 0, y: 0 }, { x: 0, y: Infinity }]
  })
  setStrictFinite(false)
  try {
    const d = runStair(build)
    assert.equal(d.primitives.length, 1)
    assert.deepEqual(d.outlines.map(o => o === null ? null : o.length), [3, null, null])
    assert.deepEqual(d.travel, [])
    assert.deepEqual(d.notes.map(n => n.code), ['non-finite-output'])
  } finally {
    setStrictFinite(true)
  }
  assert.deepEqual(runStair(build).notes.map(n => n.code), ['internal-error'])
})

test('drawingBounds skips entries that are not primitives', () => {
  assertBox(drawingBounds([null, line([0, 0], [1, 2]), undefined, 3] as unknown as Primitive[]), [0, 0, 1, 2], 'skipping')
  assert.equal(drawingBounds([null] as unknown as Primitive[]), null)
})

test('a builder that throws gives an empty drawing with one internal-error note', () => {
  const d = runSymbol(() => { throw new Error('boom') })
  assert.deepEqual(d.notes.map(n => n.code), ['internal-error'])
  assert.match(d.notes[0].message, /boom/)
})

test('a required value found unusable gives an empty drawing with the notes so far', () => {
  const d = runSymbol(r => { r.note('unknown-value', 'first'); requireNumber(r, Number.NaN, 'width'); return [] })
  assert.deepEqual(d.notes.map(n => n.code), ['unknown-value', 'invalid-value'])
  assert.equal(d.bounds, null)
})

// Interval cover and the region

const box = (minX: number, minY: number, maxX: number, maxY: number): Bounds => ({ minX, minY, maxX, maxY })

test('a segment is covered by the union of boxes only where the boxes leave no gap', () => {
  const idx = new BoxIndex([box(0, 0, 1, 1), box(1, 0, 2, 1)])
  assert.ok(segmentCovered({ x: 0.5, y: 0.5 }, { x: 1.5, y: 0.5 }, idx))
  assert.ok(segmentCovered({ x: 0, y: 1 }, { x: 2, y: 1 }, idx), 'along the top edges')
  const gapped = new BoxIndex([box(0, 0, 1, 1), box(1 + 1e-6, 0, 2, 1)])
  assert.ok(!segmentCovered({ x: 0.5, y: 0.5 }, { x: 1.5, y: 0.5 }, gapped))
  const touching = new BoxIndex([box(0, 0, 1, 1), box(1 + 1e-10, 0, 2, 1)])
  assert.ok(segmentCovered({ x: 0.5, y: 0.5 }, { x: 1.5, y: 0.5 }, touching), 'a gap under 1e-9')
  assert.ok(!segmentCovered({ x: 0.5, y: 0.5 }, { x: 0.5, y: 1.5 }, idx))
  assert.ok(segmentCovered({ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }, idx), 'a point')
})

test('an arc is inside the region only if its exact extent lies inside one box', () => {
  const gap = box(-0.4, -0.05, 0.4, 0.05)
  const swing = arc([-0.4, 0.05], 0.8, 0, Math.PI / 2)
  const [flaggedSwing] = flagBeyond([swing], [gap])
  assert.ok(beyond(flaggedSwing))
  const small = arc([0, 0], 0.02, 0, Math.PI)
  assert.ok(!beyond(flagBeyond([small], [gap])[0]))
  const b = arcBox({ x: 0, y: 0 }, 0.02, 0, Math.PI)
  assertClose(b.maxY, 0.02, 'arc top', 1e-12)
})

test('no shape of a closed drawing is ever flagged against its own region', () => {
  const random = rng(7)
  for (let n = 0; n < 200; n++) {
    const prims: Primitive[] = []
    const count = 1 + Math.floor(random() * 12)
    for (let i = 0; i < count; i++) {
      const p = (): [number, number] => [random() * 4 - 2, random() * 4 - 2]
      const k = random()
      if (k < 0.4) prims.push(line(p(), p()))
      else if (k < 0.7) prims.push(rect(...p(), ...p()))
      else prims.push(arc(p(), random(), random() * 7 - 3.5, random() * 8 - 4))
    }
    const gap = box(-0.5, -0.1, 0.5, 0.1)
    const flaggedNow = flagBeyond(prims, regionBoxes(gap, prims)).filter(beyond)
    assert.equal(flaggedNow.length, 0, `case ${n}`)
  }
})

test('a shape partly outside the region is flagged, one inside is not', () => {
  const gap = box(-0.4, -0.05, 0.4, 0.05)
  const closedLeaf = rect(-0.4, 0.02, 0.4, 0.05)
  const boxes = regionBoxes(gap, [closedLeaf])
  const [inside, outside, along] = flagBeyond([line([-0.4, 0.02], [0.4, 0.02]), line([-1.2, 0.02], [-0.4, 0.02]), rect(-0.4, 0.02, 0.4, 0.06)], boxes)
  assert.ok(!beyond(inside))
  assert.ok(beyond(outside))
  assert.ok(beyond(along))
})

// The coincidence check on fixed cases

const wall = { W: 0.4, L: 0.05, R: 0.05 }

test('coincidence: correct drafting passes (arrowhead on a track edge, 45° leaf meeting a sill, swings by their jambs, casement arcs)', () => {
  const head = [line([-0.4, 0.02], [0.4, 0.02]), line([-0.4, 0.05], [0.4, 0.05]), line([0.05, 0.035], [0.35, 0.035]), line([0.35, 0.035], [0.32, 0.05]), line([0.35, 0.035], [0.32, 0.02])]
  assert.deepEqual(coincidences(head, wall), [])
  const r2 = Math.SQRT1_2
  const leaf45 = [line([-0.4, 0.05], [0.4, 0.05]), line([-0.4, 0.05], [-0.4 + 0.8 * r2, 0.05 + 0.8 * r2]), line([-0.4 + 0.8 * r2, 0.05 + 0.8 * r2], [-0.4 + 0.8 * r2 + 0.03 * r2, 0.05 + 0.8 * r2 - 0.03 * r2])]
  assert.deepEqual(coincidences(leaf45, wall), [])
  // The leaf's edge along the jamb starts where the jamb ends (the jamb keeps the overlap).
  const setBack = [line([-0.4, 0.05], [-0.4, 0.82]), arc([-0.4, 0.02], 0.8, 0, Math.PI / 2)]
  assert.deepEqual(coincidences(setBack, wall), [])
  const casement = [line([-0.555, -0.05], [-0.555, 0.05]), arc([-0.555, -0.015], 0.535, 0, -Math.PI / 2), line([-0.555, -0.05], [-0.555, -0.55])]
  assert.deepEqual(coincidences(casement, { W: 0.6, L: 0.05, R: 0.05 }), [])
})

test('coincidence: a shared edge drawn twice by two rectangles of the same winding is caught (antiparallel)', () => {
  assert.equal(coincidences([rect(0, 0, 1, 0.03), rect(0, 0.03, 1, 0.06)]).length, 1)
})

test('coincidence: a dashed edge on a wall face is caught, and not beyond a jamb that is not drawn', () => {
  const edge = [line([-1.2, 0.05], [-0.4, 0.05])]
  assert.equal(coincidences(edge, wall).length, 1)
  assert.equal(coincidences(edge, { ...wall, jambs: { start: false } }).length, 0)
  assert.equal(coincidences([line([-0.4, -0.05], [-0.4, 0.02])], wall).length, 1, 'an edge on a jamb')
  assert.equal(coincidences([line([-0.4, -0.05], [-0.4, 0.02])], { ...wall, jambs: { start: false } }).length, 0)
})

test('coincidence: glass on a sill, and a pane edge along its upright, are caught', () => {
  assert.equal(coincidences([line([-0.6, 0.05], [0.6, 0.05]), line([-0.555, 0.05], [-0.02, 0.05])]).length, 1)
  assert.equal(coincidences([line([-0.555, -0.05], [-0.555, 0.05]), line([-0.555, -0.015], [-0.555, -0.55])]).length, 1)
})

test("coincidence: a stair join edge drawn twice by two arithmetic paths is caught", () => {
  // The landing's exit edge, from its inner corner along the turned right
  // direction; and the next flight's bottom edge, about its own midpoint.
  const turn = (d: Vec, a: number): Vec => ({ x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) })
  const d1 = turn({ x: 0, y: 1 }, Math.PI / 2)
  const r1 = { x: d1.y, y: -d1.x }
  const inner = { x: -0.45, y: 1.5 }
  const p4 = { x: inner.x + r1.x * 0.9, y: inner.y + r1.y * 0.9 }
  const mid = { x: (inner.x + p4.x) / 2, y: (inner.y + p4.y) / 2 }
  const exit = line([inner.x, inner.y], [p4.x, p4.y])
  const bottom = line([mid.x + r1.x * 0.45, mid.y + r1.y * 0.45], [mid.x - r1.x * 0.45, mid.y - r1.y * 0.45])
  assert.notDeepEqual((exit as { from: Vec }).from, (bottom as { to: Vec }).to, 'computed, not copied')
  assert.equal(coincidences([exit, bottom]).length, 1)
})

test('coincidence: an edge drawn twice from a shared corner is caught; equal arcs are caught', () => {
  assert.equal(coincidences([line([0, 0], [1, 0]), line([0, 0], [0.5, 0])]).length, 1)
  assert.equal(coincidences([arc([0, 0], 1, 0, 1), arc([0, 0], 1, 0.5, 1)]).length, 1)
  assert.equal(coincidences([arc([0, 0], 1, 0, 1), arc([0, 0], 1.001, 0, 1)]).length, 0)
  assert.equal(coincidences([line([1, 0], [1, 1]), arc([0, 0], 1, -0.5, 1)]).length, 0, 'a line and an arc never')
})

test('coincidence: 1° winder lines of 200 risers from one corner pass', () => {
  const lines: Primitive[] = []
  const step = (Math.PI / 180) / 200
  for (let j = 1; j < 200; j++) lines.push(line([0, 0], [Math.cos(j * step), Math.sin(j * step)]))
  assert.deepEqual(coincidences(lines), [])
})

// The arc assertion the known answers use

test('assertArc: an arc drawn the long way round to the same end fails; a half turn must state its sweep', () => {
  const spec = { center: [0, 0] as [number, number], radius: 1, from: [1, 0] as [number, number], to: [0, 1] as [number, number] }
  assertArc(arc([0, 0], 1, 0, Math.PI / 2), spec, 'quarter')
  assert.throws(() => assertArc(arc([0, 0], 1, 0, -3 * Math.PI / 2), spec, 'long way'))
  assert.throws(() => assertArc(arc([0, 0], 1, 0, 5 * Math.PI / 2), spec, 'once round and on'))
  const half = { center: [0, 0] as [number, number], radius: 1, from: [1, 0] as [number, number], to: [-1, 0] as [number, number] }
  assert.throws(() => assertArc(arc([0, 0], 1, 0, Math.PI), half, 'half, unstated'))
  assertArc(arc([0, 0], 1, 0, Math.PI), { ...half, sweepDeg: 180 }, 'half')
  assert.throws(() => assertArc(arc([0, 0], 1, 0, -Math.PI), { ...half, sweepDeg: 180 }, 'half, the other way'))
})
