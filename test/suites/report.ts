// The loss report: its format; each sample's and each forward fixture's report
// against the expected report written from the format rules; the expected core
// values; the header-entry domain fixture, imported; the cross-check, shown to
// fill its catch-all when a declaration is withdrawn; and the import report's
// lines for what the file level notes.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { FORWARD_FIXTURES } from '../lib/fixture-ids.ts'
import { ConversionRefused, simpledraw } from '../../src/index.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import type { RebuildNotes } from '../../src/simpledraw/import/rebuild.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { crossCheck, importReport, refusedImportReport } from '../../src/simpledraw/report/build.ts'
import { DECLARATIONS, type EntryFacts } from '../../src/simpledraw/report/declarations.ts'
import { EXPORT_SECTIONS, IMPORT_SECTIONS, MAPPING_REVISION, counted, formatReport, reportBody } from '../../src/simpledraw/report/format.ts'
import { CATCH_ALL, KEPT_KINDS } from '../../src/simpledraw/report/kinds-export.ts'
import { IMPORT_KINDS } from '../../src/simpledraw/report/kinds-import.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
import { getAt } from '../../src/util/pointer.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'
const REPORTS = 'test/expected/reports'
const CORE_VALUES = 'test/expected/core-values'
const HEADER_OFF_DOMAIN = 'test/fixtures/file-level/header-off-domain'
const HEADER_OFF_DOMAIN_ORACLE = 'test/expected/file-level/header-off-domain.json'

// The two texts as lines, side by side where they first differ.
function sameText (what: string, got: string, want: string): void {
  if (got === want) return
  const g = got.split('\n')
  const w = want.split('\n')
  const at = g.findIndex((l, i) => l !== w[i])
  const i = at < 0 ? Math.min(g.length, w.length) : at
  fail(`${what}: differs at line ${i + 1}: got ${show(g[i])}, expected ${show(w[i])}\n--- got\n${got}--- expected\n${want}`)
}

// A drawing with nothing but a header, as the app writes one.
const header = (extra: JsonObject = {}): JsonObject => ({
  name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', data: {}, formatVersion: 4, ...extra
})
const point = (id: string, x: number, extra: JsonObject = {}): JsonObject => ({ id, type: 'point', x, y: 0, ...extra })

// An OFP file with only the canvas view, as the export writes one.
const ofpFile = (extra: JsonObject = {}): JsonObject => ({
  openfloorplan: '0.0.1',
  metadata: { name: 'Drawing' },
  displayUnits: 'm',
  views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }],
  defaultView: 'simpledraw.canvas',
  ...extra
})

const bodyOf = (text: string): string => reportBody(text)

// Each value an expected core-values file states, in the OFP file written.
function coreValues (c: CaseContext, what: string, ofp: JsonObject, rel: string): void {
  const want = c.readJson(rel) as { elements?: Record<string, Record<string, Json>>, noElements?: boolean }
  const byId = new Map<string, JsonObject>()
  for (const v of Object.values(ofp)) {
    if (!Array.isArray(v)) continue
    for (const el of v) if (isJsonObject(el) && typeof el.id === 'string' && !byId.has(el.id)) byId.set(el.id, el)
  }
  if (want.noElements === true) {
    const lists = Object.entries(ofp).filter(([k, v]) => Array.isArray(v) && k !== 'views' && v.length > 0).map(([k]) => k)
    check(lists.length === 0, `${what} has no elements, but its OFP holds ${lists.join(', ')}`)
  }
  for (const [id, values] of Object.entries(want.elements ?? {})) {
    const el = byId.get(id)
    if (el === undefined) fail(`${what}: no OFP element ${id}`)
    for (const [pointer, expected] of Object.entries(values)) {
      const got = getAt(el, pointer)
      if (isJsonObject(expected) && typeof expected.approx === 'number' && typeof expected.tol === 'number') {
        if (typeof got !== 'number' || Math.abs(got - expected.approx) > expected.tol + 1e-12) fail(`${what}: ${id}${pointer} is ${show(got)}, not within ${expected.tol} of ${expected.approx}`)
      } else if (!jsonEqual(got, expected)) fail(`${what}: ${id}${pointer} is ${show(got)}, expected ${show(expected)}`)
    }
    c.count(1)
  }
}

