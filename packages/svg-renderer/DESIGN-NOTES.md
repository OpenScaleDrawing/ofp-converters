# Design notes

Why the code is the way it is, keyed by concept: each reading of the
OpenFloorPlan spec the renderer relies on, each limit and constant, with its
reason. Kept to what a maintainer needs before changing the thing a section
describes.

## Building

The package builds with `npm run build` (`tools/build.mjs`) and has no
`prepare` script. npm runs a `file:`-linked package's `prepare` before the
links between packages exist and without its devDependencies, so the build
could not see `plan-geometry`. A project that depends on this package runs
`node packages/svg-renderer/tools/build-all.mjs` from its own `prepare`,
which builds `plan-geometry`, `plan-symbols` and this package in
order. `tools/build.mjs` finds `typescript` by module resolution from the
package directory, so a linked package uses the project's own.

`tools/consumer-check.mjs` proves this end to end in a scratch project.

## Browser safety

The source sees only the language and the globals `src/env.d.ts` declares
(`tsconfig.src.json`). The tests bundle the entry with esbuild for the
browser, which fails on any `node:` import, and run the bundle in a `node:vm`
context without `process`, `Buffer`, `require` or `__dirname`. OFP's checks
are read from `openfloorplan-spec/checks-core`, which takes the schema as
data; `openfloorplan-spec/checks` reads files and is for Node only.

## Tests

`npm test` runs each file in `test/suites/` on its own with Node's test runner
and reads its TAP output. A file passes only if every leaf test passed, none
was skipped, todo or cancelled, and it ran at least the number of tests
`test/expected-counts.json` gives it. Anything the runner cannot read counts as
not run, which fails the run: exit 0 pass, 1 fail, 2 did not run.

## Reading

`src/read/read.ts` follows spec section 20.2, in the same order as the
SimpleDraw converter's reader, so the two read files alike:

1. limits, before any validation (see "Limits");
2. parse; reject only data that is not a JSON object, or has no
   `openfloorplan` version string;
3. the version as written goes in the report; the file is read as 0.0.1;
4. validity and repair, decided per element by OFP's own checks
   (`openfloorplan-spec/checks-core`), never by reading Ajv's error list:
   lists, ids, each element alone, then references, rings and a second
   verdict, then the repairs of valid elements;
5. a final check: the repaired file through OFP's schema, reference and ring
   checks must come back empty. Anything left is reported under
   `rendererFaults`, a fault of this renderer; every test asserts it is empty.

The caller's data is never changed. Each element is copied shallowly before
anything in it is; the sub-objects changed are copied in turn. Every table
keyed by id is a `Map`, so ids such as `__proto__` are ordinary, and a
top-level `"__proto__"` key in a file is ignored like any unknown property.

### Report: repaired and dropped

An element, level or view left out is under `dropped`, whatever the reason;
its `row` says which rule applied. A change that keeps the element (a
property read as absent, a sub-object dropped, an id renamed) is under
`repaired`. Limits have their own list.

### The pointer table

Kind-specific properties exist only inside the schema's `if`/`then` branches,
so `src/read/pointers.ts` names, for every kind, each property path and the
schema pointer that declares it, so each property can be validated alone. It
also says how an unknown value of each enum property is read (spec section
20.2, "Unknown values"): a string the enum lacks takes its row, while a value
of the wrong type is an invalid property (absent if optional, so its default
applies; the holder invalid if required). `test/suites/pointers.ts` walks the
schema independently and requires the table to match it exactly.

### Readings

These are choices the spec leaves open, or readings of it the renderer relies
on.

- **Duplicate ids are resolved before validity.** The first claimant in
  section 20.2's list order keeps an id even if it is then dropped as
  invalid; a later valid element with that id is renamed `<id>_2` (skipping
  every id the file already uses) and keeps its place. References resolve to
  the first claimant, so they dangle if it was dropped.
