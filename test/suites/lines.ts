// Plain lines and chains, beyond what the samples and forward fixtures assert whole:
// the worked example, what a plain line's dimension becomes when another tool edits the
// file around it, what a chain keeps when a neighbour goes, residues that cannot name
// its lines, and the ends the import reports. Expected values come from the mapping's
// rules or the samples, never from the converter.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { fingerprint } from '../../src/simpledraw/fingerprint.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const drawing = (data: JsonObject): JsonObject => ({ name: 'Lines', description: '', width: 60, height: 60, units: 'm', mode: 'floorplan', data, formatVersion: 4 })
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const plain = (id: string, start: string, end: string, outside: number, inside: number, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: 'line', displayLayer: 'front', ...(outside > 0 ? { outsideWidth: outside } : {}), ...(inside > 0 ? { insideWidth: inside } : {}), ...extra })
const wall = (id: string, start: Json, end: Json, extra: JsonObject = {}): JsonObject => ({ id, start, end, leftWidth: 0.1, rightWidth: 0.1, ...extra })
const listIn = (doc: JsonObject, key: string): JsonObject[] => (doc[key] ?? []) as JsonObject[]
const dataOf = (f: JsonObject, key: string): JsonObject[] => listIn(f.data as JsonObject, key)
const lineOf = (f: JsonObject, id: string): JsonObject => dataOf(f, 'lines').find(l => l.id === id) ?? fail(`no line ${id}`)

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}

// Each report line's key, with the ids it lists.
function reported (r: ImportResult): Record<string, string[]> {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  const problems = loadCheckProblems(r.simpledraw)
  if (problems.length > 0) fail(`SimpleDraw would not load it: ${problems.join('; ')}`)
  return Object.fromEntries(r.report.sections.flatMap(s => s.lines.map((l, i) => [s.keys![i], [...(l.ids ?? [])].sort()])))
}
const fileOf = (r: ImportResult): JsonObject => (r.ok ? r.simpledraw : fail(`the import failed: ${r.reason}`))