// What an import notes when nothing is wrong, for the import report's unit cases.
const quietNotes = (): RebuildNotes => ({
  ignored: [],
  ignoredParts: [],
  staleGuarded: [],
  dropped: [],
  repaired: [],
  conflicts: [],
  failed: [],
  attachmentsRemoved: [],
  notConverted: [],
  notCarried: [],
  canvas: { fromView: true, notABox: false, clamped: false, move: [0, 0] }
})
const names = { input: 'in.ofp.json', output: 'in.json' }
const importText = (notes: RebuildNotes, doc: JsonObject = ofpFile()): string => bodyOf(formatReport(importReport(notes, doc, names)))

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []

  // ---- Every sample and every forward fixture ----------------------------------------
  for (const [n, rel] of samplePaths(s.root)) {
    const base = path.basename(rel, '.json')
    cases.push({
      id: `sample/${n}/report`,
      run (c) {
        const want = c.readText(`${REPORTS}/${base}.txt`)
        const r = exporting(c.readText(rel), `sample ${n}`)
        sameText(`sample ${n}'s report`, bodyOf(r.reportText), want)
      }
    })
    if (fs.existsSync(path.join(s.root, CORE_VALUES, `${n}.json`))) {
      cases.push({
        id: `sample/${n}/core-values`,
        run (c) {
          const r = exporting(c.readText(rel), `sample ${n}`)
          coreValues(c, `sample ${n}`, r.ofp, `${CORE_VALUES}/${n}.json`)
        }
      })
    }
  }

  for (const id of Object.values(FORWARD_FIXTURES).flat()) {
    const rel = `${FORWARD}/${id}.json`
    const what = `forward fixture ${id}`
    cases.push(
      {
        id: `forward/${id}/round-trip`,
        run (c) {
          const text = c.readText(rel)
          const r = exporting(text, what)
          const back = importing(r.bytes, what)
          // What the load drops is not in the OFP file, so the round trip gives back
          // the input without it.
          const target = loadSimpleDraw(text).target
          if (canonicalJson(back.simpledraw) !== canonicalJson(target)) fail(`${what}: differs from the input as loaded at ${show(firstDifference(back.simpledraw, target))}`)
          const problems = notesProblems(back.notes)
          if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
        }
      },
      {
        id: `forward/${id}/validation`,
        run (c) {
          const r = exporting(c.readText(rel), what)
          const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
          if (!isClean(issues)) fail(`${what}: ${show(issues)}`)
        }
      },
      {
        id: `forward/${id}/report`,
        run (c) {
          const want = c.readText(`${REPORTS}/forward/${id}.txt`)
          const r = exporting(c.readText(rel), what)
          sameText(`${what}'s report`, bodyOf(r.reportText), want)
        }
      }
    )
  }
  cases.push({
    id: 'forward/sample-12-without-oblong/core-values',
    run (c) {
      const r = exporting(c.readText(`${FORWARD}/sample-12-without-oblong.json`), 'forward fixture sample-12-without-oblong')
      coreValues(c, 'forward fixture sample-12-without-oblong', r.ofp, `${CORE_VALUES}/forward/sample-12-without-oblong.json`)
    }
  })

  // ---- The header-entry domain, imported ----------------------------------------------
  cases.push({
    id: 'file-level/header-off-domain',
    run (c) {
      const oracle = c.readJson(HEADER_OFF_DOMAIN_ORACLE) as { report: string, move?: [number, number], canvas?: [number, number], repairs: string[], dropped: unknown[] }
      const expected = c.readJson(`${HEADER_OFF_DOMAIN}/expected.json`) as JsonObject
      const frozenReport = c.readText(`${HEADER_OFF_DOMAIN}/expected.loss-report.txt`)
      check(oracle.report === frozenReport, 'the fixture\'s expected report and its oracle\'s disagree')
      // A successful import has passed the load check on the file it wrote.
      const r = importing(c.readFixture(`${HEADER_OFF_DOMAIN}/input.ofp.json`), 'the header-domain fixture')
      if (canonicalJson(r.simpledraw) !== canonicalJson(expected)) fail(`the file imported differs from the expected one at ${show(firstDifference(r.simpledraw, expected))}`)
      if (oracle.move) check(jsonEqual(r.notes.canvas.move, oracle.move), `moved by ${show(r.notes.canvas.move)}, expected ${show(oracle.move)}`)
      if (oracle.canvas) check(jsonEqual([r.simpledraw.width, r.simpledraw.height], oracle.canvas), `canvas ${show([r.simpledraw.width, r.simpledraw.height])}, expected ${show(oracle.canvas)}`)
      const res = importOfp(c.readFixture(`${HEADER_OFF_DOMAIN}/input.ofp.json`))
      sameText('the header-domain fixture\'s report', bodyOf(res.reportText), oracle.report)
    }
  })

  // ---- The format ------------------------------------------------------------------------
  cases.push(
    {
      id: 'report/format/empty-sections',
      run () {
        const empty = formatReport({ direction: 'export', input: 'a', output: 'b', opening: [], sections: EXPORT_SECTIONS.map(title => ({ title, lines: [] })) })
        sameText('an empty export report', empty, `Loss report: a -> b\nMapping revision ${MAPPING_REVISION}\n\nLost\n  Nothing.\n\nKept in the file, but other tools won't show\n  Nothing.\n`)
        const r = exporting(header(), 'an empty drawing')
        sameText('an empty drawing\'s report', bodyOf(r.reportText), '\nLost\n  Nothing.\n\nKept in the file, but other tools won\'t show\n  Nothing.\n')
        const back = importOfp(r.bytes)
        check(back.ok, 'the empty drawing did not import')
        sameText('the empty drawing imported', bodyOf(back.reportText),
          'Canvas taken from the file\'s simpledraw.canvas view\n\nRepaired\n  Nothing.\n\nLost\n  Nothing.\n\nChanged to fit SimpleDraw\n  Nothing.\n')
      }
    },
    {
      id: 'report/format/singular-plural',
      run () {
        const lost = (points: JsonObject[]): string => bodyOf(exporting(header({ data: { points } }), 'drafts').reportText).split('\n')[2]
        sameText('one draft', lost([point('p-a', 0, { draft: true }), point('p-b', 1)]), '  1 unfinished, deleted or broken element, dropped as SimpleDraw drops it on load')
        sameText('two drafts', lost([point('p-a', 0, { draft: true }), point('p-b', 1, { delete: true })]), '  2 unfinished, deleted or broken elements, dropped as SimpleDraw drops them on load')
        const firstLost = (text: string): string => { const l = text.split('\n'); return l[l.indexOf('Lost') + 1] }
        const views = (n: number): string => firstLost(importText({ ...quietNotes(), notCarried: Array.from({ length: n }, (_, i) => ({ pointer: `/views/${i + 1}`, reason: '' })) },
          ofpFile({ views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { id: 'v-1' }, { id: 'v-2' }] })))
        sameText('one view', views(1), '  1 view: its rules and bounds')
        sameText('two views', views(2), '  2 views: their rules and bounds')
        check(counted(1, 'chair', 'chairs') === '1 chair' && counted(0, 'chair', 'chairs') === '0 chairs', 'counted() is not singular for one only')
      }
    },
    {
      id: 'report/format/ids-in-source-order',
      run () {
        // The load lists what it drops array by array in its own order; the report
        // lists the file's arrays in the file's order, then by index, five to a line.
        const file = header({
          data: {
            texts: [{ id: 't-z', type: 'text', x: 0, y: 0, fontSize: 0.1, draft: true }],
            points: ['p-f', 'p-e', 'p-d', 'p-c', 'p-b', 'p-a'].map((id, i) => point(id, i, { draft: true }))
          }
        })
        const r = exporting(file, 'drafts in two arrays')
        check(r.removed[0].list === 'points', 'the load no longer lists points first, so the case shows nothing')
        sameText('ids in source order', bodyOf(r.reportText).split('\n').slice(2, 5).join('\n'),
          '  7 unfinished, deleted or broken elements, dropped as SimpleDraw drops them on load\n      t-z p-f p-e p-d p-c\n      p-b p-a')
        const doc = ofpFile({ walls: [{ id: 'w-b' }, { id: 'w-a' }], openings: [{ id: 'o-1' }] })
        const notes = { ...quietNotes(), notConverted: [{ list: 'openings', index: 0, id: 'o-1', kind: 'opening' }, { list: 'walls', index: 1, id: 'w-a', kind: 'wall' }, { list: 'walls', index: 0, id: 'w-b', kind: 'wall' }] }
        sameText('OFP ids in file order', importText(notes, doc).split('\n').slice(6, 10).join('\n'),
          '  3 elements of a kind this version of the converter does not convert yet\n      w-b\n      w-a\n      o-1')
      }
    },
    {
      id: 'report/format/list-index-id',
      run () {
        const doc = ofpFile({ walls: [{ start: [0, 0], end: [1, 0] }, { id: 'w-2', start: [0, 0], end: [1, 0] }] })
        ;(doc.views as Json[]).push({ name: 'no id' })
        const r = importOfp(JSON.stringify(doc))
        check(r.ok, 'the file did not import')
        sameText('elements with no id', bodyOf(r.reportText),
          'Canvas taken from the file\'s simpledraw.canvas view\n\nRepaired\n  Nothing.\n\nLost\n  1 view: its rules and bounds\n      views[1]\n' +
          '  2 elements of a kind this version of the converter does not convert yet\n      walls[0]\n      w-2\n\nChanged to fit SimpleDraw\n  Nothing.\n')
      }
    }
  )

  // ---- The cross-check ------------------------------------------------------------------
  cases.push({
    id: 'report/cross-check/declaration-withdrawn',
    run () {
      const kept = (file: JsonObject, without?: string): string => {
        const declarations = without === undefined ? DECLARATIONS : DECLARATIONS.filter(d => d.id !== without)
        check(declarations.length === DECLARATIONS.length - (without === undefined ? 0 : 1), `no declaration ${without}`)
        const text = bodyOf(exporting(file, 'a drawing', { declarations }).reportText)
        return text.slice(text.indexOf('Kept in the file'))
      }
      const nothing = 'Kept in the file, but other tools won\'t show\n  Nothing.\n'
      const catchAll = (id: string): string => `Kept in the file, but other tools won't show\n  1 element with other SimpleDraw-only detail\n      ${id}\n`
      // A basic-mode drawing's mode is editor state; without that row, the header
      // goes to the catch-all.
      const basic = header({ mode: 'basic' })
      sameText('basic mode', kept(basic), nothing)
      sameText('basic mode, its row withdrawn', kept(basic, 'header/editor'), catchAll('(header)'))
      // A free point is a marker in the editor.
      const free = header({ data: { points: [point('p-free', 1)] } })
      sameText('a free point', kept(free), nothing)
      sameText('a free point, its row withdrawn', kept(free, 'file/free-point'), catchAll('p-free'))
      // A header key no row declares goes to the catch-all with every row in place.
      sameText('an undeclared header key', kept(header({ sparkle: true })), catchAll('(header)'))
      // A stored floor colour is 3D detail, and other drawing styles are not.
      sameText('a floor colour', kept(header({ drawingStyle3d: { floorColor: '#808080', handleColor: 'black' } })),
        'Kept in the file, but other tools won\'t show\n  The drawing\'s floor colour (3D detail)\n')
      sameText('no floor colour', kept(header({ drawingStyle3d: { handleColor: 'black' } })), nothing)
      // A floor colour the load drops is drawn as none: the same value.
      sameText('a floor colour the load drops', kept(header({ drawingStyle3d: { floorColor: 'not a colour' } })), nothing)
      // A row naming a kind excuses only an element that kind counted.
      const door: EntryFacts = {
        where: 'file-element', id: 'li-1', list: 'lineItems', path: [], original: { id: 'li-1', type: 'lineItem' }, loaded: { id: 'li-1', type: 'lineItem' }, file: header()
      }
      check(show([...crossCheck([door], new Map())]) === show(['li-1']), 'an entry declared under a kind that did not count it was excused')
      check(crossCheck([door], new Map([['openings', new Set(['li-1'])]])).size === 0, 'an entry declared under a kind that counted it went to the catch-all')
      // A stored floor colour is declared 3D detail, not "not listed": uncounted,
      // it goes to the catch-all.
      const style = header({ drawingStyle3d: { floorColor: '#808080' } })
      const floor: EntryFacts = { where: 'header', id: '(header)', path: ['drawingStyle3d', 'floorColor'], original: style, loaded: style, rebuilt: header({ drawingStyle3d: {} }), file: style }
      check(crossCheck([floor], new Map()).has('(header)'), 'an uncounted floor colour was excused')
      check(crossCheck([floor], new Map([['3D detail', new Set(['(header)'])]])).size === 0, 'a counted floor colour went to the catch-all')
    }
  })

  // ---- The import report's lines -------------------------------------------------------
  cases.push(
    {
      id: 'report/import/file-level-lines',
      run () {
        const doc = ofpFile({
          openfloorplan: '9.9',
          metadata: { name: 'Drawing', generator: 'x', author: 'y', northAngle: 10 },
          views: [{ id: 'simpledraw.canvas', bounds: [[0, 0], [10, 0], [10, 10], [0, 10]], name: 'Canvas' }, { id: 'v-other' }],
          defaultView: 'v-missing',
          sparkle: 1,
          walls: [{ id: 'w-1' }],
          extensions: { other: {}, simpledraw: {} }
        })
        const notes: RebuildNotes = {
          ...quietNotes(),
          otherVersion: '9.9',
          ignored: [{ part: 'set', pointer: '/data', reason: '' }, { part: 'order', pointer: 'saved', reason: '' }],
          ignoredParts: [{ part: 'elementz', reason: '' }],
          staleGuarded: ['/name', '/width', '/height'],
          dropped: [{ index: 0, id: 'l-on', reason: 'SimpleDraw would drop it on loading (missing point)' }, { index: 1, reason: 'it is not an object' }],
          conflicts: [{ pointer: '/p-1', first: 'w-1', other: 'w-2' }],
          failed: [{ carrier: 'w-3', reason: '' }],
          attachmentsRemoved: ['t-1'],
          notConverted: [{ list: 'walls', index: 0, id: 'w-1', kind: 'wall' }],
          notCarried: ['/metadata/generator', '/metadata/author', '/metadata/northAngle', '/views/0/name', '/views/1', '/defaultView', '/sparkle', '/extensions/other']
            .map(pointer => ({ pointer, reason: '' })),
          canvas: { fromView: true, notABox: true, clamped: true, move: [-5, -5] }
        }
        sameText('every file-level line', importText(notes, doc), [
          'Canvas taken from the file\'s simpledraw.canvas view',
          '',
          'Repaired',
          '  File says OFP version 9.9, which this converter does not know; read as 0.0.1',
          '  The default view names a view that does not exist; read as absent',
          '',
          'Lost',
          '  1 view: its rules and bounds',
          '      v-other',
          '  The simpledraw.canvas view\'s other properties (name)',
          '  The file\'s metadata other than its name and description (generator, author)',
          '  The north angle: SimpleDraw keeps north only on a compass, and the file has none',
          '  The file\'s properties OFP 0.0.1 does not define (sparkle)',
          '  The file\'s extensions from other tools (other)',
          '  2 elements whose SimpleDraw-only detail could not be restored',
          '      w-2',
          '      w-3',
          '  The drawing\'s name and canvas were changed by another tool; their original form was not restored',
          '  1 SimpleDraw-only element dropped, because another tool removed what it was on',
          '      l-on',
          '  1 text attachment to something that is not an item, dropped as SimpleDraw drops it on load',
          '      t-1',
          '  4 entries in the file\'s SimpleDraw extension ignored, because SimpleDraw could not use them',
          '  1 element of a kind this version of the converter does not convert yet',
          '      w-1',
          '',
          'Changed to fit SimpleDraw',
          '  Canvas taken from the box around the file\'s simpledraw.canvas view, which is not a rectangle on the axes',
          '  Canvas reduced to SimpleDraw\'s largest, 5000 m on a side',
          '  Drawing moved by (-5, -5) to centre it on SimpleDraw\'s canvas',
          ''
        ].join('\n'))
        // One guarded property; a compass that keeps north; a list that is not a list.
        const one = importText({ ...quietNotes(), staleGuarded: ['/description'], notCarried: [{ pointer: '/metadata/northAngle', reason: '' }, { pointer: '/walls', reason: '' }] },
          ofpFile({ compasses: [{ id: 'c-1' }], walls: {} }))
        const other = importText({ ...quietNotes(), notCarried: [{ pointer: '/views/1', reason: '' }, { pointer: '/defaultView', reason: '' }] },
          ofpFile({ views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { id: 'v-plan' }], defaultView: 'v-plan' }))
        sameText('another view as the default', other.split('\n').slice(6, 9).join('\n'),
          '  1 view: its rules and bounds\n      v-plan\n  The file\'s default view, v-plan: SimpleDraw opens on its canvas')
        sameText('one guarded property', one, [
          'Canvas taken from the file\'s simpledraw.canvas view', '', 'Repaired',
          '  1 element list written as something other than a list, read as absent', '      walls', '', 'Lost',
          '  The drawing\'s description was changed by another tool; its original form was not restored', '',
          'Changed to fit SimpleDraw', '  Nothing.', ''
        ].join('\n'))
        // Content the import does not place in the report is a converter bug, loudly.
        let threw = false
        try {
          importText({ ...quietNotes(), notCarried: [{ pointer: '/sparkle/x', reason: '' }] })
        } catch { threw = true }
        check(threw, 'a note the report has no line for was dropped silently')
      }
    },
    {
      id: 'report/import/refused',
      run () {
        const refused = (input: string): string => {
          const r = importOfp(input)
          check(!r.ok, `${show(input)} was not refused`)
          return bodyOf(r.reportText)
        }
        sameText('not JSON', refused('{'), '\nRefused\n  The file is not JSON; no SimpleDraw file was written\n')
        sameText('a list', refused('[]'), '\nRefused\n  The file is a JSON array, not a JSON object; no SimpleDraw file was written\n')
        sameText('a number', refused('3'), '\nRefused\n  The file is a JSON number, not a JSON object; no SimpleDraw file was written\n')
        sameText('no version', refused('{"metadata": {}}'), '\nRefused\n  The file has no openfloorplan version string; no SimpleDraw file was written\n')
        sameText('a converter bug', bodyOf(formatReport(refusedImportReport({ kind: 'converter-bug', reason: 'x' }, names))),
          '\nRefused\n  The converter could not write a file SimpleDraw would load (x); no SimpleDraw file was written\n')
      }
    },
    {
      id: 'report/api/names',
      run () {
        const sd = JSON.stringify(header())
        const first = (text: string): string => text.split('\n').slice(0, 2).join('\n')
        sameText('named', first(simpledraw.toOfp(sd, { sourceName: 'some/folder\\plan.json' }).reportText), `Loss report: plan.json -> plan.ofp.json\nMapping revision ${MAPPING_REVISION}`)
        const out = simpledraw.toOfp(sd)
        sameText('unnamed', first(out.reportText), `Loss report: input -> input.ofp.json\nMapping revision ${MAPPING_REVISION}`)
        const back = simpledraw.fromOfp(out.bytes, { sourceName: '/tmp/plan.ofp.json' })
        check(back.ok, 'the import failed')
        sameText('imported', first(back.reportText), `Loss report: plan.ofp.json -> plan.json\nMapping revision ${MAPPING_REVISION}`)
        sameText('unnamed import', first(simpledraw.fromOfp('{').reportText), `Loss report: input -> input.json\nMapping revision ${MAPPING_REVISION}`)
        try {
          simpledraw.toOfp('{"data": []}', { sourceName: 'bad.json' })
          fail('a file SimpleDraw would not load was converted')
        } catch (e) {
          if (!(e instanceof ConversionRefused)) throw e
          const lines = e.reportText.split('\n')
          sameText('refused', lines.slice(0, 4).join('\n'), `Loss report: bad.json -> bad.ofp.json\nMapping revision ${MAPPING_REVISION}\n\nRefused`)
          check(lines[4].startsWith('  SimpleDraw would not load this file: ') && lines[4].endsWith('; no OFP file was written') && lines.length === 6, `refused: ${show(lines)}`)
        }
      }
    },
    {
      id: 'report/tables/kinds',
      run (c) {
        check(KEPT_KINDS[KEPT_KINDS.length - 1].key === CATCH_ALL, 'the catch-all is not the last kept kind')
        check(new Set(KEPT_KINDS.map(k => k.key)).size === KEPT_KINDS.length, 'two export kinds share a key')
        check(new Set(IMPORT_KINDS.map(k => k.key)).size === IMPORT_KINDS.length, 'two import kinds share a key')
        check(new Set(DECLARATIONS.map(d => d.id)).size === DECLARATIONS.length, 'two declarations share an id')
        const sections = new Set<string>([...IMPORT_SECTIONS, 'Refused'])
        for (const k of IMPORT_KINDS) {
          check(sections.has(k.section), `${k.key}: section ${k.section}`)
          check(k.line !== undefined ? k.one === undefined && k.many === undefined : k.one !== undefined && k.many !== undefined, `${k.key} is neither a file kind nor an element kind`)
          c.count(1)
        }
        // Each section's kinds are contiguous, in the report's section order.
        const order = IMPORT_KINDS.map(k => k.section).filter((x, i, a) => i === 0 || a[i - 1] !== x)
        check(show(order) === show(['Refused', ...IMPORT_SECTIONS]), `sections in the table: ${show(order)}`)
        // Every kind a declaration names is a kind the report lists.
        const kinds = new Set(KEPT_KINDS.map(k => k.key))
        const named = [...c.readText('src/simpledraw/report/declarations.ts').matchAll(/kind\('([^']+)'\)/g)].map(m => m[1])
        check(named.length > 0, 'no declaration names a kind, so the check shows nothing')
        const unknown = named.filter(k => !kinds.has(k))
        check(unknown.length === 0, `declarations name kinds the report does not list: ${unknown.join(', ')}`)
      }
    }
  )
  return cases
}
