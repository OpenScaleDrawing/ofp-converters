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
| `assets` | none | Images the caller supplies: bytes (`Uint8Array`) keyed by each image's `src` exactly as the file writes it, as a `Map` or a plain object. The renderer fetches nothing; an image neither supplied nor carried in a `data:` URL is drawn as an empty frame and reported. |
| `idPrefix` | a hash of the repaired file and the options that change the drawing | Prefix for the ids inside the SVG, so two drawings on one page do not collide. Picture ids also hash the picture, so they never collide with a different picture. |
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

## Command line

`ofp-render` (the package's `bin`, built to `dist/cli/main.js`) draws a file as an SVG:

```
ofp-render <file> [-o out.svg] [--no-item-symbols] [--no-style]
           [--levels a,b] [--view id | --all] [--bounds] [--assets dir]
```

The file is a `.ofp.json` or a `.ofp.zip` package (recognised by its bytes,
not its name). Without `-o` the SVG is written beside the file as
`<name>.svg`, with `.ofp.json` or `.ofp.zip` removed from the name. The
options are the library's (`--no-item-symbols` is `itemSymbols: false`,
`--all` is `view: null`), and lines with no width of their own are drawn
0.005 m wide, so a file's lines scale with it. What the renderer repaired,
dropped or could not draw is printed to stderr, one entry to a line.

Images: from a package, the entries its `images` name are read from the
archive, and only those and `plan.json` are inflated. From a plain file,
images are read only from the folder `--assets` names; without it none are
read, not even from the file's own folder, so a plan from someone else cannot
copy other files from beside it into an SVG you may share. Each unread image
is drawn as an empty frame and reported. A source is looked up as a relative
link is resolved (`./` and `a/../` dropped, percent-encoding decoded), and is
refused, and noted in the report, if it is an absolute or drive-relative path,
a URL (only `data:` is allowed, and is left to the renderer), or leaves its
folder with `..`, or points through a link out of the folder. An image over
10 MB, or one that would take the images read past 200 MB together (with
`plan.json`, for a package), is left out the same way; so is an image in a
package that does not inflate. The rest of the plan is still drawn.

The file's size is checked before it is read: a plain file over 50 MB or a
package over 256 MB is rejected. A package is also rejected if its
`plan.json` is missing or inflates past 50 MB, if it has more than 1,000
entries, or if the archive is damaged. The limits count the bytes that come
out, not the sizes the archive declares.

| Exit | Meaning |
|---|---|
| 0 | SVG written |
| 2 | file rejected (not an OFP file, a file over its size limit, or a package that is damaged, has too many entries, or has no usable `plan.json`) |
| 3 | file or assets folder unreadable or not found |
| 4 | output not writable |
| 1 | anything else, including a wrong command line |

## In a browser

The package is ESM that imports its dependencies by package name, so a
browser needs a bundler (esbuild, Vite, webpack and the like). `npm run
bundle` writes such a bundle to `review/`, and `tools/browser-smoke.html`
loads it to render the OFP examples in a real browser.

The drawing's units are metres, so its text is very small in its own
coordinates and scaled up for display. With caret browsing on (F7 in Chrome
and Edge), clicking a label shows the browser's text caret at that scale: a
large blinking black block. A viewer that doesn't need its drawings' text to
be selectable can set `user-select: none` on the `<svg>`, as the review page
does.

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
npm test            # builds both first, so the command line is tested as it is now
npm run consumer-check
npm run review-page # review/index.html: every test render with its report
npm run bundle      # review/bundle.js for tools/browser-smoke.html
```
