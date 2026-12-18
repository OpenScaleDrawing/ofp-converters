// The checks every definition in the shared format must pass here, as
// functions returning the problems found, so a suite can run them over every
// definition and test them on fixtures that break each rule.

import { defaultEnv, defaultParams, type Drawn, type ItemDefinition } from '../../src/format/define.ts'
import {
  isClosed, isRoleFill, isRoleStroke, isRoleText, type Primitive
} from '../../src/format/format.ts'
import { Report } from '../../src/guard.ts'
import { hasUnhandledHoles, lowerDrawn, type PartChooser } from '../../src/ofp/lower.ts'
import { ofpMapping, type SymbolFamily } from '../../src/ofp/mapping.ts'
import { allParts } from '../api-types.ts'

/** Paint that is not by role: literal strokes, fills and text colours. */
export function literalPaint (drawn: Drawn): string[] {
  const out: string[] = []
  drawn.primitives.forEach((p, i) => {
    if (p.kind === 'text') {
      if (!isRoleText(p)) out.push(`#${i} text has a literal colour`)
      return
    }
    if (p.stroke !== undefined && !isRoleStroke(p.stroke)) out.push(`#${i} ${p.kind} has a literal stroke`)
    if (p.fill !== undefined && !isRoleFill(p.fill)) out.push(`#${i} ${p.kind} has a literal fill`)
  })
  return out
}

/** `mark` strokes that are not `drawingOnly`. */
export function marksNotDrawingOnly (drawn: Drawn): string[] {
  return drawn.primitives.flatMap((p, i) =>
    p.kind !== 'text' && p.stroke !== undefined && isRoleStroke(p.stroke) && p.stroke.role === 'mark' && p.drawingOnly !== true
      ? [`#${i} ${p.kind} is a mark but not drawingOnly`]
      : [])
}

/** Closed `outline` strokes that do not state their side. */
export function outlinesWithoutSide (drawn: Drawn): string[] {
  return drawn.primitives.flatMap((p, i) =>
    p.kind !== 'text' && isClosed(p) && p.stroke !== undefined && isRoleStroke(p.stroke) && p.stroke.role === 'outline' && p.stroke.side === undefined
      ? [`#${i} ${p.kind} is a closed outline with no side`]
      : [])
}

/** Whether a primitive is a kind whose side is refused: cubics, ellipses, elliptical arcs, paths with a cubic piece. */
function sideRefused (p: Primitive): boolean {
  if (p.kind === 'cubic' || p.kind === 'ellipse' || p.kind === 'ellipseArc') return true
  return p.kind === 'path' && p.segments.some(g => g.kind === 'cubic')
}

/** Strokes asking for a side on a kind whose side is refused. */
export function refusedSides (drawn: Drawn): string[] {
  return drawn.primitives.flatMap((p, i) =>
    p.kind !== 'text' && sideRefused(p) && (p.stroke?.side === 'inside' || p.stroke?.side === 'outside')
      ? [`#${i} ${p.kind} asks for side ${p.stroke.side}`]
      : [])
}

/** Lowered, every primitive with paint gives at least one primitive, each in a known part, and no fill has a hole lowering does not draw. */
export function loweringProblems (drawn: Drawn, family: SymbolFamily, partFor: PartChooser): string[] {
  const out: string[] = []
  const mapping = ofpMapping(new Report(), {}, family)
  drawn.primitives.forEach((p, i) => {
    const resolved = mapping.resolve(p)
    if (resolved === null) {
      out.push(`#${i} ${p.kind} resolves to nothing at the default paint`)
      return
    }
    if (hasUnhandledHoles(resolved.primitive)) out.push(`#${i} ${p.kind} has a hole lowering does not draw`)
    let lowered
    try {
      lowered = lowerDrawn({ primitives: [p] }, mapping, partFor)
    } catch (e) {
      out.push(`#${i} ${p.kind} failed to lower: ${(e as Error).message}`)
      return
    }
    if (lowered.length === 0) out.push(`#${i} ${p.kind} lowered to nothing`)
    for (const q of lowered) {
      if (!Object.hasOwn(allParts, q.part)) out.push(`#${i} ${p.kind} lowered to part ${q.part}, not a PartName`)
    }
  })
  return out
}

/** Every check, on a definition drawn at its defaults with the given inputs. */
export function definitionProblems (def: ItemDefinition, family: SymbolFamily, partFor: PartChooser, env = defaultEnv(def), params = defaultParams(def)): string[] {
  const drawn = def.draw(params, env)
  return [
    ...literalPaint(drawn), ...marksNotDrawingOnly(drawn), ...outlinesWithoutSide(drawn),
    ...refusedSides(drawn), ...loweringProblems(drawn, family, partFor)
  ]
}

/**
 * Parameter sets beyond the defaults that change what a definition draws:
 * each flag turned over, each choice, counts from 0 to 8, and each length
 * scaled down and up, one parameter at a time.
 */
export function paramVariants (def: ItemDefinition): Array<Record<string, number | string | boolean>> {
  const base = defaultParams(def)
  const out: Array<Record<string, number | string | boolean>> = []
  for (const d of def.params) {
    const values: Array<number | string | boolean> =
      d.unit === 'flag' ? [!d.default]
        : d.unit === 'choice' ? [...(d.choices ?? [])]
          : d.unit === 'count' ? [0, 1, 2, 3, 5, 8]
            : d.unit === 'm' && typeof d.default === 'number' ? [0.2, 0.5, 2, 4].map(k => (d.default as number) * k)
              : []
    for (const v of values) if (v !== d.default) out.push({ ...base, [d.name]: v })
  }
  return out
}
