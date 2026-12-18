// The public API at the type level, checked by npm run typecheck. Removing or
// renaming an exported type, or changing a function's signature, fails to
// compile; so does changing a member of the shapes a renderer relies on (the
// note, the paint, an opening's wall and jambs). Other types are checked by
// name here and by their use in the suites. The two records are also read at
// run time by the api suite.

import type * as api from '../src/index.ts'
import type * as format from '../src/format/format.ts'
import type {
  ArcPrimitive, Bounds, CirclePrimitive, DashName, DoorKind, DoorParams, FillPaint, FillRole, LinePrimitive,
  LengthUnit, Note, NoteCode, OfpCompassInput, OfpItemInput, OfpOpeningInput, OfpScaleBarInput, OfpStairInput, OfpStairSegment, OpeningKind, PartName,
  PathPrimitive, PathSegment, Placement, PolylinePrimitive, Primitive, ShapePrimitive,
  StairDrawing, StairParams, StairSegment, StrokePaint, StrokeRole, StrokeSide, SvgFragmentOptions, SymbolDrawing,
  SymbolPaint, TextPrimitive, Vec, Weight, WindowOperation, WindowParams
} from '../src/index.ts'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T

/** Every exported type, by name. */
export type ExportedTypes = [
  Vec, Placement, DashName, StrokePaint, FillPaint, PartName, StrokeSide, StrokeRole, FillRole, Weight,
  LinePrimitive, PolylinePrimitive, ArcPrimitive, CirclePrimitive, PathSegment, PathPrimitive,
  TextPrimitive, ShapePrimitive, Primitive, Bounds, SymbolDrawing, StairDrawing, NoteCode, Note,
  SymbolPaint, OpeningKind, OfpOpeningInput, OfpStairSegment, OfpStairInput, OfpCompassInput, OfpItemInput, LengthUnit, OfpScaleBarInput,
  DoorKind, DoorParams, WindowOperation, WindowParams, StairParams, StairSegment, SvgFragmentOptions
]

export type Signatures = [
  Assert<Equal<typeof api.drawOfpOpening, (input: OfpOpeningInput, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.drawOfpStair, (input: OfpStairInput, paint?: SymbolPaint) => StairDrawing>>,
  Assert<Equal<typeof api.drawOfpCompass, (input: OfpCompassInput, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.drawOfpItem, (input: OfpItemInput, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.drawOfpScaleBar, (input: OfpScaleBarInput, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.formatScaleBarLabels, (length: number, divisions: number, units: string) => { labels: string[], notes: Note[] }>>,
  Assert<Equal<typeof api.drawDoor, (params: DoorParams, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.drawWindow, (params: WindowParams, paint?: SymbolPaint) => SymbolDrawing>>,
  Assert<Equal<typeof api.drawStair, (params: StairParams, paint?: SymbolPaint) => StairDrawing>>,
  Assert<Equal<typeof api.drawingBounds, (primitives: readonly Primitive[]) => Bounds | null>>,
  Assert<Equal<typeof api.writeSvgFragment, (d: SymbolDrawing, options?: SvgFragmentOptions) => string>>,
  Assert<Equal<typeof api.offsetForSide, (primitive: Primitive, width: number) => Primitive>>,
  Assert<Equal<typeof api.writeSvgDocument, (d: SymbolDrawing, options?: { padding?: number, pixelsPerMetre?: number, decimals?: number, placement?: Placement }) => string>>,
  Assert<Equal<typeof api.NOTE_CODES, readonly NoteCode[]>>,
  Assert<Equal<typeof api.DASH_PATTERNS, Readonly<Record<DashName, readonly number[]>>>>
]

/** The shapes a renderer relies on, member by member. */
export type RendererShapes = [
  Assert<Equal<Note, { code: NoteCode, message: string }>>,
  Assert<Equal<SymbolPaint, { stroke?: string, fill?: string | null, background?: string | null, inWall?: string | null, width?: number, dash?: DashName, side?: StrokeSide }>>,
  Assert<Equal<StrokePaint, { color: string, width: number, dash: DashName, side?: StrokeSide, role?: StrokeRole, weight?: Weight, artwork?: true, fillRole?: FillRole }>>,
  Assert<Equal<FillPaint, { color: string, role?: FillRole }>>,
  Assert<Equal<TextPrimitive['role'], 'label' | undefined>>,
  Assert<Equal<OfpOpeningInput['wall'], { leftWidth: number, rightWidth: number, height: number }>>,
  Assert<Equal<OfpCompassInput, { size: number, symbol?: string, northAngle: number | null }>>,
  Assert<Equal<OfpItemInput, { type: string, width: number, depth: number }>>,
  Assert<Equal<OfpScaleBarInput, { length: number, divisions?: number, units?: string, displayUnits?: string, labels?: readonly string[] }>>,
  Assert<Equal<LengthUnit, 'm' | 'cm' | 'mm' | 'ft' | 'in' | 'ftIn'>>,
  Assert<Equal<OfpOpeningInput['jambs'], { start?: boolean, end?: boolean } | undefined>>
]

/** The package's paint words are the shared format's, so a role or side
 *  passes between them unchanged. */
export type SameWords = [
  Assert<Equal<StrokeSide, format.StrokeSide>>,
  Assert<Equal<StrokeRole, format.StrokeRole>>,
  Assert<Equal<FillRole, format.FillRole>>,
  Assert<Equal<Weight, format.Weight>>,
  Assert<Equal<DashName, import('../src/format/support.ts').StrokeStyle>>
]

/** Every note code: the type checker refuses a missing key and an extra one. */
export const all: Record<NoteCode, true> = {
  'swing-clamped': true,
  'unknown-operation': true,
  'unknown-kind': true,
  'unknown-value': true,
  'invalid-value': true,
  'exit-width-clamped': true,
  'segment-dropped': true,
  'count-capped': true,
  'labels-ignored': true,
  'not-drawn': true,
  'internal-error': true,
  'non-finite-output': true,
  'drawn-as-box': true,
  'unknown-type': true
}

/** Every part name, likewise. */
export const allParts: Record<PartName, true> = {
  leaf: true,
  seam: true,
  swing: true,
  swingOther: true,
  slideArrow: true,
  frame: true,
  glass: true,
  pane: true,
  sill: true,
  head: true,
  doorAbove: true,
  track: true,
  drum: true,
  wing: true,
  leafInWall: true,
  slideArrowInWall: true,
  paneInWall: true,
  outline: true,
  tread: true,
  travel: true,
  background: true,
  quarter: true,
  needle: true,
  block: true,
  label: true,
  unknownMark: true,
  body: true,
  detail: true,
  icon: true
}
