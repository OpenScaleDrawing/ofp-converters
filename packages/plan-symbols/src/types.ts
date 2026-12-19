// The public types. Every one is plain data: no DOM or Node types, so the
// package's API is the same in a browser and in Node.
//
// Lengths are metres. Each drawing is in its element's own frame, y up, and
// the caller places it (see README.md, "Frames").

// ---------------------------------------------------------------------------
// Frames and angles

export interface Vec { x: number, y: number }

/** Used only by the SVG writer. Local (x, y) maps to
 *  origin + x·[cos θ, −sin θ] + y·[sin θ, cos θ], θ = `rotation` in OFP degrees
 *  clockwise, after reflecting x when `mirror` (mirror before rotation). */
export interface Placement { origin: Vec, rotation: number, mirror: boolean }

// ---------------------------------------------------------------------------
// Primitives

/** OpenFloorPlan's dash names (OFP 5.2). */
export type DashName = 'solid' | 'dotted' | 'dashed' | 'longDash' | 'dashDot'
  | 'dashDotDot' | 'sparseDotted' | 'longDashShortDash'

/** Which side of the drawn geometry a stroke's ink sits on, where the shape
 *  has an inside (closed shapes and arcs; an arc's inside is towards its
 *  centre). Absent: centred. */
export type StrokeSide = 'inside' | 'centered' | 'outside'
/** What a line is, in a symbol drawn by role: the object's outline, a detail
 *  inside it, a hidden line (dashed by meaning), or a drafting mark. */
export type StrokeRole = 'outline' | 'detail' | 'hidden' | 'mark'
/** What a fill is, in a symbol drawn by role: solid ink, or the page's ground. */
export type FillRole = 'ink' | 'ground'
/** A line's weight, in a symbol drawn by role: `nominal` is the paint's width;
 *  `fine` and `ultraFine` are thinner. */
export type Weight = 'nominal' | 'fine' | 'ultraFine'

export interface StrokePaint {
  color: string
  width: number
  dash: DashName
  /** Where the ink sits. The geometry is the measured shape; a writer moves
   *  the line in or out by half the width it draws (`offsetForSide`). */
  side?: StrokeSide
  /** What the line is, for a renderer that restyles by meaning. */
  role?: StrokeRole
  /** Its weight, with `role`. */
  weight?: Weight
  /** The pen belongs to the artwork (a pictogram's): its width is drawn as
   *  given, not from the paint's width. */
  artwork?: true
  /** The line draws a fill of this role: a filled ring drawn as one line as
   *  wide as the ring, or the outline that shows a fill when the paint has no
   *  fill colour. */
  fillRole?: FillRole
}
export interface FillPaint {
  color: string
  /** What the fill is, for a renderer that restyles by meaning. */
  role?: FillRole
}

/** What a primitive is, for callers that style or test parts separately.
 *  The list is final: later symbols use only names already here, so a caller's
 *  exhaustive switch keeps compiling. */
export type PartName =
  // openings
  | 'leaf' | 'seam' | 'swing' | 'swingOther' | 'slideArrow' | 'frame' | 'glass'
  | 'pane' | 'sill' | 'head' | 'doorAbove' | 'track' | 'drum' | 'wing'
  // openings: parts drawn over the wall fill beside the gap
  | 'leafInWall' | 'slideArrowInWall' | 'paneInWall'
  // stairs
  | 'outline' | 'tread' | 'travel'
  // reserved for the compass rose and scale bar
  | 'background' | 'quarter' | 'needle' | 'block' | 'label' | 'unknownMark'
  // reserved for item symbols
  | 'body' | 'detail' | 'icon'

interface ShapeBase {
  /** Which mark the primitive belongs to: one thing a reader sees as one (a
   *  leaf with its arcs, arrow, seams and in-wall parts; one sill, head or
   *  glass line; one upright; one "door above" line; a revolving door's drum
   *  with its wings; one stair line, or the travel line with its head).
   *  Numbered from 0 in emission order within a drawing. Information for
   *  callers; nothing in this package relies on it. */
  mark: number
  part: PartName
  stroke?: StrokePaint
  /** Only on closed shapes. */
  fill?: FillPaint
  /** Lies at least partly outside the region the element occupies when
   *  closed: a swung leaf, its arc, a leaf slid out, a revolving drum. */
  beyondOutline?: true
  /** Stairs only. On a `tread` line, its flight's or winder's input index; on
   *  an `outline` line, the index of the one segment all its pieces come
   *  from, absent when they come from more than one. */
  segment?: number
  /** Stairs only: on a `tread` line lying on the edge between two segments. */
  join?: true
}

