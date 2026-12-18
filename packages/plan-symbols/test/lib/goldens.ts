// The golden cases: one SVG document per case, written by
// tools/update-golden.ts and compared byte for byte by the golden suite.
// A case's file name is a slug of its key: lower-case letters, digits and
// '-', other characters as '-', runs collapsed, at most 80 characters, with
// '-' and the first 8 hex digits of the key's SHA-256 added when two keys
// would share a slug.

import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { drawOfpCompass, drawOfpItem, drawOfpOpening, drawOfpScaleBar, drawOfpStair, writeSvgDocument } from '../../src/index.ts'
import type { OfpCompassInput, OfpScaleBarInput, OfpOpeningInput, OfpStairSegment, Placement, SymbolPaint } from '../../src/index.ts'
import { noSafetyNet } from './check.ts'
import { TYPICAL } from './items.ts'

export const GOLDEN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'golden')

export interface GoldenCase {
  key: string
  file: string
  render: () => string
}

export function slug (key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '')
}

const WALL = { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 }

type Opening = Partial<Omit<OfpOpeningInput, 'wall'>> & { wall?: Partial<OfpOpeningInput['wall']> }

function opening (o: Opening): OfpOpeningInput {
  const kind = o.kind ?? 'door'
  return { kind, width: 0.8, sillHeight: kind === 'window' ? 0.9 : 0, cutHeight: 1.2, ...o, wall: { ...WALL, ...o.wall } } as OfpOpeningInput
}

