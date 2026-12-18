// Every public function, called with seeded random inputs drawn from the
// guard's table: NaN, infinities, negatives, huge counts and lengths, wrong
// types, unknown strings, another kind's operations, missing properties and
// containers, and no input at all. None may throw or trip a safety net, and
// every drawing stays within the library's limits.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawDoor, drawOfpCompass, drawOfpItem, drawOfpOpening, drawOfpScaleBar, drawOfpStair, drawStair, drawWindow, formatScaleBarLabels, NOTE_CODES, writeSvgDocument, writeSvgFragment } from '../../src/index.ts'
import type { DashName, OfpStairSegment, PartName, Primitive, StairDrawing, SymbolDrawing } from '../../src/index.ts'
import { noSafetyNet, rng } from '../lib/check.ts'
import { coincidences, describeCoincidence } from '../lib/coincidence.ts'
import { ITEM_TYPES } from '../../src/ofp/items.ts'
import { MAX_LENGTH } from '../../src/guard.ts'

const CALLS = 2000

function picker (seed: number): { pick: <T>(xs: readonly T[]) => T, chance: (p: number) => boolean, random: () => number } {
  const random = rng(seed)
  return {
    random,
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)],
    chance: (p: number) => random() < p
  }
}

const WILD: readonly unknown[] = [Number.NaN, Infinity, -Infinity, -1, -0.5, 0, 1e-12, 1e9, 1e12, '1', null, {}, [], true, undefined]
const LENGTHS = [0.01, 0.03, 0.05, 0.06, 0.08, 0.2, 0.8, 1.2, 1.6, 2, 2.4]
const WALL = [0, 0.005, 0.01, 0.025, 0.05, 0.15, 0.3]
const COUNTS: readonly unknown[] = [undefined, 1, 2, 3, 4, 5, 8, 2.5, 0.3, 0]
const DOOR_OPS = ['swing', 'doubleActing', 'pocket', 'sliding', 'slidingFace', 'folding', 'verticalSliding', 'rollUp', 'revolving']
const WINDOW_OPS = ['fixed', 'sideHung', 'topHung', 'bottomHung', 'tiltAndTurn', 'pivot', 'sliding', 'verticalSliding']

function checkDrawing (d: SymbolDrawing, label: string): void {
  noSafetyNet(d, label)
  assert.ok(d.primitives.length <= 20_000, `${label}: ${d.primitives.length} primitives`)
  assert.ok(d.notes.filter(n => n.code === 'count-capped').length <= 1, `${label}: more than one count-capped`)
  for (const n of d.notes) assert.ok(NOTE_CODES.includes(n.code) && typeof n.message === 'string' && n.message.length > 0, `${label}: note ${JSON.stringify(n)}`)
  for (const p of d.primitives) if (p.kind === 'arc' || p.kind === 'circle') assert.ok(p.radius >= 0, `${label}: negative radius`)
  assert.equal(d.bounds === null, d.primitives.length === 0, `${label}: bounds`)
}

