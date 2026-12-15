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
