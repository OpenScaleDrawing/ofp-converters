# @open-scale-drawing/svg-renderer

Renders OpenFloorPlan (OFP) files as SVG floor plans. `render(input, options)`
takes the file's text (or the parsed object) and returns the SVG as a string
with a report of anything it repaired or could not draw. It uses no DOM, so it
runs in Node and in a browser; in a browser it needs a bundler.

```
npm ci
npm run typecheck
npm run build-all   # plan-geometry, then this package
npm test
npm run consumer-check
```

A project depending on it through a `file:` link builds it from its own
`prepare` script: `node packages/svg-renderer/tools/build-all.mjs`.
