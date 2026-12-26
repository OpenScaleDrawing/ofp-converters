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
      // A loop something else keeps open at the corner where its chain starts and ends:
      // that point is both ends of the chain. With uneven sides the two lie at different
      // places in core.
      id: 'lines/loop-kept-open',
      run (c) {
        const corners: [number, number][] = [[0, 0], [4, 0], [4, 3], [0, 3]]
        const points = [...corners, [-2, -1]].map(([x, y], k) => point(`p-LoopPt000${k}`, x, y))
        const loop = (outside: number, inside: number, extra: JsonObject = {}): JsonObject[] => corners.map((_, k) => plain(`l-LoopLine0${k}`, `p-LoopPt000${k}`, `p-LoopPt000${(k + 1) % 4}`, outside, inside, k === 0 ? extra : {}))
        const cases: [string, JsonObject[], number][] = [
          ['a leader line', [...loop(0.05, 0.05), plain('l-LoopExtra1', 'p-LoopPt0000', 'p-LoopPt0004', 0, 0)], 2],
          ['a leader line of another colour', [...loop(0.05, 0.05), plain('l-LoopExtra1', 'p-LoopPt0000', 'p-LoopPt0004', 0, 0, { color: '#ff0000' })], 2],
          ['a wall', [...loop(0.05, 0.05), { id: 'l-LoopWall01', type: 'line', start: 'p-LoopPt0000', end: 'p-LoopPt0004', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }], 1],
          ['an arrowhead', loop(0.05, 0.05, { startEnding: 'closedArrow' }), 1],
          ['uneven sides and a leader line', [...loop(0.3, 0.01), plain('l-LoopExtra1', 'p-LoopPt0000', 'p-LoopPt0004', 0, 0)], 2],
          ['one side and a leader line', [...loop(0, 0.2), plain('l-LoopExtra1', 'p-LoopPt0000', 'p-LoopPt0004', 0, 0)], 2]
        ]
        for (const [what, lines, shapes] of cases) {
          const file = drawing({ points: points.filter(p => lines.some(l => l.start === p.id || l.end === p.id)), lines })
          const r = exporting(file, what)
          const back = importing(r.bytes, what)
          sameFile(what, back.simpledraw, file)
          check(notesProblems(back.notes).length === 0, `${what}: ${notesProblems(back.notes).join('; ')}`)
          check(listIn(r.ofp, 'shapes').length === shapes, `${what}: ${listIn(r.ofp, 'shapes').length} shapes, not ${shapes}`)
          c.count(1)
        }
      }
    },
    {
      // Where a chain of two lines breaks, and where it does not: the shapes written.
      id: 'lines/where-chains-break',
      run (c) {
        const two = (a: JsonObject, b: JsonObject, to: [number, number] = [3, 3]): number => {
          const file = drawing({
            points: [point('p-BreakPt00a', 0, 0), point('p-BreakPt00b', 3, 0), point('p-BreakPt00c', ...to)],
            lines: [plain('l-BreakLineA', 'p-BreakPt00a', 'p-BreakPt00b', 0.05, 0.05, a), plain('l-BreakLineB', 'p-BreakPt00b', 'p-BreakPt00c', 0.05, 0.05, b)]
          })
          return listIn(exporting(file, 'two lines').ofp, 'shapes').length
        }
        const onLeft = { outsideWidth: 0.2, insideWidth: 0 }
        const cases: [string, number, number][] = [
          ['one style', two({}, {}), 1],
          ['values written out that draw the same', two({ color: '#000000', strokeStyle: 'solid', dashScale: 5 }, {}), 1],
          ['another colour', two({}, { color: '#ff0000' }), 2],
          ['another width', two({}, { outsideWidth: 0.1 }), 2],
          ['another split', two({ outsideWidth: 0.02, insideWidth: 0.08 }, {}), 2],
          ['another layer', two({}, { displayLayer: 'back' }), 2],
          ['dashes', two({}, { strokeStyle: 'dashed' }), 2],
          ['another dash length', two({ strokeStyle: 'dashed' }, { strokeStyle: 'dashed', dashScale: 5 }), 2],
          ['a cap at the corner', two({ endEnding: 'stub' }, {}), 2],
          ['a cap away from it', two({ startEnding: 'stub' }, {}), 1],
          // At 3.8 degrees the mitre is some thirty times the width a side: both ends square.
          ['a corner too sharp to mitre', two({}, {}, [0, 0.2]), 2],
          ['hairlines at the same corner', two({ outsideWidth: 0, insideWidth: 0 }, { outsideWidth: 0, insideWidth: 0 }, [0, 0.2]), 1],
          ['uneven lines straight back', two(onLeft, onLeft, [1, 0]), 2],
          ['even lines straight back', two({}, {}, [1, 0]), 1]
        ]
        for (const [what, got, want] of cases) check(got === want, `${what}: ${got} shapes, not ${want}`)
        c.count(cases.length)
      }
    },
    {
      // A closed chain that is no polygon is written with two square ends where it closes,
      // which SimpleDraw mitres: both lines there are listed, unless they are hairlines or
      // run there and back. One of more points than the import reads in a polygon is
      // written so too.
      id: 'lines/loop-not-a-polygon',
      run (c) {
        const loop = (at: [number, number][], side: number): JsonObject => drawing({
          points: at.map(([x, y], k) => point(`p-${String(k).padStart(10, '0')}`, x, y)),
          lines: at.map((_, k) => plain(`l-${String(k).padStart(10, '0')}`, `p-${String(k).padStart(10, '0')}`, `p-${String((k + 1) % at.length).padStart(10, '0')}`, side, side))
        })
        const listed = (file: JsonObject): [Json, string[]] => {
          const r = exporting(file, 'a loop')
          const at = r.report.sections[1].keys?.indexOf('wall corners') ?? -1
          return [listIn(r.ofp, 'shapes')[0].kind, at < 0 ? [] : r.report.sections[1].lines[at].ids ?? []]
        }
        const bowTie: [number, number][] = [[0, 0], [4, 0], [0, 4], [4, 4]]
        const first = 'l-0000000000'
        check(show(listed(loop(bowTie, 0.15))) === show(['polyline', [first, 'l-0000000003']]), `a bow-tie: ${show(listed(loop(bowTie, 0.15)))}`)
        check(show(listed(loop(bowTie, 0))) === show(['polyline', []]), 'a bow-tie of hairlines')
        check(show(listed(loop([[0, 0], [4, 0]], 0.05))) === show(['polyline', []]), 'two lines there and back')
        const ring = (n: number): [number, number][] => Array.from({ length: n }, (_, k) => [25 * Math.cos(2 * Math.PI * k / n), 25 * Math.sin(2 * Math.PI * k / n)])
        const big = listed(loop(ring(5001), 0.005))
        check(show(big) === show(['polyline', [first, 'l-0000005000']]), `5,001 lines: ${show(big)}`)
        c.count(4)
      }
    },
    {
      // Of three lines at a point, drawn square, another tool deletes, moves or rewrites
      // one: SimpleDraw will cut the two left by each other. Each end it cuts is listed.
      // A line left on a point of its own there is cut against the first line in the
      // file with an end there, the line running the other way, so square and not
      // listed. Our own file, with all three or with two of its own, says nothing.
      id: 'lines/left-at-a-point',
      run (c) {
        const at = [point('p-LeftPt000o', 0, 0), point('p-LeftPt000a', 3, 0), point('p-LeftPt000b', 0, 3), point('p-LeftPt000c', -3, 0)]
        const asWall = (l: JsonObject): JsonObject => { const { displayLayer: _, ...w } = l; return { ...w, lineType: 'externalWall', fixedDirection: true } }
        const to = (id: string, end: string, extra: JsonObject = {}): JsonObject => plain(id, 'p-LeftPt000o', end, 0.1, 0.1, extra)
        const [A, B, C] = ['l-LeftLine0a', 'l-LeftLine0b', 'l-LeftLine0c']
        const [a, b, d] = [to(A, 'p-LeftPt000a'), to(B, 'p-LeftPt000b'), to(C, 'p-LeftPt000c')]
        const red = { color: '#ff0000' }
        const gone = (list: string) => (o: JsonObject): void => { o[list] = listIn(o, list).filter(x => x.id !== C) }
        const moved = (o: JsonObject): void => { for (const s of listIn(o, 'shapes')) if (s.id === C) s.points = [[0, -5], [-3, -5]] }
        const cases: [string, JsonObject[], (o: JsonObject) => void, Record<string, string[]>][] = [
          ['a plain line deleted', [a, b, d], gone('shapes'), { 'line-end-met': [A, B] }],
          ['a plain line moved', [a, b, d], moved, { 'line-end-met': [A, B], 'changed-by-another-tool': [C] }],
          ['its extension taken off', [a, b, d], o => { for (const s of listIn(o, 'shapes')) if (s.id === C) delete s.extensions }, { 'line-end-met': [A, B] }],
          ['with two colours left', [a, { ...b, ...red }, d], gone('shapes'), { 'line-end-met': [A, B] }],
          ['with a wall and a line left', [asWall(a), b, d], gone('shapes'), { 'wall-end-line': [A], 'line-end-met': [B] }],
          ['with two walls left, a line deleted', [asWall(a), asWall(b), d], gone('shapes'), { 'corner-unstated': [B], 'twist-kept': [B] }],
          ['with two walls left, a wall deleted', [asWall(a), asWall(b), asWall(d)], gone('walls'), { 'corner-unstated': [B], 'twist-kept': [B] }],
          ['with two hairlines left', [{ ...a, outsideWidth: undefined, insideWidth: undefined }, { ...b, outsideWidth: undefined, insideWidth: undefined }, d].map(l => JSON.parse(JSON.stringify(l)) as JsonObject), gone('shapes'), {}],
          ['nothing changed', [a, { ...b, ...red }, d], () => {}, {}]
        ]
        for (const [what, lines, change, want] of cases) {
          const o = clone(exporting(drawing({ points: at, lines }), what).ofp)
          change(o)
          const got = reported(importOfp(o))
          check(canonicalJson(got) === canonicalJson(want), `${what}: ${show(got)}, not ${show(want)}`)
          c.count(1)
        }
        const own = importing(exporting(drawing({ points: at.slice(0, 3), lines: [a, { ...b, ...red }] }), 'two of two colours').bytes, 'two of two colours')
        check(notesProblems(own.notes).length === 0, `two of two colours: ${notesProblems(own.notes).join('; ')}`)
        // A third line kept whole, one of no length, is still there: for lines and for walls.
        for (const pair of [[a, b], [asWall(a), asWall(b)]]) {
          const held = importing(exporting(drawing({ points: [...at.slice(0, 3), point('p-LeftPt000d', 0, 0)], lines: [...pair, to('l-LeftNoLen1', 'p-LeftPt000d')] }), 'a third of no length').bytes, 'a third of no length')
          check(notesProblems(held.notes).length === 0, `a third of no length: ${notesProblems(held.notes).join('; ')}`)
        }
      }
    },
    {
      // Where two elements tie, SimpleDraw is taken to draw the later in front, and a chain
      // is as late as its earliest line, not as its first in chain order: the chain below
      // starts with the last line stored. The red line is later than the chain's earliest,
      // so in front, where OFP's ids would put the chain.
      id: 'lines/chain-place',
      run (c) {
        const file = drawing({
          points: [point('p-PlacePt00a', -3, 3), point('p-PlacePt00b', 0, 0), point('p-PlacePt00c', 4, 0), point('p-PlacePt00d', 2, -1), point('p-PlacePt00e', 2, 1)],
          lines: [plain('l-ZPlaceMid1', 'p-PlacePt00b', 'p-PlacePt00c', 0.05, 0.05), plain('l-APlaceRed1', 'p-PlacePt00d', 'p-PlacePt00e', 0.05, 0.05, { color: '#ff0000' }), plain('l-ZPlaceTop1', 'p-PlacePt00a', 'p-PlacePt00b', 0.05, 0.05)]
        })
        const r = exporting(file, 'a tie')
        check(show(listIn(r.ofp, 'shapes').map(x => [x.id, x.stacking ?? null]).sort()) === show([['l-APlaceRed1', { order: 1 }], ['l-ZPlaceTop1', null]]), show(listIn(r.ofp, 'shapes').map(x => [x.id, x.stacking])))
        const back = importing(r.bytes, 'a tie')
        check(notesProblems(back.notes).length === 0, notesProblems(back.notes).join('; '))
        c.count(1)
      }
    },
    {
      // An outline that ends where it starts, on two points of its own: its residue names
      // both, and both come back. And a point of a line with uneven sides, finer than OFP's
      // precision, that a wall shares: a tool that rounds the file does not part them.
      id: 'lines/named-points',
      run (c) {
        const apart = drawing({
          points: [point('p-NamedPt00a', 0, 0), point('p-NamedPt00b', 3, 0), point('p-NamedPt00c', 3, 2), point('p-NamedPt00d', 0, 0)],
          lines: [plain('l-NamedLine1', 'p-NamedPt00a', 'p-NamedPt00b', 0, 0), plain('l-NamedLine2', 'p-NamedPt00b', 'p-NamedPt00c', 0, 0), plain('l-NamedLine3', 'p-NamedPt00c', 'p-NamedPt00d', 0, 0)]
        })
        sameFile('two points at one place', importing(exporting(apart, 'two points at one place').bytes, 'two points at one place').simpledraw, apart)
        const fine = drawing({
          points: [point('p-NamedPt00a', -4, 0), point('p-NamedPt00b', 0.00003, 0.00003), point('p-NamedPt00c', 4, 0)],
          lines: [{ id: 'l-NamedWall1', type: 'line', start: 'p-NamedPt00a', end: 'p-NamedPt00b', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }, plain('l-NamedLine1', 'p-NamedPt00b', 'p-NamedPt00c', 0.2, 0)]
        })
        const o = clone(exporting(fine, 'a fine place').ofp)
        const w = listIn(o, 'walls')[0]
        w.end = (w.end as number[]).map(v => Math.round(v * 1e4) / 1e4)
        const back = importing(o, 'a fine place, rounded')
        check(lineOf(back.simpledraw, 'l-NamedWall1').end === 'p-NamedPt00b' && lineOf(back.simpledraw, 'l-NamedLine1').start === 'p-NamedPt00b' && dataOf(back.simpledraw, 'points').length === 3, show(dataOf(back.simpledraw, 'lines')))
        c.count(2)
      }
    },
    {
      // A dimension of a face that meets a line of no length is not listed: SimpleDraw cuts
      // the end square against it, as OFP draws it. One that meets a line of a type
      // SimpleDraw does not know, whose way of joining nobody has said, is.
      id: 'dimensions/beside-no-length',
      run (c) {
        const file = (other: JsonObject): JsonObject => drawing({
          points: [point('p-NoLenPt00a', 0, 0), point('p-NoLenPt00b', 3, 0), point('p-NoLenPt00c', 3, 0), point('p-NoLenPt00d', 5, 0)],
          lines: [plain('l-NoLenLine1', 'p-NoLenPt00a', 'p-NoLenPt00b', 0.05, 0.05, { showPrimaryLength: 'always', showTertiaryLength: 'always' }), other]
        })
        for (const [what, other, want] of [
          ['beside a line of no length', plain('l-NoLenLine2', 'p-NoLenPt00b', 'p-NoLenPt00c', 0.05, 0.05), undefined],
          ['beside a line of an unknown type', { ...plain('l-NoLenLine2', 'p-NoLenPt00b', 'p-NoLenPt00d', 0.05, 0.05), lineType: 'fence' }, ['l-NoLenLine1.primary']]
        ] as [string, JsonObject, string[] | undefined][]) {
          const r = exporting(file(other), what)
          const ids = r.report.sections[1].lines[r.report.sections[1].keys?.indexOf('dimensions') ?? -1]?.ids
          check(show(ids) === show(want), `${what}: listed ${show(ids)}`)
          c.count(1)
        }
      }
    },
    {
      // Three wall ends at one place, one of which a wall's own residue gives a cap: it is
      // square and not counted, so the other two are joined. And an outline on an upper
      // level moves with it, and loses its holes with a line for them.
      id: 'arrange/capped-end-not-counted',
      run (c) {
        const core = wall('l-CappedWal1', [-4, 0], [0, 0])
        const capped = { ...core, extensions: { simpledraw: { fp: fingerprint('wall', core), ids: ['p-CappedPt01', 'p-CappedPt02'], set: { '/l-CappedWal1/endEnding': 'stub' } } } }
        const got = reported(importOfp({ openfloorplan: '0.0.1', walls: [capped, wall('b', [0, 0], [0, 4]), wall('c', [3, 0], [0, 0])] }))
        check(show(got['corner-unstated']) === show(['c']), show(got))
        const ring: Json = [[0, 0], [6, 0], [7, 3], [3, 5], [-1, 3]]
        const outline = (id: string, level: string): JsonObject => ({ id, kind: 'polygon', level, outer: clone(ring), holes: [[[1, 1], [2, 1], [2, 2]]] })
        const r = importOfp({ openfloorplan: '0.0.1', levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3 }], shapes: [outline('low', 'g'), outline('high', 'f')] })
        const xs = dataOf(fileOf(r), 'points').map(p => p.x as number)
        check(Math.max(...xs) - Math.min(...xs) === 18, `the two outlines, 8 m wide and 2 m apart, span ${Math.max(...xs) - Math.min(...xs)} m`)
        check(show(reported(r)['shape-holes']) === show(['high', 'low']), show(reported(r)))
        c.count(2)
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
      // its `to` names the wall's end, which is then not joined, nor moved. The two walls'
      // ends, at one place on two points, are still each other's first end within 0.01 m,
      // which SimpleDraw mitres as a corner: it is listed, on the later wall as written.
      id: 'arrange/separator-shares-wall-id',
      run (c) {
        const walls = [wall('w', [0, 0], [4, 0]), wall('v', [4, 0], [4, 3])]
        const run = (separators: JsonObject[]): Record<string, string[]> => reported(importOfp({ openfloorplan: '0.0.1', walls, separators }))
        const own = run([{ id: 'w', start: [8, 0], end: [8, 3], connections: [{ at: 'end', to: 'x', toEnd: 'start' }] }, { id: 'x', start: [8, 3], end: [10, 3] }])
        check(show(own['corner-unstated']) === show(['v']), `its own end: ${show(own)}`)
        const to = run([{ id: 'x', start: [4, 0], end: [8, 0], connections: [{ at: 'start', to: 'w', toEnd: 'end' }] }])
        check(show(to['corner-unstated']) === show(['w']) && (to.moved ?? []).length === 0, `the wall's end named: ${show(to)}`)
        c.count(2)
      }
    },
    {
      // A dimension whose figure SimpleDraw hides, being no longer than a new drawing's
      // 0.05 m: of a wall, and between two points; 0.07 m is shown, as a new drawing
      // saves its settings. An export's own is not listed, though its drawing hides it
      // too.
      id: 'dimensions/too-short',
      run (c) {
        const r = importOfp({
          openfloorplan: '0.0.1',
          walls: [wall('stub', [0, 0], [0.05, 0]), wall('long', [0, 3], [0.07, 3])],
          dimensions: [{ id: 'd-stub', of: { element: 'stub', edge: 'left' } }, { id: 'd-long', of: { element: 'long', edge: 'left' } }, { id: 'd-free', from: [2, 0], to: [2, 0.05] }, { id: 'd-more', from: [3, 0], to: [3, 0.07] }]
        })
        check(show(reported(r)['dimension-short']) === show(['d-free', 'd-stub']), show(reported(r)))
        check(r.ok && show(r.simpledraw.measurementSettings) === show({ textSize: 0.7, minDisplayValue: 0.05, omitUnitsOnMeasurements: false, rotateMeasurementTextToFit: true, omitUnitsToFit: false }),
          `a new drawing's measurement settings: ${show(r.ok ? r.simpledraw.measurementSettings : r.reason)}`)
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
