# ofp-converters

Converters between [OpenFloorPlan](https://github.com/OpenScaleDrawing/OpenFloorPlan)
(OFP) files and other floor plan formats. The first is SimpleDraw ↔ OFP.

## What this version converts

This version converts a floor plan's core, both ways.

**SimpleDraw → OFP:** the drawing's name, description, display unit and canvas
(the rest of its header kept in SimpleDraw's extension); walls and how they join;
doors and windows; furniture, fixtures and appliances, kitchen units included;
texts, attached to an item or filling in its sizes or not; staircases; and the
lengths a wall shows, as dimensions of the wall.

**OFP → SimpleDraw:** views, levels (laid out side by side), walls, separators,
openings, rooms, floor openings, items, worktops, labels, staircases and
dimensions of a wall or separator.

Not yet converted, in either direction: plain lines and the lengths they show,
curves, shapes (OFP polylines, polygons and ellipses) and areas, compass roses and
scale bars, electrical symbols, images, free dimensions, and measurements shown
along walls, lines and items. A SimpleDraw drawing holding any of these is refused,
with a report naming the kinds. An OFP file holding them converts the rest, and its
report lists each such element as "of a kind this version of the converter does
not convert yet". Nothing is dropped silently.

Every conversion, either way, comes with a loss report: what the other format does
not hold, what it holds but other tools won't show, and, for an import, what was
repaired or changed to fit SimpleDraw.

## Command line

```
npm ci
npm run build
node dist/cli/main.js <input> [--out <path>] [--from simpledraw|ofp] [--force] [--help]
```

(`npm link` installs it as `ofp-convert`.) The input is a SimpleDraw drawing (`.json`)
or an OFP file (`.json`); which one is read from its content, or from `--from`. A
drawing becomes `<name>.ofp.json`; an OFP file becomes `<name>.json`, with `.ofp`
taken off the name. The output goes beside the input unless `--out` names a file or
a folder. Each conversion writes its loss report beside the output, as
`<output name>.loss-report.txt`, even when the input is refused. An input that is
neither format gets no report, since nothing was converted, unless `--from` says
which it is. An existing file is not replaced unless `--force` is given, and even
then only once its replacement has been written in full: if anything fails, the
files that were there are left as they were. An output that is a symbolic link is
replaced, with `--force`, by a regular file; the file it linked to is not changed.
If the command is interrupted (Ctrl+C) while it puts its files in place with
`--force`, an earlier output can be left beside it under a hidden name beginning
`.ofp-convert-`; rename it back to restore it.

Exit codes: 0 converted (an import that had to drop something still converts, and
its report says what); 1 refused or failed; 2 a mistake in the command.

This version does not read `.zip` files ("Download all my data" bundles and OFP
packages) or images (`--images`); both are refused. Nor does it convert a file of
more than 50,000 elements, either way, or an OFP file with a polygon of more than
5,000 points, or a file whose values nest more than 256 deep: it is refused, with a
report saying so.

## Development

Node 22.18 or later. Tests and tools run directly on the TypeScript sources. `npm ci`
also builds the packages in `packages/` (plan-geometry, plan-symbols and
svg-renderer), which the preview and some checks use.

```
npm ci
npm run typecheck     # type-check src/, test/ and tools/
npm run build         # compile src/ to dist/
npm test              # every check in scope, except the slow ones
npm run test:slow     # the slow checks
npm run gate -- --through <step>
npm run gen:types     # regenerate src/ofp/schema-types.ts from the pinned OFP schema
npm run write-outputs # the OFP output of every sample and fixture in scope, to out/
npm run preview -- <sample.json> --out <dir>   # the OFP output drawn over the sample's PNG
npm run freeze        # which import fixtures agree with their oracle; --write freezes them
```

`npm test` prints one line per check, then a summary:
`ran=… passed=… failed=… didnotrun=… awaiting=… pending=…`. It exits 0 when
nothing failed or did not run and at least one check ran, 1 when a check failed,
and 2 when a check did not run. A check that did not run is never a pass.

Every check is registered in `test/scope.json` with the build step it comes into
scope at; `DESIGN-NOTES.md` explains the registry, its baseline and the gate.

## Licence

Code: MIT (`LICENSE`). The SimpleDraw samples in
`test/fixtures/simpledraw/samples/` say where each file and image came from in that
folder's README. Files in `test/fixtures/llm/` are under the licences listed in
`test/fixtures/llm/README.md`.
