// Every opening operation across its states, sides, hinge ends, leaf counts,
// glazing, walls, sills and jambs, drawn through the OpenFloorPlan layer.
// For every drawing: no safety-net note; drawn (or correctly empty); no two
// strokes on the same line, with fill and without; the parts over the wall
// fill lie over it and are painted for it, and nothing else of a pocket door
// or a one-pane sliding window lies there; a double-acting door that is open
// has its other-way mark; the closed drawing lies inside a wall band stated
// from the inputs; and swapping the hinge end, or the side with the wall's
// two widths, reflects the drawing.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpOpening } from '../../src/index.ts'
import type { OfpOpeningInput, PartName, Primitive, SymbolDrawing, SymbolPaint } from '../../src/index.ts'
import { noSafetyNet } from '../lib/check.ts'
import { coincidences, describeCoincidence } from '../lib/coincidence.ts'
import { box, type Box, piecesOf, primitiveInside, segmentCrosses } from '../lib/containment.ts'
import { flipX, flipY, reflectionDiff } from '../lib/reflect.ts'

const t = 0.03
const WALLS: Array<[number, number]> = [[0.05, 0.05], [0.3, 0], [0.01, 0.01], [0, 0]]
const JAMBS: Array<OfpOpeningInput['jambs']> = [undefined, { start: false }]
const DOOR_OPERATIONS = ['swing', 'doubleActing', 'pocket', 'sliding', 'slidingFace', 'folding', 'verticalSliding', 'rollUp', 'revolving', 'sideHung']
const WINDOW_OPERATIONS = ['fixed', 'sideHung', 'topHung', 'bottomHung', 'tiltAndTurn', 'pivot', 'sliding', 'verticalSliding', 'pocket']
const IN_WALL: readonly PartName[] = ['leafInWall', 'slideArrowInWall', 'paneInWall']

interface Cell { input: OfpOpeningInput, label: string }

const draw = (input: OfpOpeningInput, paint?: SymbolPaint): SymbolDrawing => noSafetyNet(drawOfpOpening(input, paint), JSON.stringify(input))

function swapJambs (j: OfpOpeningInput['jambs']): OfpOpeningInput['jambs'] {
  if (j === undefined) return undefined
  return { start: j.end, end: j.start }
}

/** The band a closed drawing must lie in, from the inputs alone. */
function wallBand (input: OfpOpeningInput): Box[] | null {
  const W = input.width / 2
  const L = input.wall.leftWidth
  const R = input.wall.rightWidth
  const T = L + R
  const boxes = [box(-W, -R, W, L)]
  const mid = (L - R) / 2
  if (input.kind === 'window') {
    if (T < 0.04) boxes.push(box(-W, mid - 0.02, W, mid + 0.02))
    return boxes
  }
  if (input.kind === 'doorway') return boxes
  const op = input.operation ?? 'swing'
  if (op === 'revolving') return null
  const n = input.leaves ?? 1
  const known = DOOR_OPERATIONS.slice(0, 9).includes(op)
  const swingLike = !known || op === 'swing' || op === 'doubleActing'
  const face = op === 'slidingFace' || (op === 'sliding' && n === 1)
  let D = t
  if ((op === 'pocket' || face) && n >= 2) D = Math.ceil(n / 2) * t
  if (op === 'sliding' && n >= 2) D = n * t
  const s = (input.swingSide ?? 'left') === 'left' ? 1 : -1
  const e = (input.hingeEnd ?? 'start') === 'start' ? -1 : 1
  const yFace = s > 0 ? L : -R
  const offset = (input.insetFace ?? 'left') === (input.swingSide ?? 'left') ? 0 : Math.max(0, T - D)
  const d = Math.min(Math.max(offset, 0), Math.max(0, T - D))
  const yNear = !swingLike && T < D ? mid + s * D / 2 : yFace - s * d
  if (face) {
    const K = n >= 2 ? Math.ceil(n / 2) : 1
    boxes.push(box(-W, yFace, W, yFace + s * (1 + K) * t))
  }
  if (op === 'pocket') {
    const ell = input.width / n
    const K = n === 1 ? 1 : Math.ceil(n / 2)
    const own = n === 1 ? input.width : Math.ceil(n / 2) * ell
    const other = n === 1 ? 0 : Math.floor(n / 2) * ell
    const y0 = yNear
    const y1 = yNear - s * K * t
    boxes.push(box(e * W, y0, e * (W + own), y1))
    if (other > 0) boxes.push(box(-e * W, y0, -e * (W + other), y1))
  }
  if (T < D) {
    if (swingLike) boxes.push(box(-W, yNear - s * D, W, yNear))
    else boxes.push(box(-W, mid - D / 2, W, mid + D / 2))
  }
  return boxes
}

