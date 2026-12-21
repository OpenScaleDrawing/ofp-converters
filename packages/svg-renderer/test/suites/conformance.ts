// The OFP conformance cases against test/conformance-expectations.json. Every
// case in the pinned manifest must have an entry whose `expect` text matches
// the manifest's, so a change to the cases fails here until the expectations
// are reviewed. This test only reads the expectations file; it never writes it.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { read } from '../../src/read/read.ts'
import { render } from '../../src/index.ts'
import { check, deepFreeze, type Expect } from '../lib/reading.ts'
import { attrs, band, drawn, groups, pathPoints, texts } from '../lib/svg.ts'
import type { RenderResult } from '../../src/index.ts'

const require = createRequire(import.meta.url)
const caseText = (file: string): string => fs.readFileSync(require.resolve(`openfloorplan-spec/conformance/${file}`), 'utf8')

interface ManifestCase { file: string, reader: 'reject' | 'repair', expect: string }
const manifest = JSON.parse(caseText('manifest.json')) as { cases: ManifestCase[] }

const expectationsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'conformance-expectations.json')
interface CaseExpect extends Partial<Expect> { expect: string, rejected?: string }
interface Drawing { case: string, check: string }
interface Later { case: string, stage: 'opening symbols', check: string }
const expectations = fs.existsSync(expectationsPath)
  ? JSON.parse(fs.readFileSync(expectationsPath, 'utf8')) as { cases: Record<string, CaseExpect>, drawing: Drawing[], later: Later[] }
  : undefined

/** A wall's filled pieces' extents along x, for a wall running east from x = 0. */
const pieces = (svg: string, id: string): number[][] =>
  pathPoints(attrs(drawn(svg, id), 'd')[0]).map(r => [Math.min(...r.map(p => p[0])), Math.max(...r.map(p => p[0]))])
const filled = (svg: string, id: string): boolean => attrs(drawn(svg, id), 'fill')[0] === '#4d4d4d'

const reportLines = (r: RenderResult) => [...r.report.repaired, ...r.report.dropped, ...r.report.notDrawn, ...r.report.limits, ...r.report.rendererFaults]