test('drawOfpOpening: 2,000 seeded random calls', () => {
  const { pick, chance } = picker(11)
  for (let i = 0; i < CALLS; i++) {
    const wild = <T>(sane: () => T, p = 0.08): unknown => chance(p) ? pick(WILD) : sane()
    const extreme = chance(0.01)
    let input: unknown = {
      kind: wild(() => pick(['door', 'gate', 'window', 'doorway', 'hatch'])),
      width: extreme ? pick([1e6, 1e12, 5e5]) : wild(() => pick([...LENGTHS, 0.03, 0.06])),
      wall: chance(0.04) ? pick(WILD) : { leftWidth: wild(() => pick(WALL), 0.04), rightWidth: wild(() => pick(WALL), 0.04), height: wild(() => pick([1, 2, 2.4, 3]), 0.04) },
      sillHeight: wild(() => pick([0, 0.8, 0.9, 1.5]), 0.04),
      cutHeight: wild(() => pick([1.2, -1, 0.5, 3]), 0.04),
      jambs: chance(0.3) ? wild(() => ({ start: pick([true, false, undefined, 'no']), end: pick([true, false, undefined]) })) : undefined,
      height: chance(0.3) ? wild(() => pick([0.6, 1.2, 2, 2.5])) : undefined,
      inset: chance(0.3) ? wild(() => pick([0, 0.02, 0.05, 0.5])) : undefined,
      insetFace: chance(0.3) ? pick(['left', 'right', 'middle', 3]) : undefined,
      operation: chance(0.85) ? pick([...DOOR_OPS, ...WINDOW_OPS, 'trapdoor', 4, null]) : undefined,
      leaves: extreme ? pick([1e9, 1000, 5000]) : chance(0.7) ? wild(() => pick(COUNTS)) : undefined,
      glazed: chance(0.3) ? pick([true, false, 'yes']) : undefined,
      leafConstruction: chance(0.3) ? pick(['solid', 'open', 'mesh']) : undefined,
      hingeEnd: chance(0.5) ? pick(['start', 'end', 'top']) : undefined,
      swingSide: chance(0.5) ? pick(['left', 'right', 'up']) : undefined,
      openAngle: chance(0.5) ? wild(() => pick([0, 30, 45, 90, 179, 180, 270, 360, 400, -10])) : undefined,
      openFraction: chance(0.5) ? wild(() => pick([0, 0.25, 0.5, 1, 1.5, -1])) : undefined
    }
    if (chance(0.01)) input = pick([undefined, null, 3, 'door', []])
    const label = `call ${i}: ${JSON.stringify(input)}`
    checkDrawing(drawOfpOpening(input as never, chance(0.2) ? { fill: pick([null, '#123456']), background: pick([null, '#eeeeee', undefined]), width: pick([0.005, 0.02, -1, Number.NaN]) } : undefined), label)
  }
})

test('drawOfpOpening: revolving doors 0.03 and 0.06 wide, and the largest inputs, stay bounded', () => {
  const wall = { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 }
  for (const width of [0.03, 0.06]) checkDrawing(drawOfpOpening({ kind: 'door', operation: 'revolving', width, wall, sillHeight: 0, cutHeight: 1.2 }), `revolving ${width}`)
  const gate = drawOfpOpening({ kind: 'gate', width: 1e12, leaves: 1e9, wall, sillHeight: 0, cutHeight: 1.2 })
  checkDrawing(gate, 'the widest railing gate')
  assert.deepEqual(gate.notes.map(n => n.code), ['invalid-value', 'count-capped'])
  assert.ok(gate.primitives.length > 19_000)
})

test('drawOfpCompass: 2,000 seeded random calls', () => {
  const { pick, chance } = picker(17)
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.1): unknown => chance(p) ? pick(WILD) : sane()
    let input: unknown = {
      size: chance(0.02) ? pick([1e6, 1e12, 1e-300]) : wild(() => pick([0.05, 0.3, 0.8, 2, 12])),
      symbol: chance(0.6) ? pick(['rose', 'arrow', 'star', 3, null]) : undefined,
      northAngle: chance(0.9) ? wild(() => pick([0, 30, 90, 359.9, 360, -45, 1e9, -1e-300, null])) : undefined
    }
    if (chance(0.01)) input = pick([undefined, null, 3, 'rose', []])
    const paint = chance(0.3)
      ? { fill: pick([null, '#123456', 4]), background: pick([null, '#eeeeee', undefined]), width: pick([0.005, 0.02, -1, Number.NaN, 1e9]), side: pick(['inside', 'outside', 'middle', undefined]), dash: pick(['dashed', 'wavy', undefined]) }
      : undefined
    checkDrawing(drawOfpCompass(input as never, paint as never), `call ${i}: ${JSON.stringify(input)}`)
  }
})

