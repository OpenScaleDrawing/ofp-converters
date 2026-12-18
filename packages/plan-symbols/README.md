# @open-scale-drawing/plan-symbols

Plan symbols for floor plans: doors, gates, windows, doorways, stairs, items
(furniture, fixtures and appliances), compass roses and north arrows, and scale
bars, drawn as plain drawing primitives (lines, polylines, arcs, circles,
paths and text) that any renderer can paint. It has no runtime dependencies
and reads no file format.

## Two layers

- **The OpenFloorPlan layer** (`drawOfpOpening`, `drawOfpStair`,
  `drawOfpItem`, `drawOfpCompass`, `drawOfpScaleBar`) takes an
  element's OpenFloorPlan properties as the file has them, fills the
  specification's defaults, and reports what it changed or could not draw as
  notes (`{ code, message }`, OpenFloorPlan section 20.2). Items are drawn from
  the item's `type`, `width` and `depth`; the compass rose and the scale bar from
  their own properties.
- **The generic layer** (`drawDoor`, `drawWindow`, `drawStair`) takes
  SimpleDraw's settings. With no new setting given it draws SimpleDraw's look;
  each new setting is an option.

Item, compass and scale-bar symbols are built from a vector item format shared
with SimpleDraw (`src/format/`): each symbol is a definition that says what each
line is by role (outline, detail, hidden, mark) rather than how it looks, and a
mapping turns roles into strokes and fills. The format, and how a definition
copies between the two projects, is in `FORMAT-NOTES.md`.

## Frames

Lengths are metres. Each drawing is in its element's own frame, y up:

- an opening: the gap frame as `@open-scale-drawing/plan-geometry` cuts it
  (its `GapFrame`), origin at the gap's centre on the wall's reference line,
  +x along the wall from its start to its end, +y to the wall's left;
- a staircase: origin at the centre of the first segment's bottom edge, +y the
  direction of travel up the first segment, +x to the walker's right;
- an item: origin at its centre, `width` along +x, its back (12 o'clock at
  rotation 0) at +y. The caller applies its `position`, `rotation` and
  `mirror`, and adds its label;
- a compass: origin at its centre, +y the drawing's 12 o'clock. North is
  already turned inside the symbol, with its text upright, so the caller only
  translates it to the compass's `position`;
- a scale bar: origin at the bar's centre, the bar along +x, its labels below
  it.

**The caller places every drawing.** No input takes a position or a
direction and no output carries one: the caller applies the gap frame's
centre and direction, or the stair's `start` and `direction`.

`writeSvgFragment` and `writeSvgDocument` write a drawing as SVG, for callers
that want it and for the package's own tests and review page.

## Use

```ts
import { drawOfpOpening } from '@open-scale-drawing/plan-symbols'

const { primitives, notes, bounds } = drawOfpOpening({
  kind: 'door',
  width: 0.8,
  wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 },
  sillHeight: 0,
  cutHeight: 1.2
})
```

```ts
import { drawOfpStair } from '@open-scale-drawing/plan-symbols'

// A flight, a quarter-turn landing to the left, and a second flight.
const stair = drawOfpStair({
  width: 0.9,
  segments: [
    { type: 'flight', risers: 7, length: 1.5 },
    { type: 'landing', turn: 'left' },
    { type: 'flight', risers: 7, length: 1.5 }
  ]
})
// stair.outlines: each segment's outline; stair.travel: the direction-of-travel line.
```

```ts
import { drawOfpCompass } from '@open-scale-drawing/plan-symbols'

// A compass rose 0.8 m across pointing to the file's metadata.northAngle;
// northAngle null (north unknown) draws it pointing up with a "?".
const compass = drawOfpCompass({ size: 0.8, northAngle: 30 })
// symbol: 'arrow' draws a simple north arrow instead.
```

```ts
import { drawOfpScaleBar, formatScaleBarLabels } from '@open-scale-drawing/plan-symbols'

// 2 m in 4 parts, labelled 0, 0.5, 1, 1.5, 2 m below the bar.
const bar = drawOfpScaleBar({ length: 2, divisions: 4, units: 'm' })
// The labels alone, in feet and inches: 0, 1'-7 5/8", 3'-3 3/8", 4'-11", 6'-6 3/4"
const { labels } = formatScaleBarLabels(2, 4, 'ftIn')
```

