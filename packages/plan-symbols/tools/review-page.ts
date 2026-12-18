// Writes review/index.html: every opening, staircase, item, compass and scale
// bar the review needs, each drawn at line widths 0.005, 0.01 and 0.02 m, once
// with 1 px lines that do not scale, and once inside a dark wall band
// (openings) or with no fill and no background (compasses and scale bars),
// with its OpenFloorPlan input and notes beside it. For a person to look at;
// CI keeps it as an artefact.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  drawingBounds, drawOfpCompass, drawOfpItem, drawOfpOpening, drawOfpScaleBar, drawOfpStair, writeSvgDocument, writeSvgFragment
} from '../src/index.ts'
import type {
  Bounds, OfpCompassInput, OfpItemInput, OfpOpeningInput, OfpScaleBarInput, OfpStairInput, OfpStairSegment, Placement, StairDrawing, SymbolDrawing, SymbolPaint
} from '../src/index.ts'
import { ITEM_TYPES } from '../src/ofp/items.ts'
import { placePoint } from '../src/svg.ts'
import { TYPICAL } from '../test/lib/items.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'review')

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const PPM = 160
const PAD = 0.1
const WALL_FILL = '#4d4d4d'
const n = (x: number): string => String(Math.round(x * 1e4) / 1e4)

// ---------------------------------------------------------------------------
// Openings

type Opening = Partial<Omit<OfpOpeningInput, 'wall'>> & { wall?: Partial<OfpOpeningInput['wall']> }

function opening (o: Opening): OfpOpeningInput {
  const kind = o.kind ?? 'door'
  return { kind, width: 0.9, sillHeight: kind === 'window' ? 0.9 : 0, cutHeight: 1.2, ...o, wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4, ...o.wall } } as OfpOpeningInput
}

interface OpeningRow { title: string, input: OfpOpeningInput }
interface Group { title: string, note?: string, rows: OpeningRow[] }

const DOOR_OPERATIONS: ReadonlyArray<[string, (f: number) => Opening]> = [
  ['swing', f => ({ operation: 'swing', openAngle: 90 * f })],
  ['doubleActing', f => ({ operation: 'doubleActing', openAngle: 90 * f })],
  ['pocket', f => ({ operation: 'pocket', openFraction: f })],
  ['sliding', f => ({ operation: 'sliding', leaves: 2, width: 1.6, openFraction: f })],
  ['slidingFace', f => ({ operation: 'slidingFace', openFraction: f })],
  ['folding', f => ({ operation: 'folding', leaves: 4, width: 1.2, openFraction: f })],
  ['verticalSliding', f => ({ operation: 'verticalSliding', width: 2.4, openFraction: f })],
  ['rollUp', f => ({ operation: 'rollUp', width: 2.4, openFraction: f })],
  ['revolving', () => ({ operation: 'revolving', width: 2, wall: { leftWidth: 0.15, rightWidth: 0.15 } })]
]
const WINDOW_OPERATIONS = ['fixed', 'sideHung', 'topHung', 'bottomHung', 'tiltAndTurn', 'pivot', 'sliding', 'verticalSliding']
const STATES: ReadonlyArray<[string, number]> = [['closed', 0], ['half open', 0.5], ['fully open', 1]]
const SIDES: ReadonlyArray<[string, Opening]> = [
  ['swingSide left, hingeEnd start', {}],
  ['swingSide right, hingeEnd start', { swingSide: 'right' }],
  ['swingSide left, hingeEnd end', { hingeEnd: 'end' }],
  ['swingSide right, hingeEnd end', { swingSide: 'right', hingeEnd: 'end' }]
]

const row = (title: string, o: Opening): OpeningRow => ({ title, input: opening(o) })

