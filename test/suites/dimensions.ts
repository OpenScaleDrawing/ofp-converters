// Dimensions: the length a wall's measurement track shows, as an OFP dimension of
// the face it measures, and back. Sample 29's generated dimension as the whole-plan
// worked example gives it, the wall it leaves behind when another tool deletes it,
// the tracks, edges and offsets each way, and the edits to sample 29 that move to
// this step with it. Expected values are worked out by hand from the samples, the
// worked examples and the mapping, never taken from the converter.

import crypto from 'node:crypto'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { sha256Hex } from '../../src/util/hash.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}
function sameJson (what: string, got: Json | undefined, want: Json): void {
  if (got === undefined || canonicalJson(got) !== canonicalJson(want)) fail(`${what}: ${show(got)}, not ${show(want)}`)
}

function sample (c: CaseContext, root: string, n: string): string {
  const rel = samplePaths(root).get(n)
  if (rel === undefined) fail(`there is no sample ${n}`)
  return c.readText(rel)
}

const list = (doc: JsonObject, key: string): JsonObject[] => (Array.isArray(doc[key]) ? doc[key] : []) as JsonObject[]
const lineOf = (sd: JsonObject, id: string): JsonObject => {
  const l = list(sd.data as JsonObject, 'lines').find(x => x.id === id)
  if (l === undefined) fail(`no line ${id}`)
  return l
}
const core = (el: JsonObject): JsonObject => {
  const c = { ...el }
  delete c.extensions
  return c
}
// The ids listed under the report line whose text includes `kind`.
const listedUnder = (r: { report: { sections: { lines: { text: string, ids?: string[] }[] }[] } }, kind: string): string[] =>
  r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes(kind)).flatMap(l => l.ids ?? [])

const DIMENSIONS = 'dimension that may show a different length'
const DIMENSIONS_MANY = 'dimensions that may show a different length'
const listedDimensions = (r: Parameters<typeof listedUnder>[0]): string[] => [...listedUnder(r, DIMENSIONS), ...listedUnder(r, DIMENSIONS_MANY)]

// ---- Drawings -------------------------------------------------------------------

