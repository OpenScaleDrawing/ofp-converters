// Staircases against answers worked out by hand from OpenFloorPlan's segment
// model. Width 0.9 unless stated; "a flight" is 7 risers over 1.5 m (six
// treads of 0.25). Every line of every staircase is listed with its part,
// its segment index and whether it is a join, so a line drawn twice, a line
// missing, or a tag on the wrong line all fail.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpStair, drawStair } from '../../src/index.ts'
import type { LinePrimitive, OfpStairInput, OfpStairSegment, Placement, Primitive, StairDrawing, StairParams, Vec } from '../../src/index.ts'
import { placePoint } from '../../src/svg.ts'
import { noSafetyNet, samePoint } from '../lib/check.ts'
import { coincidences, describeCoincidence } from '../lib/coincidence.ts'

const F: OfpStairSegment = { type: 'flight', risers: 7, length: 1.5 }
const left = (o: Partial<OfpStairSegment> = {}): OfpStairSegment => ({ type: 'landing', turn: 'left', ...o })
const right = (o: Partial<OfpStairSegment> = {}): OfpStairSegment => ({ type: 'landing', turn: 'right', ...o })

function draw (segments: OfpStairSegment[], width = 0.9): StairDrawing {
  return noSafetyNet(drawOfpStair({ width, segments }), JSON.stringify(segments))
}

const codes = (d: StairDrawing): string[] => d.notes.map(n => n.code)
type P = [number, number]

/** One expected line: part, segment index (null: none), join, ends. */
interface Want { part: 'outline' | 'tread', segment: number | null, join: boolean, a: P, b: P }
const outline = (segment: number | null, a: P, b: P): Want => ({ part: 'outline', segment, join: false, a, b })
const tread = (segment: number, a: P, b: P, join = false): Want => ({ part: 'tread', segment, join, a, b })

/** Tread lines across x0..x1 at each y. */
const treadsAtY = (segment: number, x0: number, x1: number, ys: number[], firstJoin = false): Want[] =>
  ys.map((y, i) => tread(segment, [x0, y], [x1, y], firstJoin && i === 0))
const treadsAtX = (segment: number, y0: number, y1: number, xs: number[], firstJoin = false): Want[] =>
  xs.map((x, i) => tread(segment, [x, y0], [x, y1], firstJoin && i === 0))
/** Tread lines from a and b moved by k·step, k = 0 … n − 1. */
const treadsAlong = (segment: number, a: P, b: P, step: P, n: number, firstJoin = false): Want[] =>
  Array.from({ length: n }, (_, k) => tread(segment, [a[0] + k * step[0], a[1] + k * step[1]], [b[0] + k * step[0], b[1] + k * step[1]], firstJoin && k === 0))
const ys = (from: number, step: number, n: number): number[] => Array.from({ length: n }, (_, k) => from + k * step)
/** The first flight's six tread lines, the first its bottom edge. */
const FIRST = treadsAtY(0, -0.45, 0.45, ys(0, 0.25, 6))

const linesOf = (d: StairDrawing): LinePrimitive[] => d.primitives.filter((p): p is LinePrimitive => p.kind === 'line')
const v = (p: P): Vec => ({ x: p[0], y: p[1] })

/** The drawing's lines are exactly the listed ones: same ends (either way
 *  round, to 1e-6), part, segment and join. */
function assertLines (d: StairDrawing, want: readonly Want[], label: string): void {
  const left = linesOf(d)
  const missing: string[] = []
  for (const w of want) {
    const i = left.findIndex(l => l.part === w.part && (l.segment ?? null) === w.segment && (l.join === true) === w.join &&
      ((samePoint(l.from, v(w.a)) && samePoint(l.to, v(w.b))) || (samePoint(l.from, v(w.b)) && samePoint(l.to, v(w.a)))))
    if (i < 0) missing.push(`${w.part} seg ${w.segment}${w.join ? ' join' : ''} (${w.a}) – (${w.b})`)
    else left.splice(i, 1)
  }
  const extra = left.map(l => `${l.part} seg ${l.segment ?? null}${l.join === true ? ' join' : ''} (${l.from.x.toFixed(6)}, ${l.from.y.toFixed(6)}) – (${l.to.x.toFixed(6)}, ${l.to.y.toFixed(6)})`)
  assert.ok(missing.length === 0 && extra.length === 0, `${label}: missing ${missing.join('; ') || 'none'}; unexpected ${extra.join('; ') || 'none'}`)
}

function assertPoints (actual: readonly Vec[] | null | undefined, expected: readonly P[], label: string): void {
  assert.ok(actual !== null && actual !== undefined, `${label}: none`)
  assert.equal(actual.length, expected.length, `${label}: ${JSON.stringify(actual)}`)
  expected.forEach((p, i) => assert.ok(samePoint(actual[i], v(p)), `${label}: point ${i} is (${actual[i].x}, ${actual[i].y}), not (${p[0]}, ${p[1]})`))
}

/** The outline as a closed ring of these corners, starting anywhere, either way round. */
function assertRing (actual: readonly Vec[] | null | undefined, expected: readonly P[], label: string): void {
  assert.ok(actual !== null && actual !== undefined, `${label}: no outline`)
  assert.equal(actual.length, expected.length, `${label}: ${JSON.stringify(actual)}`)
  const n = expected.length
  const ok = [1, -1].some(dir => Array.from({ length: n }, (_, s) => s).some(s =>
    expected.every((p, k) => samePoint(actual[((s + dir * k) % n + n) % n], v(p)))))
  assert.ok(ok, `${label}: ${JSON.stringify(actual.map(p => [+p.x.toFixed(6), +p.y.toFixed(6)]))}`)
}

function travelPrims (d: StairDrawing): Primitive[] {
  return d.primitives.filter(p => p.part === 'travel')
}