const OPENINGS: Array<[string, Opening, SymbolPaint?]> = [
  ['opening swing closed', { openAngle: 0 }],
  ['opening swing 45', { openAngle: 45 }],
  ['opening swing default', {}],
  ['opening swing 360 held at 180', { openAngle: 360 }],
  ['opening swing right hinge end', { swingSide: 'right', hingeEnd: 'end' }],
  ['opening swing set back in a thick wall', { swingSide: 'right', wall: { leftWidth: 0.3, rightWidth: 0 } }],
  ['opening swing two leaves', { width: 1.6, leaves: 2 }],
  ['opening swing three leaves', { width: 1.2, leaves: 3 }],
  ['opening swing four leaves no fill', { width: 1.6, leaves: 4 }, { fill: null }],
  ['opening swing glazed', { glazed: true }],
  ['opening swing zero wall', { wall: { leftWidth: 0, rightWidth: 0 } }],
  ['opening swing with a sill', { sillHeight: 0.8, height: 1.2 }],
  ['opening double acting', { operation: 'doubleActing' }],
  ['opening double acting two leaves thick wall', { operation: 'doubleActing', leaves: 2, wall: { leftWidth: 0.3, rightWidth: 0 } }],
  ['opening double acting thin wall', { operation: 'doubleActing', wall: { leftWidth: 0.01, rightWidth: 0.01 } }],
  ['opening double acting 0.05 wide', { operation: 'doubleActing', width: 0.05 }],
  ['opening pocket closed', { operation: 'pocket', openFraction: 0 }],
  ['opening pocket quarter', { operation: 'pocket', openFraction: 0.25 }],
  ['opening pocket half no fill', { operation: 'pocket', openFraction: 0.5 }, { fill: null }],
  ['opening pocket open', { operation: 'pocket' }],
  ['opening pocket open start jamb not drawn', { operation: 'pocket', jambs: { start: false } }],
  ['opening pocket four leaves right', { operation: 'pocket', width: 1.6, leaves: 4, swingSide: 'right' }],
  ['opening pocket four leaves quarter', { operation: 'pocket', width: 1.6, leaves: 4, openFraction: 0.25 }],
  ['opening pocket three leaves', { operation: 'pocket', width: 1.2, leaves: 3 }],
  ['opening pocket zero wall', { operation: 'pocket', openFraction: 0.5, wall: { leftWidth: 0, rightWidth: 0 } }],
  ['opening sliding two leaves half', { operation: 'sliding', width: 1.6, leaves: 2, openFraction: 0.5 }],
  ['opening sliding three leaves closed', { operation: 'sliding', width: 1.2, leaves: 3, openFraction: 0 }],
  ['opening sliding face open', { operation: 'slidingFace' }],
  ['opening sliding face closed', { operation: 'slidingFace', openFraction: 0 }],
  ['opening sliding face closed glazed', { operation: 'slidingFace', openFraction: 0, glazed: true }],
  ['opening sliding face two leaves half', { operation: 'slidingFace', width: 1.6, leaves: 2, openFraction: 0.5 }],
  ['opening folding four leaves open', { operation: 'folding', width: 1.2, leaves: 4 }],
  ['opening folding three leaves half', { operation: 'folding', width: 1.2, leaves: 3, openFraction: 0.5 }],
  ['opening vertical sliding raised', { operation: 'verticalSliding', width: 2.4 }],
  ['opening vertical sliding half', { operation: 'verticalSliding', width: 2.4, openFraction: 0.5 }],
  ['opening roll up thin wall', { operation: 'rollUp', width: 2.4, wall: { leftWidth: 0.01, rightWidth: 0.01 } }],
  ['opening revolving four wings', { operation: 'revolving', width: 2, wall: { leftWidth: 0.15, rightWidth: 0.15 } }],
  ['opening revolving three wings', { operation: 'revolving', width: 2, leaves: 3 }],
  ['opening unknown operation', { operation: 'trapdoor' }],
  ['opening gate railings', { kind: 'gate', width: 0.9, wall: { leftWidth: 0.025, rightWidth: 0.025 } }],
  ['opening gate railings two leaves pocket', { kind: 'gate', width: 1.6, leaves: 2, operation: 'pocket', openFraction: 0.5 }],
  ['opening doorway wall above', { kind: 'doorway', width: 0.9, height: 2, wall: { height: 2.5 } }],
  ['opening doorway no wall above', { kind: 'doorway', width: 0.9, height: 2, wall: { height: 2 } }],
  ['opening doorway thin wall', { kind: 'doorway', width: 0.9, height: 2, wall: { height: 2.5, leftWidth: 0.01, rightWidth: 0.01 } }],
  ['opening doorway with a sill', { kind: 'doorway', width: 0.9, sillHeight: 0.8, height: 1.2 }],
  ['opening window fixed', { kind: 'window', width: 1.2, leaves: 2 }],
  ['opening window fixed start jamb not drawn', { kind: 'window', width: 1.2, leaves: 2, jambs: { start: false } }],
  ['opening window fixed thick wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.3, rightWidth: 0 } }],
  ['opening window fixed thin wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.01, rightWidth: 0.01 } }],
  ['opening window fixed zero wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0, rightWidth: 0 } }],
  ['opening window fixed 0.04 wall', { kind: 'window', width: 1.2, leaves: 2, wall: { leftWidth: 0.02, rightWidth: 0.02 } }],
  ['opening window narrow four panes', { kind: 'window', width: 0.2, leaves: 4 }],
  ['opening window side hung right', { kind: 'window', width: 1.2, leaves: 2, operation: 'sideHung', swingSide: 'right' }],
  ['opening window side hung three panes half', { kind: 'window', width: 1.2, leaves: 3, operation: 'sideHung', openFraction: 0.5 }],
  ['opening window tilt and turn', { kind: 'window', width: 1.2, leaves: 1, operation: 'tiltAndTurn' }],
  ['opening window pivot half', { kind: 'window', width: 1.2, leaves: 2, operation: 'pivot', openFraction: 0.5 }],
  ['opening window sliding two half', { kind: 'window', width: 1.2, leaves: 2, operation: 'sliding', openFraction: 0.5 }],
  ['opening window sliding three half', { kind: 'window', width: 1.2, leaves: 3, operation: 'sliding', openFraction: 0.5 }],
  ['opening window sliding four half', { kind: 'window', width: 1.2, leaves: 4, operation: 'sliding', openFraction: 0.5 }],
  ['opening window sliding one half', { kind: 'window', width: 1.2, leaves: 1, operation: 'sliding', openFraction: 0.5 }],
  ['opening window top hung', { kind: 'window', width: 1.2, leaves: 2, operation: 'topHung' }],
  ['opening window with a door operation', { kind: 'window', width: 1.2, leaves: 2, operation: 'pocket' }]
]

const F: OfpStairSegment = { type: 'flight', risers: 7, length: 1.5 }
const L: OfpStairSegment = { type: 'landing', turn: 'left' }
const R: OfpStairSegment = { type: 'landing', turn: 'right' }

/** Staircases: width, segments, and a placement for the placed ones. */
export const STAIRS: Array<[string, number, OfpStairSegment[], Placement?]> = [
  ['stair one flight of 14 risers', 0.9, [{ type: 'flight', risers: 14, length: 3.25 }]],
  ['stair flight left landing flight', 0.9, [F, L, F]],
  ['stair U left', 0.9, [F, L, L, F]],
  ['stair left winder of 3', 0.9, [F, { type: 'winder', turn: 'left', risers: 3 }, F]],
  ['stair right landing 45', 0.9, [F, { ...R, angle: 45 }, F]],
  ['stair right landing 45 clamped wide', 0.9, [F, { ...R, angle: 45, width: 1.5 }, F]],
  ['stair right landing 45 clamped narrow', 0.9, [F, { ...R, angle: 45, width: 0.6 }, F]],
  ['stair right landing 45 snapped', 0.9, [F, { ...R, angle: 45, width: 1.2728 }, F]],
  ['stair ending in a clamped 45 landing', 0.9, [F, { ...R, angle: 45, width: 1.5 }]],
  ['stair ending in a 45 landing 1.27 wide', 0.9, [F, { ...R, angle: 45, width: 1.27 }]],
  ['stair ending in a 45 landing', 0.9, [F, { ...R, angle: 45 }]],
  ['stair straight 8 risers 1 m wide', 1, [{ type: 'flight', risers: 8, length: 2 }]],
  ['stair one riser', 0.9, [{ type: 'flight', risers: 1, length: 0.3 }]],
  ['stair 3 risers 0.15 long', 0.9, [{ type: 'flight', risers: 3, length: 0.15 }]],
  ['stair 2 risers 0.06 long', 0.9, [{ type: 'flight', risers: 2, length: 0.06 }]],
  ['stair 0.04 wide', 0.04, [{ type: 'flight', risers: 5, length: 1 }]],
  ['stair unknown segment dropped', 0.9, [F, { type: 'spiral' }, F]],
  ['stair right winder of 3', 0.9, [F, { type: 'winder', turn: 'right', risers: 3 }, F]],
  ['stair placed at 1 1 facing east', 0.9, [F, L, F], { origin: { x: 1, y: 1 }, rotation: 90, mirror: false }],
  ['stair branching main', 1.2, [{ type: 'flight', risers: 8, length: 1.75 }, { type: 'landing', turn: 'none', length: 1.2 }], { origin: { x: 2, y: 0 }, rotation: 0, mirror: false }],
  ['stair branching left', 1, [{ type: 'flight', risers: 8, length: 2 }], { origin: { x: 1.4, y: 2.35 }, rotation: 270, mirror: false }],
  ['stair branching right', 1, [{ type: 'flight', risers: 8, length: 2 }], { origin: { x: 2.6, y: 2.35 }, rotation: 90, mirror: false }],
  ['stair U right', 0.9, [F, R, R, F]],
  ['stair right landing 75 clamped', 0.9, [F, { ...R, angle: 75, width: 6 }]],
  ['stair flight and four left landings', 0.9, [F, L, L, L, L]],
  ['stair two-storey dog-leg', 0.9, [F, L, L, F, L, L, F]],
  ['stair straight landing 5e-7', 0.9, [F, { type: 'landing', turn: 'none', length: 5e-7 }, F]],
  ['stair winder 0.01 degrees of 200', 0.9, [F, { type: 'winder', turn: 'left', angle: 0.01, risers: 200 }, F]],
  ['stair null flight then a 45 landing', 0.9, [{ type: 'flight', risers: 3, length: 5e-7, width: 3 }, { ...L, angle: 45, width: 0.9 }]],
  ['stair F L L R R R R F', 0.9, [F, L, L, R, R, R, R, F]]
]

/** Compasses, each 0.8 across. */
const COMPASSES: Array<[string, OfpCompassInput, SymbolPaint?]> = [
  ['compass rose north 30', { size: 0.8, northAngle: 30 }],
  ['compass rose north 90', { size: 0.8, northAngle: 90 }],
  ['compass rose north unknown', { size: 0.8, northAngle: null }],
  ['compass rose no fill no background', { size: 0.8, northAngle: 0 }, { fill: null, background: null }],
  ['compass arrow north 30', { size: 0.8, symbol: 'arrow', northAngle: 30 }],
  ['compass arrow north unknown', { size: 0.8, symbol: 'arrow', northAngle: null }]
]

const SCALE_BARS: Array<[string, OfpScaleBarInput, SymbolPaint?]> = [
  ['scale bar 2 m in 4', { length: 2, divisions: 4, units: 'm' }],
  ['scale bar 2 m in 21 thinned', { length: 2, divisions: 21 }],
  ['scale bar 10 ft in 2 feet and inches', { length: 3.048, divisions: 2, units: 'ftIn' }],
  ['scale bar 3 m in 3 no fill no background', { length: 3, divisions: 3 }, { fill: null, background: null }],
  ['scale bar own labels', { length: 1, divisions: 2, labels: ['0', 'half', 'one metre'] }]
]

/** Items: each type at its typical size, and the worked examples. */
const ITEMS: Array<[string, string, number, number, Placement?]> = [
  ...Object.entries(TYPICAL).map(([type, [w, d]]): [string, string, number, number] => [`item ${type} typical`, type, w, d]),
  ['item doubleBed 1.4 x 2.0', 'doubleBed', 1.4, 2],
  ['item singleBed 0.9 x 2.0', 'singleBed', 0.9, 2],
  ['item doubleBed 1.4 x 0.5', 'doubleBed', 1.4, 0.5],
  ['item sofa 2.4 x 0.9', 'sofa', 2.4, 0.9],
  ['item sofa 3.2 x 0.9', 'sofa', 3.2, 0.9],
  ['item armchair 0.25 x 0.8', 'armchair', 0.25, 0.8],
  ['item stovetop 0.6 x 0.6', 'stovetop', 0.6, 0.6],
  ['item stovetop 0.3 x 0.5', 'stovetop', 0.3, 0.5],
  ['item stovetop 0.2 x 0.2', 'stovetop', 0.2, 0.2],
  ['item stovetop 0.9 x 0.6', 'stovetop', 0.9, 0.6],
  ['item fridgeFreezer 0.6 x 0.65', 'fridgeFreezer', 0.6, 0.65],
  ['item kitchenSink 0.8 x 0.6 mirrored', 'kitchenSink', 0.8, 0.6, { origin: { x: 0, y: 0 }, rotation: 0, mirror: true }],
  ['item wallCabinet 0.6 x 0.3', 'wallCabinet', 0.6, 0.3],
  ['item other 1.0 x 0.5', 'other', 1, 0.5],
  ['item cupboard 1.2 x 0.4', 'cupboard', 1.2, 0.4],
  ['item sideboard 2.7 x 0.5', 'sideboard', 2.7, 0.5],
  ['item diningTable 1.8 x 0.9', 'diningTable', 1.8, 0.9],
  ['item gardenTable 1.6 x 0.9', 'gardenTable', 1.6, 0.9],
  ['item rug 1.0 x 1.6', 'rug', 1, 1.6],
  ['item desk 1.0 x 0.6', 'desk', 1, 0.6]
]

export function goldenCases (): GoldenCase[] {
  const cases = [
    ...OPENINGS.map(([key, o, paint]) => ({
      key,
      render: () => writeSvgDocument(noSafetyNet(drawOfpOpening(opening(o), paint), key), { pixelsPerMetre: 400 })
    })),
    ...STAIRS.map(([key, width, segments, placement]) => ({
      key,
      render: () => writeSvgDocument(noSafetyNet(drawOfpStair({ width, segments }), key), { pixelsPerMetre: 200, ...(placement !== undefined ? { placement } : {}) })
    })),
    ...COMPASSES.map(([key, input, paint]) => ({
      key,
      render: () => writeSvgDocument(noSafetyNet(drawOfpCompass(input, paint), key), { pixelsPerMetre: 400 })
    })),
    ...SCALE_BARS.map(([key, input, paint]) => ({
      key,
      render: () => writeSvgDocument(noSafetyNet(drawOfpScaleBar(input, paint), key), { pixelsPerMetre: 200 })
    })),
    ...ITEMS.map(([key, type, width, depth, placement]) => ({
      key,
      render: () => writeSvgDocument(noSafetyNet(drawOfpItem({ type, width, depth }), key), { pixelsPerMetre: 200, ...(placement !== undefined ? { placement } : {}) })
    }))
  ]
  const counts = new Map<string, number>()
  for (const c of cases) counts.set(slug(c.key), (counts.get(slug(c.key)) ?? 0) + 1)
  return cases.map(c => {
    const s = slug(c.key)
    const file = (counts.get(s) ?? 0) > 1 ? `${s}-${createHash('sha256').update(c.key).digest('hex').slice(0, 8)}` : s
    return { key: c.key, file: `${file}.svg`, render: c.render }
  })
}