const groups: Group[] = [
  {
    title: 'Doors: every operation closed, half and fully open',
    rows: DOOR_OPERATIONS.flatMap(([op, at]) => STATES.map(([state, f]) => row(`${op}, ${state}`, at(f))))
  },
  {
    title: 'Doors: every operation half open, both swing sides and both hinge ends',
    rows: DOOR_OPERATIONS.flatMap(([op, at]) => SIDES.map(([side, o]) => row(`${op}, ${side}`, { ...at(0.5), ...o })))
  },
  {
    title: 'Doors: one to four leaves',
    rows: ['swing', 'doubleActing', 'pocket', 'sliding', 'slidingFace', 'folding'].flatMap(op =>
      [1, 2, 3, 4].map(leaves => row(`${op}, ${leaves} leaves, half open`, {
        operation: op, leaves, width: 0.8 * Math.max(1, leaves / 1.5), ...(op === 'swing' || op === 'doubleActing' ? { openAngle: 45 } : { openFraction: 0.5 })
      })))
  },
  {
    title: 'Doors and gates: solid, glazed and open leaves',
    rows: [
      row('swing, solid', {}),
      row('swing, glazed', { glazed: true }),
      row('swing, open (railings)', { leafConstruction: 'open' }),
      row('gate, default (open leaves)', { kind: 'gate', width: 1.2 }),
      row('gate, two leaves, sliding half open', { kind: 'gate', width: 2, leaves: 2, operation: 'sliding', openFraction: 0.5 }),
      row('sliding, glazed, half open', { operation: 'sliding', leaves: 2, width: 1.6, glazed: true, openFraction: 0.5 }),
      row('face-sliding, closed and glazed: the arrow beside the glass', { operation: 'slidingFace', openFraction: 0, glazed: true }),
      row('face-sliding, closed and solid: the arrow over the leaf in the page colour', { operation: 'slidingFace', openFraction: 0 })
    ]
  },
  {
    title: 'Doors: particular cases',
    rows: [
      row('revolving, 2 wings', { operation: 'revolving', width: 2, leaves: 2 }),
      row('revolving, 3 wings', { operation: 'revolving', width: 2, leaves: 3 }),
      row('revolving, 4 wings', { operation: 'revolving', width: 2, leaves: 4 }),
      row('revolving, no leaves given (4 wings)', { operation: 'revolving', width: 2 }),
      row('swing set back in a 0.3 m wall, swinging through it', { swingSide: 'right', wall: { leftWidth: 0.3, rightWidth: 0 } }),
      row('double-acting at 90°', { operation: 'doubleActing' }),
      row('three-leaf swing door (seams)', { leaves: 3, width: 1.5 }),
      row('four-leaf swing door (seams)', { leaves: 4, width: 1.8 }),
      row('pocket door a quarter open', { operation: 'pocket', openFraction: 0.25 }),
      row('pocket door half open', { operation: 'pocket', openFraction: 0.5 }),
      row('pocket door, four leaves, a quarter open', { operation: 'pocket', leaves: 4, width: 1.6, openFraction: 0.25 }),
      row('pocket door, start jamb not drawn (gaps cut as one)', { operation: 'pocket', openFraction: 0.5, jambs: { start: false } }),
      row('high-level roll-up door (sill 1.5 above a 1.2 cut)', { operation: 'rollUp', width: 2.4, sillHeight: 1.5, height: 0.8, openFraction: 0 }),
      row('doorway, wall above', { kind: 'doorway', height: 2, wall: { height: 2.5 } }),
      row('doorway, no wall above', { kind: 'doorway', height: 2, wall: { height: 2 } }),
      row('doorway with a sill', { kind: 'doorway', sillHeight: 0.8, height: 1.2 }),
      row('unknown operation: closed, no mark', { operation: 'trapdoor' }),
      row('unknown kind: a doorway', { kind: 'hatch' })
    ]
  },
  {
    title: 'Openings in 0.1 m, 0.02 m and zero-thickness walls',
    rows: [
      ['swing', {}], ['pocket half open', { operation: 'pocket', openFraction: 0.5 }], ['sliding half open', { operation: 'sliding', leaves: 2, width: 1.6, openFraction: 0.5 }],
      ['doorway, wall above', { kind: 'doorway', height: 2, wall: { height: 2.5 } }], ['fixed window', { kind: 'window', width: 1.2, leaves: 2 }],
      ['side-hung window', { kind: 'window', width: 1.2, leaves: 2, operation: 'sideHung' }]
    ].flatMap(([name, o]) => ([[0.05, '0.1 m'], [0.01, '0.02 m'], [0, 'zero']] as const).map(([half, wall]) =>
      row(`${name as string}, ${wall} wall`, { ...(o as Opening), wall: { leftWidth: half, rightWidth: half } })))
  },
  {
    title: 'Windows: every operation closed, half and fully open',
    rows: WINDOW_OPERATIONS.flatMap(op => STATES.map(([state, f]) => row(`${op}, ${state}`, { kind: 'window', width: 1.2, leaves: 2, operation: op, openFraction: f })))
  },
  {
    title: 'Windows: every operation half open, both swing sides and both hinge ends',
    rows: WINDOW_OPERATIONS.flatMap(op => SIDES.map(([side, o]) => row(`${op}, ${side}`, { kind: 'window', width: 1.2, leaves: 1, operation: op, openFraction: 0.5, ...o })))
  },
  {
    title: 'Windows in their walls',
    rows: [
      row('fixed, frame on the left face', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.15, rightWidth: 0.15 } }),
      row('fixed, frame centred', { kind: 'window', width: 1.2, leaves: 2, inset: 0.15, wall: { leftWidth: 0.15, rightWidth: 0.15 } }),
      row('fixed, 0.02 m wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.01, rightWidth: 0.01 } }),
      row('fixed, zero wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0, rightWidth: 0 } }),
      row('sliding, 2 panes, part open', { kind: 'window', width: 1.2, leaves: 2, operation: 'sliding', openFraction: 0.4 }),
      row('sliding, 3 panes, part open', { kind: 'window', width: 1.5, leaves: 3, operation: 'sliding', openFraction: 0.4 }),
      row('sliding, 4 panes, part open', { kind: 'window', width: 1.8, leaves: 4, operation: 'sliding', openFraction: 0.4 }),
      row('sliding, 1 pane, half open (behind the wall)', { kind: 'window', width: 1.2, leaves: 1, operation: 'sliding', openFraction: 0.5 }),
      row('narrow window, 4 panes', { kind: 'window', width: 0.2, leaves: 4 })
    ]
  }
]

// ---------------------------------------------------------------------------
// Pictures

interface Picture { svg: string, notes: string[] }

function viewBox (b: Bounds | null): { minX: number, maxY: number, width: number, height: number } {
  const box = b ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return { minX: box.minX - PAD, maxY: box.maxY + PAD, width: box.maxX - box.minX + 2 * PAD, height: box.maxY - box.minY + 2 * PAD }
}