export interface LinePrimitive extends ShapeBase { kind: 'line', from: Vec, to: Vec }
export interface PolylinePrimitive extends ShapeBase { kind: 'polyline', points: Vec[], closed: boolean }
/** Angles in radians, counter-clockwise from +x; `sweep` signed. */
export interface ArcPrimitive extends ShapeBase { kind: 'arc', center: Vec, radius: number, start: number, sweep: number }
export interface CirclePrimitive extends ShapeBase { kind: 'circle', center: Vec, radius: number }
export type PathSegment =
  | { kind: 'line', to: Vec }
  /** From the current point, about `center`; `sweep` in radians, signed. */
  | { kind: 'arc', center: Vec, sweep: number }
  | { kind: 'cubic', c1: Vec, c2: Vec, to: Vec }
export interface PathPrimitive extends ShapeBase { kind: 'path', start: Vec, segments: PathSegment[], closed: boolean }

/** Text that belongs to the symbol. `at.x` is the anchor point along the
 *  line; `at.y` is the middle of the em box (a renderer that places a baseline
 *  puts it at `at.y − 0.3·height`, taking ascent 0.8 em and descent 0.2 em).
 *  `height` is the em. `rotation` is OFP degrees clockwise in the frame. In a
 *  y-flipped SVG group the renderer counter-flips it about `at`. */
export interface TextPrimitive {
  kind: 'text'
  mark: number
  part: PartName
  text: string
  at: Vec
  height: number
  anchor: 'start' | 'middle' | 'end'
  rotation: number
  color: string
  /** Set on text drawn by role. */
  role?: 'label'
}

export type ShapePrimitive = LinePrimitive | PolylinePrimitive | ArcPrimitive
  | CirclePrimitive | PathPrimitive
/** Paint order is list order. Every number is finite. */
export type Primitive = ShapePrimitive | TextPrimitive

// ---------------------------------------------------------------------------
// What a call returns

export interface Bounds { minX: number, minY: number, maxX: number, maxY: number }

export interface SymbolDrawing {
  primitives: Primitive[]
  /** What the library changed or could not draw (OFP 20.2's report). */
  notes: Note[]
  /** Box of everything drawn, in the drawing's frame: shapes by their
   *  geometry (stroke excluded, arcs by their exact extent), text by its
   *  estimated box; null when nothing is drawn. A caller that rotates the
   *  drawing boxes the transformed points, never this box. */
  bounds: Bounds | null
}

export interface StairDrawing extends SymbolDrawing {
  /** Each segment's outline in the stair frame, index-aligned with the input
   *  segments (at most 1000); `[]` for an empty drawing. null for a segment
   *  not drawn and for one drawn with fewer than 3 distinct points. No
   *  repeated vertices. */
  outlines: Array<Vec[] | null>
  /** The direction-of-travel line, start to head, no repeated vertices. */
  travel: Vec[]
}

/** The list is final: codes for later symbols are reserved now, so a caller's
 *  exhaustive switch keeps compiling. */
export type NoteCode =
  /** A leaf held short of its open angle by its wall. */
  | 'swing-clamped'
  /** An operation not among the kind's own: drawn closed, with no movement mark. */
  | 'unknown-operation'
  /** An opening kind not known: drawn as a doorway. */
  | 'unknown-kind'
  /** Another enumerated value not known: its default used. */
  | 'unknown-value'
  /** Not a finite number, or out of range: its default or limit used. */
  | 'invalid-value'
  /** A stair turn's exit width outside its allowed range. */
  | 'exit-width-clamped'
  /** A stair segment of unknown type, or unusable. */
  | 'segment-dropped'
  /** A count, an array's length or the drawing's size over the library's limit. */
  | 'count-capped'
  /** Reserved for the scale bar: labels of the wrong length, ignored. */
  | 'labels-ignored'
  /** Nothing to draw. */
  | 'not-drawn'
  /** The library failed; the drawing is empty. Never expected. */
  | 'internal-error'
  /** A primitive held a number that is not finite and was dropped. Never expected. */
  | 'non-finite-output'
  /** Reserved for item symbols: an item too small for its symbol, drawn as its box. */
  | 'drawn-as-box'
  /** Reserved for item symbols: an item type with no symbol, drawn as a rectangle. */
  | 'unknown-type'

/** A caller acts on `code` and never parses `message`. */
export interface Note {
  code: NoteCode
  /** One English sentence, for a report a person reads. */
  message: string
}

// ---------------------------------------------------------------------------
// Paint