test('drawOfpItem: 2,000 seeded random calls, inside the rectangle whenever a symbol is drawn', () => {
  const { pick, chance } = picker(23)
  const SIZES = [1e-12, 1e-5, 0.02, 0.05, 0.2, 0.3, 0.45, 0.6, 0.9, 1.4, 2, 3, 12]
  const seen = new Set<unknown>()
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.08): unknown => chance(p) ? pick(WILD) : sane()
    const size = (): unknown => chance(0.02) ? pick([MAX_LENGTH, 2 * MAX_LENGTH, 1e12, 1e-300]) : wild(() => pick(SIZES))
    let input: unknown = {
      type: chance(0.9) ? pick(ITEM_TYPES) : pick(['hotTub', '', 3, null, undefined]),
      width: size(),
      depth: size()
    }
    if (chance(0.01)) input = pick([undefined, null, 3, 'bed', []])
    const paint = chance(0.4)
      ? { width: pick([0.005, 0.01, 0.02, 0.03, -1, Number.NaN, 1e9, undefined]), side: pick(['inside', 'centered', 'outside', 'middle', 3, undefined]), dash: pick(['dashed', 'wavy', undefined]), fill: pick([null, '#123456', undefined]) }
      : undefined
    const label = `call ${i}: ${JSON.stringify(input)} ${JSON.stringify(paint)}`
    seen.add((input as { type?: unknown } | null)?.type)
    const d = drawOfpItem(input as never, paint as never)
    checkDrawing(d, label)
    const x = input as { width?: unknown, depth?: unknown } | null
    if (d.bounds !== null && typeof x?.width === 'number' && typeof x.depth === 'number') {
      const w = Math.min(x.width, MAX_LENGTH)
      const depth = Math.min(x.depth, MAX_LENGTH)
      const tol = 1e-9 * Math.max(1, w, depth)
      const b = d.bounds
      assert.ok(b.minX >= -w / 2 - tol && b.maxX <= w / 2 + tol && b.minY >= -depth / 2 - tol && b.maxY <= depth / 2 + tol, `${label}: outside its rectangle`)
    }
  }
  assert.deepEqual(ITEM_TYPES.filter(t => !seen.has(t)), [], 'every item type is drawn')
})

const UNIT_VALUES: readonly unknown[] = ['m', 'cm', 'mm', 'ft', 'in', 'ftIn', 'yd', '', 3, null]

test('drawOfpScaleBar: 2,000 seeded random calls', () => {
  const { pick, chance, random } = picker(18)
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.1): unknown => chance(p) ? pick(WILD) : sane()
    const divisions = chance(0.02) ? pick([1e9, 1000, 5000]) : chance(0.8) ? wild(() => pick([1, 2, 3, 4, 5, 10, 21, 100, 2.5, 0.3])) : undefined
    let input: unknown = {
      length: chance(0.02) ? pick([1e6, 1e12, 1e-300, 5e-7]) : wild(() => pick([0.01, 0.3, 1, 2, 3.048, 10, 100])),
      divisions,
      units: chance(0.6) ? pick(UNIT_VALUES) : undefined,
      displayUnits: chance(0.4) ? pick(UNIT_VALUES) : undefined,
      labels: chance(0.2)
        ? pick([undefined, 'x', [1, 2], Array.from({ length: Math.floor(random() * 6) }, (_, k) => `L${k}`), Array.from({ length: chance(0.1) ? 100_000 : 5 }, () => 'x')])
        : undefined
    }
    if (chance(0.01)) input = pick([undefined, null, 3, 'bar', []])
    const paint = chance(0.3)
      ? { fill: pick([null, '#123456', 4]), background: pick([null, '#eeeeee', undefined]), width: pick([0.005, 0.02, -1, Number.NaN, 1e9]), side: pick(['inside', 'middle', undefined]), dash: pick(['dashed', 'wavy', undefined]) }
      : undefined
    const label = `call ${i}: ${String(JSON.stringify(input)).slice(0, 400)}`
    const d = drawOfpScaleBar(input as never, paint as never)
    checkDrawing(d, label)
    assert.ok(d.primitives.filter(p => p.kind === 'text').length <= 1001, `${label}: labels`)
  }
})

test('formatScaleBarLabels: 2,000 seeded random calls', () => {
  const { pick, chance } = picker(19)
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.15): unknown => chance(p) ? pick(WILD) : sane()
    const args = [
      wild(() => pick([1e-9, 0.01, 0.3, 2, 3.048, 1e5, 1e6, 1e12])),
      wild(() => pick([1, 2, 3, 4, 20, 21, 1000, 1e9, 2.5])),
      pick(UNIT_VALUES)
    ]
    const label = `call ${i}: ${JSON.stringify(args)}`
    const out = formatScaleBarLabels(...(args as [number, number, string]))
    assert.ok(Array.isArray(out.labels) && out.labels.length <= 1001 && out.labels.every(s => typeof s === 'string' && !/NaN|Infinity|undefined/.test(s)), label)
    assert.ok(out.notes.every(n => NOTE_CODES.includes(n.code) && n.code !== 'internal-error'), `${label}: ${JSON.stringify(out.notes)}`)
  }
})

