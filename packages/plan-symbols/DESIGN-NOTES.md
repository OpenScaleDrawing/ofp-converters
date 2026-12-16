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
note naming the causes. Nothing loops on a value that is not capped.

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
the middle of its em box. The writer never throws: bad options take their
defaults, and a primitive holding a non-finite number, or missing a field, is
skipped.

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

A straight piece lying on a line that keeps before it (collinear and
overlapping, to 1e-9 m) is not drawn over that overlap. The renderer's lines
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
  (or the wall less 0.015 m each side), hinged on their upright's line.
  Moving panes are glass in a frame, never filled.
- Sliding windows have no mullions or glass lines; their panes sit on tracks
  at least 0.02 m deep (single lines from 0.02 to 0.025 m, with the arrow
  beside the pane; the closed look below 0.02). One sliding pane is dashed
  where it slides behind its upright, and painted for the wall fill beyond
  the jamb.