- **Forbidden combinations drop the element**: `level` on an opening or a
  staircase; a label, item or dimension with both kinds of placement, or with
  `level` beside an attachment, host or `of`; leaf properties on a doorway;
  `leafConstruction` on a window.
- **A window `operation` outside the window's own list** (`swing`, say) is an
  unknown value: the leaf is drawn closed with no movement mark. Its original
  string is kept beside the element for the symbols, and the reader writes no
  report line for it: the drawing writes the one line, where it draws the
  closed leaf. An item `type` the
  version lacks is read as `other` and its original kept likewise, so it is
  reported once.
- **Optional-property repair reaches inside optional sub-objects**: a colour
  that is not `#rrggbb` drops that colour, not the whole `style`. A property
  removed takes its `dependentRequired` partners with it (an ellipse's
  `startAngle` and `sweep`).
- **An array of sub-objects loses only its bad entries** (stair segments,
  connections, view rules, curve points). An array of rings (`holes`) or of
  points is a single property: invalid, it is read as absent, or drops its
  element if required.
- **A connection naming a missing wall is dropped alone**, keeping the wall.
  A wall's dropped connections are reported in one line.
- **A view rule whose selector is unknown or of the wrong type is dropped
  whole.** This departs from section 20.2's literal wording, which reads an
  invalid optional property as absent: a rule with no selector selects every
  element (section 6.2), so "hide the ramps" from a later version would hide
  the whole plan. Proposed to the spec as a fix to section 20.2.
- **Properties a kind does not define are ignored** (section 5.5), never
  repaired: `tags`, `level` or `connections` on a level or view are left as
  written and not reported.
- **A parsed object reads as its JSON text would**: a property holding
  `undefined` (or a function or symbol) is absent, and such an array entry is
  null; NaN and ±Infinity are null wherever they are, so an optional length
  holding one is read as absent and a required one makes its element
  invalid, never a limit.
- **Tags**: a reserved-namespace tag with an unknown value, and every tag of
  a namespace with more than one (the same tag twice included), is removed
  before validation, and the element still blocks inheritance in that
  namespace. Any other problem with `tags` (a non-string, a free tag twice)
  makes the whole array invalid, and it is read as absent.
- **An entry with an empty id** is left out like one with no id: renaming it
  would invent an id from nothing.
- **A label's attachment names an element**, so one naming a level or view is
  dangling.
- **A staircase starting on a landing whose segments were repaired** keeps
  its landing: the written segment index is mapped to the index after repair,
  and a `from` naming a dropped segment is dangling.
- **A loop of landings** (each staircase starting on the next) is broken by
  treating every staircase on the loop as starting on the first level, so the
  result does not depend on list order. Staircases leading into the loop are
  not on it and keep their `from`. Only links to landings that exist count:
  a `from` naming anything else is dangling, repaired as such. Loops are
  found in one pass over the links, so a long chain of staircases is linear.
- **Placement fallbacks** (section 20.2, "Cascades"): when the reader removes
  a label's attachment, a dimension's `of` or an item's `host`, the element is
  placed by its `derived` position (or ends, or position and rotation), and
  dropped without one. This applies whether the sub-object was dangling or
  invalid, an object or not. An item is placed this way too, taking the
  spec's MAY. A label or dimension placed this way with no level of its own
  goes on the first level, as a staircase with no level does, not on the
  sheet, where it would be drawn on every plan (section 20.2 does not say;
  proposed to the spec).