const DOOR_KINDS = ['hinged', 'opening', 'arch', 'pocket', 'slidingFront', 'slidingInOpening', 'bifold', 'verticalSliding', 'doubleActing', 'rollUp', 'revolving']

test('drawDoor: 2,000 seeded random calls', () => {
  const { pick, chance } = picker(12)
  for (let i = 0; i < CALLS; i++) {
    const wild = <T>(sane: () => T, p = 0.06): unknown => chance(p) ? pick(WILD) : sane()
    const extreme = chance(0.01)
    let params: unknown = {
      width: extreme ? pick([1e6, 1e12]) : wild(() => pick(LENGTHS)),
      insideWidth: wild(() => pick(WALL), 0.03),
      outsideWidth: wild(() => pick(WALL), 0.03),
      top: chance(0.4) ? wild(() => pick([1, 2, 2.4, 3])) : undefined,
      kind: wild(() => pick([...DOOR_KINDS, 'swing']), 0.03),
      leaves: extreme ? pick([1e9, 1000]) : wild(() => pick([1, 2, 3, 4, 6, 2.5]), 0.03),
      percentOpen: wild(() => pick([0, 10, 25, 50, 75, 100, 150, 200, 250, -5]), 0.03),
      offset: wild(() => pick([0, 0.01, 0.02, 0.1, 1]), 0.03),
      hinge: wild(() => pick(['left', 'right']), 0.02),
      opening: wild(() => pick(['inward', 'outward']), 0.02),
      arrows: wild(() => pick([true, false]), 0.02),
      wallHeight: chance(0.3) ? wild(() => pick([1, 2.4, 3])) : undefined,
      sillHeight: chance(0.3) ? wild(() => pick([0, 0.8, 1.5])) : undefined,
      cutHeight: chance(0.3) ? wild(() => pick([1.2, 0.5, -1])) : undefined,
      planGlazing: chance(0.3) ? pick([true, false, 'x']) : undefined,
      leafConstruction: chance(0.3) ? pick(['solid', 'open', 'x']) : undefined,
      pocketLeaf: chance(0.3) ? pick(['solid', 'dashed', 'x']) : undefined,
      verticalLeaf: chance(0.3) ? pick(['always', 'belowCut', 'x']) : undefined,
      overheadTracks: chance(0.3) ? pick([true, false, 0]) : undefined,
      swingLimit: chance(0.3) ? pick(['simpledraw', 'wall', 'x']) : undefined,
      sillLines: chance(0.3) ? pick([true, false, 'x']) : undefined,
      jambs: chance(0.3) ? pick([{ start: false }, { end: false }, {}, 3, { start: 'x' }]) : undefined
    }
    if (chance(0.01)) params = pick([undefined, null, 'door', []])
    checkDrawing(drawDoor(params as never, chance(0.2) ? { fill: null, background: null, inWall: pick([null, '#808080']) } : undefined), `call ${i}: ${JSON.stringify(params)}`)
  }
})

test('drawWindow: 2,000 seeded random calls', () => {
  const { pick, chance } = picker(13)
  for (let i = 0; i < CALLS; i++) {
    const wild = <T>(sane: () => T, p = 0.06): unknown => chance(p) ? pick(WILD) : sane()
    const extreme = chance(0.01)
    let params: unknown = {
      width: extreme ? pick([1e6, 1e12]) : wild(() => pick([...LENGTHS, 0.08, 0.2]), 0.03),
      segments: extreme ? pick([1e9, 1000]) : wild(() => pick([0, 1, 2, 3, 4, 7, 2.5]), 0.03),
      insideWidth: chance(0.8) ? wild(() => pick(WALL)) : undefined,
      outsideWidth: chance(0.8) ? wild(() => pick(WALL)) : undefined,
      offset: chance(0.5) ? wild(() => pick([0, 0.05, -0.05, 0.3, 5])) : undefined,
      operation: chance(0.8) ? pick([...WINDOW_OPS, 'pocket', 'x', 3]) : undefined,
      openFraction: chance(0.7) ? wild(() => pick([0, 0.25, 0.5, 1, 2])) : undefined,
      hingeEnd: chance(0.5) ? pick(['start', 'end', 'x']) : undefined,
      swingSide: chance(0.5) ? pick(['left', 'right', 'x']) : undefined,
      jambs: chance(0.3) ? pick([{ start: false }, { end: false }, {}, 3]) : undefined
    }
    if (chance(0.01)) params = pick([undefined, null, 'window', []])
    checkDrawing(drawWindow(params as never), `call ${i}: ${JSON.stringify(params)}`)
  }
})