function document (body: string, b: Bounds | null): string {
  const v = viewBox(b)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(v.width * PPM)}" height="${n(v.height * PPM)}" viewBox="${n(v.minX)} ${n(-v.maxY)} ${n(v.width)} ${n(v.height)}"><g transform="scale(1,-1)">${body}</g></svg>`
}

const union = (a: Bounds | null, b: Bounds | null): Bounds | null => a === null ? b : b === null ? a
  : { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }

/** The wall beside the gap, as the renderer draws it: filled, with its faces
 *  and jambs stroked, only on a side whose jamb is drawn. */
function wallBand (input: OfpOpeningInput, d: SymbolDrawing): { svg: string, box: Bounds } {
  const W = input.width / 2
  const L = input.wall.leftWidth
  const R = input.wall.rightWidth
  const reach = Math.max(0.4, ...(d.bounds === null ? [] : [Math.abs(d.bounds.minX), Math.abs(d.bounds.maxX)].map(x => x - W + 0.1)))
  const parts: string[] = []
  for (const [side, drawn] of [[-1, input.jambs?.start !== false], [1, input.jambs?.end !== false]] as const) {
    if (!drawn || L + R === 0) continue
    const x0 = side < 0 ? -W - reach : W
    const x1 = side < 0 ? -W : W + reach
    const jamb = side < 0 ? x1 : x0
    parts.push(`<rect x="${n(x0)}" y="${n(-R)}" width="${n(x1 - x0)}" height="${n(L + R)}" fill="${WALL_FILL}"/>`)
    parts.push(`<path d="M ${n(x0)} ${n(L)} L ${n(x1)} ${n(L)} M ${n(x0)} ${n(-R)} L ${n(x1)} ${n(-R)} M ${n(jamb)} ${n(-R)} L ${n(jamb)} ${n(L)}" stroke="#000000" stroke-width="0.01" fill="none"/>`)
  }
  return { svg: parts.join(''), box: { minX: -W - reach, minY: -R, maxX: W + reach, maxY: L } }
}

const noteList = (d: SymbolDrawing): string[] => d.notes.map(x => `${x.code}: ${x.message}`)

function openingPictures (input: OfpOpeningInput): Picture[] {
  const out: Picture[] = []
  for (const width of [0.005, 0.01, 0.02]) {
    const d = drawOfpOpening(input, { width })
    out.push({ svg: writeSvgDocument(d, { pixelsPerMetre: PPM, padding: PAD }), notes: noteList(d) })
  }
  const d = drawOfpOpening(input)
  out.push({ svg: document(writeSvgFragment(d, { nonScalingStroke: { pixels: 1 } }), d.bounds), notes: noteList(d) })
  const wall = wallBand(input, d)
  out.push({ svg: document(wall.svg + writeSvgFragment(d), union(d.bounds, wall.box)), notes: noteList(d) })
  return out
}

// ---------------------------------------------------------------------------
// Stairs

const F: OfpStairSegment = { type: 'flight', risers: 7, length: 1.5 }
const SL: OfpStairSegment = { type: 'landing', turn: 'left' }
const SR: OfpStairSegment = { type: 'landing', turn: 'right' }

interface Placed { input: OfpStairInput, placement?: Placement }
interface StairRow { title: string, stairs: Placed[] }

const stair = (title: string, width: number, segments: OfpStairSegment[], placement?: Placement): StairRow =>
  ({ title, stairs: [{ input: { width, segments }, ...(placement !== undefined ? { placement } : {}) }] })