- **A bow-tie in an optional ring** (a level's `footprint`, a view's
  `bounds`, a room's `derived.polygon`) drops that property only; in any
  other ring it drops the element. Two equal points in a row are treated the
  same way. Every trailing copy of a ring's first point is removed.
- **The head-above-top repair** runs with the reference repairs, so a label
  attached to an opening dropped for it follows. The wall's top is its
  `height`, else its level's (2.4 on the implied level); an opening's default
  sill and height are 0.9 and 1.2 for a window, 0 and 2.0 otherwise, a gate's
  height at most its wall's. A lowered height is rounded to 1e-9 m.
- **One leading byte order mark is stripped**, from bytes and strings
  alike, and `\r\n` in a name or label
  text is read as `\n` before any line is split.

## Limits

`src/read/limits.ts`. First guesses, each set far above what a real plan
needs and low enough that the reader's costly checks stay bounded. Over a
per-list limit, the excess is left out in list order; an element over any
other limit is left out whole, never truncated. Both are reported.

- **File size, 50 MB** (of UTF-8): far above any plan without embedded
  images, and a bound on parse time and memory.
- **20,000 entries per list**: a large building's walls or items, with room
  to spare.
- **5,000 points per ring, polyline or curve**: OFP's ring check compares
  every pair of edges, about 0.3 s for one ring of 5,000 points.
- **50,000 points in all**: with the per-ring limit, bounds the ring checks
  (run twice, per element and in the final check) to a few seconds on hostile
  input.
- **1,000,000 entries in all** in the arrays inside elements
  (`derived.levels` included), and **64 levels
  of nesting**: bound validation; a real element nests about 7 deep.
- **20,000,000 values visited** by the depth walk: a parsed object can share
  a sub-object many times over, which no text can.
- **Coordinates, lengths and sizes within 1,000 km of zero**, for every
  number at a property the element's kind defines (found through the pointer
  table), and in the derived keys holding coordinates (`derived.position`,
  `derived.polygon`), except angles, counts and orders. Properties OFP does
  not define are ignored, as a reader ignores them, however large their
  numbers (a source id, a timestamp); so is `extensions`. Far beyond
  any site a floor plan describes, and it keeps the numbers the layout and
  the SVG compute in an ordinary range.
- **Draw limits**: 200 risers in a flight, 8 leaves on a door, 100 scale-bar
  divisions, 2,000 characters of text: past these a drawing is unreadable,
  and the work to make it is unbounded.
- **Images, 10 MB each** once decoded, supplied or in a `data:` URL: a
  scanned plan or site photo at a useful resolution fits, and the SVG, which
  carries each picture as base64 (a third larger), stays a size a browser
  opens.
- **Images, 50 MB together in one drawing**, each distinct picture counted
  once: a few large scans fit. Each picture is written once however many
  images show it, so a file naming one picture many times cannot multiply
  the SVG; the budget bounds a file naming many different ones.

## Characters XML cannot carry

`src/svg.ts` is the writer every emitted string passes through. C0 controls
other than tab, newline and carriage return, U+FFFE, U+FFFF and unpaired
surrogates become U+FFFD there, counted for the report, so no file can make
the SVG unparseable.

## Generated OFP types