const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({
  name: 'Dimensions', description: '', width: 60, height: 60, units: 'm', mode: 'floorplan', data, formatVersion: 4, ...extra
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const wallLine = (id: string, start: string, end: string, outside: number, inside: number, extra: JsonObject = {}): JsonObject => {
  const l: JsonObject = { id, type: 'line', start, end, draft: false, lineType: outside + inside > 0.15 ? 'externalWall' : 'internalWall' }
  if (outside + inside > 0.15) l.fixedDirection = true
  if (outside > 0) l.outsideWidth = outside
  if (inside > 0) l.insideWidth = inside
  return { ...l, ...extra }
}

// An OFP file of these walls and dimensions, as another tool writes one.
const ofpFile = (walls: JsonObject[], dimensions: JsonObject[]): JsonObject => ({
  openfloorplan: '0.0.1',
  metadata: { name: 'Dimensions' },
  displayUnits: 'm',
  views: [{ id: 'simpledraw.canvas', bounds: [[-30, -30], [30, -30], [30, 30], [-30, 30]] }],
  defaultView: 'simpledraw.canvas',
  walls,
  dimensions
})

// Exports, checks the write-time check read the bytes written, and imports them back.
function roundTrip (what: string, file: JsonObject): ReturnType<typeof toOfp> {
  const r = exporting(file, what)
  check(sha256Hex(r.bytes) === r.checkedSha256, `${what}: the write-time check did not read the bytes written`)
  const back = importing(r.bytes, what)
  sameFile(what, back.simpledraw, file)
  const problems = notesProblems(back.notes)
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return r
}

// Sample 29's generated dimension, as the whole-plan worked example gives it.
const SAMPLE_29_DIMENSION: JsonObject = {
  id: 'l-zGSw2PT_qV.primary',
  of: { element: 'l-zGSw2PT_qV', edge: 'right' },
  offset: -0.2,
  derived: { from: [-0.75, -0.05], to: [4, -0.05] }
}

// The units of sample 29's first worktop run, as the whole-plan worked example lists them.
const RUN = ['i-1UVTBatkkT', 'i-obzs4OtmEf', 'i-nrettIe8M5', 'i-rJMPmYBWLV', 'i-OcMNQyxZ2A', 'i-RGoD5WHonB']

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // Intervals are shown on a line's faces only: the tertiary track, the centre line, has
      // a length but no intervals (FR §7.4). So a wall showing intervals on it alone, by the
      // current field or the older one, shows no figure OFP lacks, and is not listed under
      // measurement figures; one showing them on either face is.
      id: 'dimensions/intervals-on-faces-only',
      run (c) {
        for (const [what, fields, listed] of [
          ['tertiary intervals', { showTertiaryIntervals: 'always' }, false],
          ['tertiary intervals by the older field', { showTertiaryMeasurement: 'intervals' }, false],
          ['tertiary length and intervals by the older field', { showTertiaryMeasurement: 'length + intervals' }, false],
          ['primary intervals', { showPrimaryIntervals: 'always' }, true],
          ['secondary intervals', { showSecondaryIntervals: 'always' }, true],
          ['secondary intervals by the older field', { showSecondaryMeasurement: 'intervals' }, true]
        ] as const) {
          const r = exporting(drawing({ points: [point('p-a', 0, 0), point('p-b', 4, 0)], lines: [wallLine('l-w', 'p-a', 'p-b', 0.3, 0.1, { ...fields })] }), what)
          const figures = listedUnder(r, 'measurement figures')
          check(show(figures) === show(listed ? ['l-w'] : []), `${what}: listed under measurement figures ${show(figures)}`)
          c.count(1)
        }
      }
    },
    {
      // A gap is a measurement figure only where SimpleDraw's load keeps it: its key has
      // one of the prefixes `l-`, `i-`, `line-`, `point-`, and its value holds only a
      // visibility it knows, offsets that are numbers, and faces. Every gap here is shown
      // always and names an element of the file.
      id: 'dimensions/gaps-the-load-keeps',
      run (c) {
        const item = (id: string, gaps: JsonObject): JsonObject => ({ id, type: 'item', itemType: 'bed', x: 2, y: 2, angle: 0, draft: false, width: 1, length: 2, itemAttributes: {}, measurements: { gaps } })
        const file = (toId: string, gap: JsonObject): JsonObject =>
          drawing({ points: [point('p-a', 0, 0), point('p-b', 4, 0)], lines: [{ id: toId, type: 'line', start: 'p-a', end: 'p-b', draft: false, lineType: 'line' }], items: [item('i-gapper', { [toId]: gap })] })
        const always = { visibility: 'always' }
        for (const [what, f, listed] of [
          ['a key l-', file('l-to', always), true],
          ['a key line-', file('line-to', always), true],
          ['a key with no known prefix', file('wall-to', always), false],
          ['offsets of numbers and faces', file('l-to', { ...always, offsets: { center: 0.2 }, faces: { f: true } }), true],
          ['an offset that is text', file('l-to', { ...always, offsets: { center: '0.2' } }), false],
          ['a key the value should not hold', file('l-to', { ...always, colour: 'red' }), false],
          ['offsets that are a number', file('l-to', { ...always, offsets: 0.2 }), true]
        ] as [string, JsonObject, boolean][]) {
          const figures = listedUnder(exporting(f, what), 'measurement figures')
          check(show(figures) === show(listed ? ['i-gapper'] : []), `${what}: listed under measurement figures ${show(figures)}`)
          c.count(1)
        }
      }
    },
    {
      // A gap is a measurement figure only where SimpleDraw draws one. A gap to a line other
      // than a wall that is not measured to draws nothing, `measureToLine` read as the load
      // leaves it (its step 4 sets it on plain lines with every track hidden in a file before
      // format version 4); walls ignore it. A gap keyed by the item's own id is removed by
      // the load, so it is neither listed nor kept: the export is the same, report and all,
      // as of the file without it.
      id: 'dimensions/gaps-that-draw-nothing',
      run (c) {
        const item = (gaps: JsonObject): JsonObject => ({ id: 'i-gapper', type: 'item', itemType: 'bed', x: 2, y: 2, angle: 0, draft: false, width: 1, length: 2, itemAttributes: {}, measurements: { gaps } })
        const always = { visibility: 'always' }
        const file = (gaps: JsonObject, to: JsonObject, version = 4): JsonObject =>
          drawing({ points: [point('p-a', 0, 0), point('p-b', 4, 0)], lines: [{ id: 'l-to', type: 'line', start: 'p-a', end: 'p-b', draft: false, ...to }], items: [item(gaps)] }, { formatVersion: version })
        const hidden = { showPrimaryLength: 'never', showPrimaryIntervals: 'never' }
        for (const [what, f, listed] of [
          ['a gap to a plain line', file({ 'l-to': always }, { lineType: 'line' }), true],
          ['a gap to a plain line not measured to', file({ 'l-to': always }, { lineType: 'line', measureToLine: false }), false],
          ['a gap to a separator not measured to', file({ 'l-to': always }, { lineType: 'separator', measureToLine: false }), false],
          ['a gap to a wall marked not measured to', file({ 'l-to': always }, { ...wallLine('l-to', 'p-a', 'p-b', 0.1, 0.1), measureToLine: false }), true],
          ['a gap to a hidden plain line before format version 4', file({ 'l-to': always }, { lineType: 'line', ...hidden }, 3), false],
          ['a gap to a hidden plain line of format version 4', file({ 'l-to': always }, { lineType: 'line', ...hidden }), true],
          ['a gap to a shown plain line before format version 4', file({ 'l-to': always }, { lineType: 'line', showPrimaryLength: 'always' }, 3), true],
          ['a gap to the item itself', file({ 'i-gapper': always }, { lineType: 'line' }), false],
          ['a gap to the item itself beside one to a line', file({ 'i-gapper': always, 'l-to': always }, { lineType: 'line' }), true]
        ] as [string, JsonObject, boolean][]) {
          const r = exporting(f, what)
          const figures = listedUnder(r, 'measurement figures')
          check(show(figures) === show(listed ? ['i-gapper'] : []), `${what}: listed under measurement figures ${show(figures)}`)
          c.count(1)
        }
        for (const [what, gaps, without] of [
          ['alone', { 'i-gapper': always }, {}],
          ['beside one to a line', { 'i-gapper': always, 'l-to': always }, { 'l-to': always }]
        ] as [string, JsonObject, JsonObject][]) {
          const self = exporting(file(gaps, { lineType: 'line' }), `a gap to the item itself, ${what}`)
          const plain = exporting(file(without, { lineType: 'line' }), `the same without it, ${what}`)
          check(Buffer.from(self.bytes).equals(Buffer.from(plain.bytes)) && self.reportText === plain.reportText, `a gap to the item itself, ${what}: the export differs from the file's without it`)
          const back = importing(self.bytes, `a gap to the item itself, ${what}, back`)
          const it = list(back.simpledraw.data as JsonObject, 'items')[0]
          sameJson(`a gap to the item itself, ${what}, back`, it?.measurements as Json, { gaps: without })
          c.count(1)
        }
      }
    },
    {
      // A length shown at a placement other than `adjacent`: SimpleDraw draws it on a rail at
      // the edge of the export frame (sample 23's picture), where the export writes it at the
      // track's offset, so its dimension is listed. Only the stored values `edges`,
      // `adjacent + edges` and `edges only` place it there; anything else reads as
      // `adjacent`. The older placement field is read only below format version 3, where
      // step 3 copies it across when it is `adjacent` or `edges`; a later file ignores it.
      // Intervals at another placement do not list the length's dimension: they are listed
      // under measurement figures, as OFP has none.
      id: 'dimensions/placed-elsewhere-listed',
      run (c) {
        const wall = (fields: JsonObject, version = 4): JsonObject =>
          drawing({ points: [point('p-a', 0, 0), point('p-b', 4, 0)], lines: [wallLine('l-w', 'p-a', 'p-b', 0.15, 0.15, fields)] }, { formatVersion: version })
        const plain = (fields: JsonObject): JsonObject =>
          drawing({ points: [point('p-a', 0, 0), point('p-b', 4, 0)], lines: [{ id: 'l-p', type: 'line', start: 'p-a', end: 'p-b', draft: false, lineType: 'line', ...fields }] })
        for (const [what, file, listed] of [
          ['a length with no placement', wall({ showSecondaryLength: 'always' }), []],
          ['a length adjacent', wall({ showSecondaryLength: 'always', showSecondaryLengthAt: 'adjacent' }), []],
          ['a length at edges', wall({ showSecondaryLength: 'always', showSecondaryLengthAt: 'edges' }), ['l-w.secondary']],
          ['a length adjacent and at edges', wall({ showSecondaryLength: 'always', showSecondaryLengthAt: 'adjacent + edges' }), ['l-w.secondary']],
          ['a length at edges only', wall({ showSecondaryLength: 'always', showSecondaryLengthAt: 'edges only' }), ['l-w.secondary']],
          ['a primary length at edges', wall({ showPrimaryLength: 'always', showPrimaryLengthAt: 'edges' }), ['l-w.primary']],
          ['a centre-line length at edges', wall({ showTertiaryLength: 'always', showTertiaryLengthAt: 'edges' }), ['l-w.tertiary']],
          ['one track at edges and one adjacent', wall({ showPrimaryLength: 'always', showSecondaryLength: 'always', showSecondaryLengthAt: 'edges' }), ['l-w.secondary']],
          ['an older length at edges, which format version 4 ignores', wall({ showSecondaryMeasurement: 'length', showSecondaryMeasurementAt: 'edges' }), []],
          ['an older length and intervals at edges, before format version 3', wall({ showSecondaryMeasurement: 'length + intervals', showSecondaryMeasurementAt: 'edges' }, 2), ['l-w.secondary']],
          ['an older length at edges only, before format version 3, which step 3 does not copy', wall({ showSecondaryMeasurement: 'length', showSecondaryMeasurementAt: 'edges only' }, 0), []],
          ['an older length adjacent and at edges, before format version 3, which step 3 does not copy', wall({ showSecondaryMeasurement: 'length', showSecondaryMeasurementAt: 'adjacent + edges' }, 2), []],
          ['an older length at an unknown placement, before format version 3', wall({ showSecondaryMeasurement: 'length', showSecondaryMeasurementAt: 'sideways' }, 0), []],
          ...([['Adjacent'], [''], [5], [{}], [['edges']], ['edges '], ['Edges'], ['sideways'], [null]] as Json[][]).map(([at]): [string, JsonObject, string[]] =>
            [`a length at ${show(at)}, read as adjacent`, wall({ showPrimaryLength: 'always', showPrimaryLengthAt: at }), []]),
          ['an older length adjacent', wall({ showSecondaryMeasurement: 'length', showSecondaryMeasurementAt: 'adjacent' }), []],
          ['a current length beside a stale older placement', wall({ showSecondaryLength: 'always', showSecondaryMeasurementAt: 'edges' }), []],
          ['intervals at edges, the length adjacent', wall({ showSecondaryLength: 'always', showSecondaryIntervals: 'always', showSecondaryIntervalsAt: 'edges' }), []],
          ['a plain line\'s length at edges', plain({ showPrimaryLength: 'always', showPrimaryLengthAt: 'edges' }), ['l-p.primary']],
          ['a plain line\'s length adjacent', plain({ showPrimaryLength: 'always', showPrimaryLengthAt: 'adjacent' }), []]
        ] as [string, JsonObject, string[]][]) {
          const r = exporting(file, what)
          const written = list(r.ofp, 'dimensions').map(d => d.id as string)
          for (const id of listed) check(written.includes(id), `${what}: ${id} is not written: ${show(written)}`)
          check(show(listedDimensions(r).sort()) === show(listed), `${what}: listed under dimensions ${show(listedDimensions(r))}, not ${show(listed)}`)
          c.count(1)
        }
      }
    },
    {
      // A dimension of a separator, among walls with dimensions of their own and a wall
      // sharing a separator's id, which a reference finds first. The first of a separator
      // shows its length on the separator's own dashed line, which has a primary track as
      // every line has (on its right, as a line of no width does), at minus its offset,
      // whatever edge it names, and is not named; so the separator still shows dashed. A
      // second of the same separator is a plain line along it, from its start to its end,
      // showing its length at minus its offset, and named in the report.
      id: 'dimensions/separator-converted-or-named',
      run (c) {
        const doc = ofpFile(
          [{ id: 'wall-a', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }, { id: 'shared', start: [0, 4], end: [6, 4], leftWidth: 0.1, rightWidth: 0.1 }],
          [
            { id: 'dim-wall', of: { element: 'wall-a', edge: 'left' }, offset: 0.3 },
            { id: 'dim-across', of: { element: 'sep-across' }, offset: 0.4 },
            { id: 'dim-slanting', of: { element: 'sep-slanting', edge: 'left' } },
            { id: 'dim-shared', of: { element: 'shared', edge: 'right' }, offset: -0.2 },
            { id: 'dim-across-again', of: { element: 'sep-across', edge: 'right' }, offset: 0.5 }
          ])
        doc.separators = [{ id: 'sep-across', start: [0, 2], end: [6, 2] }, { id: 'sep-slanting', start: [1, 1], end: [4, 3] }, { id: 'shared', start: [0, 3], end: [2, 3] }]
        const back = importing(doc, 'dimensions of separators')
        const sd = back.simpledraw
        const free = new Set(back.notes.lines.filter(l => l.key === 'dimension-free').map(l => l.id))
        const points = new Map(list(sd.data as JsonObject, 'points').map(p => [p.id, [p.x, p.y]]))
        const plain = list(sd.data as JsonObject, 'lines').filter(l => l.lineType === 'line')
        const along = (from: number[], to: number[]): JsonObject[] => plain.filter(l => show(points.get(l.start as string)) === show(from) && show(points.get(l.end as string)) === show(to))
        for (const [id, from, to, offset] of [['dim-across', [0, 2], [6, 2], -0.4], ['dim-slanting', [1, 1], [4, 3], 0]] as [string, number[], number[], number][]) {
          const dashed = along(from, to).filter(l => l.strokeStyle === 'dashed')
          check(dashed.length === 1 && dashed[0].showPrimaryLength === 'always' && dashed[0].primaryLengthOffset === offset, `${id}: the separator's line from ${show(from)} to ${show(to)} does not show its length at ${offset}: ${show(along(from, to))}`)
          check(!free.has(id), `${id}: named as a line of its own`)
          c.count(1)
        }
        const solid = along([1, 1], [4, 3]).filter(l => l.strokeStyle !== 'dashed')
        check(solid.length === 0, `a line over the slanting separator: ${show(solid)}`)
        const again = along([0, 2], [6, 2]).filter(l => l.strokeStyle !== 'dashed')
        check(again.length === 1 && again[0].showPrimaryLength === 'always' && again[0].primaryLengthOffset === -0.5 && free.has('dim-across-again'), `a second dimension of a separator: ${show(again)}, named ${show([...free])}`)
        c.count(1)
        check(!free.has('dim-shared') && !free.has('dim-wall'), `a wall's dimension written as a line: ${show([...free])}`)
        check(back.notes.notConverted.length === 0, `not converted: ${show(back.notes.notConverted)}`)
      }
    },
    {
      // l-zGSw2PT_qV's older measurement field gives one dimension of its right
      // (inside) face, 0.2 m below it, between the ends OFP's joins give that face: the
      // mitre with l-N0HK0jzgL0's end, 0 m away on another point, at x = -0.75, as
      // SimpleDraw's own label of 4.85 m has it, and the T at its end, at the host's
      // face; its residue carries the track's fields; its end is a T, which SimpleDraw
      // measures to the wall's own end, so the report lists it.
      id: 'sample/29/primary-dimension',
      run (c) {
        const r = exporting(sample(c, s.root, '29'), 'sample 29')
        const dims = list(r.ofp, 'dimensions')
        check(dims.length === 1, `sample 29 has ${dims.length} dimensions: ${show(dims.map(d => d.id))}`)
        sameJson('l-zGSw2PT_qV.primary', core(dims[0]), SAMPLE_29_DIMENSION)
        const ext = dims[0].extensions as JsonObject
        const res = isJsonObject(ext) ? ext.simpledraw as JsonObject : {}
        sameJson('its residue set', res.set, { '/l-zGSw2PT_qV/showPrimaryMeasurement': 'length' })
        sameJson('its residue unset', [...(res.unset as string[] ?? [])].sort(), ['/l-zGSw2PT_qV/primaryLengthOffset', '/l-zGSw2PT_qV/showPrimaryLength'])
        const w = list(r.ofp, 'walls').find(x => x.id === 'l-zGSw2PT_qV')!
        const wres = isJsonObject(w.extensions) && isJsonObject(w.extensions.simpledraw) ? w.extensions.simpledraw : {}
        check(!show(wres).includes('Measurement') && !show(wres).includes('Length'), `the wall's own residue holds a track field: ${show(wres)}`)
        sameJson('listed under "dimensions"', listedDimensions(r), ['l-zGSw2PT_qV.primary'])
        c.count(1)
      }
    },
    {
      // Another tool deletes the dimension: the wall comes back with no
      // showPrimaryMeasurement, its track contextual, and nothing else changes.
      id: 'sample/29/primary-dimension-deleted',
      run (c) {
        const text = sample(c, s.root, '29')
        const doc = clone(exporting(text, 'sample 29').ofp)
        check(list(doc, 'dimensions').length === 1, 'sample 29 has no dimension to delete')
        delete doc.dimensions
        const back = importing(JSON.stringify(doc), 'sample 29 without its dimension')
        const want = JSON.parse(text) as JsonObject
        const line = lineOf(want, 'l-zGSw2PT_qV')
        check(line.showPrimaryMeasurement === 'length', 'sample 29\'s wall has no showPrimaryMeasurement to lose')
        delete line.showPrimaryMeasurement
        sameFile('sample 29 without its dimension', back.simpledraw, want)
        const problems = notesProblems(back.notes)
        if (problems.length > 0) fail(`the import noted ${problems.join('; ')}`)
        c.count(1)
      }
    },
    {
      // A rename by another tool: the name changes, and the file residue still
      // gives back everything else.
      id: 'sample/29/rename',
      run (c) {
        const text = sample(c, s.root, '29')
        const doc = clone(exporting(text, 'sample 29').ofp)
        check(isJsonObject(doc.extensions) && isJsonObject(doc.extensions.simpledraw), 'sample 29\'s output has no file residue to keep')
        ;(doc.metadata as JsonObject).name = 'Renamed elsewhere'
        const back = importing(JSON.stringify(doc), 'sample 29 renamed')
        const want = JSON.parse(text) as JsonObject
        check(want.name !== 'Renamed elsewhere', 'sample 29 already has the new name')
        want.name = 'Renamed elsewhere'
        sameFile('sample 29 renamed', back.simpledraw, want)
        const problems = notesProblems(back.notes)
        if (problems.length > 0) fail(`the import noted ${problems.join('; ')}`)
        c.count(1)
      }
    },
    {
      // Another tool recolours i-1UVTBatkkT.worktop: every unit of its run takes the
      // new colour; units whose residue reads the worktop are listed as changed, and
      // nothing outside the run changes.
      id: 'sample/29/worktop-recolour',
      run (c) {
        const text = sample(c, s.root, '29')
        const doc = clone(exporting(text, 'sample 29').ofp)
        const w = list(doc, 'worktops').find(x => x.id === 'i-1UVTBatkkT.worktop')
        if (w === undefined) fail('sample 29 has no worktop i-1UVTBatkkT.worktop')
        w.finish = { color: '#445566' }
        const back = importing(JSON.stringify(doc), 'sample 29 with a worktop recoloured')
        const want = JSON.parse(text) as JsonObject
        const items = list(back.simpledraw.data as JsonObject, 'items')
        for (const id of RUN) {
          const u = items.find(x => x.id === id)
          const colours = u !== undefined && isJsonObject(u.itemAttributes) ? u.itemAttributes.colors3d : undefined
          check(isJsonObject(colours) && colours.worktop === '#445566', `${id}'s worktop colour is ${show(colours)}`)
        }
        const strip = (f: JsonObject): JsonObject => {
          const o = clone(f)
          const data = o.data as JsonObject
          data.items = list(data, 'items').filter(x => !RUN.includes(x.id as string))
          return o
        }
        sameFile('sample 29 outside the recoloured run', strip(back.simpledraw), strip(want))
        const outside = back.notes.changed.filter(id => !RUN.includes(id))
        check(outside.length === 0, `elements outside the run listed as changed: ${show(outside)}`)
        c.count(RUN.length)
      }
    },
    {
      // With the stair-pattern tolerance at 0, sample 29's stair is rebuilt as a
      // flight and a landing; its residue absorbs that, so the round trip is still
      // exact, and the residue holds entries the normal tolerance does not need.
      id: 'sample/29/zero-tolerance',
      run (c) {
        const text = sample(c, s.root, '29')
        const original = JSON.parse(text) as JsonObject
        const stairResidue = (r: ReturnType<typeof toOfp>): JsonObject => {
          const st = list(r.ofp, 'stairs').find(x => x.id === 'i-97M1AKtuvd')
          if (st === undefined) fail('sample 29 has no stair i-97M1AKtuvd')
          return isJsonObject(st.extensions) && isJsonObject(st.extensions.simpledraw) ? st.extensions.simpledraw : {}
        }
        const pointers = (r: JsonObject): string[] => [...Object.keys(isJsonObject(r.set) ? r.set : {}), ...(Array.isArray(r.unset) ? r.unset as string[] : [])]
        const normal = stairResidue(exporting(text, 'sample 29'))
        let zero: ReturnType<typeof toOfp>
        try {
          zero = toOfp(text, { stairPattern: 0 })
        } catch (e) {
          fail(`sample 29 with a stair-pattern tolerance of 0: the export failed: ${(e as Error).message}`)
        }
        check(sha256Hex(zero.bytes) === zero.checkedSha256, 'the write-time check did not read the bytes written')
        const back = importOfp(zero.bytes, { stairPattern: 0 })
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        sameFile('sample 29 at zero tolerance', back.simpledraw, original)
        const extra = pointers(stairResidue(zero)).filter(p => !pointers(normal).includes(p))
        check(extra.length > 0, `the residue at zero tolerance holds nothing the normal one does not: ${show(stairResidue(zero))}`)
        check(extra.some(p => p.startsWith('/i-97M1AKtuvd/')), `no entry under the staircase: ${show(extra)}`)
        c.count(extra.length)
      }
    },
    {
      // Sample 29's OFP output imported reports nothing in any section: its
      // dimension gives the wall back its setting, its worktops are absorbed, and
      // its stacking matches SimpleDraw's own order.
      id: 'sample/29/reimport-report',
      run (c) {
        const r = exporting(sample(c, s.root, '29'), 'sample 29')
        const back = importOfp(r.bytes)
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        for (const sec of ['Repaired', 'Lost', 'Changed to fit SimpleDraw']) {
          check(back.reportText.includes(`${sec}\n  Nothing.\n`), `the report's "${sec}" section is not "Nothing.":\n${back.reportText}`)
        }
        c.count(3)
      }
    },
    {
      // Which track gives which edge and offset, from the current fields or the
      // older ones, and which dimensions are listed: a centre line that is not the
      // reference line, an end that is a T or a corner of ends that share no point.
      id: 'dimensions/forward-rules',
      run (c) {
        const file = drawing({
          points: [
            point('p-W1start001', 0, 0), point('p-W1end00001', 4, 0),
            point('p-W2start001', 0, 5), point('p-W2end00001', 4, 5),
            point('p-W3start001', 0, -5), point('p-W3end00001', 4, -5),
            point('p-W4start001', 0, -10), point('p-W4end00001', 4, -10),
            point('p-W5start001', 0, 15), point('p-W5end00001', 4, 15),
            point('p-Astart0001', 0, 20), point('p-ABcorner01', 4, 20), point('p-Bend000001', 4, 24),
            point('p-Cstart0001', 10, 20), point('p-Cend000001', 14, 20), point('p-Dstart0001', 14, 20), point('p-Dend000001', 14, 24),
            point('p-Estart0001', 20, 20), point('p-Eend000001', 24, 20), point('p-Fstart0001', 24, 18), point('p-Fend000001', 24, 22)
          ],
          lines: [
            // Both widths: primary the right face, secondary the left, tertiary the
            // centre, here the reference line; current fields, one offset each.
            wallLine('l-W1Wall0001', 'p-W1start001', 'p-W1end00001', 0.1, 0.1, {
              showPrimaryLength: 'always', primaryLengthOffset: 0.5, showSecondaryLength: 'always', secondaryLengthOffset: 'default',
              showTertiaryLength: 'always', tertiaryLengthOffset: 0.3
            }),
            // Unequal widths: the centre line is 0.05 m left of the reference line.
            wallLine('l-W2Wall0001', 'p-W2start001', 'p-W2end00001', 0.2, 0.1, { showTertiaryLength: 'always' }),
            // No inside width: the primary track is the right side; the old boolean.
            wallLine('l-W3Wall0001', 'p-W3start001', 'p-W3end00001', 0.3, 0, { showDimension: true }),
            // No outside width: the primary track is the left side; an older field.
            wallLine('l-W4Wall0001', 'p-W4start001', 'p-W4end00001', 0, 0.2, { showPrimaryMeasurement: 'length' }),
            // Current fields present: the older one is not read.
            wallLine('l-W5Wall0001', 'p-W5start001', 'p-W5end00001', 0.1, 0.1, { showPrimaryLength: 'never', showPrimaryMeasurement: 'length' }),
            // A corner of ends that share a point: not listed.
            wallLine('l-AWall00001', 'p-Astart0001', 'p-ABcorner01', 0.1, 0.1, { showPrimaryLength: 'always' }),
            wallLine('l-BWall00001', 'p-ABcorner01', 'p-Bend000001', 0.1, 0.1),
            // The same corner, its ends on two points: listed.
            wallLine('l-CWall00001', 'p-Cstart0001', 'p-Cend000001', 0.1, 0.1, { showPrimaryLength: 'always' }),
            wallLine('l-DWall00001', 'p-Dstart0001', 'p-Dend000001', 0.1, 0.1),
            // A T on the middle of a wall: listed.
            wallLine('l-EWall00001', 'p-Estart0001', 'p-Eend000001', 0.1, 0.1, { showPrimaryLength: 'always' }),
            wallLine('l-FWall00001', 'p-Fstart0001', 'p-Fend000001', 0.1, 0.1)
          ]
        })
        const r = roundTrip('the dimensions drawing', file)
        const dims = new Map(list(r.ofp, 'dimensions').map(d => [d.id as string, core(d)]))
        const want: JsonObject[] = [
          { id: 'l-W1Wall0001.primary', of: { element: 'l-W1Wall0001', edge: 'right' }, offset: -0.5, derived: { from: [0, -0.1], to: [4, -0.1] } },
          { id: 'l-W1Wall0001.secondary', of: { element: 'l-W1Wall0001', edge: 'left' }, offset: 0.2, derived: { from: [0, 0.1], to: [4, 0.1] } },
          { id: 'l-W1Wall0001.tertiary', of: { element: 'l-W1Wall0001', edge: 'reference' }, offset: 0.3, derived: { from: [0, 0], to: [4, 0] } },
          { id: 'l-W2Wall0001.tertiary', of: { element: 'l-W2Wall0001', edge: 'reference' }, offset: 0.05, derived: { from: [0, 5], to: [4, 5] } },
          { id: 'l-W3Wall0001.primary', of: { element: 'l-W3Wall0001', edge: 'right' }, offset: -0.2, derived: { from: [0, -5], to: [4, -5] } },
          { id: 'l-W4Wall0001.primary', of: { element: 'l-W4Wall0001', edge: 'left' }, offset: 0.2, derived: { from: [0, -10], to: [4, -10] } },
          // The right faces as joined: mitred at the corner to x = 4.1, trimmed at the
          // T to F's near (left, west) face, x = 23.9.
          { id: 'l-AWall00001.primary', of: { element: 'l-AWall00001', edge: 'right' }, offset: -0.2, derived: { from: [0, 19.9], to: [4.1, 19.9] } },
          { id: 'l-CWall00001.primary', of: { element: 'l-CWall00001', edge: 'right' }, offset: -0.2, derived: { from: [10, 19.9], to: [14.1, 19.9] } },
          { id: 'l-EWall00001.primary', of: { element: 'l-EWall00001', edge: 'right' }, offset: -0.2, derived: { from: [20, 19.9], to: [23.9, 19.9] } }
        ]
        check(dims.size === want.length, `the dimensions written: ${show([...dims.keys()])}`)
        for (const w of want) sameJson(w.id as string, dims.get(w.id as string), w)
        sameJson('listed under "dimensions"', listedDimensions(r), ['l-W2Wall0001.tertiary', 'l-CWall00001.primary', 'l-EWall00001.primary'])
        c.count(want.length)
      }
    },
    {
      // How a corner ends a face. Walls that both end at a corner run opposite ways,
      // so each face meets the other wall's face on the same side of the corner,
      // the one of the other name: OFP's mitre, where SimpleDraw pairs faces by name
      // and draws a notch, so both are listed. A corner whose short wall SimpleDraw
      // cuts square lists that wall only. And a corner of ends on two points, stated
      // on the wall that has the dimension, is listed as when the other states it.
      id: 'dimensions/joined-ends',
      run (c) {
        const file = drawing({
          points: [
            point('p-HhAstart01', 0, 0), point('p-HhCorner01', 4, 0), point('p-HhBstart01', 4, 3),
            point('p-SqWstart01', 0, 10), point('p-SqCorner01', 4, 10), point('p-SqXend0001', 3.5, 10.15),
            point('p-OcCstart01', 10, 20), point('p-OcCend0001', 14, 20), point('p-OcDstart01', 14, 20), point('p-OcDend0001', 14, 24)
          ],
          lines: [
            // A runs east and B south, both ending at (4, 0), each 0.3 m on its left
            // only: A's left face is y = 0.3 and B's is x = 4.3; the right faces are
            // the reference lines, y = 0 and x = 4. A's right face (the corner's
            // outside) meets B's left, at (4.3, 0); A's left (inside) meets B's
            // right, at (4, 0.3). B's right face meets A's left, at (4, 0.3).
            wallLine('l-HhWallA001', 'p-HhAstart01', 'p-HhCorner01', 0.3, 0, { showPrimaryLength: 'always', showSecondaryLength: 'always' }),
            wallLine('l-HhWallB001', 'p-HhBstart01', 'p-HhCorner01', 0.3, 0, { showPrimaryLength: 'always' }),
            // W runs east to (4, 10); X turns sharply back from there to (3.5, 10.15),
            // 0.522 m, its end 0.15 m from W's reference line, beyond a T's reach
            // (0.01 m past W's 0.1 m face). Each 0.1 m a side. The mitre moves each
            // face 0.1 × (1 + cos φ) / sin φ = 0.6814 m along the wall (φ the angle
            // between X and the way back along W: cos φ = 0.9578, sin φ = 0.2873),
            // which with the face's 0.1 m across is 0.6887 m: longer than X, which is
            // trimmed, so SimpleDraw cuts X's end square; under 7.5 × 0.1 m, and W is
            // 4 m long, so W's end is mitred.
            wallLine('l-SqWallW001', 'p-SqWstart01', 'p-SqCorner01', 0.1, 0.1, { showPrimaryLength: 'always' }),
            wallLine('l-SqWallX001', 'p-SqCorner01', 'p-SqXend0001', 0.1, 0.1, { showPrimaryLength: 'always' }),
            // forward-rules' C and D, D first in the file, so C states the corner.
            wallLine('l-OcWallD001', 'p-OcDstart01', 'p-OcDend0001', 0.1, 0.1),
            wallLine('l-OcWallC001', 'p-OcCstart01', 'p-OcCend0001', 0.1, 0.1, { showPrimaryLength: 'always' })
          ]
        })
        const r = roundTrip('the joined ends drawing', file)
        const dims = new Map(list(r.ofp, 'dimensions').map(d => [d.id as string, core(d)]))
        const want: JsonObject[] = [
          { id: 'l-HhWallA001.primary', of: { element: 'l-HhWallA001', edge: 'right' }, offset: -0.2, derived: { from: [0, 0], to: [4.3, 0] } },
          { id: 'l-HhWallA001.secondary', of: { element: 'l-HhWallA001', edge: 'left' }, offset: 0.2, derived: { from: [0, 0.3], to: [4, 0.3] } },
          { id: 'l-HhWallB001.primary', of: { element: 'l-HhWallB001', edge: 'right' }, offset: -0.2, derived: { from: [4, 3], to: [4, 0.3] } },
          { id: 'l-OcWallC001.primary', of: { element: 'l-OcWallC001', edge: 'right' }, offset: -0.2, derived: { from: [10, 19.9], to: [14.1, 19.9] } }
        ]
        for (const w of want) sameJson(w.id as string, dims.get(w.id as string), w)
        check(dims.has('l-SqWallW001.primary') && dims.has('l-SqWallX001.primary'), `the dimensions written: ${show([...dims.keys()])}`)
        check(dims.size === want.length + 2, `the dimensions written: ${show([...dims.keys()])}`)
        sameJson('listed under "dimensions"', listedDimensions(r), ['l-HhWallA001.primary', 'l-HhWallA001.secondary', 'l-HhWallB001.primary', 'l-SqWallX001.primary', 'l-OcWallC001.primary'])
        c.count(want.length + 2)
      }
    },
    {
      // Settings and faces, worked out by hand:
      // - The drawing's measurementSettings, offset -1 and minimum 5: a 4 m wall's
      //   primary (right) face takes OFP offset 1, and is listed, being shorter
      //   than 5 m.
      // - A corner turning left: A's left face (y = 0.1) meets B's left face
      //   (x = 3.9), so its secondary track measures 3.9 m, under its own minimum of
      //   3.95 m though the reference line is 4 m: listed.
      // - Widths 0.1 (left) and 0.3: the centre line is (0.1 - 0.3) / 2 = -0.1 m, to
      //   the right of the reference line, so the tertiary offset, stored nowhere, is -0.1 + 0,
      //   rounded (unrounded, 0.10000000000000002).
      id: 'dimensions/settings-and-faces',
      run (c) {
        const settings = roundTrip('a drawing with its own measurement settings', drawing({
          points: [point('p-SetStart01', 0, 0), point('p-SetEnd0001', 4, 0)],
          lines: [wallLine('l-SetWall001', 'p-SetStart01', 'p-SetEnd0001', 0.1, 0.1, { showPrimaryLength: 'always' })]
        }, { measurementSettings: { measurementOffset: -1, minDisplayValue: 5 } }))
        sameJson('l-SetWall001.primary', core(list(settings.ofp, 'dimensions')[0] ?? {}), { id: 'l-SetWall001.primary', of: { element: 'l-SetWall001', edge: 'right' }, offset: 1, derived: { from: [0, -0.1], to: [4, -0.1] } })
        sameJson('listed under "dimensions"', listedDimensions(settings), ['l-SetWall001.primary'])
        const corner = roundTrip('a corner turning left', drawing({
          points: [point('p-FaceA00001', 0, 0), point('p-FaceCorner1', 4, 0), point('p-FaceB00001', 4, 4)],
          lines: [
            wallLine('l-FaceWallA1', 'p-FaceA00001', 'p-FaceCorner1', 0.1, 0.1, { showSecondaryLength: 'always', secondaryMeasurementMinDisplayValue: 3.95 }),
            wallLine('l-FaceWallB1', 'p-FaceCorner1', 'p-FaceB00001', 0.1, 0.1)
          ]
        }))
        sameJson('l-FaceWallA1.secondary', core(list(corner.ofp, 'dimensions')[0] ?? {}), { id: 'l-FaceWallA1.secondary', of: { element: 'l-FaceWallA1', edge: 'left' }, offset: 0.2, derived: { from: [0, 0.1], to: [3.9, 0.1] } })
        sameJson('listed under "dimensions"', listedDimensions(corner), ['l-FaceWallA1.secondary'])
        const centre = roundTrip('a wall of widths 0.1 and 0.3', drawing({
          points: [point('p-CentreS001', 0, 0), point('p-CentreE001', 4, 0)],
          lines: [wallLine('l-CentreW001', 'p-CentreS001', 'p-CentreE001', 0.1, 0.3, { showTertiaryLength: 'always' })]
        }))
        sameJson('l-CentreW001.tertiary', core(list(centre.ofp, 'dimensions')[0] ?? {}), { id: 'l-CentreW001.tertiary', of: { element: 'l-CentreW001', edge: 'reference' }, offset: -0.1, derived: { from: [0, 0], to: [4, 0] } })
        // The minimum a track's span is compared with: the track's own unless it is
        // "default" or 0, then the drawing's (a 0 kept), then 0.1 m when the drawing has
        // measurement settings without one, and 0.05 m when it has none.
        const minima: [string, JsonObject, JsonObject, number, boolean][] = [
          ['a track minimum of 0 under a drawing minimum of 5', { primaryMeasurementMinDisplayValue: 0 }, { minDisplayValue: 5 }, 3, true],
          ['a "default" track minimum under a drawing minimum of 5', { primaryMeasurementMinDisplayValue: 'default' }, { minDisplayValue: 5 }, 3, true],
          ['a 0.1 m wall under a drawing minimum of 0', {}, { minDisplayValue: 0 }, 0.1, false],
          ['a 0.001 m wall under a drawing minimum of 0', {}, { minDisplayValue: 0 }, 0.001, false],
          ['a track minimum of 0 under a drawing minimum of 0', { primaryMeasurementMinDisplayValue: 0 }, { minDisplayValue: 0 }, 0.1, false],
          ['a 0.1 m wall in a drawing with settings but no minimum', {}, {}, 0.1, true],
          ['a 0.1001 m wall in a drawing with settings but no minimum', {}, {}, 0.1001, false]
        ]
        for (const [what, track, settings, length, listed] of minima) {
          const r = roundTrip(what, drawing({
            points: [point('p-MinS000001', 0, 0), point('p-MinE000001', length, 0)],
            lines: [wallLine('l-MinWall001', 'p-MinS000001', 'p-MinE000001', 0.1, 0.1, { showPrimaryLength: 'always', ...track })]
          }, { measurementSettings: settings }))
          sameJson(`${what}: listed under "dimensions"`, listedDimensions(r), listed ? ['l-MinWall001.primary'] : [])
        }
        // A drawing with no measurementSettings at all, or falsy ones, for which the load
        // installs its own, gets 0.05 m, not 0.1 m.
        for (const header of [{}, { measurementSettings: null }, { measurementSettings: false }, { measurementSettings: 0 }, { measurementSettings: '' }] as JsonObject[]) {
          for (const [length, listed] of [[0.05, true], [0.0501, false], [0.1, false]] as const) {
            const what = `a ${length} m wall in a drawing with ${Object.hasOwn(header, 'measurementSettings') ? show(header.measurementSettings) : 'no'} measurement settings`
            const r = roundTrip(what, drawing({
              points: [point('p-MinS000002', 0, 0), point('p-MinE000002', length, 0)],
              lines: [wallLine('l-MinWall002', 'p-MinS000002', 'p-MinE000002', 0.1, 0.1, { showPrimaryLength: 'always' })]
            }, header))
            sameJson(`${what}: listed under "dimensions"`, listedDimensions(r), listed ? ['l-MinWall002.primary'] : [])
          }
        }
        // Sides, start to end, left the outside: on a wall of no width the primary
        // length sits to the right, 0.2 m out by default; a positive offset keeps it
        // right, a negative one puts it left. With only an inside width the primary
        // track measures the external face, the reference line, on the left.
        const sides: [string, number, number, JsonObject, JsonObject][] = [
          ['no width, the default offset', 0, 0, {}, { edge: 'right', offset: -0.2 }],
          ['no width, offset 0.5', 0, 0, { primaryLengthOffset: 0.5 }, { edge: 'right', offset: -0.5 }],
          ['no width, offset -0.5', 0, 0, { primaryLengthOffset: -0.5 }, { edge: 'right', offset: 0.5 }],
          ['only an inside width', 0, 0.1, {}, { edge: 'left', offset: 0.2 }]
        ]
        for (const [what, outside, inside, extra, want] of sides) {
          const r = roundTrip(what, drawing({
            points: [point('p-SideS00001', 0, 0), point('p-SideE00001', 4, 0)],
            lines: [wallLine('l-SideWall01', 'p-SideS00001', 'p-SideE00001', outside, inside, { showPrimaryLength: 'always', ...extra })]
          }))
          const d = list(r.ofp, 'dimensions')[0] ?? {}
          sameJson(what, { edge: (d.of as JsonObject | undefined)?.edge ?? null, offset: d.offset ?? 0 }, want)
        }
        // A track ends at its line's own face corner, the notch included, so at a
        // head-to-head corner (A east into P, B south into P, 0.1 m each side) the
        // dimension is listed.
        const heads = roundTrip('a head-to-head corner', drawing({
          points: [point('p-HeadA00001', -4, 0), point('p-HeadP00001', 0, 0), point('p-HeadB00001', 0, -4)],
          lines: [
            wallLine('l-HeadWallA1', 'p-HeadA00001', 'p-HeadP00001', 0.1, 0.1, { showPrimaryLength: 'always' }),
            wallLine('l-HeadWallB1', 'p-HeadB00001', 'p-HeadP00001', 0.1, 0.1)
          ]
        }))
        sameJson('a head-to-head corner: listed under "dimensions"', listedDimensions(heads), ['l-HeadWallA1.primary'])
        c.count(13)
      }
    },
    {
      // A track's fields travel with its dimension: another tool deletes it, and the
      // wall comes back without `showPrimaryLength` or `showPrimaryLengthAt`.
      id: 'dimensions/track-fields-travel',
      run (c) {
        const file = drawing({
          points: [point('p-TravelS001', 0, 0), point('p-TravelE001', 4, 0)],
          lines: [wallLine('l-TravelW001', 'p-TravelS001', 'p-TravelE001', 0.1, 0.1, { showPrimaryLength: 'always', showPrimaryLengthAt: 'edges' })]
        })
        const doc = clone(roundTrip('a shown length at the edges', file).ofp)
        check(list(doc, 'dimensions').length === 1, 'the wall has no dimension to delete')
        delete doc.dimensions
        const back = importing(JSON.stringify(doc), 'the dimension deleted')
        const want = clone(file)
        const line = lineOf(want, 'l-TravelW001')
        delete line.showPrimaryLength
        delete line.showPrimaryLengthAt
        sameFile('the dimension deleted', back.simpledraw, want)
        c.count(1)
      }
    },
    {
      // `showDimension: true` beside a stored `showPrimaryMeasurement: "never"`: the
      // load overwrites the stored field with a length shown adjacent, so both walls
      // have a dimension, and neither is listed.
      id: 'dimensions/show-dimension-and-older-field',
      run (c) {
        const file = drawing({
          points: [point('p-OlderS0001', 0, 0), point('p-OlderE0001', 4, 0), point('p-OlderS0002', 0, 5), point('p-OlderE0002', 4, 5)],
          lines: [
            wallLine('l-OlderWall1', 'p-OlderS0001', 'p-OlderE0001', 0.1, 0.1, { showDimension: true, showPrimaryMeasurement: 'never' }),
            // Shown either way: not listed.
            wallLine('l-OlderWall2', 'p-OlderS0002', 'p-OlderE0002', 0.1, 0.1, { showDimension: true, showPrimaryMeasurement: 'length' })
          ]
        })
        const r = roundTrip('showDimension beside an older field', file)
        sameJson('the dimensions written', list(r.ofp, 'dimensions').map(d => d.id), ['l-OlderWall1.primary', 'l-OlderWall2.primary'])
        check(r.report.sections[1].lines.length === 0, `listed: ${r.reportText}`)
        c.count(1)
      }
    },
    {
      // A dimension another tool adds to a wall it also moved: the wall's residue no
      // longer applies, so nothing of it is ignored, and the wall is reported as
      // changed; its track shows the added length.
      id: 'dimensions/core-wins-only-where-residue-applies',
      run (c) {
        const file = drawing({
          points: [point('p-CoreMoved1', 0, 0), point('p-CoreMoved2', 4, 0)],
          lines: [wallLine('l-CoreMoved1', 'p-CoreMoved1', 'p-CoreMoved2', 0.1, 0.1, { showPrimaryLength: 'never', showPrimaryMeasurement: 'never' })]
        })
        const doc = clone(roundTrip('a wall whose primary track never shows', file).ofp)
        const wall = list(doc, 'walls')[0]
        wall.end = [5, 0]
        doc.dimensions = [{ id: 'd-added', of: { element: 'l-CoreMoved1', edge: 'right' }, offset: -0.4 }]
        const back = importing(JSON.stringify(doc), 'a moved wall with a dimension added')
        const line = lineOf(back.simpledraw, 'l-CoreMoved1')
        check(line.showPrimaryLength === 'always' && line.primaryLengthOffset === 0.4, `the wall's primary track: ${show(line)}`)
        check(back.notes.ignored.length === 0, `ignored: ${show(back.notes.ignored)}`)
        sameJson('changed', back.notes.changed, ['l-CoreMoved1'])
        c.count(1)
      }
    },
    {
      // Another tool's tertiary offset of 1e-9 on widths 0.1 and 0.3: at OFP's
      // precision that is 0, the centre line, which lies 0.1 m to the right of the
      // reference line, so the track's own offset is 0.1.
      id: 'dimensions/tertiary-offset-precision',
      run (c) {
        const back = importing(ofpFile([{ id: 'l-PrecisionW', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.3 }],
          [{ id: 'd-precise', of: { element: 'l-PrecisionW', edge: 'reference' }, offset: 1e-9 }]), 'a tertiary offset finer than OFP\'s precision')
        const line = lineOf(back.simpledraw, 'l-PrecisionW')
        check(line.tertiaryLengthOffset === 0.1, `tertiaryLengthOffset is ${show(line.tertiaryLengthOffset)}`)
        c.count(1)
      }
    },
    {
      // Another tool's dimensions of walls: each sets the track its edge names, at
      // its offset; the reference line of a wall with one width is the primary
      // track; a second dimension on a track is a plain line along the edge it
      // measures, showing its length at its offset; one of a wall that does not
      // exist is dropped by the repairs.
      id: 'dimensions/rebuild-rules',
      run (c) {
        const doc = ofpFile([
          { id: 'l-RebuildW01', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
          { id: 'l-RebuildW02', start: [0, 5], end: [4, 5], leftWidth: 0.3, rightWidth: 0 },
          { id: 'l-RebuildW03', start: [0, 10], end: [4, 10], leftWidth: 0.2, rightWidth: 0.1 },
          { id: 'l-RebuildW04', start: [0, 15], end: [4, 15], leftWidth: 0, rightWidth: 0.2 }
        ], [
          { id: 'd-1', of: { element: 'l-RebuildW01', edge: 'right' }, offset: -0.3 },
          { id: 'd-2', of: { element: 'l-RebuildW01', edge: 'left' }, offset: 0.4 },
          { id: 'd-3', of: { element: 'l-RebuildW01' }, offset: 0.25 },
          { id: 'd-4', of: { element: 'l-RebuildW02', edge: 'reference' }, offset: -0.2 },
          { id: 'd-5', of: { element: 'l-RebuildW02', edge: 'right' }, offset: -0.6 },
          { id: 'd-6', of: { element: 'l-RebuildW03', edge: 'reference' }, offset: 0.25 },
          { id: 'd-7', of: { element: 'l-RebuildW04', edge: 'reference' }, offset: 0.35 },
          { id: 'd-8', of: { element: 'l-NoSuchWall' }, offset: 0.25 }
        ])
        const back = importing(doc, 'another tool\'s dimensions')
        const want: Record<string, JsonObject> = {
          'l-RebuildW01': { showPrimaryLength: 'always', primaryLengthOffset: 0.3, showSecondaryLength: 'always', secondaryLengthOffset: 0.4, showTertiaryLength: 'always', tertiaryLengthOffset: 0.25 },
          'l-RebuildW02': { showPrimaryLength: 'always', primaryLengthOffset: 0.2 },
          // The centre line is 0.05 m left of the reference line.
          'l-RebuildW03': { showTertiaryLength: 'always', tertiaryLengthOffset: 0.2 },
          // No left width: the primary track is the left side, its offset positive to the left.
          'l-RebuildW04': { showPrimaryLength: 'always', primaryLengthOffset: 0.35 }
        }
        for (const [id, fields] of Object.entries(want)) {
          const line = lineOf(back.simpledraw, id)
          const got = Object.fromEntries(Object.entries(line).filter(([k]) => /Length|Measurement|Dimension|Intervals/.test(k)))
          sameJson(id, got, fields)
        }
        // A second dimension on a track: d-5, on W02's right face, which with no right
        // width is its reference line, from (0, 5) to (4, 5); the line runs as the
        // wall does, so its primary track is on the right, 0.6 m out where the
        // dimension's -0.6 is. One of a wall that does not exist, with no derived
        // ends, is dropped by the repairs.
        sameJson('not converted', back.notes.notConverted.map(n => n.id ?? null), [])
        const hashed = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`
        const [from, to] = [hashed('p', 'd-5:from'), hashed('p', 'd-5:to')]
        sameJson('d-5 as a line', lineOf(back.simpledraw, hashed('l', 'd-5')), { id: hashed('l', 'd-5'), type: 'line', start: from, end: to, draft: false, lineType: 'line', displayLayer: 'front', showPrimaryLength: 'always', primaryLengthOffset: 0.6 })
        const pointAt = (id: string): Json => { const p = list(back.simpledraw.data as JsonObject, 'points').find(x => x.id === id); return p === undefined ? null : [p.x as number, p.y as number] }
        sameJson('its ends', [pointAt(from), pointAt(to)], [[0, 5], [4, 5]])
        sameJson('its line in the report', back.notes.lines.filter(l => l.key === 'dimension-free').map(l => l.id ?? null), ['d-5'])
        sameJson('dropped', back.notes.droppedElements.map(d => [d.id, d.reason]), [['d-8', 'measures an element that does not exist, with no derived ends']])
        c.count(Object.keys(want).length)
      }
    },
    {
      // A dimension another tool adds on a track whose fields the wall's residue
      // holds: the dimension in core wins, and the residue's entries on that
      // track are reported as ignored.
      id: 'dimensions/core-wins-over-wall-residue',
      run (c) {
        const file = drawing({
          points: [point('p-CoreWins01', 0, 0), point('p-CoreWins02', 4, 0)],
          lines: [wallLine('l-CoreWins01', 'p-CoreWins01', 'p-CoreWins02', 0.1, 0.1, { showPrimaryLength: 'never', showPrimaryMeasurement: 'never' })]
        })
        const doc = clone(roundTrip('a wall whose primary track never shows', file).ofp)
        check(list(doc, 'dimensions').length === 0, 'the wall already has a dimension')
        doc.dimensions = [{ id: 'd-added', of: { element: 'l-CoreWins01', edge: 'right' }, offset: -0.4 }]
        const back = importing(JSON.stringify(doc), 'a dimension added by another tool')
        const line = lineOf(back.simpledraw, 'l-CoreWins01')
        check(line.showPrimaryLength === 'always' && line.primaryLengthOffset === 0.4, `the wall's primary track: ${show(line)}`)
        const ignored = back.notes.ignored.map(i => i.pointer).sort()
        sameJson('ignored', ignored, ['/l-CoreWins01/showPrimaryLength', '/l-CoreWins01/showPrimaryMeasurement'])
        // Reported by wall, on their own line, and not as entries SimpleDraw could not use.
        const full = importOfp(JSON.stringify(doc))
        if (!full.ok) fail(`the import failed: ${full.reason}`)
        sameJson('replaced', listedUnder(full, 'length settings were replaced'), ['l-CoreWins01'])
        check(!full.reportText.includes('ignored, because SimpleDraw could not use'), `the report:\n${full.reportText}`)
        c.count(1)
      }
    },
    {
      // A second dimension on a track measures the face as OFP joins it: wall a's
      // left face, which meets b's at the corner, runs from (0, 0.1) to (3.9, 0.1).
      // Its 1 m to the left is the line's primary track at -1. A dimension of
      // SimpleDraw's own, now second on its track behind one another tool put
      // first, is a line too, and its residue (it carries the older field), which
      // would set the track, is not applied: the first sets it.
      id: 'dimensions/second-on-track',
      run (c) {
        const hashed = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`
        const back = importing(ofpFile([
          { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
          { id: 'b', start: [4, 0], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'a', toEnd: 'end' }] }
        ], [
          { id: 'd-first', of: { element: 'a', edge: 'left' }, offset: 0.5 },
          { id: 'd-second', of: { element: 'a', edge: 'left' }, offset: 1 }
        ]), 'two dimensions on a joined face')
        const line = lineOf(back.simpledraw, hashed('l', 'd-second'))
        const pointAt = (id: Json | undefined): Json => { const p = list(back.simpledraw.data as JsonObject, 'points').find(x => x.id === id); return p === undefined ? null : [p.x as number, p.y as number] }
        sameJson('its ends', [pointAt(line.start), pointAt(line.end)], [[0, 0.1], [3.9, 0.1]])
        sameJson('its offset', line.primaryLengthOffset ?? null, -1)
        const file = drawing({
          points: [point('p-SecondOn01', 0, 0), point('p-SecondOn02', 4, 0)],
          lines: [wallLine('l-SecondOn01', 'p-SecondOn01', 'p-SecondOn02', 0.1, 0.1, { showPrimaryLength: 'always', primaryLengthOffset: 0.3, showPrimaryMeasurement: 'length' })]
        })
        const doc = clone(roundTrip('a wall whose primary track shows', file).ofp)
        const own = list(doc, 'dimensions')
        check(own.length === 1 && isJsonObject(own[0].extensions), `the export's dimensions: ${show(own)}`)
        doc.dimensions = [{ id: 'd-before', of: { element: 'l-SecondOn01', edge: 'right' }, offset: -0.7 }, ...own]
        const full = importOfp(JSON.stringify(doc))
        if (!full.ok) fail(`the import failed: ${full.reason}`)
        const wall = lineOf(full.simpledraw, 'l-SecondOn01')
        check(wall.showPrimaryLength === 'always' && wall.primaryLengthOffset === 0.7 && wall.showPrimaryMeasurement === undefined, `the wall's primary track: ${show(wall)}`)
        sameJson('not restored', full.notes.failed.map(f => f.carrier), [own[0].id as string])
        sameJson('written as lines', full.notes.lines.filter(l => l.key === 'dimension-free').map(l => l.id ?? null), [own[0].id as string])
        c.count(2)
      }
    },
    ...(['inside', 'outside'] as const).map((side): Case => ({
      // A dimension is listed when its span is no longer than its track's minimum
      // display value: a 0.5 m face at a minimum of 0.4999 m is shown; at 0.5 m it
      // is hidden by SimpleDraw and listed.
      id: `tolerance/min-display-value/${side}`,
      run (c) {
        const min = side === 'inside' ? 0.4999 : 0.5
        const file = drawing({
          points: [point('p-MinShown01', 0, 0), point('p-MinShown02', 0.5, 0)],
          lines: [wallLine('l-MinShown01', 'p-MinShown01', 'p-MinShown02', 0.1, 0.1, { showPrimaryLength: 'always', primaryMeasurementMinDisplayValue: min })]
        })
        const r = roundTrip(`a 0.5 m wall with a minimum of ${min} m`, file)
        check(list(r.ofp, 'dimensions').length === 1, `the wall has ${list(r.ofp, 'dimensions').length} dimensions`)
        sameJson('listed under "dimensions"', listedDimensions(r), side === 'inside' ? [] : ['l-MinShown01.primary'])
        c.count(1)
      }
    }))
  ]
}