/** The caller's paint, from an element's `style` (OFP 5.2) or its own. */
export interface SymbolPaint {
  /** Default '#000000'. */
  stroke?: string
  /** Filled parts of openings, stairs, the compass and the scale bar (solid
   *  door leaves, the compass's quarters). null: none; each filled part is
   *  then stroked instead, so it still shows. Item symbols ignore it: their
   *  solid parts are drawn in `stroke`. Default '#000000'. */
  fill?: string | null
  /** The page colour. It never fills a leaf or a pane. It is the stroke of
   *  lines drawn over a filled leaf, the default stroke of an opening's parts
   *  over the wall fill, and the fill of parts that show the ground (the
   *  compass's disc, the scale bar's background). Passed through unchanged
   *  (a CSS variable with a fallback works). null: none; lines over a filled
   *  leaf are then omitted, ground parts are not filled, and parts over the wall
   *  fill take the stroke colour. Default '#ffffff'. */
  background?: string | null
  /** Stroke colour of an opening's parts over the wall fill (`leafInWall`,
   *  `slideArrowInWall`, `paneInWall`). Default: `background`. A caller whose
   *  wall has another fill, or none, passes a colour that shows on it. */
  inWall?: string | null
  /** Line width in metres. Default per symbol. No position in an opening, a
   *  stair, the compass or the scale bar depends on it. An item's may: a
   *  toilet's pan is drawn half of it in from its measured edge, and a writer
   *  draws an inside or outside line half of it in or out. */
  width?: number
  /** Applies to the symbol's ordinary lines. Lines dashed by meaning stay
   *  dashed whatever this says. Default 'solid'. */
  dash?: DashName
  /** Item symbols only: where every outline of a closed shape sits, in place
   *  of the symbol's own choice. Other lines, and other symbols, keep theirs.
   *  Default: the symbol's. */
  side?: StrokeSide
}

// ---------------------------------------------------------------------------
// The OpenFloorPlan layer: properties as the file has them

export type OpeningKind = 'door' | 'gate' | 'window' | 'doorway'

/** One height datum: `sillHeight`, `height`, `wall.height` and `cutHeight`
 *  are metres above the floor of the opening's own level. */
export interface OfpOpeningInput {
  /** Another string is drawn as a doorway, noted `unknown-kind`. */
  kind: string
  /** The opening's own width. */
  width: number
  /** Widths from the opening's gap frame; height is the wall's, or its
   *  level's height. */
  wall: { leftWidth: number, rightWidth: number, height: number }
  /** Whether the renderer strokes a jamb at the start (−x) and end (+x) side
   *  of the gap. Default both true; false where this gap's cut merges with a
   *  neighbour's. */
  jambs?: { start?: boolean, end?: boolean }
  /** Default by kind (OFP 15.1). */
  height?: number
  sillHeight: number
  /** The cut plane of the plan being drawn, in the same datum. */
  cutHeight: number
  /** Default 0. */
  inset?: number
  /** 'left' (default) | 'right'. */
  insetFace?: string
  /** As written in the file. One that is not among the kind's own operations
   *  is drawn closed with no movement mark and noted `unknown-operation`.
   *  Default 'swing' (doors, gates), 'fixed' (windows). */
  operation?: string
  /** Default 1; a revolving door with none draws 4 wings. */
  leaves?: number
  /** Default false. */
  glazed?: boolean
  /** Default 'solid' for doors, 'open' for gates. */
  leafConstruction?: string
  /** 'start' (default) | 'end'. */
  hingeEnd?: string
  /** 'left' (default) | 'right'. */
  swingSide?: string
  /** Degrees, default 90; an amount, clamped to [0, 360]. */
  openAngle?: number
  /** Default 1. */
  openFraction?: number
}

export interface OfpStairSegment {
  type: string
  width?: number
  risers?: number
  length?: number
  turn?: string
  angle?: number
}

/** `start` and `direction` are not inputs: the caller places the drawing. */
export interface OfpStairInput {
  width: number
  /** At most 1000 are drawn. */
  segments: readonly OfpStairSegment[]
}

/** A compass (OFP 11.1). `position` is not an input: the caller places the
 *  drawing at it. */
export interface OfpCompassInput {
  /** The diameter of the circle the symbol fits in. */
  size: number
  /** 'rose' (default) | 'arrow'. Another value draws the rose, noted. */
  symbol?: string
  /** The file's `metadata.northAngle`, OFP degrees clockwise; null when the
   *  file has none (north unknown). */
  northAngle: number | null
}

/** An item (OFP 18). `position`, `rotation`, `mirror` and `name` are not
 *  inputs: the caller places the drawing and labels it. */
export interface OfpItemInput {
  /** A type from OFP 18.1. Any other draws the item's rectangle, noted
   *  `unknown-type`; `other` draws the rectangle with no note. */
  type: string
  /** Size across, in metres. */
  width: number
  /** Size front to back, in metres. */
  depth: number
}

/** OpenFloorPlan's display units (OFP 3.2). */
export type LengthUnit = 'm' | 'cm' | 'mm' | 'ft' | 'in' | 'ftIn'

