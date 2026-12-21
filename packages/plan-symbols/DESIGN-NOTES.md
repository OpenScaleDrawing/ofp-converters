# Design notes

Why the code is the way it is, keyed by concept: each choice of taste, each
reading of the OpenFloorPlan specification, each limit and constant, with its
reason. Kept to what a maintainer needs before changing the thing a section
describes.

## Building

The package builds with `npm run build` (`tools/build.mjs`) and has no
`prepare` script. npm runs a `file:`-linked package's `prepare` before the
links between packages exist and without its devDependencies, so a project
that depends on these packages builds them from its own `prepare` instead, in
dependency order (see `svg-renderer/tools/build-all.mjs`). `tools/build.mjs`
is plain JavaScript so it runs before anything is built; it spawns `tsc` from
whatever `typescript` resolves from the package, and exits 2 (could not run)
when none does, which `build-all.mjs` reports as did not run.

## Tests

`npm test` runs each file in `test/suites/` on its own and reads the TAP it
writes. Two things differ from the sibling packages' runner:

- **Each file is run directly** (`node <file>`), not under `node --test`,
  with the TAP reporter writing to a fresh file of its own. Under `--test`, a
  file that declares no tests, or exits early, still prints a passing
  summary; run directly it writes no TAP, which the runner reads as did not
  run (exit 0) or fail (non-zero exit). Only the TAP file is read, so a suite
  that prints to stdout cannot forge a test point or a summary. The TAP
  directory is new on every run: Node leaves an existing destination file
  untouched when a run writes nothing, so a reused path would read the
  previous run's results.
- **Counts are exact**: a file's leaf count must equal its entry in
  `test/expected-counts.json`, so a data-driven suite that shrinks is caught.

Run on its own suites, the runner also refuses a `dist/` older than `src/`,
because the `dist` and `bundle` suites test the build. `npm test` builds
first. The runner's guarantees are tested by `test/suites/runner.ts` against
one fixture directory per verdict under `test/fixtures/runner/`.

**The coincidence check** (`test/lib/coincidence.ts`) is the one automated
test of crowding, and it looks for true duplicates only: two strokes on the
same line. Two straight pieces coincide when their lines, compared
undirected, are within 1e-9 rad, and at least 1e-4 m of one lies within
1e-6 m of the other; two arcs when their centres and radii are within 1e-6 m
and they share 1e-4 m of arc; never a line and an arc. There is no exemption
for pieces that share an endpoint. For an opening, the renderer's wall faces
and jambs are pieces too, on the sides whose jamb is drawn. A staircase's
`travel` pieces are compared only with each other, because a later, wider
segment's lines can correctly lie on the travel line.

On staircases the check runs only within the stated ranges (turns of 1° or
more, segment lengths and widths of 0.01 m or more) and on walks whose
heading stays within 180°: the running total of the turns, the start's 0
included, spreads at most 180°. Every heading of such a walk lies in one
half-plane of directions, so its travel line cannot retrace itself. The scope
is decided from the inputs, never from the drawing under test, so a builder
bug cannot shrink it, and the property suite fails if fewer than 450 of its
500 walks are in scope. Outside the scope, drawings are defined and pinned by
worked examples but not checked: a walk that turns back over itself draws one
travel line that retraces itself, which is correct.

## Public API

Every exported type is plain data, and output is primitives or an SVG string,
so the API is the same in a browser and in Node; `tsconfig.src.json` keeps the
source from reaching Node or the DOM. `NoteCode` and `PartName` are final:
codes and part names for later symbols are reserved now, so a caller's
exhaustive switch keeps compiling as symbols are added.

## Inputs, limits and the two safety nets