const stairs: StairRow[] = [
  stair('straight: one flight of 14 risers over 3.25 m', 0.9, [{ type: 'flight', risers: 14, length: 3.25 }]),
  stair('L: flight, left landing, flight', 0.9, [F, SL, F]),
  stair('U: flight, two left landings, flight', 0.9, [F, SL, SL, F]),
  stair('U, right-handed', 0.9, [F, SR, SR, F]),
  stair('left winder of 3 risers', 0.9, [F, { type: 'winder', turn: 'left', risers: 3 }, F]),
  stair('right winder of 3 risers', 0.9, [F, { type: 'winder', turn: 'right', risers: 3 }, F]),
  stair('right landing at 45°', 0.9, [F, { ...SR, angle: 45 }, F]),
  stair('right landing at 45°, 1.5 m wide: clamped to its upper limit', 0.9, [F, { ...SR, angle: 45, width: 1.5 }, F]),
  stair('right landing at 45°, 0.6 m wide: clamped to its lower limit', 0.9, [F, { ...SR, angle: 45, width: 0.6 }, F]),
  stair('right landing at 45°, 1.2728 m wide: within 1e-4 of its upper limit, snapped to it', 0.9, [F, { ...SR, angle: 45, width: 1.2728 }, F]),
  stair('ending in a clamped 45° landing: the head along the turn', 0.9, [F, { ...SR, angle: 45, width: 1.5 }]),
  stair('ending in a 45° landing 1.27 m wide', 0.9, [F, { ...SR, angle: 45, width: 1.27 }]),
  stair('ending in a 75° landing 6 m wide: clamped', 0.9, [F, { ...SR, angle: 75, width: 6 }]),
  stair('the specification\'s straight stair: 8 risers over 2 m, 1 m wide', 1, [{ type: 'flight', risers: 8, length: 2 }]),
  stair('one riser over 0.3 m', 0.9, [{ type: 'flight', risers: 1, length: 0.3 }]),
  stair('3 risers over 0.15 m: the head half the flight\'s depth', 0.9, [{ type: 'flight', risers: 3, length: 0.15 }]),
  stair('2 risers over 0.06 m: the head at its 0.05 m floor', 0.9, [{ type: 'flight', risers: 2, length: 0.06 }]),
  stair('a narrow stair, 0.04 m wide', 0.04, [{ type: 'flight', risers: 5, length: 1 }]),
  stair('an unknown segment between two flights: dropped', 0.9, [F, { type: 'spiral' }, F]),
  stair('placed at (1, 1) facing east', 0.9, [F, SL, F], { origin: { x: 1, y: 1 }, rotation: 90, mirror: false }),
  {
    title: 'branching: a main flight to a landing, and a flight from each side of it',
    stairs: [
      { input: { width: 1.2, segments: [{ type: 'flight', risers: 8, length: 1.75 }, { type: 'landing', turn: 'none', length: 1.2 }] }, placement: { origin: { x: 2, y: 0 }, rotation: 0, mirror: false } },
      { input: { width: 1, segments: [{ type: 'flight', risers: 8, length: 2 }] }, placement: { origin: { x: 1.4, y: 2.35 }, rotation: 270, mirror: false } },
      { input: { width: 1, segments: [{ type: 'flight', risers: 8, length: 2 }] }, placement: { origin: { x: 2.6, y: 2.35 }, rotation: 90, mirror: false } }
    ]
  },
  stair('over itself: a flight and four left landings', 0.9, [F, SL, SL, SL, SL]),
  stair('over itself: a two-storey dog-leg', 0.9, [F, SL, SL, F, SL, SL, F]),
  stair('flight, two left and four right landings, flight', 0.9, [F, SL, SL, SR, SR, SR, SR, F]),
  stair('a straight landing of 5e-7 m between two flights: not drawn', 0.9, [F, { type: 'landing', turn: 'none', length: 5e-7 }, F]),
  stair('a 0.01° winder of 200 risers', 0.9, [F, { type: 'winder', turn: 'left', angle: 0.01, risers: 200 }, F]),
  stair('a flight of 5e-7 m, then a 45° landing', 0.9, [{ type: 'flight', risers: 3, length: 5e-7, width: 3 }, { ...SL, angle: 45, width: 0.9 }]),
  stair('F L L F with the last flight 1.8 m wide', 0.9, [F, SL, SL, { ...F, width: 1.8 }])
]

function placedBox (d: { bounds: Bounds | null }, placement: Placement | undefined): Bounds | null {
  if (d.bounds === null || placement === undefined) return d.bounds
  const b = d.bounds
  const pts = [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }].map(p => placePoint(placement, p))
  return drawingBounds([{ kind: 'polyline', mark: 0, part: 'outline', points: pts, closed: true }])
}

function stairPictures (r: StairRow): Picture[] {
  const out: Picture[] = []
  const draw = (paint?: SymbolPaint, nonScaling = false): Picture => {
    let body = ''
    let box: Bounds | null = null
    const notes: string[] = []
    for (const s of r.stairs) {
      const d = drawOfpStair(s.input, paint)
      body += writeSvgFragment(d, { ...(s.placement !== undefined ? { placement: s.placement } : {}), ...(nonScaling ? { nonScalingStroke: { pixels: 1 } } : {}) })
      box = union(box, placedBox(d, s.placement))
      notes.push(...noteList(d))
    }
    return { svg: document(body, box), notes }
  }
  for (const width of [0.005, 0.01, 0.02]) out.push(draw({ width }))
  out.push(draw(undefined, true))
  return out
}

// ---------------------------------------------------------------------------
// Compasses and scale bars: symbols with no wall, drawn at each width, with
// 1 px lines, and with no fill and no background

interface SymbolRow { title: string, input: unknown, draw: (paint?: SymbolPaint) => SymbolDrawing }

const SYMBOL_COLUMNS = [
  '0.005 m lines', '0.01 m lines (the default)', '0.02 m lines',
  '1 px lines that do not scale', 'fill null, background null, 0.01 m lines'
]

const compassRow = (title: string, input: OfpCompassInput): SymbolRow =>
  ({ title, input, draw: paint => drawOfpCompass(input, paint) })

const compasses: SymbolRow[] = [
  ...[0, 30, 90, 225].map(a => compassRow(`rose, north ${a}°`, { size: 0.8, northAngle: a })),
  compassRow('rose, north unknown', { size: 0.8, northAngle: null }),
  compassRow('rose, 0.3 m across, north 60°', { size: 0.3, northAngle: 60 }),
  ...[0, 30, 225].map(a => compassRow(`north arrow, north ${a}°`, { size: 0.8, symbol: 'arrow', northAngle: a })),
  compassRow('north arrow, north unknown', { size: 0.8, symbol: 'arrow', northAngle: null }),
  compassRow('unknown symbol: the rose', { size: 0.8, symbol: 'star', northAngle: 30 })
]

const scaleBarRow = (title: string, input: OfpScaleBarInput): SymbolRow =>
  ({ title, input, draw: paint => drawOfpScaleBar(input, paint) })