/** The travel line as listed, and an arrowhead whose back points are the two given, around its tip. */
function assertTravel (d: StairDrawing, line: readonly P[], back: [P, P] | null, label: string): void {
  assertPoints(d.travel, line, `${label} travel`)
  const prims = travelPrims(d)
  assert.ok(prims[0]?.kind === 'polyline', `${label}: no travel polyline`)
  assertPoints(prims[0].points, line, `${label} travel primitive`)
  if (back === null) { assert.equal(prims.length, 1, `${label}: an arrowhead`); return }
  assert.equal(prims.length, 2, `${label}: no arrowhead`)
  const head = prims[1]
  assert.ok(head.kind === 'polyline' && !head.closed && head.points.length === 3, `${label}: arrowhead shape`)
  assert.ok(samePoint(head.points[1], v(line[line.length - 1])), `${label}: arrowhead tip`)
  const ends = [head.points[0], head.points[2]]
  for (const p of back) assert.ok(ends.some(q => samePoint(q, v(p))), `${label}: no arrowhead point (${p}) in ${JSON.stringify(ends)}`)
  assert.equal(head.mark, prims[0].mark, `${label}: the head and its line are one mark`)
}

function assertNoCoincidence (d: StairDrawing, label: string): void {
  const found = coincidences(d.primitives)
  assert.equal(found.length, 0, `${label}: ${found.slice(0, 3).map(describeCoincidence).join('; ')}`)
}

/** Paint, part and mark rules every staircase keeps. */
function assertPaint (d: StairDrawing, label: string): void {
  const marks = new Set<number>()
  for (const p of d.primitives) {
    assert.ok(p.kind === 'line' || p.kind === 'polyline', `${label}: a ${p.kind}`)
    assert.deepEqual(p.stroke, { color: '#000000', width: 0.01, dash: 'solid' }, `${label}: stroke`)
    assert.equal(p.fill, undefined, `${label}: filled`)
    assert.equal(p.beyondOutline, undefined, `${label}: flagged beyond the outline`)
    if (p.part !== 'travel') {
      assert.ok(!marks.has(p.mark), `${label}: mark ${p.mark} shared by two lines`)
    }
    marks.add(p.mark)
  }
}

test('one flight of 14 risers over 3.25 m: its outline, 13 tread lines from the bottom edge, and the travel line', () => {
  const d = draw([{ type: 'flight', risers: 14, length: 3.25 }])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[0], [[-0.45, 0], [0.45, 0], [0.45, 3.25], [-0.45, 3.25]], 'outline')
  assertLines(d, [
    ...treadsAtY(0, -0.45, 0.45, ys(0, 0.25, 13)),
    outline(0, [-0.45, 3.25], [0.45, 3.25]),
    outline(0, [-0.45, 0], [-0.45, 3.25]),
    outline(0, [0.45, 0], [0.45, 3.25])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 3.25]], [[-0.1, 3.05], [0.1, 3.05]], 'travel')
  assertPaint(d, 'paint')
  assert.deepEqual(d.bounds, { minX: -0.45, minY: 0, maxX: 0.45, maxY: 3.25 })
})

/** Flight, left landing, flight: every line. */
const F_LEFT_F: Want[] = [
  ...FIRST,
  outline(null, [0.45, 0], [0.45, 2.4]),
  outline(0, [-0.45, 0], [-0.45, 1.5]),
  outline(null, [-1.95, 1.5], [0.45, 1.5]),
  outline(null, [-1.95, 2.4], [0.45, 2.4]),
  outline(2, [-1.95, 1.5], [-1.95, 2.4]),
  ...treadsAtX(2, 1.5, 2.4, [-0.45, -0.7, -0.95, -1.2, -1.45, -1.7], true)
]

test('flight, left landing, flight: the landing, the second flight going -x, its bottom edge a join tread', () => {
  const d = draw([F, left(), F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]], 'landing')
  assertRing(d.outlines[2], [[-0.45, 1.5], [-0.45, 2.4], [-1.95, 2.4], [-1.95, 1.5]], 'second flight')
  assertLines(d, F_LEFT_F, 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-1.95, 1.95]], [[-1.75, 1.85], [-1.75, 2.05]], 'travel')
  assertPaint(d, 'paint')
})

const U_LEFT: Want[] = [
  ...FIRST,
  outline(null, [0.45, 0], [0.45, 2.4]),
  outline(null, [-0.45, 0], [-0.45, 2.4]),
  outline(null, [-0.45, 1.5], [0.45, 1.5]),
  outline(null, [-1.35, 2.4], [0.45, 2.4]),
  outline(null, [-1.35, 0], [-1.35, 2.4]),
  outline(3, [-1.35, 0], [-0.45, 0]),
  ...treadsAtY(3, -1.35, -0.45, [1.5, 1.25, 1, 0.75, 0.5, 0.25], true)
]

test('the U stair (flight, two left landings, flight): the shared side is one line drawn once', () => {
  const d = draw([F, left(), left(), F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]], 'first landing')
  assertRing(d.outlines[2], [[-0.45, 1.5], [-0.45, 2.4], [-1.35, 2.4], [-1.35, 1.5]], 'second landing')
  assertRing(d.outlines[3], [[-1.35, 1.5], [-0.45, 1.5], [-0.45, 0], [-1.35, 0]], 'last flight')
  assertLines(d, U_LEFT, 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-0.9, 1.95], [-0.9, 0]], [[-1, 0.2], [-0.8, 0.2]], 'travel')
  assertNoCoincidence(d, 'U stair')
})