Every input passes one guard (`src/guard.ts`). A required value that cannot
be used gives an empty drawing with an `invalid-value` note naming it; an
optional one takes its default with `invalid-value` (numbers) or
`unknown-value` (names). Lengths are clamped to 1e6 m, counts rounded and
capped at 1000 (SimpleDraw's own cap), and a drawing holds at most 20,000
primitives; whichever limit fires, the drawing carries one `count-capped`
note naming each cause once, with how many times it fired and where first,
so the note stays short however large the input. Nothing loops on a value
that is not capped.

Two codes mean the library itself failed and are never expected:
`internal-error` (a builder threw; the entry point caught it) and
`non-finite-output` (a primitive held NaN or Infinity and was dropped). The
tests run the non-finite filter in a strict mode that throws, so a test that
draws proves the builder, not the filter.

Thresholds are compared with a tolerance of 1e-9 in the direction that keeps
a designed value on its stated side, so no result depends on the order of
floating-point operations.

## Bounds

A drawing's `bounds` box shapes by their geometry, stroke excluded, with arcs
and curves by their exact extent, and text by an estimated box: each
character's width as SimpleDraw's proxy (`m` and `w` 1.69 em, `.`, `'` and
`"` 0.43 em, anything else 0.61 em) by one em. It is in the drawing's own
frame; a caller that turns the drawing boxes the turned points.

## The SVG writer

Arcs are `A` commands, a sweep of a whole turn split in two (an arc whose
ends meet draws nothing). Strokes are centred with butt caps and mitre joins;
dash arrays are OpenFloorPlan's patterns times the stroke width, or times the
pixel width when strokes do not scale. Text is written for a y-up group: it is
un-flipped about its anchor, turned there, and its baseline set 0.3 em below
the middle of its em box. Text loses characters XML does not allow. The
writer never throws: bad options take their defaults, and a primitive holding
a non-finite number, missing a field, or otherwise unreadable is skipped.
The finiteness test walks every value a primitive holds, so a caller-built
primitive that refers to itself, or shares objects many levels deep, is still
skipped and never throws, but can take from milliseconds to minutes or more
to reject; the library's own drawings never hold one. A
document whose size would not be a finite number uses the default padding and
scale, or failing that an empty frame, and says so in a comment.

A stroke with a `side` is written centred on its shape moved by half the
width written (`offsetForSide`); a filled shape with a moved stroke is
written as two elements, its fill on the measured shape and then its stroke,
so the fill never shrinks with the pen. Non-scaling strokes have no width in
metres, so they are written centred: a one-pixel line shows no side.

## The shared format

Item symbols, the compass rose and the scale bar are written as definitions
in SimpleDraw's vector item format, copied into `src/format/` and laid out as
SimpleDraw lays it out, so a definition copies between the two with only its
import specifiers changed. The rule that makes that true is tested
(`format-imports`): every file under `src/format/` imports only from
`src/format/`, never from the rest of the package. What SimpleDraw's files
import from elsewhere in SimpleDraw is carried in `src/format/support.ts`.
Every change from SimpleDraw's format is recorded in `FORMAT-NOTES.md`, which
is the only bridge between the two copies: they will drift, and the notes say
how to bring each change across.

`src/format/definitions/` holds the definitions; test fixtures in the format
live under `test/fixtures/format/`, never there.

## Paint by role: the mapping

Definitions here paint by role (`outline`, `detail`, `hidden`, `mark`; fills
`ink` and `ground`; text `label`) and never by colour, so the caller's paint
applies to every symbol alike. `src/ofp/mapping.ts` is the one place role
paint becomes literal paint:

- Colour is the paint's `stroke`, dash the paint's `dash`, except `hidden`,
  which is always dashed: it is dashed by meaning.
- Widths by weight: `nominal` is the paint's `width` (default 0.01 m), `fine`
  `min(nominal, 0.004)` and `ultraFine` `min(0.75 · nominal, 0.004)`: the
  interior and arrow widths openings use. A stroke whose definition gives its
  own width is an artwork pen (a pictogram's) and keeps it, marked
  `artwork: true`.
- An item's `ink` fill is the stroke colour: an item's own `style.fill` fills
  its rectangle under the symbol (the renderer draws that), so the symbol's
  solid parts follow the line colour. The compass rose's and scale bar's
  `ink` is the paint's `fill`; with none, the shape's outline is stroked
  instead, nominal and centred, as a leaf is. `ground` is the paint's
  `background`, and with none it is not drawn.
- The definition's line-width inputs are set from the same widths, so
  geometry placed by the pen and the pen itself never disagree.
- **The caller's side** (`paint.side`) is for items only: it replaces the
  definition's side on every `outline` stroke of a closed shape. Details,
  hidden lines and marks keep theirs, and other symbols ignore it, silently.
  An unknown value is ignored with `unknown-value`, as an unknown dash is.

## Lowering

`src/ofp/lower.ts` turns a definition's drawing into this package's
primitives, so callers see the same kinds for every symbol: polygons become
closed polylines, rounded rectangles closed paths of lines and arcs, cubics
open paths of cubic segments, and ellipses paths of cubics (one per quarter
turn of parameter, a radial error of about 3·10⁻⁴ of the radius). An ellipse
or elliptical arc whose radii are equal lowers to a circle or an arc, so its
side can still be placed exactly. Text keeps its point, takes its anchor from
its alignment, and is not turned; `fitWidth` is ignored and `height` used, as
a renderer that cannot measure text does. `upright` is not honoured: text
turns with the caller's placement.

A fill with holes cannot be written as one of this package's fills. The one
shape that has them in scope, a pictogram's ring (a circle with one
concentric circular hole), is written as a circle stroked along the ring's
middle, as wide as the ring, solid and marked `artwork`. Any other hole is
dropped, and the shape filled whole; the format checks refuse a definition
that has one, so none arrives unnoticed.

Each lowered primitive keeps what its paint was: a stroke's `role`, `weight`
and `artwork`, a fill's `role` and a text's `role`, so a renderer can restyle
by meaning without parsing parts. Its part is chosen by the symbol: an item's
pictogram is `icon`, its outlines (open or closed) `body` and everything else
`detail`; the compass rose and scale bar map their definitions' own part
names. Each definition primitive is one `mark`, numbered in order, and a
primitive that draws nothing (ground with no background) is left out without
renumbering the rest.

## A stroke's side

A stroke may sit inside, centred on or outside its shape's measured outline.
The geometry is never moved for it: bounds, and the check that keeps an item
in its rectangle, read the measured shape, and the stroke carries its side.
The writer moves the line by half the width it actually draws, which only it
knows (a renderer may draw a hairline, or its own width).
`offsetShape` (`src/format/geometry.ts`, so SimpleDraw can copy it) does the
move on the format's kinds; `offsetForSide` wraps it for this package's
primitives and returns the primitive unchanged, to be drawn centred, whenever
it cannot move it exactly:

- The inside of an arc is towards its centre, whichever way it sweeps.
- Polygons and closed polylines move each edge and miter the corners, the
  join the writer draws. A square corner of a rounded rectangle stays
  square for the same reason.
- In a closed path of lines and arcs, pieces meeting tangentially stay
  tangent; pieces meeting at an angle (a scalloped edge) are joined where the
  moved pieces meet, the intersection nearest the original corner.
- **The miter limit.** On the outer side of a corner the moved pieces part
  and are joined where their extensions meet. Where that point lies more than
  4 times the distance moved from the corner (SVG's default miter limit), or
  two moved circles do not meet at all (a shallow notch between a shrub's
  lobes, moved in), the gap is closed instead: by an arc of that distance
  about the corner in a path, which is exact, and by a bevel in a polygon,
  which has no arcs.
- Shapes with no inside (lines, open polylines and paths) are returned
  unchanged, as the format ignores their side. A cubic, an ellipse with
  unequal radii and a closed path with a cubic piece are `unsupported`; the
  format checks refuse a definition that asks for a side on one.
- **Never inside out:** a move that would take a radius or a corner radius
  below 0, cross a rectangle, reverse an edge or an arc, leave two moved
  pieces not meeting on the inner side of a corner, or make the moved outline
  touch or cross itself (a narrow neck moved in) is `wouldInvert`, and the
  shape is drawn centred. A radius that reaches exactly 0 (within a
  tolerance scaled to the shape) is a square corner: in a path the arc
  collapses to its centre and its neighbours meet there. A rounded corner
  whose radius would go below 0 is refused even though a square corner would
  be the exact answer: one rule, applied the same way to every kind, is
  easier to trust than a set of exceptions, and the case needs a pen wider
  than twice the corner radius.
- `offsetForSide`'s result is for drawing: its stroke no longer carries a
  side, so passing it through again (a writer does) does not move it twice.

## Compasses

`drawOfpCompass` draws OFP 11.1's compass from the format's definitions:
SimpleDraw's compass rose (`compass-rose.ts`, by role), or the north arrow
(`north-arrow.ts`), and over either, when north is unknown, the "?" of
`north-unknown.ts`.

- **The box.** Each is drawn in a square of side `b = 0.975 · size`, about its
  centre. An upright "N" then stays inside the circle of diameter `size` at
  any north angle: its far corner reaches `0.5085 b` from the centre, at most
  `0.496 size`. `compass` checks the fit at every 3°.
- **SimpleDraw's geometry, unchanged.** For a square box its layout reduces
  to constants: circle radius `r = b/6`; quarters from 90° and 270°; stubs to
  `b/2`; arrowhead tip `0.374 b`, base `0.374 b − r`, half-width `b/12`; "N"
  at `0.437 b`, em `charProxyEm('N', 0.09 b) = 0.1221 b`. The circle is at
  `r`, stroked inside by the rose's own pen (`0.08 r`), so it is written at
  `0.96 r`.
- **The pen is the rose's**, not the paint's width: it scales with the rose,
  as in SimpleDraw, and is marked `artwork`. The north arrow uses the same pen
  (`0.08 · b/6`) and label size, so the two read as one family. The arrow's
  geometry: shaft from `−0.40 b` to the arrowhead's base at `0.08 b`; tip
  `0.30 b`, base half-width `0.10 b`; "N" at `0.41 b`.
- **North is drawn inside the symbol.** The definition draws north up; every
  shape is turned clockwise by `northAngle` (reduced modulo 360) about the
  centre, and each text's point turned with it while the text stays at
  rotation 0. So the caller only translates the drawing to `position`.
- **North unknown** is `northAngle` null or absent (OFP 11.1: absent means
  unknown), and also a value that is not a finite number, noted
  `invalid-value`. The symbol points to 12 o'clock and the "?" is drawn at
  `(0.22 b, −0.22 b)`, em `0.16 b`, in the lower-right quarter, clear of the
  stubs, the quarters and the circle; part `unknownMark`. Its definition is
  lowered on its own, so its part cannot be confused with the "N", and its
  `mark` follows the symbol's.
- **Parts.** `background` → `background`, `quarters` → `quarter`, `needle`
  and `needleShaft` → `needle`, `outline` → `outline`, `labels` → `label`.
- **Paint.** `ink` is the paint's `fill` (with none, the quarters and
  arrowhead are stroked instead); `ground` is `background` (none: no disc);
  lines and text are `stroke`. The caller's `side` is ignored, silently: it is
  for items.
- **Known answers.** The rose's worked examples (size 0.8, north 30°: tip
  `(0.14586, 0.252637)`, "N" at `(0.17043, 0.295193)`, the first quarter's
  edge to `(0.065, 0.112583)`), the arrow's (tip `0.234 · (sin 30°, cos 30°)`)
  and the "?" at `(0.1716, −0.1716)` were worked before the rose was copied
  from SimpleDraw and still hold: SimpleDraw's square layout gives the same
  constants. The one geometric difference from that earlier design is the
  circle, now at `r` stroked inside rather than at `0.96 r` centred, which
  writes the same line at the default pen.

