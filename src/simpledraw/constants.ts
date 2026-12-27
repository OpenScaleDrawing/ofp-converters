// Every tolerance and provisional value the converter uses, in one place. A value
// marked provisional is a judgement no sample settles. Each tolerance gets a case
// just inside it and one just outside it with the rule that uses it.

// ---- Fingerprints -------------------------------------------------------------

// Numbers are compared to four decimal places (OFP's length precision, 0.1 mm).
export const FINGERPRINT_PLACES = 4
// A fingerprint is the first 16 hex digits of a SHA-256.
export const FINGERPRINT_HEX_DIGITS = 16

// ---- Points and ids -------------------------------------------------------------

// A point id a residue names for two ends names both only if they are within
// this distance (m); otherwise it names the first, and the other gets a new point.
export const POINT_ID_DISTANCE = 1e-6
// The same for a point of a shape written as lines. Its residue can hold the point's
// place to the last digit while another element's core holds it at OFP's precision (m).
export const SHAPE_POINT_DISTANCE = 1e-4
// Corner ends this close (m) share a point without moving. Measured as for
// POINT_ID_DISTANCE, the Euclidean distance between the ends, so that an end
// which joins a corner is never refused that corner's point id, or the reverse.
export const POINT_SHARING = 1e-6

// ---- Walls and joins (provisional) ------------------------------------------------

// A wall whose total thickness is at most this (m) is internal; thicker is external.
export const INTERNAL_WALL_MAX_THICKNESS = 0.15
// A corner gap, or a T end short of its host's face, is joined up to this (m).
export const JOIN_LIMIT = 0.5

// ---- Doors and windows ----------------------------------------------------------

// SimpleDraw's walls are this tall (m), and an opening's head is drawn no higher.
export const WALL_TOP = 2.4
// An arch's head is clamped to at least this (m) when drawn.
export const ARCH_MIN_TOP = 0.1
// An opening is drawn at least this tall (m), a door as well as a window, so one
// shorter is listed as drawn differently.
export const OPENING_MIN_HEIGHT = 0.1
// The thickness (m) of one door leaf, for working out where the app clamps a
// leaf set back into the wall.
export const LEAF_THICKNESS = 0.03
// A door's or window's height or sill height comes back as the drawing's default
// (left out) when core's differs from that default by no more than this (m).
export const OPENING_DEFAULT_TOLERANCE = 0.0001

// ---- Staircases (provisional) -----------------------------------------------------

// A part's bottom edge this close (m) to the previous part's top chains to it.
export const STAIR_CHAINING = 0.01
// A straight landing this close (m) in length to one going matches the stair pattern.
export const STAIR_PATTERN = 0.001
// Two parts' risers are equal within this (m).
export const RISER_EQUALITY = 1e-9

// ---- Items and drawing order (provisional) ------------------------------------------

// Units this close (m) belong to one worktop run; a worktop whose outline is this
// close to its run's is that run's.
export const WORKTOP_RUN = 0.005
// The thickness (m) of the worktop slab SimpleDraw puts on a kitchen unit in 3D: a
// unit's height includes it, and an OFP unit's excludes it.
export const WORKTOP_SLAB = 0.03
// A worktop rests on its units when its underside is within this (m) of their top;
// units whose tops are this close share one top.
export const WORKTOP_ELEVATION_TOLERANCE = 0.0001
// Units whose rotations are this close (degrees, OFP's angle precision) lie in one
// frame for a worktop run.
export const WORKTOP_FRAME = 0.001
// An item's 3D height or height off the floor comes back as the drawing's default
// (left out) when core's differs from that default by no more than this (m).
export const ITEM_DEFAULT_TOLERANCE = 0.0001
// Two footprints overlap when they share more than this area (m²).
export const OVERLAP_AREA = 1e-6
// A door's swing is drawn, for overlaps, as this many straight pieces a quarter turn.
export const SWING_ARC_STEPS = 8
// SimpleDraw draws an element of size s, among the items, this much times s / (s + 1)
// further back; an item's fill lies FILL_DEPTH behind the item itself.
export const SIZE_DEPTH = 0.1
export const FILL_DEPTH = 0.001
// A text's drawn width is estimated as its longest line times this many ems.
export const TEXT_WIDTH_EM = 0.55

// ---- Measurement display -------------------------------------------------------

// A track's offset from its line (m) when neither it nor the drawing states one.
export const DEFAULT_MEASUREMENT_OFFSET = 0.2
// A length no longer than this (m) is hidden when the track states no minimum other
// than 0 and the drawing's measurement settings state none.
export const DEFAULT_MIN_DISPLAY_VALUE = 0.1
// The drawing's minimum (m) the load installs when the file has no measurement
// settings, or falsy ones; a new drawing saves the same.
export const LOADED_MIN_DISPLAY_VALUE = 0.05

// ---- Reading other tools' files (provisional) ----------------------------------------