const colourOf = (p: Primitive): string | undefined => p.kind === 'text' ? undefined : p.stroke?.color

function checkCell (cell: Cell, failures: string[], opts: { reflectX: boolean, reflectY: boolean, closed: boolean, correctlyEmpty?: boolean }): void {
  const { input } = cell
  const fail = (m: string): void => { if (failures.length < 12) failures.push(`${cell.label}: ${m}`) }
  const d = draw(input)
  // Drawn, or correctly empty.
  if (opts.correctlyEmpty === true) {
    if (d.primitives.length > 0 || d.notes.length > 0) fail('should be empty with no note')
  } else {
    if (d.primitives.length === 0) fail('nothing drawn')
    if (d.notes.some(n => n.code === 'not-drawn')) fail('not-drawn')
  }
  // No two strokes on the same line, with fill and without.
  const wall = { W: input.width / 2, L: input.wall.leftWidth, R: input.wall.rightWidth, jambs: input.jambs }
  for (const [paint, drawing] of [['fill', d], ['no fill', draw(input, { fill: null })]] as const) {
    const hits = coincidences(drawing.primitives, wall)
    if (hits.length > 0) fail(`${paint}: ${describeCoincidence(hits[0])}`)
  }
  // Parts over the wall fill lie over it, painted for it; nothing else of a
  // pocket door's leaves and arrows, or a one-pane sliding window's pane and
  // arrow, does.
  const T = wall.L + wall.R
  const startDrawn = input.jambs?.start !== false
  const endDrawn = input.jambs?.end !== false
  for (const p of d.primitives) {
    if (!IN_WALL.includes(p.part)) continue
    if (colourOf(p) !== '#ffffff') fail(`${p.part} not in the background colour`)
    for (const [a, b] of piecesOf(p)) {
      for (const q of [a, b]) {
        const side = q.x < 0 ? startDrawn : endDrawn
        if (!(T > 0 && side && Math.abs(q.x) >= wall.W - 1e-9 && q.y >= -wall.R - 1e-9 && q.y <= wall.L + 1e-9)) fail(`${p.part} point (${q.x}, ${q.y}) not over the wall fill`)
      }
    }
  }
  const pocket = input.kind !== 'window' && input.kind !== 'doorway' && input.operation === 'pocket'
  const onePane = input.kind === 'window' && input.operation === 'sliding' && input.leaves === 1
  if ((pocket || onePane) && T > 0) {
    const fills: Box[] = []
    if (startDrawn) fills.push(box(-1e9, -wall.R, -wall.W, wall.L))
    if (endDrawn) fills.push(box(wall.W, -wall.R, 1e9, wall.L))
    for (const p of d.primitives) {
      if (IN_WALL.includes(p.part)) continue
      if (onePane ? p.part !== 'pane' && p.part !== 'slideArrow' : p.part === 'sill') continue
      const pieces = piecesOf(p)
      if (p.kind === 'polyline' && p.fill !== undefined && p.points.some(q => fills.some(k => q.x > k.x0 + 1e-9 && q.x < k.x1 - 1e-9 && q.y > k.y0 + 1e-9 && q.y < k.y1 - 1e-9))) fail(`a filled ${p.part} over the wall fill`)
      if (pieces.some(([a, b]) => fills.some(k => segmentCrosses(a, b, k)))) fail(`a ${p.part} over the wall fill`)
    }
  }
  // An open double-acting door has its other-way mark per leaf group.
  if (input.operation === 'doubleActing' && input.kind !== 'window' && (input.openAngle ?? 90) > 0) {
    const groups = (input.leaves ?? 1) === 1 ? 1 : 2
    if (d.primitives.filter(p => p.part === 'swingOther').length < groups) fail('missing its other-way mark')
  }
  // The closed drawing lies inside the wall band.
  if (opts.closed) {
    const band = wallBand(input)
    if (band !== null) for (const p of d.primitives) if (!primitiveInside(p, band)) fail(`closed ${p.part} outside the wall band`)
  }
  // Reflections.
  if (opts.reflectX) {
    const other = draw({ ...input, hingeEnd: (input.hingeEnd ?? 'start') === 'start' ? 'end' : 'start', jambs: swapJambs(input.jambs) })
    const diff = reflectionDiff(d.primitives, other.primitives, flipX)
    if (diff.length > 0) fail(`hinge end: ${diff[0]}`)
  }
  if (opts.reflectY) {
    const other = draw({
      ...input,
      swingSide: (input.swingSide ?? 'left') === 'left' ? 'right' : 'left',
      insetFace: (input.insetFace ?? 'left') === 'left' ? 'right' : 'left',
      wall: { ...input.wall, leftWidth: input.wall.rightWidth, rightWidth: input.wall.leftWidth }
    })
    const diff = reflectionDiff(d.primitives, other.primitives, flipY)
    if (diff.length > 0) fail(`side: ${diff[0]}`)
  }
}