## Scale bars

`drawOfpScaleBar` draws OFP 11.2's bar with the format's own scale-bar
definition (`ofp-scale-bar.ts`, not SimpleDraw's, whose blocks follow its own
bucketing) and adds the labels itself.

- **Size.** The bar is `length` along x about its centre (OFP's `length` is
  the definition's `width`), and `length / 40` deep (`δ`): OFP stores no
  depth, and a fortieth reads as a bar at any length. `divisions` equal
  blocks, the first and every other one filled; no separator. The outline is
  inside, by the bar's own pen, `0.05 δ`, marked `artwork`, so it scales with
  the bar as SimpleDraw's does.
- **Inputs.** `length` must be a positive finite number (clamped to 1e6 m),
  or nothing is drawn. `divisions` is optional: absent 4; not finite or below
  0.5, 4 with `invalid-value`; otherwise rounded (`invalid-value` if that
  changed it) and capped at 1000 (`count-capped`). Units are
  `units ?? displayUnits ?? 'm'`, an unknown value of either skipped to the
  next with `unknown-value`.
- **Labels** sit at the boundaries, their middles `0.9` em below the bar, em
  `1.2 δ`, anchored at their middle, in the stroke colour. That em is a taste
  choice, not a port: SimpleDraw's `1.2 δ` is a glyph height, from which it
  derives a larger em, so these labels are about two-thirds of SimpleDraw's
  size. Labels are part of the drawing's bounds. The caller's own `labels`
  are used when there is one string per boundary; otherwise they are ignored
  with `labels-ignored` (and a list over 1001 entries is not read, with
  `count-capped`) and the labels formatted.
- **The label rule** (`formatScaleBarLabels`, public) works in whole
  nanometres, because binary floating point defeats decimal ties
  (`1.005 * 100` is `100.49999999999999`): each boundary is rounded to the
  unit's step (0.01 m, 0.1 cm, 1 mm, 0.01 ft, 0.1 in, 1/8 in), a half
  rounding up; while two labels are equal the step is made ten times finer
  (feet and inches: halved, down to 1/64 in), at most three times. Decimal
  units drop trailing zeros and write the unit once, after the last label
  (`2 m`); `ft` is decimal feet. Feet and inches carry exactly and reduce
  their fractions: `0`, `5'`, `7 5/8"`, `5/8"`, `1'-7 5/8"`, `4'-11"`,
  `1'-0 1/8"`.
- **Thinning** generalises SimpleDraw's fit rule. A label's width is
  estimated as for bounds; two labels touch when their middles are closer
  than half their widths' sum plus 0.8 em. Every k-th boundary is kept, for
  the smallest k at which no two kept labels touch, the last always kept and
  the one before it dropped if those two touch; failing every k, only the two
  ends. No note: it is a drawing choice. SimpleDraw goes straight to the two
  ends; stepping k keeps more labels.
- **Differences from svg-renderer**, for its maintainers: it rounds imperial
  lengths to 1/16 in where this rule uses 1/8 in, and caps divisions at 100
  where this caps at 1000.

## Items

`drawOfpItem` draws OFP 18's items from the format's definitions
(`furniture.ts`, `sofa.ts` and, for new designs, a file each), their
settings filled from the item's `width` and `depth` by a type table
(`src/ofp/items.ts`). The frame is SimpleDraw's furniture frame: x across,
the back at +y; OFP's `depth` is the definition's `length`. The caller places
the drawing (position, rotation, mirror) and adds the label: items draw no
text.

- **One rule keeps a symbol inside its rectangle.** The drawing is lowered
  and its exact bounds taken (`drawingBounds`, exact for arcs and cubics). If
  anything lies outside `width × depth` (to `1e-9 × max(1, width, depth)`),
  the plain rectangle is drawn instead, noted `drawn-as-box`. The bounds are
  of the measured geometry, which a stroke's side never moves, so neither the
  line width nor the caller's side can box an item. This one check covers
  every fixed-size part that does not shrink with the item (pillows, hob
  rings, the hood's chimney, the drain, the cistern, the cover band, sofa
  arms): no definition carries minimum sizes. Overlap *inside* the rectangle
  is not caught by it; it is handled where it happens (hob rings, and counts
  that follow size).
- **The box** takes the type's own outline role and side: dashed for the
  wall-mounted types (the wall cabinet, the extractor hood, `wallShelf`,
  `tv`, `mirror` and `picture`), centred for run units, inside otherwise.
- **What is meant to sit outside is turned off**: drawers closed
  (`drawerOpening` 0, so the front panel only), hinged doors closed
  (`doorsOpen` false), no table chairs. The check then catches only true
  misfits.
- **Door counts** (taste): hinged doors one per 0.6 m of width, at least one
  (`max(1, floor(w / 0.6 + 1e-9))`); sliding doors one per 0.9 m, at least
  two (`max(2, floor(w / 0.9 + 1e-9))`). The cupboard and sideboard are also
  given `doorWidth = w / doors`, which SimpleDraw's definitions do not derive
  (they default to 0 and draw no doors). Wardrobe, sideboard: sliding;
  cupboard, wall cabinet, kitchen cabinet, `tvUnit`: hinged, closed;
  `kitchenIsland`: hinged, closed, by its longer side, on each long side.
  The kitchen sink draws no doors, its carcass running to the front so its
  front lines up with its neighbours'. A fridge or fridge-freezer up to
  0.6 m wide has one door across its front (a freezer under a fridge shows
  one door in plan); wider, two side by side, `w / 2` each. Whether it has a
  freezer says nothing about its doors; OpenFloorPlan 0.0.1 carries no door
  count.
- **Sofa seats** are `max(1, floor((w − 0.3) / 0.8 + 1e-9))`: 2.0 m (a common
  sofa, and SimpleDraw's default) and 2.4 m give two, 3.2 m three; one seat
  below 1.9 m. A seat of 0.8 m is the widest that keeps 2.0 m at two and the
  narrowest that keeps 2.4 m at two. `twoSeatSofa` always two.
- **Hob rings** use SimpleDraw's layouts. The candidates are 5, then 4, then 2
  from 0.75 m wide, and 4 then 2 below (taste: a standard 0.6 m hob has
  four). The first whose rings (radius 0.07 m) all lie inside the hob with at
  least 0.02 m between any two is drawn; if none fits, the box. 0.6 × 0.6 has
  four, 0.3 × 0.5 two stacked, 0.9 × 0.6 five, 0.2 × 0.2 the box.
- **Counts that follow size are capped at 1000** before anything is drawn,
  with `count-capped`: doors, sofa seats, and the kitchen sink's grooves
  (which its definition caps itself; the cap is noted here). An item then
  drawn as its box has no `count-capped` note: the cap describes nothing
  drawn. Each count
  formula adds 1e-9 before rounding down, so a width of exactly 1.8 m gives
  three hinged doors.
- **Outline sides.** Run units (kitchen cabinets, the kitchen sink, the hob,
  the fridge-freezer and the fridge, and the oven, dishwasher, washing
  machine, tumble dryer and range cooker) stroke their outline centred, so a
  run of units shares single lines; the wall cabinet's carcass, `hidden`
  rather than `outline`, is centred too. Their doors and drawer fronts are
  centred as well, so carcass and front share one line where they meet.
  Everything else keeps SimpleDraw's inside stroke. There, a closed front
  (the doors of a wardrobe, sideboard or cupboard; the drawer front of a
  side table, chest of drawers or filing cabinet) would be a box stroked
  inside against the carcass's box stroked inside, two strokes side by
  side; so a closed front is drawn as the whole rectangle for the carcass,
  one line across where front meets carcass, and a line at each edge in
  the front strip, between doors or where a drawer front meets the
  carcass's sides. Open doors and a pulled-out drawer stand clear of the
  carcass and keep SimpleDraw's boxes. The caller's `paint.side` replaces the side of
  every `outline` stroke of a closed shape (the box included); `detail`,
  `hidden` and `mark` lines keep theirs, and the toilet's open pan has none.
- **Parts.** An `outline` stroke is `body`; `detail`, `hidden`, `mark` and
  `ink` are `detail`; a pictogram is `icon`. So a wall cabinet and an
  extractor hood, hidden throughout, have no `body`.
- **Pictograms** are two-thirds of the shorter side, centred, so they never
  leave the rectangle. Below a shorter side of 0.2 m (taste) none is drawn.
  The fridge-freezer keeps its doors then, so no note.
- **Adapted types** (taste, for the gallery): `diningTable` is SimpleDraw's
  table with no chairs; `fridge` the fridge-freezer's definition, so it
  keeps the snowflake; `cotBed` the bed with no pillow and its
  bars along both long sides, 0.05 m in; `filingCabinet` one closed drawer
  with a handle a third of its width across the middle of the front panel;
  `kitchenIsland` a kitchen unit with closed hinged doors on both long sides,
  one per 0.6 m of the longer side on each, whichever way round it is. The chairs are new. `diningChair`
  is drawn after the chairs at SimpleDraw's tables: the top of the back as
  a bar 0.05 m deep (at most a fifth of the depth) across the whole width,
  and in front of it the seat, 0.85 of the width where it meets the back
  and flaring to the whole width at the front, its front corners slightly
  rounded (0.02 m). The seat is drawn as its sides and front only, an open
  line stroked centred half a pen inside the rectangle, ending square on
  the back's front edge: seat and back share one line, where SimpleDraw's
  two touching boxes draw two, and no corner of a stepped outline is left
  to notch. `deskChair`
  is drawn in the square of its shorter side: a seat with well-rounded
  corners, an arm either side, and the back as a curved band behind the
  seat, reaching the back of the square; on a 0.6 m chair, the seat is
  0.44 m wide with 0.12 m corners, the arms 0.06 m wide, and the band
  0.06 m thick.
- **Pictogram appliances** (`oven`, `dishwasher`, `washingMachine`,
  `tumbleDryer`) are a centred box with SimpleDraw's pictogram. Below a
  shorter side of 0.2 m they are the box alone, noted `drawn-as-box`, once
  even if the box is also too small. A pictogram's lines keep their own pen
  (`artwork`) and are solid whatever the paint's dash.
- **Shower screens.** OFP cannot say whether a shower has a screen, so
  `shower` and `showerTray` both draw the tray with no screen, as SimpleDraw
  does. The definition's `screens` choice (front, front and one side, or
  enclosed: front and both sides, the back being the wall) draws each screen
  as a detail line 0.03 m inside the edge (at most a quarter of the tray), a
  side screen running to the back.
- **New symbols** (taste, for the gallery; each in a file of its own under
  `definitions/`). Closed outlines are stroked inside, SimpleDraw's
  convention, except the range cooker's, centred as a run unit. Fixed
  insets are capped at a fraction of the item, so small items keep their
  detail inside rather than boxing.
  - Every solid line is an edge seen from above. A part under an opaque
    top, such as a table's lower shelf or a desk's pedestal, is hidden
    (dashed); a part that shows only in elevation, such as the shelves of a
    bookcase, is not drawn.
  - `shelves` and `bookcase`: the box (a bookcase's back panel is too close
    to its back to show apart from it). `wallShelf` is the box, hidden.
  - `coffeeTable`: a rounded top (radius 0.05 m) and, hidden, the shelf
    below as a rounded outline 0.06 m in (at most a quarter of the shorter
    side). `ottoman`: the same shape, rounder (0.08 m), solid, with the
    seam 0.05 m in, and the top tufted with buttons in a diamond pattern:
    one in each cell of a grid of cells at least 0.2 m square inside the
    seam, and one where four cells meet (five on a 0.6 m ottoman). From
    each button four short creases run along the diagonals towards its
    neighbours, 0.4 of the way to where they would meet; each is an
    ink-filled wedge as wide as the pen at the button, narrowing to a
    point, since a stroke cannot taper. Over the cap the cells grow in both
    directions, keeping the pattern.
  - `desk`: its top; wider than 1 m, a 0.4 m drawer pedestal at the
    right-hand end, 0.03 m inside the top, hidden. Mirrored, it is at the left.
  - `gardenTable`: round, inscribed, when width and depth agree within 1%
    of the larger; otherwise a rectangle with 0.1 m corners.
  - `tvStand`: the stand, and the screen as a rectangle four-fifths of its
    width and 0.05 m deep, 0.04 m in front of the back.
  - `tvUnit`: the box; a door line 0.03 m behind the front, and a divider
    between each pair of doors, one door per 0.6 m (the hinged-door count).
  - `tv`, `mirror`, `picture`: the item's thin rectangle, hidden. All three
    are on the wall, above the plan's cut, so they draw in the `detail` part
    only, as do `wallShelf`, the wall cabinet and the extractor hood.
  - `barStool`: a round footrest inscribed, and the seat at 0.6 of its
    radius. `floorLamp`: the shade inscribed, crossed by two diagonals
    ending on it (`mark`, the drafting sign for a light).
  - `uprightPiano`: the case; the keyboard as a strip 0.15 m deep at the
    front (at most a third of the depth) between 0.05 m cheeks, divided into
    white keys of 0.0235 m (59 on a 1.5 m piano).
  - `radiator`: the box, and fins across the depth, one between each pair of
    0.05 m sections.
  - `rangeCooker`: a centred box; the oven door's line 0.06 m behind the
    front (at most a quarter of the depth); and the hob, everything behind
    that line, with rings by the stovetop's rule (5, 4, then 2, at least
    0.02 m apart) laid out over the hob, not the whole top. "Over the hob
    half" is read as the hob's part of the top: a cooker's oven is under
    its hob, so the plan shows only the door's edge, and rings over the
    back half of a 0.6 m cooker would fit only two.
  - `plant`: the pot inscribed, and the leaves as a scalloped outline of
    eight lobes reaching 0.85 of its radius, centred (no side), so it needs
    no concave inside route in SimpleDraw.
  - `shrub`: its canopy as a scalloped outline of nine half-circle lobes,
    inscribed, one lobe straight back, stroked inside. `tree`: the canopy as
    a ring of eleven lobes, each an arc of its own circle reaching the
    inscribed circle, their sizes varied by a fixed pattern so it looks drawn
    by hand and draws the same every time. Neighbouring circles cross at right
    angles. At each joint one lobe stops on the other, which runs on past it
    by a seventh of its span (the joint 7/8 of the way along): a T. Which
    one runs on alternates in a fixed pattern, so the overlaps go both ways
    round. The trunk is a
    hidden circle at the centre, under the canopy, its diameter a tenth of the
    canopy's (0.3 m for a 3 m tree). OFP gives a tree's and a shrub's size as their
    canopy's.
  - `rug`: the body, and a fringe 0.05 m long (at most an eighth of the
    longer side) of ticks 0.03 m apart at both short ends, outside the body
    and inside the rectangle; left and right when the rug is at least as
    wide as deep.