test('the right-handed U stair is the left one reflected, and no two lines coincide', () => {
  const d = draw([F, right(), right(), F])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 2.4], [0.45, 2.4]], 'first landing')
  assertRing(d.outlines[2], [[0.45, 1.5], [0.45, 2.4], [1.35, 2.4], [1.35, 1.5]], 'second landing')
  assertRing(d.outlines[3], [[0.45, 1.5], [1.35, 1.5], [1.35, 0], [0.45, 0]], 'last flight')
  const mirror = (p: P): P => [-p[0] === 0 ? 0 : -p[0], p[1]]
  assertLines(d, U_LEFT.map(w => ({ ...w, a: mirror(w.a), b: mirror(w.b) })), 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [0.9, 1.95], [0.9, 0]], [[1, 0.2], [0.8, 0.2]], 'travel')
  assertNoCoincidence(d, 'right U stair')
})

test('flight, left winder of 3 risers, flight: two winder lines from the inner corner at 30° and 60°', () => {
  const d = draw([F, { type: 'winder', turn: 'left', risers: 3 }, F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]], 'winder')
  assertLines(d, [
    ...FIRST,
    outline(null, [0.45, 0], [0.45, 2.4]),
    outline(0, [-0.45, 0], [-0.45, 1.5]),
    outline(null, [-1.95, 1.5], [0.45, 1.5]),
    outline(null, [-1.95, 2.4], [0.45, 2.4]),
    outline(2, [-1.95, 1.5], [-1.95, 2.4]),
    tread(1, [-0.45, 1.5], [0.45, 2.019615]),
    tread(1, [-0.45, 1.5], [0.069615, 2.4]),
    ...treadsAtX(2, 1.5, 2.4, [-0.45, -0.7, -0.95, -1.2, -1.45, -1.7], true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-1.95, 1.95]], [[-1.75, 1.85], [-1.75, 2.05]], 'travel')
})

test('flight, right winder of 3 risers, flight: the left winder reflected; the join edge is drawn once', () => {
  const d = draw([F, { type: 'winder', turn: 'right', risers: 3 }, F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 2.4], [0.45, 2.4]], 'winder')
  assertRing(d.outlines[2], [[0.45, 2.4], [0.45, 1.5], [1.95, 1.5], [1.95, 2.4]], 'second flight')
  assertLines(d, [
    ...FIRST,
    outline(null, [-0.45, 0], [-0.45, 2.4]),
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [1.95, 1.5]),
    outline(null, [-0.45, 2.4], [1.95, 2.4]),
    outline(2, [1.95, 1.5], [1.95, 2.4]),
    tread(1, [0.45, 1.5], [-0.45, 2.019615]),
    tread(1, [0.45, 1.5], [-0.069615, 2.4]),
    ...treadsAtX(2, 1.5, 2.4, [0.45, 0.7, 0.95, 1.2, 1.45, 1.7], true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [1.95, 1.95]], [[1.75, 1.85], [1.75, 2.05]], 'travel')
  assertNoCoincidence(d, 'right winder')
})

const STEP45: P = [0.25 * Math.SQRT1_2, 0.25 * Math.SQRT1_2]

test('flight, right landing at 45°, flight: the landing\'s corners, the travel vertex, the head along the turn', () => {
  const d = draw([F, right({ angle: 45 }), F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 1.872792], [-0.186396, 2.136396]], 'landing')
  assertRing(d.outlines[2], [[-0.186396, 2.136396], [0.45, 1.5], [1.51066, 2.56066], [0.874264, 3.197056]], 'second flight')
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-0.45, 0], [-0.45, 1.872792]),
    outline(null, [-0.45, 1.872792], [0.874264, 3.197056]),
    outline(2, [0.45, 1.5], [1.51066, 2.56066]),
    outline(2, [0.874264, 3.197056], [1.51066, 2.56066]),
    ...treadsAlong(2, [-0.186396, 2.136396], [0.45, 1.5], STEP45, 6, true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.686396], [1.192462, 2.878858]], [[0.98033, 2.808148], [1.121751, 2.666726]], 'travel')
})

const S6_LINES: Want[] = [
  ...FIRST,
  outline(0, [0.45, 0], [0.45, 1.5]),
  outline(null, [-0.45, 1.5], [0.45, 1.5]),
  outline(null, [-0.45, 0], [-0.45, 2.4]),
  outline(1, [-0.45, 2.4], [-0.318198, 2.268198]),
  outline(1, [0.318198, 1.631802], [0.45, 1.5]),
  outline(2, [0.318198, 1.631802], [1.378858, 2.692462]),
  outline(2, [0.742462, 3.328858], [1.378858, 2.692462]),
  outline(2, [-0.318198, 2.268198], [0.742462, 3.328858]),
  ...treadsAlong(2, [-0.318198, 2.268198], [0.318198, 1.631802], STEP45, 6, true)
]

test('a 45° landing wider than its upper limit: clamped with a note, a triangle, and the next flight\'s bottom edge a whole tread with overhangs', () => {
  const d = draw([F, right({ angle: 45, width: 1.5 }), F])
  assert.deepEqual(codes(d), ['exit-width-clamped'])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 2.4]], 'landing')
  assertRing(d.outlines[2], [[-0.318198, 2.268198], [0.318198, 1.631802], [1.378858, 2.692462], [0.742462, 3.328858]], 'next flight')
  assertLines(d, S6_LINES, 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [1.06066, 3.01066]], [[0.848528, 2.939949], [0.989949, 2.798528]], 'travel')
})

test('a 45° landing at 1.2728 m, within 1e-4 m of its limit: set to the limit silently, the same drawing', () => {
  const clamped = draw([F, right({ angle: 45, width: 1.5 }), F])
  const d = draw([F, right({ angle: 45, width: 1.2728 }), F])
  assert.deepEqual(codes(d), [])
  assert.deepEqual(d.primitives, clamped.primitives)
  assert.deepEqual(d.outlines, clamped.outlines)
  assert.deepEqual(d.travel, clamped.travel)
})