function report (failures: string[], count: number): void {
  assert.ok(count > 0, 'no cells')
  assert.deepEqual(failures, [], `${failures.length} or more of ${count} drawings failed`)
}

for (const kind of ['door', 'gate'] as const) {
  for (const operation of DOOR_OPERATIONS) {
    test(`matrix: ${kind}, ${operation}`, () => {
      const failures: string[] = []
      let count = 0
      const swingLike = operation === 'swing' || operation === 'doubleActing'
      const states: Array<Partial<OfpOpeningInput>> = swingLike
        ? [{ openAngle: 0 }, { openAngle: 45 }, {}, { openAngle: 360 }]
        : [{ openFraction: 0 }, { openFraction: 0.5 }, {}]
      const widths = operation === 'revolving' ? [0.06, 2] : [0.8, 1.6]
      for (const state of states) for (const swingSide of ['left', 'right']) for (const hingeEnd of ['start', 'end'])
        for (const leaves of [1, 2, 3, 4]) for (const glazed of kind === 'door' ? [false, true] : [false])
          for (const [L, R] of WALLS) for (const sillHeight of [0, 0.8]) for (const width of widths) for (const jambs of JAMBS) {
            const input: OfpOpeningInput = {
              kind, width, operation, leaves, glazed, swingSide, hingeEnd, sillHeight, cutHeight: 1.2,
              wall: { leftWidth: L, rightWidth: R, height: 2.4 }, ...state, ...(jambs === undefined ? {} : { jambs })
            }
            const closed = swingLike ? state.openAngle === 0 : state.openFraction === 0
            checkCell({ input, label: JSON.stringify(input) }, failures, { closed, reflectX: operation !== 'revolving', reflectY: true })
            count++
          }
      report(failures, count)
    })
  }
}

for (const operation of WINDOW_OPERATIONS) {
  test(`matrix: window, ${operation}`, () => {
    const failures: string[] = []
    let count = 0
    for (const state of [{ openFraction: 0 }, { openFraction: 0.25 }, { openFraction: 0.5 }, {}] as Array<Partial<OfpOpeningInput>>)
      for (const swingSide of ['left', 'right']) for (const hingeEnd of ['start', 'end']) for (const leaves of [1, 2, 3, 4])
        for (const [L, R] of WALLS) for (const sillHeight of [0, 0.9]) for (const width of [1.2, 0.2, 0.08]) for (const jambs of JAMBS) {
          const input: OfpOpeningInput = {
            kind: 'window', width, operation, leaves, swingSide, hingeEnd, sillHeight, cutHeight: 1.2,
            wall: { leftWidth: L, rightWidth: R, height: 2.4 }, ...state, ...(jambs === undefined ? {} : { jambs })
          }
          checkCell({ input, label: JSON.stringify(input) }, failures, { closed: state.openFraction === 0, reflectX: operation !== 'pivot', reflectY: true })
          count++
        }
    report(failures, count)
  })
}

test('matrix: doorways with and without wall above, with and without a sill', () => {
  const failures: string[] = []
  let count = 0
  for (const [L, R] of WALLS) for (const jambs of JAMBS) for (const width of [0.8, 1.6]) for (const sillHeight of [0, 0.8]) for (const wallHeight of [2.4, 2]) {
    const input: OfpOpeningInput = {
      kind: 'doorway', width, sillHeight, height: 2 - sillHeight, cutHeight: 1.2,
      wall: { leftWidth: L, rightWidth: R, height: wallHeight }, ...(jambs === undefined ? {} : { jambs })
    }
    const above = wallHeight > 2
    const correctlyEmpty = !above && (sillHeight === 0 || L + R < 0.015)
    checkCell({ input, label: JSON.stringify(input) }, failures, { closed: true, reflectX: true, reflectY: true, correctlyEmpty })
    count++
  }
  report(failures, count)
})