function checkStair (d: StairDrawing, label: string): void {
  checkDrawing(d, label)
  assert.ok(Array.isArray(d.outlines) && d.outlines.length <= 1000, `${label}: ${d.outlines.length} outlines`)
  assert.ok(Array.isArray(d.travel), `${label}: travel`)
  if (d.primitives.length === 0) assert.deepEqual([d.outlines, d.travel], [[], []], `${label}: an empty drawing has no outlines or travel`)
  for (const o of d.outlines) if (o !== null) assert.ok(o.length >= 3 && o.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), `${label}: outline`)
  assert.ok(d.travel.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), `${label}: travel not finite`)
}

const SEGMENT_TYPES: readonly unknown[] = ['flight', 'flight', 'landing', 'winder', 'spiral', 3, undefined]
const TURNS: readonly unknown[] = ['left', 'right', 'none', undefined, 'around', 1]

function randomSegments (pick: <T>(xs: readonly T[]) => T, chance: (p: number) => boolean, random: () => number, wild: (sane: () => unknown, p?: number) => unknown): unknown[] {
  const n = chance(0.01) ? Math.floor(random() * 1500) : Math.floor(random() * 8)
  return Array.from({ length: n }, () => chance(0.03)
    ? pick(WILD)
    : {
        type: pick(SEGMENT_TYPES),
        risers: chance(0.9) ? wild(() => pick([1, 2, 7, 14, 200, 2.5, 1000])) : undefined,
        length: chance(0.9) ? wild(() => pick([0, 1e-7, 5e-7, 0.01, 0.3, 1.5, 3, 1e6, 1e12])) : undefined,
        width: chance(0.4) ? wild(() => pick([1e-10, 0.01, 0.6, 0.9, 1.5, 6, 1e12])) : undefined,
        turn: chance(0.8) ? pick(TURNS) : undefined,
        angle: chance(0.7) ? wild(() => pick([1e-300, 0.005, 0.01, 1, 30, 45, 60, 75, 90, 120])) : undefined
      })
}

test('drawOfpStair: 2,000 seeded random calls', () => {
  const { pick, chance, random } = picker(15)
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.06): unknown => chance(p) ? pick(WILD) : sane()
    let input: unknown = { width: wild(() => pick([0.01, 0.9, 1.2, 5, 1e12])), segments: chance(0.03) ? pick(WILD) : randomSegments(pick, chance, random, wild) }
    if (chance(0.01)) input = pick([undefined, null, 'stair', []])
    const paint = chance(0.2) ? { stroke: pick(['#123456', 3]), width: pick([0.02, -1, Number.NaN]), dash: pick(['dashed', 'wavy']) } : undefined
    checkStair(drawOfpStair(input as never, paint as never), `call ${i}: ${String(JSON.stringify(input)).slice(0, 400)}`)
  }
})

test('drawStair: 2,000 seeded random calls', () => {
  const { pick, chance, random } = picker(16)
  for (let i = 0; i < CALLS; i++) {
    const wild = (sane: () => unknown, p = 0.06): unknown => chance(p) ? pick(WILD) : sane()
    let params: unknown = {
      width: wild(() => pick([0.01, 0.9, 1.2, 5])),
      segments: chance(0.03) ? pick(WILD) : randomSegments(pick, chance, random, wild),
      arrow: chance(0.3) ? pick([true, false, 'no']) : undefined
    }
    if (chance(0.01)) params = pick([undefined, null, 'stair', []])
    checkStair(drawStair(params as never), `call ${i}: ${String(JSON.stringify(params)).slice(0, 400)}`)
  }
})