/** A scale bar (OFP 11.2). `position` is not an input: the caller places the
 *  drawing at it. */
export interface OfpScaleBarInput {
  /** The bar's length along x. */
  length: number
  /** Default 4. */
  divisions?: number
  /** Labels are in `units ?? displayUnits ?? 'm'`; an unknown value of
   *  either is skipped to the next, noted. */
  units?: string
  /** The file's top-level `displayUnits`. */
  displayUnits?: string
  /** The caller's own labels, one per division boundary (`divisions + 1`,
   *  at most 1001); otherwise they are formatted. */
  labels?: readonly string[]
}

// ---------------------------------------------------------------------------
// The generic layer: SimpleDraw's settings, each new one defaulting to its look

export type DoorKind = 'hinged' | 'opening' | 'arch' | 'pocket' | 'slidingFront'
  | 'slidingInOpening' | 'bifold' | 'verticalSliding'
  | 'doubleActing' | 'rollUp' | 'revolving'

export interface DoorParams {
  width: number
  /** Wall thickness right of the reference line. */
  insideWidth: number
  /** Wall thickness left of the reference line. */
  outsideWidth: number
  /** The opening's head. Default 2. */
  top?: number
  kind: DoorKind
  /** Any count of at least 1. */
  leaves: number
  /** Hinged: 50 is 90°. Others: 100 is fully open. */
  percentOpen: number
  /** From the opening-side face to the leaf's near face. */
  offset: number
  /** Seen from the opening side; sliding kinds: the parking side. */
  hinge: 'left' | 'right'
  /** Outward is towards +y. */
  opening: 'inward' | 'outward'
  arrows: boolean
  /** Default 2.4. */
  wallHeight?: number
  /** Default 0. */
  sillHeight?: number
  /** Default 1.2; used only when `verticalLeaf` is 'belowCut'. */
  cutHeight?: number
  /** Default false. */
  planGlazing?: boolean
  /** Default 'solid'. */
  leafConstruction?: 'solid' | 'open'
  /** Default 'solid'. */
  pocketLeaf?: 'solid' | 'dashed'
  /** Default 'always'. */
  verticalLeaf?: 'always' | 'belowCut'
  /** Default true. */
  overheadTracks?: boolean
  /** Default 'simpledraw': 90° when set back, otherwise no limit. 'wall':
   *  90° when set back, 180° at the face. */
  swingLimit?: 'simpledraw' | 'wall'
  /** Default false: solid lines at both faces. */
  sillLines?: boolean
  /** Default both true. */
  jambs?: { start?: boolean, end?: boolean }
}

export type WindowOperation = 'fixed' | 'sideHung' | 'topHung' | 'bottomHung'
  | 'tiltAndTurn' | 'pivot' | 'sliding' | 'verticalSliding'

export interface WindowParams {
  width: number
  /** The pane count; 0 draws nothing (`not-drawn`). */
  segments: number
  /** Absent walls draw a fixed 0.1 m deep window on the reference line. */
  insideWidth?: number
  outsideWidth?: number
  /** Frame line from the reference line, + to the left. */
  offset?: number
  /** Default 'fixed'. */
  operation?: WindowOperation
  /** Default 0. */
  openFraction?: number
  /** Default 'start'. */
  hingeEnd?: 'start' | 'end'
  /** Default 'left'. */
  swingSide?: 'left' | 'right'
  /** Default both true. */
  jambs?: { start?: boolean, end?: boolean }
}

export type StairSegment =
  | { type: 'flight', risers: number, length: number, width?: number }
  | { type: 'landing', turn: 'none', length: number, width?: number }
  | { type: 'landing' | 'winder', turn: 'left' | 'right', angle: number, risers?: number, width?: number }

/** OpenFloorPlan's multi-segment stair model (OFP 17.1). */
export interface StairParams {
  width: number
  segments: readonly StairSegment[]
  /** Default true; false leaves out the direction-of-travel mark. */
  arrow?: boolean
}

// ---------------------------------------------------------------------------
// The SVG writer

export interface SvgFragmentOptions {
  /** Wrap in a transform for this placement. Default none. With `mirror`,
   *  each text also gets `scale(-1,1)` so it does not read backwards. */
  placement?: Placement
  /** Decimal places for numbers, clamped to 0–10. Default 4, trailing zeros
   *  and −0 removed. */
  decimals?: number
  /** Draw every stroke 1 device pixel × this factor wide with
   *  vector-effect="non-scaling-stroke"; dash arrays are then the pattern ×
   *  that pixel width. Default: off, strokes and dashes in metres. */
  nonScalingStroke?: { pixels: number }
  /** Extra attributes on the group, escaped. */
  attributes?: Readonly<Record<string, string>>
}
