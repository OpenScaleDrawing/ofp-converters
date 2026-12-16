// Writes review/index.html: every render the tests make (the OFP examples in
// every view, the conformance cases and the drawing fixtures), each with item
// symbols on and off side by side, with its report. For a person to look at;
// CI keeps it as an artefact.

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, type RenderResult } from '../src/index.ts'
import { exampleText } from '../test/lib/examples.ts'
import { FIXTURES } from '../test/lib/fixtures.ts'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'review')

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

interface Entry { title: string, text: string, view?: string, expected?: string }

const entries: Entry[] = []
for (const name of ['01-single-room.json', '02-open-plan-flat.json', '03-two-level-house.json', '04-basic-shed-base.json']) {
  const text = exampleText(name)
  const views = (JSON.parse(text) as { views?: Array<{ id: string }> }).views ?? []
  if (views.length === 0) entries.push({ title: `Example ${name}`, text })
  for (const v of views) entries.push({ title: `Example ${name}, view ${v.id}`, text, view: v.id })
}
const conformanceDir = path.dirname(require.resolve('openfloorplan-spec/conformance/manifest.json'))
const manifest = JSON.parse(fs.readFileSync(path.join(conformanceDir, 'manifest.json'), 'utf8')) as { cases: Array<{ file: string, expect: string }> }
for (const c of manifest.cases) {
  entries.push({ title: `Conformance ${c.file}: ${c.expect}`, text: fs.readFileSync(path.join(conformanceDir, c.file), 'utf8') })
}
// What each fixture should look like, so a reviewer can tell a rule from a bug.
const EXPECTED: Readonly<Record<string, string>> = {
  'demolished wall': 'The view hides the wall tagged status:demolish. Views choose only what is drawn, never the geometry, so its neighbours keep their mitres; the door tagged status:existing is drawn on its own; the label attached to the hidden wall is still drawn.',
  'blue-stroke wall': 'A wall whose style gives only a stroke is outlined in that colour with no fill; the unstyled walls beside it are filled grey.',
  'red label': '"red" is not a #rrggbb colour, so it is treated as absent: the label is drawn in the default colour, and the report says so.',
  'T-junction': 'Wall B runs to wall A\'s near face (y = 0.1): B is x 1.95 to 2.05, y 0.1 to 2; A is unchanged and drawn as one outline across the joint.',
  'three walls at 120°': 'Each neighbouring pair is mitred along the line halfway between them; the three meet at the centre with no gap or overlap, and the mitres are not stroked.',
  'separator across a wall': 'The separator is a light dashed line, cut where it runs over the wall.',
  shapes: 'Arcs (a 90° gate swing, a rotated elliptical arc, a negative sweep, a full turn), a rotated filled ellipse, a polygon with a hole, a dashed polyline, an open and a closed curve.',
  scripts: 'Arabic and Hebrew run right to left; Chinese; a two-line label in two directions; a line starting with Arabic-Indic digits; one starting with a right-to-left mark; runs of spaces kept; a CRLF label on two lines, turned 30° clockwise.'
}
for (const [name, file] of Object.entries(FIXTURES)) {
  const expected = EXPECTED[name]
  if (expected === undefined) throw new Error(`review page: no expected-behaviour caption for the fixture "${name}"`)
  entries.push({ title: `Fixture: ${name}`, text: JSON.stringify(file), expected })
}

function report (r: RenderResult): string {
  const lines: string[] = []
  if (r.report.rejected) lines.push(`rejected: ${r.report.rejected.message}`)
  for (const [k, list] of Object.entries(r.report)) {
    if (!Array.isArray(list)) continue
    for (const e of list) lines.push(`${k} · ${e.row}${e.id !== undefined ? ` · ${e.id}` : ''}: ${e.message}`)
  }
  return lines.length ? `<ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="none">Nothing reported.</p>'
}

function cell (e: Entry, itemSymbols: boolean): string {
  const r = render(e.text, { ...(e.view !== undefined ? { view: e.view } : {}), itemSymbols })
  const picture = r.svg ?? '<p class="none">No drawing: the file was rejected.</p>'
  return `<div class="cell"><h3>Item symbols ${itemSymbols ? 'on' : 'off'}</h3><div class="svg">${picture}</div>${report(r)}</div>`
}

const sections = entries.map((e, i) => `<section id="r${i}"><h2>${esc(e.title)}</h2>${e.expected ? `<p class="expected">Expected: ${esc(e.expected)}</p>` : ''}<div class="pair">${cell(e, true)}${cell(e, false)}</div></section>`)
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>svg-renderer review page</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem; color: #222; }
section { border-top: 1px solid #ccc; padding: 1rem 0; }
h2 { font-size: 1.1rem; }
h3 { font-size: 0.9rem; margin: 0 0 0.5rem; color: #555; }
.pair { display: flex; gap: 2rem; flex-wrap: wrap; }
.cell { flex: 1 1 28rem; }
.svg { border: 1px solid #ddd; background: #fff; }
.svg svg { width: 100%; height: auto; max-height: 36rem; display: block; }
.svg svg { user-select: none; }
ul, .none { font-size: 0.8rem; color: #444; }
</style>
</head>
<body>
<h1>svg-renderer review page</h1>
<p>${entries.length} renders, each with item symbols on and off. Generated by <code>npm run review-page</code>.</p>
<ol>${entries.map((e, i) => `<li><a href="#r${i}">${esc(e.title)}</a></li>`).join('')}</ol>
${sections.join('\n')}
</body>
</html>
`
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8')
console.log(`wrote review/index.html: ${entries.length} renders`)
