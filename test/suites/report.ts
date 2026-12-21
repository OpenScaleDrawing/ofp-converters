// The loss report: its format; each sample's and each forward fixture's report
// against the expected report written from the format rules; the expected core
// values; the header-entry domain fixture, imported; the cross-check, shown to
// fill its catch-all when a declaration is withdrawn, and each declaration's
// condition; the import report's lines for what the file level notes, and the
// order of their ids; escaping; and every refusal's report.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { FORWARD_FIXTURES } from '../lib/fixture-ids.ts'
import { ConversionRefused, simpledraw } from '../../src/index.ts'
import { ELEMENT_DEFS, checkOfp, isClean } from '../../src/ofp/checks.ts'
import { toOfpWithReport } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import type { RebuildNotes } from '../../src/simpledraw/import/rebuild.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { OFP_LIST_ORDER, ReportError, crossCheck, exportReport, fileLevelEntries, importReport, importSections, refusedImportReport } from '../../src/simpledraw/report/build.ts'
import { DECLARATIONS, type Declaration, type EntryFacts } from '../../src/simpledraw/report/declarations.ts'
import { EXPORT_SECTIONS, IMPORT_SECTIONS, MAPPING_REVISION, counted, formatReport, printable, reportBody } from '../../src/simpledraw/report/format.ts'
import { CATCH_ALL, KEPT_KEYS, KEPT_KINDS, LOST_ATTACHMENTS, LOST_DROPPED } from '../../src/simpledraw/report/kinds-export.ts'
import { IMPORT_KINDS } from '../../src/simpledraw/report/kinds-import.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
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
  repairs: [],
  lines: [],
  droppedElements: [],
  problems: [],
  ignored: [],
  ignoredParts: [],
  staleGuarded: [],
  dropped: [],
  repaired: [],
  changed: [],
  conflicts: [],
  failed: [],
  attachmentsRemoved: [],
  textsMoved: [],
  sizesFixed: [],
  notConverted: [],
  rotationsTooLarge: [],
  treadsClamped: [],
  order: [],
  notCarried: [],
  canvas: { fromView: 'simpledraw.canvas', notABox: false, clamped: false, move: [0, 0] }
})
const names = { input: 'in.ofp.json', output: 'in.json' }
const importText = (notes: RebuildNotes, doc: JsonObject = ofpFile()): string => bodyOf(formatReport(importReport(notes, doc, names)))

// The lines of a section of a report's text, without the section's title.
function sectionOf (text: string, title: string): string[] {
  const lines = text.split('\n')
  const at = lines.indexOf(title)
  if (at < 0) fail(`the report has no section ${title}:\n${text}`)
  const end = lines.indexOf('', at)
  return lines.slice(at + 1, end < 0 ? undefined : end)
}

// One residue entry of an element, for the declarations' cases: the element as
// stored and loaded, and as the rebuild wrote it.
function elementEntry (list: string, el: JsonObject, path: string[], more: { loaded?: JsonObject, rebuilt?: JsonObject, file?: JsonObject, loadedFile?: JsonObject } = {}): EntryFacts {
  const file = more.file ?? header({ data: { [list]: [el] } })
  return { where: 'element', id: el.id as string, list, path, original: el, loaded: more.loaded ?? el, rebuilt: more.rebuilt, file, loadedFile: more.loadedFile ?? file }
}
const excused = (e: EntryFacts, listed: Map<string, Set<string>> = new Map()): boolean => crossCheck([e], listed).size === 0
const item = (itemType: string, attrs: JsonObject, extra: JsonObject = {}): JsonObject => ({ id: 'i-1', type: 'item', itemType, x: 0, y: 0, ...extra, itemAttributes: attrs })
const door = (attrs: JsonObject): JsonObject => ({ id: 'li-1', type: 'lineItem', itemType: 'door', line: 'l-1', itemAttributes: attrs })

