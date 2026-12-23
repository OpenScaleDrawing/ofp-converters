# ofp-converters

Converters between [OpenFloorPlan](https://github.com/OpenScaleDrawing/OpenFloorPlan)
(OFP) files and other floor plan formats. The first is SimpleDraw ↔ OFP.

## What it converts

Every kind of element either format holds, both ways.

**SimpleDraw → OFP**

- The drawing's name, description, display unit and canvas.
- Walls and how they join, with their doors and windows.
- Furniture, fixtures and appliances, kitchen units included.
- Staircases.
- Texts, including those attached to an item or showing its sizes.
- Plain lines (those joined end to end become one shape), curves, and shapes, grids and
  fills.
- Compass roses, scale bars, electrical and lighting symbols, and images.
- The lengths a wall or a plain line shows, as dimensions.

**OFP → SimpleDraw**

- The view that gives the canvas, and levels, laid out side by side.
- Walls, separators, openings, rooms, areas and floor openings.
- Items, worktops, staircases and labels.
- Shapes (polylines, polygons, ellipses and curves), compasses, scale bars and images.
- Dimensions of a wall or separator, or between two points.

**What does not fit.** Whatever OFP has no form for is kept in the file under SimpleDraw's
extension, so that converting back restores it, and is listed in the report where it changes
what other tools show. That covers, among others, the intervals along walls and lines, an
item's own sizes and gaps, a line of a type this converter does not know (kept whole, with
the doors and windows on it), and anything on a line that is neither a door nor a window.
Going the other way, SimpleDraw has only straight stairs and flat landings: winders become
straight parts, turns other than 90° flat ones, and a flight of one riser is left out, each
listed. Nothing is dropped silently.

**The loss report.** Every conversion, either way, comes with one: what the other format does
not hold, what it holds but other tools won't show, and, for an import, what was repaired or
changed to fit SimpleDraw.

## From code

The API is `src/index.ts` (`dist/index.js` once built). It runs in a browser as well
as in Node: nothing it imports is a Node module, and it reads OFP's schema and checks
as data. OFP's checks compile the schema with ajv on first use, which generates code
at run time, so a page's Content Security Policy must allow `'unsafe-eval'`.

```ts
import { simpledraw, ConversionRefused } from './src/index.ts'

const out = simpledraw.toOfp(text, { sourceName: 'kitchen.json' })
// { ofp, bytes, assets, report, reportText, checkedSha256 }

const back = simpledraw.fromOfp(textOrBytes, { sourceName: 'kitchen.ofp.json' })
// { ok: true, simpledraw, text, report, reportText }
// or { ok: false, kind, reason, report, reportText }
```

`toOfp` throws `ConversionRefused`, with its report, for a drawing it does not
convert. Its `kind` is `refused`, `write-check` (the file written did not read back as
the drawing) or `report` (something found that the report has no line for); the last
two are bugs in the converter. A `refused` one also has a `cause`: `load` (SimpleDraw
would not load the file), `size` (more than 50,000 elements), `ids`, `types` or `values`
(ids, element types or values the converter cannot carry), or `not-converted` (an element
of a kind the converter does not know; no drawing SimpleDraw loads is known to hold one).