// Two black lines, a chain with a corner at (4, 0), and a red one on from (4, -3), each
// 0.1 m wide a side; the black lines' outer faces show their length.
const FIRST = 'l-EditFirst1'
const LATER = 'l-EditLater2'
const RED = 'l-EditRedNb3'
const measured = (): JsonObject => drawing({
  points: [point('p-EditPt000a', 0, 0), point('p-EditPt000b', 4, 0), point('p-EditPt000c', 4, -3), point('p-EditPt000d', 8, -3)],
  lines: [
    plain(FIRST, 'p-EditPt000a', 'p-EditPt000b', 0.1, 0.1, { showSecondaryLength: 'always' }),
    plain(LATER, 'p-EditPt000b', 'p-EditPt000c', 0.1, 0.1, { showSecondaryLength: 'always', secondaryLengthOffset: 0.5 }),
    plain(RED, 'p-EditPt000c', 'p-EditPt000d', 0.1, 0.1, { color: '#ff0000' })
  ]
})
// The end of the black lines and the start of the red one, once they are at one place
// on two points.
const PARTED = { 'line-end-met': [FIRST, RED] }
const ON_FIRST = `${FIRST}.secondary`
const ON_LATER = `${LATER}.secondary`

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // Worked example 3, sample 19's closed chain: its residue names the five member
      // lines in chain order and the five points, and holds nothing else.
      id: 'we/3',
      run (c) {
        const rel = samplePaths(s.root).get('19') ?? fail('there is no sample 19')
        const text = c.readText(rel)
        const file = c.parseJson(text, rel) as JsonObject
        const chain = listIn(exporting(text, 'sample 19').ofp, 'shapes').find(x => x.kind === 'polygon') ?? fail('sample 19 has no polygon')
        // The chain, walked here from the sample: from its first line on, each line
        // starts where the one before it ends.
        const lines = dataOf(file, 'lines').filter(l => l.color === '#008000')
        check(lines.length === 5, `sample 19 has ${lines.length} green lines`)
        const order = [lines[0]]
        while (order.length < 5) order.push(lines.find(l => l.start === order[order.length - 1].end) ?? fail('the green lines do not run head to tail'))
        check(order[4].end === order[0].start, 'the green lines do not close')
        const r = residueOf(chain)
        check(r !== undefined && show(Object.keys(r).sort()) === show(['fp', 'ids']), `the chain's residue is ${show(r)}`)
        check(show(r.ids) === show([...order.map(l => l.id), ...order.map(l => l.start)]), `the residue's ids are ${show(r.ids)}`)
        c.count(1)
      }
    },
    {
      // What a plain line's dimension becomes when another tool edits the file: its line
      // gets the track back while its shape is unchanged; otherwise it stays where it
      // was drawn, as a thin line showing its length, and is listed. Nothing refuses the
      // file.
      id: 'dimensions/plain-line-edits',
      run (c) {
        const original = measured()
        const ofp = exporting(original, 'the measured lines').ofp
        const shape = (d: JsonObject): JsonObject => listIn(d, 'shapes').find(x => x.id === FIRST)!
        const dimension = (d: JsonObject, id: string): JsonObject => listIn(d, 'dimensions').find(x => x.id === id) ?? fail(`no dimension ${id}`)
        // The outer face of the first line runs 4.1 m to the corner, the later one's 3.1 m
        // from it and 0.1 m short of the red line's.
        check(show([dimension(ofp, ON_FIRST).from, dimension(ofp, ON_FIRST).to]) === show([[0, 0.1], [4.1, 0.1]]), `the first is ${show(dimension(ofp, ON_FIRST))}`)
        check(show([dimension(ofp, ON_LATER).from, dimension(ofp, ON_LATER).to]) === show([[4.1, 0.1], [4.1, -2.9]]), `the later is ${show(dimension(ofp, ON_LATER))}`)

        const without = (list: string, id: string) => (d: JsonObject): void => { d[list] = listIn(d, list).filter(x => x.id !== id) }
        const track = (f: JsonObject, id: string): Json => [lineOf(f, id).showSecondaryLength ?? null, lineOf(f, id).secondaryLengthOffset ?? null]
        const kept: Record<string, Json> = { [FIRST]: ['always', null], [LATER]: ['always', 0.5] }
        // The points of the lines that show a length and are none of the original's.
        const thin = (f: JsonObject): string[] => {
          const at = new Map(dataOf(f, 'points').map(p => [p.id, [p.x, p.y]]))
          return dataOf(f, 'lines').filter(l => ![FIRST, LATER, RED].includes(l.id as string) && l.showPrimaryLength === 'always')
            .map(l => show([at.get(l.start as Json), at.get(l.end as Json), l.primaryLengthOffset])).sort()
        }
        const firstThin = show([[0, 0.1], [4.1, 0.1], -0.2])
        const laterThin = show([[4.1, 0.1], [4.1, -2.9], -0.5])
        const cases: [string, (d: JsonObject) => void, { tracks: Record<string, Json | undefined>, thin: string[], report: Record<string, string[]> }][] = [
          ['the first line\'s dimension deleted', without('dimensions', ON_FIRST), { tracks: { [FIRST]: [null, null], [LATER]: kept[LATER] }, thin: [], report: {} }],
          ['the later line\'s dimension deleted', without('dimensions', ON_LATER), { tracks: { [FIRST]: kept[FIRST], [LATER]: [null, null] }, thin: [], report: {} }],
          ['the shape recoloured', d => { shape(d).style = { ...(shape(d).style as JsonObject), stroke: '#0000ff' } },
            { tracks: { [FIRST]: [null, null], [LATER]: undefined }, thin: [firstThin, laterThin], report: { 'changed-by-another-tool': [FIRST, ON_FIRST, ON_LATER], 'dimension-free': [ON_FIRST, ON_LATER], ...PARTED } }],
          ['the shape moved', d => { shape(d).points = (shape(d).points as number[][]).map(p => [p[0], p[1] + 5]) },
            { tracks: { [FIRST]: [null, null], [LATER]: undefined }, thin: [firstThin, laterThin], report: { 'changed-by-another-tool': [FIRST, ON_FIRST, ON_LATER], 'dimension-free': [ON_FIRST, ON_LATER] } }],
          ['the shape deleted', without('shapes', FIRST),
            { tracks: { [FIRST]: undefined, [LATER]: undefined }, thin: [firstThin, laterThin], report: { 'changed-by-another-tool': [ON_FIRST, ON_LATER], 'dimension-free': [ON_FIRST, ON_LATER] } }],
          ['the red neighbour deleted', without('shapes', RED), { tracks: kept, thin: [], report: {} }],
          // The first line keeps its id, which is the shape's; the later one's was only
          // in the extension.
          ['the shape\'s extension taken off', d => { delete shape(d).extensions },
            { tracks: { [FIRST]: kept[FIRST], [LATER]: undefined }, thin: [laterThin], report: { 'changed-by-another-tool': [ON_LATER], 'dimension-free': [ON_LATER], ...PARTED } }],
          ['a residue naming a line that is not there', d => {
            const dim = dimension(d, ON_LATER)
            const core = { ...dim }
            delete core.extensions
            const fp = fingerprint('dimension', core, [{ id: 'l-NotThere01', kind: 'shape', element: undefined, read: 'core' }])
            dim.extensions = { simpledraw: { fp, drop: true, set: { '/l-NotThere01/showSecondaryLength': 'always' } } }
          }, { tracks: { [FIRST]: kept[FIRST], [LATER]: [null, null] }, thin: [laterThin], report: { 'not-restored': [ON_LATER], 'dimension-free': [ON_LATER] } }]
        ]
        sameFile('unchanged', importing(clone(ofp), 'unchanged').simpledraw, original)
        const problems: string[] = []
        for (const [what, change, want] of cases) {
          const d = clone(ofp)
          change(d)
          const r = importOfp(d)
          const report = reported(r)
          const f = fileOf(r)
          for (const [id, t] of Object.entries(want.tracks)) {
            const there = dataOf(f, 'lines').some(l => l.id === id)
            if (there !== (t !== undefined)) problems.push(`${what}: ${id} is ${there ? '' : 'not '}there`)
            else if (t !== undefined && show(track(f, id)) !== show(t)) problems.push(`${what}: ${id}'s track is ${show(track(f, id))}, not ${show(t)}`)
          }
          if (show(thin(f)) !== show([...want.thin].sort())) problems.push(`${what}: thin lines ${show(thin(f))}, not ${show(want.thin)}`)
          if (canonicalJson(report) !== canonicalJson(want.report)) problems.push(`${what}: reported ${show(report)}, not ${show(want.report)}`)
          c.count(1)
        }
        if (problems.length > 0) fail(problems.join(' | '))
      }
    },
    {
      // A door on a plain line is kept whole in the file residue. With its line's shape
      // unchanged it comes back; with the shape deleted, or its line rebuilt under
      // another id, SimpleDraw would drop it, and it is listed.
      id: 'import/file-residue-opening-plain-line',
      run (c) {
        const rel = 'test/fixtures/simpledraw/forward/door-on-plain-line.json'
        const original = c.readJson(rel) as JsonObject
        const hosts = new Set(dataOf(original, 'lines').filter(l => l.lineType === 'line').map(l => l.id))
        const doors = dataOf(original, 'lineItems').filter(d => hosts.has(d.line)).map(d => d.id as string).sort()
        check(doors.length > 0, `${rel} has no doors`)
        const ofp = exporting(clone(original), 'a door on a plain line').ofp
        const back = importing(clone(ofp), 'a door on a plain line')
        sameFile('unchanged', back.simpledraw, original)
        const problems = notesProblems(back.notes)
        check(problems.length === 0, `unchanged: the import noted ${problems.join('; ')}`)
        const gone = clone(ofp)
        gone.shapes = listIn(gone, 'shapes').filter(x => !hosts.has(x.id as Json))
        check(listIn(gone, 'shapes').length < listIn(ofp, 'shapes').length, 'no shape holds a door\'s line')
        const r = importOfp(gone)
        check(show(reported(r)['residue-elements-dropped']) === show(doors), `the doors' lines deleted: ${show(reported(r))}`)
        check(dataOf(fileOf(r), 'lineItems').every(d => !doors.includes(d.id as string)), 'a door is left with no line')
        c.count(2)
      }
    },
    {
      // Lines with uneven sides are written along their middle. The points of each come
      // back where they were, also when another tool changes the shape or wall that
      // shares one: here a wall, and a second uneven line of another colour.
      id: 'lines/offset-points-without-neighbour',
      run (c) {
        const original = drawing({
          points: [point('p-OffPt0000a', 0, 0), point('p-OffPt0000b', 4, 0), point('p-OffPt0000c', 4, 3), point('p-OffPt0000d', -4, 0)],
          lines: [
            { id: 'l-OffWall001', type: 'line', start: 'p-OffPt0000d', end: 'p-OffPt0000a', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 },
            plain('l-OffLine001', 'p-OffPt0000a', 'p-OffPt0000b', 0.1, 0),
            plain('l-OffLine002', 'p-OffPt0000b', 'p-OffPt0000c', 0, 0.3, { color: '#ff0000' })
          ]
        })
        const ofp = exporting(original, 'uneven lines').ofp
        const pts = (id: string): Json => listIn(ofp, 'shapes').find(x => x.id === id)?.points ?? null
        check(show(pts('l-OffLine001')) === show([[0, 0.05], [4, 0.05]]) && show(pts('l-OffLine002')) === show([[4.15, 0], [4.15, 3]]), `core: ${show(pts('l-OffLine001'))}, ${show(pts('l-OffLine002'))}`)
        sameFile('unchanged', importing(clone(ofp), 'uneven lines').simpledraw, original)
        const place = (f: JsonObject, line: string): Json => {
          const at = new Map(dataOf(f, 'points').map(p => [p.id, [p.x, p.y]]))
          return [at.get(lineOf(f, line).start as Json) ?? null, at.get(lineOf(f, line).end as Json) ?? null]
        }
        const want: Record<string, Json> = { 'l-OffLine001': [[0, 0], [4, 0]], 'l-OffLine002': [[4, 0], [4, 3]] }
        const edits: [string, (d: JsonObject) => void, string[]][] = [
          ['the wall deleted', d => { d.walls = [] }, ['l-OffLine001', 'l-OffLine002']],
          ['the wall thicker', d => { listIn(d, 'walls')[0].leftWidth = 0.2 }, ['l-OffLine001', 'l-OffLine002']],
          ['the first line deleted', d => { d.shapes = listIn(d, 'shapes').slice(1) }, ['l-OffLine002']],
          ['the first line recoloured', d => { listIn(d, 'shapes')[0].style = { stroke: '#00ff00', width: 0.1 } }, ['l-OffLine002']],
          ['the second line deleted', d => { d.shapes = listIn(d, 'shapes').slice(0, 1) }, ['l-OffLine001']]
        ]
        for (const [what, change, lines] of edits) {
          const d = clone(ofp)
          change(d)
          const r = importOfp(d)
          for (const id of lines) check(show(place(fileOf(r), id)) === show(want[id]), `${what}: ${id} runs ${show(place(fileOf(r), id))}`)
          check(reported(r)['not-restored'] === undefined, `${what}: ${show(reported(r))}`)
          c.count(1)
        }
      }
    },
    {
      // A shape's residue whose names are not its outline's (too few, one twice, one that
      // is no line id, one another element holds) is not applied, and is listed; the
      // outline comes back from core.
      id: 'lines/residue-names',
      run (c) {
        const shape: JsonObject = { id: 'l-NamesLine1', kind: 'polyline', points: [[0, 0], [2, 0], [2, 2]], style: { width: 0.1 } }
        const other: JsonObject = { id: 'l-NamesWall1', start: [0, -3], end: [4, -3], leftWidth: 0.1, rightWidth: 0.1 }
        const fp = fingerprint('shape', shape)
        const run = (ids: string[]): ImportResult => importOfp({ openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }], defaultView: 'simpledraw.canvas', walls: [other], shapes: [{ ...shape, extensions: { simpledraw: { fp, ids } } }] })
        const good = ['l-NamesLine1', 'l-NamesLine2', 'p-NamesPt00a', 'p-NamesPt00b', 'p-NamesPt00c']
        const named = fileOf(run(good))
        check(show(dataOf(named, 'points').map(p => p.id).filter(id => (id as string).startsWith('p-Names')).sort()) === show(good.slice(2)), `named points: ${show(dataOf(named, 'points'))}`)
        for (const [what, ids] of [
          ['too few', good.slice(0, 4)], ['one twice', [...good.slice(0, 4), 'p-NamesPt00a']], ['another shape\'s first line', ['l-NamesLineX', ...good.slice(1)]],
          ['a line id SimpleDraw would not load', [good[0], 'l NamesLine2', ...good.slice(2)]], ['a wall\'s id for a line', [good[0], 'l-NamesWall1', ...good.slice(2)]], ['a point id with no prefix', [...good.slice(0, 4), 'NamesPoint']]
        ] as [string, string[]][]) {
          const r = run(ids)
          check(show(reported(r)['not-restored']) === show(['l-NamesLine1']), `${what}: ${show(reported(r))}`)
          check(dataOf(fileOf(r), 'lines').filter(l => l.lineType === 'line').length === 2 && dataOf(fileOf(r), 'points').length === 5, `${what}: ${show(dataOf(fileOf(r), 'lines'))}`)
          c.count(1)
        }
      }
    },
    {
      // Two shapes whose residues name one line: the first has it, the second's is not
      // applied. And two dimensions with one id, the first SimpleDraw's own: its line gets
      // its track back, and the other is a line of its own, reported.
      id: 'lines/claimed-twice',
      run (c) {
        const shape = (id: string, y: number): JsonObject => ({ id, kind: 'polyline', points: [[0, y], [2, y], [2, y + 2]], style: { width: 0.1 } })
        const named = (id: string, y: number): JsonObject => ({ ...shape(id, y), extensions: { simpledraw: { fp: fingerprint('shape', shape(id, y)), ids: [id, 'l-TwiceNamed', `p-Twice${y}000a`, `p-Twice${y}000b`, `p-Twice${y}000c`] } } })
        const r = importOfp({ openfloorplan: '0.0.1', shapes: [named('l-TwiceFirst', 0), named('l-TwiceOther', 5)] })
        check(show(reported(r)['not-restored']) === show(['l-TwiceOther']), show(reported(r)))
        check(dataOf(fileOf(r), 'lines').length === 4, `${dataOf(fileOf(r), 'lines').length} lines, not 4`)
        const d = clone(exporting(measured(), 'the measured lines').ofp)
        d.dimensions = [...listIn(d, 'dimensions'), { id: ON_FIRST, from: [20, 0], to: [22, 0] }]
        const two = importOfp(d)
        check(show(reported(two)['dimension-free']) === show([ON_FIRST]) && lineOf(fileOf(two), FIRST).showSecondaryLength === 'always', show(reported(two)))
        check(dataOf(fileOf(two), 'lines').length === 4, `${dataOf(fileOf(two), 'lines').length} lines, not the three and the other dimension's`)
        c.count(2)
      }
    },
    {
      // What core holds in another form, or says by leaving it out, is not other detail:
      // where an uneven chain's end was, also at the end of a wall, one of no length
      // included; a side's width of 0 and a solid stroke written out; a colour in another
      // form. An unknown stroke style is, and is drawn solid.
      id: 'lines/same-value-not-listed',
      run (c) {
        const file = drawing({
          points: [point('p-SamePt000a', 0, 0), point('p-SamePt000b', 4, 0), point('p-SamePt000c', 4, 3), point('p-SamePt000d', 8, 0), point('p-SamePt000e', 12, 0), point('p-SamePt000f', 12, 0), point('p-SamePt000g', 0, 8), point('p-SamePt000h', 4, 8), point('p-SamePt000i', 4, 9)],
          lines: [
            plain('l-SameUneven', 'p-SamePt000a', 'p-SamePt000b', 0.2, 0),
            { id: 'l-SameWall01', type: 'line', start: 'p-SamePt000b', end: 'p-SamePt000c', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 },
            plain('l-SameUnevn2', 'p-SamePt000d', 'p-SamePt000e', 0.2, 0),
            { id: 'l-SameNoLeng', type: 'line', start: 'p-SamePt000e', end: 'p-SamePt000f', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 },
            plain('l-SameZeros1', 'p-SamePt000g', 'p-SamePt000h', 0, 0, { outsideWidth: 0, insideWidth: 0, strokeStyle: 'solid', color: '#F00' }),
            plain('l-SameWaves1', 'p-SamePt000g', 'p-SamePt000i', 0, 0, { strokeStyle: 'waves', dashScale: 5 })
          ],
          curves: [{ id: 'c-SameCurve1', type: 'curve', points: ['p-SamePt000g', 'p-SamePt000i', 'p-SamePt000h'], draft: false, displayLayer: 'front', outsideWidth: 0.01, insideWidth: 0.01, strokeStyle: 'solid', color: 'Red' }]
        })
        const r = exporting(file, 'values written out')
        sameFile('values written out', importing(r.bytes, 'values written out').simpledraw, file)
        const lines = r.report.sections[1].lines
        const listed = (part: string): string => show(lines.filter(l => l.text.includes(part)).flatMap(l => l.ids ?? []))
        check(listed('other SimpleDraw-only detail') === show(['l-SameNoLeng', 'l-SameWaves1']), `other detail: ${listed('other SimpleDraw-only detail')}`)
        check(listed('dash length') === '[]', `dash lengths: ${listed('dash length')}`)
        c.count(1)
      }
    },
    {
      // A separator that has a wall's id: its own connections name its own ends, so the
      // wall's corner the file does not state is still joined; one that names the wall by
      // its `to` names the wall's end, which is then not joined.
      id: 'arrange/separator-shares-wall-id',
      run (c) {
        const walls = [wall('w', [0, 0], [4, 0]), wall('v', [4, 0], [4, 3])]
        const run = (separators: JsonObject[]): Record<string, string[]> => reported(importOfp({ openfloorplan: '0.0.1', walls, separators }))
        const own = run([{ id: 'w', start: [8, 0], end: [8, 3], connections: [{ at: 'end', to: 'x', toEnd: 'start' }] }, { id: 'x', start: [8, 3], end: [10, 3] }])
        check(show(own['corner-unstated']) === show(['v']), `its own end: ${show(own)}`)
        const to = run([{ id: 'x', start: [4, 0], end: [8, 0], connections: [{ at: 'start', to: 'w', toEnd: 'end' }] }])
        check(to['corner-unstated'] === undefined, `the wall's end named: ${show(to)}`)
        c.count(2)
      }
    },
    {
      // A dimension whose figure SimpleDraw hides, being no longer than a new drawing's
      // 0.1 m: of a wall, and between two points. An export's own is not listed, though
      // its drawing hides it too.
      id: 'dimensions/too-short',
      run (c) {
        const r = importOfp({
          openfloorplan: '0.0.1',
          walls: [wall('stub', [0, 0], [0.1, 0]), wall('long', [0, 3], [0.11, 3])],
          dimensions: [{ id: 'd-stub', of: { element: 'stub', edge: 'left' } }, { id: 'd-long', of: { element: 'long', edge: 'left' } }, { id: 'd-free', from: [2, 0], to: [2, 0.1] }, { id: 'd-more', from: [3, 0], to: [3, 0.11] }]
        })
        check(show(reported(r)['dimension-short']) === show(['d-free', 'd-stub']), show(reported(r)))
        const own = drawing({
          points: [point('p-ShortPt00a', 0, 0), point('p-ShortPt00b', 0.04, 0)],
          lines: [{ id: 'l-ShortWall1', type: 'line', start: 'p-ShortPt00a', end: 'p-ShortPt00b', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05, showPrimaryLength: 'always', primaryLengthOffset: 0.2 }]
        })
        const out = exporting(own, 'a short wall')
        const d = listIn(out.ofp, 'dimensions')[0]
        check(residueOf(d) !== undefined, `the short wall's dimension carries no evidence: ${show(d)}`)
        const back = importing(out.bytes, 'a short wall')
        sameFile('a short wall', back.simpledraw, own)
        check(notesProblems(back.notes).length === 0, notesProblems(back.notes).join('; '))
        c.count(2)
      }
    }
  ]
}
