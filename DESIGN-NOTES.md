# Design notes

Why the code is the way it is, by concept. Each section is kept to what a
maintainer needs before changing the thing it describes.

## Words used in the code

- **Build step** (or just *step*): the converter is built in numbered steps, 1 to
  15 for the core and 16 to 22 for every other kind, and `test/build-step.json`
  says which step the code has reached. Every check names the step from which it
  must pass (`from`); one from a later step is pending.
- **Phase C**: a next build, whose checks would be registered with steps after this
  one's last and match an id pattern in `test/phase-c.json`. While the core was
  built, steps 16 to 22 were that. None is planned now, so the list is empty.
- **Stage 2 outputs** (`test/fixtures/stage2/`): OFP files written by an LLM from
  the sample drawings before this converter existed. They are a second opinion
  with known errors, compared with the converter's output in both directions.
- **Review pass**: the review each build step's new or changed oracle and expected
  files go through before the step is done; it writes the file's hash into
  `test/review-status.json` (`by: "review-pass"`).
- **Sitting**: a session in which the project owner loads files in SimpleDraw and
  reviews the import fixtures and sample 38 by hand. Its records are written with
  `by` set to the owner's name, and `test/sittings.json` names the commit holding
  each sitting's records.

## The test runner

`npm test` runs every check registered in `test/scope.json` that is in scope
(`from` ≤ the step in `test/build-step.json`) and not slow; `npm run test:slow`
runs the slow ones. Suites live in `test/suites/`; each exports a function
returning its cases, and the runner matches the cases to the registry by id.

Every check has one of five outcomes:

| Outcome | When |
|---|---|
| pass | it ran and held |
| fail | it ran and did not hold; a suite provides a case with no registry entry; a case id is provided twice; a manifest hash differs; a baseline rule is broken; a case reported awaiting for anything but an absent external input |
| did not run | in scope but not run: no suite provides it, it threw, it read a missing fixture, its output was not JSON, it covered fewer items than its `min`, it did not finish within its time limit; a suite file that failed to load; the process exited before the runner printed its summary |
| awaiting input | a `needs` input from outside the build is absent, or a case names external inputs (from `test/required-inputs.json`) that are absent, which the runner verifies |
| pending | its `from` is later than the build step |

The rule behind the table: a check that did not run is never counted as passed,
and a run in which nothing ran is itself a failure to run. Only `test:slow` with
no slow check in scope may exit 0 having run nothing, so CI stays green before the
slow checks exist. A case fails by throwing `CheckFailed` (or a `node:assert`
error); any other exception means it did not run, so a crash cannot pass as a
finding. Awaiting does not affect the exit code, so the runner accepts it only for
an input from outside the build that really is absent; a missing fixture the build
writes is did not run.

Lines are printed as each outcome is known, and the summary line comes last. If
the process exits before the runner prints its summary (a case called
`process.exit`, or the event loop emptied with a case still waiting), an exit hook
prints `DIDNOTRUN harness/runner` and a summary of its own and sets exit code 2,
so a run cut short cannot look clean. An error no case caught (a rejected promise
nothing awaited, a throw from a timer) is its own `FAIL harness/unhandled` line and
makes the exit non-zero. The runner yields a few turns before its summary so such
errors are counted in it; one that surfaces later is printed after the summary,
which the gate then refuses. After the summary the process ends on its own, so late
timers still fire. Each case has a time limit (two minutes, fifteen minutes
for slow checks), after which it did not run.

Known limits, each needing deliberate code that would show in review: a case can
still end the process without the exit hook running (`process.reallyExit`, or
removing the hook first); a case can claim awaiting for any absent external input,
not only its own; and the time limit cannot interrupt a case that never yields
(a synchronous loop), which only the gate's limit on each run and CI's job limit stop.

Suites whose cases each start many processes of their own, and share nothing, have
their cases run in a few processes at once (`test/lib/shared-out.ts`): the self-tests of
the two gates and of the command line. The runner still asks for each case in turn and
reports it as its own. A process that ends takes only the case it was running with it,
which did not run. The gate starts the two runs side by side, so between them they keep
to the machine's processors.

The harness tests itself: `test/suites/harness-*.ts` build throwaway registries in
a temporary folder, break one rule each, and assert the exact outcome and exit
code. A rule with no self-test that makes it fail is not trusted.

## The check registry

`test/scope.json` holds one entry per check: `{ from, needs?, min?, minReason?,
deferred?, suite?, files? }`. `files` names the oracle and expected files the check
compares against; the gate requires a current review record for each.

The sample-level entries (each sample's whole-file checks, the per-kind sweep, and
the stage 2 import fixtures) are generated by `tools/scope-from-kinds.ts` from the
kinds each sample holds and `test/kind-steps.json`, the step at which each kind is
converted. A sample's checks come into scope at the step that converts its last
kind, but never before the step that builds what the check needs (its floor). The
kind classifier, `src/simpledraw/kinds.ts`, is the one the build itself uses to
decide which kinds it converts, so the registry and the build cannot disagree
about a file. Everything else in the registry is written by hand.

`test/scope.baseline.json` is the registry, the external inputs and the phase C patterns
as this build first committed them, in a commit of their own, and never edited after it
on the branch. Its rules stop a check leaving scope silently: a check the baseline binds
(baseline `from` ≤ 22) cannot be removed without a reason in `test/scope-changes.json` (an
entry of its own, by its exact id, with `"what": "gone"`), cannot move later without a
`deferred` reason,
cannot lower its `min` without a `minReason`, cannot gain a `needs` and cannot lose a
`files` path. Reasons must be complete in themselves, since the repo's readers cannot
see where the decision was made: at least 20 letters or digits, and no reference to
something outside the repo (a workspace path, a task number, a review finding id). The
check is a lint; a reason is still read in review.

`test/phase-c.json` lists the id patterns that belong to a next build. An entry
has `from` ≥ 23 if and only if it matches one, so a check of this build entered
with a later step fails at once, and a later build's check cannot be pulled in
early. The list is empty while no next build is planned.

A check of steps 16 to 22 that loops has a `min` (`registry/later-steps/min`), stated
from what the check must cover and never from a run of it, so that a loop over nothing
does not pass. For the samples they come from the independently written core values
(`STATED_ELEMENTS`). For the others, what one of the `min` is:

| Check | Counts |
|---|---|
| `dimensions/plain-line-edits`, `shapes/group-edits` | an edit |
| `export/chain-lookups-scaling`, `stacking/shape-pairs-scaling` | a layout, each measured at two sizes |
| `annotations/scale-divisions` | a bar: one in each of five units, one of 7 ft, one of 0.07 m |
| `package/round-trip`, `package/picture-replaced`, `we/4`, `images/sample-pictures` | a picture |
| `images/mixed-drawings` | a drawing made up |
| `browser/no-zip-code` | a build |
| `images/pictures-taken`, `images/drawn-size`, `images/opacity`, `images/bounds` | an image |
| `images/sources` | a form of `src` |
| `images/background`, `images/labels`, `images/evidence` | a thing asserted of a file: a stacking, an edit, a state of the package |
| `package/hostile` | an archive |
| `package/cut-and-changed` | an archive cut or changed at one byte: four for each byte of one of over 200 |
| `bundle/which-drawings` | a listing, or a name |
| `bundle/output-folder` | a run |
| `package/too-large` | a limit |
| The other `bundle/*` | an output compared: a file or zip entry of the expected listing, and for `account-never-read` each output stream too |
| `stairs/repaired-starts`, the four `…-converted-or-named` | a staircase or dimension |
| `kinds/all-converted` | a kind of `test/kind-steps.json`, either side |
| `fuzz/*` | an input tried |
| `stacking/ranking-goes-round` | a drawing |
| `tools/validate-against/did-not-run` | an OFP folder that cannot be used: none there, checks that throw as they load, checks whose `createChecks` throws |

## Checks over every kind

Two checks do not depend on anyone having thought of a case:

- `import/nothing-silent`: for every import input in the repo, and one built file for
  each kind of element OFP's schema allows (`test/lib/ofp-variants.ts`), what every
  element draws is in the SimpleDraw file at its place and size, or a line of the report
  says it is not. It reads the two files and the report's text
  (`test/lib/built-geometry.ts`), and nothing the converter says of its own work, so a
  line, a side or a staircase's part that is lost is found whatever the converter
  believes. A shape is found by each corner of its box, the ring moved out by half its
  line, within what the import's rounding moves that corner: more the sharper the corner
  and the further it is from the middle, but never by what another corner needs. A shape
  the report says had a property read as absent is looked for with no line's width
  first, since that property is most often its style. Only a line that says the whole
  element is not there excuses one; `SAYS_NOT_THERE` writes each out. It finds an
  element lost, moved or, but for a text, made another size, and a text re-worded. It
  does not look at drawing order, colour, line width, a text's size, an image's source
  or what type of item stands somewhere, and it takes a rounded corner's allowance from
  the file written, so a wrong radius passes. A converter that changes any of these in
  every file fails the export's read-back of a sample, which must equal the sample, and
  an import fixture's expected file or oracle. A wall end the report says was moved to
  make a join may be up to 1 m off. The kinds are read from the schema, so one OFP adds
  fails the check until a file holds it.
- `sample/<n>/edit-isolation`: for each sample's OFP output, each element deleted, and
  each moved, changes nothing else without saying so. An edit that changed neither the
  file nor the report proves nothing, so it fails too, and
  `edit-isolation/moves-every-kind` shows that the move moves every kind. It says
  nothing of the edited element itself: whether an edit reaches that is what the tests
  of each kind's own edits are for.