/** The drawing checks, by their text in the expectations file. Each runs on the case's render. */
const DRAWING_CHECKS: Record<string, (r: RenderResult, svg: string) => void> = {
  'The SVG holds a drawn element: w1 is drawn, no view hiding anything.': (r, svg) => {
    assert.ok(filled(svg, 'w1'))
    assert.deepEqual(r.views, ['view-existing'])
  },
  'The SVG holds a drawn element: w1, with door-1\'s gap and no gap for door-2.': (r, svg) => {
    // door-1: 1.0 ± 0.45 from the start; door-2 is dropped.
    assert.deepEqual(pieces(svg, 'w1'), [[0, 0.55], [1.45, 4]])
    assert.equal(groups(svg, 'door-2').length, 0)
  },
  'The SVG holds a drawn element: both walls; window-1 in the first.': (r, svg) => {
    // window-1: 2.0 ± 0.6 along the first w1; the second, renamed, unbroken.
    assert.deepEqual(pieces(svg, 'w1'), [[0, 1.4], [2.6, 4]])
    assert.equal(pathPoints(attrs(drawn(svg, 'w1_2'), 'd')[0]).length, 1)
    assert.ok(filled(svg, 'w1_2'))
    assert.equal(groups(svg, 'window-1').length, 1)
  },
  'The SVG holds a drawn element: south_wall, with door-1\'s gap in it.': (r, svg) => {
    assert.deepEqual(pieces(svg, 'south_wall'), [[0, 0.2], [1, 4]])
    assert.equal(groups(svg, 'door-1').length, 1)
  },
  'The SVG holds a drawn element: w1 only.': (r, svg) => {
    assert.ok(filled(svg, 'w1'))
    assert.deepEqual([...new Set([...svg.matchAll(/data-ofp-id="([^"]*)"/g)].map(m => m[1]))], ['w1'])
  },
  'The SVG holds a drawn element: both staircases on the ground floor\'s plan.': (r, svg) => {
    const stairs = band(svg, 'stairs') ?? ''
    assert.match(stairs, /^<g data-ofp-band="stairs"><g data-ofp-level="ground"><g data-ofp-id="stair-left">.*<g data-ofp-id="stair-main">/)
    assert.doesNotMatch(stairs, /data-ofp-level="first"/)
  },
  'The SVG holds a drawn element: w1, drawn with no status styling.': (r, svg) => {
    assert.ok(filled(svg, 'w1'))
    assert.deepEqual(attrs(drawn(svg, 'w1'), 'stroke'), ['#000000'])
  },
  'The SVG holds a drawn element: w1.': (r, svg) => {
    assert.ok(filled(svg, 'w1'))
  },
  'The SVG holds a drawn element: item-1 as a rectangle labelled "Hot tub".': (r, svg) => {
    // Repaired to `other`, which the symbol library draws as the item's rectangle.
    assert.match(drawn(svg, 'item-1'), /<g transform="translate\(2,1\.5\)"><path d="M-1 -1L1 -1L1 1L-1 1Z" fill="none"/)
    assert.deepEqual(groups(svg, 'item-1').flatMap(texts), ['Hot tub'])
  },
  'Exactly one report line for door-1\'s unknown operation, the symbols\' unknown-operation note; the reader writes none. door-1 is drawn closed with no movement mark (no arc, no arrow); the same door with no operation is drawn with its swing arc and no report line.': (r, svg) => {
    const lines = reportLines(r).filter(e => e.id === 'door-1')
    assert.deepEqual(lines.map(e => e.row), ['symbol'])
    assert.match(lines[0].message, /operation .* is not one of its own, so it is drawn closed with no movement mark/)
    const door = drawn(svg, 'door-1')
    assert.ok(attrs(door, 'data-ofp-part').includes('leaf'))
    assert.doesNotMatch(door, /data-ofp-part="(swing|swingOther|slideArrow|slideArrowInWall)"/)
    assert.doesNotMatch(door, /A\d/, 'no arc')
    // Closed: the leaf lies across the gap, inside the wall (w1 is 0.3 thick to its right, the frame's −y).
    const leaf = attrs(door, 'd').filter((_, i) => attrs(door, 'data-ofp-part')[i] === 'leaf').flatMap(d => pathPoints(d).flat())
    assert.ok(leaf.length > 0)
    for (const [, y] of leaf) assert.ok(y >= -0.3 - 1e-9 && y <= 1e-9, `leaf point at y ${y}`)
    // The converse: an ordinary door.
    const doc = JSON.parse(caseText('repair-unknown-enum.json')) as { openings: Array<Record<string, unknown>> }
    delete doc.openings[0].operation
    const ordinary = render(doc)
    assert.match(drawn(ordinary.svg ?? '', 'door-1'), /data-ofp-part="swing"/)
    assert.deepEqual(reportLines(ordinary).filter(e => e.id === 'door-1'), [])
  }
}

test('the expectations file is there, with an entry for every case in the pinned manifest and no other', () => {
  assert.ok(expectations, `${expectationsPath} is missing`)
  assert.deepEqual(Object.keys(expectations.cases).sort(), manifest.cases.map(c => c.file).sort())
})

test('each case\'s expect text matches the pinned manifest\'s', () => {
  assert.ok(expectations)
  for (const c of manifest.cases) assert.equal(expectations.cases[c.file]?.expect, c.expect, c.file)
})

test('every case that is not rejected has drawing checks, each implemented; later checks name a later stage', () => {
  assert.ok(expectations)
  assert.ok(Array.isArray(expectations.drawing) && Array.isArray(expectations.later))
  for (const d of expectations.drawing) {
    assert.ok(d.case in expectations.cases, `${d.case} is not a case`)
    assert.ok(d.check in DRAWING_CHECKS, `no implementation for ${d.case}: ${d.check}`)
  }
  assert.deepEqual(Object.keys(DRAWING_CHECKS).sort(), [...new Set(expectations.drawing.map(d => d.check))].sort(), 'an implemented check the file does not list')
  for (const c of manifest.cases.filter(c => c.reader === 'repair')) {
    assert.ok(expectations.drawing.some(d => d.case === c.file), `${c.file} has no drawing check`)
  }
  for (const l of expectations.later) {
    assert.ok(l.case in expectations.cases, `${l.case} is not a case`)
    assert.ok(l.stage === 'opening symbols' && typeof l.check === 'string' && l.check !== '', JSON.stringify(l))
  }
})

for (const c of manifest.cases) {
  test(`conformance case ${c.file}`, () => {
    assert.ok(expectations)
    const want = expectations.cases[c.file]
    assert.ok(want, `no expectation for ${c.file}`)
    const text = caseText(c.file)
    for (const result of [read(text), read(deepFreeze(JSON.parse(text) as object))]) {
      if (c.reader === 'reject') {
        assert.equal(result.report.rejected?.row, want.rejected)
        assert.equal(result.doc, undefined)
        assert.deepEqual(result.report.rendererFaults, [])
        continue
      }
      assert.equal(want.rejected, undefined)
      check(result, { repaired: [], dropped: [], ...want })
    }
    const result = render(text)
    if (c.reader === 'reject') { assert.equal(result.svg, undefined); return }
    const svg = result.svg ?? ''
    assert.match(svg, /<g data-ofp-id="[^"]*"><(path|rect|ellipse|g) /, 'the SVG holds a drawn element')
    for (const d of expectations.drawing.filter(d => d.case === c.file)) DRAWING_CHECKS[d.check](result, svg)
  })
}
