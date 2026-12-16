// Every public function, called with seeded random inputs drawn from the
// guard's table: NaN, infinities, negatives, huge counts and lengths, wrong
// types, unknown strings, another kind's operations, missing properties and
// containers, and no input at all. None may throw or trip a safety net, and
// every drawing stays within the library's limits.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawDoor, drawOfpOpening, drawWindow, NOTE_CODES, writeSvgDocument, writeSvgFragment } from '../../src/index.ts'
import type { DashName, PartName, Primitive, SymbolDrawing } from '../../src/index.ts'
import { noSafetyNet, rng } from '../lib/check.ts'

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