- **Counts that follow size** among the new symbols (the tv
  unit's doors, piano keys, radiator fins, fringe ticks) are capped at 1000
  by the definition itself; the item layer works out the count first and
  notes `count-capped`.
- **`other`** draws the rectangle as `body`, stroked inside, with no note; a
  type OFP does not list (or a `type` that is not a string) does the same
  noted `unknown-type`. The renderer reports a read-as-other repair itself.
- **The type table** names exactly OFP 18.1's 57 types (`item-types`). The
  list is a checked-in copy of the schema's `item.type` enum at the commit
  svg-renderer pins: that dependency is svg-renderer's and is not installed
  for this package, so the test compares with the copy alone, and the copy
  is updated by hand when the pin moves.
- **The matrix** (`item-matrix`) draws every type at its typical size and at
  0.2 × 0.2, 0.02 × 0.02, 3 × 0.3 and 0.3 × 3 m, at line widths 0.005, 0.01,
  0.02 and 0.03 m and with each side the caller may give: always inside the
  rectangle, never beyond the outline, never boxed at its typical size, a
  box always in the type's own role and side, and no two hob rings closer
  than 0.02 m.
- **A width or depth** that is missing, not a finite number or not above 0
  draws nothing, noted `invalid-value`; above 1e6 m it is clamped to it.
- **Typical sizes** (`test/lib/items.ts`) are the sizes the goldens draw
  each type at and the size at which no type may be boxed.

## Openings: reading OpenFloorPlan's properties

The OpenFloorPlan layer maps an opening onto the generic door or window and
adds the OpenFloorPlan look: arrows on, a pocket leaf dashed in its wall,
rising doors drawn by the cut plane, no overhead tracks, the wall's swing
limit, and sill lines wherever the opening has a sill. Where the
specification leaves a drawing open, these readings are taken:

- `hingeEnd` on a sliding, pocket or folding door is the jamb the leaves
  park at; `swingSide` is the side the leaf is on.
- `inset` is measured to the leaf's near face for doors and to the frame
  line for windows, from the `insetFace` face. `insetFace` defaults to left
  whatever `swingSide` is, as the specification says.
- `openAngle` is an amount, clamped to 0–360 and never reduced modulo 360. A
  leaf cannot pass through its wall, so it is held at 180° on the face and
  at 90° when set back, noted `swing-clamped`.
- Two or more leaves of a swing, double-acting, pocket or face-sliding door
  part into two groups, the larger (`⌈n/2⌉` leaves) at `hingeEnd`, so an
  odd count parts off-centre. A sliding door of one leaf is drawn sliding
  along the wall face; with more, the fixed panel is at `hingeEnd` and the
  others slide over it. Folding leaves fold by angle.
- A slide arrow shows the way the leaf opens while it is less than half
  open and the way it closes from half open on, as SimpleDraw draws it.
- A revolving door with no `leaves` draws 4 wings (an explicit 1 draws one);
  `openFraction` does not apply to it.
- A window's side-hung and pivot panes turn 90° at `openFraction` 1,
  tilt-and-turn is drawn as side-hung, a pivot pane turns towards
  `swingSide`, and each pane of a multi-pane casement hinges on its side
  nearer the jamb it is closer to (one pane, or a pane centred in the
  window, at `hingeEnd`). Panes that open out of
  the plan's plane (top-hung, bottom-hung, vertical sliding) are drawn
  closed.
- An operation that is not among the kind's own (another kind's name
  included) is drawn closed with no movement mark and noted
  `unknown-operation`; an unknown kind is drawn as a doorway, noted
  `unknown-kind`. Either way the note is the report: the caller adds none.

