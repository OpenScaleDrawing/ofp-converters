// Copied from SimpleDraw src/data/vector-items/define.ts, taken 2026-12-18. Changes:
// the line-width inputs and a generic `Drawn`; see FORMAT-NOTES.md.

// An item definition: the item type's parameters, declared as data, and a pure
// function from their values to primitives.

import { STROKE_DASH_PATTERNS, type StrokeStyle } from './support.ts'
import type { AnyFill, AnyStroke, ClosedShape, LiteralPrimitive, PolygonPrimitive, Primitive } from './format.ts'
import { normalizeWinding } from './geometry.ts'

/** Every stroke style a definition can draw: the dash table's own keys. */
export const STROKE_STYLES = Object.keys(STROKE_DASH_PATTERNS) as StrokeStyle[]

export type ParamUnit = 'm' | 'deg' | 'count' | 'index' | 'color' | 'text' | 'flag' | 'choice' | 'percent'

/**
 * One parameter. `default` is the value an item that lacks the key draws with
 * today, or, where a type declares otherwise, the value a new item is placed
 * with (that lives with the tool defaults). Every declaration that is not the
 * missing-key value is named in `declarations.spec.ts`. No range: a definition
 * clamps what it cannot draw.
 */
export interface ParamDecl {
  name: string
  unit: ParamUnit
  default: number | string | boolean
  choices?: readonly string[]
}

/** A value from outside the item: the drawing's units, the text mode, the host wall. */
export interface InputDecl {
  name: string
  default: number | string | boolean
}

/** The inputs' values, by name. */
export type Env = Record<string, number | string | boolean>

export interface Drawn<P = Primitive> {
  primitives: P[]
  /** Named closed shapes the item exposes without drawing them (a footprint, a profile). */
  profiles?: Record<string, ClosedShape>
}

/** A drawing whose paint has been resolved: what writers and canvases read. */
export type LiteralDrawn = Drawn<LiteralPrimitive>

export interface ItemDefinition<P = Record<string, unknown>> {
  /** The existing item type, unchanged. */
  type: string
  params: readonly ParamDecl[]
  inputs?: readonly InputDecl[]
  /** The whole type is a drafting symbol, with no physical object behind it. */
  symbol?: true
  /**
   * Drawn once at size 1 and scaled, rather than rebuilt per size: `draw` at
   * size s must equal `draw` at size 1 scaled by s.
   */
  scaleInvariant?: true
  /** The parts this type's primitives use, in paint order. */
  parts: readonly string[]
  /** Whether nothing at all is a legitimate drawing (a door with nothing to mark). */
  mayBeEmpty?: true
  /** Pure. Clamps values it cannot draw and always draws. */
  draw(p: P, env: Env): Drawn
}

/** The declared defaults, as a parameter object. */
export function defaultParams(def: ItemDefinition<unknown>): Record<string, number | string | boolean> {
  return Object.fromEntries(def.params.map(d => [d.name, d.default]))
}

/** The declared input defaults. */
export function defaultEnv(def: ItemDefinition<unknown>): Env {
  return Object.fromEntries((def.inputs ?? []).map(d => [d.name, d.default]))
}

/** A polygon, counterclockwise. */
export function polygon<S = AnyStroke, F = AnyFill>(p: Omit<PolygonPrimitive<S, F>, 'kind'>): PolygonPrimitive<S, F> {
  return normalizeWinding({ kind: 'polygon', ...p } as PolygonPrimitive<S, F>)
}

// --- Line widths, from outside the item -------------------------------------
//
// The host's line widths, in meters. A definition that places geometry by the
// pen (an inset of half a line) reads them here, so its geometry and the
// mapping's strokes never disagree. Both default to 0.01: SimpleDraw's line
// width and its fixed fine pen, so a host that sets neither draws as before.

/** The width of a `nominal` line. */
export const NOMINAL_LINE_WIDTH: InputDecl = { name: 'nominalLineWidth', default: 0.01 }
/** The width of a `fine` line. */
export const FINE_LINE_WIDTH: InputDecl = { name: 'fineLineWidth', default: 0.01 }
/** Both width inputs, for a definition's `inputs`. */
export const LINE_WIDTH_INPUTS: readonly InputDecl[] = [NOMINAL_LINE_WIDTH, FINE_LINE_WIDTH]

function positiveInput(env: Env, decl: InputDecl): number {
  const v = env[decl.name]
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : decl.default as number
}

/** `env.nominalLineWidth` when it is a positive finite number, else its default. */
export function nominalLineWidth(env: Env): number {
  return positiveInput(env, NOMINAL_LINE_WIDTH)
}

/** `env.fineLineWidth` when it is a positive finite number, else its default. */
export function fineLineWidth(env: Env): number {
  return positiveInput(env, FINE_LINE_WIDTH)
}

// --- Reading parameter values defensively --------------------------------

/** A finite number, or the fallback. */
export function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

/** A finite number no smaller than `min`. */
export function atLeast(v: unknown, min: number, fallback: number): number {
  return Math.max(min, num(v, fallback))
}

export function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v !== '' ? v : fallback
}

export function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

export function choice<T extends string>(v: unknown, choices: readonly T[], fallback: T): T {
  return typeof v === 'string' && (choices as readonly string[]).includes(v) ? v as T : fallback
}
