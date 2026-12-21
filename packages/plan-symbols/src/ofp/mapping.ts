// OpenFloorPlan's mapping from paint roles to paint: the one place a
// definition's role paint becomes literal paint. It reads the caller's
// `SymbolPaint`, which a renderer builds from the element's style.

import type { Env } from '../format/define.ts'
import {
  isClosed, isRoleFill, isRoleStroke, isRoleText,
  type AnyFill, type AnyStroke, type Fill, type LiteralPrimitive, type Primitive, type Resolved,
  type RoleStroke, type Stroke, type StrokeRole, type StrokeSide, type Weight
} from '../format/format.ts'
import { isRecord, type Report } from '../guard.ts'
import { INTERIOR_WIDTH, resolvePaint, type Paint } from '../paint.ts'

/** Which symbols a mapping serves: they differ in how `ink` is painted, and
 *  only items take the caller's side. */
export type SymbolFamily = 'item' | 'compass' | 'scaleBar'

/** The width of a `nominal` line when the paint gives none, in metres. */
export const NOMINAL_DEFAULT = 0.01

const SIDES: readonly StrokeSide[] = ['inside', 'centered', 'outside']

export interface OfpMapping {
  family: SymbolFamily
  paint: Paint
  /** The caller's side for item outlines, when given and known. */
  side: StrokeSide | undefined
  /** Line widths by weight, in metres. */
  widths: Record<Weight, number>
  /** The definition's line-width inputs, from the same widths as the strokes. */
  env: Env
  /** One primitive's paint resolved; null when nothing of it is drawn. */
  resolve: (p: Primitive) => Resolved | null
}

/** The widths of the three weights from the nominal width. */
export function weightWidths (nominal: number): Record<Weight, number> {
  return { nominal, fine: Math.min(nominal, INTERIOR_WIDTH), ultraFine: Math.min(0.75 * nominal, INTERIOR_WIDTH) }
}

function readSide (r: Report, x: unknown, family: SymbolFamily): StrokeSide | undefined {
  if (!isRecord(x) || x.side === undefined || family !== 'item') return undefined
  if (SIDES.includes(x.side as StrokeSide)) return x.side as StrokeSide
  r.note('unknown-value', 'paint.side is not inside, centered or outside, so each line keeps its own side.')
  return undefined
}

/**
 * The mapping for one drawing. `paint` is the caller's, guarded as every
 * symbol guards it; notes go to `r`.
 *
 * | Role | Colour | Width | Dash |
 * | `outline`, `detail`, `mark` | stroke | by weight | the paint's |
 * | `hidden` | stroke | by weight | dashed |
 * | fill `ink` | items: stroke; others: fill, and with no fill the shape's outline is stroked instead | | |
 * | fill `ground` | background; none: not drawn | | |
 * | text `label` | stroke | | |
 *
 * A role stroke with its own width (an artwork pen) keeps it. For items, the
 * caller's `side` replaces the definition's on every `outline` stroke of a
 * closed shape.
 */
export function ofpMapping (r: Report, paint: unknown, family: SymbolFamily): OfpMapping {
  const p = resolvePaint(r, paint, NOMINAL_DEFAULT)
  const side = readSide(r, paint, family)
  const widths = weightWidths(p.width)
  const env: Env = { nominalLineWidth: widths.nominal, fineLineWidth: widths.fine }

  const dashOf = (role: StrokeRole): Stroke['dash'] => {
    const name = role === 'hidden' ? 'dashed' : p.dash
    return name === 'solid' ? undefined : { pattern: name, scale: 1 }
  }

  const roleStroke = (s: RoleStroke, closed: boolean): { stroke: Stroke, info: NonNullable<Resolved['stroke']> } => {
    const weight = s.weight ?? 'nominal'
    const artwork = s.width !== undefined
    const chosenSide = family === 'item' && side !== undefined && s.role === 'outline' && closed ? side : s.side
    const dash = dashOf(s.role)
    return {
      stroke: {
        width: artwork ? s.width as number : widths[weight],
        color: p.stroke,
        ...(chosenSide !== undefined ? { side: chosenSide } : {}),
        ...(dash !== undefined ? { dash } : {})
      },
      info: { role: s.role, weight, ...(artwork ? { artwork: true as const } : {}) }
    }
  }

  const resolve = (q: Primitive): Resolved | null => {
    if (q.kind === 'text') {
      if (!isRoleText(q)) return { primitive: q }
      const { role: _role, color: _color, ...rest } = q
      return { primitive: { ...rest, color: p.stroke }, text: { role: 'label' } }
    }
    const out: Resolved = { primitive: q as LiteralPrimitive }
    let stroke: Stroke | undefined
    let fill: Fill | undefined
    const s: AnyStroke | undefined = q.stroke
    if (s !== undefined) {
      if (isRoleStroke(s)) {
        const made = roleStroke(s, isClosed(q))
        stroke = made.stroke
        out.stroke = made.info
      } else {
        stroke = s
      }
    }
    const f: AnyFill | undefined = q.fill
    if (f !== undefined) {
      if (isRoleFill(f)) {
        out.fill = { role: f.role }
        const holes = f.holes !== undefined ? { holes: f.holes } : {}
        if (f.role === 'ground') {
          if (p.background !== null) fill = { color: p.background, ...holes }
        } else if (family === 'item') {
          fill = { color: p.stroke, ...holes }
        } else if (p.fill !== null) {
          fill = { color: p.fill, ...holes }
        } else if (stroke === undefined) {
          // No fill colour: the shape's outline is stroked instead, so it still shows.
          stroke = { width: widths.nominal, color: p.stroke, side: 'centered' }
        }
      } else {
        fill = f
      }
    }
    if (stroke === undefined && fill === undefined) return null
    const { stroke: _s, fill: _f, ...geometry } = q
    out.primitive = {
      ...geometry,
      ...(stroke !== undefined ? { stroke } : {}),
      ...(fill !== undefined ? { fill } : {})
    } as LiteralPrimitive
    return out
  }

  return { family, paint: p, side, widths, env, resolve }
}
