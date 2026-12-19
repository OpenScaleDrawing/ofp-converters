# @open-scale-drawing/plan-geometry

Geometry for floor plan wall networks: how walls meet at joints, the polygons
they fill, and the gaps openings cut in them. It takes plain wall lines rather
than any file format's data, so any wall model can use it.

```ts
import { computePlanGeometry } from '@open-scale-drawing/plan-geometry'

const { walls, gaps, notes } = computePlanGeometry({ walls: [/* WallInput */] })
```

Coordinates are in metres (its tolerances are), and the output is in the
input's frame. The same input always gives the same output.
`DESIGN-NOTES.md` records each reading of the OpenFloorPlan specification it
relies on.

ESM, TypeScript declarations included. In a browser it needs a bundler.

## Using it from another project

The package is not published. A project depending on it through a `file:`
link builds it from its root `prepare` script, normally through
`svg-renderer`'s `node packages/svg-renderer/tools/build-all.mjs`, and needs
`typescript` (5.x) installed in that project, with the project's root an
ancestor of `packages/`. A stale `packages/plan-geometry/node_modules`
shadows the root's `typescript`; delete it.

## Developing

```
npm ci
npm run typecheck
npm run build
npm test
```