- `fuzz/export` and `fuzz/import` (slow): `tools/fuzz.ts` changes real files at
  random, from a fixed seed (the samples for the export; for the import, the samples'
  exports, every import input in the repo and OFP's examples), and converts each. A
  drawing converts or is refused; an import converts, losing nothing
  `import/nothing-silent`'s test does not find named, or is refused as a file the
  converter cannot carry. A crash, a failed write-time check, a report bug or repairs
  that do not settle each fail it, and so does an import that reaches the guard. That
  test does not model every form the export round-trips through its residue (a text
  whose figure SimpleDraw fills in, a grid's line, a plain line's length, an image of
  SimpleDraw's store), and so finds some elements of unchanged exports wanting. Those
  elements, by seed, are frozen in `test/expected/fuzz-excused.json`, and only they are
  not judged in inputs made from their seed. Each seed must import losing exactly what
  that file says: one that loses something else, or no longer imports, fails the run,
  from the suite and from `node tools/fuzz.ts` alike. An excused element is not judged
  in its seed either, so its loss, whole, is not found there: a grid's inner lines, a
  text whose figure SimpleDraw fills in and an image of SimpleDraw's store are held by
  the export's read-back of the samples. `node tools/fuzz.ts --write-excused` rewrites the file
  from the converter as it is, which is then an expected result to review. `node
  tools/fuzz.ts --way import --seed <n>` tries other seeds.

## Fixture manifests

Each fixture root (`test/fixtures/<root>/`) has a `manifest.json` holding the
SHA-256 of every file under it. A changed file fails its manifest check; a file
added or removed without updating the manifest did not run. Manifests are
reviewed like oracle files, so an edited input makes its manifest's review record
stale, which the gate shows. An external input that has not arrived yet (an
LLM-written file) makes its root's check awaiting rather than a mismatch.
`tools/manifest.ts <root>` rewrites a manifest.

The stage 2 outputs, and the one import fixture copied from them, had their
`metadata.generator.tool` value normalised to `"llm-stage2"` when they were copied
into this repo, because the original values named private working files. Nothing
else in them was changed.

Text fixtures are committed with LF line endings (`.gitattributes`), because the
manifests hash bytes.

## The gate

`npm run gate -- --through <N>` runs both test runs as child processes and checks:

1. the build step is at least N;
2. across both runs nothing failed or did not run, and every check with `from` ≤ N
   passed (awaiting counts as not run);
3. no check the baseline put at or before N is now after it (a deferral within N
   passes and is printed), and none is gone but for one `test/scope-changes.json` gives a
   reason for, by its exact id. `registry/baseline/ids-kept` holds to the same, through the
   same function (`removedForReason`). Each removal is printed with its reason on every run,
   passing or not (`REMOVED FROM THE BASELINE`). A reason that is missing, blank or does not
   pass the lint, one given twice, and one for a check still in the registry each fail; where
   the file cannot be read or holds what is not an entry, the rule did not run. A reason for
   an id neither the baseline nor the registry ever held fails the step gate, which reads
   the registry's history. 3b: no check in scope has a `min` below its baseline;
4. every pending check is printed by step, and at the last step of this build each
   matches a phase C pattern;
5. every external input in scope is present, and at least `llm/files`' `min` LLM
   files;
6. review status (`test/review-status.json`), in two parts, because the project
   owner's part waits for him and the rest never may:
   - 6a, the build's work: every `files` path in scope, the four review-pass files and
     every manifest exists; each that the review pass answers for has a review record
     equal to its current hash; every import fixture whose whole file is compared,
     unless it is refused, has its `expected.json` and report, whether or not it has
     been loaded (one not whole before a later step, `WHOLE_FROM`, is printed instead);
     each record's reviewer matches its path's class (the project owner for import case
     folders and sample 38, the review pass otherwise), is on a path some check needs,
     and holds only the keys a record has; and every record of the project owner's, and
     every load record, is in a sitting's commit (`test/sittings.json`, by full hash).
     One that is not was made without him, so it fails here and not in his part;
   - 6b, the project owner's: he has reviewed every import oracle and sample 38 as
     they now are, and loaded every import fixture's current `expected.json` (or
     recorded `refused`) and sample 38. The gate prints how many are missing and how
     many out of date;
7. both runs exited 0 and printed exactly one summary line, last, agreeing with
   their check lines, and the slow run ran something and passed;
8. (over the full history, so that a baseline a merge brings in counts too) the
   baseline has the SHA-256 pinned in `test/baseline.sha256`, the hash recorded
   when it was reviewed; it was touched by exactly one commit since the branch left
   main, and the file now has the SHA-256 it had in that commit. Where main already
   holds a baseline, from an earlier build, no commit is fine if the file is main's,
   and one is fine if it keeps what main's holds for the earlier steps: no check
   gone, moved later or with a lower `min`, no `files` path or input dropped, no
   `needs` gained, reasons or not. An entry main's had for this build's own steps
   may change; each that does is printed. The base is main as the remote `origin` reports it
   (`git ls-remote`), and it must be an ancestor of `HEAD`. It is never an option
   or a local ref, because a base someone can choose or move (`origin/main`
   included) could put a commit that edits the baseline outside the range. The pin
   is the anchor that holds even against a rewritten history: changing the baseline
   then means changing the pin file too, which shows in review. If the remote
   cannot be reached or its main has not been fetched, rule 8 did not run, and the
   gate fails. The gate prints the pin, the base, the baseline commit and the
   hashes.

A rule that could not be checked is reported as `DIDNOTRUN`, never as a pass, and
one that failed and could not be checked wholly lists the two apart. So does the
last line: `GATE FAIL: rules 6b; did not run: rules 8`. The gate exits 1 if any rule
failed, 2 if the only problems are rules that did not run.

The gate is not run in CI: rule 6b changes only when the project owner reviews.

## The step gate

While a build is in progress the gate cannot pass, so its exit code says nothing.
`npm run gate:step -- --through <N>` runs it and compares its problems, one by one,
with the only ones a build in progress must have. It exits 0 on exactly that set: a
problem more is unexpected, a problem fewer is missing, and either fails. What did
not run fails it too, listed apart (exit 2 if nothing else is wrong). Expected:

- 6b: no review and no load record for every import fixture in scope and for sample
  38. If one is gone, something recorded what only the project owner can. Any entry
  in `test/sittings.json` fails the step gate for the same reason.
- 6a: the build's files that changed since the open review batch began, or that first
  come into scope at one of its steps, wait for their review. Each is printed. What is
  expected of a file is read from its review record as it was when the batch began, so
  stamping one while the batch is open shows as a problem missing.

Every other rule must pass, `--through` must be the step the build has reached, and
everything must be committed: the gate reads the files as they lie, so one left out of
a commit would pass here and be missing everywhere else.

It then looks at what the gate's rules do not (`test/lib/step-changes.ts`):

- **Checks.** `test/scope.json` and the external inputs are compared with the baseline,
  with main's, and with every version they have had since the branch left main. A check
  gone, moved later, with a lower `min`, without a `files` path or with a new `needs`
  fails, whether or not the baseline ever held it. `test/scope-changes.json` gives the
  reasons: `[{ "entry": "<check id>" | "input:<id>", "what": "gone" | "from" | "min" |
  "files" | "needs" | "input", "now": <what it has instead>, "reason": "…" }]`, without
  `now` for one that is gone. Each is for that one loss: lowered again, it needs
  another. An entry's own `deferred` or `minReason` does not stand for it, because that
  stays as it is when the value moves on.
- **Expected results.** Every import oracle, `expected.json`, expected report and
  core-values file, and every fixture's input, is compared with its first version:
  main's where the branch began with it, else the one that added it. One that differs,
  or is gone, fails unless `test/expected-changes.json` gives the reason and the
  mapping's section for that very version: `{ "<path>": { "sha256": "…" | "gone",
  "mapping": ["5.2"], "reason": "…" } }`. The sections are looked up in the mapping
  given with `--mapping`, or found in the workspace the repository is checked out in;
  where there is none, the gate prints that they are unchecked.
- **Reasons.** Each reason in use is printed. One for nothing lost or changed fails, so
  none is written ahead. One rewritten or removed after it was first given is printed
  with the commit that did it. A merge is held to each side, so taking one side's file
  whole shows what became of the other's reasons.
- **Stamps and batches.** Every review record written and every value `batch` has had
  since the branch left main is printed with its commit. A record does not say who
  reviewed, so this is for whoever reads it. Refused: a commit that sets the batch and
  writes records, and one that changes a file and its record together.

`test/gate-step.json` stores one thing, the commit the open batch began at
(`{ "batch": "<full hash>" }`). A batch closes as the next opens: a commit stamps its
files, and a later one sets `batch` to that commit or one after it. No batch at all
(`null`) fails, since nothing would then say what changed unreviewed. That file changes
only when a batch closes, which is not for whoever is building to do.

## OFP's checks

The converter validates OFP with OpenFloorPlan's own checks, not a copy of them. The
`openfloorplan-spec` package (the OpenFloorPlan repository, as a git dependency pinned
to a commit) exports them as `openfloorplan-spec/checks-core`: the schema validator, a
validator for any part of the schema by JSON pointer, and the identity, reference and
ring checks the schema cannot express. The converter passes the pinned schema in itself,
imported as data (`openfloorplan-spec/schema`), and compiles it once, on first use, so
nothing reads a file (see "Running in a browser"). `src/ofp/checks.ts` wraps them:
`checkOfp` for a whole file, `validateElement` for one element against its list's
definition, `validateAt` for a property or sub-object that has no definition of its own
(pointers are written without `#`). The list order, `ELEMENT_LISTS`, comes from the
package, because it decides which of two elements with the same id is the first; the
converter only maps each list to its definition name, and a test checks that map against
the schema.

The pin moves only by an edit to `package.json`, and every check then runs
against the new checks. The dependency must be a commit (`#` and 40 hex
characters), and `ofp/pin` fails unless the lock and the installed tree name
the same commit. The `ofp` fixture manifest hashes the package's examples,
conformance cases, schema and checks module, so a pin move that changes any of
them fails `manifest/ofp` until the manifest is rewritten and reviewed.
`ofp/issues/kinds` has one case for each kind of problem the checks report that
the conformance cases do not (wrong references, levels in a file with none,
stair loops, the three ring problems), and two of the warnings, each from a
clean OFP example with one edit. A kind is covered through one of its sources
only; the manifest is what guards the rest of the checks module.

## Generated OFP types

`src/ofp/schema-types.ts` is generated from the pinned schema by `npm run gen:types`
(`tools/gen-types.ts`) and committed; `types/current` fails when it is stale. TypeScript
cannot express the schema's conditional keywords, and json-schema-to-typescript turns
them into types that lose every named property (an element type whose `allOf` member has
a `oneOf` beside its `properties` becomes an index signature; each tag becomes `{…} &
string`). So the schema goes through a pre-transform first, in memory: every `allOf`
member with a `contains` or an `if` key is dropped (each member is tested before
anything is deleted from it), an `allOf` left empty is deleted, then `oneOf`, `not`,
`if` and `then` are deleted, and `prefixItems` becomes `items` with `additionalItems:
false`. The types are therefore looser than the schema, and only a convenience:
validation always runs on the real schema. `types/named-properties` fails if a generator
or schema change collapses the element types again.

## OFP defaults