const scaleBars: SymbolRow[] = [
  scaleBarRow('1 m in 4, metres', { length: 1, divisions: 4, units: 'm' }),
  scaleBarRow('2 m in 4, metres (the specification\'s example)', { length: 2, divisions: 4 }),
  scaleBarRow('2 m in 3: thirds rounded to 0.01 m', { length: 2, divisions: 3 }),
  scaleBarRow('10 m in 5, metres', { length: 10, divisions: 5 }),
  scaleBarRow('2 m in 20: every second label kept', { length: 2, divisions: 20 }),
  scaleBarRow('2 m in 21: every second, the one before the last dropped', { length: 2, divisions: 21 }),
  scaleBarRow('0.5 m in 5, centimetres', { length: 0.5, divisions: 5, units: 'cm' }),
  scaleBarRow('0.3 m in 3, millimetres', { length: 0.3, divisions: 3, units: 'mm' }),
  scaleBarRow('10 ft in 2, feet and inches', { length: 3.048, divisions: 2, units: 'ftIn' }),
  scaleBarRow('2 m in 4, feet and inches (from displayUnits)', { length: 2, divisions: 4, displayUnits: 'ftIn' }),
  scaleBarRow('10 ft in 4, decimal feet', { length: 3.048, divisions: 4, units: 'ft' }),
  scaleBarRow('1 ft in 4, inches', { length: 0.3048, divisions: 4, units: 'in' }),
  scaleBarRow('1 m in 2, the caller\'s labels', { length: 1, divisions: 2, labels: ['0', 'half', 'one metre'] }),
  scaleBarRow('2 m in 100: thinned', { length: 2, divisions: 100 })
]

function symbolPictures (r: SymbolRow): Picture[] {
  const out: Picture[] = []
  for (const width of [0.005, 0.01, 0.02]) {
    const d = r.draw({ width })
    out.push({ svg: writeSvgDocument(d, { pixelsPerMetre: PPM * 2, padding: PAD }), notes: noteList(d) })
  }
  const d = r.draw()
  out.push({ svg: document(writeSvgFragment(d, { nonScalingStroke: { pixels: 1 } }), d.bounds), notes: noteList(d) })
  const bare = r.draw({ fill: null, background: null })
  out.push({ svg: writeSvgDocument(bare, { pixelsPerMetre: PPM * 2, padding: PAD }), notes: noteList(bare) })
  return out
}

const symbolSections: Array<{ id: string, title: string, note: string, rows: SymbolRow[] }> = [
  {
    id: 'compasses',
    title: 'Compasses',
    note: 'Each in a circle of diameter size, centred on the origin, north turned inside the symbol and its text upright. The rose\'s pen is its own (0.08 of its radius), so it does not follow the line width.',
    rows: compasses
  },
  {
    id: 'scale-bars',
    title: 'Scale bars',
    note: 'Each along x about its centre, length / 40 deep, labels 1.2 depths high below it. The labels are about two-thirds the size SimpleDraw draws (its 1.2 depths is a glyph height, not an em). The bar\'s pen is its own (0.05 of its depth).',
    rows: scaleBars
  }
]

// ---------------------------------------------------------------------------
// The page

const COLUMNS = [
  '0.005 m lines (the renderer\'s fixed hairline)',
  '0.01 m lines (the default)',
  '0.02 m lines: outside the guarantee; neighbouring lines may merge',
  '1 px lines that do not scale (the renderer\'s default hairline)',
  'Inside a dark wall (#4d4d4d, faces and jambs stroked), background #ffffff'
]

function cells (pictures: Picture[], columns: number): string {
  const tds = pictures.map(p => `<td><div class="svg">${p.svg}</div></td>`)
  while (tds.length < columns) tds.push('<td class="none">—</td>')
  return tds.join('')
}