`fromOfp`'s `kind`, when it returns `ok: false`, is `not-json`, `not-an-object`,
`no-version`, `too-large` or `too-many-points` (files OFP's reader rules or this
version's limits refuse), `value` (a value the converter cannot carry), or
`converter-bug`, `report` or `unsettled` (bugs in the converter).

**`bestEffort: true`** (SimpleDraw to OFP; off by default) keeps an element the converter
does not convert whole for SimpleDraw, rather than refuse the drawing. Today it writes the
same file as without it, since lines, doors and windows of an unknown type are kept whole
either way; only the report words them differently.

**Images.** A SimpleDraw drawing names its pictures by id and does not hold them. Give
`toOfp` an `images` function, from an id to the picture's bytes, and the pictures come back
in `assets`, each `{ name, data }`. They go in an OFP package, a zip with the file itself as
`plan.json`. An image with no picture given links to SimpleDraw's image store. `fromOfp`
takes an `assets` function, from a name in the package to its bytes, to tell whether a
picture was replaced. Neither function reads or writes the zip.

**Keys.** Each section of a report has `keys`, one for each line, in order, naming the
line's kind: an export's from `src/simpledraw/report/kinds-export.ts` and
`kinds-best-effort.ts`, an import's from `kinds-import.ts`, and a refusal's
`refused/<kind>`. A program can tell lines apart by them without reading the wording.
An export section also has `fileLevel`, one for each line: true where the line counts
the drawing's header as well as the items it lists ("… and the floor colour").

## Command line

```
npm ci
npm run build
node dist/cli/main.js <input> [--out <path>] [--images <dir>] [--from simpledraw|ofp] [--force] [--help]
```

(`npm link` installs it as `ofp-convert`.) The input is a SimpleDraw drawing (`.json`), an
OFP file (`.json`), or a zip: an OFP package, or SimpleDraw's "Download all my data". Which
format a `.json` file is in is read from its content, or from `--from`.

**Output.** A drawing becomes `<name>.ofp.json`; an OFP file becomes `<name>.json`, with
`.ofp` taken off the name. The output goes beside the input unless `--out` names a file or a
folder. Each conversion writes its loss report beside the output, under the output's name with
its `.json` or `.zip` ending replaced by `.loss-report.txt`, even when the input is refused.
An input that is neither format gets no report, since nothing was converted, unless `--from`
says which it is.

**Existing files** are not replaced unless `--force` is given, and even then only once the
replacement has been written in full: if anything fails, the files that were there are left as
they were. An output that is a symbolic link is replaced, with `--force`, by a regular file;
the file it linked to is not changed. If the command is interrupted (Ctrl+C) while it puts its
files in place with `--force`, an earlier output can be left beside it under a hidden name
beginning `.ofp-convert-`; rename it back to restore it.

**Exit codes:** 0 converted (an import that had to drop something still converts, and its
report says what); 1 refused or failed; 2 a mistake in the command.

### Pictures

`--images <dir>` gives the pictures of a drawing's images, each file named by its id, as in
the `images` folder of SimpleDraw's "Download all my data". The output is then an OFP package,
`<name>.ofp.zip`, unless no picture was used.

An output's name says what it holds: a package's ends `.zip`, and an OFP or SimpleDraw file's
does not. An `--out` naming a file with the wrong ending is refused, saying which is expected,
and nothing is written; with `--images` that is known only once the drawing is converted.
`--force` is needed only to replace the file the run writes: an OFP file of the drawing does
not stop its package being written, nor the package the OFP file, and the other is left as it
was.

### Zips

An OFP package converts as the file in it does.

"Download all my data" converts the latest version of every drawing into a folder,
`<name>-ofp`, with a report for each and a `summary.txt`. A drawing that fails does not stop
the rest, and the exit code is then 1. The files about your account are never opened. An
`--out` for the folder ending `.zip` or `.json` is refused, since that is how a file's name
ends.

SimpleDraw splits a large download into parts of about 250 MB: convert each part on its own.
Parts are not joined. A part's `summary.txt` says it is one, and names a drawing whose latest
version, or a picture, is probably in another part; a part that holds only pictures has
nothing to convert.

A zip that is damaged, too large or of neither kind is refused, as is a download over 2 GiB or
20,000 entries. For a download over those, convert its parts, or save a drawing from
SimpleDraw as a `.json` file and convert that, without `--images` to leave its pictures out. A
backslash in a name in a zip is read as `/`, as Windows' own zip tools write it, so a zip
holding two names that differ only so is refused.

What one run writes from a download is limited to 2 GiB too, since a picture many drawings
show is packed into each one's output. Past that, the remaining drawings are not converted, and
their reports say so.

### Limits

- **Memory and time.** Each conversion, and each drawing of a download, may use up to 2,048
  MiB of memory and take up to 15 minutes. One that needs more is stopped, and its report says
  which limit it met; the rest of a download goes on. The largest honest drawings tried, of
  50,000 elements, need well under either.
- **Size.** A file of more than 50,000 elements is refused, either way, as is an OFP file with
  a polygon of more than 5,000 points, or a file whose values nest more than 256 deep.
  Elements are counted as the OFP file holds them: a SimpleDraw grid is one OFP shape for its
  outline and one for each inner line, so a drawing of a few hundred large grids can pass the
  limit.
- **Values.** A drawing is refused if its OFP file would hold a length, coordinate or count
  larger than 1e150, and so is an OFP file whose elements, levels or canvas view hold one in a
  property OFP defines for them. What the export keeps whole in SimpleDraw's extension is not
  held to it.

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
npm run gate -- --through <step>   # whether the build is complete up to a step (DESIGN-NOTES.md)
npm run gen:types     # regenerate src/ofp/schema-types.ts from the pinned OFP schema
npm run write-outputs # the OFP output of every sample and fixture in scope, to out/
npm run preview -- <sample.json> --out <dir>   # the OFP output drawn over the sample's PNG
npm run freeze        # which import fixtures agree with their oracle; --write freezes them
node tools/fuzz.ts --way export|import [--seed <n>] [--count <n>]   # hostile inputs, each way
node tools/fuzz.ts --write-excused   # rewrite what each import seed is frozen as losing
node tools/validate-against.ts --ofp <dir>   # the outputs against another copy of OFP's schema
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
