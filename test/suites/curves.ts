// Curves, beyond what the samples and forward fixtures assert whole: the worked
// example's handles, a circle's arc, knots shared with lines, drawing order and levels.
// Expected values are the worked example's or worked out here from the mapping, never
// taken from the converter.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { spansThrough } from '../../src/simpledraw/sections/curves.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const drawing = (data: JsonObject): JsonObject => ({ name: 'Curves', description: '', width: 60, height: 60, units: 'm', mode: 'floorplan', data, formatVersion: 4 })
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const curve = (id: string, points: string[], extra: JsonObject = {}): JsonObject => ({ id, type: 'curve', points, draft: false, outsideWidth: 0.05, insideWidth: 0.05, displayLayer: 'front', ...extra })
const listIn = (doc: JsonObject, key: string): JsonObject[] => (doc[key] ?? []) as JsonObject[]
const shapeOf = (doc: JsonObject, id: string): JsonObject => listIn(doc, 'shapes').find(x => x.id === id) ?? fail(`no shape ${id}`)

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}
// Exports, imports the result back and requires it exact, with nothing noted.
function roundTrip (what: string, file: JsonObject): JsonObject {
  const r = exporting(file, what)
  const back = importing(r.bytes, what)
  sameFile(what, back.simpledraw, file)
  const problems = notesProblems(back.notes)
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return r.ofp
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // Worked example 6, sample 20's closed curve: its handles, its width, and what is
      // listed.
      id: 'we/6',
      run (c) {
        const rel = samplePaths(s.root).get('20') ?? fail('there is no sample 20')
        const r = exporting(c.readText(rel), 'sample 20')
        const got = { ...shapeOf(r.ofp, 'c-9Pz_fHHwfs') }
        delete got.extensions
        const want: JsonObject = {
          id: 'c-9Pz_fHHwfs',
          kind: 'curve',
          closed: true,
          points: [
            { at: [1, -2], in: [-0.2726, -0.3819], out: [0.2267, 0.3176] },
            { at: [3, -1.5], in: [-0.3519, 0.1481], out: [0.3905, -0.1644] },
            { at: [4, -3.5], in: [0.1305, 0.4136], out: [-0.1669, -0.529] },
            { at: [1.5, -4.3], in: [0.4488, -0.2962], out: [-0.3817, 0.2519] }
          ],
          style: { width: 0.03 }
        }
        check(canonicalJson(got) === canonicalJson(want), `the curve is ${show(got)}`)
        const lines = r.report.sections.flatMap(x => x.lines).filter(l => (l.ids ?? []).includes('c-9Pz_fHHwfs'))
        check(lines.length === 1 && lines[0].text === '1 curve with uneven sides, drawn centered', `listed: ${show(lines)}`)
        c.count(1)
      }
    },
    {
      // With `smoothing` 0, points on a circle give that circle's arcs, whichever way
      // they run round it: every point of each span lies on it to a cubic's own error
      // for an arc of 90 degrees (0.03% of the radius).
      id: 'curves/points-on-a-circle',
      run (c) {
        const at = (deg: number): [number, number] => [1 + 2 * Math.cos(deg * Math.PI / 180), -3 + 2 * Math.sin(deg * Math.PI / 180)]
        const cases: [string, number[], boolean][] = [['three, anticlockwise', [10, 80, 150], false], ['three, clockwise', [150, 80, 10], false], ['four, closed', [0, 90, 180, 270], true], ['five, uneven', [0, 30, 100, 140, 220], false]]
        for (const [what, degrees, closed] of cases) {
          for (const [a, b, d, e] of spansThrough(degrees.map(at), closed, 0)) {
            for (let t = 0; t <= 1; t += 0.05) {
              const u = 1 - t
              const p = [0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * d[k] + t * t * t * e[k])
              const off = Math.hypot(p[0] - 1, p[1] + 3) - 2
              check(Math.abs(off) <= 2 * 0.0003, `${what}: a point ${off} m off the circle`)
            }
          }
          c.count(1)
        }
      }
    },
    {
      // A curve whose knots are also the ends of a wall and of plain lines: each shares
      // its point again. The curve does not break the lines' chain. With the curve edited
      // or deleted, the lines come back as they were; with the lines gone, the curve does.
      id: 'curves/shared-points',
      run (c) {
        const file = drawing({
          points: [point('p-KnotPt000a', 0, 0), point('p-KnotPt000b', 3, 0), point('p-KnotPt000c', 3, 2), point('p-KnotPt000d', -2, 1)],
          lines: [
            { id: 'l-KnotWall01', type: 'line', start: 'p-KnotPt000d', end: 'p-KnotPt000a', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 },
            { id: 'l-KnotLine01', type: 'line', start: 'p-KnotPt000a', end: 'p-KnotPt000b', draft: false, lineType: 'line', displayLayer: 'front', outsideWidth: 0.2 },
            { id: 'l-KnotLine02', type: 'line', start: 'p-KnotPt000b', end: 'p-KnotPt000c', draft: false, lineType: 'line', displayLayer: 'front', outsideWidth: 0.2 }
          ],
          curves: [curve('c-KnotCurve1', ['p-KnotPt000d', 'p-KnotPt000a', 'p-KnotPt000b', 'p-KnotPt000c'])]
        })
        const ofp = roundTrip('a curve through the ends of lines', file)
        check(listIn(ofp, 'shapes').length === 2, `${listIn(ofp, 'shapes').length} shapes, not a chain and a curve`)
        check(show(residueOf(shapeOf(ofp, 'c-KnotCurve1'))?.ids) === show(['p-KnotPt000d', 'p-KnotPt000a', 'p-KnotPt000b', 'p-KnotPt000c']), 'the curve does not name its knots')
        const data = file.data as JsonObject
        const back = (change: (d: JsonObject) => void): JsonObject => {
          const d = clone(ofp)
          change(d)
          const r = importOfp(d)
          return r.ok ? r.simpledraw.data as JsonObject : fail(r.reason)
        }
        const noCurve = back(d => { d.shapes = listIn(d, 'shapes').filter(x => x.kind !== 'curve') })
        sameFile('the curve deleted, the lines', noCurve.lines, data.lines)
        const moved = back(d => { (shapeOf(d, 'c-KnotCurve1').points as JsonObject[])[1].at = [0, 5] })
        sameFile('the curve moved, the lines', moved.lines, data.lines)
        const alone = back(d => { d.shapes = listIn(d, 'shapes').filter(x => x.kind === 'curve'); d.walls = [] })
        sameFile('the lines deleted, the curve', alone.curves, data.curves)
        sameFile('the lines deleted, its points', [...listIn(alone, 'points')].sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : 1)), data.points)
        c.count(4)
      }
    },
    {
      // A curve whose list names a point twice running, or one that is not there: read and
      // given back with the points SimpleDraw keeps on load, and listed.
      id: 'curves/points-taken-out',
      run (c) {
        const file = (points: string[]): JsonObject => drawing({ points: [point('p-TakenPt00a', 0, 0), point('p-TakenPt00b', 2, 1), point('p-TakenPt00c', 4, 0)], curves: [curve('c-TakenCrv01', points)] })
        const [a, b, d] = ['p-TakenPt00a', 'p-TakenPt00b', 'p-TakenPt00c']
        for (const [what, points] of [['one twice', [a, a, b, d]], ['one missing', [a, b, 'p-NotThere01', d]]] as [string, string[]][]) {
          const r = exporting(file(points), what)
          sameFile(what, importing(r.bytes, what).simpledraw, file([a, b, d]))
          const lost = r.report.sections[0].lines
          check(show(lost) === show([{ text: '1 curve with a missing or repeated point, taken out as SimpleDraw takes it out on load', ids: ['c-TakenCrv01'] }]), `${what}: ${show(lost)}`)
          c.count(1)
        }
        check(exporting(file([a, b, d]), 'none').report.sections[0].lines.length === 0, 'a curve with nothing taken out is listed')
      }
    },
    {
      // A curve with no widths, or less than 0.1 mm of them, is 0.1 mm wide in core; and on
      // import, handles that run on past the end and back are drawn elsewhere, and a fill on
      // an open curve, which OFP does not draw, is no loss.
      id: 'curves/least-width-and-losses',
      run (c) {
        const points = [point('p-LeastPt00a', 0, 0), point('p-LeastPt00b', 2, 1), point('p-LeastPt00c', 4, 0)]
        for (const widths of [{ outsideWidth: 0, insideWidth: 0 }, { outsideWidth: 0.00002, insideWidth: 0.00002 }]) {
          const ofp = roundTrip('a thin curve', drawing({ points, curves: [curve('c-LeastCrv01', points.map(p => p.id as string), widths)] }))
          check((shapeOf(ofp, 'c-LeastCrv01').style as JsonObject).width === 0.0001, show(shapeOf(ofp, 'c-LeastCrv01').style))
        }
        const r = importOfp({ openfloorplan: '0.0.1', shapes: [{ id: 'past', kind: 'curve', points: [{ at: [0, 0], out: [3, 0] }, { at: [2, 0], in: [1, 0] }], style: { fill: '#ff0000' } }] })
        if (!r.ok) fail(r.reason)
        check(show(r.notes.lines.map(l => l.key)) === show(['curve-handles']), show(r.notes.lines))
        c.count(3)
      }
    },
    {
      // A curve is ordered by where its stroke runs, not by its box: one that bows round a
      // sofa does not touch it. A back curve over one goes under it, in the walls' band.
      id: 'curves/drawing-order',
      run (c) {
        const sofa = (x: number, y: number): JsonObject => ({ id: 'i-BowSofa001', type: 'item', itemType: 'sofa', x, y, angle: 0, draft: false, width: 1, length: 1, itemAttributes: {} })
        const bow = (it: JsonObject): JsonObject => drawing({
          points: [point('p-BowPt0000a', -3, 0), point('p-BowPt0000b', 0, 3), point('p-BowPt0000c', 3, 0)],
          curves: [curve('c-BowCurve01', ['p-BowPt0000a', 'p-BowPt0000b', 'p-BowPt0000c'], { displayLayer: 'back', smoothing: 0 })],
          items: [it]
        })
        const stacking = (ofp: JsonObject): Json => [shapeOf(ofp, 'c-BowCurve01').stacking ?? null, listIn(ofp, 'items')[0].stacking ?? null]
        const clear = stacking(roundTrip('a sofa inside the bow', bow(sofa(0, 1))))
        check(show(clear) === show([null, null]), `inside the bow: ${show(clear)}`)
        const over = stacking(roundTrip('a sofa on the bow', bow(sofa(0, 3))))
        check(show(over) === show([{ band: 'walls' }, null]), `on the bow: ${show(over)}`)
        c.count(2)
      }
    },
    {
      // A curve on a level moves with it, its handles as they are: the second level is
      // laid 2 m beyond the widest, and a curve bowing past its points counts whole.
      id: 'curves/on-a-level',
      run (c) {
        // A quarter circle's handles, so the bow's top is at y = 1 and its box 2 m wide.
        const h = 0.5523
        const bow = (id: string, level: string): JsonObject => ({ id, kind: 'curve', level, points: [{ at: [-1, 0], out: [0, h] }, { at: [0, 1], in: [-h, 0], out: [h, 0] }, { at: [1, 0], in: [0, h] }] })
        const r = importOfp({ openfloorplan: '0.0.1', levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3 }], shapes: [bow('low', 'g'), bow('high', 'f')] })
        if (!r.ok) fail(r.reason)
        const data = r.simpledraw.data as JsonObject
        const place = new Map(listIn(data, 'points').map(p => [p.id, [p.x as number, p.y as number]]))
        const curves = listIn(data, 'curves').map(k => (k.points as string[]).map(p => place.get(p)!))
        check(curves.length === 2, `${curves.length} curves`)
        const [low, high] = curves[0][0][0] < curves[1][0][0] ? curves : [curves[1], curves[0]]
        check(high.every((p, i) => Math.abs(p[0] - low[i][0] - 4) < 1e-9 && Math.abs(p[1] - low[i][1]) < 1e-9), `the upper level's curve runs ${show(high)}, the lower's ${show(low)}`)
        c.count(1)
      }
    }
  ]
}