function notesOf (pictures: Picture[]): string {
  const notes = [...new Set(pictures.flatMap(p => p.notes))]
  return notes.length > 0 ? `<ul class="notes">${notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''
}

let count = 0
const sections: string[] = []
const toc: string[] = []
const head = `<tr><th>Element and its input</th>${COLUMNS.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`
groups.forEach((g, gi) => {
  const rows = g.rows.map(r => {
    count++
    const pictures = openingPictures(r.input)
    return `<tr><td class="caption"><b>${esc(r.title)}</b><pre>${esc(JSON.stringify(r.input))}</pre>${notesOf(pictures)}</td>${cells(pictures, COLUMNS.length)}</tr>`
  })
  toc.push(`<li><a href="#g${gi}">${esc(g.title)}</a> (${g.rows.length})</li>`)
  sections.push(`<section id="g${gi}"><h2>${esc(g.title)}</h2><table>${head}${rows.join('')}</table></section>`)
})
const stairRows = stairs.map(r => {
  count++
  const pictures = stairPictures(r)
  const input = r.stairs.map(s => ({ ...s.input, ...(s.placement !== undefined ? { placedAt: s.placement } : {}) }))
  return `<tr><td class="caption"><b>${esc(r.title)}</b><pre>${esc(JSON.stringify(input.length === 1 ? input[0] : input))}</pre>${notesOf(pictures)}</td>${cells(pictures, COLUMNS.length)}</tr>`
})
toc.push(`<li><a href="#stairs">Staircases</a> (${stairs.length})</li>`)
sections.push(`<section id="stairs"><h2>Staircases</h2><p>Each in its own frame (origin at the bottom edge's middle, up the first flight is +y) unless placed.</p><table>${head}${stairRows.join('')}</table></section>`)

// ---------------------------------------------------------------------------
// Items: every type at typical, small and large sizes, at each line width,
// mirrored and rotated

interface Row { title: string, input: unknown, pictures: Picture[] }
interface Table { id: string, title: string, note: string, columns: string[], rows: Row[] }

const ITEM_COLUMNS = [
  '0.005 m lines', '0.01 m lines (the default)', '0.02 m lines', '1 px lines that do not scale',
  'mirrored, 0.01 m lines', 'rotated 30°, 0.01 m lines'
]
const MIRRORED: Placement = { origin: { x: 0, y: 0 }, rotation: 0, mirror: true }
const ROTATED: Placement = { origin: { x: 0, y: 0 }, rotation: 30, mirror: false }

/** Pixels per metre that make a picture about 260 px on its longer side. */
const itemScale = (w: number, d: number): number => Math.min(400, 260 / Math.max(w, d))

function itemPictures (input: OfpItemInput): Picture[] {
  const ppm = itemScale(input.width, input.depth)
  const doc = (d: SymbolDrawing, placement?: Placement): Picture => ({
    svg: writeSvgDocument(d, { pixelsPerMetre: ppm, padding: PAD, ...(placement !== undefined ? { placement } : {}) }),
    notes: noteList(d)
  })
  const out = [0.005, 0.01, 0.02].map(width => doc(drawOfpItem(input, { width })))
  const d = drawOfpItem(input)
  out.push({ svg: scaled(writeSvgFragment(d, { nonScalingStroke: { pixels: 1 } }), d.bounds, ppm), notes: noteList(d) })
  out.push(doc(drawOfpItem(input, { width: 0.01 }), MIRRORED))
  out.push(doc(drawOfpItem(input, { width: 0.01 }), ROTATED))
  return out
}

/** A document of the page's own kind, at a given pixels per metre. */
function scaled (body: string, b: Bounds | null, ppm: number): string {
  const v = viewBox(b)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(v.width * ppm)}" height="${n(v.height * ppm)}" viewBox="${n(v.minX)} ${n(-v.maxY)} ${n(v.width)} ${n(v.height)}"><g transform="scale(1,-1)">${body}</g></svg>`
}

const itemRow = (title: string, input: OfpItemInput): Row => ({ title, input, pictures: itemPictures(input) })
const SIZES: ReadonlyArray<[string, number]> = [['typical', 1], ['small', 0.5], ['large', 1.6]]
const round = (x: number): number => Math.round(x * 1e4) / 1e4

/** Sizes where the shape changes with size, beyond the three above. */
const EXTRA_SIZES: Record<string, ReadonlyArray<[string, number, number]>> = {
  desk: [['1 m wide: no drawer pedestal', 1, 0.6], ['1.8 m wide', 1.8, 0.7]],
  rug: [['wider than deep', 3, 1], ['deeper than wide', 1, 3], ['square', 2, 2]],
  gardenTable: [['rectangular (1.6 × 0.9)', 1.6, 0.9], ['nearly round (1 × 1.005)', 1, 1.005]],
  sofa: [['1.6 m: one seat', 1.6, 0.9], ['3.2 m: three seats', 3.2, 0.9]],
  stovetop: [['0.3 × 0.5: two rings', 0.3, 0.5], ['0.9 × 0.6: five rings', 0.9, 0.6], ['0.2 × 0.2: too small, the box', 0.2, 0.2]],
  rangeCooker: [['0.6 wide', 0.6, 0.6], ['1.2 wide', 1.2, 0.65]],
  wardrobe: [['2.4 m: four sliding doors', 2.4, 0.6]],
  cupboard: [['0.5 m: one door', 0.5, 0.4], ['1.8 m: three doors', 1.8, 0.4]],
  kitchenCabinet: [['1.2 m: two doors', 1.2, 0.6]],
  tvUnit: [['2.4 m: four doors', 2.4, 0.45]],
  uprightPiano: [['long and shallow (3 × 0.3)', 3, 0.3]],
  shelves: [['deep (0.8 × 0.9)', 0.8, 0.9]],
  bed: [['wide (2 × 2)', 2, 2]],
  washingMachine: [['too small for its icon (0.15 × 0.15)', 0.15, 0.15]],
  tree: [['small (0.3 × 0.3)', 0.3, 0.3]]
}

const TYPES = [...ITEM_TYPES]
const sizeOf = (type: string): readonly [number, number] => TYPICAL[type] ?? [0.6, 0.6]
const GROUPS: ReadonlyArray<[string, string]> = [
  ['seating-beds', 'seating, beds and storage'], ['bath-kitchen', 'bathroom and kitchen'],
  ['appliances', 'appliances'], ['living', 'living, working and outdoors']
]
const GROUP_OF: Record<string, string> = {}
const assign = (group: number, types: string[]): void => { for (const t of types) GROUP_OF[t] = GROUPS[group][0] }
assign(0, ['armchair', 'sofa', 'twoSeatSofa', 'bed', 'singleBed', 'doubleBed', 'kingBed', 'cotBed', 'bedsideTable', 'sideTable', 'chestOfDrawers', 'wardrobe', 'sideboard', 'cupboard', 'filingCabinet', 'shelves', 'bookcase', 'wallShelf', 'ottoman'])
assign(1, ['bath', 'shower', 'showerTray', 'toilet', 'basin', 'wallCabinet', 'kitchenCabinet', 'kitchenSink', 'stovetop', 'extractorHood', 'kitchenIsland', 'rangeCooker', 'mirror'])
assign(2, ['fridgeFreezer', 'fridge', 'oven', 'dishwasher', 'washingMachine', 'tumbleDryer', 'radiator', 'tv'])

const itemTables: Table[] = GROUPS.map(([id, label], gi) => {
  const rows: Row[] = []
  for (const type of TYPES.filter(t => (GROUP_OF[t] ?? GROUPS[3][0]) === id)) {
    const [w, d] = sizeOf(type)
    for (const [name, f] of SIZES) rows.push(itemRow(`${type}, ${name}`, { type, width: round(w * f), depth: round(d * f) }))
    for (const [name, ew, ed] of EXTRA_SIZES[type] ?? []) rows.push(itemRow(`${type}, ${name}`, { type, width: ew, depth: ed }))
  }
  return {
    id: `items-${id}`,
    title: `Items: ${label}`,
    note: gi === 0
      ? 'Every type at its typical size, half that size and 1.6 times it, with extra sizes where the shape changes with size. Each in its item rectangle (x across, the back at +y), with its notes; a drawn-as-box note means the symbol did not fit and the rectangle was drawn. The last two columns place the drawing with the writer: mirrored, and turned 30°.'
      : 'As above.',
    columns: ITEM_COLUMNS,
    rows
  }
})

// Items' side override, at 0.02 m so the three differ visibly.
const sideTypes: Array<[string, number, number]> = [
  ['bed', 1.4, 2], ['kitchenCabinet', 0.6, 0.6], ['wardrobe', 1.5, 0.6], ['sofa', 2.4, 0.9], ['bath', 1.7, 0.75],
  ['gardenTable', 1, 1], ['tree', 3, 3], ['shrub', 1, 1], ['plant', 0.4, 0.4], ['rangeCooker', 1, 0.6]
]
itemTables.push({
  id: 'items-side',
  title: 'Items: the side override',
  note: 'paint.side replaces the side of every outline of a closed shape. All at 0.02 m lines, so the three sides show.',
  columns: ['the symbol\'s own side', 'side inside', 'side centered', 'side outside'],
  rows: sideTypes.map(([type, w, d]) => {
    const input: OfpItemInput = { type, width: w, depth: d }
    const ppm = itemScale(w, d)
    const pictures = [undefined, 'inside', 'centered', 'outside'].map(side => {
      const dr = drawOfpItem(input, { width: 0.02, ...(side !== undefined ? { side: side as 'inside' } : {}) })
      return { svg: writeSvgDocument(dr, { pixelsPerMetre: ppm, padding: PAD }), notes: noteList(dr) }
    })
    return { title: type, input, pictures }
  })
})

// Wall-mounted items as svg-renderer draws them: the item first, then a filled
// worktop rectangle over its lower part (nearer the front), nothing on top.
const wallMounted = ['wallCabinet', 'extractorHood', 'wallShelf', 'tv', 'mirror', 'picture']
const WORKTOP_FILL = '#c9b99b'
itemTables.push({
  id: 'items-wall',
  title: 'Items: wall-mounted, under a worktop',
  note: 'Each item is drawn, then a filled worktop rectangle covers its front half, then nothing is drawn on top, so the dashing shows as it will in a renderer: dashed where it is visible, hidden where the worktop covers it. The worktop reaches 0.1 m beyond the item at the front and both ends.',
  columns: ['0.005 m lines', '0.01 m lines (the default)', '0.02 m lines', '1 px lines that do not scale'],
  rows: wallMounted.map(type => {
    const [w, d] = sizeOf(type)
    const input: OfpItemInput = { type, width: w, depth: d }
    const ppm = itemScale(w, d)
    const worktop = `<rect x="${n(-w / 2 - 0.1)}" y="${n(-d / 2 - 0.1)}" width="${n(w + 0.2)}" height="${n(d / 2 + 0.1)}" fill="${WORKTOP_FILL}"/>`
    const pictures = [0.005, 0.01, 0.02, undefined].map(width => {
      const dr = drawOfpItem(input, width !== undefined ? { width } : undefined)
      const body = writeSvgFragment(dr, width === undefined ? { nonScalingStroke: { pixels: 1 } } : {}) + worktop
      const b = dr.bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
      return { svg: scaled(body, union(b, { minX: -w / 2 - 0.1, minY: -d / 2 - 0.1, maxX: w / 2 + 0.1, maxY: 0 }), ppm), notes: noteList(dr) }
    })
    return { title: type, input, pictures }
  })
})

// A run of units side by side: centred outlines share their lines.
function runRow (title: string, units: Array<[string, number, number]>): Row {
  const total = units.reduce((a, u) => a + u[1], 0)
  const depth = Math.max(...units.map(u => u[2]))
  const placed = (dr: SymbolDrawing, p: Placement): string => writeSvgFragment(dr, { placement: p })
  const draw = (paint: SymbolPaint | undefined, nonScaling: boolean): Picture => {
    let x = -total / 2
    let body = ''
    let box: Bounds | null = null
    const notes: string[] = []
    for (const [type, w, d] of units) {
      const p: Placement = { origin: { x: x + w / 2, y: 0 }, rotation: 0, mirror: false }
      const dr = drawOfpItem({ type, width: w, depth: d }, paint)
      body += nonScaling ? writeSvgFragment(dr, { placement: p, nonScalingStroke: { pixels: 1 } }) : placed(dr, p)
      box = union(box, placedBox(dr, p))
      notes.push(...noteList(dr))
      x += w
    }
    return { svg: scaled(body, box, itemScale(total, depth)), notes }
  }
  return {
    title,
    input: units.map(([type, width, depth]) => ({ type, width, depth })),
    pictures: [draw({ width: 0.005 }, false), draw({ width: 0.01 }, false), draw({ width: 0.02 }, false), draw(undefined, true)]
  }
}
itemTables.push({
  id: 'items-runs',
  title: 'Items: runs of units',
  note: 'Units side by side, edge to edge. Run units draw their outline centred, so neighbours share one line.',
  columns: ['0.005 m lines', '0.01 m lines (the default)', '0.02 m lines', '1 px lines that do not scale'],
  rows: [
    runRow('three kitchen cabinets', [['kitchenCabinet', 0.6, 0.6], ['kitchenCabinet', 0.6, 0.6], ['kitchenCabinet', 0.6, 0.6]]),
    runRow('cabinet, sink, dishwasher, cabinet', [['kitchenCabinet', 0.6, 0.6], ['kitchenSink', 0.8, 0.6], ['dishwasher', 0.6, 0.6], ['kitchenCabinet', 0.6, 0.6]]),
    runRow('fridge-freezer, oven, cabinet, washing machine', [['fridgeFreezer', 0.6, 0.6], ['oven', 0.6, 0.6], ['kitchenCabinet', 0.6, 0.6], ['washingMachine', 0.6, 0.6]])
  ]
})

for (const t of itemTables) {
  const tHead = `<tr><th>Item and its input</th>${t.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`
  const rows = t.rows.map(r => {
    count++
    return `<tr><td class="caption"><b>${esc(r.title)}</b><pre>${esc(JSON.stringify(r.input))}</pre>${notesOf(r.pictures)}</td>${cells(r.pictures, t.columns.length)}</tr>`
  })
  toc.push(`<li><a href="#${t.id}">${esc(t.title)}</a> (${t.rows.length})</li>`)
  sections.push(`<section id="${t.id}"><h2>${esc(t.title)}</h2><p>${esc(t.note)}</p><table>${tHead}${rows.join('')}</table></section>`)
}

const symbolHead = `<tr><th>Symbol and its input</th>${SYMBOL_COLUMNS.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`
for (const sec of symbolSections) {
  const rows = sec.rows.map(r => {
    count++
    const pictures = symbolPictures(r)
    return `<tr><td class="caption"><b>${esc(r.title)}</b><pre>${esc(JSON.stringify(r.input))}</pre>${notesOf(pictures)}</td>${cells(pictures, SYMBOL_COLUMNS.length)}</tr>`
  })
  toc.push(`<li><a href="#${sec.id}">${esc(sec.title)}</a> (${sec.rows.length})</li>`)
  sections.push(`<section id="${sec.id}"><h2>${esc(sec.title)}</h2><p>${esc(sec.note)}</p><table>${symbolHead}${rows.join('')}</table></section>`)
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>plan-symbols review page</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem; color: #222; }
section { border-top: 1px solid #ccc; padding: 1rem 0; }
h2 { font-size: 1.1rem; }
table { border-collapse: collapse; }
th { font-size: 0.8rem; font-weight: 600; text-align: left; vertical-align: bottom; padding: 0.3rem; max-width: 14rem; position: sticky; top: 0; background: #f4f4f4; }
td { vertical-align: top; padding: 0.3rem; border-top: 1px solid #eee; }
td.caption { width: 18rem; font-size: 0.8rem; }
td.caption pre { white-space: pre-wrap; word-break: break-all; font-size: 0.7rem; color: #555; margin: 0.3rem 0; }
.svg { border: 1px solid #ddd; background: #fff; }
.svg svg { display: block; max-width: 18rem; max-height: 18rem; width: auto; height: auto; }
.notes { font-size: 0.7rem; color: #844; padding-left: 1rem; }
.none { color: #aaa; text-align: center; }
</style>
</head>
<body>
<h1>plan-symbols review page</h1>
<p>${count} elements, items and symbols, each drawn several ways (the columns say how). Generated by <code>npm run review-page</code>.</p>
<p><b>Closeness is a taste check.</b> The tests guarantee only that no two lines are drawn on the same line. How close neighbouring lines may sit is judged here, at each width: at 0.005 and 0.01 m and at 1 px they should read as separate lines; at 0.02 m, outside the guarantee, neighbouring lines may merge, as on any plan drawn with a coarse pen.</p>
<p>Lines over the wall fill (a pocket leaf in its wall, its arrow, a sliding pane behind the wall) are drawn in the page colour, so they show on the dark wall in the last column.</p>
<ol>${toc.join('')}</ol>
${sections.join('\n')}
</body>
</html>
`
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8')
console.log(`wrote review/index.html: ${count} elements`)