`src/schema-types.ts` is written by `npm run gen-types` from the pinned
schema, after removing the conditional keywords TypeScript cannot express
(the SimpleDraw converter's transform). The types are looser than the schema;
validation always uses the schema itself. `test/suites/types.ts` fails when
the file is stale.

## Text layout

`src/text.ts` lays out a label with no fonts: widths are estimated per
character (0.55 em for Latin and similar, 1 em for the CJK scripts, CJK
punctuation, full-width forms and emoji, 0 for nonspacing and enclosing marks
and format characters such as RLM and joiners), so Node and the browser agree
and a misplacement by a few characters is the accepted cost. Spacing marks
(for example Devanagari vowel signs) count as narrow characters.

Each line is its own paragraph for direction (Unicode bidi P2 and P3): the
first L, R or AL character decides, skipping isolates (to the end of the line
if unclosed), otherwise left to right. So Arabic-Indic digits, which are AN,
do not decide; an RLM, which is R, does. One line is centred; several lines
start at the block's start edge for each line's own direction, so a mixed
block reads correctly in both directions. Lines are 1.2 em apart and the block
(first ascent 0.8 em to last descent 0.2 em) is centred on the position, with
`y` on the baseline rather than relying on `dominant-baseline`. CRLF, CR and
LF each end a line; an empty string has no lines and a zero box, while an
empty line inside a block keeps its place.

JavaScript regular expressions cannot match Bidi_Class, so `src/bidi-data.ts`
holds the L, R, AL and isolate ranges, generated by `node tools/gen-bidi.ts`
from `tools/unicode/DerivedBidiClass.txt` (Unicode 18.0.0, its SHA-256 checked
by the generator). The `@missing` defaults are applied, so unassigned code
points in right-to-left blocks are R or AL as Unicode specifies.
`test/suites/text.ts` fails when the generated file is stale.

## The model

`src/model/model.ts` turns the repaired file into what the drawing needs:
levels with their defaults, each element's level, which elements the view
shows, hosted and attached placements, and each level's plan. These are its
readings of the spec:

- **Levels.** A file with no levels has one implied level (elevation 0,
  height 2.4, cut height 1.2). An attached label takes its element's level,
  following a chain of labels to the first that is not attached, which has
  its own `level` or is on the sheet; a dimension with `of` takes its
  wall's.
- **Views.** Rules are indexed by their selectors (tag, list, category), so
  each element finds the last rule selecting it without testing every rule:
  a view with many rules over many elements stays linear. `lock` rules are
  ignored. A rule with no `tag` that selects a wall also reaches the openings
  and items hosted on it, as the spec says; a tag rule reaches them only
  through inheritance. Item categories come from the spec's table, held as
  data in `src/model/categories.ts` and checked against the schema's list.
- **Hosting.** A hosted item's centre is the wall's reference point plus the
  face's normal × (face width + distance + depth / 2), and its rotation the
  wall's direction + 90 on the left face, − 90 on the right, so its back
  (12 o'clock at rotation 0) faces the wall. Example 02's radiator pins both.
- **Attachment centres.** As the spec's list, with: a staircase's centre is
  the centre of its segment outlines' box; a shape's, area's, floor
  opening's or worktop's the centre of its box as drawn, stroke excluded,
  found analytically for arcs (the arc's ends and the turning angles it
  reaches) and curves (the roots of each Bézier's derivative); a dimension's
  the midpoint of what it measures (a face from the plan geometry); a
  label's its own resolved position; an image's its position.
- **Attachment loops.** Labels attached round a loop are treated as
  dangling: each is placed at its `derived.position`, on the sheet, or left
  out, and reported. A label attached into the loop follows the member it is
  attached to. Chains are walked without recursion.

## What a plan shows

- **Heights within 1e-9 m are equal** when testing whether an extent crosses
  a cut plane: 2.65 + 1.2 is 3.8499999999999996 in floating point, and a
  wall whose top is written as 3.85 is at the cut plane, not above it.
- **Openings on another level's plan** appear when their wall does and their
  sill-to-head extent crosses that plan's cut plane, with the spec's default
  sills and heights (a gate's height at most its wall's). Hosted items appear
  only on their wall's own level, with the wall.
- **Footprints.** A wall or separator is kept if any part of its reference
  line lies within or on the footprint. Other elements are tested at their
  position: a room's point, a stair's `start`, an item's centre (hosted or
  not), a label's resolved position, a dimension's midpoint, and for an
  element with no position (areas, floor openings, worktops, polygon and
  curve shapes) the centre of its box. A footprint never filters sheet
  elements, which are on no plan: they are drawn once.
- **Wall joins on a plan** use every wall on it, hidden ones included, and
  only connections between walls of the same level that are both on that
  plan. So a tall wall drawn on another level's plan joins only walls drawn
  there too; its other joins are simply not made there, which is the
  expected geometry and not reported. A wall counts as filled for its
  neighbours' outlines when it is solid, shown, and (with styling on) its
  style gives a fill or no colour at all.

## Stair outlines

`src/model/stair-outline.ts` computes each segment's outline in level
coordinates (spec section 17.1): flights and straight landings as rectangles
centred on the previous edge's midpoint; turns from the inner corner, the
entry edge's other end, the meeting point of the outer lines and the exit
edge's outer end, with an exit width outside the allowed range moved to the
nearer limit. They are the outline drawn when the stair symbol cannot be
drawn. A stair's box for layout and its attachment centre come from the
symbol's own outlines (the library's `outlines`, placed), and from these
only when the library draws none. A test checks the two agree on ordinary
stairs; the library alone handles the edge cases it treats specially, such
as a first segment it does not draw.

## Drawing order

`src/order.ts` sorts by band, `order`, larger plan area first (rounded to
0.001 m²), then id by UTF-16 code unit. A shape is a filled shape only when
it is closed and, with styling on, has a fill. A closed curve's area is that
of its polygon after flattening: each Bézier segment is cut into n equal
steps of its parameter, n = ⌈√(0.75 × d / 0.001)⌉ (at most 1,000), where d is
the larger second difference of its control points, so no chord strays more
than 0.001 m from the curve. Readers comparing areas at 0.001 m² should
flatten the same way.

## Layout and frame

`src/layout.ts`. A plan's extent is its walls' polygons and the boxes of
the other elements on it, hidden ones included: a view chooses only what is
drawn, never the geometry, so a plan is laid out the same in every view.
The boxes are rectangles of items and images, stair
outlines, shapes, polygons, separators, dimensions with their dimension
line, a compass's circle, a scale bar's length, and a room's outline only
where it is filled. Never labels, text or symbol strokes, so the layout does
not change with fonts or line widths. A stair's outlines are the stair
symbol's footprint, so a change to the symbol library's stair geometry can
move the layout. Plans overlap only if their interiors do:
touching does not count, and an empty plan overlaps nothing. When any two
overlap, all levels shown go in a row in elevation order, the lowest at its
own offset, each next one 1 m right of the previous plan, keeping its own y
offset; an empty level is a point at its slot.

The frame (`src/index.ts`) is everything drawn, text by its estimated box
and hidden elements left out, plus 0.5 m. With nothing to
draw it is a fixed 1 m square round the origin, reported. Framed to a view's
`bounds` it is the bounds' box, with a clip path, unless the layout was
automatic or the view has none (reported either way).

## Coordinates and the writer

- **The flipped group.** Content sits in `scale(1,-1)`, so `[x, y]` is SVG
  `(x, −y)` in every file. Anything at p with OFP rotation r is placed by
  `translate(p) rotate(−r)`; text and images are flipped back inside that
  (`placementUnflipped`), an image drawn at `x = −w/2, y = −h/2`.
- **Structure.** The drawing is written band by band, back to front; in each
  band, a group per level (moved by its offset, lowest level first), then
  one for the sheet. So bands keep their order across plans and the sheet: a
  sheet background is under every plan's walls and a sheet note over them.
  Empty groups are left out. Every element's group carries `data-ofp-id`;
  ids from the file are never written as `id`.
- **Numbers** are written to 4 decimals, trailing zeros and `-0` removed. A
  number that is not finite is written as 0 and reported as a fault of the
  renderer.
- **Escaping.** `src/svg.ts` is the one writer: it cleans every string
  (above), escapes `& < > " '`, and refuses element or attribute names that
  are not plain names, so no data reaches a name.
- **Ids the SVG needs** (the bounds clip path, pictures) take a prefix: the
  caller's, with any character outside `A–Z a–z 0–9 _ . -` replaced by `_`
  (and `ofp-` put in front if it would not start an XML name), or by default
  `ofp-` and a hash of the repaired file and of the options that change the
  drawing (view, levels, bounds, item symbols, style, hairline). The same
  file and options give the same ids whether the file was passed as text,
  bytes or a parsed object. A picture's id adds a hash of its own encoded
  bytes, so drawings on one page that share a picture id share the picture,
  whatever assets each was given.
- **Hairlines.** A line with no `style.width` is 1 px with
  `vector-effect: non-scaling-stroke` in library output, or a fixed 0.005 m
  (the command line's choice). Dash patterns are multiples of the width in
  the same units: pixels for the hairline, metres otherwise.

## Drawing

`src/draw/` draws each kind; `src/symbols.ts` holds the symbols for openings,
stairs, items, compasses and scale bars. These are its readings:

- **Colour.** An element with no `style` is drawn in black, a wall filled
  `#4d4d4d`. With a `style` it follows it in full: a wall whose style gives
  a stroke and no fill is outlined only; a wall whose style gives neither is
  drawn as one with no style. A colour other than `#rrggbb` is read as
  absent (and reported) before drawing.
- **Wall outlines.** A wall's rings are filled, and each edge piece not
  shared with a filled wall drawn in this view is stroked, as consecutive
  pieces joined into runs. So joined walls read as one solid, no line
  crosses a T-joining end, and free ends, gap jambs, an open wall's and a
  hidden neighbour's mitre are outlined. Adjacent fills may show a hairline
  seam where anti-aliasing meets; that is accepted. Each wall's outline is
  its own group (`data-ofp-part="outline"`), written after every wall's
  fill in the band, so no fill covers a neighbour's outline at a mitre.
  Outline runs end in square caps: where two walls' runs meet at a
  right-angled corner each runs on half the width, covering the corner
  square. At other angles a cap can stand proud of the corner by up to half
  the width, invisible at the default hairline; joining runs across walls
  would avoid it but would give one path two walls' ids.
- **Separators** are a light grey (`#a6a6a6`) dashed line, cut wherever it
  runs inside or along a drawn wall's polygon, so it never strokes over a
  wall fill. A separator's own style replaces the colour, width and dash.
- **Rooms** show their name, or their use in words, as 0.2 m text at their
  point, in the labels band. A room is filled only when its style gives a
  fill and it has a `derived.polygon`.
- **Areas, floor openings and worktops** are outlines (holes even-odd),
  filled only by their style. An area's name is drawn like a room's. The spec
  gives an area no point for it, so it goes at the centre of the area's box
  or, where that is outside the outline or in a hole, in the middle of the
  widest stretch of the area level with the centre. A floor opening's or
  worktop's name is not drawn: the spec asks for rooms' and areas' only.
- **Shapes.** An arc's ends come from the spec's formula; OFP's clockwise
  sweep is SVG's `sweep-flag` 0 in the flipped group, its rotation an
  x-axis-rotation of −rotation. A sweep over 180° is drawn as two equal arcs,
  so a full turn draws and `large-arc` is always 0. A whole ellipse is an
  `<ellipse>` placed by the placement rule; a curve is cubic Béziers.
- **Text** is one `<text>` per line, with `direction`, `unicode-bidi:
  plaintext` and `xml:space="preserve"`, in a group carrying the generic
  `sans-serif` family, the size and the colour. Text the renderer adds is in
  the labels band, order 0, area 0: room and area names 0.2 m, item labels 0.1 m (not
  turned with the item), level names 0.35 m, centred 0.5 m above each plan's
  extent when more than one level is drawn. A type or use is shown in
  lower-case words ("kitchen cabinet"); a few that read badly have their own
  ("TV", "living room").
- **Openings and stairs** are drawn by `@open-scale-drawing/plan-symbols`,
  through `src/plan-symbols.ts`, the only module that imports it, and placed
  by the renderer. An opening is drawn in its gap frame as plan-geometry cut
  it: at the gap's centre on the joined reference line (which differs from
  the file's line only where a joined end moved), x along the wall from its
  start, y to its left, with the wall's widths there. Its heights are
  measured from the floor of its own level, so the plan's cut plane is given
  in that datum; the wall's height is its own, or its level's. A side of the
  gap has no jamb where the wall's cut runs on past it: where another gap in
  the same wall touches or overlaps it (plan-geometry cuts the two as one),
  or where the gap reaches a free end of the wall's line as the file gives
  it, one joined to no other wall drawn on the plan (at a joined end the
  next wall's end stands there as a jamb). Joins are read from the file's
  connections; one plan-geometry declines (its ends too far apart) still
  counts, so that gap's side is drawn as if a jamb were there.
  An opening plan-geometry gives no gap (its wall is not on the plan, or its
  width is not above 0) is not drawn; plan-geometry's note reports it. The library
  then draws the lines it would otherwise leave to the jamb. An operation the
  reader removed as unknown is passed as written, so the library draws the
  door closed with no movement mark, and its note is the one report line. A
  staircase is drawn in its stair frame, placed at `start` and turned by
  `direction`.
- **Parts over the wall fill.** The library names the parts an opening
  draws over the wall beside its gap: a pocket leaf in its pocket, its
  arrows, a sliding pane behind the wall. They go in the walls band, after
  every wall's fill and before every wall's outline, so a light part never
  paints over half of a face or jamb line; the rest of the opening is in the
  openings band. They are stroked in the page colour where the wall's fill
  is dark, and in the opening's own ink where the fill is light (relative
  luminance over 0.18, where ink and white show about equally) or the wall is drawn without fill or hidden.
- **What the library notes** about an element is reported once, by id,
  under `repaired` with the row `symbol`; a count it capped, under `limits`;
  a failure or a number it had to drop, under `rendererFaults`. Where the
  library fails (its drawing is empty, noted `internal-error`), the element is
  drawn by a fallback and reported under `notDrawn`: an opening as a closed
  leaf across its gap, 0.04 m thick (or the wall's thickness, if less),
  centred between the wall's faces, with no movement mark, or a doorway as
  its gap alone; a staircase as its segment outlines.
- **Boxes.** A symbol's box for the frame is its drawing's box in its own
  frame, turned and boxed again, so a symbol at an angle other than a right
  angle gets a little extra margin round it; nothing is clipped.
- **Caps.** Before calling the library the renderer draws at most 8 leaves
  on a door or gate and 200 risers in a flight, each cap reported under
  `limits`.
- **Items** are drawn by the symbol library in the item's rectangle (x
  across, the back at +y), placed at the item's position, turned by its
  rotation, and mirrored left to right first when `mirror` is true (`scale(-1,1)`
  innermost, OFP 18.2). A type with no symbol (`other`, which an unknown type
  is repaired to) and an item too small for its symbol are drawn by the
  library as their rectangle; too small is reported under `notDrawn`. With
  item symbols off, or where the library fails, the renderer draws the
  rectangle itself. An item is labelled, with its name or its type in words,
  when it is drawn as a rectangle or has a `name`. The library ignores `fill`
  for items, so a `style.fill` fills the item's rectangle, unstroked, under
  the symbol. An unknown type is reported once, by the reader's repair; the
  library's `unknown-type` note is not forwarded.
- **Compasses and scale bars** are drawn by the library about their
  position, translated only: north and the bar's direction are drawn in. A
  compass points to `metadata.northAngle`, or up with the library's unknown
  mark when the file has none. A scale bar's labels are the library's, in
  `units ?? displayUnits ?? 'm'` (unknown values passed over, as for
  dimension figures): it gives the unit on the last label only and keeps
  the labels distinct, which a bar needs and a dimension figure does not.
  Divisions over the renderer's limit (100) are cut to it and reported
  under `limits` before the library is called.
- **Dimensions.** The measured points are `from` and `to`; for one attached
  with `edge` `"reference"` (the default), the wall's or separator's `start`
  and `end`; with `"left"` or `"right"`, the ends of the joined face from
  plan-geometry, the nearer the wall's start first, so "left" keeps its
  meaning along the wall. The spec calls `offset` the distance "from the
  measured line", so a face dimension's offset counts from the face, not the
  reference line. The dimension line is the measured line moved `offset` to
  its left. Extension lines run from the measured points to 0.05 m past the
  line (none with a zero offset); each end has a 0.1 m tick at 45°, rising to
  the line's left. The figure is 0.1 m text, its box 0.03 m above the line at
  its middle, turned with the line so it reads left to right, or upwards
  on a vertical line, as drawings are read from the bottom or the right:
  never upside down. Lines and figure take the style's stroke colour, else
  black. A dimension whose ends coincide, or whose face has no extent, is
  not drawn and is reported.
- **Lengths** (`src/units.ts`) are shown in the file's `displayUnits`, else
  metres (`displayUnit` puts an element's own `units` first). Metres to the
  millimetre with at least two places ("3.00 m"), centimetres to the
  millimetre, millimetres whole, decimal feet to two places, and inches or
  feet and inches to the nearest 1/16 inch ("9′ 10 1/8″"). Finer than 1/16
  inch is noise on a drawing, though the spec's rounding keeps 1/64.
- **Images.** The renderer fetches nothing. An image is drawn from the bytes
  the caller supplies for its `src` (the `assets` option, keyed by `src` as
  written), else from a `data:` URL in the file, parsed as browsers parse
  them (percent-decoding, then base64 if the label ends `;base64`). The
  bytes must be a PNG, JPEG or WebP by their signature, or SVG by their
  text: UTF-8 whose first element, after any XML declaration, comments and a
  DOCTYPE without an internal subset, is `svg`. The `data:` URL written into
  the drawing takes its media type from that sniff, never from a label or a
  file name, so HTML labelled `image/png` is not passed on. An SVG picture
  must be inert: a DOCTYPE or a processing instruction such as
  `xml-stylesheet` before its `svg` element makes it no image, because a
  desktop editor opening it may fetch what they name. The picture goes in an
  `<image>`, so an SVG picture's own markup never joins the drawing, and
  browsers draw it with its scripts off and its links unloaded. Each
  distinct picture is defined once, in `<defs>`, as a `<symbol>` with a unit
  `viewBox` holding a unit-square `<image>`; each image element is a `<use>`
  of it whose `width` and `height` stretch it (`preserveAspectRatio="none"`
  on both: the spec stretches a picture to fill its rectangle). Links use
  `xlink:href`, the namespace declared on the root, because desktop editors
  such as Inkscape 1.2 read nothing else and every browser still reads it.
  The `<use>` is placed by the placement rule and flipped back, like text.
  Without usable bytes, or past the drawing's image budget, an image is an
  empty frame of its size, placed the same way, and the report's `images`
  list says why.
- **Wall geometry notes** are reported: those for a wall not drawn at all
  (invalid, zero length, left with nothing) under `dropped`, the rest under
  `repaired`, once each however many plans show the wall.

## The report, beside the SimpleDraw converter's

The converter's report has two lists. Its "Repaired" lists every repair of
spec section 20.2 that it applied, drops included; its "Lost" lists what
SimpleDraw cannot hold, including elements dropped where OFP has no repair.
This renderer's `dropped` is the converter's Repaired lines whose repair is
a drop, plus its Lost lines for elements dropped with no OFP repair; its
`repaired` is the rest of the converter's Repaired lines. A caller showing
both reports can match them line for line on that rule.

## Paint for symbols

The library takes its paint from the element's style: `stroke` (black by
default); `fill` for filled parts such as a solid door leaf (the stroke's
colour by default, so an unstyled solid leaf is black); `width`; and `dash`.
The page's colour is passed as `var(--ofp-background, #ffffff)`. The library
strokes lines drawn over a filled leaf with it, and the parts over the wall
fill; it never fills a leaf or a pane with it. A viewer without CSS
variables would draw nothing for such a colour, so one of that form is
written as its fallback in the attribute, and the variable in `style`.

With no width in the style the library is given 0.005 m, and each line is
written as the renderer's hairline: 1 non-scaling pixel per 0.005 m, so the
library's thinner interior lines (glass, arrows) stay thinner, or the width
in metres for the fixed hairline. A width the style gives scales with the
drawing, as every styled stroke does. Strokes have butt caps and mitre
joins, as the library draws them. Paint that every part of one symbol shares
is written once, on its group: a plan has many symbols, each mostly lines of
one stroke.
