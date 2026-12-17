# ofp-converters

Converters between [OpenFloorPlan](https://github.com/OpenScaleDrawing/OpenFloorPlan)
(OFP) files and other floor plan formats. The first is SimpleDraw ↔ OFP.

## What this version converts

The file level (a drawing's name, description, display unit and canvas, and the
rest of its header, kept in SimpleDraw's extension), points, walls and how they
join, and texts that are neither attached to anything nor fill in values from an
element. So a SimpleDraw drawing of walls and such texts converts both ways. The
converter is being built kind by kind (doors and windows, items, attached texts,
staircases, dimensions, then the rest). A kind not yet converted is refused on
export and listed on import, never silently dropped.

Every conversion, either way, comes with a loss report: what the other format does
not hold, what it holds but other tools won't show, and, for an import, what was
repaired or changed to fit SimpleDraw.

## Development

Node 22.18 or later. Tests and tools run directly on the TypeScript sources.

```
npm ci
npm run typecheck     # type-check src/, test/ and tools/
npm run build         # compile src/ to dist/
npm test              # every check in scope, except the slow ones
npm run test:slow     # the slow checks
npm run gate -- --through <step>
npm run gen:types     # regenerate src/ofp/schema-types.ts from the pinned OFP schema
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
