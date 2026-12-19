# Format notes

`src/format/` is a copy of SimpleDraw's vector item format
(`src/data/vector-items/` in SimpleDraw), taken 2026-12-18, with the changes
below. Each entry says what changed and what SimpleDraw would do to follow
it, so a file can be copied in either direction mechanically. Entries are
keyed by concept.

## The copy rewrites

A copied file changes only its import specifiers:

- Specifiers gain `.ts` here (this package resolves `nodenext` with `.ts`
  specifiers) and lose it in SimpleDraw.
- The imports that leave `vector-items/` in SimpleDraw point at
  `support.ts` here:
  - `../stroke-style` (`STROKE_DASH_PATTERNS`, in `define.ts`);
  - `../arc-bbox` (`arcGrabBox` only, in `geometry.ts`);
  - `../../aframe/objects/text-metrics` (`LONGEST_LETTER_RATIO`,
    `fontSizeFromWidth`, in `label-em.ts`);
  - SimpleDraw's ambient type `StrokeStyle`, which `support.ts` declares and
    `format.ts` and `define.ts` import by name. SimpleDraw drops those two
    type imports.

`support.ts` is not copied to SimpleDraw: SimpleDraw has the originals.

Each copied file starts with a two-line header naming its SimpleDraw file,
the date taken and its changes. SimpleDraw drops the header, or keeps it
naming this package as the source.

## Paint by role

A definition may say what a line or fill is and leave its look to a mapping
the host owns:

