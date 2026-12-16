// The golden cases: one SVG document per case, written by
// tools/update-golden.ts and compared byte for byte by the golden suite.
// A case's file name is a slug of its key: lower-case letters, digits and
// '-', other characters as '-', runs collapsed, at most 80 characters, with
// '-' and the first 8 hex digits of the key's SHA-256 added when two keys
// would share a slug.

import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { drawOfpOpening, writeSvgDocument } from '../../src/index.ts'
import type { OfpOpeningInput, SymbolPaint } from '../../src/index.ts'
import { noSafetyNet } from './check.ts'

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

export function goldenCases (): GoldenCase[] {
  const cases = OPENINGS.map(([key, o, paint]) => ({
    key,
    render: () => writeSvgDocument(noSafetyNet(drawOfpOpening(opening(o), paint), key), { pixelsPerMetre: 400 })
  }))
  const counts = new Map<string, number>()
  for (const c of cases) counts.set(slug(c.key), (counts.get(slug(c.key)) ?? 0) + 1)
  return cases.map(c => {
    const s = slug(c.key)
    const file = (counts.get(s) ?? 0) > 1 ? `${s}-${createHash('sha256').update(c.key).digest('hex').slice(0, 8)}` : s
    return { key: c.key, file: `${file}.svg`, render: c.render }
  })
}