## Openings: one rule for what is "beyond the outline"

An opening's closed drawing is the same builder called with the door shut
(`percentOpen` 0). Its region is the gap together with the box of every shape
of that closed drawing; after drawing, every shape not wholly inside the
region is flagged `beyondOutline`. No builder sets the flag and there is no
list of regions per kind, so a new kind, count or wall gets its region from
what it draws. A revolving door has no closed state; its region is the gap,
so its drum and wings are flagged where they leave the gap. A shape split by
the construction rule below is flagged piece by piece.

## Openings: lines on the same line are drawn once

A straight piece lying on a line that keeps before it (parallel to 1e-9 rad,
within 1e-6 m of it, and overlapping) is not drawn over that overlap. The
distance is the coincidence check's own, so a pair of pieces is either drawn
once or far enough apart for the check to call them two lines: neighbouring
casement or pivot panes opened by a hair leave their shared edges well under
a micrometre apart, and are drawn once. A pane that loses an edge this way
is no longer whole, so it is drawn as separate lines rather than one closed
outline (butt-capped corners, and a sub-millimetre sliver where its edges
nearly met); only windows opened by well under 1° show it. The renderer's lines
keep first of all: each wall face from its jamb outwards, and the jambs, but
only on a side whose jamb is drawn (beyond a missing jamb there is no wall).
Then sill lines, heads, uprights, leaf and pane outlines with their arrows,
glass, and "door above". Between equals, the piece drawn first keeps the line
(leaves and panes are drawn by group, then from the opening side, then by
index). So an edge on a face, a stroked leaf's edge on a sill, two leaves'
shared track edge, and a swung pane's edge along its upright are each drawn
once. An outline nothing cuts stays one closed polyline.

