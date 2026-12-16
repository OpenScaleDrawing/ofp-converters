// The OpenFloorPlan layer for openings: properties as the file has them,
// OpenFloorPlan's defaults filled here, mapped onto the generic door and
// window with the OpenFloorPlan look (arrows on, the pocket leaf dashed in
// the wall, rising doors drawn by the cut plane, no overhead tracks, the
// wall's swing limit, sill lines wherever the opening has a sill).

import { runSymbol } from '../drawing.ts'
import {
  clampedNumber, optionalEnum, optionalNumber, readCount, readJambs, type Report,
  requireNumber, requireRecord, Unusable
} from '../guard.ts'
import { resolvePaint } from '../paint.ts'
import type { DoorKind, OfpOpeningInput, SymbolDrawing, SymbolPaint } from '../types.ts'
import { DEFAULT_WIDTH, doorPrimitives, type DoorSpec, stackDepth } from './door.ts'
import { WINDOW_OPERATIONS, windowPrimitives } from './window.ts'

const KINDS = ['door', 'gate', 'window', 'doorway'] as const

const DOOR_OPERATIONS = ['swing', 'doubleActing', 'pocket', 'sliding', 'slidingFace', 'folding',
  'verticalSliding', 'rollUp', 'revolving'] as const
type DoorOperation = typeof DOOR_OPERATIONS[number]

const GENERIC: Record<DoorOperation, DoorKind> = {
  swing: 'hinged',
  doubleActing: 'doubleActing',
  pocket: 'pocket',
  sliding: 'slidingInOpening',
  slidingFace: 'slidingFront',
  folding: 'bifold',
  verticalSliding: 'verticalSliding',
  rollUp: 'rollUp',
  revolving: 'revolving'
}

function operationOf<T extends string> (r: Report, x: unknown, known: readonly T[], fallback: T, kind: string): T | null {
  if (x === undefined) return fallback
  if (typeof x === 'string' && known.includes(x as T)) return x as T
  const shown = typeof x === 'string' ? JSON.stringify(x.length > 40 ? x.slice(0, 40) + '…' : x) : `a ${typeof x}`
  r.note('unknown-operation', `The ${kind}'s operation ${shown} is not one of its own, so it is drawn closed with no movement mark.`)
  return null
}

/** Draws an opening from its OpenFloorPlan properties, in its gap frame. */
export function drawOfpOpening (input: OfpOpeningInput, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const x = requireRecord(report, input, 'The opening')
    if (typeof x.kind !== 'string') {
      report.note('invalid-value', 'kind is not a string, so nothing is drawn.')
      throw new Unusable('kind')
    }
    let kind: typeof KINDS[number]
    if ((KINDS as readonly string[]).includes(x.kind)) {
      kind = x.kind as typeof KINDS[number]
    } else {
      report.note('unknown-kind', `The opening kind ${JSON.stringify(x.kind.slice(0, 40))} is not known, so it is drawn as a doorway.`)
      kind = 'doorway'
    }
    const width = requireNumber(report, x.width, 'width', { positive: true, length: true })
    const wall = requireRecord(report, x.wall, 'wall')
    const L = requireNumber(report, wall.leftWidth, 'wall.leftWidth', { min: 0, length: true })
    const R = requireNumber(report, wall.rightWidth, 'wall.rightWidth', { min: 0, length: true })
    const wallHeight = requireNumber(report, wall.height, 'wall.height', { positive: true, length: true })
    const sillHeight = requireNumber(report, x.sillHeight, 'sillHeight', { min: 0, length: true })
    const cutHeight = requireNumber(report, x.cutHeight, 'cutHeight')
    const jambs = readJambs(report, x.jambs, 'jambs')
    const inset = optionalNumber(report, x.inset, 'inset', 0, { length: true })
    const insetFace = optionalEnum(report, x.insetFace, 'insetFace', ['left', 'right'] as const, 'left')
    const defaultHeight = kind === 'window' ? 1.2 : kind === 'gate' ? Math.min(2, wallHeight) : 2
    const height = optionalNumber(report, x.height, 'height', defaultHeight, { positive: true, length: true })
    const sillLines = sillHeight > 0
    const p = resolvePaint(report, paint, DEFAULT_WIDTH)
    const T = L + R

    if (kind === 'window') {
      const op = operationOf(report, x.operation, WINDOW_OPERATIONS, 'fixed', 'window') ?? 'fixed'
      const n = readCount(report, x.leaves, 'leaves', { fallback: 1 })
      const f = clampedNumber(report, x.openFraction, 'openFraction', 1, 0, 1)
      const hingeEnd = optionalEnum(report, x.hingeEnd, 'hingeEnd', ['start', 'end'] as const, 'start')
      const swingSide = optionalEnum(report, x.swingSide, 'swingSide', ['left', 'right'] as const, 'left')
      return windowPrimitives({
        width,
        n,
        walls: { L, R },
        c0: insetFace === 'left' ? L - inset : -R + inset,
        op,
        f,
        s: swingSide === 'left' ? 1 : -1,
        e: hingeEnd === 'start' ? -1 : 1,
        jambs,
        sillLines
      }, p, report)
    }

    const base = {
      width,
      L,
      R,
      top: sillHeight + height,
      wallHeight,
      sillHeight,
      cutHeight,
      pocketDashed: true,
      belowCut: true,
      overheadTracks: false,
      swingLimitWall: true,
      sillLines,
      jambs
    }

    if (kind === 'doorway') {
      // A doorway has no leaf: leaf properties are not read.
      const spec: DoorSpec = { ...base, kind: 'opening', n: 1, p: 0, offset: 0, s: 1, e: -1, arrows: false, look: { construction: 'solid', glazed: false } }
      return doorPrimitives(spec, p, report)
    }

    const op = operationOf(report, x.operation, DOOR_OPERATIONS, 'swing', kind)
    const n = readCount(report, x.leaves, 'leaves', { fallback: op === 'revolving' ? 4 : 1 })
    const glazed = optionalEnum(report, x.glazed, 'glazed', [true, false], false)
    const construction = optionalEnum(report, x.leafConstruction, 'leafConstruction', ['solid', 'open'] as const, kind === 'gate' ? 'open' : 'solid')
    const hingeEnd = optionalEnum(report, x.hingeEnd, 'hingeEnd', ['start', 'end'] as const, 'start')
    const swingSide = optionalEnum(report, x.swingSide, 'swingSide', ['left', 'right'] as const, 'left')
    let generic: DoorKind = 'hinged'
    let percent = 0
    if (op !== null) {
      generic = op === 'sliding' && n === 1 ? 'slidingFront' : GENERIC[op]
      if (op === 'swing' || op === 'doubleActing') percent = clampedNumber(report, x.openAngle, 'openAngle', 90, 0, 360) / 1.8
      else if (op !== 'revolving') percent = 100 * clampedNumber(report, x.openFraction, 'openFraction', 1, 0, 1)
    }
    const s = swingSide === 'left' ? 1 : -1
    const D = stackDepth(generic, n)
    const spec: DoorSpec = {
      ...base,
      kind: generic,
      n,
      p: percent / 100,
      offset: insetFace === swingSide ? inset : Math.max(0, T - inset - D),
      s,
      e: hingeEnd === 'start' ? -1 : 1,
      arrows: op !== null,
      look: { construction, glazed }
    }
    return doorPrimitives(spec, p, report)
  })
}
