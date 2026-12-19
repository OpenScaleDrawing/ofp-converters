// Copied from SimpleDraw src/data/vector-items/format.ts, taken 2026-12-18. Changes:
// paint by role, generic primitives and their literal forms; see FORMAT-NOTES.md.

// The vector item format: the drawing primitives an item definition returns.
//
// Everything is in the item frame, in meters, with angles in radians measured
// counterclockwise from +X. Nothing here reaches a renderer: the canvas backend,
// the SVG writer and any later exporter all read the same list.
//
// Paint order is list order, as in SVG.

import type { StrokeStyle } from './support.ts'

export interface Vec { x: number, y: number }

/**
 * Which side of the measured outline a stroke's band sits on. Honored by closed
 * shapes and by arcs (circular and elliptical). Lines, open polylines, open paths
 * and cubics have no inside, so their strokes are always centered.
 */
export type StrokeSide = 'inside' | 'centered' | 'outside'

export interface Dash {
  pattern: StrokeStyle
  /** The resolved multiplier on the pattern's period (not a ladder index). */
  scale: number
}

/** Caps are butt and joins are mitered. A closed shape fits its dash period to its perimeter. */
export interface Stroke {
  width: number
  color: string
  /** 0..1, default 1. */
  opacity?: number
  /** Default 'centered'. Ignored, as centered, where the shape has no inside. */
  side?: StrokeSide
  dash?: Dash
  /** Never set: a stroke with a role is a `RoleStroke`. */
  role?: never
}

/**
 * Filled with the even-odd rule. Holes are disjoint from each other and lie
 * inside the outer shape.
 */
export interface Fill {
  color: string
  /** 0..1, default 1. */
  opacity?: number
  holes?: ClosedShape[]
  /**
   * Fill out to the outer edge of this shape's own stroke rather than to the
   * measured outline, so nothing shows through the gaps of a centered or
   * outside dashed stroke.
   */
  toStrokeEdge?: true
  /** Never set: a fill with a role is a `RoleFill`. */
  role?: never
}

// --- Paint by role ----------------------------------------------------------
//
// A definition may say what a line or fill is rather than how it looks; a
// mapping (the host's) gives the colour, width and dash. A shape's `stroke` is
// either a literal `Stroke` or a `RoleStroke`, told apart by `role`; likewise
// its `fill`. Text carries either `color` or `role: 'label'`.

/** What a line is: the object's outline, a detail inside it, a hidden line, or a drafting mark. */
export type StrokeRole = 'outline' | 'detail' | 'hidden' | 'mark'
/** What a fill is: solid ink, or the page's ground. */
export type FillRole = 'ink' | 'ground'
/** A line's weight, from the mapping's nominal width. */
export type Weight = 'nominal' | 'fine' | 'ultraFine'

/** A role stroke: no colour or dash; the mapping gives them. */
export interface RoleStroke {
  role: StrokeRole
  /** Default 'nominal'. */
  weight?: Weight
  /** Where the ink sits on a closed shape or arc. Default 'centered', as `Stroke`; ignored where the shape has no inside. */
  side?: StrokeSide
  /** Only for a pen that belongs to the artwork (a pictogram's), kept as given. */
  width?: number
}

export interface RoleFill {
  role: FillRole
  holes?: ClosedShape[]
}

export interface TextColor { color: string, role?: never }
export interface TextRole { role: 'label', color?: never }

export type AnyStroke = Stroke | RoleStroke
export type AnyFill = Fill | RoleFill
export type AnyText = TextColor | TextRole

interface Paint<S, F> {
  stroke?: S
  fill?: F
  /** A drafting convention, not part of the physical object (a door's swing). */
  drawingOnly?: true
  /**
   * What this primitive is, for layering: the canvas backend places z by
   * (item type, part). Defaults to the paint kind: 'fill', 'stroke' or 'text'.
   * A primitive with both a stroke and a fill must not set it: `partsOf` would
   * give both paint kinds that one part (`definitions.spec.ts` checks the
   * definitions).
   */
  part?: string
}

export interface LinePrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> { kind: 'line', from: Vec, to: Vec }

export interface PolylinePrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> { kind: 'polyline', points: Vec[], closed: boolean }

/** Closed. Counterclockwise once it has been through `normalizeWinding`. */
export interface PolygonPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> { kind: 'polygon', points: Vec[] }

/** A circular arc from `start` through the signed `sweep`. */
export interface ArcPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> {
  kind: 'arc', center: Vec, radius: number, start: number, sweep: number
}

export interface CirclePrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> { kind: 'circle', center: Vec, radius: number }

/** An elliptical arc: parametric angle `start` through the signed `sweep`, on an ellipse turned by `rotation`. */
export interface EllipseArcPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> {
  kind: 'ellipseArc', center: Vec, rx: number, ry: number, rotation: number, start: number, sweep: number
}

export interface EllipsePrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> {
  kind: 'ellipse', center: Vec, rx: number, ry: number, rotation: number
}

export interface CubicSegment { c1: Vec, c2: Vec, to: Vec }

/** A run of cubic Bézier segments, each starting where the last ended. */
export interface CubicPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> { kind: 'cubic', start: Vec, segments: CubicSegment[] }

/** Axis-aligned, with circular corners. Stays a rounded rectangle; an exporter may expand it. */
export interface RoundedRectPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> {
  kind: 'roundedRect', x0: number, y0: number, x1: number, y1: number, radius: number
}

export type PathSegment =
  | { kind: 'line', to: Vec }
  /** A circular arc from the current point around `center`, through the signed `sweep`. */
  | { kind: 'arc', center: Vec, sweep: number }
  | ({ kind: 'cubic' } & CubicSegment)