Lines that are merely close are not tested: how near neighbouring lines may
sit at a given width is a taste check on the review page, at 0.005, 0.01 and
0.02 m and at 1 non-scaling pixel. Swings hugging their reveal and casement
arcs leaving their mullion are drawn as plans conventionally draw them.

## Openings: free lines across the gap

Free lines across the gap keep 0.02 m (two default widths) from each face and
from each other where the wall allows, and are dropped, never moved closer,
where it does not, in this order of keeping: sill lines, heads, glass, "door
above". Sill lines are drawn at both faces wherever the opening has a sill,
for every kind, in a wall of at least 0.015 m. Doorway heads sit 0.02 m inside
the faces (SimpleDraw put them half its pen inside), one on the wall's middle
in a wall under 0.06 m, none beside sills under 0.04 m. "Door above" lies on
its track's centre kept 0.02 m inside the faces, or on the wall's middle in a
wall under 0.04 m unless sills are drawn there.

No position depends on the caller's line width: where SimpleDraw set geometry
by its pen (the inside of an upright, its glass lines), the default width is
used, a constant.

## Doors

- Leaf thickness 0.03 m; slide arrows 0.05 m clear of each end, none shorter
  than a leaf is thick, the head as long and as wide as its track is deep.
- Solid leaves are filled without an outline, as SimpleDraw draws them; with
  no fill they are stroked. Glazed leaves are an outline and a glass line
  along the middle; railings are an outline and a tick every 0.1 m across it;
  both at the interior width. Railings win over glazing.