```ts
import { drawOfpItem } from '@open-scale-drawing/plan-symbols'

// A 1.2 m by 0.6 m desk, drawn in its own rectangle: x across, the back at +y.
// The caller applies the item's position, rotation and mirror, and adds its label.
const desk = drawOfpItem({ type: 'desk', width: 1.2, depth: 0.6 })
// paint.side ('inside', 'centered' or 'outside') replaces the side of every outline of a closed
// shape. A symbol that does not fit its rectangle is drawn as the plain rectangle, with a
// `drawn-as-box` note; an unknown type is the rectangle too, noted `unknown-type`.
const bed = drawOfpItem({ type: 'bed', width: 1.4, depth: 2 }, { side: 'centered', width: 0.02 })
```

```ts
import { drawOfpOpening, offsetForSide } from '@open-scale-drawing/plan-symbols'

// A stroke with a `side` is measured on its geometry, with the ink on one side of it. A writer
// that draws centred strokes moves the geometry first, with the width it actually draws:
const door = drawOfpOpening({ kind: 'door', width: 0.9, wall: { leftWidth: 0.05, rightWidth: 0.05, height: 2.4 }, sillHeight: 0, cutHeight: 1.2 })
const centred = door.primitives.map(p => offsetForSide(p, 0.01))
```

ESM, TypeScript declarations included. In a browser it needs a bundler.

## What a drawing holds

- `primitives`: lines, polylines, arcs, circles, paths and text, in paint
  order, each with its `part` (`leaf`, `swing`, `glass`, `outline`, `tread`,
  `travel`, `needle`, `block`, …) so a caller can style parts apart, and its `mark` (the parts a
  reader sees as one thing share a mark). A shape reaching beyond the
  element's closed outline (a swung leaf, its arc) carries `beyondOutline`.
  A stair line belonging to one segment carries that segment's index, and a
  tread on the edge between two segments is a `join`.
- `notes`: what the library changed or could not draw, each
  `{ code, message }`; act on `code`, show `message` to a person. A required
  value that cannot be used gives an empty drawing with a note naming it; the
  library never throws.
- `bounds`: the box of everything drawn, in the drawing's own frame.
- For a staircase, also `outlines` (each segment's outline, index-aligned
  with the input segments) and `travel`.

Paint (`stroke`, `fill`, `background`, `inWall`, `width`, `dash`) is the
caller's. No position in an opening, stair, compass or scale bar depends on
the line width; an item's may (a toilet's pan is drawn half a line width in
from its measured edge). Items ignore `fill` and draw their solid parts in `stroke`; `background`
also fills ground parts (the compass's disc, the scale bar's background).
Lines an opening draws over the wall fill beside its gap are stroked in
`inWall` (default: `background`), so they show on a dark wall.

A stroke may carry a `side` (`inside` or `outside`): its geometry is still
the measured shape, and the ink sits on that side of it. A writer draws such
a stroke with `offsetForSide(primitive, width)`, passing the width it
actually draws, and draws the result centred; it returns the primitive
unchanged when the stroke is centred or the shape cannot be moved exactly.
`writeSvgFragment` does this itself. A stroke may also carry `role`,
`weight` and `artwork`, and a fill or text its `role`, saying what the line
is, for a renderer that restyles by meaning; all are optional.

**`upright` text.** The shared format can mark a text `upright`, meant to stay
horizontal when its item turns. These primitives have no such flag: a symbol's
text turns with the caller's placement. Only the compass keeps its text upright
(it turns north inside the symbol, moving each text's point and not its angle).
Items draw no text.

A branching stair is several staircases, each drawn alone and placed at its
own start.

## Using it from another project

The package is not published. A project depending on it through a `file:`
link builds it from its root `prepare` script, normally through
`svg-renderer`'s `node packages/svg-renderer/tools/build-all.mjs`, and needs
`typescript` (5.x) installed in that project, with the project's root an
ancestor of `packages/`. A stale `packages/plan-symbols/node_modules`
shadows the root's `typescript`; delete it.

## Developing

```
npm ci
npm run build
npm run typecheck
npm run bundle-check
npm test
```

Golden SVGs in `test/golden/` are written only by `npm run update-golden`;
look at what changed before committing them. `npm run review-page` writes
`review/index.html`: every opening, staircase, item type (typical, small and
large, mirrored and rotated), compass and scale bar at each line width, for
judging by eye; CI keeps it as an artefact. Why the
drawings are the way they are is in `DESIGN-NOTES.md`.

## Credit

Built from the plan symbols of SimpleDraw, contributed by Lexi Creative Ltd.

The appliance pictograms (washing machine, tumble dryer, oven, fridge and
dishwasher) are SimpleDraw's redrawings of public-domain icons: the washing
machine from Icooon Mono, the other four from IonutNeagu, all via SVG Repo.

## Licence

MIT. See `LICENSE`.