test('a 45° landing narrower than its lower limit: clamped, a triangle, its shorter exit edge inside the next flight\'s bottom tread', () => {
  const d = draw([F, right({ angle: 45, width: 0.6 }), F])
  assert.deepEqual(codes(d), ['exit-width-clamped'])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [0, 1.95]], 'landing')
  assertRing(d.outlines[2], [[-0.093198, 2.043198], [0.543198, 1.406802], [1.603858, 2.467462], [0.967462, 3.103858]], 'next flight')
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(0, [-0.45, 0], [-0.45, 1.5]),
    outline(1, [-0.45, 1.5], [0, 1.95]),
    outline(2, [0.543198, 1.406802], [1.603858, 2.467462]),
    outline(2, [0.967462, 3.103858], [1.603858, 2.467462]),
    outline(2, [-0.093198, 2.043198], [0.967462, 3.103858]),
    ...treadsAlong(2, [-0.093198, 2.043198], [0.543198, 1.406802], STEP45, 6, true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.5], [1.28566, 2.78566]], [[1.073528, 2.714949], [1.214949, 2.573528]], 'travel')
})

test('a staircase ending in a clamped 45° landing: the repeated travel vertex dropped, the head along the turn, inside the triangle', () => {
  const d = draw([F, right({ angle: 45, width: 1.5 })])
  assert.deepEqual(codes(d), ['exit-width-clamped'])
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-0.45, 0], [-0.45, 2.4]),
    outline(1, [-0.45, 2.4], [0.45, 1.5])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95]], [[-0.070711, 1.737868], [-0.212132, 1.879289]], 'travel')
})

test('a staircase ending in a 45° landing of 1.27 m (inside its range by 0.0028): not snapped, the travel line as computed', () => {
  const d = draw([F, right({ angle: 45, width: 1.27 })])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 2.396051], [-0.448026, 2.398026]], 'landing')
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-0.45, 0], [-0.45, 2.396051]),
    outline(1, [-0.45, 2.396051], [-0.448026, 2.398026]),
    outline(1, [-0.448026, 2.398026], [0.45, 1.5])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.948026], [0.000987, 1.949013]], [[-0.069723, 1.736881], [-0.211145, 1.878302]], 'travel')
})

test('a staircase ending in a 45° landing of its entry width: the head along the turn', () => {
  const d = draw([F, right({ angle: 45 })])
  assert.deepEqual(codes(d), [])
  assertTravel(d, [[0, 0], [0, 1.686396], [0.131802, 1.818198]], [[0.061091, 1.606066], [-0.08033, 1.747487]], 'travel')
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-0.45, 0], [-0.45, 1.872792]),
    outline(1, [-0.45, 1.872792], [-0.186396, 2.136396]),
    outline(1, [-0.186396, 2.136396], [0.45, 1.5])
  ], 'lines')
})

test('a 75° landing 6 m wide: clamped to 3.477333, its vertex on its exit midpoint, the head along the turn without straightening', () => {
  const d = draw([F, right({ angle: 75, width: 6 })])
  assert.deepEqual(codes(d), ['exit-width-clamped'])
  assert.match(d.notes[0].message, /3\.4773/)
  assertRing(d.outlines[1], [[0.45, 1.5], [-0.45, 1.5], [-0.45, 4.858846]], 'landing')
  assertTravel(d, [[0, 0], [0, 3.179423]], [[-0.167303, 3.031066], [-0.219067, 3.224252]], 'travel')
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-0.45, 0], [-0.45, 4.858846]),
    outline(1, [-0.45, 4.858846], [0.45, 1.5])
  ], 'lines')
})

test('the specification\'s straight stair (8 risers over 2 m, 1 m wide): 7 tread lines', () => {
  const d = draw([{ type: 'flight', risers: 8, length: 2 }], 1)
  assertRing(d.outlines[0], [[-0.5, 0], [0.5, 0], [0.5, 2], [-0.5, 2]], 'outline')
  assertLines(d, [
    ...treadsAtY(0, -0.5, 0.5, ys(0, 2 / 7, 7)),
    outline(0, [-0.5, 2], [0.5, 2]),
    outline(0, [-0.5, 0], [-0.5, 2]),
    outline(0, [0.5, 0], [0.5, 2])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 2]], [[-0.1, 1.8], [0.1, 1.8]], 'travel')
})

test('a one-riser flight: its outline and no tread line; the head 0.15 long', () => {
  const d = draw([{ type: 'flight', risers: 1, length: 0.3 }])
  assertLines(d, [
    outline(0, [-0.45, 0], [0.45, 0]),
    outline(0, [-0.45, 0.3], [0.45, 0.3]),
    outline(0, [-0.45, 0], [-0.45, 0.3]),
    outline(0, [0.45, 0], [0.45, 0.3])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 0.3]], [[-0.075, 0.15], [0.075, 0.15]], 'travel')
})