- `RoleStroke { role, weight?, side?, width? }`, roles `outline`, `detail`,
  `hidden`, `mark`, weights `nominal` (default), `fine`, `ultraFine`. `width`
  only for a pen that belongs to the artwork (a pictogram's), kept as given.
- `RoleFill { role, holes? }`, roles `ink`, `ground`.
- Text carries `color` (`TextColor`) or `role: 'label'` (`TextRole`).
- **One field per paint.** A shape's `stroke` is `Stroke | RoleStroke` and its
  `fill` `Fill | RoleFill`, told apart by `role`. Literal `Stroke` and `Fill`
  gain `role?: never`, so the discriminant is exact. The guards
  `isRoleStroke`, `isRoleFill` and `isRoleText` test `role !== undefined`, so
  `role: undefined` is literal paint.
- `Resolved` is what a mapping returns: the primitive with literal paint, and
  for each paint that had a role, its role (and a stroke's weight, and
  `artwork: true` for an artwork pen).
- In the copied comments, "role" in the sense of `fill`/`stroke`/`text` is
  reworded "paint kind" (`Paint.part`, `partsOf`).

SimpleDraw would add the same types to its `format.ts`, and a mapping (its
interim one) that turns role paint into literal paint before anything reads
it. Its readers keep reading literal paint through the literal forms below.

## Generic primitives and their literal forms

Every primitive kind is generic over its paint: `LinePrimitive<S, F>`, …,
`TextPrimitive<T>`, `ShapePrimitive<S, F>`, `Primitive<S, F, T>` and
`ClosedShape<S, F>`, each defaulting to either kind of paint. The resolved
forms are named:

- `LiteralPrimitive = Primitive<Stroke, Fill, TextColor>`;
- `LiteralShapePrimitive`, `LiteralTextPrimitive`, `LiteralClosedShape`;
- `Drawn<P = Primitive>` in `define.ts`, and `LiteralDrawn`.

A fill's `holes` are `ClosedShape` with either paint: their paint is never
read. `isClosed` and `honorsSide` are generic so they narrow either form;
`polygon` and `normalizeWinding` keep the paint they are given, and
`roundedRectAsPath` returns the paint it was given.

SimpleDraw's readers switch to the literal names: `Drawn` in `svg.ts` to
`LiteralDrawn`, `ShapePrimitive` in `dispatch.ts` and `routes.ts` to
`LiteralShapePrimitive`, `TextPrimitive` in `vector-item.ts` to
`LiteralTextPrimitive`, `ClosedShape` to `LiteralClosedShape`.

## A missing width stays missing

A role stroke may carry no width. Two copied helpers read a stroke's width
and are changed so a missing one stays missing (never `NaN`, never `0`, which
SimpleDraw's canvas draws as nothing):

- `transform.ts` scales a stroke's `width` only when present.
  `transformPrimitive` and `transformPrimitives` are overloaded so literal
  primitives come back literal.
- `numbersOf` (in `geometry.ts`) lists a stroke's width and dash scale only
  when present. SimpleDraw's listed `dash?.scale ?? 1`; the 1 was never a
  number the primitive held.

SimpleDraw takes both files as they are.

## Line widths from outside the item

`define.ts` declares two inputs, read from `env`, in metres:
`nominalLineWidth` and `fineLineWidth`, each defaulting to 0.01, SimpleDraw's
line width and its fixed fine pen, so a host that sets neither draws as
before (`NOMINAL_LINE_WIDTH`, `FINE_LINE_WIDTH`, `LINE_WIDTH_INPUTS`, and the
readers `nominalLineWidth(env)` and `fineLineWidth(env)`, which take only a
positive finite number). A definition that places geometry by the pen reads
it from here, so its geometry and the mapping's strokes never disagree.

`lineWidth` is therefore not a parameter of the shared definitions: a
definition reads its pen from `env.nominalLineWidth`. SimpleDraw feeds each
item's saved `itemAttributes.lineWidth` into that input.

## `side` on role strokes, and run units

A `RoleStroke` may carry `side` (`inside`, `centered`, `outside`): where its ink
sits relative to the shape, as on a literal stroke. A mapping resolves a role to
a literal stroke and passes `side` through. This package's item mapping also lets
its caller replace the side of every `outline` stroke of a closed shape (never
`detail`, `hidden` or `mark`, and never an open shape, which has no inside).
SimpleDraw's mapping may ignore a caller's side; the definitions then draw as
they say.

Run units (kitchen cabinets and sink, hob, fridge-freezer, oven and the other
appliances, range cooker, and the wall cabinet's carcass) state their outline
`centered`, so units side by side share one line where they touch. Everything
else keeps SimpleDraw's `inside`.

## The side offset

`geometry.ts` gains `offsetShape(shape, side, width)`, which gives the shape
whose centered stroke covers what a stroke on `side` covers: `{ shape }`,
`{ unsupported }` or `{ wouldInvert }`, never a silent fallback. It reads
geometry only, so it takes either paint. Exact for circles and arcs (and
ellipses and elliptical arcs with equal radii), rounded rectangles, polygons
and closed polylines (mitered corners), and closed paths of lines and
circular arcs (angled corners joined where the moved pieces meet). Past a
miter limit of 4, or where two moved circles part, the gap is closed by an
arc about the corner in a path and a bevel in a polygon. Cubics, unequal
ellipses and closed paths with a cubic piece are `unsupported`; a radius or
corner radius below 0, a rectangle crossing, an edge or arc reversing, two
moved pieces no longer meeting on the inner side of a corner, or the moved
outline touching or crossing itself are `wouldInvert`. A radius that reaches
exactly 0 is a square corner. Shapes with no inside come back unchanged.

It is for SimpleDraw's DXF export, which can copy it as it is.

## `upright` text

Text marked `upright` is meant to stay horizontal when the item turns. This
package's primitives have no such flag: lowered text turns with the caller's
placement. The compass's own north turn keeps text upright by moving only each
text's point (see `drawOfpCompass`). Nothing for SimpleDraw to do.

## The compass rose, by role

`definitions/compass-rose.ts` is SimpleDraw's rose rewritten by role, with its
geometry unchanged:

- the disc is `ground`; the two quarters and the arrowhead are `ink`; the
  circle, stubs, diameters and shaft are `outline` strokes carrying the rose's
  own pen as `width` (`penPerRadius` of the radius), the circle `inside`; the
  north label is `label` text.
- **Parts.** SimpleDraw's one `fills` part is split into `quarters` and
  `needle` (the arrowhead), and the shaft leaves `outline` for its own part,
  `needleShaft`, so a renderer can tell the needle from the rest. Parts, in
  paint order: `background`, `quarters`, `needle`, `outline`, `needleShaft`,
  `labels`. SimpleDraw's layer rows for them give exactly today's z order:
  `needle` and `quarters` take `fills`'s row (`Z_FILL`, with
  `FILL_POLYGON_OFFSET`), `needleShaft` takes `outline`'s (`Z_STROKE`).
- The colour parameters (`strokeColor`, `fillColor`, `bgColor`) stay declared,
  so a saved rose keeps them; nothing here reads them. A SimpleDraw mapping for
  a role rose takes `outline` → `strokeColor`, `ink` → `fillColor`, `ground` →
  `bgColor`, so saved compass colours still apply.

Copying it back is SimpleDraw's switch of the rose to roles: it needs the
role types (above), the three layer rows, and that mapping.

## New definitions SimpleDraw may copy as they are

Each in a file of its own. Parts, and the copy closure (the files each needs
beyond `define.ts`, `format.ts` and their own imports):

| Definition | File | Parts | Copy closure |
|---|---|---|---|
| `northArrow`: a shaft, a filled arrowhead and the north label, the rose's pen and label size | `definitions/north-arrow.ts` | `needle`, `needleShaft`, `labels` | `label-em.ts`; `compass-rose.ts` (`COMPASS_ROSE_PEN_PER_RADIUS`) |
| `northUnknown`: a "?" in the lower-right quarter of a compass's box, drawn over a compass pointing to 12 o'clock | `definitions/north-unknown.ts` | `labels` | none |
| `ofpScaleBar`: OpenFloorPlan's scale bar (below) | `definitions/ofp-scale-bar.ts` | `background`, `blocks`, `outline` | none |
| `diningChair`: the back, a box `outline` inside across the whole width; the seat's sides and front, an open `outline` path, centred, flaring from narrower at the back to the whole width at the front, rounded at the front only | `definitions/diningChair.ts` | `fill`, `stroke`, `text`, `icon` | `role-pieces.ts` (and its closure: `role-icons.ts`, `transform.ts`, `label-em.ts`) |
| `deskChair`: in the square of the shorter side, a rounded seat, two arms and a curved band for the back, all `outline` inside | `definitions/deskChair.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `shelves`: box `outline` inside | `definitions/shelves.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `bookcase`: box `outline` inside, with a back-panel `detail` line 0.02 m in front of the back | `definitions/bookcase.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `wallShelf`: box `hidden` inside; fallback box hidden | `definitions/wallShelf.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `coffeeTable`: rounded top `outline` inside; inner rounded `hidden` inside | `definitions/coffeeTable.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `desk`: box `outline` inside; over 1 m wide, a drawer pedestal `hidden` box at the right-hand end | `definitions/desk.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `gardenTable`: a circle `outline` inside when width and depth agree within 1%, else a rounded rectangle | `definitions/gardenTable.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `tvStand`: box `outline` inside; the screen a thin `detail` box across the back | `definitions/tvStand.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `tvUnit`: box `outline` inside; a `detail` door line across the front and dividers; parameter `doors` (count, default 2) | `definitions/tvUnit.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `tv`, `mirror`, `picture`: the thin box `hidden` inside; fallback box hidden | `definitions/tv.ts`, `definitions/mirror.ts`, `definitions/picture.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `barStool`: inscribed circle `outline` inside; seat circle `detail` inside | `definitions/barStool.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `floorLamp`: inscribed circle `outline` inside; two diagonals `mark` (`drawingOnly`) | `definitions/floorLamp.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `ottoman`: rounded box `outline` inside; inner rounded seam `detail` inside; tufting buttons, `detail` circles inside, each with four `ink`-filled wedge creases | `definitions/ottoman.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `uprightPiano`: box `outline` inside; the keyboard strip and its keys `detail` lines | `definitions/uprightPiano.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `radiator`: box `outline` inside; fins `detail` lines across the depth | `definitions/radiator.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `rangeCooker`: box `outline` **centred**; door line `detail`; hob rings `ink`; parameter `rings` (count, default 0, as `stovetop`) | `definitions/rangeCooker.ts` | `fill`, `stroke`, `text`, `icon` | `hob-rings.ts`, and as `diningChair` |
| `plant`: inscribed circle `outline` inside; scalloped leaves `detail` (centred) | `definitions/plant.ts` | `fill`, `stroke`, `text`, `icon` | `scallop.ts`, and as `diningChair` |
| `rug`: body `outline` inside; fringe ticks `detail` at both short ends | `definitions/rug.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |
| `shrub`: scalloped circle `outline` inside | `definitions/shrub.ts` | `fill`, `stroke`, `text`, `icon` | `scallop.ts`, and as `diningChair` |
| `tree`: canopy as a ring of lobe `outline` arcs inside, meeting at Ts; trunk circle `hidden` inside | `definitions/tree.ts` | `fill`, `stroke`, `text`, `icon` | as `diningChair` |

`scallop.ts` is a helper with no definition: `scallopedCircle`, a closed path
of half-circle lobes. The item definitions take no new part
names: all use the furniture wrapper's `fill`, `stroke`, `text` and `icon`,
which SimpleDraw's canvas already layers.

- **`coffeeTable` is a redesign of a SimpleDraw type.** SimpleDraw has it as
  a plain box. Its registry is keyed by type, so copying the file in replaces
  SimpleDraw's plain box. `shelves` draws the same plain box SimpleDraw does.
- **`shrub` is a concave shape stroked inside**, which SimpleDraw's canvas
  refuses today (SD `routes.ts` 63–69). Copied in, it needs a
  concave inside route there, or is drawn centred until it has one. Its side
  offset here joins neighbouring lobes where the offset circles meet. `plant`'s
  scallop is centred, so it has no such need.
  `deskChair`'s back is concave and stroked inside, so it has the same need.
- **Counts that follow size** (`tvUnit`'s doors, ottoman buttons, piano keys,
  radiator fins, fringe ticks) are capped at `MAX_COUNT` by each definition.
  `ottomanButtons`, `pianoKeys`, `radiatorFins` and `rugTicks` are exported, the
  counts before the cap, so a host can note it.

`compassRose`'s closure is `label-em.ts`. The compass and scale-bar
definitions are `symbol: true`. SimpleDraw's `chair` is a strip drawn beside
a table, not an item that fills its own rectangle, so the two chairs are new
designs rather than copies of it.

## OpenFloorPlan's scale bar, apart from SimpleDraw's

`definitions/ofp-scale-bar.ts` is a new definition, not a copy of SimpleDraw's
`scale-bar.ts`. SimpleDraw's chooses its blocks by its own bucketing (a
subdivided first block, a separator) and draws its own labels; all of that
stays in SimpleDraw. This one draws a background (`ground`), `divisions` equal
blocks filled alternately from the first (`ink`), and an outline (`outline`,
inside, its own pen: `penPerDepth`, default 0.05, of the depth). No separator
and no labels: each host adds its labels below the bar.

- Parameters follow the format's convention: `width` is the bar's length along
  x, `length` its depth, and `divisions` a `count` (clamped to 1–1000;
  lists cannot be parameters, so a host's labels stay outside the definition).
- **Named apart**: file `ofp-scale-bar.ts`, type `'ofpScaleBar'`, so copying
  it into SimpleDraw can never overwrite SimpleDraw's `scale-bar.ts` or its
  type `'scale'`. SimpleDraw adds it as a new type, with layer rows for its
  three parts, if it wants OpenFloorPlan's bar.

## The furniture pieces by role: `role-pieces.ts` and `role-icons.ts`

SimpleDraw's `definitions/furniture-pieces.ts` paints literally throughout
(`box`, `roundedBox`, `line` and `cabinetDoors` take a pen width, the
fallback box and the icons a colour, and `furnitureDefinition` declares
`lineWidth`). This package does not carry it. Its role version is a new file,
`definitions/role-pieces.ts`, and the icons' is `definitions/role-icons.ts`.
**A copy into SimpleDraw adds both files and replaces neither of
SimpleDraw's**: SimpleDraw's own families keep importing
`furniture-pieces.ts` until each is switched to roles on purpose.

`role-pieces.ts`:

- **Role forms** of everything that took a width or a colour, each taking a
  `RoleStroke` where SimpleDraw's took a pen: `roleBox`, `roleRoundedBox`,
  `roleLine`, `roleCabinetDoors(leaf, doors, swing = SWING)`,
  `roleDrawerFront(stroke, lw, …)`, `roleApplianceDisplay` and
  `roleFurnitureDefinition`. The wrapper declares no `lineWidth`: it reads
  its pen from `env.nominalLineWidth` and declares `LINE_WIDTH_INPUTS`. Its
  fallback box (a body that draws nothing) is stroked by an optional fifth
  argument, default `outline` inside.
- **The swing** is `mark`, weight `fine`, inside, `drawingOnly`: SimpleDraw's
  fixed 0.01 m swing pen is the fine pen. SimpleDraw's pen was also capped at
  the swing's radius; a role stroke has no width to cap, so a mapping draws a
  door narrower than its pen with the pen.
- **`roleDrawerFront` with an opening of 0 or less** draws the front panel
  only: the drawer box behind it would be a sliver two pens deep across the
  carcass front. At any opening above 0 it draws as `drawerFront`.
- **The appliance display** paints a letter as `label` text, and an icon's
  lines `mark` (each with its icon's own pen as `width`) and its solid parts
  `ink`, all `drawingOnly`, part `icon`.
- **Stroke constants** the definitions share: `OUTLINE_INSIDE`,
  `OUTLINE_CENTERED`, `DETAIL_INSIDE`, `DETAIL`, `HIDDEN_INSIDE`,
  `HIDDEN_CENTERED`, `HIDDEN`, `MARK`, `SWING`.
- **Identical copies** of SimpleDraw's paint-free helpers: `count`,
  `MAX_COUNT`, `HINGES` (and `Hinge`) and `cabinetSwings`. When SimpleDraw
  switches its last family to roles it can delete its own and import these.

`role-icons.ts` is `appliance-icons.ts` with each icon a
`(roles: { stroke, fill }) => Primitive[]` in place of `(color) =>
Primitive[]`, every stroke carrying its own pen as `width`, and the table
named `ROLE_APPLIANCE_ICONS`. One drawing change: **the oven's dish** (an
elliptical arc) is stroked centred, not inside, because an elliptical arc has
no exact side offset (see "The side offset"). At the oven's pen the
difference is half a pen, 1/50 of the icon.

## The furniture and sofa families, by role

`definitions/furniture.ts` and `definitions/sofa.ts` are SimpleDraw's family
files rewritten over `role-pieces.ts`. Copying either back is SimpleDraw's
switch of that whole family to roles, not a one-symbol copy: it needs the role
types, the two role files above, a mapping, and SimpleDraw's saved
`itemAttributes.lineWidth` fed to `nominalLineWidth`. Geometry is unchanged
except where listed. Parts are unchanged: `fill`, `stroke`, `text`, `icon`.

| Definition | Roles |
|---|---|
| `bath` | outer box `outline` inside; inner rounded box `detail` inside |
| `shower` | tray `outline` inside; the falls `mark` (already `drawingOnly`); drain `detail` inside; screens `detail` lines |
| `toilet` | cistern `outline` inside; pan `outline` (open, so centred) |
| `sink` | outer `outline` inside; bowl `detail` inside |
| `bed` | mattress `outline` inside; cover band and pillows `detail` inside |
| `sideTable`, `drawers` | carcass `outline` inside; drawer front and drawer `detail` inside |
| `wardrobe`, `sideboard`, `cupboard` | carcass `outline` inside; leaves `detail` inside; swings `mark` fine |
| `table` | top and chairs `outline` inside |
| `wallCabinet` | every line `hidden`: carcass centred, leaves inside, swings fine |
| `kitchenCabinet` | carcass `outline` **centred**; doors and drawers `detail` inside |
| `kitchenSink` | carcass `outline` **centred**, running to the front when it has no doors (SimpleDraw stops it at the door strip either way); bowl `detail` inside; grooves `detail`; doors as above |
| `stovetop` | body `outline` **centred**; rings `ink` |
| `extractorHood` | every line `hidden`, boxes inside |
| `fridgeFreezer` | carcass `outline` **centred**; doors `detail` inside; snowflake icon |
| `oven`, `dishwasher`, `washingMachine`, `tumbleDryer` | box `outline` **centred**; icon |
| `sofa`, `armchair` | arms, backs and seats `outline` inside |
| `cotBed` (new) | as `bed` with no pillow; bars `detail` lines along both long sides, 0.05 m in |
| `filingCabinet` (new) | as `drawers`, its drawer closed by default (`drawerOpening` 0), with a handle `detail` line a third of its width across the middle of the front panel |
| `kitchenIsland` (new) | carcass `outline` **centred**, between door strips on both long sides; doors `detail` inside, always closed; `doors` per side |

- **Hidden lines.** The wall cabinet and the extractor hood are above the
  plan's cut, so every line is `hidden`, which a mapping dashes. SimpleDraw
  draws them solid today: copying them back is a visible change there.
- **Run units are centred.** Units that stand in runs (kitchen cabinets, wall
  cabinets, the kitchen sink, the hob and the appliances that sit in a run)
  stroke their outline centred, so neighbours' edges coincide. SimpleDraw
  draws them all inside today. Details inset by the pen assume an inside
  outline, so with a centred one those gaps grow by half a pen.
- **Fallback boxes** take each definition's own outline stroke (hidden and
  centred for the wall cabinet, and so on).
- **`shelves` and `coffeeTable` are left out** of this package's
  `furniture.ts`. SimpleDraw has them as plain boxes; here they are redesigned
  in files of their own, and a copy of those into SimpleDraw replaces
  SimpleDraw's plain boxes, since its registry is keyed by type.
- **Three new types** are added to `furniture.ts` beside the definitions they
  are built from: `cotBed` (from `bed`), `filingCabinet` (from `drawers`) and
  `kitchenIsland` (from `kitchenCabinet`). SimpleDraw has none of them; a copy
  of the file gives it all three.
- **`kitchenSinkGrooves(l)`** is exported, the groove count before the
  1000 cap, so a host can note the cap; the body caps it as before.
- **The hob's ring layout** (`stovetopRings` and `RING_RADIUS`) is moved to
  `definitions/hob-rings.ts`, which `furniture.ts` and `rangeCooker.ts` both
  import, so a copy of `rangeCooker` does not pull in the family file.
  `stovetopRings` is unchanged and `furniture.ts` still exports it, as
  SimpleDraw's does; `RING_RADIUS`, private in SimpleDraw, is exported from
  `hob-rings.ts` for a host that checks ring layouts.

- **`ARM_WIDTH`** is exported from `sofa.ts`, so a host that counts seats
  reads the arms' width rather than restating it.

Copy closure (beyond `define.ts`, `format.ts` and their own imports), for
both: `role-pieces.ts`, `role-icons.ts`, `transform.ts` and `label-em.ts`;
for `furniture.ts`, also `hob-rings.ts`.

## New parameters on the shared definitions

Each is declared with SimpleDraw's look as its default, so a copy back draws
as before, and each definition clamps its own:

| Parameter | On | Default | Clamp |
|---|---|---|---|
| `seats` (count) | `sofa`, `armchair` | 2, 1: the counts SimpleDraw hard-wires | a whole number, 1 to 1000; a missing or non-finite value is the type's default |
| `drawerOpening` (m) | `sideTable` 0.05, `drawers` 0.1, `kitchenCabinet` 0.1: each type's constant | | at least 0; at 0 the drawer is closed, its front panel only |
| `doorsOpen` (flag) | every definition with cabinet doors: `wardrobe`, `sideboard`, `cupboard`, `wallCabinet`, `kitchenCabinet`, `kitchenSink`, `fridgeFreezer` | true | false lays hinged doors closed across the front, with no swing: `hinged && doorsOpen` goes into `roleCabinetDoors`, which draws closed leaves when not hinged |
| `screens` (choice) | `shower` | `none` | `none`, `front`, `frontAndLeft`, `frontAndRight`, `enclosed` (front and both sides; the back is the wall). Each screen a `detail` line just inside the edge (0.03 m, at most a quarter of the tray), a side screen running to the back |
