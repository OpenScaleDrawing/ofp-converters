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
which builds `plan-geometry`, `plan-symbols` (if present) and this package in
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
  not on it and keep their `from`.
- **Placement fallbacks** (section 20.2, "Cascades"): when the reader removes
  a label's attachment, a dimension's `of` or an item's `host`, the element is
  placed by its `derived` position (or ends, or position and rotation), and
  dropped without one. An item is placed this way too when its host is
  invalid, taking the spec's MAY.
- **A bow-tie in an optional ring** (a level's `footprint`, a view's
  `bounds`, a room's `derived.polygon`) drops that property only; in any
  other ring it drops the element. Two equal points in a row are treated the
  same way.
- **The head-above-top repair** runs with the reference repairs, so a label
  attached to an opening dropped for it follows. The wall's top is its
  `height`, else its level's (2.4 on the implied level); an opening's default
  sill and height are 0.9 and 1.2 for a window, 0 and 2.0 otherwise, a gate's
  height at most its wall's.
- **A leading byte order mark is stripped**, and `\r\n` in a name or label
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
- **1,000,000 entries in all** in the arrays inside elements, and **64 levels
  of nesting**: bound validation; a real element nests about 7 deep.
- **20,000,000 values visited** by the depth walk: a parsed object can share
  a sub-object many times over, which no text can.
- **Coordinates within 1,000 km of the origin**, in any point outside
  `extensions`: far beyond any site a floor plan describes, and it keeps
  every number the layout and the SVG compute in an ordinary range.
- **Draw limits**: 200 risers in a flight, 8 leaves on a door, 100 scale-bar
  divisions, 2,000 characters of text: past these a drawing is unreadable,
  and the work to make it is unbounded.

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