test('arrowhead sizes: half the depth of a short flight, the 0.05 floor, the floor at half a narrow stair\'s width', () => {
  const short = draw([{ type: 'flight', risers: 3, length: 0.15 }])
  assertLines(short, [
    ...treadsAtY(0, -0.45, 0.45, [0, 0.075]),
    outline(0, [-0.45, 0.15], [0.45, 0.15]),
    outline(0, [-0.45, 0], [-0.45, 0.15]),
    outline(0, [0.45, 0], [0.45, 0.15])
  ], '0.15 long lines')
  assertTravel(short, [[0, 0], [0, 0.15]], [[-0.0375, 0.075], [0.0375, 0.075]], '0.15 long')
  const shorter = draw([{ type: 'flight', risers: 2, length: 0.06 }])
  assertLines(shorter, [
    tread(0, [-0.45, 0], [0.45, 0]),
    outline(0, [-0.45, 0.06], [0.45, 0.06]),
    outline(0, [-0.45, 0], [-0.45, 0.06]),
    outline(0, [0.45, 0], [0.45, 0.06])
  ], '0.06 long lines')
  assertTravel(shorter, [[0, 0], [0, 0.06]], [[-0.025, 0.01], [0.025, 0.01]], '0.06 long')
  const narrow = draw([{ type: 'flight', risers: 5, length: 1 }], 0.04)
  assertLines(narrow, [
    ...treadsAtY(0, -0.02, 0.02, [0, 0.25, 0.5, 0.75]),
    outline(0, [-0.02, 1], [0.02, 1]),
    outline(0, [-0.02, 0], [-0.02, 1]),
    outline(0, [0.02, 0], [0.02, 1])
  ], '0.04 wide lines')
  assertTravel(narrow, [[0, 0], [0, 1]], [[-0.01, 0.98], [0.01, 0.98]], '0.04 wide')
})

test('a segment of unknown type between two flights: dropped with a note naming it, the flights joined straight on', () => {
  const d = draw([F, { type: 'spiral' }, F])
  assert.deepEqual(codes(d), ['segment-dropped'])
  assert.match(d.notes[0].message, /Segment 1 /)
  assert.equal(d.outlines.length, 3)
  assert.equal(d.outlines[1], null)
  assertRing(d.outlines[2], [[-0.45, 1.5], [0.45, 1.5], [0.45, 3], [-0.45, 3]], 'second flight')
  assertLines(d, [
    ...FIRST,
    outline(null, [0.45, 0], [0.45, 3]),
    outline(null, [-0.45, 0], [-0.45, 3]),
    outline(2, [-0.45, 3], [0.45, 3]),
    ...treadsAtY(2, -0.45, 0.45, ys(1.5, 0.25, 6), true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 3]], [[-0.1, 2.8], [0.1, 2.8]], 'travel')
})

test('a straight landing of 5e-7 m between two flights: not drawn, so the flights meet on one line', () => {
  const d = draw([F, { type: 'landing', turn: 'none', length: 5e-7 }, F])
  assert.deepEqual(codes(d), [])
  assert.equal(d.outlines[1], null)
  assertRing(d.outlines[2], [[-0.45, 1.5], [0.45, 1.5], [0.45, 3], [-0.45, 3]], 'second flight')
  assertLines(d, [
    ...FIRST,
    outline(null, [0.45, 0], [0.45, 3]),
    outline(null, [-0.45, 0], [-0.45, 3]),
    outline(2, [-0.45, 3], [0.45, 3]),
    ...treadsAtY(2, -0.45, 0.45, ys(1.5, 0.25, 6), true)
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 3]], [[-0.1, 2.8], [0.1, 2.8]], 'travel')
})

test('a 0.01° left winder of 200 risers: a thin triangle, 199 winder lines from the inner corner, the next flight\'s bottom edge a join', () => {
  const d = draw([F, { type: 'winder', turn: 'left', angle: 0.01, risers: 200 }, F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 1.500157]], 'winder')
  const lines = linesOf(d)
  const winder = lines.filter(l => l.segment === 1 && l.part === 'tread')
  assert.equal(winder.length, 199)
  for (const l of winder) {
    assert.ok(samePoint(l.from, { x: -0.45, y: 1.5 }) || samePoint(l.to, { x: -0.45, y: 1.5 }), 'from the inner corner')
    const end = samePoint(l.from, { x: -0.45, y: 1.5 }) ? l.to : l.from
    assert.ok(Math.abs(end.x - 0.45) < 1e-6 && end.y > 1.5 && end.y < 1.500158, `ends on the far edge: ${end.x}, ${end.y}`)
    assert.equal(l.join, undefined)
  }
  assertLines(d, [
    ...FIRST,
    outline(0, [0.45, 0], [0.45, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(0, [-0.45, 0], [-0.45, 1.5]),
    outline(1, [0.45, 1.5], [0.45, 1.500157]),
    outline(2, [0.449738, 3.000157], [0.45, 1.500157]),
    outline(2, [-0.450262, 3], [0.449738, 3.000157]),
    outline(2, [-0.450262, 3], [-0.45, 1.5]),
    ...treadsAlong(2, [-0.45, 1.5], [0.45, 1.500157], [-0.25 * Math.sin(0.01 * Math.PI / 180), 0.25 * Math.cos(0.01 * Math.PI / 180)], 6, true),
    ...winder.map(l => tread(1, [l.from.x, l.from.y], [l.to.x, l.to.y]))
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.5], [-0.000262, 3.000079]], [[-0.100227, 2.800061], [0.099773, 2.800096]], 'travel')
})

test('a flight of 5e-7 m then a 45° landing: the landing is drawn first, at its own width, with no clamp; the flight alone draws nothing', () => {
  const d = draw([{ type: 'flight', risers: 3, length: 5e-7, width: 3 }, left({ angle: 45, width: 0.9 })])
  assert.deepEqual(codes(d), [])
  assert.equal(d.outlines[0], null)
  assertRing(d.outlines[1], [[-0.45, 0], [0.45, 0], [0.45, 0.372792], [0.186396, 0.636396]], 'landing')
  assertLines(d, [
    outline(1, [-0.45, 0], [0.45, 0]),
    outline(1, [0.45, 0], [0.45, 0.372792]),
    outline(1, [0.45, 0.372792], [0.186396, 0.636396]),
    outline(1, [0.186396, 0.636396], [-0.45, 0])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 0.186396], [-0.131802, 0.318198]], [[-0.061091, 0.106066], [0.08033, 0.247487]], 'travel')
  const alone = noSafetyNet(drawOfpStair({ width: 0.9, segments: [{ type: 'flight', risers: 3, length: 5e-7, width: 3 }] }))
  assert.deepEqual(alone, { primitives: [], notes: [alone.notes[0]], bounds: null, outlines: [], travel: [] })
  assert.deepEqual(codes(alone), ['not-drawn'])
})

