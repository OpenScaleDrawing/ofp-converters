# @open-scale-drawing/svg-renderer

Renders OpenFloorPlan (OFP) files as SVG floor plans. `render(input, options)`
takes the file's text, its UTF-8 bytes or the parsed object, and returns the
SVG as a string with a report of anything it repaired or could not draw. It
uses no DOM, so it runs in Node and in a browser.

```ts
import { render } from '@open-scale-drawing/svg-renderer'

const { svg, report, views, levels } = render(text, { view: 'view-proposed' })
```

## Options

Every option is optional.

| Option | Default | Effect |
|---|---|---|
| `view` | the file's default view, else every element | A view id, or `null` for every element. |
| `itemSymbols` | `true` | `false` draws every item as a labelled rectangle. |
| `style` | `true` | `false` ignores the file's style. |
| `levels` | all | The level ids to show. |
| `bounds` | `false` | Frame the drawing to the view's bounds. |
| `idPrefix` | a hash of the repaired file | Prefix for the ids inside the SVG, so two drawings on one page do not collide. |
| `hairline` | `'non-scaling'` | Lines with no width of their own: 1 px whatever the zoom (`'non-scaling'`), or a fixed 0.005 m (`'fixed'`). |

## Result

- `svg`: the drawing, absent when the file is rejected (`report.rejected`
  says why).
- `report`: what was repaired, dropped, not drawn by this version, images
  not drawn, limits reached, layout decisions and renderer faults.
- `views`, `levels`: the file's view and level ids after repair, levels
  lowest first.

## Output frame

One SVG user unit is one metre. OFP's y axis points up and SVG's points
down, so the drawing sits in a group flipped in y: a plan point `(x, y)` is at
`(x, -y)` in the SVG's `viewBox`. The `viewBox` covers everything drawn with
a 0.5 m margin (or the view's bounds, with `bounds: true`). The SVG has no
`width` or `height`; size it with CSS or attributes where it is placed.

## In a browser

The package is ESM that imports its dependencies by package name, so a
browser needs a bundler (esbuild, Vite, webpack and the like). `npm run
bundle` writes such a bundle to `review/`, and `tools/browser-smoke.html`
loads it to render the OFP examples in a real browser.

## Using it from another project

The packages are not published; a project depends on them through `file:`
links and builds them itself:

- Add `"prepare": "node packages/svg-renderer/tools/build-all.mjs"` to the
  project's root `package.json`. It builds `plan-geometry`, then this
  package, after npm has made every link, on `npm install` and `npm ci`.
- Install `typescript` (5.x) in the consuming project. The build finds it by
  normal module resolution from each package's directory, so the project's
  root must be an ancestor of `packages/`.
- A stale `packages/*/node_modules` (left by running `npm ci` inside a
  package) shadows the root's `typescript` and dependencies; delete it.

`npm run consumer-check` sets up a project like this in a scratch directory,
installs and builds from clean, typechecks a consumer under strict settings
and renders an example.

## Developing

```
npm ci
npm run typecheck
npm run build-all   # plan-geometry, then this package
npm test
npm run consumer-check
npm run review-page # review/index.html: every test render with its report
npm run bundle      # review/bundle.js for tools/browser-smoke.html
```