/** One continuous subpath, so its corners join. */
export interface PathPrimitive<S = AnyStroke, F = AnyFill> extends Paint<S, F> {
  kind: 'path', start: Vec, segments: PathSegment[], closed: boolean
}

export type TextAlign = 'left' | 'center' | 'right'

interface TextBase {
  kind: 'text'
  text: string
  at: Vec
  height: number
  align: TextAlign
  /** Stays horizontal on screen when the item rotates. */
  upright?: true
  /**
   * The side of the box the label is sized in, in item-frame meters: the text
   * is fitted to the box the way item labels have always been fitted.
   *
   * A renderer that can measure the laid-out text draws it at em
   * `fitWidth × (L / (n × 1.6)) / A`, where `L` is the legacy width estimate
   * of the text, `n` its character count (at least 1) and `A` its measured
   * advance at em 1. That is `fitFontSize` in `aframe/objects/text-bounds.ts`,
   * multiplied by `fitWidth`. A renderer that cannot measure draws it at
   * `height`, which is the same expression with the legacy estimate in place of
   * `A`, and reduces to `fontSizeFromWidth(fitWidth, n × 1.6)`. So in the
   * default text mode the two can differ slightly, by design.
   *
   * At most one text per item carries it: the renderer measures it under the
   * item's id.
   */
  fitWidth?: number
  drawingOnly?: true
  part?: string
}

/**
 * Text the item computes or a person edits. `at` is the center of the text's
 * box. `height` is the font size: the em, in item-frame meters. Laying the
 * text out is the renderer's job. Its paint is `color`, or `role: 'label'`.
 */
export type TextPrimitive<T = AnyText> = TextBase & T

export type ShapePrimitive<S = AnyStroke, F = AnyFill> =
  | LinePrimitive<S, F> | PolylinePrimitive<S, F> | PolygonPrimitive<S, F> | ArcPrimitive<S, F>
  | CirclePrimitive<S, F> | EllipseArcPrimitive<S, F> | EllipsePrimitive<S, F> | CubicPrimitive<S, F>
  | RoundedRectPrimitive<S, F> | PathPrimitive<S, F>

export type Primitive<S = AnyStroke, F = AnyFill, T = AnyText> = ShapePrimitive<S, F> | TextPrimitive<T>

/** The shapes that enclose a region: a fill's outer shape and its holes. */
export type ClosedShape<S = AnyStroke, F = AnyFill> =
  | PolygonPrimitive<S, F> | CirclePrimitive<S, F> | EllipsePrimitive<S, F> | RoundedRectPrimitive<S, F>
  | (PolylinePrimitive<S, F> & { closed: true }) | (PathPrimitive<S, F> & { closed: true })

// The resolved, literal forms: what writers, canvases and exporters read.
export type LiteralPrimitive = Primitive<Stroke, Fill, TextColor>
export type LiteralShapePrimitive = ShapePrimitive<Stroke, Fill>
export type LiteralTextPrimitive = TextPrimitive<TextColor>
export type LiteralClosedShape = ClosedShape<Stroke, Fill>

/** Whether a stroke is a role stroke. `role: undefined` is literal paint. */
export function isRoleStroke(s: Stroke | RoleStroke): s is RoleStroke {
  return s.role !== undefined
}

/** Whether a fill is a role fill. `role: undefined` is literal paint. */
export function isRoleFill(f: Fill | RoleFill): f is RoleFill {
  return f.role !== undefined
}

/** Whether a text's paint is a role. `role: undefined` is literal paint. */
export function isRoleText(t: TextColor | TextRole): t is TextRole {
  return t.role !== undefined
}

/**
 * What a mapping returns for one primitive: the primitive with its paint
 * resolved, and what each paint was. One primitive may carry a stroke and a
 * fill, so each keeps its own role. A paint that was literal has no entry.
 */
export interface Resolved {
  primitive: LiteralPrimitive
  stroke?: { role: StrokeRole, weight: Weight, artwork?: true }
  fill?: { role: FillRole }
  text?: { role: 'label' }
}

const TWO_PI = 2 * Math.PI

/** Whether the primitive encloses a region. A full-turn arc is not a closed shape: use a circle. */
export function isClosed<S, F, T>(p: Primitive<S, F, T>): p is ClosedShape<S, F> {
  switch (p.kind) {
    case 'polygon': case 'circle': case 'ellipse': case 'roundedRect': return true
    case 'polyline': case 'path': return p.closed
    default: return false
  }
}

/** Whether the stroke's `side` applies: closed shapes and arcs. */
export function honorsSide<S, F>(p: ShapePrimitive<S, F>): boolean {
  return isClosed(p) || p.kind === 'arc' || p.kind === 'ellipseArc'
}

/** The side a stroke is actually drawn on. */
export function effectiveSide(p: ShapePrimitive): StrokeSide {
  return honorsSide(p) ? (p.stroke?.side ?? 'centered') : 'centered'
}

/** True when an arc's sweep is a whole turn or more. */
export function isFullSweep(sweep: number): boolean {
  return Math.abs(sweep) >= TWO_PI - 1e-9
}

/** The part each paint kind of the primitive renders as. */
export function partsOf(p: Primitive): { fill?: string, stroke?: string, text?: string } {
  if (p.kind === 'text') return { text: p.part ?? 'text' }
  return {
    ...(p.fill ? { fill: p.part ?? 'fill' } : {}),
    ...(p.stroke ? { stroke: p.part ?? 'stroke' } : {}),
  }
}