test('a flight and four left landings (a walk over itself): five outlines, six outline lines, the travel line retracing its first leg', () => {
  const d = draw([F, left(), left(), left(), left()])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[0], [[-0.45, 0], [0.45, 0], [0.45, 1.5], [-0.45, 1.5]], '0')
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]], '1')
  assertRing(d.outlines[2], [[-0.45, 1.5], [-0.45, 2.4], [-1.35, 2.4], [-1.35, 1.5]], '2')
  assertRing(d.outlines[3], [[-0.45, 1.5], [-1.35, 1.5], [-1.35, 0.6], [-0.45, 0.6]], '3')
  assertRing(d.outlines[4], [[-0.45, 1.5], [-0.45, 0.6], [0.45, 0.6], [0.45, 1.5]], '4')
  assertLines(d, [
    ...FIRST,
    outline(null, [0.45, 0], [0.45, 2.4]),
    outline(null, [-0.45, 0], [-0.45, 2.4]),
    outline(null, [-1.35, 0.6], [-1.35, 2.4]),
    outline(null, [-1.35, 2.4], [0.45, 2.4]),
    outline(null, [-1.35, 1.5], [0.45, 1.5]),
    outline(null, [-1.35, 0.6], [0.45, 0.6])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-0.9, 1.95], [-0.9, 1.05], [0, 1.05], [0, 1.5]], [[-0.1, 1.3], [0.1, 1.3]], 'travel')
})

test('a two-storey dog-leg: the last flight lies on the first, so its tread lines are clipped away', () => {
  const d = draw([F, left(), left(), F, left(), left(), F])
  assert.deepEqual(codes(d), [])
  assertRing(d.outlines[3], [[-1.35, 1.5], [-0.45, 1.5], [-0.45, 0], [-1.35, 0]], 'second flight')
  assertRing(d.outlines[4], [[-0.45, 0], [-1.35, 0], [-1.35, -0.9], [-0.45, -0.9]], 'third landing')
  assertRing(d.outlines[5], [[-0.45, 0], [-0.45, -0.9], [0.45, -0.9], [0.45, 0]], 'fourth landing')
  assertRing(d.outlines[6], [[-0.45, 0], [0.45, 0], [0.45, 1.5], [-0.45, 1.5]], 'last flight')
  assertLines(d, [
    ...FIRST,
    ...treadsAtY(3, -1.35, -0.45, [1.5, 1.25, 1, 0.75, 0.5, 0.25], true),
    outline(null, [0.45, -0.9], [0.45, 2.4]),
    outline(null, [-0.45, -0.9], [-0.45, 2.4]),
    outline(null, [-1.35, -0.9], [-1.35, 2.4]),
    outline(null, [-1.35, 2.4], [0.45, 2.4]),
    outline(null, [-1.35, -0.9], [0.45, -0.9]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-1.35, 0], [-0.45, 0])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-0.9, 1.95], [-0.9, -0.45], [0, -0.45], [0, 1.5]], [[-0.1, 1.3], [0.1, 1.3]], 'travel')
})

test('flight, two left and four right landings, flight: eight outlines, the travel line retracing its third leg', () => {
  const d = draw([F, left(), left(), right(), right(), right(), right(), F])
  assert.deepEqual(codes(d), [])
  const rings: P[][] = [
    [[-0.45, 0], [0.45, 0], [0.45, 1.5], [-0.45, 1.5]],
    [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]],
    [[-0.45, 1.5], [-0.45, 2.4], [-1.35, 2.4], [-1.35, 1.5]],
    [[-1.35, 1.5], [-0.45, 1.5], [-0.45, 0.6], [-1.35, 0.6]],
    [[-1.35, 1.5], [-1.35, 0.6], [-2.25, 0.6], [-2.25, 1.5]],
    [[-1.35, 1.5], [-2.25, 1.5], [-2.25, 2.4], [-1.35, 2.4]],
    [[-1.35, 1.5], [-1.35, 2.4], [-0.45, 2.4], [-0.45, 1.5]],
    [[-0.45, 1.5], [-1.35, 1.5], [-1.35, 0], [-0.45, 0]]
  ]
  rings.forEach((r, i) => assertRing(d.outlines[i], r, `outline ${i}`))
  assertLines(d, [
    ...FIRST,
    ...treadsAtY(7, -1.35, -0.45, [1.5, 1.25, 1, 0.75, 0.5, 0.25], true),
    outline(7, [-1.35, 0], [-0.45, 0]),
    outline(null, [0.45, 0], [0.45, 2.4]),
    outline(null, [-0.45, 0], [-0.45, 2.4]),
    outline(null, [-1.35, 0], [-1.35, 2.4]),
    outline(null, [-2.25, 0.6], [-2.25, 2.4]),
    outline(null, [-2.25, 2.4], [0.45, 2.4]),
    outline(null, [-2.25, 1.5], [-1.35, 1.5]),
    outline(null, [-0.45, 1.5], [0.45, 1.5]),
    outline(null, [-2.25, 0.6], [-0.45, 0.6])
  ], 'lines')
  assertTravel(d, [[0, 0], [0, 1.95], [-0.9, 1.95], [-0.9, 1.05], [-1.8, 1.05], [-1.8, 1.95], [-0.9, 1.95], [-0.9, 0]], [[-1, 0.2], [-0.8, 0.2]], 'travel')
})

