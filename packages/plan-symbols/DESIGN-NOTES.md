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