// The gap (m) left between levels laid out side by side.
export const LEVEL_GAP = 2
// The `fontSize` of a level's name.
export const LEVEL_LABEL_SIZE = 0.3
// The em (m) a room's name is drawn at: OFP gives it no size, and this is the size
// the svg-renderer package draws one at.
export const ROOM_NAME_EM = 0.2
// The size (m) of the text naming the type of an OFP item SimpleDraw has no type
// for, drawn on the outline that stands in for it.
export const ITEM_TYPE_LABEL_SIZE = 0.1
// A curve is compared with other elements, and its area taken, as straight pieces no
// further than this (m) from it.
export const CURVE_FLATNESS = 0.001
// Two curves differ visibly when sampled points are further apart than this (m),
// sampling each span at CURVE_SAMPLES points.
export const CURVE_HANDLE_TOLERANCE = 0.001
export const CURVE_SAMPLES = 24
// Up to this size (degrees), neighbouring numbers are under 0.001° apart (OFP's
// precision for angles), so reducing a label's rotation to one turn keeps its
// meaning. A rotation larger than this is read as 0, and reported.
export const MAX_ROTATION = 1e12
// A kitchen unit, wall cabinet or wardrobe from another tool is drawn with one door for
// about each this much of its width (m): OFP does not say how a unit's front is divided.
export const DOOR_WIDTH = 0.6
// An appliance or sink stands in a kitchen unit when its footprint lies within the
// unit's to this (m); a unit's front faces another unit when that unit's footprint
// touches the whole of the front edge to within this.
export const FITTED_TOLERANCE = 0.005
// A part of a kitchen unit beside or above an appliance standing in it is drawn only
// when it is at least this wide or tall (m).
export const UNIT_PIECE_MIN = 0.05
// An oven in a cabinet taller than it is drawn in front of the cabinet, this much narrower
// on each side (m) and with its front this much forward of the cabinet's (m).
export const OVEN_INSET = 0.01
// A kitchen cabinet taller than this (m, without its worktop) is a tall unit, which an oven
// in it is drawn in front of rather than splitting it.
export const TALL_UNIT = 1.2
// A kitchen sink whose top lies within a worktop's thickness over it, to this (m), is set
// into it.
export const SINK_IN_WORKTOP = 0.001
export const OVEN_PROUD = 0.005
// A dining chair is at a table's edge when the middle of its front edge is no further
// than this (m) out from that edge, and its front faces the edge to within
// CHAIR_FACING degrees.
export const CHAIR_REACH = 0.3
export const CHAIR_FACING = 10

// ---- Joins and text -------------------------------------------------------------

// SimpleDraw cuts a mitred end square when the whole corner offset is longer than
// this many times the wider of the two faces' widths (for a trimmed face, the
// wall's own length, when that is shorter).
export const MITRE_FALLBACK_RATIO = 7.5
// An unshared wall end abuts another wall's segment (a T) when it is within this
// (m), plus that wall's width on the end's side, of the segment.
export const T_TOLERANCE = 0.01
// An end no other line shares is mitred with another line's start or end strictly
// closer than this (m), as if the two shared a point, before any T is looked for.
export const NEAR_END = 0.01
// Two walls' ends mitred as a corner from points this far apart or more (m), OFP's
// length precision, have two mitres where OFP draws one; closer, the two are not told apart.
export const CORNER_APART = 0.0001
// Two directions whose cross product is at most this are parallel; two whose dot
// product is at most this are at right angles.
export const ANGLE_EPSILON = 1e-9
// Comparisons of computed lengths allow for this much floating-point error (m).
export const LENGTH_EPSILON = 1e-9

// ---- Stage 2 comparison -------------------------------------------------------------

// An element the converter writes matches one of stage 2's of the same kind whose
// position is within this (m), when no element has its id.
export const STAGE2_MATCH_DISTANCE = 0.05
// Numbers in the two compare equal within these: lengths (m) and angles (degrees).
export const STAGE2_LENGTH_TOLERANCE = 0.0001
export const STAGE2_ANGLE_TOLERANCE = 0.001

// ---- Shapes ------------------------------------------------------------------------------

// The outline (m) of a shape that states none, as the shape tools draw one.
export const OUTLINE_LINE_WIDTH = 0.01
// A rounded corner, and a filled arc, are written as straight pieces of this many degrees.
export const ARC_STEP = 11.25
// A polygon is one of SimpleDraw's shapes when each corner lies within this (m) of that
// shape's: files rounded to the millimetre, as other tools write them, keep their shapes.
export const SHAPE_FIT = 0.001
// Two radii, two sides or two centres of a shape no further apart than this (m) are the
// same: OFP's precision.
export const CIRCLE_TOLERANCE = 0.0001
// SimpleDraw's outline of an ellipse is a band of even width, whose middle is not quite an
// ellipse. OFP's stroke stands for it up to this far off (m), as for a curve.
export const ELLIPSE_BAND_TOLERANCE = 0.001

// ---- Compasses and scale bars ---------------------------------------------------------

// Two compasses point the same way when they are no further apart than this (degrees).
export const COMPASS_AGREEMENT = 0.5
// A scale bar's length, its blocks and their count are compared to this fraction: 7 ft
// works out as 6.999999999999999.
export const SCALE_BAR_TOLERANCE = 1e-9

// ---- PNG export, for the preview overlay -------------------------------------------

// Where SimpleDraw's PNG export puts the drawing: its pixels per metre are the
// image's pixel width over the canvas's `width`, times PNG_SCALE; the drawing's
// origin is at PNG_ORIGIN_AT, as fractions of the image's width and height; y runs down.
// Fitted on sample 01: its wall's ends, at x = -3 m and 3 m on a 10 m canvas, are
// drawn from pixel edge 400 to 1600 of 2000, and its reference line (y = 0) is
// pixel edge 1000. Checked on sample 02's four outer corners.
export const PNG_SCALE = 1
export const PNG_ORIGIN_AT = [0.5, 0.5] as const
// A corner predicted from the calibration lies within this many pixels of the one
// drawn.
export const PNG_CALIBRATION_TOLERANCE_PX = 2