test('placed at (1, 1) facing 90° (east), the left-turning stair\'s travel line runs east then north', () => {
  const d = draw([F, left(), F])
  const at: Placement = { origin: { x: 1, y: 1 }, rotation: 90, mirror: false }
  assertLines(d, F_LEFT_F, 'lines, in its own frame')
  assertPoints(d.travel.map(p => placePoint(at, p)), [[1, 1], [2.95, 1], [2.95, 2.95]], 'placed travel')
})

test('a branching stair as three staircases, each placed at its own start: outlines and travel lines meet on the landing', () => {
  const main = draw([{ type: 'flight', risers: 8, length: 1.75 }, { type: 'landing', turn: 'none', length: 1.2 }], 1.2)
  const side = draw([{ type: 'flight', risers: 8, length: 2 }], 1)
  const place = (o: P, rotation: number) => (p: Vec): Vec => placePoint({ origin: v(o), rotation, mirror: false }, p)
  const m = place([2, 0], 0)
  const l = place([1.4, 2.35], 270)
  const r = place([2.6, 2.35], 90)
  assertRing(main.outlines[0]?.map(m), [[1.4, 0], [2.6, 0], [2.6, 1.75], [1.4, 1.75]], 'main flight')
  // In the main staircase's own frame: the flight's top edge is shared with
  // a landing, not a flight, so it is an outline line of neither segment.
  assertLines(main, [
    ...treadsAtY(0, -0.6, 0.6, ys(0, 0.25, 7)),
    outline(null, [-0.6, 1.75], [0.6, 1.75]),
    outline(null, [-0.6, 0], [-0.6, 2.95]),
    outline(null, [0.6, 0], [0.6, 2.95]),
    outline(1, [-0.6, 2.95], [0.6, 2.95])
  ], 'main lines')
  assertLines(side, [
    ...treadsAtY(0, -0.5, 0.5, ys(0, 2 / 7, 7)),
    outline(0, [-0.5, 2], [0.5, 2]),
    outline(0, [-0.5, 0], [-0.5, 2]),
    outline(0, [0.5, 0], [0.5, 2])
  ], 'side lines')
  assertRing(main.outlines[1]?.map(m), [[1.4, 1.75], [2.6, 1.75], [2.6, 2.95], [1.4, 2.95]], 'landing')
  assertPoints(main.travel.map(m), [[2, 0], [2, 2.95]], 'main travel')
  assertRing(side.outlines[0]?.map(l), [[1.4, 1.85], [1.4, 2.85], [-0.6, 2.85], [-0.6, 1.85]], 'left flight')
  assertPoints(side.travel.map(l), [[1.4, 2.35], [-0.6, 2.35]], 'left travel')
  assertRing(side.outlines[0]?.map(r), [[2.6, 2.85], [2.6, 1.85], [4.6, 1.85], [4.6, 2.85]], 'right flight')
  assertPoints(side.travel.map(r), [[2.6, 2.35], [4.6, 2.35]], 'right travel')
})

test('SimpleDraw\'s staircase: a flight of k + 1 risers with no arrow, moved down by half its length, has SimpleDraw\'s box and tread lines', () => {
  for (const [k, w, l] of [[12, 1, 3], [1, 1, 3], [5, 0.8, 2.2], [20, 1.2, 4.5]]) {
    const d = noSafetyNet(drawStair({ width: w, segments: [{ type: 'flight', risers: k + 1, length: l }], arrow: false }))
    assert.equal(d.primitives.filter(p => p.part === 'travel').length, 0, 'no travel line')
    assert.deepEqual(d.travel, [])
    const box = d.outlines[0]?.map(p => ({ x: p.x, y: p.y - l / 2 }))
    assertRing(box, [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]], `box ${k}`)
    const treadYs = linesOf(d).filter(x => x.part === 'tread').map(x => x.from.y - l / 2).filter(y => Math.abs(y + l / 2) > 1e-9).sort((a, b) => a - b)
    const simpleDraw = Array.from({ length: k - 1 }, (_, i) => l / 2 - (i + 1) * l / k).sort((a, b) => a - b)
    assert.equal(treadYs.length, simpleDraw.length, `tread count ${k}`)
    treadYs.forEach((y, i) => assert.ok(Math.abs(y - simpleDraw[i]) < 1e-9, `tread ${i} of ${k}: ${y} vs ${simpleDraw[i]}`))
  }
})

test('the generic layer draws the same staircase as the OpenFloorPlan layer', () => {
  const segments = [F, left({ angle: 60 }), { type: 'winder', turn: 'right', risers: 4, angle: 30, width: 1 }, F] as const
  const generic = noSafetyNet(drawStair({ width: 0.9, segments: segments as unknown as StairParams['segments'] }))
  assert.deepEqual(generic, draw([...segments]))
})

test('paint: the stroke, width and dash apply to every line, the arrow included; nothing is filled', () => {
  const d = noSafetyNet(drawOfpStair({ width: 0.9, segments: [F] }, { stroke: '#123456', width: 0.02, dash: 'dashed', fill: '#ff0000' }))
  for (const p of d.primitives) {
    assert.ok(p.kind !== 'text')
    assert.deepEqual(p.stroke, { color: '#123456', width: 0.02, dash: 'dashed' })
    assert.equal(p.fill, undefined)
  }
})

test('marks: each line its own mark, the travel line and its head one, numbered from 0 in drawing order', () => {
  const d = draw([F, left(), F])
  const marks = d.primitives.map(p => p.mark)
  const travel = d.primitives.findIndex(p => p.part === 'travel')
  assert.deepEqual(marks, [...marks.slice(0, travel + 1), marks[travel], ...marks.slice(travel + 2)])
  assert.deepEqual([...new Set(marks)], Array.from({ length: new Set(marks).size }, (_, i) => i))
  // Lines on segments' edges come first, then the travel line, then the interior tread lines.
  const parts = d.primitives.map(p => p.part === 'travel' ? 'T' : (p.kind === 'line' && p.part === 'tread' && p.join !== true && !(Math.abs(p.from.y) < 1e-9 && Math.abs(p.to.y) < 1e-9)) ? 'i' : 'e')
  assert.match(parts.join(''), /^e+TTi+$/)
})

