# Design notes

Why the code is the way it is, keyed by concept: each reading of the spec this
package relies on, each limit and constant, with its reason. Kept to what a
maintainer needs before changing the thing a section describes.

## Building

The package builds with `npm run build` (`tools/build.mjs`) and has no
`prepare` script. npm runs a `file:`-linked package's `prepare` before the
links between packages exist and without its devDependencies, so a project
that depends on these packages builds them from its own `prepare` instead, in
dependency order (see `svg-renderer/tools/build-all.mjs`).

## Tests

`npm test` runs each file in `test/suites/` on its own with Node's test runner
and reads its TAP output. A file passes only if every leaf test passed, none
was skipped, todo or cancelled, and it ran at least the number of tests
`test/expected-counts.json` gives it. Anything the runner cannot read counts as
not run, which fails the run: exit 0 pass, 1 fail, 2 did not run.