// What a forward fixture's round trip must also show, beyond giving back the input
// as loaded, worked out from the input by hand.
const ROUND_TRIP_ALSO: Record<string, (input: JsonObject, ofp: JsonObject, back: JsonObject) => void> = {
  // Its three texts are attached to a missing item, with a dependency that is
  // missing, and to a wall: the load drops all three attachments. Each is written
  // where it stands, unattached, and the round trip gives back the input with
  // exactly those three attachments deleted.
  'attachment-dropped-on-load': (input, ofp, back) => {
    const want = clone(input)
    const texts = (want.data as JsonObject).texts as JsonObject[]
    check(texts.length === 3 && texts.every(t => isJsonObject(t.attachment)), 'the fixture no longer holds three attached texts')
    for (const t of texts) delete t.attachment
    if (canonicalJson(back) !== canonicalJson(want)) fail(`differs from the input less its three attachments at ${show(firstDifference(back, want))}`)
    const labels = (Array.isArray(ofp.labels) ? ofp.labels : []) as JsonObject[]
    for (const t of (input.data as JsonObject).texts as JsonObject[]) {
      const l = labels.find(x => x.id === t.id)
      check(l !== undefined && l.attachment === undefined && jsonEqual(l.position, [t.x, t.y]), `${t.id as string} is written as ${show(l)}, not at its own position unattached`)
    }
  }
}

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
          ROUND_TRIP_ALSO[id]?.(c.parseJson(text, rel) as JsonObject, r.ofp, back.simpledraw)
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
        // The report lists ids by the format's order of `data`'s arrays, whatever
        // order the file's keys are in, then by index, five to a line.
        const file = header({
          data: {
            texts: [{ id: 't-z', type: 'text', x: 0, y: 0, fontSize: 0.1, draft: true }],
            points: ['p-f', 'p-e', 'p-d', 'p-c', 'p-b', 'p-a'].map((id, i) => point(id, i, { draft: true }))
          }
        })
        const r = exporting(file, 'drafts in two arrays')
        sameText('ids in source order', bodyOf(r.reportText).split('\n').slice(2, 5).join('\n'),
          '  7 unfinished, deleted or broken elements, dropped as SimpleDraw drops them on load\n      p-f p-e p-d p-c p-b\n      p-a t-z')
        // OFP ids follow OFP's fixed list order (worktops after items), whatever
        // order the file's keys are in, then position in the list.
        const doc = ofpFile({ worktops: [{ id: 'k-1' }], openings: [{ id: 'o-1' }], items: [{ id: 'i-1' }], stairs: [{ id: 's-1' }], walls: [{ id: 'w-b' }, { id: 'w-a' }] })
        const notes = {
          ...quietNotes(),
          notConverted: [['worktops', 'k-1', 0], ['openings', 'o-1', 0], ['items', 'i-1', 0], ['stairs', 's-1', 0], ['walls', 'w-a', 1], ['walls', 'w-b', 0]]
            .map(([list, id, index]) => ({ list: list as string, index: index as number, id: id as string, kind: 'x' }))
        }
        sameText('OFP ids in list order', importText(notes, doc).split('\n').slice(6, 13).join('\n'),
          '  6 elements of a kind this version of the converter does not convert yet\n      w-b\n      w-a\n      o-1\n      s-1\n      i-1\n      k-1')
        // The same file with its keys in another order gives the same report.
        const reordered = ofpFile({ walls: doc.walls, stairs: doc.stairs, items: doc.items, openings: doc.openings, worktops: doc.worktops })
        sameText('OFP ids whatever the key order', importText(notes, reordered), importText(notes, doc))
        // List names and the keys a line lists are in code point order (U+FF01 before
        // U+1F600, which UTF-16 order reverses), so two files that differ only in key
        // order report the same.
        const bounds = [[-5, -5], [5, -5], [5, 5], [-5, 5]]
        const keys = (reverse: boolean): string => {
          const o = (entries: [string, Json][]): JsonObject => Object.fromEntries(reverse ? [...entries].reverse() : entries)
          const file = o([
            ['openfloorplan', '0.0.1'],
            ['views', [o([['id', 'simpledraw.canvas'], ['bounds', bounds], ['zeta', 1], ['Name', 2]])]],
            ['walls', 1], ['openings', 2], ['zeta', 1], ['alpha', 2], ['\u00e9', 3], ['\u{1f600}', 4], ['\uff01', 5],
            ['metadata', o([['name', 'D'], ['m2', 1], ['m1', 2]])],
            ['extensions', o([['b', {}], ['a', {}]])]
          ])
          const r = importOfp(JSON.stringify(file))
          if (!r.ok) fail(`the file did not import: ${r.reason}`)
          return bodyOf(r.reportText)
        }
        sameText('a file\'s report whatever its key order', keys(true), keys(false))
        const lines = keys(false).split('\n')
        for (const want of ['      openings', '  The simpledraw.canvas view\'s other properties (Name, zeta)', '  The file\'s metadata other than its name and description (m1, m2)',
          '  The file\'s properties OFP 0.0.1 does not define (alpha, zeta, \u00e9, \uff01, \u{1f600})', '  The file\'s extensions from other tools (a, b)']) {
          check(lines.includes(want), `no line ${show(want)} in\n${lines.join('\n')}`)
        }
        check(lines.indexOf('      openings') + 1 === lines.indexOf('      walls'), `list names not in code point order:\n${lines.join('\n')}`)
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
          'Canvas taken from the file\'s simpledraw.canvas view\n\nRepaired\n' +
          '  1 view missing a required property, or with one of the wrong type, dropped\n      views[1]\n' +
          '  2 walls missing a required property, or with one of the wrong type, dropped\n      walls[0]\n      w-2\n\n' +
          // The view the repairs dropped is listed there only, not again as lost.
          'Lost\n  Nothing.\n\nChanged to fit SimpleDraw\n  Nothing.\n')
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
      // An element array with nothing in it draws what an absent one does, whether the
      // file holds it empty or the load empties it; without that row, the catch-all.
      const draftOnly = header({ data: { points: [point('p-a', 0), point('p-b', 1)], lines: [{ id: 'l-a', type: 'line', start: 'p-a', end: 'p-b', draft: true }] } })
      const empty = header({ data: { lines: [] } })
      for (const [what, file] of [['a draft-only line', draftOnly], ['an empty lines array', empty]] as [string, JsonObject][]) {
        sameText(what, kept(file), nothing)
        sameText(`${what}, its row withdrawn`, kept(file, 'header/empty-list'), catchAll('(header)'))
      }
      sameText('a draft-only line is lost', sectionOf(bodyOf(exporting(draftOnly, 'a draft-only line').reportText), 'Lost').join('\n'),
        '  1 unfinished, deleted or broken element, dropped as SimpleDraw drops it on load\n      l-a')
      // A list the rebuild leaves out is the same value only while it is empty.
      // An empty array of `data` that is not an element array is not declared.
      const listEntry = (key: string, value: Json): EntryFacts => {
        const file = header({ data: { [key]: value } })
        return { where: 'header', id: '(header)', path: ['data', key], original: file, loaded: file, rebuilt: header(), file, loadedFile: file }
      }
      check(crossCheck([listEntry('lines', [])], new Map()).size === 0, 'an empty list went to the catch-all')
      check(crossCheck([listEntry('lines', [{ id: 'l-a' }])], new Map()).has('(header)'), 'a list with something in it was excused')
      check(crossCheck([listEntry('sparkle', [])], new Map()).has('(header)'), 'an empty array that is not an element array was excused')
      // A header key no row declares goes to the catch-all with every row in place.
      sameText('an undeclared header key', kept(header({ sparkle: true })), catchAll('(header)'))
      // Header keys the app does not read; without that row, the catch-all.
      for (const extra of [{ precision: 3 }, { data: { saved: true } }] as JsonObject[]) {
        sameText(`not read: ${show(extra)}`, kept(header(extra)), nothing)
        sameText(`not read: ${show(extra)}, its row withdrawn`, kept(header(extra), 'header/not-read'), catchAll('(header)'))
      }
      // A guarded property stored as null is not absent: the rebuild's "" is not the
      // same value.
      sameText('a description of null', kept(header({ description: null })), catchAll('(header)'))
      // A stored floor colour is 3D detail, and so are the kitchen units' carcass and
      // handle colours, which no core value carries; other drawing styles are not.
      const styleLine = (words: string): string => `Kept in the file, but other tools won't show\n  The drawing's ${words} (3D detail)\n`
      sameText('a floor colour', kept(header({ drawingStyle3d: { floorColor: '#808080', worktopColor: 'black' } })), styleLine('floor colour'))
      sameText('a handle colour', kept(header({ drawingStyle3d: { handleColor: 'black' } })), styleLine('unit handle colour'))
      sameText('a carcass colour', kept(header({ drawingStyle3d: { carcassColor: 'red', cabinetDoorColor: 'grey' } })), styleLine('unit carcass colour'))
      sameText('a floor and a handle colour', kept(header({ drawingStyle3d: { floorColor: '#808080', handleColor: 'black' } })), styleLine('floor and unit handle colours'))
      sameText('all three', kept(header({ drawingStyle3d: { handleColor: 'black', carcassColor: 'red', floorColor: '#808080' } })), styleLine('floor, unit carcass and unit handle colours'))
      // Without that row, the colour is still counted, and its entry goes to the
      // catch-all.
      sameText('a carcass colour, its row withdrawn', kept(header({ drawingStyle3d: { carcassColor: 'red' } }), 'header/drawing-style-3d'),
        'Kept in the file, but other tools won\'t show\n  The drawing\'s unit carcass colour (3D detail)\n  1 element with other SimpleDraw-only detail\n      (header)\n')
      sameText('no such colour', kept(header({ drawingStyle3d: { worktopColor: 'black', cabinetDoorColor: 'grey', sanitarywareColor: 'white', doorLeafColor: 'grey', windowColor: 'white' } })), nothing)
      // A floor colour the load drops is drawn as none: the same value.
      sameText('a floor colour the load drops', kept(header({ drawingStyle3d: { floorColor: 'not a colour' } })), nothing)
      // A row naming a kind excuses only an element that kind counted.
      const door: EntryFacts = {
        where: 'file-element', id: 'li-1', list: 'lineItems', path: [], original: { id: 'li-1', type: 'lineItem' }, loaded: { id: 'li-1', type: 'lineItem' }, file: header()
      }
      check(show([...crossCheck([door], new Map())]) === show(['li-1']), 'an entry declared under a kind that did not count it was excused')
      check(show([...crossCheck([door], new Map([['openings', new Set(['li-other'])]]))]) === show(['li-1']), 'an entry declared under a kind that counted another element was excused')
      check(crossCheck([door], new Map([['openings', new Set(['li-1'])]])).size === 0, 'an entry declared under a kind that counted it went to the catch-all')
      // A stored floor colour is declared 3D detail, not "not listed": uncounted,
      // it goes to the catch-all.
      const style = header({ drawingStyle3d: { floorColor: '#808080' } })
      const floor: EntryFacts = { where: 'header', id: '(header)', path: ['drawingStyle3d', 'floorColor'], original: style, loaded: style, rebuilt: header({ drawingStyle3d: {} }), file: style }
      check(crossCheck([floor], new Map()).has('(header)'), 'an uncounted floor colour was excused')
      check(crossCheck([floor], new Map([['3D detail', new Set(['(header)'])]])).size === 0, 'a counted floor colour went to the catch-all')
      // So is a stored handle colour.
      const handles = header({ drawingStyle3d: { handleColor: 'black' } })
      const handle: EntryFacts = { where: 'header', id: '(header)', path: ['drawingStyle3d', 'handleColor'], original: handles, loaded: handles, rebuilt: header({ drawingStyle3d: {} }), file: handles }
      check(crossCheck([handle], new Map()).has('(header)'), 'an uncounted handle colour was excused')
      // Every header entry is cross-checked, those the rebuild adds as well as those
      // it sets.
      const unset = fileLevelEntries({ target: header(), loaded: header(), rebuiltHeader: header(), header: { set: {}, unset: ['/sparkle'] }, elements: [], listOf: () => undefined })
      check(show(unset.map(e => e.path)) === show([['sparkle']]), `unset header entries: ${show(unset.map(e => e.path))}`)
      check(crossCheck(unset, new Map()).has('(header)'), 'an undeclared header entry the rebuild adds was excused')
    }
  })

  // ---- Which rows claim an entry ------------------------------------------------------
  cases.push({
    id: 'report/cross-check/kind-rows-claim',
    run () {
      const e: EntryFacts = { where: 'header', id: '(header)', path: ['x'], original: header(), loaded: header(), file: header() }
      const always = (id: string, v: ReturnType<Declaration['declare']>, ...kinds: string[]): Declaration => ({ id, kinds, declare: () => v })
      const free = always('free', { notListed: 'a reason' })
      const claim = always('claim', { kind: 'openings' }, 'openings')
      const other = always('other', { kind: 'staircases' }, 'staircases')
      // A row naming a kind claims the entry: a "not listed" row does not excuse it.
      check(crossCheck([e], new Map(), [free, claim]).has('(header)'), 'a "not listed" row excused an entry a kind row claims')
      check(crossCheck([e], new Map([['openings', new Set(['(header)'])]]), [free, claim]).size === 0, 'an entry its kind counted went to the catch-all')
      check(crossCheck([e], new Map(), [free]).size === 0, 'an entry only a "not listed" row holds for went to the catch-all')
      // Two kind rows: both kinds must count it.
      check(crossCheck([e], new Map([['openings', new Set(['(header)'])]]), [claim, other]).has('(header)'), 'an entry one of its two kinds did not count was excused')
      check(crossCheck([e], new Map([['openings', new Set(['(header)'])], ['staircases', new Set(['(header)'])]]), [claim, other]).size === 0, 'an entry both its kinds counted went to the catch-all')
      // A row naming a kind it does not list, or one the report does not have, is a
      // converter bug.
      for (const bad of [always('bad', { kind: 'openings' }), always('bad', { kind: 'nonsense' }, 'nonsense'), always('bad', { kind: CATCH_ALL }, CATCH_ALL)]) {
        let threw = false
        try { crossCheck([e], new Map(), [bad]) } catch (err) { if (!(err instanceof ReportError)) throw err; threw = true }
        check(threw, `a row naming ${show(bad.declare(e))} with kinds ${show(bad.kinds)} did not throw`)
      }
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
          dropped: [{ index: 0, id: 'l-on', reason: 'SimpleDraw would drop it on loading (missing point)', byLoad: true }, { index: 1, reason: 'it is not an object', byLoad: false }],
          conflicts: [{ pointer: '/p-1', first: 'w-1', other: 'w-2' }],
          failed: [{ carrier: 'w-3', reason: '' }],
          attachmentsRemoved: ['t-1'],
          sizesFixed: ['t-2'],
          notConverted: [{ list: 'walls', index: 0, id: 'w-1', kind: 'wall' }],
          notCarried: ['/metadata/generator', '/metadata/author', '/metadata/northAngle', '/displayUnits', '/views/0/name', '/views/1', '/defaultView', '/sparkle', '/extensions/other']
            .map(pointer => ({ pointer, reason: '' })),
          canvas: { fromView: 'simpledraw.canvas', notABox: true, clamped: true, move: [-5, -5] }
        }
        sameText('every file-level line', importText(notes, doc), [
          'Canvas taken from the file\'s simpledraw.canvas view',
          '',
          'Repaired',
          '  File says OFP version 9.9, which this converter does not know; read as 0.0.1',
          '  The file\'s displayUnits is not a value OFP 0.0.1 allows there; read as absent',
          '  The default view names a view that does not exist; read as absent',
          '',
          'Lost',
          '  1 view: its rules and bounds',
          '      v-other',
          '  The simpledraw.canvas view\'s other properties (name)',
          '  The file\'s metadata other than its name and description (author, generator)',
          '  The north angle: SimpleDraw keeps north only on a compass, and the file has none',
          '  The file\'s properties OFP 0.0.1 does not define (sparkle)',
          '  The file\'s extensions from other tools (other)',
          '  2 elements whose SimpleDraw-only detail could not be restored',
          '      w-2',
          '      w-3',
          '  1 label whose sizes are now fixed text, because the element it read was changed or removed',
          '      t-2',
          '  The drawing\'s name and canvas were changed by another tool; their original form was not restored',
          '  1 SimpleDraw-only element dropped, because another tool removed what it was on',
          '      l-on',
          '  1 SimpleDraw-only element dropped, because SimpleDraw could not use it',
          '      elements[1]',
          '  1 text attachment to something that is not an item, dropped as SimpleDraw drops it on load',
          '      t-1',
          '  3 entries in the file\'s SimpleDraw extension ignored, because SimpleDraw could not use them',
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
        const other = importText({ ...quietNotes(), notCarried: [{ pointer: '/views/1', reason: '' }] },
          ofpFile({ views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { id: 'v-plan' }], defaultView: 'v-plan' }))
        // The guarded properties are named in the report's order, whatever order the
        // file residue's entries are in.
        const guarded = (stale: string[]): string => sectionOf(importText({ ...quietNotes(), staleGuarded: stale }), 'Lost').join('\n')
        sameText('guarded properties in the report\'s order', guarded(['/height', '/units', '/name']), guarded(['/name', '/units', '/height']))
        sameText('guarded properties named', guarded(['/height', '/units', '/name']), '  The drawing\'s name, units and canvas were changed by another tool; their original form was not restored')
        // A default view with no bounds has no line of its own: it is a view like any other.
        sameText('another view as the default', sectionOf(other, 'Lost').join('\n'), '  1 view: its rules and bounds\n      v-plan')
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
        // An OFP file named like its output is not named as its own output.
        for (const [name, output] of [['plan.json', 'plan.simpledraw.json'], ['Plan.JSON', 'Plan.simpledraw.json'], ['plan', 'plan.json']]) {
          sameText(`imported from ${name}`, first(simpledraw.fromOfp(out.bytes, { sourceName: name }).reportText), `Loss report: ${name} -> ${output}\nMapping revision ${MAPPING_REVISION}`)
        }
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
        // Every kind a declaration may name is a kind the report lists, other than
        // the catch-all; the cross-check refuses a verdict naming any other.
        const named = DECLARATIONS.flatMap(d => d.kinds)
        check(named.length > 0, 'no declaration names a kind, so the check shows nothing')
        const unknown = named.filter(k => !KEPT_KEYS.has(k) || k === CATCH_ALL)
        check(unknown.length === 0, `declarations name kinds the report does not list: ${unknown.join(', ')}`)
        // The converter's own wording holds nothing the report would escape.
        const wordings = [...IMPORT_KINDS.flatMap(k => [k.line, k.one, k.many]), ...[...KEPT_KINDS, LOST_DROPPED, LOST_ATTACHMENTS].flatMap(k => [k.one, k.many]), ...IMPORT_SECTIONS, ...EXPORT_SECTIONS]
          .filter((w): w is string => w !== undefined)
        const escaped = wordings.filter(w => printable(w) !== w)
        check(escaped.length === 0, `wordings that would be escaped: ${show(escaped)}`)
        // OFP's list order holds every OFP list.
        const lists = [...Object.keys(ELEMENT_DEFS), 'levels', 'views']
        check(lists.every(l => OFP_LIST_ORDER.includes(l)) && OFP_LIST_ORDER.length === lists.length, `OFP's list order: ${show(OFP_LIST_ORDER)}`)
      }
    }
  )

  // ---- Each declaration matches what the mapping names, and holds on its condition ---
  cases.push({
    id: 'report/cross-check/declarations',
    run () {
      const yes = (what: string, e: EntryFacts, listed?: Map<string, Set<string>>): void => check(excused(e, listed), `${what}: went to the catch-all`)
      const no = (what: string, e: EntryFacts, listed?: Map<string, Set<string>>): void => check(!excused(e, listed), `${what}: was excused`)
      const counted_ = (kind: string, id = 'i-1'): Map<string, Set<string>> => new Map([[kind, new Set([id])]])
      const attrs = (el: JsonObject, a: JsonObject): JsonObject => ({ ...el, itemAttributes: { ...(el.itemAttributes as JsonObject), ...a } })
      const without = (el: JsonObject, key: string): JsonObject => { const a = { ...(el.itemAttributes as JsonObject) }; delete a[key]; return { ...el, itemAttributes: a } }

      // A key on an element type its row does not name is not declared.
      const stovetop = item('stovetop', { rings: 4 })
      yes('rings on a stovetop, counted', elementEntry('items', stovetop, ['itemAttributes', 'rings'], { rebuilt: without(stovetop, 'rings') }), counted_('hob burners'))
      no('rings on a stovetop, not counted', elementEntry('items', stovetop, ['itemAttributes', 'rings'], { rebuilt: without(stovetop, 'rings') }))
      const hood = item('extractorHood', { rings: 4 })
      yes('rings on a hood', elementEntry('items', hood, ['itemAttributes', 'rings'], { rebuilt: without(hood, 'rings') }))
      const oven = item('oven', { rings: 4 })
      no('rings on an oven', elementEntry('items', oven, ['itemAttributes', 'rings'], { rebuilt: without(oven, 'rings') }))
      const cupboard = item('cupboard', { hinge: 'left' })
      yes('hinge left on a cupboard', elementEntry('items', cupboard, ['itemAttributes', 'hinge'], { rebuilt: without(cupboard, 'hinge') }))
      const bed = item('bed', { hinge: 'left' })
      no('hinge left on a bed', elementEntry('items', bed, ['itemAttributes', 'hinge'], { rebuilt: without(bed, 'hinge') }))
      const ovenMark = item('oven', { applianceId: 'none' })
      yes('applianceId on an oven', elementEntry('items', ovenMark, ['itemAttributes', 'applianceId'], { rebuilt: without(ovenMark, 'applianceId') }))
      const sofa = item('sofa', { applianceId: 'none' })
      no('applianceId on a sofa', elementEntry('items', sofa, ['itemAttributes', 'applianceId'], { rebuilt: without(sofa, 'applianceId') }))
      // An electrical item's text is the electrical symbols kind's, not an appliance's.
      const socket = item('electricalOutletDuplex', { text: 'A' })
      no('text on an electrical item not counted', elementEntry('items', socket, ['itemAttributes', 'text'], { rebuilt: without(socket, 'text') }))
      yes('text on an electrical item counted', elementEntry('items', socket, ['itemAttributes', 'text'], { rebuilt: without(socket, 'text') }), counted_('electrical symbols'))
      const bedFronts = item('bed', { doors: 0 })
      no('doors on a bed', elementEntry('items', bedFronts, ['itemAttributes', 'doors'], { rebuilt: without(bedFronts, 'doors') }))
      const sideboard = item('sideboard', { doors: 0 })
      yes('no doors on a sideboard', elementEntry('items', sideboard, ['itemAttributes', 'doors'], { rebuilt: without(sideboard, 'doors') }))
      const sofaDrawers = item('sofa', { drawers: 3 })
      no('drawers on a sofa, even counted', elementEntry('items', sofaDrawers, ['itemAttributes', 'drawers'], { rebuilt: without(sofaDrawers, 'drawers') }), counted_('3D detail'))
      const chest = item('drawers', { drawers: 3 })
      yes('drawers on a chest of drawers, counted', elementEntry('items', chest, ['itemAttributes', 'drawers'], { rebuilt: without(chest, 'drawers') }), counted_('3D detail'))

      // Doors: the "same value" conditions in full.
      const sliding = door({ doorKind: 'slidingFront', offset: 0.2 })
      yes('offset on a slidingFront door', elementEntry('lineItems', sliding, ['itemAttributes', 'offset'], { rebuilt: door({ doorKind: 'slidingFront' }) }))
      const pocket = door({ doorKind: 'pocket', offset: 0.2 })
      no('offset on a pocket door', elementEntry('lineItems', pocket, ['itemAttributes', 'offset'], { rebuilt: door({ doorKind: 'pocket' }) }))
      const capped = door({ percentOpen: 80, offset: 0.1 })
      yes('a capped percentOpen', elementEntry('lineItems', capped, ['itemAttributes', 'percentOpen'], { rebuilt: door({ offset: 0.1 }) }))
      const uncapped = door({ percentOpen: 80, offset: 0 })
      no('percentOpen 80 with no offset, written back as 50', elementEntry('lineItems', uncapped, ['itemAttributes', 'percentOpen'], { rebuilt: door({ offset: 0 }) }))
      const cappedPocket = door({ doorKind: 'pocket', percentOpen: 80, offset: 0.1 })
      const cappedOther = door({ percentOpen: 95, offset: 0.2 })
      no('percentOpen 95 with an offset, written back as 30', elementEntry('lineItems', cappedOther, ['itemAttributes', 'percentOpen'], { rebuilt: door({ percentOpen: 30, offset: 0.2 }) }))
      no('percentOpen 80 on a pocket door, written back as 50', elementEntry('lineItems', cappedPocket, ['itemAttributes', 'percentOpen'], { rebuilt: door({ doorKind: 'pocket', offset: 0.1 }) }))

      // Colours compare as colours.
      const text = (color: string): JsonObject => ({ id: 't-1', type: 'text', x: 0, y: 0, content: 'a', color })
      for (const [stored, rebuilt] of [['white', '#ffffff'], ['red', '#ff0000'], ['#F00', '#ff0000'], ['RED', 'red'], ['DarkSeaGreen', '#8fbc8f']]) {
        yes(`text colour ${stored} against ${rebuilt}`, elementEntry('texts', text(stored), ['color'], { rebuilt: text(rebuilt) }))
      }
      for (const [stored, rebuilt] of [['#ffffff80', '#ffffff'], ['#fff8', '#ffffff'], ['red', '#fe0000']]) {
        no(`text colour ${stored} against ${rebuilt}`, elementEntry('texts', text(stored), ['color'], { rebuilt: text(rebuilt) }))
      }
      const bath = item('bath', { colors3d: { body: 'White' } })
      yes('a 3D colour named for the same colour', elementEntry('items', bath, ['itemAttributes', 'colors3d', 'body'], { rebuilt: item('bath', { colors3d: { body: '#ffffff' } }) }))

      // Same encoding, only where the mapping says.
      const p1 = { id: 'p-1', type: 'point', x: 0, y: 0 }
      const p2 = { id: 'p-2', type: 'point', x: 1, y: 0 }
      const offsetLine = { id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', outsideWidth: 0.1, insideWidth: 0 }
      const evenLine = { id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', outsideWidth: 0.1, insideWidth: 0.1 }
      const wall = { id: 'l-2', type: 'line', lineType: 'externalWall', start: 'p-1', end: 'p-3' }
      const fileOf = (lines: JsonObject[]): JsonObject => header({ data: { points: [p1, p2], lines } })
      const pointEntry = (file: JsonObject, loadedFile = file): EntryFacts => elementEntry('points', p1, ['x'], { rebuilt: { ...p1, x: 0.05 }, file, loadedFile })
      yes('a point only an offset plain line ends', pointEntry(fileOf([offsetLine])))
      no('a point an offset plain line and a wall end', pointEntry(fileOf([offsetLine, wall])))
      no('a point only an even plain line ends', pointEntry(fileOf([evenLine])))
      no('a point whose offset line the load drops', pointEntry(fileOf([{ ...offsetLine, draft: true }]), fileOf([])))
      yes('the widths of an offset plain line', elementEntry('lines', offsetLine, ['insideWidth'], { rebuilt: { ...offsetLine, insideWidth: 0.05 } }))
      no('the widths of an even plain line', elementEntry('lines', evenLine, ['insideWidth'], { rebuilt: { ...evenLine, insideWidth: 0.05 } }))
      const plain = { id: 'l-1', type: 'line', start: 'p-1', end: 'p-2' }
      yes('a reversed plain line', elementEntry('lines', plain, ['start'], { rebuilt: { ...plain, start: 'p-2', end: 'p-1' } }))
      no('a plain line with another start', elementEntry('lines', plain, ['start'], { rebuilt: { ...plain, start: 'p-3' } }))
      const tokens = { id: 't-1', type: 'text', x: 0, y: 0, content: 'Width {w}', reference: 'i-1' }
      yes('content with tokens', elementEntry('texts', tokens, ['content'], { rebuilt: { ...tokens, content: 'Width 1 m' } }))
      const noRef = { id: 't-1', type: 'text', x: 0, y: 0, content: 'Width {w}' }
      const refNoTokens = { id: 't-1', type: 'text', x: 0, y: 0, content: 'Kitchen', reference: 'i-1' }
      no('content with a reference and no tokens', elementEntry('texts', refNoTokens, ['content'], { rebuilt: { ...refNoTokens, content: 'Kitchen 2' } }))
      no('content with braces and no reference', elementEntry('texts', noRef, ['content'], { rebuilt: { ...noRef, content: 'Width' } }))

      // An absent dashScale is the default length, 3.
      const dashed = { id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', strokeStyle: 'dashed' }
      yes('an absent dashScale against 3', elementEntry('lines', dashed, ['dashScale'], { rebuilt: { ...dashed, dashScale: 3 } }))
      no('a dashScale of 2, not counted', elementEntry('lines', { ...dashed, dashScale: 2 }, ['dashScale'], { rebuilt: dashed }))

      // Angles: an item's in radians modulo a full turn; an arc's in degrees.
      const turned = item('bed', {}, { angle: 2 * Math.PI + 0.1 })
      yes('an angle a full turn round', elementEntry('items', turned, ['angle'], { rebuilt: { ...turned, angle: 0.1 } }))
      no('an angle 0.01 rad off', elementEntry('items', turned, ['angle'], { rebuilt: { ...turned, angle: 0.11 } }))
      no('an angle a full turn and 3 rad off', elementEntry('items', turned, ['angle'], { rebuilt: { ...turned, angle: -2.9 } }))
      const arc = item('ellipse', { angleStart: 10.0004, angleEnd: 90 })
      yes('an arc angle within 0.0005 degrees', elementEntry('items', arc, ['itemAttributes', 'angleStart'], { rebuilt: attrs(arc, { angleStart: 10 }) }))
      no('an arc angle a full turn round', elementEntry('items', arc, ['itemAttributes', 'angleStart'], { rebuilt: attrs(arc, { angleStart: 10.0004 - 360 }) }))
      // Both of an arc's angles a full turn round is the same arc.
      const turnedArc = item('ellipse', { angleStart: 400.0004, angleEnd: 460 })
      for (const k of ['angleStart', 'angleEnd']) {
        yes(`${k} of an arc a full turn round at both ends`, elementEntry('items', turnedArc, ['itemAttributes', k], { rebuilt: attrs(turnedArc, { angleStart: 40, angleEnd: 100 }) }))
        yes(`${k} of an arc two turns round at both ends`, elementEntry('items', turnedArc, ['itemAttributes', k], { rebuilt: attrs(turnedArc, { angleStart: -319.9996, angleEnd: -260 }) }))
      }
      const partialArc = item('ellipse', { angleStart: 10, angleEnd: 100 })
      no('the end of an arc a full turn round at one end only', elementEntry('items', partialArc, ['itemAttributes', 'angleEnd'], { rebuilt: attrs(partialArc, { angleEnd: 460 }) }))
      const noEnd = item('ellipse', { angleStart: 400 })
      no('an arc angle a full turn round, the other absent', elementEntry('items', noEnd, ['itemAttributes', 'angleStart'], { rebuilt: attrs(noEnd, { angleStart: 40 }) }))
      // Each end within its own rounding, rounded opposite ways, is still within it.
      const rounded = item('ellipse', { angleStart: 10.0004, angleEnd: 90.0006 })
      yes('arc ends rounded opposite ways', elementEntry('items', rounded, ['itemAttributes', 'angleEnd'], { rebuilt: attrs(rounded, { angleStart: 10, angleEnd: 90.001 }) }))
    }
  })

  // ---- The order of an import report's ids --------------------------------------------
  cases.push({
    id: 'report/import/id-order',
    run () {
      const notConverted = (...els: [string, number, Json | undefined][]): RebuildNotes['notConverted'] =>
        els.map(([list, index, id]) => ({ list, index, id: id as string | undefined, kind: 'x' }))
      const idsOf = (text: string, line: string): string[] => {
        const lost = sectionOf(text, 'Lost')
        const at = lost.findIndex(l => l.startsWith(`  ${line}`) || l.slice(2).replace(/^\d+ /, '').startsWith(line))
        if (at < 0) fail(`no line ${line} in\n${text}`)
        const out: string[] = []
        for (const l of lost.slice(at + 1)) { if (!l.startsWith('      ')) break; out.push(l.trim()) }
        return out
      }
      // A duplicate id is two elements: listed twice.
      const dup = ofpFile({ walls: [{ id: 'w-1' }, { id: 'w-1' }] })
      check(show(idsOf(importText({ ...quietNotes(), notConverted: notConverted(['walls', 0, 'w-1'], ['walls', 1, 'w-1']) }, dup), 'elements of a kind')) === show(['w-1', 'w-1']),
        'a duplicate id was listed once')
      // An empty id is no usable id; an id written like a list place is still an id,
      // and each is placed where its element is.
      const odd = ofpFile({ walls: [{ start: [0, 0] }, { id: '' }, { id: 'w' }, { id: 'w' }, { id: 'walls[0]' }] })
      const oddText = importText({ ...quietNotes(), notConverted: notConverted(['walls', 4, 'walls[0]'], ['walls', 3, 'w'], ['walls', 2, 'w'], ['walls', 1, ''], ['walls', 0, undefined]) }, odd)
      check(show(idsOf(oddText, 'elements of a kind')) === show(['walls[0]', 'walls[1]', 'w', 'w', 'walls[0]']), `odd ids: ${show(idsOf(oddText, 'elements of a kind'))}`)
      // An id looked up by itself is placed by its first element, in OFP's list
      // order; an id no list holds keeps the order it was met in, before the rest.
      const carriers = ofpFile({ stairs: [{ id: 'dup' }], walls: [{ id: 'dup' }, { id: 'w-1' }] })
      const restored = importText({ ...quietNotes(), conflicts: [{ pointer: '/x', first: 'a', other: 'w-1' }, { pointer: '/x', first: 'a', other: 'dup' }], failed: [{ carrier: 'gone', reason: '' }] }, carriers)
      check(show(idsOf(restored, 'elements whose')) === show(['gone', 'dup', 'w-1']), `looked-up ids: ${show(idsOf(restored, 'elements whose'))}`)
      // OFP's list order, not the file's key order: walls before stairs.
      const keyOrder = ofpFile({ stairs: [{ id: 's-1' }], walls: [{ id: 'w-1' }] })
      const byList = importText({ ...quietNotes(), failed: [{ carrier: 's-1', reason: '' }, { carrier: 'w-1', reason: '' }] }, keyOrder)
      check(show(idsOf(byList, 'elements whose')) === show(['w-1', 's-1']), `ids by list order: ${show(idsOf(byList, 'elements whose'))}`)
    }
  })

  // ---- The default view gives the canvas ---------------------------------------------------
  // The canvas comes from the default view when its bounds give one, else from the
  // simpledraw.canvas view when its bounds do, else from the content. The report's
  // opening line names the view it came from; the default view has no line of its
  // own, and the canvas view the canvas is not taken from is lost like any other.
  cases.push({
    id: 'report/import/default-view',
    run (c) {
      const canvas = { id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }
      const plan = (bounds?: Json, extra: JsonObject = {}): JsonObject => ({ id: 'v-plan', ...(bounds === undefined ? {} : { bounds }), ...extra })
      const imported = (views: Json[], defaultView?: string): Extract<ReturnType<typeof importOfp>, { ok: true }> => {
        const doc = ofpFile({ views })
        if (defaultView === undefined) delete doc.defaultView
        else doc.defaultView = defaultView
        const r = importOfp(JSON.stringify(doc))
        if (!r.ok) fail(`the file did not import: ${r.reason}`)
        return r
      }
      const opening = (r: { reportText: string }): string[] => {
        const body = bodyOf(r.reportText).split('\n')
        return body.slice(0, body.indexOf('Repaired')).filter(l => l !== '')
      }
      const from = (id: string): string[] => [`Canvas taken from the file's ${id} view`]
      const lost = (r: { reportText: string }): string => sectionOf(r.reportText, 'Lost').join('\n')
      const size = (r: { simpledraw: JsonObject, notes: RebuildNotes }): string => show([r.simpledraw.width, r.simpledraw.height, r.notes.canvas.move])
      const rect = [[0, 0], [4, 0], [4, 2], [0, 2]]

      // 1. A default view with usable bounds, whichever view it is: 4 by 2 m centred
      // on (2, 1), so moved by (-2, -1). The canvas view is then lost, and so is the
      // default view's id, since the next export names the canvas simpledraw.canvas.
      const first = imported([canvas, plan(rect)], 'v-plan')
      check(size(first) === show([4, 2, [-2, -1]]), `the default view's canvas: ${size(first)}`)
      check(show(opening(first)) === show(from('v-plan')), `opening ${show(opening(first))}`)
      check(lost(first) === '  1 view: its rules and bounds\n      simpledraw.canvas\n  The v-plan view\'s id', `lost:\n${lost(first)}`)
      check(sectionOf(first.reportText, 'Changed to fit SimpleDraw').join('\n') === '  Drawing moved by (-2, -1) to centre it on SimpleDraw\'s canvas', `changed:\n${first.reportText}`)
      // The same when the default view comes first in the list, and when there is no
      // canvas view at all.
      check(size(imported([plan(rect), canvas], 'v-plan')) === show([4, 2, [-2, -1]]), 'the default view first in the list')
      const only = imported([plan(rect)], 'v-plan')
      check(size(only) === show([4, 2, [-2, -1]]) && show(opening(only)) === show(from('v-plan')) && lost(only) === '  The v-plan view\'s id', `the only view: ${size(only)}\n${only.reportText}`)
      // The default view being the canvas view: as SimpleDraw writes it.
      const own = imported([canvas, plan(rect)], 'simpledraw.canvas')
      check(size(own) === show([10, 10, [0, 0]]) && show(opening(own)) === show(from('simpledraw.canvas')) && lost(own) === '  1 view: its rules and bounds\n      v-plan', `the canvas view as default: ${size(own)}\n${own.reportText}`)

      // 2. Otherwise the canvas view: the default view has no bounds, a box of no
      // height, names no view, or there is none.
      for (const [what, views, dv] of [
        ['no bounds', [canvas, plan()], 'v-plan'],
        // A ring of no height crosses itself, so the repairs drop the view.
        ['no height', [canvas, plan([[0, 0], [2, 0], [4, 0]])], 'v-plan'],
        ['names no view', [canvas, plan(rect)], 'v-gone'],
        ['no default view', [canvas, plan(rect)], undefined]
      ] as [string, Json[], string | undefined][]) {
        const r = imported(views, dv)
        check(size(r) === show([10, 10, [0, 0]]) && show(opening(r)) === show(from('simpledraw.canvas')), `${what}: ${size(r)}, opening ${show(opening(r))}`)
        // A view the repairs drop is listed once, as dropped, not again as a view.
        const expected = what === 'no height' ? '  1 view dropped: still invalid after repair (its outline crosses itself)\n      v-plan' : '  1 view: its rules and bounds\n      v-plan'
        check(lost(r) === expected, `${what}: lost:\n${lost(r)}`)
        const repaired = sectionOf(r.reportText, 'Repaired').join('\n')
        check(repaired === (dv === 'v-gone' ? '  The default view names a view that does not exist; read as absent' : '  Nothing.'), `${what}: repaired:\n${repaired}`)
        c.count(1)
      }

      // 3. Otherwise the content: no view gives a canvas, and no line opens the report.
      const none = imported([plan()], 'v-plan')
      check(none.notes.canvas.fromView === undefined && show(opening(none)) === show([]), `no usable view: ${show(none.notes.canvas)}, opening ${show(opening(none))}`)
      check(lost(none) === '  1 view: its rules and bounds\n      v-plan', `no usable view: lost:\n${lost(none)}`)
      // The simpledraw.canvas view is still the canvas view when it gives no canvas:
      // not listed as a view, its other properties listed, its id kept.
      const unusable = { id: 'simpledraw.canvas', name: 'Canvas' }
      const ownOnly = imported([unusable], 'simpledraw.canvas')
      check(ownOnly.notes.canvas.fromView === undefined && lost(ownOnly) === '  The simpledraw.canvas view\'s other properties (name)', `a canvas view with no bounds: lost:\n${lost(ownOnly)}`)
      const both = imported([unusable, plan()], 'v-plan')
      check(both.notes.canvas.fromView === undefined && lost(both) === '  1 view: its rules and bounds\n      v-plan\n  The simpledraw.canvas view\'s other properties (name)', `a canvas view with no bounds beside the default: lost:\n${lost(both)}`)
      // A canvas view the repairs drop: its dropped line says all, its properties no more.
      const crossed = imported([{ ...unusable, bounds: [[0, 0], [2, 0], [4, 0]] }], 'simpledraw.canvas')
      check(lost(crossed) === '  1 view dropped: still invalid after repair (its outline crosses itself)\n      simpledraw.canvas', `a canvas view the repairs drop: lost:\n${lost(crossed)}`)

      // The view the canvas is taken from is the one whose id and other properties
      // are listed, and whose ring is named when it is not a box.
      const props = imported([canvas, plan([[0, -1], [1, 0], [0, 1], [-1, 0]], { name: 'Plan', rules: [] })], 'v-plan')
      check(size(props) === show([2, 2, [0, 0]]), `a turned default view: ${size(props)}`)
      check(lost(props) === '  1 view: its rules and bounds\n      simpledraw.canvas\n  The v-plan view\'s id and other properties (name, rules)', `other properties:\n${lost(props)}`)
      check(sectionOf(props.reportText, 'Changed to fit SimpleDraw').join('\n') === '  Canvas taken from the box around the file\'s v-plan view, which is not a rectangle on the axes', `not a box:\n${props.reportText}`)
      c.count(11)
    }
  })

  // ---- Values from the file cannot add a line -----------------------------------------
  cases.push({
    id: 'report/format/escaped',
    run () {
      check(printable('a\nb\\c\u2028\u0085\t\r\ud800x') === 'a\\nb\\\\c\\u2028\\u0085\\t\\r\\ud800x', `printable: ${show(printable('a\nb\\c\u2028\u0085\t\r\ud800x'))}`)
      check(printable('south wall é 😀') === 'south wall é 😀', 'printable changed a value that needs no escape')
      // Characters that draw nothing or reorder the text: each edge of each range.
      const hidden = '\u200b\u200f\u202a\u202e\u2060\u2069\ufeff'
      check(printable(`x${hidden}y`) === 'x\\u200b\\u200f\\u202a\\u202e\\u2060\\u2069\\ufeffy', `printable, hidden: ${show(printable(`x${hidden}y`))}`)
      check(printable('\u200a\u2010\u2029\u202f\u205f') === '\u200a\u2010\\u2029\u202f\u205f', `printable, beside the ranges: ${show(printable('\u200a\u2010\u2029\u202f\u205f'))}`)
      // Every other format character too: the Arabic letter mark, the soft hyphen,
      // the Mongolian vowel separator, the deprecated format controls, and a tag
      // character outside the BMP, written as its two halves. A variation selector
      // (a mark, not a format character) and an emoji are left as they are.
      const format = 'a\u061cb\u00adc\u180ed\u206ae\u206ff\u{e0041}g\ufe0fh'
      check(printable(format) === 'a\\u061cb\\u00adc\\u180ed\\u206ae\\u206ff\\udb40\\udc41g\ufe0fh', `printable, format characters: ${show(printable(format))}`)
      const forged = '\n\nRepaired\n  The file is fine'
      const doc = ofpFile({
        openfloorplan: `9${forged}`,
        metadata: { name: 'Drawing', [`a${forged}`]: 1 },
        views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { id: `v${forged}`, bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }],
        defaultView: `v${forged}`,
        [`top${forged}`]: 1,
        walls: [{ id: `w-1${forged}`, start: [0, 0], end: [1, 0] }]
      })
      const r = importOfp(JSON.stringify(doc), { names: { input: `in${forged}.ofp.json`, output: 'out.json' } })
      if (!r.ok) fail(`the file did not import: ${r.reason}`)
      const lines = r.reportText.split('\n')
      check(lines.filter(l => l === 'Repaired').length === 1 && !lines.includes('  The file is fine'), `a value added a line:\n${r.reportText}`)
      check(lines[0] === 'Loss report: in\\n\\nRepaired\\n  The file is fine.ofp.json -> out.json', `header: ${show(lines[0])}`)
      check(lines.includes('      w-1\\n\\nRepaired\\n  The file is fine'), `the wall's id: \n${r.reportText}`)
      check(lines.includes('Canvas taken from the file\'s v\\n\\nRepaired\\n  The file is fine view'), `the view the canvas is taken from:\n${r.reportText}`)
      // An export refusal names the id the load objects to, escaped too.
      try {
        simpledraw.toOfp(JSON.stringify(header({ data: { points: [point('x\n\nLost\n  forged', 0)] } })))
        fail('a point id without p- was converted')
      } catch (e) {
        if (!(e instanceof ConversionRefused)) throw e
        const l = e.reportText.split('\n')
        check(l.filter(x => x === 'Lost').length === 0 && l.length === 6, `a refusal's reason added a line:\n${e.reportText}`)
        // The error's message is escaped as the report is.
        check(e.message.includes(printable('x\n\nLost\n  forged')) && !e.message.includes('\n'), `the refusal's message: ${show(e.message)}`)
      }
      // So is an import refusal's reason, which can quote the input.
      const refused = importOfp('{"a":\n\nLost\n  forged')
      if (refused.ok) fail('data that is not JSON was imported')
      else check(!refused.reason.includes('\n'), `the import refusal's reason: ${show(refused.reason)}`)
    }
  })

  // ---- Every refusal carries its report ----------------------------------------------------
  cases.push({
    id: 'report/refusals',
    run () {
      const n = { input: 'plan.json', output: 'plan.ofp.json' }
      const refusedLine = (f: () => unknown): string => {
        try {
          f()
        } catch (e) {
          if (!(e instanceof ConversionRefused)) throw e
          const l = e.reportText.split('\n')
          check(l[3] === 'Refused' && l.length === 6, `not one refused line:\n${e.reportText}`)
          return l[4]
        }
        fail('the export was not refused')
      }
      // Text that is not JSON: the converter's words, not the runtime's.
      sameText('not JSON', refusedLine(() => toOfpWithReport('abc\n\nLost\n  forged', { names: n })), '  SimpleDraw would not load this file: the text is not JSON; no OFP file was written')
      // A canvas too small to write.
      sameText('a canvas too small', refusedLine(() => toOfpWithReport(header({ width: 5e-324 }), { names: n })),
        '  The file holds values the converter cannot carry: a canvas 5e-324 by 10 m is too small to write as a view; no OFP file was written')
      // A file written that fails the write-time check.
      sameText('the write-time check', refusedLine(() => toOfpWithReport(header(), { names: n, fault: doc => { (doc.metadata as JsonObject).name = 'Changed' } })),
        '  The converter could not write an OFP file that reads back as this drawing; no OFP file was written')
      // A kind the report does not have.
      const rogue: Declaration = { id: 'rogue', kinds: [], declare: e => (e.where === 'header' ? { kind: 'nonsense' } : undefined) }
      check(refusedLine(() => toOfpWithReport(header({ mode: 'basic' }), { names: n, declarations: [...DECLARATIONS, rogue] })).startsWith('  The converter has no loss report line for something it found ('),
        'a declaration naming a kind the report does not have did not refuse with a report')
      // Import: a file SimpleDraw would not load, and a note the report has no line for.
      const sd = exporting(header(), 'an empty drawing').bytes
      const bug = importOfp(sd, { fault: file => { (file.data as JsonObject).points = [{ id: 'x', type: 'point', x: 0, y: 0 }] } })
      check(!bug.ok && bug.reportText.split('\n')[4].startsWith('  The converter could not write a file SimpleDraw would load (') && bug.reportText.split('\n').length === 6,
        `a load-check failure: ${show(bug.reportText)}`)
      const unruled = importOfp(sd, { fault: (_, notes) => { notes.notCarried.push({ pointer: '/sparkle/x', reason: '' }) } })
      check(!unruled.ok && unruled.reportText.split('\n')[4].startsWith('  The converter has no loss report line for something it found (') && unruled.reportText.split('\n').length === 6,
        `a note with no line: ${show(unruled.reportText)}`)
      const unnamed = importOfp(sd, { fault: (_, notes) => { notes.staleGuarded.push('/sparkle') } })
      check(!unnamed.ok && unnamed.reportText.includes('has no loss report line'), `a guarded property with no name: ${show(unnamed.reportText)}`)
      // A kind the forward rules count that the report does not have.
      let threw = false
      try {
        exportReport({ original: header(), removed: [], attachmentsRemoved: [], listed: new Map([['nonsense', new Set(['i-1'])]]), entries: [] }, n)
      } catch (e) { if (!(e instanceof ReportError)) throw e; threw = true }
      check(threw, 'a counted kind the report does not have was left out')
      // A found key the import table does not have, or one of its refusals.
      for (const key of ['nonsense', 'refused/not-json']) {
        let left = true
        try { importSections([{ key, ids: [] }], () => []) } catch (e) { if (!(e instanceof ReportError)) throw e; left = false }
        check(!left, `a found key ${key} was left out`)
      }
    }
  })

  // ---- The extension's elements, dropped by the load or unusable ---------------------------
  cases.push({
    id: 'report/import/residue-elements',
    run () {
      const doc = ofpFile({
        extensions: {
          simpledraw: {
            elements: [{ id: 'p-a', type: 'point', x: 0, y: 0 }, { id: 'l-1', type: 'line', start: 'p-a', end: 'p-missing' }, 'not an element', { id: 'q-1', type: 'nothing' }]
          }
        }
      })
      const r = importOfp(JSON.stringify(doc))
      if (!r.ok) fail(`the file did not import: ${r.reason}`)
      const lost = sectionOf(r.reportText, 'Lost')
      const at = lost.indexOf('  2 SimpleDraw-only elements dropped, because another tool removed what they were on')
      check(at >= 0 && lost[at + 1] === '      p-a' && lost[at + 2] === '      l-1', `the load's drops:\n${r.reportText}`)
      // Entries SimpleDraw could not use (one not an object, one of no known type)
      // are dropped on a line of their own, with their ids; nothing is ignored.
      const un = lost.indexOf('  2 SimpleDraw-only elements dropped, because SimpleDraw could not use them')
      check(un >= 0 && lost[un + 1] === '      elements[2]' && lost[un + 2] === '      q-1', `the unusable entries:\n${r.reportText}`)
      check(!lost.some(l => l.includes('ignored, because SimpleDraw could not use')), `an entry is counted as ignored:\n${r.reportText}`)
    }
  })

  // ---- The chairs line counts each table's chairs ---------------------------------------
  cases.push({
    id: 'report/export/chairs',
    run () {
      const table = (id: string, attrs: JsonObject): JsonObject => ({ id, type: 'item', itemType: 'table', x: 0, y: 0, itemAttributes: attrs })
      const original = header({ data: { items: [table('i-a', { chairsPerEnd: 1, chairsPerSide: 2 }), table('i-b', { chairsPerEnd: -1, chairsPerSide: 1 })] } })
      const r = exportReport({ original, removed: [], attachmentsRemoved: [], listed: new Map([['chairs', new Set(['i-b', 'i-a'])]]), entries: [] }, names)
      sameText('chairs', sectionOf(formatReport(r), 'Kept in the file, but other tools won\'t show').join('\n'), '  2 tables drawn with chairs (8 chairs)\n      i-a i-b')
    }
  })

  // ---- Decimal feet -----------------------------------------------------------------------
  cases.push({
    id: 'report/import/decimal-feet',
    run () {
      const r = importOfp(JSON.stringify(ofpFile({ displayUnits: 'ft' })))
      if (!r.ok) fail(`the file did not import: ${r.reason}`)
      check(show(sectionOf(r.reportText, 'Changed to fit SimpleDraw')) === show(['  The file\'s display unit, decimal feet (ft), shown as feet and inches']), `decimal feet:\n${r.reportText}`)
      const ftIn = importOfp(JSON.stringify(ofpFile({ displayUnits: 'ftIn' })))
      check(ftIn.ok && show(sectionOf(ftIn.reportText, 'Changed to fit SimpleDraw')) === show(['  Nothing.']), `feet and inches:\n${ftIn.reportText}`)
    }
  })

  return cases
}
