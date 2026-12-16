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