- Three or more swinging leaves hang in two groups, the larger at the hinge
  jamb, each drawn as one leaf with seams at the joins and one arc of the
  group's length. Seams over a filled leaf are drawn in the background colour.
- The double-acting mark is a short dashed arc the other way: from where the
  arc about the leaf's other surface leaves the wall, when that is within
  30°; from the leaf's back surface in a wall thinner than the leaf; otherwise
  about the hinge jamb's point on the far face. It runs at least 0.1 m and at
  most 90°, and is not drawn on a closed door.
- The wall's swing limit holds a leaf at 90° when it is set back into the
  wall and at 180° when it hangs on the face; SimpleDraw's limit holds only a
  set-back leaf.
- A pocket leaf is cut at the jambs: the part in the gap is a normal leaf;
  the part over the wall fill is a dashed outline, unfilled, stroked in the
  page colour (`background`, or `inWall`) so it shows on a dark wall, and
  named `leafInWall`; its arrows are cut the same way (`slideArrowInWall`,
  solid). Edges the cut makes are not drawn, and an edge on a face or a drawn
  jamb is left to the renderer. Beyond a jamb that is not drawn the leaf keeps
  its ordinary paint.
- A closed face-sliding door's arrow runs over its own leaf to the parking
  jamb, in the page colour over a filled leaf, beside the glass line over a
  glazed one.
- A door that rises (vertical sliding, roll-up) is drawn "door above" once its
  bottom edge reaches its head or clears the cut plane by more than 0.1 mm,
  and closed otherwise, so a high-level door is "above" even when shut.
- A revolving drum has radius `max(W − 0.02, W/2)`, two arcs facing the
  jambs, and its wings from the centre, the first at 180°/n; wings may end in
  the air where no arc is.

## Windows