test('stairs at the limits: 10^5 segments, 1000 flights of 1000 risers, 1000 winders of 1000 risers, angles of 1e-300, 1e12 lengths', () => {
  const started = Date.now()
  const many = drawOfpStair({ width: 0.9, segments: Array.from({ length: 100_000 }, () => ({ type: 'flight', risers: 3, length: 0.3 })) })
  checkStair(many, '10^5 segments')
  assert.equal(many.outlines.length, 1000)
  assert.deepEqual(many.notes.map(n => n.code), ['count-capped'])
  const flights = drawOfpStair({ width: 0.9, segments: Array.from({ length: 1000 }, () => ({ type: 'flight', risers: 1000, length: 3 })) })
  checkStair(flights, '1000 flights of 1000 risers')
  assert.deepEqual(flights.notes.map(n => n.code), ['count-capped'])
  assert.equal(flights.primitives.length, 20_000)
  assert.equal(flights.travel.length, 2)
  // The cut keeps every edge and the direction of travel: the stair runs up
  // +y, 0.9 wide about x = 0, 3000 m long. Its edges are the two sides (one
  // line each), the top edge, and each flight's bottom edge at y = 3k (a join
  // from the second on); then the travel line and its head; then interior
  // tread lines until the limit.
  const key = (part: string, segment: number | null, join: boolean, a: [number, number], b: [number, number]): string => {
    const [p, q] = a[1] < b[1] || (a[1] === b[1] && a[0] < b[0]) ? [a, b] : [b, a]
    return `${part} ${segment} ${join} ${p[0].toFixed(6)},${p[1].toFixed(6)} ${q[0].toFixed(6)},${q[1].toFixed(6)}`
  }
  const edges = [
    key('outline', null, false, [-0.45, 0], [-0.45, 3000]),
    key('outline', null, false, [0.45, 0], [0.45, 3000]),
    key('outline', 999, false, [-0.45, 3000], [0.45, 3000]),
    ...Array.from({ length: 1000 }, (_, k) => key('tread', k, k > 0, [-0.45, 3 * k], [0.45, 3 * k]))
  ].sort()
  const firstTravel = flights.primitives.findIndex(p => p.part === 'travel')
  assert.equal(firstTravel, edges.length, 'the travel line follows the edges')
  const got = flights.primitives.slice(0, firstTravel).map(p => {
    assert.ok(p.kind === 'line', `${p.part} is a line`)
    return key(p.part, p.segment ?? null, p.join === true, [p.from.x, p.from.y], [p.to.x, p.to.y])
  }).sort()
  assert.deepEqual(got, edges, 'every edge kept')
  assert.deepEqual(flights.primitives.slice(firstTravel, firstTravel + 2).map(p => [p.part, p.kind]), [['travel', 'polyline'], ['travel', 'polyline']], 'the travel line and its head kept')
  assert.ok(flights.primitives.slice(firstTravel + 2).every(p => p.kind === 'line' && p.part === 'tread' && p.join !== true), 'then interior tread lines')
  const winders = drawStair({ width: 0.9, segments: Array.from({ length: 1000 }, (_, i) => ({ type: 'winder' as const, turn: i % 2 === 0 ? 'left' as const : 'right' as const, risers: 1000, angle: 1e-300 })) })
  checkStair(winders, '1000 winders')
  const huge = drawOfpStair({ width: 1e12, segments: [{ type: 'flight', risers: 1e9, length: 1e12, width: 1e12 }, { type: 'landing', turn: 'left', angle: 1e-300 }, { type: 'flight', risers: 3, length: 1e12 }] })
  checkStair(huge, '1e12 lengths')
  assert.ok(huge.primitives.length > 0)
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`)
})

test('a turning staircase ten thousand kilometres across draws every line once and keeps its outlines and arrowhead', () => {
  // A zigzag of 500 flights of 4e4 m, each followed by a landing turning 89°,
  // alternately left and right: its extent is about 1e7 m, far past one
  // segment's length limit, and the short landing edges far from the origin
  // lie in directions that are not axial.
  const segments: OfpStairSegment[] = Array.from({ length: 999 }, (_, i) => i % 2 === 0
    ? { type: 'flight', risers: 3, length: 4e4 }
    : { type: 'landing', turn: i % 4 === 1 ? 'left' : 'right', angle: 89 })
  const d = noSafetyNet(drawOfpStair({ width: 1, segments }))
  let extent = 0
  for (const o of d.outlines) for (const q of o ?? []) extent = Math.max(extent, Math.abs(q.x), Math.abs(q.y))
  assert.ok(extent > 5e6 && extent < 2e7, `extent ${extent}`)
  const twice = coincidences(d.primitives)
  assert.deepEqual(twice.slice(0, 3).map(describeCoincidence), [], `${twice.length} lines drawn twice`)
  assert.equal(d.outlines.filter(o => o !== null).length, segments.length, 'outlines')
  assert.equal(d.primitives.filter(p => p.part === 'travel').length, 2, 'the travel line and its head')
})

test('the one count-capped note stays short however many segments are capped: each cause once, with a count', () => {
  const d = noSafetyNet(drawOfpStair({
    width: 0.9,
    segments: Array.from({ length: 1000 }, (_, i) => i % 2 === 1 ? { type: 'flight', risers: 5000, length: 1 } : { type: 'landing', turn: 'left', angle: 45, width: 9 })
  }))
  const capped = d.notes.filter(n => n.code === 'count-capped')
  assert.equal(capped.length, 1)
  assert.ok(capped[0].message.length < 300, `${capped[0].message.length} characters: ${capped[0].message.slice(0, 300)}`)
  assert.match(capped[0].message, /\b500\b/)
  assert.match(capped[0].message, /segments\[1\]\.risers/)
  assert.equal(capped[0].message.match(/capped at 1000/g)?.length, 1)
})

const PARTS: readonly PartName[] = ['leaf', 'swing', 'glass', 'label', 'outline']
const DASHES: readonly DashName[] = ['solid', 'dashed', 'dotted', 'longDashShortDash']

function randomPrimitive (pick: <T>(xs: readonly T[]) => T, chance: (p: number) => boolean, random: () => number): Primitive {
  const num = (): number => chance(0.1) ? pick([Number.NaN, Infinity, -Infinity, 1e300, -1e-300]) : random() * 4 - 2
  const v = (): { x: number, y: number } => ({ x: num(), y: num() })
  const base = {
    mark: Math.floor(random() * 3),
    part: pick(PARTS),
    ...(chance(0.8) ? { stroke: { color: pick(['#000', 'red', '"<&>\'']), width: num(), dash: pick(DASHES) } } : {}),
    ...(chance(0.3) ? { fill: { color: '#fff' } } : {})
  }
  switch (pick(['line', 'polyline', 'arc', 'circle', 'path', 'text'] as const)) {
    case 'line': return { kind: 'line', ...base, from: v(), to: v() }
    case 'polyline': return { kind: 'polyline', ...base, closed: chance(0.5), points: Array.from({ length: Math.floor(random() * 5) }, v) }
    case 'arc': return { kind: 'arc', ...base, center: v(), radius: Math.abs(num()), start: num(), sweep: num() * 5 }
    case 'circle': return { kind: 'circle', ...base, center: v(), radius: Math.abs(num()) }
    case 'path': return { kind: 'path', ...base, start: v(), closed: chance(0.5), segments: [{ kind: 'line', to: v() }, { kind: 'arc', center: v(), sweep: num() * 4 }, { kind: 'cubic', c1: v(), c2: v(), to: v() }] }
    case 'text': return { kind: 'text', mark: 0, part: 'label', text: pick(['N', '', '<b>&', '1.5 m']), at: v(), height: Math.abs(num()), anchor: pick(['start', 'middle', 'end']), rotation: num() * 90, color: '#000' }
  }
}

test('the writers: 2,000 seeded random caller-built drawings and options each; no throw, no NaN written', () => {
  const { pick, chance, random } = picker(14)
  for (let i = 0; i < CALLS; i++) {
    const d: SymbolDrawing = { primitives: Array.from({ length: Math.floor(random() * 6) }, () => randomPrimitive(pick, chance, random)), notes: [], bounds: null }
    const options = {
      decimals: chance(0.5) ? pick([0, 4, 10, 99, -3, Number.NaN, 2.5]) : undefined,
      nonScalingStroke: chance(0.3) ? { pixels: pick([1, 2, -1, Number.NaN, 0]) } : undefined,
      placement: chance(0.3) ? { origin: { x: pick([0, 1, Number.NaN]), y: 0 }, rotation: pick([0, 90, Infinity, 33]), mirror: pick([true, false]) } : undefined,
      attributes: chance(0.2) ? { 'data-a': '"x"', 'bad attr': '1' } : undefined
    }
    const fragment = writeSvgFragment(d, options as never)
    const doc = writeSvgDocument(d, { padding: pick([0.1, -1, Number.NaN, undefined]), pixelsPerMetre: pick([100, 0, Infinity, undefined]), decimals: options.decimals, placement: options.placement } as never)
    for (const s of [fragment, doc]) assert.doesNotMatch(s, /NaN|Infinity/, `drawing ${i}`)
  }
})