`src/ofp/defaults.ts` holds OFP's property defaults as functions of the
element: by path within a kind (`*` for any array index), by the holding
object's values (a landing's `turn`, a door's `operation`), and by expression
(`archRise` is half the opening's `width`; a staircase's `treadFinish` is its
`finish`; a segment's `width` is the staircase's; `stacking.band` is the
element's own band; a scale bar's `units` are the file's `displayUnits`). An
empty optional list, such as `tags`, is a default too. The table is keyed by the
version a file is read as (0.0.1), not the version it declares.

A default that depends on another element is a **context default**: a wall's
`height` (its level's), a gate's `height` (the lower of 2.0 and its wall's
height), and a floor plan element's `level` or a staircase's `from` (the file's
first level). These are listed apart, in `CONTEXT_DEFAULTS`, so that every
default the specification states is accounted for, and `defaultFor` never
returns them. The canonical form must not apply them: a fingerprint reads only its
own element. The cost is one-sided. If another tool omits such a value where
SimpleDraw wrote it (drops `level` on a wall of the first level, say), the
element's fingerprint changes, so the element is reported as changed and its
residue is not applied: a reported loss, never a wrong restore. Applying them would
make every fingerprint depend on other elements, which a change elsewhere in the
file could then break.

A scale bar's `units` is the one element-local default that reads the file: its
default is the file's `displayUnits`. The canonical form is given `displayUnits`
and removes a `units` equal to it, as the specification's default says. This
does not make fingerprints depend on the header in practice: the converter never
writes a scale bar `units`, so the core it fingerprints has none, and a scale bar
with no `units` has the same fingerprint whatever `displayUnits` is. The header
matters only when another tool has written `units` out: equal to `displayUnits`
it is removed (a default written out is not an edit), and different it is kept,
which changes the fingerprint (SimpleDraw labels a scale bar in the drawing's own
units, so a different unit is a real loss, and reported). Not passing
`displayUnits` would make a tool that writes every default out break every scale
bar's fingerprint and lose its residue for nothing.

Two tests hold the table to sources it was not written from: every `default`
keyword in the schema, and `test/expected/ofp-defaults.json`, listed from the
specification's prose tables by someone who had not seen the table. Its context
defaults are checked against `CONTEXT_DEFAULTS` in both directions, and must have
no element-local entry. Each expression is also asked with its input absent (no
default) and with a second input, a default with a condition is checked to be
absent where the condition does not hold, and a third test requires `[]` for
every optional array property that may be empty. A default returned from the
table is always a copy, never the element's own value.

## Fingerprints

A residue applies only while its element's core is still what it was written against,
and the fingerprint is how the converter tells. It is the first 16 hex digits of the
SHA-256 of a canonical form, RFC 8785 JSON of `{ "core": <element>, "reads": { "<id>": …
} }`, where `reads` holds the properties of other elements the element's rebuild reads
(an opening reads its wall's widths), and is left out when it reads none. `ALSO_COVERS`
in `src/simpledraw/fingerprint.ts` is that table, by relation; resolving a relation in a
file belongs to the rule for the kind.

The canonical form exists so that rewriting a file without changing it is not
mistaken for an edit. In order:

- `extensions` and `derived` are dropped, from the element's top level only;
  deeper, a key of either name is a value like any other.
- A property whose value is `null` is dropped, at any depth (members of arrays are
  kept). No OFP property may be null, and OFP reads an optional property of the
  wrong type as absent; a required one makes the element invalid either way. It is
  dropped before defaults are asked, so a null cannot decide one. A rebuild must
  read a null property as absent too, or it would read something the canonical
  form drops.
- Orientation angles (`rotation`, `direction`, `startAngle`, `northAngle`, at any
  depth) are reduced into [0, 360), so -90 and 270 are the same. A `sweep` is not
  an orientation: 0 and 360 differ.
- Every number is rounded to four places with `Math.round(x * 1e4) / 1e4`, on the
  double: `Math.round` sees the double nearest to `x * 1e4`, so a decimal half-way
  value goes up (towards +infinity) only where that product is exactly `n + 0.5`
  (0.12345 is 0.1235, and -0.00125 is -0.0012), and may go either way otherwise
  (0.00015 is 0.0001). -0 is written 0, and an orientation that rounds to 360 is 0.
- Colours (`stroke`, `fill`, `color`, at any depth) are lower-cased.
- A wall's or a separator's `connections` are sorted by `at`, `to`, `toEnd` (an
  absent `toEnd` first), since their order means nothing. Every other array keeps
  its order.
- Properties equal to their default are removed, at any depth (`src/ofp/defaults.ts`;
  an empty optional list is a default too). Each default is asked of the element as
  it was before anything was removed, so the order of removal cannot matter. Context
  defaults are never removed (see "OFP defaults").
- An object property left empty is removed, whether it was emptied by removing
  defaults (`stacking: { order: 0 }`) or written empty (`style: {}`): neither says
  anything. Members of arrays are never removed.

In `reads`, each element is put in canonical form by its own kind's defaults, and
then the properties read are picked from it. A property that is absent, or equal to
its default, reads as `null`, so writing a default out inside `reads` is not an
edit either; an element the file does not have reads as `null`. The file's
`metadata` (a compass reads `northAngle`) is keyed `#metadata`, which cannot be an
OFP id.

An attached label reads its target's centre, which OFP section 8.1 defines by the
target's kind: an item's position, a room's point, a shape's bounding box. So what is
read depends on the kind (`CENTRE_FROM`): the properties the centre is computed from,
such as an ellipse's centre, radii, rotation and arc angles. Only the target's own
properties are read, less the `position` of an item, an image, a compass or a scale bar
(`NOT_READ_BY_LABEL`): SimpleDraw places a text attached to an item from the item's
position whenever it loads, so a move by another tool leaves the label's residue
applying. An opening's centre and a hosted item's also depend on their wall, which is
not read: the converter never writes a label attached to either (SimpleDraw attaches
text only to items, and never writes a hosted item), so a target that has become one
changes what the label reads, which breaks its fingerprint. No two kinds read the same
list as an item, so a target replaced by another kind under the same id changes the
label's fingerprint. A target that is not an element (a level, the metadata) has no
centre: it is passed as absent, and asking for its centre throws `CanonicalError`.

The kind is one the defaults table knows (an element kind, `level`, or `metadata`),
and any other is refused: a misspelt kind would remove no defaults and still give
the same fingerprint on writing and reading. A value with no canonical form (a lone
surrogate in a string, or a number too large to round) throws `CanonicalError`, so
a caller can treat that one element as changed and read on.

An edit smaller than the rounding goes unnoticed; the residue then applies to the
edited core, which is harmless because a residue holds nothing core holds. A value
another tool rounds the other way across a boundary breaks the fingerprint, and the
element is reported as changed: a reported loss, never a wrong restore.

Some rewrites keep the meaning and still break the fingerprint, and are accepted as
reported losses of that kind: text in another Unicode normalisation form; `tags` in
another order (the schema makes them a set); a wall's `connections` with a duplicate,
or with a connection moved to the other wall (OFP applies one stated on either wall
to both). None restores anything wrongly; each loses that element's residue.

## The residue

An element's residue (`extensions.simpledraw`) is `{ fp, ids, set, unset, drop }`, with
`crowded` on a chain of plain lines ("Plain lines") and `picture` on an image ("Images").
Pointers are RFC 6901 pointers into the SimpleDraw elements rebuilt from the
element's core, keyed by SimpleDraw id, so one OFP element can carry entries for
several SimpleDraw elements. An `extensions.simpledraw` without an `fp` string is
not a residue and is ignored. A residue field of the wrong type (`set` that is not an
object, an `ids` or `unset` member that is not a string, a `drop` that is not `true`)
makes the residue malformed: none of it applies, and it is reported as failed. So
does a wall residue whose `ids` holds a name that is not a point's: one SimpleDraw
would not load a point under, or an id another element is rebuilt under (an OFP id
with SimpleDraw's form for its kind, the id of an element whose residue applies, or
a file-residue element's that is not a point). Keys a residue does not have are
ignored.

The diff descends into objects and sets arrays whole, as it sets any value whose
type changed; a whole missing element is one `set`, a whole extra one an `unset`.
Equality is JSON equality, so 0 and -0 do not differ. Applying is `set` then
`unset`; a `set` creates the missing objects on its path, and a `set` through a
value that is not an object cannot be applied. An `unset` of something absent changes
nothing, and something is absent too when the path to it passes through a value that
is not an object, so the outcome never depends on which carrier came first. No entry
may name `__proto__` (assigning it replaces a prototype): the diff refuses an
original holding that key, so the write-time check names the element on export
rather than its residue failing on every import.

Residues apply in OFP list order, each carrier's `set`, then its `unset`, then a
validation the caller gives (the load rules, id prefixes, ids not already placed), run
on the elements as they stand after that carrier, and given the elements the carrier
named as they stood before it, so a rule about ids already placed can see what the
carrier overwrote. Several carriers may restore the same thing (a point two walls share
restores its own keys from both), but only with the same value. Two carriers write the
same location when their pointers are equal or one lies inside the other: a whole point
and its `selected` key, or the removal of a point and a write under it. They agree only
if what the outer entry leaves at the inner pointer equals the inner entry's value. The
first carrier in order wins, and one that disagrees with it is not applied at all, so
nothing of an element is half restored. A carrier whose residue is malformed, whose
entries cannot be applied, or whose result the validation refuses is undone whole: the
elements it named are put back as they were, in their places, and what it would have
written binds no later carrier. Each is returned for the report. A generated sibling's
`drop` (a grid's lines) applies only when its own fingerprint matched and its parent's
residue applied; a `drop` with no parent, only when its own residue applied. A parent
whose matched generated sibling has a malformed residue is refused too, so a group such
as a grid and its lines is restored whole or not at all.

The rebuild is copied once; each carrier then copies only the elements its entries name,
so that it can be undone, never the whole drawing. An element a refused carrier removed
and put back would sit at the end of the result, so the order is put right once, after
the last carrier. The rebuild passed in is never changed, and the result shares nothing
with it.

A point id a residue names is claimed by the first wall end the rebuild gives it
to; a later end shares it only within `POINT_ID_DISTANCE` (1e-6 m) of that first
end, and otherwise gets a new point.


## Reading a SimpleDraw file

`src/simpledraw/load.ts` reads a file the way the app loads it, because the
converter must never convert a file SimpleDraw would not load, and its forward
rules must see what the app sees.

- **Parsing.** One leading byte order mark is ignored (RFC 8259 lets a parser do
  so, and some editors write one); a mark anywhere else, or a second one, is not
  JSON and the file is refused.
- **Refusals** are the format's list of load failures: no `data`, a width or
  height at or below 0 or above 5000 (compared as JavaScript converts it to a
  number, since the load tests no type: `"100"` loads, and is kept as the string;
  `null`, `""` and `"abc"` do not), and the per-element ones (a point with no id,
  `x` or `y`, or an id not starting `p-` or `point-`; a line with no id; a door or
  window with no id or `line`; a text with no id, `x`, `y` or `fontSize`, or an id
  not starting `t-`; a legacy ellipse with no id, `x`, `y`, or a radius at or below
  0). Where the format names a number, anything but a JSON number counts as
  missing, and an element array that is not a list, or an element that is not an
  object, is refused too. The same rules check every element an import places
  (`elementRefusal`) and every file it writes (the load check, below).
- **Ids.** The converter also refuses a file it cannot key a residue by: an element
  with no id, an id with a character outside `A–Z a–z 0–9 _ -`, or an id used twice
  anywhere in the file (one id space). The app loads such files; refusing names the
  ids instead of writing an ambiguous residue.
- **Other refusals of files the app loads**, each naming what it refuses:
  - a value the converter cannot carry: a `__proto__` key (no entry can write it
    as a property), a number JSON cannot hold (JSON.parse reads `1e400` as
    Infinity), a key or string that is not well-formed Unicode (the comparison's
    canonical form has none), or a canvas too small for its view to have an area;
  - a value the arithmetic cannot carry: a core number that works out to Infinity
    or NaN, or one too large for the fingerprint to round. On import, a rebuilt
    number that is not finite refuses the file the same way. Each is named as the
    file the converter was given holds it: by the SimpleDraw field on export
    (`angle`, `fontSize`), and by the OFP element and property on import;
  - an element whose `type` is not its array's (a point must be `"point"`), among
    the elements the load keeps. The export classifies an element by its array and
    the import places one by its `type`, so the two must agree.
- **The load view** is a copy with the format's migrations and the load's silent
  repairs applied; the forward rules read it. The **target** is the original less the
  elements, the text attachments, the points of curves and the gaps to an item itself that
  the load removes, and nothing else: it is what an exact round trip gives back, and what
  the residue is taken against.
- **Migrations.** Each step after the file's `formatVersion` runs in order (a circle
  with no `outlinePosition` drawn centred; a line's single older placement copied to the
  per-kind fields where absent, when it is `adjacent` or `edges`, the only two the app
  copies; a plain line hidden on every track gets `measureToLine: false`), then the two
  that run on every load (a truthy `showDimension` set false, overwriting the older
  primary fields with a length at `adjacent`; the old editor flags `selected` and
  `highlighted` removed). A `formatVersion` that is not a non-negative integer (absent,
  `null`, `"3"`, `2.5`, `-1`) is read as 0, and one of 5 or more runs no step; every
  value loads, and the stored one comes back through a header entry. After migrating,
  the view's `formatVersion` is the current one, so loading it again runs nothing.
  "Hidden on every track" is read as every track's length and intervals being `never`,
  by the same field precedence the measurement display uses; the format does not spell
  this out. Version 3 copies the tertiary track's placement to its length only (the
  tertiary track has no intervals).
- **Silent repairs.** Drafts and `delete: true` elements are removed (a draft point a
  committed line uses is kept and no longer a draft); lines whose points are missing go,
  with the doors and windows on them, and a point only they used; curves lose missing
  knots and repeated neighbours, and go with fewer than two; a text attachment whose
  target or any dependency is not an item is removed, and a text attached by a
  `centerOffset` attachment is put at its target's centre plus `params` (an attachment
  of any other kind, or none, is kept and does nothing); door values the app does not
  know are removed and `percentOpen` and `leaves` clamped (leaves only for kinds with a
  stated range); out-of-range 3D values are removed: a height or base that is not a
  number or is over 1000 m, a count outside its range (`boards` on shelves, `drawers` on
  side tables and drawers), and a colour that is neither `#` and 3 to 8 hex digits nor a
  CSS colour name. A gap keyed by the item's own id is removed, as the app's load
  removes it, and not kept for the way back. Gap settings with "malformed keys" are not
  repaired: the format does not say what makes a key malformed.

## The file level

A SimpleDraw file's top-level keys are its header. Core holds only what OFP has a
place for: `metadata.name`, `metadata.description` (omitted when empty),
`displayUnits` (`ft`, which SimpleDraw prints as feet and inches, is OFP's `ftIn`),
and the canvas, as the view `simpledraw.canvas`, which is also the default view.
Its ring is the canvas's corners written as exact halves, never rounded, so the
box's centre is exactly (0, 0).

The **header rebuild** (`src/simpledraw/sections/envelope.ts`) writes a new
drawing's header, as the app saves one, with an empty `description` and
`versionDescription`, and with the name, description, unit and canvas taken from
core. Everything else comes back through the **file residue**, the top-level
`extensions.simpledraw` (`src/simpledraw/file-residue.ts`):

- **Header entries** (`set`, `unset`): the difference between the rebuilt header and the
  original's, where a header is the file less the element arrays that hold elements.
  **The header they are the difference from never changes**: it is the header the
  converter first rebuilt, whose measurement settings are `{ textSize: 0.7,
  minDisplayValue: 0.1, maxContextualItemGap: 2 }`, not a new drawing's as SimpleDraw
  now saves it (`RESIDUE_BASE`). An import starts from it whenever the file came from
  the export, which it knows by a file residue or by an element's residue (one with a
  fingerprint, which every residue the export writes has); a file with neither is a
  drawing made from OFP and gets a new drawing's header. Many real drawings have exactly
  the base's settings, the store's old default, so an export often has no header
  entries; its elements' residues mark it. An export with no residue of either kind
  states its measurement settings as a header entry, so that it carries a file residue.
  They may only touch the **header domain**: any pointer whose first token is not
  `data`; `/data/<k>` for a `k` that is not an element array; and setting an element
  array to `[]`. Never the whole file, `data` itself, or inside an element array:
  elements come back only through residues and `elements`. Each entry must also leave a
  header the app loads. An entry that breaks either rule is ignored and reported, and
  the others still apply.
- **Guards.** An entry on a key the rebuild takes from core (`name`, `description`,
  `units`, `width`, `height`) applies only while that core property is what the
  entry was written against. `guard` holds, under the entry's pointer, the
  fingerprint of that one property, absent counting as a value: the canonical form
  of `{ guard: <key>, value }`, so another tool rounding the canvas ring does not
  break it. A rename or a new description then wins over the residue, and nothing
  else is lost. An entry on such a key without a guard is ignored and reported; one
  whose guard no longer matches is the edit winning, and is noted as such.
- **`elements`**: SimpleDraw elements with no core form, whole. Among them are points
  nothing uses (markers in the editor), lines of no length or of an unknown type with
  the points only they use and the doors and windows on them, doors and windows on plain
  lines, and texts whose `fontSize` is 0 or less (OFP's label size must be above 0).
  Each goes in the array its `type` names if the app would load it and its id is not
  already placed; one that fails either is dropped, and reported as an element
  SimpleDraw could not use. References (a door's `line`, a line's ends, a curve's knots)
  are not resolved on the way in: the app's own load runs on the file, and the entries
  are written as it leaves them. An entry it drops (a line whose point is deleted or not
  there, a door on a draft line, a curve left with one knot, a point only a dropped line
  or curve used) is dropped, and a curve whose knots it changes is written with the
  knots it keeps, each reported. Resolving a line's ends first would hide it from that
  load, which keeps a draft point for a committed line before it drops the line. Drafts
  and deleted entries stay as written, since the app removes them itself. A draft point
  the load keeps for a committed line is written no longer a draft once no committed
  line using it is left, since the next load would otherwise remove it. An entry the
  canvas move would carry beyond the largest number is dropped.
- **`order`**: for each array whose rebuilt order differs from the original's, the
  original's ids. Listed ids go first, in that order; ids not in the array, ids
  listed again, and a key for an array the file does not have are skipped and
  reported, except the ids of entries already reported dropped; the rest follow as
  rebuilt.

A part of the file residue that is not what that part holds (a `set` that is not an
object, say), or that the file residue does not have, is ignored on its own and
reported, as is a guard that is not a string, guards no entry, or guards a key the
rebuild does not take from core. There is no top-level fingerprint: each part
applies on its own evidence, so a file that passed through other tools keeps what
still makes sense.

**What an import does not carry** is reported, each by its JSON pointer: metadata other
than the name, the description and, in a file with a compass, north (a `generator`,
say), a display unit SimpleDraw does not have, every view but the one the import treats
as its canvas (below) and any property of that view but its bounds (its id too, unless
it is `simpledraw.canvas`, the id every export gives the canvas view), a default view
that names no view the file has, other tools' extensions, and top-level keys OFP does
not define. OFP elements no rule takes are reported on a line of their own.

**The canvas on import** comes from the default view when its bounds give a box of some
width and height, else from the `simpledraw.canvas` view when its bounds do: SimpleDraw
opens on its canvas, and a file's default view is what its author meant to open on.
SimpleDraw's own files name the canvas view as the default, so for them the two agree.
When neither view gives a canvas, the `simpledraw.canvas` view, if there is one, is
still the view treated as the canvas: its id and bounds are not reported. The canvas
guard reads the bounds of the view the canvas is taken from, so a default view another
tool changed makes a header entry on the width or height stale. The canvas is the
axis-aligned box of that view's ring, clamped to 5000 m, and everything is moved by
minus the box's centre (an axis within 0.00005 m of zero counts as zero), so a
SimpleDraw file comes back unmoved, and an off-centre canvas another tool wrote keeps
the drawing where it was relative to it. A ring that is not its own box is noted. With
no usable view the canvas is a new drawing's, 10 by 10 m, and nothing moves. The width
and height come back as the difference of two corners. If another tool rounds each
corner half away from zero, they can therefore move by up to 0.0001 m. The 0.00005 m a
round trip promises for a length holds for values the converter writes, not for values
another tool rounds.

**Residue validation.** Every element residue that applies is checked as it
applies: each element it touches must be one the app loads, in the array its
`type` names, under its own id, and the residue may not take an id another element
was placed under (`placementValidator`). A point several walls' rebuilds share is
one claim, held by all of them. A residue that fails is undone whole and reported;
the element is then rebuilt from core.

**The load check** runs on every file the import writes: the app's refusals, and its
silent drops (lines missing a point, with their doors and windows; curves left with
fewer than two points or with knots removed; text attachments that do not resolve;
drafts and deleted elements other than those the app removes from the input's entries as
written). Everything that could cause one was ignored, dropped or repaired on the way
in, so a hit is a converter bug and the import stops rather than write the file. The
app's value clamps are not checked: a round trip must give back a value the original
held, whether or not the app clamps it on load.

## Walls and joins

A SimpleDraw wall is a line whose `lineType` is `externalWall` or `internalWall`.
Its two points' coordinates become the OFP wall's reference line, `outsideWidth`
(left of start to end) its `leftWidth` and `insideWidth` its `rightWidth`, a width
that is not a number of 0 or more being read as 0. The rebuild writes a line as
the wall tools do: external, with a fixed direction, when it is thicker than 0.15 m
in total, internal otherwise; a width of 0 left out; no `displayLayer` unless the
wall's band is above `items`. Each wall's residue names its two points in `ids`, so
the rebuild gives them back, and a point several walls name is one point. A wall
whose ends are at the same place has no core form (OFP requires the ends to
differ): it is kept whole in the file residue's `elements`, with the doors and
windows on it and the points only it uses.

**A wall's colour** reaches the app's shader through a style string, `color: <value>;`, so
it is read as that string is: the text before the first `;`, trimmed, and of an `rgb()` or
`hsl()` form what runs to its first `)`. Text after a `;` has not been traced: holding a
`:`, which would start another property, it is taken as drawing white, and either way the
value is listed. A colour that is not text, and is truthy, stops SimpleDraw's render pass
where its drawing order reads it, so the wall and much after it are not drawn; such a wall
is listed, unless it is in front, where that key is not read. The key is worked out for
every line before it is drawn, whatever its type or width, so a plain line or a hairline
with such a colour is listed on the same line, and so is a curve, which calls the same key
(as far as is known).

**Joins** (`sections/joins.ts`) are worked out from the file as the app loads it.
SimpleDraw stores only shared point ids, and counts every line at a point, plain
lines included, each once (a wall of no length whose ends name one point is one
line there):

- **Two lines share a point.** Two walls make a corner, stated once, on the later
  wall in the file. SimpleDraw mitres each side that has width by extending or
  trimming it to the neighbour's face of the same name. It cuts that end square
  when, on either side, the whole corner offset (the adjustment along the wall and
  the face's width across it, as one vector) is longer than 7.5 times the wider of
  the two faces, or, for a trim only, longer than the wall itself. Each wall's end
  is judged on its own wall. Both ends square: no connection, as OFP draws free
  ends. Head to head or tail to tail (SimpleDraw pairs faces by name, so it draws a
  notch), or only one end square: a corner, and both walls are reported as drawn
  differently. A wall and a line of no length: no connection, and nothing reported,
  since SimpleDraw cuts the wall's end square against a line that runs in no direction
  (one of a type SimpleDraw does not know is reported). A wall and a plain line: no
  connection, each reported where SimpleDraw's cut of it is not square at the point.
- **A cap or arrowhead** on either line's end at a point squares both ends there, so two
  walls get no connection: OFP draws unconnected ends square. A wall end with one is
  square at its own end wherever it lies, as OFP's free end is, and is not reported. A
  wall draws no marker for any ending and reads no ending size, so none is listed.
- **Three or more lines share a point:** no connection; SimpleDraw cuts every end
  square.
- **An end no other line shares** is first mitred, as on a shared point, with the first
  line, in the file's order, that has a start or end strictly within 0.01 m
  (`NEAR_END`): any type or width, its point shared or not; of that line's ends, the
  nearer, and its start on a tie, is the one whose ending is read, which differs from
  the first found only on a line under 0.02 m long. SimpleDraw does this before it looks
  for a T, so the T is then not made. OFP states it as a corner only between two walls
  whose unshared ends are each other's first match, reported as a shared point's corner
  is, and also at any angle but a right one, and at any angle when the two ends are not
  one place (0.0001 m or more apart, OFP's length precision, `CORNER_APART`): SimpleDraw
  mitres each wall from its own point, so its two mitres lie as far apart as the ends
  do, where OFP mitres the faces into one solid corner; closer, the two are not told
  apart. OFP cannot say that one end mitres with a second that mitres with a third, nor
  join a wall to a plain line, so any other match is no connection, and the end is
  reported where SimpleDraw's cut of it is not square. Otherwise the end is a T on the
  nearest wall whose segment's interior it lies within 0.01 m, plus that wall's width on
  the end's side, of, unless the two are parallel. SimpleDraw never extends or trims
  such an end: it turns the end's cut parallel to the other line about the end's own
  point. So against a plain line with width the end is reported only at an angle; at a
  right angle it is square where its point is, as OFP's free end is. On a wall, OFP's T
  trims to the near face, which draws the same outline and measures differently, so the
  wall's dimension is reported.
- **A thick plain line's end no other line shares** follows the same order: mitred with
  the first end within 0.01 m, reported where that is not square; else on a line's body,
  reported at an angle, unless it lies inside a plain line's body, which hides the cut.
  These are `met` in `wallJoins`; the import reports them too, over the drawing as
  rebuilt, unless the residues of all the elements concerned apply.
- **On import, the same search runs over the drawing as rebuilt, in the order its lines
  are written** (OFP's drawing order, then the residue's `order`), **on the coordinates
  written**, after the canvas move has rounded them to 0.0001 m: the first end within
  0.01 m depends on the order, and another tool may list the walls in any; and ends about
  0.01 m apart can be within reach on one side of the rounding and not on the other. A
  dimension too short to show its figure is judged before the move. Two wall ends on
  points of their own that are each other's first are a corner SimpleDraw draws: one the
  file does not state is reported as a corner joined where none is stated, as two ends at
  one place are, unless both walls are SimpleDraw's own, whose export reported it. A T the
  file states is judged with its end cut as SimpleDraw cuts it, against such an end, so a
  T that SimpleDraw replaces with a mitre is reported as drawn unjoined. Nothing is moved
  for either: which ends another tool meant to meet is not known, and listing is the side
  that loses nothing.

On import, exactly two wall ends of one level at the same place (within 1e-6 m) that no
connection names are joined as a stated corner is, and reported: files from other tools
often leave the connection out, and SimpleDraw then cuts a pair that runs head to head
on the wrong diagonal. Left as they are: three or more ends at one place, a pair whose
own residues both apply, parallel walls, an end SimpleDraw joins to a third wall as a T,
and an end a wall's own residue gives a cap or arrowhead, which is not counted among the
ends there either. A separator that shares a wall's id names its own ends by its own
connections, never the wall's. A pair so sharp that SimpleDraw cuts both ends square
shares a point too, with no line, since it is drawn as the file draws it.

The arrangement and the rebuild find walls by id. Where a file uses one id for several
walls, each later one is first given an id of its own in the working copy, so a step
that pairs two walls finds the two it means. References still name the first, and the
report and SimpleDraw's ids still use the id in the file.

On import, ends a corner joins share one point when they are within 1e-6 m. Ends
closer than 0.01 m of a corner whose two walls' residues both apply stay where they are,
each on its own point: SimpleDraw's own corner, which it mitres as it is. An end whose
residue names a point takes it; an end with no name takes the point of a named end it is
joined to, or a new one.

## Plain lines

Any other SimpleDraw line is a plain line, joined at shared points by the same rules as
walls. OFP mitres corners only inside one shape, so `sections/lines.ts` joins plain lines
that share a point with no third line into a **chain**, one `polyline`, or a `polygon`
when it closes on a ring OFP allows. A curve through the point does not count.

- **Where a chain breaks.** At any difference in how the two lines are drawn (width, how
  it is split between the sides, colour, dash, layer), at a cap or arrowhead, and where
  SimpleDraw squares both ends or uneven lines fold straight back, so that one shape would
  draw something else. The mitre SimpleDraw draws where only the style changes is lost,
  and not reported.
- **Loops.** A loop with anything else at one corner is open there: its chain starts and
  ends on one point, whose id its residue then gives twice. A loop that is no ring OFP
  allows, crossing itself or of more points than the import reads in a polygon, is a
  polyline that repeats its first point; OFP then draws two square ends where SimpleDraw
  mitres, and both lines there are reported.
- **Lines left at a point.** Three or more lines at a point are square in both programs. If
  another tool takes some away and two are left, SimpleDraw cuts them by each other. A
  chain's residue names such points at its ends (`crowded`), and the import reports the ends
  cut. Two walls need no such note: our own file states every corner SimpleDraw draws, so
  one it draws and the file does not state is new.
- **Uneven sides.** An OFP stroke is centred on its line, so a chain whose sides differ is
  written along the middle of its body. Every point's stored place is in its residue,
  also of a point a wall or another chain gives back, so that it survives that other
  element's being edited or deleted. A chain with a member that would vanish or turn round
  when moved is written as one shape a line, and reported.
- **Head to head.** A chain runs on through lines that meet head to head: OFP draws the
  corner the drawing means, SimpleDraw a notch. Both lines are reported wherever a face
  ends in another place, which one-sided lines at a right angle do although each of their
  ends is square.
- **Coming back.** Each segment becomes a line that shares its points with the next. The
  residue's `ids` name the lines and then the points, and their number says whether a
  polyline that ends where it starts was closed. In another tool's file it is closed when
  it has three points or more, and points at one place are one.
- **No core form.** A line of no length, and a door or window on a plain line (OFP's
  openings are in walls), are kept whole in the file residue.
- **Colour.** A 2D colour is read as SimpleDraw draws it: a hex with an alpha draws
  white, since its renderer reads only three or six hex digits and starts every 2D
  colour from white. A plain line with width is drawn by the shader that draws a wall's
  body, so its colour is read as a wall's ("Walls and joins"); a hairline's is not. A 3D
  colour drops the alpha.

## Curves

A SimpleDraw curve (`sections/curves.ts`) is a list of points and one `smoothing`. Its
tangents are worked out from them: at each point, along the circle through it and its two
neighbours, as long as that circle's arc over the span needs, scaled by `1 - smoothing`.
OFP states a curve's handles, so the export computes them, a third of each tangent, and
the import drops them: SimpleDraw draws its own curve through the points.

- **Reported** on import where the two curves run more than 1 mm apart, by their place
  and not by how far along the span a sample falls, so that handles along a straight line
  are no difference.
- **`smoothing`** has no place in core. A curve with no handles comes back with 1, which
  is straight; any other with none, the app's own 0.5. A stored one is in the residue.
- **Widths.** A stroke's two sides cannot differ in OFP, nor a curve be moved to its
  middle exactly, so one with uneven sides is written centred, and reported. A curve is
  never drawn narrower than 0.1 mm.
- **Points the load takes out.** A list that names a missing point, or one twice running,
  comes back as SimpleDraw's load leaves it, and is reported.
- **Points at one place** stay points of their own: SimpleDraw's tangents there depend on
  them. A curve all of whose points are at one place is kept whole in the file residue.
- **Box and body.** A label's place and an import's bounds use the curve's own box, from
  each span's turning points; drawing order uses its stroke along straight pieces.

## Doors and windows

A door or window (`sections/openings.ts`) becomes an OFP opening on its wall, at its
position from the wall end its `anchorPoint` names (anything but the start counts as
the end, as in the app), with its width. One kept whole hangs on its line's points, which a
line another tool changed is rebuilt without: the import writes it as it was, and lists it,
rather than move it to a place it would have to guess. Its 3D defaults resolve in the drawing's
context: the units family (`ft` and `in` are imperial: 80 in doors, 32 in sills,
48 in windows) and the 3D style's leaf and frame colours.

- **Doors.** `opening` gives the side the leaf swings into (`swingSide`: inward is right
  of start to end), and `hinge` with `opening` gives the jamb it is hinged on
  (`hingeEnd`: start for left and inward, or right and outward). Each `doorKind` has its
  operation; `opening` and `arch` are doorways, which carry no leaf at all, so every
  leaf key comes back through the residue. `percentOpen` (absent 50) is an open angle of
  1.8 per cent for a swinging door, at most 90 when the leaf is set back, else an open
  fraction. `offset` is the inset from the face the door opens toward, which is exact (a
  barn door ignores it, so core has none). The leaf count is rounded (halves up), then
  clamped to the kind's range (1-2; sliding panels 2-3; bifold 2-8); absent, the kind's
  fewest. A vertical sliding door shows one plain leaf, so core has neither its stored
  `leaves` nor its `glazed`, which come back through the residue.
- **Arches.** The head is the height clamped to 0.1-2.4 m: a semicircle while the
  opening is no wider, else a rise of half the head; at 2.4 m a plain doorway.
- **Windows.** A window is a frame at its `offset` from the reference line, measured
  from the outside (left) face when it is no further out than that face, else from
  the inside (right) face, so the inset is never negative. Its sill is always
  written (OFP's default is 0.9 m, SimpleDraw's 0.8 m). Its panes are those the plan
  draws: `segments` rounded up, at most 1000. One with no panes (0 or fewer, or not
  a number, which the plan draws nothing for) is a doorway with its sill and height.
- **Colours.** A leaf's or frame's resolved colour is written as its finish whenever
  the element or the drawing's 3D style sets one, SimpleDraw's own grey or white
  included. It is left out only when nothing sets it, and an opening with no finish
  is rebuilt with the drawing's default, so it follows the drawing's style.
- **Back.** The rebuild writes what the door and window tools write (`width`, `hinge`,
  `opening`, `offset` for a door; `offset` and `segments` for a window), plus each value
  that is not the drawing's default. Heights within 0.0001 m of the default (and 1e-9 m
  for floating-point error) are left out. A percent open is the shortest decimal that
  gives the angle or fraction back. An offset measured from the other face is what the
  wall's thickness leaves, less the leaf. An offset worked out by subtraction (a
  window's always, a door's from the other face) is likewise the shortest decimal, by
  decimal places, whose inset, at OFP's 0.0001 m, is core's. A doorway with a sill is a
  window with no panes. A door kind SimpleDraw lacks is drawn as the nearest it has (a
  double-acting or revolving door as hinged, a roller door as vertical sliding). A gate
  with no height takes OFP's default for one, the lower of 2.0 m and its wall's height
  (the wall's own, else its level's; a wall that names no level, or one the file lacks,
  is on OFP's first level, the lowest).
- **Listed** as drawn differently: an opening that runs past either end of its wall by
  any amount (the app's test has no allowance), a door whose leaf the app clamps (set
  back further than the wall's thickness less the leaf allows, or, but for a hinged
  door, in a wall thinner than the leaf), an opening whose head is above the wall's 2.4
  m top (a window's sill plus height, a door's or doorway's height), which the app draws
  lowered to it, and an opening shorter than 0.1 m, which the app draws 0.1 m tall; core
  keeps the stored height of both.
- An opening whose head is above the wall's top always carries its fingerprint, the
  one sign a later import has that the head is SimpleDraw's own and not to be
  lowered. An opening's fingerprint also covers its wall's widths, which its rebuild
  reads.
- On import an opening's wall is the first wall with its id, as OFP resolves a
  reference; when that wall is not converted, neither is the opening, even if a later
  wall with the same id is.
- An opening OFP cannot hold (a width of 0 or less, a negative position, a height of
  0 or less, a negative sill) is kept whole in the file residue's `elements`, as one
  on a wall of no length is. One at a negative position, which the app draws neither
  in plan nor as a gap in its wall, is listed under Lost; any other is listed as drawn
  differently.

## Items

A furniture item (`sections/items.ts`) becomes an OFP item at its centre, with its
width and length as OFP's width and depth and its angle as a clockwise rotation.
Its OFP type comes from the type table, and its SimpleDraw type is kept as the
`catalogId`, with `vendor: "simpledraw"`, so the exact type comes back from core;
an item of a type the converter does not know is `other`, named by its type. A
bath sits along a wall, its back at local +x rather than +y, so its width and
depth swap and its rotation is a quarter turn less.

- **3D values** resolve as the app draws them: the item's own, else the drawing's
  3D style (`counterHeight`, `wallCabinetBase`, `wallCabinetHeight`, the colour
  keys), else the app's default for the units family. Types the app draws at a fixed
  height take it whatever they store; a toilet, sofa or armchair has a fixed height
  the format does not state, and a hob or hood reads no height at all, only its
  base, so core has none for them. An extractor hood's underside is drawn no higher
  than 2.3 m.
- **Colour.** `finish.color` is the primary slot's resolved colour (the part a
  person would name: a bed's frame, a wardrobe's carcass, a kitchen unit's door):
  the item's own, else the 3D style's key for that slot where one feeds it
  (`sanitarywareColor`, `cabinetDoorColor`), else the app's default. Furniture wood
  is #D8B589 whatever the style says (`carcassColor` feeds only the kitchen types'
  carcasses), a hob's surface black, an oven's body black, the other appliances'
  white and a hood's slategrey.
- **Kitchen units.** A unit's SimpleDraw height is the top of its worktop slab; an
  OFP unit's excludes the worktop, so core's height is 0.03 m less, and the rebuild
  adds it back as the shortest decimal that gives core's height again. A unit
  always stands on the floor, whatever `base` it stores (the app does not read it),
  and is drawn at least 0.332 m tall.
- `hinge: "right"` on a unit with doors is `mirror: true`, and back.
- **Back.** The rebuild writes what the app's tool places (a wardrobe's two hinged
  doors, an oven's "O"; a table with no chairs, since another tool's chairs are items of
  their own; in an imperial drawing, the imperial door width of a cupboard, sideboard or
  fridge-freezer), plus each 3D value that is not the drawing's: a height or a height
  off the floor more than 0.0001 m from the default (1e-9 m more for floating-point
  error), a primary colour other than the default. An OFP type SimpleDraw lacks a
  counterpart for is drawn as the nearest it has (a desk as a table, a fridge as a
  fridge-freezer with one door).
- **Listed:** tables drawn with chairs, appliance marks, units with door or drawer
  fronts (a kitchen cabinet with no unit type it knows among them, which draws drawers
  whatever its doors), hobs with burners, items of an unknown type, items drawn
  differently (a type the app does not know, an empty one or none, which it draws as a
  magenta cross; a width or length of 0 or less), and 3D detail (a part colour other
  than the primary and the worktop, drawer and shelf counts, and a kitchen unit with no
  worktop written over it).
- **Not listed,** since core holds what the app draws: a stored height on a type the
  app draws at a fixed height (not read), a hood's base above 2.3 m (drawn at 2.3),
  a kitchen unit's base (not read), a unit's height under 0.332 m (drawn at 0.332),
  a unit's height with more than four decimals (core's is rounded), and an item's
  own primary or worktop colour that names the drawing's default.
- An item OFP cannot hold (no type to name it by, no centre, or a width or length
  of 0 or less) is kept whole in the file residue's `elements`.
- On import, an item of a type SimpleDraw has no counterpart for becomes an outline of its
  footprint with a text naming it, and one hosted on a wall loses the link. Both are listed.

## Worktops

SimpleDraw has no worktop element: in 3D every kitchen cabinet and sink gets a
0.03 m slab whose top is the unit's height. OFP keeps worktops apart, and a
worktop's `elevation` is its **top** surface, its underside `elevation` less
`thickness` (default 0.9 and 0.03), resting on units whose height excludes it
(`sections/worktops.ts`).

- **Forward.** Units whose footprints meet, at one top (the unit's height, as it
  stands on the floor) and in one worktop colour, are a run, and each run is one worktop: the
  outline of its footprints taken together, at their top, in their colour, with
  OFP's default thickness, which is SimpleDraw's slab. Its id is the run's first
  unit's in `items`, with `.worktop`. Footprints meet when they are no more than
  0.005 m apart (or overlapping) and alongside each other for more than that, in one
  frame (their rotations a whole number of quarter turns apart, within 0.001°):
  footprints that meet only at a corner make no outline OFP can hold. Units that
  meet are then split by top and by frame, among themselves alone, so a unit
  elsewhere in the drawing never decides it: tops spread no wider than 0.0001 m are
  one top, and frames are one frame when each is within 0.001° of their middle,
  whatever order the units come in. The outline closes gaps and overlaps by moving
  nearly equal edges apart onto the ends of their cluster, a lower edge to the least
  and an upper edge to the greatest. A cluster is never wider than 0.005 m, so units
  that drift a little from one to the next (hand placed, a millimetre at a time) keep
  one worktop and each stays inside it, and no edge moves further than the
  tolerance. Values (edges, tops, frames) are clustered by splitting them, in order,
  at their widest gap until no part is wider than the tolerance, so two values close
  together stay together unless the values round them spread wider with no wider
  gap between.
- **Back.** A worktop is absorbed into the units it is: of the units under its
  outline whose top its underside rests on (within 0.0001 m), the ones that meet one
  another, when they make one run whose outline is the worktop's within 0.005 m:
  every point of each outline's edges within 0.005 m of the other's, worked out
  exactly edge by edge, so its cost does not grow with the worktop's size.
  Each then takes the worktop's colour as its worktop colour, unless that is the
  drawing's default. A worktop that is no run of units makes nothing, and is listed.
- Every worktop the forward rule writes must be one the backward rule absorbs into
  exactly its own run, with every unit in the drawing in play: a run whose worktop
  would not be (its units make no single outline, or lie under another run's) gets
  one worktop per unit, and a unit whose own would not be gets none.
- A unit's fingerprint covers the worktop that rests on it (the first whose
  underside is on the unit's top and whose outline holds its footprint), so not the
  worktop of a lower unit it stands inside: another tool recolouring or reshaping its
  own worktop is an edit to the unit, so the unit's residue does not restore the old
  colour over it.
- A unit no worktop is written over still gets SimpleDraw's slab in 3D, which core
  does not hold, so it is listed under 3D detail.
- A worktop makes no SimpleDraw element, so it carries no residue: what it does not
  give back, its units carry.

## Staircases

A SimpleDraw staircase is one straight part: `treads` boxes of rise `height /
treads` and going `length / treads`, the top one level with the floor above, inside
the footprint. OFP holds exactly that as a flight of `treads` risers over all but
the last going, then a straight landing one going long (`sections/stairs.ts`).

- **Forward.** A part's direction is its angle in OFP's terms at 0.001°, and its start
  the centre of its bottom edge, worked out from that direction, so a stair turned by
  180° starts where it should, exactly. Its rise is its height (2.4 m, or 96 in, when it
  stores none; a negative height is drawn flat, as 0); a part with no height is a
  landing, written with no rise. A part with one riser and some height would need a
  flight of length 0, which OFP refuses, so it is a landing too, a staircase of its own,
  never merged, and listed as drawn differently. The tread count is rounded (halves up)
  and clamped as the plan draws it (1 to 1000; 12 when absent; 1, the box with no tread
  lines, when it is not a number); the stored count comes back through the residue, and
  a count that differs is listed. A staircase's only colour is its treads' (#D8B589 when
  it sets none, which the rebuild then leaves out); the app draws no other slot, so
  another is not read.
- **Runs.** Parts chain into one staircase when the next one's base is the last one's
  top (within 1e-9 m), its tread colour is the same (no colour being #D8B589), its
  risers, if it has any, are within 1e-9 m of every other part's in the run, and it
  starts where the last one ends. A part with risers runs straight on when every corner
  of its footprint, as SimpleDraw draws it from the stored angle, is within 0.01 m of
  the same corner of the footprint the run gives it: starting on the last top edge's
  centre, the run's way, as wide and long as the part. So a turned part, however narrow,
  is a staircase of its own direction, not one the run would draw straight on. A landing
  part is read by its footprint alone, never its stored angle: when it is a 90° turn's
  outline from the edge it is entered by (every corner within 0.01 m) and a part that
  may join the run starts on one of the outline's two exit edges, it is a left or a
  right turn; when it is the outline and none does, a straight landing as wide as the
  entry edge; otherwise, when its footprint is a rectangle centred on the last top edge,
  the run's way, a straight landing as long as its extent along the run and as wide as
  its extent across. Runs start from the part with the smallest id that no other part
  could be followed by; where every part could be (landings that abut, which could
  follow each other either way), from the part with the smallest id that no other part's
  run would take next. So where two runs could take one part (two flights arriving at
  one landing), ids decide which does, not the order parts are stored in. Whether a part
  could follow another is tested within twice the chaining tolerance: a run places a
  part after a flat part on the edge the run gives it, not on the flat part's own, and
  each is within the tolerance of that edge. Each run takes the first part, in `items`
  order, that chains, and the staircases come out in the order their first parts are
  stored. The staircase takes the first part's id; its residue's `ids` name the others,
  in order, and its entries give back what the run's segments do not place exactly: a
  later part's position, angle or size within the chaining tolerance, and its height or
  base within what sharing the rise equally can move it, which is the run's own: 1e-9 m
  for each of its risers, 1e-9 m for each part and once more, and the same again for the
  staircase whose landing it starts on.
- **Starting on a landing.** A part that does not join a run, but whose base is
  another part's top and whose bottom edge lies on that part's top landing (within
  0.01 m), is a staircase of its own starting `from` that landing, unless that
  would make the starts a loop; runs are taken in the order ids give them, so ids,
  not storage order, decide which of a loop does not. Its fingerprint reads the
  staircase it starts on.
- **Back.** Each segment gives a part: a flight and a straight landing one going after
  it (within 0.001 m) one part, its length the decimal whose two segments the export
  writes are those exactly; a straight landing a flat part; a 90° turn a flat part on
  the turn's outline, facing the way it is entered, its width the entry edge's and its
  length the turn's width; a turn that is the first segment is entered from an edge as
  wide as the turn. A turn of another angle is a flat part on the rectangle round its
  outline, along the way it is entered; a winder a part of its risers on the same
  rectangle. A flight of one riser gives no part, but the heights climb through it; the
  first segment that makes a part takes the staircase's id. Each is reported by its own
  line. The rise is shared equally over the risers, and each part's height and base are
  cleaned of the arithmetic's last digits. The first part takes the staircase's id, the
  later ones the residue's names, or new ids hashed from `<id>#2`, `<id>#3`, …; a name
  another element holds (a part an earlier staircase's residue names, a point, any other
  element's id) is set aside, with the residue's entries on it, and reported, and the
  part takes a new id. A flight of more than 1000 risers keeps its count, which the plan
  draws as 1000, and is reported.
- **A text attached to a staircase** has no core attachment, since OFP gives a
  staircase no centre: it is written where it is drawn, and its attachment comes
  back through its residue. Its fingerprint reads the staircase whose id, or whose
  residue's `ids`, names the part it is attached to (of several, the smallest id),
  keyed by that staircase's id, so a staircase moved or deleted by another tool
  leaves the text unattached where the label stands.

## Texts

A text with neither an `attachment` nor a `reference` becomes a label at its `x`, `y`,
with its `content`, its colour as the label's fill and its angle as the rotation. The
label's `size` is the em height SimpleDraw draws, which depends on the longest line `L`
(UTF-16 code units, at least 1): `fontSize × (42 / 23.583984375) × 1.6L / (1.6L + 0.5)`,
written unrounded. Back, `fontSize` is the shortest decimal whose drawn size, by the
same floating-point expression, is exactly the label's size, so a text another tool
retypes keeps its drawn size. A rotation comes back reduced to one turn in degrees,
which is exact, as an angle in (−π, π]; one larger than `MAX_ROTATION` is read as 0 and
reported, as an item's, an image's or an ellipse's is. A text whose `fontSize` is 0 or
less, which the app loads, has no label: it is kept whole in the file residue's
`elements`, and listed as kept but not shown by other tools.

**Tokens.** A text with a `reference` shows its element's sizes in place of its
tokens, and OFP labels are literal, so the label's text is the content as
SimpleDraw shows it now, in the drawing's units, and `L` is counted on that. The
template and the reference come back through the residue, which applies while the
label is unchanged: another tool that resizes the item gets the tokens refilled by
SimpleDraw, and one that retypes the label keeps its own text, with no tokens.
They come back only where SimpleDraw would then show exactly the tokens as typed
that the label does, no more and no fewer. Otherwise the text keeps the label's
text, with no reference, so SimpleDraw shows what the label showed, and the report
lists it as a label whose sizes are now fixed text. Every token value is
rounded by one function, `tokenRound`, SimpleDraw's `Math.round` to a fixed step
(half-way values towards +infinity, never -0), and printed with no trailing zeros:
metres to the millimetre, centimetres to 0.1, millimetres whole, inches to 0.01,
and feet and inches with the inches to 0.001. A reference to a wall, a point or
nothing shows the tokens as typed, with escapes still processed; the load removes
a reference to a text, or one that is not a string, so that text shows exactly as
typed. A shape's area, perimeter and sides are worked out from its sizes, as SimpleDraw
does: an area in the largest unit of the drawing's family in which it is at least 0.1
(metric) or 1 (imperial); a rounded rectangle's corners taken off; a grid's plain box; a
whole ellipse's perimeter by Ramanujan's second approximation, and an arc's by Simpson's
rule in 1,024 steps; an unfilled arc has no area and its perimeter is the arc alone, a
filled one is the segment its chord closes, and start and end the same show both as typed.
An area has a space before its unit in both families, and its decimals are chosen after
rounding at the precision each would print, so 9.996 m² is `10.0 m²`. An ellipse's sweep
for its tokens is the stored end less the start. A whole number of turns, from any start,
is the whole ellipse. Otherwise the arc swept is that sweep's size, capped at one turn,
walked from the start the way the angles go, and its figures are positive. So a sweep
past a turn that is not a whole number of turns is a partial ellipse of one turn: SimpleDraw
draws the whole ellipse, but its tokens go down the arc's path, so unfilled it shows no
area, and its perimeter is the arc by Simpson's rule with a chord of 0. None of these
texts is listed.

**Attachments.** A text with a `centerOffset` attachment to an item with a core form is
a label attached to that item, its `params` as the offset: an OFP item's centre is its
position, as SimpleDraw's is. A shape's is the middle of its box, which for an arc or a
leaning trapezoid is not the item's, so the offset takes up the difference
(`centreOff`). The label has no position; where it is drawn goes in `derived.position`.
The text's own `x`, `y` are a copy the load rewrites, so a stale copy is given back by
the residue and not listed. Back, an attached label is placed at its item's position
plus the offset, never at `derived.position`, which the fingerprint does not cover and
another tool may have recomputed. The label's fingerprint does not cover the item's
position: SimpleDraw places the text from the item whatever it stores, so nothing in the
label's residue depends on where the item is, and a label whose item another tool moved
keeps its residue and its template. A text attached to anything without a core
attachment (an item with no core form, `params` that are not numbers) is placed where it
is drawn, with its attachment in the residue, and goes to the catch-all; one whose
attachment is of another kind, or none, which the app keeps but does not read, is placed
at its stored position and not listed.

On import, a label attached to an element that becomes a SimpleDraw item stays attached to
it. A label on anything else is placed where OFP puts it, and loses the attachment, which is
listed; one on a staircase is attached to the staircase's first part. One with no place to
be put is dropped and listed.

## Shapes

SimpleDraw's rectangles, ellipses, grids and trapezoids (`sections/shapes.ts`) are items
with a box and an outline drawn inside their edge, or for an ellipse where it says. An OFP
stroke is centred on its line, so the export moves the edge in by half the line's width,
and the import moves it out again. The residue holds what the corners, rounded, do not
give back.

- **Back to a shape.** An OFP polygon is tried as a rectangle, a rounded rectangle, a
  triangle and a shape with two parallel sides, each corner within `SHAPE_FIT` of that
  shape's: a millimetre, so that files other tools round to the millimetre keep their
  shapes and fills. Any other comes back as plain lines, without its fill. So does a
  polygon whose residue names lines: that is a closed chain, whatever its outline. An
  area goes the same way, and its name becomes a text at the centre of its box or, where
  that is outside it or in a hole, in the middle of its widest stretch at that height,
  where svg-renderer draws it.
- **A very sharp corner.** Moving a side out by half the line's width moves a corner by
  that over the sine of half the corner, so the box of a thin triangle or a sliver
  reaches far past it. Whether SimpleDraw's outline reaches that corner of its box, or
  is cut off near the shape as a canvas's mitre limit cuts a stroke, is not known. So a
  shape another tool wrote that comes back with a corner sharper than that limit lets a
  stroke reach (`MITRE_LIMIT`, `sections/shapes.ts`) is listed. SimpleDraw's own such
  shape carries its fingerprint even where its rebuild is exact, so that read back it is
  SimpleDraw's and not listed.
- **Siblings.** A grid's inner lines and an arc's fill, which OFP does not draw on an arc,
  are shapes of their own, `<id>.c1`, `<id>.r1`, `<id>.fill`. Their residue is `drop`. The
  shape's fingerprint reads them all, and it applies only where each is there with its own
  as it was written, so a group is restored whole or not at all: nothing is drawn twice,
  and an edit to one line is never undone. The ids are worked out from the shape the
  residue gives back, so nothing lists them.
- **An ellipse's outline** in SimpleDraw is a band of even width, whose middle is not an
  ellipse unless it is a circle. Core's stroke stands for it up to 1 mm off; beyond
  that, the shape is listed as other detail. The distance between the two is worked out
  at each whole degree by halving towards a root, not searched for, so an oval costs
  about what a circle does. An arc's angles are the ellipse's own parameter in both, so
  an arc of an ellipse that is not a circle is the same arc, and is not listed.
- **A grid's inner lines** take their own width only while `differentInnerLines` is on, and
  the outline's where that width is absent or not a number. A width of 0 or less draws
  none, in SimpleDraw as in OFP.
- **No core form.** An outline as wide as its shape, a width or form that cannot be read,
  or a ring OFP does not allow: the shape is kept whole in the file residue.
- **Listed directly.** A value the shape leaves out can leave nothing in its residue either
  (a grid's `columns`), so the forward rule puts such a shape under other detail itself.

## Compasses, scale bars and electrical symbols

`sections/annotations.ts` and `sections/electrical.ts`.

- **North.** OFP has one north, in `metadata.northAngle`, and turns every compass by it. It
  is the first compass's where all of them agree within `COMPASS_AGREEMENT`, round the
  circle; otherwise none is stated and every compass is listed. A compass's fingerprint
  reads it, so north turned by another tool turns SimpleDraw's compasses too.
- **Scale bars.** SimpleDraw works the blocks out from the length in the drawing's units.
  Core's `divisions` is their number where the last is whole. Lengths are compared to a
  part in 1e9, since 7 ft is just under 7 in binary. Every scale bar is listed: OFP says
  nothing of its ticks, labels or thickness.
- **Symbols** have no OFP type. Each is an `other` item named as SimpleDraw's palette names
  it, and comes back by its catalogue id. The palette's name is not taken for a name of its
  own. They have no 3D, so neither direction carries a height or a colour.

## Dimensions

SimpleDraw stores no dimensions, only display settings: three tracks to a line,
each of which may show its length. A wall's track that shows its length in an export
becomes one OFP dimension `of` the wall, id `<line id>.primary`, `.secondary` or
`.tertiary` (`sections/dimensions.ts`); a plain line's, a dimension between two points.

- **Which face.** The primary track is on the zero-width side, or the right
  (inside) face when both widths are non-zero; the secondary is the other face; the
  tertiary is the centre line, written as the reference line with its offset moved
  by the distance between them. With only an inside width, the zero-width side is
  the outside, the external face. Which fields decide a track follows the format:
  the current fields when either is present, else the older field, which the load
  overwrites with a length shown adjacent wherever `showDimension` is truthy.
- **Where.** The offset is the track's, or the drawing's `measurementOffset` (for the
  centre line, 0), positive on the left. `derived.from` and `derived.to` are the
  measured face's ends as OFP joins the walls (`sections/faces.ts`), so a reader that
  cannot join faces still places it. At a corner a face meets the other wall's face on
  the same side of the corner: the face of the same name when one wall runs into the
  other, of the other name when they run head to head or tail to tail. SimpleDraw pairs
  faces by name there and draws a notch, so its length can differ.
- **Residue.** The dimension's residue carries its track's length fields, and the
  wall's does not: when another tool deletes the dimension, the fields go with it and
  the track falls back to contextual.
- **At a T** SimpleDraw's track runs to the wall's own end, never to the host's face,
  where OFP's joined face stops, so such a dimension always differs where the end is not
  on that face, and is listed. A dimension another tool adds on a track whose fields the
  wall's residue holds wins, and those entries are reported as ignored.
- **Listed** under "dimensions": an off-centre tertiary track, a span (the measured
  face's or the line's, end to end) no longer than the track's minimum display value
  (its own unless `"default"` or 0, else the drawing's unless 0, else 0.1 m), and a wall
  whose end is a T, a corner of ends that share no point, a corner SimpleDraw cuts
  square at that end, a head to head or tail to tail corner, or any other end reported
  under "wall corners", where SimpleDraw may measure to another place. Also a length
  placed `edges`, `adjacent + edges` or `edges only`, the only values that move it:
  SimpleDraw draws it on a rail at the edge of the export frame, and the export keeps
  the track's offset. Any other value reads as `adjacent`. The older placement field
  counts only through the version 3 step; a later file's is ignored.
- **A plain line's** measures the line's own faces as SimpleDraw joins them, whatever
  chain the line is in: mitred with the one other line at a point, of any kind or
  colour, else square. OFP cannot say which line it measures, so from core alone it is a
  thin line showing its length. SimpleDraw's own carries `drop`, which discards that
  line, and the track's fields for the original one. Its fingerprint reads the
  fingerprint of the shape the line is in, so that many dimensions of one long chain
  cost no more than its length. It reads the shape because a chain's later lines have
  their ids only in that shape's residue: any edit to the shape leaves the dimension
  where it was drawn, reported, and never on a line that may not be the one it measured.
- **A separator's** first sets the primary track of the separator's own dashed line,
  whatever edge it names, as a dimension between two points sets its line's: every line has
  the tracks, and a line of no width has its primary on its right. A second line over the
  separator would be a solid front stroke hiding the dashes. A later dimension of the same
  separator is a thin line from its start to its end, showing its length.
- **Figures OFP has no form for**: intervals, and an item's own sizes and gaps shown in an
  export, are listed under "measurement figures". A gap counts only where its key names a
  line or item of the file that SimpleDraw measures to: not a line other than a wall whose
  `measureToLine` is `false` as loaded, after the migrations, since the app's gap search skips
  it (walls ignore the field), and only an entry the app's load keeps: a key starting `l-`,
  `i-`, `line-` or `point-`, and a value of only a visibility it knows, offsets that are
  numbers, and faces. A compass, scale bar or symbol has no measurements.
- **Too short.** The import reports a dimension no longer than the drawing's minimum,
  whose figure SimpleDraw hides: 0.05 m in the new drawing it writes, whose measurement
  settings are those SimpleDraw saves for a new blank drawing. A drawing with none, or
  with falsy ones, gets the load's 0.05 m too. The export gives such a dimension a
  fingerprint even with nothing else to carry, so that its own file does not report it.

## Images

`sections/images.ts`. A SimpleDraw file names a picture by its id in SimpleDraw's image
store and never holds it.

- **Where the picture is.** A caller can give the export each picture by its id. One that is
  a PNG, JPEG or WebP by its first bytes goes in the package as `assets/<id>.<type>`, if the
  id has the store's form (a lower-case version 4 UUID), since only then does the import read
  the name as an id. Every other image links to the store, and is listed. The import takes
  back only those two forms; the id's form decides, not where the file came from.
- **Evidence.** An image in a package carries its fingerprint and `picture`, the SHA-256 of
  its file. An `assets/` image without a fingerprint that matches, or whose file in the
  package has another hash or could not be read, is reported as one SimpleDraw's store may
  not have. With no file to compare, the fingerprint decides.
- **What is drawn.** Core holds the rectangle the picture is drawn in. The frame, the fit and
  the ratio are the residue's. OFP cannot crop, or fade.
- **A label on an image** reads nothing of it but that it is there, as for an item.
- **Limits.** What the export packs is within what the renderer and this converter read: a
  picture too many, or too large, links instead.
- An image that names no picture, or has no size, is kept whole.

## Drawing order

SimpleDraw draws by layer: back lines (narrower, then darker, then by hue, in
front), then items, stairs and texts as one layer (smaller `width + length` in
front), then doors and windows, then front lines (narrower in front, with no colour
ordering). OFP draws by band, `order`, larger area first, then id. `stacking.ts`
works out both for every two elements whose drawn outlines share more than
`OVERLAP_AREA`: walls as joined, footprints, an opening's hole and its leaves'
swings, a text's drawn box, the stroke of a curve, a chain of plain lines or a shape with
no fill, the whole of a filled shape. A wall with a width is cut at its doors and windows,
so an opening never overlaps its own wall. A wall of no width is a hairline, the
nearest line in its layer, and overlaps an outline it runs inside.

- **Groups.** Overlapping elements chain into groups. A group in which any pair
  disagrees has every element corrected, never just the pair, since lifting one
  element can put it over a third that SimpleDraw draws above it.
- **One predicate.** A pair disagrees when its two orders differ, except two lines of
  one layer and one resolved colour, which draw the same pixels either way, and two
  doors or windows, which SimpleDraw gives no order among. The export's groups and the
  import's report use the same function, so a file the converter wrote reports nothing.
- **Colours.** SimpleDraw ranks colours from a hex of three or six digits only: a colour
  name ranks as black with no hue, though it draws in its colour, and so does a hex with
  an alpha, though it draws white. A wall colour that names nothing ranks as black too,
  but draws white, so its core stroke is white. Whether two lines are of one colour is
  judged on the colour each is drawn in, read as the export writes it: a plain line with
  width is drawn by a wall's shader, so its colour is read as a wall's (`rgb(255,0,0)` and
  `" red"` are red), not as a hairline's.
- **Exact ties** go to the later element, as the rebuild already assumes, except
  that a text tied with an item, or so little larger that SimpleDraw's depths differ by
  less than the fill lies behind the item, is in front of the item's fill. The same holds
  for any item, compass, scale bar, staircase part or image against a filled shape. Such an
  item then lies between the shape's fill and its outline, which no order can say: where
  the outline crosses it, the pair is listed as a staircase split by an element is.
- **A ranking that goes round.** Because an item meets a filled shape's fill and an
  unfilled shape's outline, SimpleDraw's ranking of three elements can go round: an item
  in front of a filled shape a little smaller, which ties with an unfilled one and, being
  later, is in front of it, which is smaller than the item and so in front of it. A sort by
  that ranking alone then depends on how the group happens to be made up, and can put two
  elements that overlap in the wrong order. So a group is ordered by its overlapping pairs
  first, each as SimpleDraw draws it, and the sort only decides among elements those pairs
  leave free; where the pairs themselves go round, the first left in the sort's order is
  taken, and what is still drawn otherwise is listed. A grid's lines are compared at the
  grid's size and place, but not with its fill, so they can be in such a round. The import's
  report ranks them the same way, as elements of their own, so that it names what the
  export listed; otherwise the export would refuse its own file.
- **Plain lines.** Back ones go to the walls' band in a corrected group; front ones stay
  in `shapes`, above the items and below the figures of dimensions, except beside a front
  wall, which only `front` puts over the items.
- **Background images** are behind everything in SimpleDraw and in OFP's lowest band, so one
  is compared only with other elements of that band. Otherwise a traced plan would join all
  that is drawn on it into one group.
- **Grids and filled arcs.** SimpleDraw draws each as one item, so its lines and its fill
  are ranked at its size and place, and among themselves back to front. A filled arc's size
  is scaled by its sweep.
- **Outlines over fills.** A fill lies just behind its own outline, so a shape's outline
  shows through the fill of one of nearly its size in front of it. OFP draws each shape
  whole: the shape behind is listed, and both carry a fingerprint, so that the import of
  the file as written does not report them.
- **Staircases.** SimpleDraw ranks each part of a staircase as an item of its own;
  OFP has one `order` for the staircase. A staircase is compared with another
  element by the parts that overlap it, and ranked in its group so that each
  overlapping pair is drawn as SimpleDraw draws it. Where its parts fall on both
  sides of an element, no `order` holds both: the export lists the staircase and the
  element, and its write-time check expects the import to report exactly those.
- **Cost.** Each outline's box is worked out once, and only pairs whose boxes meet,
  found by sweeping the boxes from left to right, are clipped. A rectangle is
  clipped as one convex piece. The export's own rebuild does not compare orders;
  its forward rules and its write-time check do. Elements that all overlap one another
  still cost the square of their number: 400 shapes in one pile take tens of seconds to
  export. Drawings at the element limit whose elements are spread out do not.

## Ids for what an import rebuilds

An element whose residue applies keeps its own id and the names its residue gives.
Any other element keeps its OFP id when that has SimpleDraw's form for its kind
(`l-`, `t-` and so on, then 10 characters from `A–Z a–z 0–9 _ -`) and nothing with a
stronger claim holds it; otherwise its id is the prefix and the first 10 characters
of the base64url SHA-256 of a name: the OFP id, or for a point the smallest
`<wall id>:<end>` among the ends it joins, with `#2`, `#3` … added on a clash. Claims
are taken in order: ids that residues which apply give back, then OFP ids with
SimpleDraw's form, then the file residue's elements' ids. So that the converter's
own files keep every id SimpleDraw loads, the export writes a residue for an element
whose id lacks the form even when its rebuild is exact: its fingerprint alone.

## The write-time check

The export never trusts its own residue: once the OFP file is serialised, it reads those
bytes back through the real import and compares the result with the target (the original
less what the load removes) as RFC 8785 text. Any difference stops the export with an
error naming the first differing JSON pointer (objects walked in RFC 8785 key order),
and nothing is returned, so nothing can be written. The file must also pass OFP's own
checks, and the import must note nothing: anything it ignored, dropped, repaired, did
not convert, did not carry or moved is content the file holds that SimpleDraw would not
get back, even when what it rebuilt still equals the original. The export's own rebuild,
which finds the residue, is held to the same, except for drawing order: its arrays are
not yet in the order `order` will give them, and exact ties in drawing order go by that
order. The export returns the SHA-256 of the bytes the check read, so a test can show
the check ran on exactly the bytes written. Tests make it fail on purpose through an
internal option that changes the finished document before it is serialised.

The residue is found the same way: the export runs the import's rebuild on the core
it has written, and stores what that rebuild does not give back. So the residue is
taken against exactly what an import of an unchanged file makes. The rebuild takes
OFP's lists in OFP's own order for finding the first of two ids, never the order of
the file's keys, so an unchanged file rebuilds its arrays in one order however
another tool has ordered its keys.

OFP output is written with two-space indentation, a final newline, and every
object's keys in the order the pinned schema lists them (`src/ofp/key-order.ts`).
SimpleDraw output is written as the app writes it: two-space indentation and no
final newline.

## The loss report

Every conversion writes a plain-text report beside its output, even when there is
nothing to report, so a missing report means the conversion did not run. It opens with
the input's and output's base names and the revision of the SimpleDraw ↔ OFP mapping the
converter implements; an import whose canvas came from a view names that view next. Then
the sections, always all of them, an empty one saying "Nothing.": for an export "Lost"
and "Kept in the file, but other tools won't show"; for an import "Repaired", "Lost" and
"Changed to fit SimpleDraw". A refused conversion's report has one section, "Refused",
saying why in the converter's own words: never an error's message from elsewhere, such
as the runtime's JSON parser, which quotes the input and words it by version. Each line
is a count and a wording, singular or plural by the count, with the ids it counts
indented beneath, or a line about the file as a whole. An element with no usable id
(none, not a string, or empty) is named `<list>[<index>]`. An export report puts five
ids on a line; an import report puts one, because an OFP id may hold a space before it
is repaired.

**Id order** is the fixed order of the source format's lists, then position within a
list: SimpleDraw's order of `data`'s arrays (points, lines, curves, lineItems, items,
texts, ellipses) on export, and OFP's order for keeping the first of two equal ids
(views, levels, walls, … scaleBars, with `worktops`, which that list leaves out, after
`items`) on import. Never the order of the file's keys: JSON gives that no meaning. A
duplicate id is two elements, listed twice. An id a note names with its element's place
sorts by that place; one a note names alone sorts by the first element holding it; one
no list holds (a SimpleDraw id from the extension) keeps the order it was met in, ahead
of the rest. Names that are not elements' ids (the lists written as something other than
a list, and the keys a line names in brackets) are in Unicode code point order; the
drawing properties another tool changed are named in a fixed order (name, description,
units, canvas).

**Escaping.** Every value printed from a file (a name, an id, a key, a version) is
written with each backslash doubled and each character that could break a line, or
look like one, written as JSON writes it (`\n`, `\u2028`; half a surrogate pair
too). A value can therefore never start a line or a section. The report object the
API returns holds the values as found; only its text is escaped, and the message of
the error a refused export throws, which can quote the same values.

The code is in `src/simpledraw/report/`. `format.ts` writes the text. The kinds are
data: `kinds-export.ts` and `kinds-import.ts` hold each kind's wording, in the order
the report lists them. `build.ts` decides what goes on each line.

**Export: the cross-check.** The "Kept" kinds are tests the forward rules run on the
original elements, each giving the ids it counts. Independently, every residue entry
(each header entry, each element of the file residue's `elements`, each entry of an
element's residue) is looked up in `declarations.ts`. Each row there is a matcher and a
condition, both code, declaring a kind or "not listed" with a reason. A row matches only
the element types and keys the mapping names for it, so a key on another type (`rings`
on an oven) is not declared. A row that holds and names a kind claims the entry: it is
excused only when every kind so named counted its element, and no "not listed" row can
excuse it instead. An entry no kind's row claims is excused when a row that holds says
"not listed". Anything else puts its element under the catch-all, "other SimpleDraw-only
detail", which the expected reports require to be empty for every sample. So a key no
row declares, or one declared under a kind that did not count it, cannot pass silently.
A "rounding" row holds only within half of core's last place (an item's angle in radians
modulo a full turn; an arc's angles in degrees modulo a full turn, both ends by the same
number of turns, since their difference is the sweep); a "same value" row only when the
value SimpleDraw draws from the stored form equals the one it draws from the rebuild's,
colours compared as the colour they name (a CSS name as its hex value, `#rgb` as
`#rrggbb`; an alpha byte kept, so never equal to a colour without one); a "same
encoding" row on its matcher and the condition the mapping states (a point that only an
offset plain line ends; a plain line the rebuild reversed; content with live tokens),
its claim checked by the drawn-geometry oracle in the tests. Each row lists the kinds it
may name, and a verdict naming any other is a converter bug. The header stands as one
element, `(header)`, for the two kinds that can count it: a stored floor colour (3D
detail), and an undeclared header entry (the catch-all). The declarations are an
internal option of the export, so a test can withdraw a row and see the catch-all fill.

**Import.** Each thing the import notes maps to one kind: the version, the canvas and
the move; content SimpleDraw has no place for (other views, metadata, other tools'
extensions, properties OFP does not define); guarded header entries whose core
property another tool changed; entries of the converter's own extension it could not
use; residues not applied; and an element no rule takes ("What no rule takes",
below). A default view has no line of its own: it gives the canvas, or it is lost
with the other views.

**Too large a file is refused.** A file holding more than 50,000 elements (the
entries of a SimpleDraw drawing's `data` lists, or of an OFP file's top-level
lists) is refused in either direction as soon as the file is parsed, with a report
saying how many it holds (`src/simpledraw/limits.ts`). The converter's work grows
faster than the number of elements, and well past the limit it runs out of memory
rather than finishing. Likewise an OFP file with a polygon of more than 5,000 points
(a ring's points, its holes counted with it) is refused, naming the element: OFP's
own check that a ring does not cross itself compares every edge with every other, so
its time grows with the square of the points, and the converter runs that check
rather than its own.

**Too large a value is refused.** A number larger than 1e150 (`MAX_MAGNITUDE`,
`limits.ts`) refuses the file, naming the element and property: the arithmetic of
joins, outlines, level offsets and the move onto SimpleDraw's canvas multiplies two such
numbers, and past that it overflows. The import checks, as repaired, each element, each
level and the view the canvas comes from, in the properties OFP defines for them; a
property OFP does not define is ignored, as OFP says a reader must, and so is a view the
import does not read. The export checks each element it writes, since what it writes must
import, and refuses a plain line so wide that offsetting it by its width rounds its points
together, which the import would drop as a line of no length. What it keeps
whole in its extension is not checked. Angles are exempt, since both reduce them to a
turn. Below the limit a value far off converts, and the report lists it as beyond the
canvas, measured on SimpleDraw's largest canvas whether the canvas comes from a view or from
the content; it can lose precision. A wall or separator that a level's offset or the canvas's
move, rounded to 0.0001 m, leaves with its ends at one point is written so and listed as
drawn with no length. So is a shape, area or floor opening, a curve included, whose points
they leave all at one place; one left with only some of its points together is listed as
drawn with a side or part of no length. An export's own file read back may say an element
lies beyond the canvas, since the drawing had it there too: the write-time check does not
count that line as something noted.

**Nothing found goes unreported.** A note the import report has no line for, a counted
export kind or a declared kind the report does not have, stops the conversion as a
converter bug, with a "Refused" report naming it: an import returns `ok: false`, an
export throws `ConversionRefused`. Within a section, the lines about the file lead, then
the element kinds in the order of the format's topics, then what OFP holds that
SimpleDraw has nowhere to put, then what SimpleDraw's own extension could not give back.

The public API (`src/index.ts`) returns each report with its conversion; with no
source name given, the input is called "input". An import's output is the input's
name without `.json` and `.ofp`, plus `.json`, or `<name>.simpledraw.json` where that
would be the input's own name. Every export refusal, including a failed write-time
check, throws `ConversionRefused` with its report (`toOfpWithReport` in `export.ts`,
which a test can drive with a fault).

## The command line

`src/cli/` wraps the public API and adds nothing to a conversion. `inputs.ts` reads the
arguments and the input and recognises its format by content (`openfloorplan` present:
OFP; an object with `data`: SimpleDraw), never by name, except that a `.zip` name or a
zip archive's first bytes makes it a zip (below). An input neither format is refused
with no report, since there is no conversion to report on; with `--from` it is converted
as that format, and gets a report. `outputs.ts` names the output and its report, and
checks before converting that neither is the input, by the file's identity (device and
file number) where it exists, so a link to the input or another name for it is caught,
and that neither exists (unless `--force`, which still refuses a folder or a file it
cannot write). An output's name must say what it holds: a package's ends `.zip`, and an
OFP or SimpleDraw file's does not, or nothing is written. An `--out` whose name ends in
a dot or a space is refused too (`.` and `..` aside): Windows drops such an ending, so
what was written under it could not be opened or removed by name with Windows' own
tools. With `--images`, whether the output is a package is known only once the drawing
is converted, so only the report is checked before it, and only the file written after:
an OFP file of the drawing does not stop its package being written, nor the package the
OFP file. It writes each file under a temporary name beside it and then puts it in
place: without `--force` by a link, which fails if a file has appeared meanwhile; with
it, each file there before is moved aside and removed only once both new files are in
place. If any step fails, every file there before is put back, and nothing the run wrote
is left: the converter never destroys a file it found. A temporary name holds the
process id and random bytes, and a name already taken (a file an interrupted run left)
is passed over, never replaced or removed. An output that is a symbolic link is itself
the file found: `--force` moves the link aside and puts a regular file in its place, so
the file it linked to is never written (a link to the input is refused before that, as
the input). No handler for Ctrl+C is installed. An interruption between moving an old
file aside and putting the new one in place leaves the old one under its hidden
`.ofp-convert-*.tmp` name, which the README tells a user to rename back. A refused
conversion writes its report and never writes or removes an output; if one was there
before, its report says it was left unchanged, and if the report itself cannot be
written, the reason for the refusal is still printed. The API's `outputName` makes the
report's header name the file the command wrote. Every message is the converter's own
wording, with every value from the command line or the file system escaped as the report
escapes text, except that a path keeps its backslashes, so it prints as it was typed.

### Zips

A zip may come from anyone. `zip.ts` is the only code that reads one, and it writes nothing.

- It reads the file in pieces, not whole, and checks the whole directory before any entry: how
  many entries there are, that none has another's name, and that no two share bytes (a small
  archive could otherwise list one entry thousands of times). Zip64, several-part archives
  and anything malformed are refused.
- A name is read with each `\` as `/`, as Windows' own zip tools write it, before any check
  on it, so every check holds for both: two names that differ only so are one name, refused
  with a message that says so, and a climb out of a folder written with backslashes is one.
  SimpleDraw never writes a backslash in a download's names, so such a pair comes from another
  tool adding to the zip, and which copy is the later one cannot be told.
- An entry is read only when asked for by its exact name, a small piece at a time, against a
  limit counted on what comes out. The sizes an archive states are never relied on, only
  compared afterwards, with the checksum. A link, an encrypted entry, or one packed in another
  way is not read.
- No entry's name is ever a path. A download's folder names become file names by `safeName`,
  which leaves no separator, device name (`CON`, `COM1`, `COM¹`, `CONIN$`… in any case, with
  any ending), trailing dot, or character that shows a name otherwise than it is (a
  right-to-left override, a character of no width), and cuts a name over 200 characters,
  keeping the drawing's ` (<id>)`.
- `package.ts` reads `plan.json`, and a picture only to compare its hash. `download.ts`
  converts each drawing's latest version, one at a time, with its own report, and goes on past
  one that fails. A download has no limit on what it unpacks to in all, so one that passes 200
  MiB and 100 times its own size is stopped there. Each entry counts once, by its name, however
  many drawings read it: a picture many drawings show is one file. Reading it again for each
  drawing is bounded by each drawing's time limit, not by this count.
- What a download writes is limited apart from what it reads, because the two differ: a
  picture read once is packed into the output of every drawing that shows it, so a zip
  of a few kilobytes, of many drawings showing one large picture, would write that
  picture once per drawing. The outputs and reports one run writes may come to 2 GiB,
  the figure of the read limit (`MAX_WRITTEN_BYTES`). Every report counts, a refusal's
  too: refusals are written for every drawing that is not converted, and without this a
  download of drawings that are all refused would write without limit. A drawing whose
  output would pass it is not written, and neither it nor any after it is converted;
  each one's report names the limit. A refusal's report that would itself pass it is not
  written, and `summary.txt` says so on that drawing's line. `summary.txt` is written
  last and not counted: it holds a short line per entry, so it is bounded by the
  archive's 20,000 entries. A limit on the ratio of written to read bytes could not tell
  such a zip from an honest download of many drawings traced over one plan, which writes
  the picture as often by design.
- A download also holds files about the account. Nothing reads them, not even to check them,
  and nothing written or printed names them.
- Messages about a zip are fixed sentences, with no name or value from it but a
  drawing's path, printed escaped and cut at 300 characters. A refusal of a drawing
  names at most 20 of its problems, each cut at 300 characters, then how many more
  (`src/util/bounded.ts`), in its report and on stderr: a drawing of a million bad ids
  would otherwise write and print a message the size of the drawing, once for the report
  and once for stderr. Stderr names the first 20 folders with no latest version, and the
  first 20 misplaced drawings; `summary.txt` names them all.
- A name not marked as UTF-8 that is not UTF-8 is read as code page 437, as the format says.
- In a download, a picture the export will not pack (past the package's 150 MiB or 999
  pictures) is not kept, so a drawing with its pictures never comes to more than 50 + 150 MiB,
  and the 200 MiB limit for one drawing is never what fails it. The whole download's limits (2
  GiB, 20,000 entries) stay; the refusal names the limit.
- The advice given past a download's limits (`DOWNLOAD_ADVICE`) is what can be done: the
  download takes no choice of drawings, but SimpleDraw splits a large one into parts of about
  250 MB, each a zip of its own, and saves a single drawing as a `.json`, which converts without
  `--images` to leave its pictures out.
- **A part of a split download** is one with a `part-{n}.txt` at its root, which every part
  but the last has, or one with drawings and neither of the account's files, which only the
  last part has; the last part itself cannot be told from a whole download. A part is
  converted as a download is, and its summary says it is a part. What it lacks is worded as
  probably in another part: a drawing with no latest version, and a picture a converted
  drawing shows that the zip does not hold, which the drawing then links. A drawing whose
  latest version is in another part is no failure of this part: it is listed, and the run
  still succeeds. A part with a part file and no drawings has nothing to convert, and
  succeeds; so does a zip with the account's files and pictures and no drawings, which is
  how the last part can look; each says it holds no drawings. The account's files with
  nothing else are refused as a zip of neither kind: `contents.txt` is a common name, and
  such a zip may be anything. A part file beside the account's files is in no part
  SimpleDraw writes: the zip is taken as a whole download, as its account's files say. A
  part's number is printed only from a single part file whose number is a whole one, since
  the name is the zip's to choose. Parts are never joined: each writes its own folder.

Pictures given with `--images` are looked up among the names the folder has, so an id from a
drawing is never made into a path, and a file there that is a link is not read: the folder may
come from someone else, and a link could reach any picture on the disk, to be packed and sent
back.

### Limits on each conversion

A small file can cost far more than its size: a 50 KB zip unpacks to a drawing of 17
million empty objects. So `isolated.ts` runs every conversion (a single input, each
drawing of a download, a package) in a process of its own, `worker.ts`, with **2,048
MiB** for its objects (V8's old generation) and **15 minutes**. One that meets either is
stopped, and fails like any refusal, with a report: "The drawing needs more memory than
this converter gives one conversion (2048 MiB)", or "takes longer than this converter
gives one conversion (15 minutes)". A download then goes on to the next drawing, and
`summary.txt` is always written. Nothing the runtime prints reaches the person. A
process, not a worker thread: a thread's memory limit did not hold against `JSON.parse`
filling the heap, and took the whole program down with it. A worker that answered is
kept for the next drawing, so a download pays for starting one only once, or again after
one was stopped.

The limits were set from the largest honest drawings there are: the samples (under 30 KB), and
drawings of 50,000 elements, the most the converter reads, made by tiling the random-drawing
generator of `test/suites/random-lines.ts` (walls, plain lines, curves, doors, and with items
and texts). On a laptop (Windows 11, Node 22, 12 GB), the costliest, with items and texts,
took 3 minutes 8 seconds to export, and still converted, more slowly, with its memory held to
1,024 MiB; its import took 56 seconds. The samples take about a second and 40 MiB. So the
limits are twice the memory and nearly five times the time of the costliest honest drawing;
the memory limit is a number of MiB whatever the machine, and a machine twice as slow still has
more than twice the time it needs. More memory would buy nothing honest and would let a hostile
drawing push an ordinary machine into paging; 2,048 MiB is also what Node gives a process by
default on such a machine, so it is what the command had before. The 50 KB download of 17
million empty objects meets the memory limit after about a minute. The tests give smaller
limits, to stop a hostile file sooner.

A folder for a download's outputs that is there already is written in without `--force` only
when it is empty, as a run stopped before it wrote anything leaves it.

`tools/write-outputs.ts` writes every in-scope sample's and forward fixture's OFP
output for OFP's own validator, and counts the files on disk against the
registry's in-scope round trips. It removes only the `.ofp.json` files an earlier
run left in its two folders, and refuses a folder holding anything else.
`tools/validate-against.ts --ofp <folder>` validates the same outputs, in memory,
against the schema and checks of another copy of OFP, such as its latest, to see
whether the pin is behind.

## Running in a browser

The API runs unchanged in a browser, so a web page can convert without sending the
file anywhere. Nothing under `src/` outside `cli/` imports a Node module:

- **SHA-256** (the export's hash of the bytes it checked, the import's hashed ids) is
  `src/util/sha256.ts`, plain synchronous JavaScript hashing strings as UTF-8. Ids
  and every frozen expected file depend on its output, so `util/sha256-node-parity`
  compares it with `node:crypto` over FIPS 180-4's examples, every length up to 200
  and thousands of seeded strings, characters outside the BMP and lone surrogates
  included.
- **OFP's schema** is a JSON import, for the key order and for the checks (see
  "OFP's checks"). The checks compile it with ajv on first use, which generates
  code at run time (`new Function`): a page whose Content Security Policy does not
  allow `'unsafe-eval'` cannot run them, and every export's write-time check and
  every import runs them. The first conversion also pays for the compile.
- **Zips** are the command line's: the API takes and gives a package's files, so that
  a page that has no use for them does not carry the library (`browser/no-zip-code`).
- **Bytes** are told from a parsed document by `ArrayBuffer.isView`, not
  `instanceof Uint8Array`, so bytes made in another realm (a frame, a vm context)
  are read as bytes.

`npm run typecheck` also checks `src/` outside `cli/` with no Node types and the
browser's library (`tsconfig.browser.json`), so a Node global on any path fails it, run
or not (`types/browser` does the same in the slow suite, so the gate sees it).
`browser/runs-without-node` bundles `src/index.ts` for the browser with esbuild, so a
Node import fails the build, and runs the bundle in a `node:vm` context holding nothing
but the language and `TextEncoder`, `TextDecoder`, `console` and `structuredClone`. Its
outputs must equal the same conversions run in Node, byte for byte, for two drawings the
default path converts, one under best effort, and an import from text, from bytes, and
from bytes made outside the context.

**Repeatable output, per engine.** A conversion reads no clock and no random number, and
writes keys in a fixed order, so the same input gives the same bytes on every run in one
JavaScript engine. `repeatable/outputs` compares this process with two instances of the
bundle, each loaded afresh, so a value fixed when a module loads cannot hide. It does
not promise the same bytes from two engines: ECMAScript does not require `Math.sin`,
`Math.cos` and the like to round alike, so a computed coordinate can differ in its last
place. Bytes meant to be compared, such as the expected files and anything published
from a pinned build, are made in Node, never in a visitor's browser.

## Best-effort export

`bestEffort` (an option of the export, off by default) keeps whole, in the file residue's
`elements`, each element of a kind `kinds.ts` does not list as converted, with what
depends on it (a door or window on a line kept whole, a text attached to, or filled in
from, an item kept whole) and the points only those use, rather than refusing the
drawing (`src/simpledraw/best-effort.ts`, which shares its choice with the partial
export). In this version it writes the same file as the default path: the only elements of
a kind `kinds.ts` does not list that SimpleDraw's load keeps are lines, doors and windows
of a type the converter does not know, which the default path keeps whole too. The option
then changes only the report's wording, counting such an element by its kind
(`report/kinds-best-effort.ts`) rather than as other SimpleDraw-only detail.
`best-effort/landed-unchanged` requires the same bytes, with and without the option, for
every sample.

## What no rule takes

Every kind either format defines converts: `kinds.ts` lists them, each side, and
`kinds/all-converted` holds that list to `test/kind-steps.json`, which records the
build step that converted each. Two guards stay, for what no rule takes:

- **Export.** `unconvertedSimpleDrawKinds` would refuse, as `not-converted`, a drawing
  holding an element of a kind `kinds.ts` does not know. A line or line item of a type
  SimpleDraw does not know is kept whole and listed, not refused, and a list entry that
  is not an object, the one other such kind, SimpleDraw's load refuses first.
- **Import.** `import/unconverted.ts` lists each OFP element that, after the repairs,
  no rule takes, by kind or by what it needs (an element it rests on that does not
  convert, say). It is left out of the SimpleDraw file and listed as "an element this
  converter cannot convert".

No input in this repo reaches either guard: `kinds/all-converted` imports every one,
and one built file for each kind OFP's schema allows, and runs every sample through
the export's; `kinds/guard-far-levels-and-views` imports OFP's examples on a level offset,
or under a canvas view, as far as the value limit allows; and an import the fuzzer makes
that reaches it fails. One that does shows a rule or a repair missing. A wall a level's
offset moves so far that its ends round together is not one: it converts, as a line of no
length, and is listed.

**The partial export** (`src/simpledraw/partial.ts`, for tests only; best effort
shares its choice of what converts) converts the elements of the kinds converted and
skips the rest, reading the whole file so that joins count every line. It gives the
core and residues of what it converted, and nothing else. The per-kind sweep runs
every sample through it and requires every residue entry of every converted element
to be declared.

## Stage 2 comparison

Stage 2's OFP files were written by an LLM from the samples, without this converter.
`tools/compare-stage2.ts` lists every element-level difference between the converter's
output and stage 2's (elements matched by id, then by list and position within 0.05 m;
numbers within 0.0001 m and 0.001°), and `test/expected/stage2-differences.json`
explains each, citing a mapping rule or a stage 2 error. A property one side leaves out
reads as its OFP default, so writing a default out, or leaving one out, is no
difference. A difference with no explanation fails, and so does an explanation that no
longer matches a difference.
