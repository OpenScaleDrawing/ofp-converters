// Compasses, scale bars and electrical symbols, beyond what the samples and the forward and
// import fixtures assert whole: a scale bar's blocks and thickness by unit, compasses that
// agree or do not, labels on all three, what another tool's edit changes, and symbols other
// tools rename or retype. Expected values are worked out here from the format's rules,
// never taken from the converter.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { divisionsOf, thicknessOf } from '../../src/simpledraw/sections/annotations.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({ name: 'Notes', description: '', width: 60, height: 60, units: 'm', mode: 'basic', data, formatVersion: 4, ...extra })
const item = (id: string, itemType: string, x: number, y: number, width: number, length: number, itemAttributes: JsonObject = {}, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'item', itemType, x, y, angle: 0, draft: false, width, length, itemAttributes, ...extra })
const listIn = (doc: JsonObject, key: string): JsonObject[] => (doc[key] ?? []) as JsonObject[]
const dataOf = (f: JsonObject, key: string): JsonObject[] => listIn(f.data as JsonObject, key)

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}
function reported (r: ImportResult): Record<string, string[]> {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  const problems = loadCheckProblems(r.simpledraw)
  if (problems.length > 0) fail(`SimpleDraw would not load it: ${problems.join('; ')}`)
  return Object.fromEntries(r.report.sections.flatMap(s => s.lines.map((l, i) => [s.keys![i], [...(l.ids ?? [])].sort()])))
}
const fileOf = (r: ImportResult): JsonObject => (r.ok ? r.simpledraw : fail(`the import failed: ${r.reason}`))
// Exports, imports the result back and requires it exact, with nothing noted; returns the
// OFP file and the export's kept lines, by their text less the count.
function roundTrip (what: string, file: JsonObject): { ofp: JsonObject, kept: Record<string, string[]> } {
  const r = exporting(file, what)
  const back = importing(r.bytes, what)
  sameFile(what, back.simpledraw, file)
  const problems = notesProblems(back.notes)
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return { ofp: r.ofp, kept: Object.fromEntries(r.report.sections[1].lines.map((l, i) => [r.report.sections[1].keys![i], [...(l.ids ?? [])]])) }
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // A bar is cut into blocks of the largest power of ten no longer than it, counted in
      // the drawing's units; under a foot, into inches, and under an inch into tenths. One
      // whose block would be under the unit's least is one solid block. It is a twentieth as
      // thick as its length taken down to 1, 2 or 5 times a power of ten.
      id: 'annotations/scale-divisions',
      run (c) {
        const FT = 0.3048
        const IN = 0.0254
        const cases: [string, number, string, number | undefined, number][] = [
          ['5 m', 5, 'm', 5, 0.25], ['2.5 m', 2.5, 'm', undefined, 0.1], ['10 m', 10, 'm', 1, 0.5], ['0.07 m', 0.07, 'm', 7, 0.0025], ['0.00005 m', 0.00005, 'm', 1, 0.0000025],
          ['3 m in cm', 3, 'cm', 3, 0.1], ['9 m in mm', 9, 'mm', 9, 0.25],
          ['7 ft', 7 * FT, 'ft', 7, 5 * 0.05 * FT], ['1 ft', FT, 'ft', 1, 0.05 * FT], ['7 in, of a foot', 7 * IN, 'ft', 7, 0.5 * 0.05 * FT], ['half an inch, of a foot', 0.5 * IN, 'ft', 5, 0.02 * 0.05 * FT], ['2.5 ft', 2.5 * FT, 'ft', undefined, 2 * 0.05 * FT], ['40 ft', 40 * FT, 'ft', 4, 20 * 0.05 * FT],
          ['30 in', 30 * IN, 'in', 3, 20 * 0.05 * IN]
        ]
        for (const [what, length, units, divisions, thickness] of cases) {
          check(divisionsOf(length, units) === divisions, `${what}: ${show(divisionsOf(length, units))} blocks, not ${show(divisions)}`)
          check(Math.abs(thicknessOf(length, units) - thickness) < 1e-12, `${what}: ${thicknessOf(length, units)} m thick, not ${thickness}`)
          c.count(1)
        }
      }
    },
    {
      // Compasses 0.4° apart agree, also across 0°: the file's north is the first's, and
      // nothing is listed. 0.6° apart they do not: there is no north, and all are listed.
      // Each comes back at its own angle either way.
      id: 'annotations/compasses-agree',
      run (c) {
        const turn = (deg: number): number => deg * Math.PI / 180
        for (const [what, angles, north] of [
          ['0.4° apart', [-30, -30.4], 30], ['0.4° apart across 0', [0.2, -0.2], 359.8], ['0.6° apart', [-30, -30.6], undefined], ['three, the last apart', [0, 0.1, 90], undefined], ['one straight up', [0], 0]
        ] as [string, number[], number | undefined][]) {
          const { ofp, kept } = roundTrip(what, drawing({ items: angles.map((a, k) => item(`i-Compass00${k}`, 'compassRose', k * 2, 0, 0.5, 1, {}, { angle: turn(a) })) }))
          check(((ofp.metadata as JsonObject).northAngle) === north, `${what}: north is ${show((ofp.metadata as JsonObject).northAngle)}, not ${show(north)}`)
          check(show(Object.keys(kept)) === show(north === undefined ? ['compass directions'] : []), `${what}: ${show(kept)}`)
          c.count(1)
        }
      }
    },
    {
      // North is read only from the compasses the file's core holds. One kept whole, as one of
      // no size is, or one best effort holds back, states none: alone, it leaves north
      // unknown, and beside a converted compass that points another way it does not hide
      // that one's north. Best effort never refuses a drawing for it.
      id: 'annotations/north-from-converted',
      run (c) {
        const turn = (deg: number): number => deg * Math.PI / 180
        const compass = (id: string, x: number, deg: number, extra: JsonObject = {}): JsonObject => item(id, 'compassRose', x, 0, 0.5, 1, {}, { angle: turn(deg), ...extra })
        const shown = { measurements: { width: 'always' } }
        const flat = { width: 0, length: 0 }
        // Each case: the compasses, whether by best effort, and where each points.
        for (const [what, items, bestEffort] of [
          ['one of no size, and one at 30°', [compass('i-NorthFlat1', 0, -90, flat), compass('i-NorthTrue1', 3, -30)], false],
          ['one of no size alone', [compass('i-NorthFlat1', 0, -90, flat)], false],
          ['best effort, one showing its width alone', [compass('i-NorthMeas1', 0, -45, shown)], true],
          ['best effort, one showing its width, and one at 30°', [compass('i-NorthMeas1', 0, -90, shown), compass('i-NorthTrue1', 3, -30)], true]
        ] as [string, JsonObject[], boolean][]) {
          const r = exporting(drawing({ items }), what, { bestEffort })
          const converted = listIn(r.ofp, 'compasses').map(x => x.id as string)
          check(!converted.includes('i-NorthFlat1'), `${what}: a compass of no size was converted`)
          // Best effort holds back the compass showing its width while item measurements do
          // not convert; either way north is that of the compasses converted.
          const norths = new Set(items.filter(i => converted.includes(i.id as string)).map(i => Math.round(-(i.angle as number) * 180 / Math.PI)))
          const want = norths.size === 1 ? [...norths][0] : undefined
          check(((r.ofp.metadata as JsonObject | undefined)?.northAngle) === want, `${what}: north is ${show((r.ofp.metadata as JsonObject | undefined)?.northAngle)}, not ${show(want)} (converted: ${show(converted)})`)
          c.count(1)
        }
      }
    },
    {
      // A bar's divisions are counted in the drawing's units, on export and on import. A 7 ft
      // bar in a drawing in feet is 7 blocks; its 2.1336 m in metres are no whole number. A
      // 5 m bar exported, whose drawing another tool turns to feet and inches, is drawn by
      // SimpleDraw in blocks of 10 ft, not the 5 the file states: listed, though its residue
      // applies.
      id: 'annotations/scale-bar-units-changed',
      run (c) {
        const ft = exporting(drawing({ items: [item('i-UnitBarFt1', 'scale', 0, 0, 7 * 0.3048, 0.05 * 5 * 0.3048)] }, { units: 'ft' }), 'a 7 ft bar').ofp
        check(listIn(ft, 'scaleBars')[0].divisions === 7, `a 7 ft bar: ${show(listIn(ft, 'scaleBars')[0])}`)
        c.count(1)
        const file = drawing({ items: [item('i-UnitBarM01', 'scale', 0, 0, 5, 0.3, { scaleSize: 1.2 })] })
        const { ofp } = roundTrip('a 5 m bar', file)
        check(listIn(ofp, 'scaleBars')[0].divisions === 5, `a 5 m bar: ${show(listIn(ofp, 'scaleBars')[0])}`)
        check(reported(importOfp(ofp))['scale-divisions'] === undefined, `a 5 m bar, unchanged: ${show(reported(importOfp(ofp)))}`)
        const feet = clone(ofp)
        feet.displayUnits = 'ftIn'
        check(show(reported(importOfp(feet))['scale-divisions']) === show(['i-UnitBarM01']), `a 5 m bar, the drawing in feet: ${show(reported(importOfp(feet)))}`)
        c.count(2)
      }
    },
    {
      // A north with no compass to point is lost, and listed: with no list of compasses, and
      // with an empty one.
      id: 'annotations/north-with-no-compass',
      run (c) {
        for (const [what, extra] of [['no list', {}], ['an empty list', { compasses: [] }]] as [string, JsonObject][]) {
          const says = reported(importOfp({ openfloorplan: '0.0.1', metadata: { northAngle: 90 }, ...extra }))
          check(says['north-angle'] !== undefined, `${what}: ${show(says)}`)
          c.count(1)
        }
      }
    },
    {
      // A label on each of the three keeps its attachment, its template and its residue when
      // another tool moves what it is on, and goes with it. North turned by another tool
      // turns every compass, each listed as changed.
      id: 'annotations/edits',
      run (c) {
        const on = (id: string, target: string, x: number): JsonObject => ({ id, type: 'text', x, y: 1, draft: false, content: '{w} wide', fontSize: 0.2, angle: 0, color: '#000000', reference: target, attachment: { target, kind: 'centerOffset', params: { x: 0, y: 1 }, deps: [target] } })
        const file = drawing({
          items: [item('i-EditCmps01', 'compassRose', 0, 0, 0.7, 1, { northLabel: 'Z' }), item('i-EditBar001', 'scale', 5, 0, 2, 0.1), item('i-EditSmoke1', 'electricalAlarmSmoke', 10, 0, 0.15, 0.15, { text: '*SD' })],
          texts: [on('t-EditOnCmp1', 'i-EditCmps01', 0), on('t-EditOnBar1', 'i-EditBar001', 5), on('t-EditOnSmk1', 'i-EditSmoke1', 10)]
        })
        const { ofp } = roundTrip('a label on each', file)
        for (const [list, k] of [['compasses', 0], ['scaleBars', 1], ['items', 2]] as const) {
          const d = clone(ofp)
          const el = listIn(d, list)[0]
          el.position = [(el.position as number[])[0], -3]
          const r = importOfp(d)
          const t = dataOf(fileOf(r), 'texts').find(x => x.id === dataOf(file, 'texts')[k].id)
          check(t !== undefined && t.y === -2 && t.content === '{w} wide' && t.attachment !== undefined, `${list} moved: the label is ${show(t)}`)
          check(!(reported(r)['changed-by-another-tool'] ?? []).includes(t.id as string), `${list} moved: ${show(reported(r))}`)
          c.count(1)
        }
        const turned = clone(ofp)
        ;(turned.metadata as JsonObject).northAngle = 90
        const r = importOfp(turned)
        check(show(reported(r)['changed-by-another-tool']) === show(['i-EditCmps01']), `north turned: ${show(reported(r))}`)
        check(Math.abs((dataOf(fileOf(r), 'items').find(i => i.itemType === 'compassRose')!.angle as number) + Math.PI / 2) < 1e-9, 'north turned: the compass did not turn')
        c.count(1)
      }
    },
    {
      // A symbol another tool renamed takes the name; one it gave another type is that type's
      // item. A catalogue id that only looks like a symbol's is a type nobody knows, which
      // keeps its id. A symbol's 3D keys are not read, and one of no size is kept whole.
      id: 'annotations/symbols',
      run (c) {
        const symbol = (id: string, extra: JsonObject): JsonObject => ({ id, type: 'other', vendor: 'simpledraw', catalogId: 'electricalSwitch', name: 'Switch', position: [0, 0], width: 0.057, depth: 0.2, ...extra })
        const r = importOfp({ openfloorplan: '0.0.1', items: [
          symbol('i-SymPlain01', {}), symbol('i-SymNamed01', { name: 'Hall light switch' }), symbol('i-SymTyped01', { type: 'toilet' }), symbol('i-SymOther01', { catalogId: 'electricalSocket', name: 'electricalSocket' }), symbol('i-SymAlarm01', { catalogId: 'electricalAlarmCo', name: 'Carbon Monoxide Alarm' })
        ] })
        const got = Object.fromEntries(dataOf(fileOf(r), 'items').map(i => [i.id, [i.itemType, i.name ?? null, i.itemAttributes, i.width, i.length]]))
        const want: JsonObject = {
          'i-SymPlain01': ['electricalSwitch', null, {}, 0.057, 0.2], 'i-SymNamed01': ['electricalSwitch', 'Hall light switch', {}, 0.057, 0.2], 'i-SymTyped01': ['toilet', 'Switch', {}, 0.057, 0.2],
          'i-SymOther01': ['electricalSocket', null, {}, 0.057, 0.2],
          // It lies along its wall: OFP's width is along the wall.
          'i-SymAlarm01': ['electricalAlarmCo', null, { text: '*CM' }, 0.2, 0.057]
        }
        check(canonicalJson(got as Json) === canonicalJson(want), `symbols: ${show(got)}`)
        c.count(5)
        const kept = roundTrip('odd symbols', drawing({ items: [
          item('i-SymHigh001', 'electricalSwitch', 0, 0, 0.057, 0.2, { height: 1, base: 1, colors3d: { body: '#ff0000' }, text: 'S3' }), item('i-SymFlat001', 'electricalSwitch', 2, 0, 0, 0.2), item('i-SymUnkn001', 'electricalSocket', 4, 0, 0.1, 0.1), item('i-SymNoTxt01', 'electricalAlarmSmoke', 6, 0, 0.15, 0.15)
        ] })).kept
        check(show(kept) === show({ 'electrical symbols': ['i-SymHigh001', 'i-SymNoTxt01'], 'unknown items': ['i-SymUnkn001'], items: ['i-SymFlat001', 'i-SymUnkn001'] }), `odd symbols: ${show(kept)}`)
        c.count(1)
      }
    },
    {
      // A symbol has no 3D in SimpleDraw: a height, an elevation other than OFP's 0, or a
      // finish another tool gives one is lost, and listed; so is a style. An elevation of 0
      // written out says nothing.
      id: 'annotations/symbol-3d-listed',
      run (c) {
        const symbol = (id: string, extra: JsonObject): JsonObject => ({ id, type: 'other', vendor: 'simpledraw', catalogId: 'electricalSwitch', position: [0, 0], width: 0.057, depth: 0.2, ...extra })
        const says = reported(importOfp({ openfloorplan: '0.0.1', items: [
          symbol('i-Sym3dHigh1', { height: 0.1 }), symbol('i-Sym3dElev1', { elevation: 1.2 }), symbol('i-Sym3dFin01', { finish: { color: '#ff0000' } }),
          symbol('i-Sym3dZero1', { elevation: 0 }), symbol('i-Sym3dStyl1', { style: { stroke: '#ff0000' } }), symbol('i-Sym3dNone1', {})
        ] }))
        check(show(says['symbol-3d-dropped']) === show(['i-Sym3dElev1', 'i-Sym3dFin01', 'i-Sym3dHigh1']), `3D: ${show(says)}`)
        check(show(says['element-style']) === show(['i-Sym3dStyl1']), `style: ${show(says)}`)
        c.count(4)
      }
    },
    {
      // Items of other tools that are no symbols: one hosted on a wall is placed on it, one of
      // a type SimpleDraw has none for is a labelled outline, and a worktop over no units is
      // lost, with its line. All are written in OFP's drawing order, the larger first.
      id: 'annotations/symbols-of-other-tools',
      run (c) {
        const r = importOfp({
          openfloorplan: '0.0.1',
          walls: [{ id: 'l-NyWall0001', start: [-8, -8], end: [-4, -8], leftWidth: 0.1, rightWidth: 0.1 }],
          items: [
            { id: 'i-NyRadi0001', type: 'kitchenCabinet', width: 0.6, depth: 0.6, host: { wall: 'l-NyWall0001', position: 1, face: 'left' } },
            { id: 'i-NyTv000001', type: 'tv', position: [0, 3], width: 1, depth: 0.1 },
            { id: 'i-NyBed00001', type: 'bed', position: [0, 6], width: 1.4, depth: 2 },
            { id: 'i-NyEmpt0001', type: 'other', vendor: 'simpledraw', catalogId: '', position: [3, 0], width: 1, depth: 1 },
            { id: 'i-NyElec0001', type: 'other', vendor: 'simpledraw', catalogId: 'electricalOutletFloor', position: [3, 3], width: 0.22, depth: 0.22 }
          ],
          worktops: [{ id: 'worktop-1', polygon: { outer: [[-0.7, 5], [0.7, 5], [0.7, 7], [-0.7, 7]] } }]
        })
        const says = reported(r)
        check(says['not-converted'] === undefined, `not converted: ${show(says)}`)
        check(show(says['worktop-unmatched']) === show(['worktop-1']), `the worktop: ${show(says)}`)
        const got = dataOf(fileOf(r), 'items').map(x => [x.id, x.itemType])
        check(show(got) === show([['i-NyBed00001', 'bed'], ['i-NyEmpt0001', 'oblong'], ['i-NyRadi0001', 'kitchenCabinet'], ['i-NyTv000001', 'oblong'], ['i-NyElec0001', 'electricalOutletFloor']]), `items written: ${show(got)}`)
        c.count(5)
      }
    },
    {
      // Sample 33's grid: with one of its lines deleted, or moved, it is a rectangle and the
      // lines left, once each, and is listed as changed.
      id: 'annotations/sample-33-grid',
      run (c) {
        const ofp = exporting(c.readText(samplePaths(s.root).get('33') ?? fail('there is no sample 33')), 'sample 33').ofp
        const GRID = 'i-BwpZvilO7B'
        const parts = listIn(ofp, 'shapes').filter(x => (x.id as string).startsWith(`${GRID}.`)).length
        check(parts > 1, `sample 33's grid has ${parts} lines`)
        const before = dataOf(fileOf(importOfp(ofp)), 'lines').length
        for (const [what, left, change] of [
          ['deleted', parts - 1, d => { d.shapes = listIn(d, 'shapes').filter(x => x.id !== `${GRID}.r1`) }],
          ['moved', parts, d => { const l = listIn(d, 'shapes').find(x => x.id === `${GRID}.r1`)!; l.points = (l.points as number[][]).map(([x, y]) => [x, y + 0.01]) }]
        ] as [string, number, (d: JsonObject) => void][]) {
          const d = clone(ofp)
          change(d)
          const r = importOfp(d)
          check(show(reported(r)['changed-by-another-tool']) === show([GRID]), `a line ${what}: ${show(reported(r))}`)
          check(dataOf(fileOf(r), 'lines').length - before === left, `a line ${what}: ${dataOf(fileOf(r), 'lines').length - before} more lines, not ${left}`)
          check(dataOf(fileOf(r), 'items').find(i => i.id === GRID)?.itemType === 'oblong', `a line ${what}: the grid is not a rectangle`)
          c.count(1)
        }
      }
    }
  ]
}
