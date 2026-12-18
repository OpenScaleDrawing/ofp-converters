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

## The side offset

`geometry.ts` gains `offsetShape(shape, side, width)`, which gives the shape
whose centered stroke covers what a stroke on `side` covers: `{ shape }`,
`{ unsupported }` or `{ wouldInvert }`, never a silent fallback. It reads
geometry only, so it takes either paint. Exact for circles and arcs (and
ellipses and elliptical arcs with equal radii), rounded rectangles, polygons
and closed polylines (mitered corners), and closed paths of lines and
circular arcs (angled corners joined where the moved pieces meet). Cubics,
unequal ellipses and closed paths with a cubic piece are `unsupported`; a
radius or corner radius below 0, a rectangle crossing, an edge or arc
reversing, or two moved pieces no longer meeting are `wouldInvert`. Shapes
with no inside come back unchanged.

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

`compassRose`'s closure is `label-em.ts`. All four are `symbol: true`.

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