// The OpenFloorPlan layer's reading of segments.

const ofp = (segments: unknown[], width: unknown = 0.9): StairDrawing =>
  noSafetyNet(drawOfpStair({ width, segments } as unknown as OfpStairInput))

test('a landing with no turn is straight; an unknown turn is straight with unknown-value; then a missing length drops it', () => {
  assert.deepEqual(codes(ofp([F, { type: 'landing', length: 1 }])), [])
  const d = ofp([F, { type: 'landing', turn: 'around', length: 1 }])
  assert.deepEqual(codes(d), ['unknown-value'])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.5], [-0.45, 2.5]], 'landing')
  assert.deepEqual(codes(ofp([F, { type: 'landing', turn: 'around' }])), ['unknown-value', 'segment-dropped'])
})

test('a winder whose turn is not left or right, a flight with no length or risers below 0.5, and an entry that is not an object are dropped', () => {
  const d = ofp([F, { type: 'winder', turn: 'none', risers: 3 }, { type: 'flight', risers: 3 }, { type: 'flight', risers: 0.4, length: 1 }, 'flight', null, F])
  assert.deepEqual(codes(d), ['segment-dropped', 'segment-dropped', 'segment-dropped', 'segment-dropped', 'segment-dropped'])
  assert.deepEqual(d.notes.map(n => /Segment (\d+) /.exec(n.message)?.[1]), ['1', '2', '3', '4', '5'])
  assert.deepEqual(d.outlines.map(o => o !== null), [true, false, false, false, false, false, true])
  assert.deepEqual(codes(ofp([F, { type: 'flight', risers: 3, length: 0 }])), ['segment-dropped'])
})

test('risers are rounded with invalid-value; a turn\'s length and a straight segment\'s angle are ignored', () => {
  const d = ofp([{ type: 'flight', risers: 6.6, length: 1.5, angle: 45 }, left({ length: 7 })])
  assert.deepEqual(codes(d), ['invalid-value'])
  assert.equal(linesOf(d).filter(l => l.part === 'tread').length, 6)
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 2.4], [-0.45, 2.4]], 'landing')
})

test('a segment width that is not a positive number takes the staircase\'s, with invalid-value', () => {
  const d = ofp([{ ...F, width: -1 }, { ...F, width: 'wide' }])
  assert.deepEqual(codes(d), ['invalid-value', 'invalid-value'])
  assertRing(d.outlines[1], [[-0.45, 1.5], [0.45, 1.5], [0.45, 3], [-0.45, 3]], 'second flight')
})

test('the angle rule, in both layers: 0.005° is drawn at 0.01° without a note; 0, 120 and NaN are drawn at 90° with invalid-value', () => {
  for (const drawIt of [(s: unknown[]) => ofp(s), (s: unknown[]) => noSafetyNet(drawStair({ width: 0.9, segments: s } as unknown as StairParams))]) {
    const tiny = drawIt([F, left({ angle: 0.005 }), F])
    assert.deepEqual(codes(tiny), [])
    assert.deepEqual(tiny.outlines, drawIt([F, left({ angle: 0.01 }), F]).outlines)
    for (const angle of [0, 120, Number.NaN]) {
      const d = drawIt([F, left({ angle }), F])
      assert.deepEqual(codes(d), ['invalid-value'])
      assert.deepEqual(d.outlines, drawIt([F, left(), F]).outlines)
    }
  }
})

test('an unusable staircase width, or segments that are not a list, draw nothing with invalid-value; no segments draws nothing with not-drawn', () => {
  for (const [input, code] of [[{ width: 0, segments: [F] }, 'invalid-value'], [{ width: 0.9, segments: {} }, 'invalid-value'], [{ width: 0.9, segments: [] }, 'not-drawn'], [{ width: 0.9, segments: [{ type: 'spiral' }] }, 'not-drawn']] as const) {
    const d = noSafetyNet(drawOfpStair(input as unknown as OfpStairInput))
    assert.deepEqual(d.primitives, [])
    assert.deepEqual(d.outlines, [])
    assert.deepEqual(d.travel, [])
    assert.equal(d.bounds, null)
    assert.equal(codes(d)[codes(d).length - 1], code)
  }
})

test('more than 1000 segments: the first 1000 drawn, outlines 1000 long, one count-capped note', () => {
  const d = ofp(Array.from({ length: 1005 }, () => ({ type: 'landing', turn: 'none', length: 0.1 })))
  assert.deepEqual(codes(d), ['count-capped'])
  assert.equal(d.outlines.length, 1000)
  assertPoints(d.travel, [[0, 0], [0, 100]], 'travel')
})

test('the generic layer takes a flight of length 0 as drawn as nothing; with arrow false, no travel line', () => {
  const d = noSafetyNet(drawStair({ width: 0.9, segments: [F as never, { type: 'flight', risers: 3, length: 0 }, F as never] }))
  assert.deepEqual(codes(d), [])
  assert.equal(d.outlines[1], null)
  assertRing(d.outlines[2], [[-0.45, 1.5], [0.45, 1.5], [0.45, 3], [-0.45, 3]], 'second flight')
  const plain = noSafetyNet(drawStair({ width: 0.9, segments: [F as never], arrow: false }))
  assert.equal(plain.primitives.filter(p => p.part === 'travel').length, 0)
  assert.deepEqual(plain.travel, [])
})
