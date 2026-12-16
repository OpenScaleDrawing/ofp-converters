# @open-scale-drawing/plan-symbols

Plan symbols for floor plans: doors, gates, windows, doorways and stairs,
drawn as plain drawing primitives (lines, polylines, arcs, circles, paths and
text) that any renderer can paint. It has no runtime dependencies and reads
no file format.

> Openings are drawn. The stair functions are being written and for now
> return an empty drawing with an `internal-error` note.

## Two layers

- **The OpenFloorPlan layer** (`drawOfpOpening`, `drawOfpStair`) takes an
  element's OpenFloorPlan properties as the file has them, fills the
  specification's defaults, and reports what it changed or could not draw as
  notes (`{ code, message }`, OpenFloorPlan section 20.2).
- **The generic layer** (`drawDoor`, `drawWindow`, `drawStair`) takes
  SimpleDraw's settings. With no new setting given it draws SimpleDraw's look;
  each new setting is an option.

## Frames

Lengths are metres. Each drawing is in its element's own frame, y up:

- an opening: the gap frame as `@open-scale-drawing/plan-geometry` cuts it
  (its `GapFrame`), origin at the gap's centre on the wall's reference line,
  +x along the wall from its start to its end, +y to the wall's left;
- a staircase: origin at the centre of the first segment's bottom edge, +y the
  direction of travel up the first segment, +x to the walker's right.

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

ESM, TypeScript declarations included. In a browser it needs a bundler.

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
look at what changed before committing them.

## Credit

Built from the plan symbols of SimpleDraw, contributed by Lexi Creative Ltd.

## Licence

MIT. See `LICENSE`.