- Uprights are drawn as their two edge lines across the wall, 0.005 m inside
  the upright, or one line when the upright is under 0.03 m wide; a line
  within 0.02 m of a drawn jamb is left to the jamb; middle uprights are not
  drawn under 0.01 m. In a wall under 0.024 m the outer uprights are 0.04 m
  ticks across the wall, so a window never reads as plain wall or an empty
  gap.
- Glass is two lines 0.02 m either side of the frame line (kept 0.04 m inside
  the faces) in a wall of 0.08 m or more, one on the wall's middle from 0.024
  to 0.08 m (none beside sills under 0.04 m), none below. It runs between the
  upright lines actually drawn.
- Casement and pivot panes are stroked rectangles the depth of a 0.05 m band
  (or the wall less 0.015 m each side). Casement panes are hinged on their
  upright's line; pivot panes turn about their centre.
  Moving panes are glass in a frame, never filled.
- Sliding windows have no mullions or glass lines; their panes sit on tracks
  at least 0.02 m deep (single lines from 0.02 to 0.025 m, with the arrow
  beside the pane; the closed look below 0.02). One sliding pane is dashed
  where it slides behind its upright; it and its arrow are painted for the
  wall fill beyond the jamb (`paneInWall`, `slideArrowInWall`).

## Stairs: construction

Staircases follow OpenFloorPlan's segment model literally. The walk goes from
the bottom up carrying the current edge (its midpoint, the direction of
travel and its width). A flight or straight landing is a rectangle centred on
the edge; a turn (a turning landing or a winder) joins its inner corner, the
entry edge's other end, the outer corner and the exit edge's other end. A
flight of `n` risers draws `n − 1` tread lines, the first its bottom edge, so
a one-riser flight draws its outline only. A segment of another width after a
turn is centred on the turn's exit edge, as one after a flight is centred on
the flight's top.

- A turn's exit width is held to between the entry width × cos(angle) and the
  entry width ÷ cos(angle). More than 0.1 mm outside, it is clamped and
  noted `exit-width-clamped`; within 0.1 mm of a limit, on either side, it is
  set to the nearer limit without a note, so a file written to 0.1 mm draws
  as if exact. At a limit the outline is a triangle (no repeated points).
- A turn angle below 0.01° is raised to 0.01° without a note, so a turn's two
  directions are never parallel; an angle at or below 0, above 90 or not a
  number is 90°, noted.
- A winder of `k` risers divides its turn into `k` equal angles from the
  inner corner: `k − 1` lines, each running to the outline's far side.
- A straight segment shorter than 1e-6 m is drawn as nothing and does not
  move the walk, so the segments either side meet on one line; a segment that
  is drawn but too narrow to have an area still moves the walk. Points closer
  than 1e-9 × the walk's largest coordinate (taken as at least 1 m) count as
  one: 1e-9 m for a stair of ordinary size, growing with the walk so it stays
  above double precision. One segment's length is limited to 1e6 m but the
  walk's extent is not (up to 1000 segments), and because the tolerance grows
  with it, a walk beyond about 1e8 m may lose its short pieces and its
  arrowhead. A staircase with nothing to draw is an empty drawing noted
  `not-drawn`.

## Stairs: every line drawn once

Each segment only collects its lines: its boundary as `outline`, its tread or
winder lines as `tread`, each with its segment's index. The lines are then
grouped by the line they lie on and swept. A tread line is never split; where
two overlap, which only a walk crossing itself makes, the later keeps what
the earlier leaves. The outline lines, less the tread lines, are drawn with
touching pieces joined, so a side shared by several segments is one line and
a dashed side runs unbroken (a dash pattern restarts at each line's start).
An outline line carries `segment` only when one segment covers it; a tread on
the edge between two segments is a `join`.

Lines on segments' edges are drawn first, then the travel line, then the
interior tread and winder lines in walk order. So when a staircase reaches
the 20,000-primitive limit, the top treads go and the outline and the travel
line stay; collection of interior lines stops at 20,000 too, which bounds the
work.

## Stairs: the direction of travel

The travel line runs from the middle of the bottom edge through one corner
per turn (where the centre lines before and after it meet) to the middle of
the last segment's top or exit edge, with an open arrowhead and no text, and
no start dot. The head points along the last segment's direction, so a stair
ending in a turn has its head along the turn, not along its last leg. Its
length is set by the last segment's own depth (with a floor of 0.05 m or half
the width, whichever is less; at most 0.2 m, and never more than the depth)
and it shrinks until it fits inside the last segment. Whether the
part of a stair above the cut plane should look different is open in the
specification; it is not distinguished.

`drawStair` with `arrow: false` draws SimpleDraw's staircase: the box and its
tread lines.

## The review page

`npm run review-page` writes `review/index.html`: every opening operation
closed, half and fully open, both swing sides and hinge ends, one to four
leaves, each leaf construction, the particular cases, openings in thick,
thin and zero walls, windows in their walls, the staircases, every item type
(typical, half and 1.6 times that size, extra sizes where the shape follows
size, mirrored and rotated 30° by the writer's placement, the side override,
wall-mounted items under a filled worktop in the order svg-renderer draws them,
and runs of kitchen units), the compasses
(the rose and the north arrow at several north angles and with north
unknown), and scale bars in every unit, thinned and with the caller's
labels, each drawn at line widths 0.005, 0.01 and 0.02 m, with 1 px lines
that do not scale, and (openings) inside a dark wall band as the renderer
draws walls, or (compasses and scale bars) with no fill and no background. How close
neighbouring lines may sit is judged there: 0.02 m is outside what is
guaranteed, and at coarse widths neighbouring lines may merge, as on any plan
drawn with a coarse pen. CI writes and keeps the page even when a test
fails.
