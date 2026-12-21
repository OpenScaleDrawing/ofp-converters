// Shapes, beyond what the samples and the forward and import fixtures assert whole: what a
// grid or a filled arc becomes when another tool edits any part of it, which polygons come
// back as which shape, labels whose sizes another tool's edit fixes, what is listed though
// no expected file holds it, and what drawing order costs. Expected values are worked out
// here from the mapping, never taken from the converter.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { fingerprint, type ReadElement } from '../../src/simpledraw/fingerprint.ts'
import { comparedPairs } from '../../src/simpledraw/stacking.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({ name: 'Shapes', description: '', width: 60, height: 60, units: 'm', mode: 'basic', data, formatVersion: 4, ...extra })
const LOOK = { lineWidth: 0.02, strokeColor: '#000000', strokeStyle: 'solid', fillColor: '#888888', fillOpacity: 0 }
const shape = (id: string, itemType: string, x: number, y: number, width: number, length: number, attrs: JsonObject = {}, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'item', itemType, x, y, angle: 0, draft: false, width, length, itemAttributes: { ...LOOK, ...attrs }, ...extra })
const oblong = (id: string, x: number, y: number, width: number, length: number, attrs: JsonObject = {}): JsonObject => shape(id, 'oblong', x, y, width, length, { cornerRadius: 0, ...attrs })
const listIn = (doc: JsonObject, key: string): JsonObject[] => (doc[key] ?? []) as JsonObject[]
const dataOf = (f: JsonObject, key: string): JsonObject[] => listIn(f.data as JsonObject, key)
const shapeOf = (doc: JsonObject, id: string): JsonObject => listIn(doc, 'shapes').find(x => x.id === id) ?? fail(`no shape ${id}`)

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
const itemOf = (f: JsonObject, id: string): JsonObject => dataOf(f, 'items').find(i => i.id === id) ?? fail(`no item ${id}`)

export default function suite (s: SuiteContext): Case[] {
  const sample21 = (): JsonObject => exporting(fs.readFileSync(path.join(s.root, samplePaths(s.root).get('21') ?? fail('there is no sample 21')), 'utf8'), 'sample 21').ofp
  const polygon = (outer: number[][], style?: JsonObject): JsonObject => ({ id: 'a', kind: 'polygon', outer, ...(style !== undefined ? { style } : {}) })
  const typeOf = (el: JsonObject): Json => {
    const f = fileOf(importOfp({ openfloorplan: '0.0.1', shapes: [el] }))
    const it = dataOf(f, 'items')[0]
    return it === undefined ? `${dataOf(f, 'lines').length} lines` : it.itemType === 'trapezoid' ? (it.itemAttributes as JsonObject).form : it.itemType
  }
  return [
    {
      // Sample 21's rectangle with rounded corners, its extension taken off, is still one:
      // 1.5 by 1 m, its corners' radius 0.2 m.
      id: 'shapes/rounded-rectangle-comes-back',
      run (c) {
        const d = sample21()
        delete shapeOf(d, 'i-QvjPOKsWX9').extensions
        const it = itemOf(fileOf(importOfp(d)), 'i-QvjPOKsWX9')
        const got = [it.itemType, it.x, it.y, it.width, it.length, (it.itemAttributes as JsonObject).cornerRadius]
        check(show(got) === show(['oblong', -2.5, 3.5, 1.5, 1, 0.2]), show(got))
        c.count(1)
      }
    },
    {
      // A grid and its lines, and an arc and its fill, are restored whole or not at all.
      // With any part of one deleted, moved, recoloured, or without its extension, the
      // grid's outline is a rectangle and each line left a plain line, the arc is unfilled
      // and its fill, if left, a polygon as any other; the shape is listed as changed, once,
      // also where it is the part deleted. Nothing else changes.
      id: 'shapes/group-edits',
      run (c) {
        const [GRID, ARC] = ['i-X9DyVXouKr', 'i-_uqhFjLxHj']
        const whole = sample21()
        const original = fileOf(importOfp(whole))
        // Each shape's fingerprint covers its lines or its fill, whole.
        for (const [id, parts] of [[GRID, ['c1', 'c2', 'r1', 'r2']], [ARC, ['fill']]] as [string, string[]][]) {
          const reads = parts.map((p): ReadElement => ({ id: `${id}.${p}`, kind: 'shape', element: shapeOf(whole, `${id}.${p}`), read: 'core' }))
          check(residueOf(shapeOf(whole, id))?.fp === fingerprint('shape', shapeOf(whole, id), reads), `${id}'s fingerprint does not read ${parts.join(', ')}`)
        }
        const without = (id: string) => (d: JsonObject): void => { d.shapes = listIn(d, 'shapes').filter(x => x.id !== id) }
        // The lines an edit leaves, of the grid's two of columns and two of rows.
        const cases: [string, string, number, (d: JsonObject) => void][] = [
          ['a line deleted', GRID, 3, without(`${GRID}.c2`)],
          ['a line moved', GRID, 4, d => { shapeOf(d, `${GRID}.r1`).points = [[-2.49, -2], [-0.51, -2]] }],
          ['a line recoloured', GRID, 4, d => { (shapeOf(d, `${GRID}.c1`).style as JsonObject).stroke = '#ff0000' }],
          ['a line without its extension', GRID, 4, d => { delete shapeOf(d, `${GRID}.c1`).extensions }],
          ['the outline refilled', GRID, 4, d => { (shapeOf(d, GRID).style as JsonObject).fill = '#ff0000' }],
          ['the outline deleted', GRID, 4, without(GRID)],
          ['the fill deleted', ARC, 0, without(`${ARC}.fill`)],
          ['the fill recoloured', ARC, 0, d => { shapeOf(d, `${ARC}.fill`).style = { fill: '#ff0000' } }],
          ['the arc deleted', ARC, 0, without(ARC)]
        ]
        for (const [what, id, left, change] of cases) {
          const d = clone(whole)
          change(d)
          const r = importOfp(d)
          const says = reported(r)
          check(show(says['changed-by-another-tool']) === show([id]), `${what}: ${show(says)}`)
          const f = fileOf(r)
          const it = dataOf(f, 'items').find(i => i.id === id)
          check((it === undefined) === what.endsWith(id === GRID ? 'outline deleted' : 'arc deleted'), `${what}: the shape is ${show(it)}`)
          if (it !== undefined) check(id === GRID ? it.itemType === 'oblong' : (it.itemAttributes as JsonObject).fillOpacity === 0, `${what}: the shape is ${show(it)}`)
          const fill = listIn(d, 'shapes').filter(x => x.id === `${ARC}.fill`).length
          // The fill's outline, eleven sides or more, is a chain of lines.
          const chain = id === ARC ? fill * (listIn(whole, 'shapes').find(x => x.id === `${ARC}.fill`)!.outer as Json[]).length : 0
          check(dataOf(f, 'lines').length === left + chain, `${what}: ${dataOf(f, 'lines').length} lines, not ${left + chain}`)
          const others = (x: JsonObject): JsonObject[] => dataOf(x, 'items').filter(i => i.id !== id)
          sameFile(`${what}, the other shapes`, others(f), others(original))
          c.count(1)
        }
      }
    },
    {
      // What a polygon comes back as: a rectangle whose corner is 0.00019 m out, but not
      // one 0.0005 m out, which is a trapezoid while two sides stay parallel; a square, by
      // its first edge; a corner cut off a rounded one; five corners.
      id: 'shapes/polygons-back',
      run (c) {
        const cases: [string, number[][], Json][] = [
          ['a rectangle', [[0, 0], [4, 0], [4, 2], [0, 2]], 'oblong'],
          ['one with a corner 0.0002 m out', [[0, 0], [4, 0], [4.0002, 2], [0, 2]], 'oblong'],
          ['one with a corner 0.001 m out', [[0, 0], [4, 0], [4.001, 2], [0, 2]], 'trapezoid'],
          ['a leaning one', [[0, 0], [4, 0], [5, 2], [1, 2]], 'parallelogram'],
          ['one with its second and fourth sides parallel', [[0, 0], [4, 1], [4, 2], [0, 5]], 'trapezoid'],
          ['a triangle', [[0, 0], [4, 0], [1, 2]], 'triangle'],
          ['no two sides parallel', [[0, 0], [4, 0], [5, 3], [0, 2]], '4 lines'],
          ['a dart, its first and third sides parallel the same way', [[0, 0], [4, 0], [1, 1], [2, 3]], '4 lines'],
          ['five corners', [[0, 0], [4, 0], [4, 2], [2, 3], [0, 2]], '5 lines']
        ]
        for (const [what, outer, want] of cases) {
          for (const ring of [outer, [outer[0], ...outer.slice(1).reverse()]]) {
            const got = typeOf(polygon(ring))
            // Clockwise, the first edge is another, so a leaning shape may stand on another side.
            check(got === want, `${what}: ${show(got)}, not ${show(want)}`)
            c.count(1)
          }
        }
      }
    },
    {
      // A label shows a rectangle's sizes. The rectangle made wider, or only moved, by
      // another tool: the label keeps the words it showed, still attached, listed as changed
      // with it. The label's own text edited: its words win.
      id: 'shapes/label-sizes-fixed',
      run (c) {
        const file = drawing({
          items: [oblong('i-TokenObl01', 2, 3, 3, 2)],
          texts: [{ id: 't-TokenText1', type: 'text', x: 2, y: 3.5, draft: false, content: '{w} by {l}: {a}', fontSize: 0.2, angle: 0, color: '#000000', reference: 'i-TokenObl01', attachment: { target: 'i-TokenObl01', kind: 'centerOffset', params: { x: 0, y: 0.5 }, deps: ['i-TokenObl01'] } }]
        })
        const ofp = exporting(file, 'a label on a rectangle').ofp
        check(listIn(ofp, 'labels')[0].text === '3 m by 2 m: 6.00 m²', `the label says ${show(listIn(ofp, 'labels')[0].text)}`)
        const by = (dx: number, wider: number) => (d: JsonObject): void => { const r = shapeOf(d, 'i-TokenObl01'); r.outer = (r.outer as number[][]).map(([x, y]) => [x + dx + (x > 2 ? wider : 0), y]) }
        for (const [what, change, x] of [['moved', by(1, 0), 3], ['wider', by(0, 1), 2.5]] as [string, (d: JsonObject) => void, number][]) {
          const d = clone(ofp)
          change(d)
          const r = importOfp(d)
          check(show(reported(r)['changed-by-another-tool']?.includes('t-TokenText1')) === 'true', `${what}: ${show(reported(r))}`)
          const t = dataOf(fileOf(r), 'texts')[0]
          check(t.content === '3 m by 2 m: 6.00 m²' && t.reference === undefined && t.x === x && show(t.attachment) === show({ target: 'i-TokenObl01', kind: 'centerOffset', params: { x: 0, y: 0.5 }, deps: ['i-TokenObl01'] }), `${what}: ${show(t)}`)
          c.count(1)
        }
      }
    },
    {
      // Values nobody has said how SimpleDraw reads are listed, and one written out another
      // way, or not read, is not. Every file comes back as it was.
      id: 'shapes/odd-values-listed',
      run (c) {
        const cut = (it: JsonObject, ...keys: string[]): JsonObject => { const a = clone(it.itemAttributes as JsonObject); for (const k of keys) delete a[k]; return { ...it, itemAttributes: a } }
        const el = (id: string, attrs: JsonObject): JsonObject => shape(id, 'ellipse', 0, 0, 2, 2, { angleStart: 0, angleEnd: 360, outlinePosition: 'inside', ...attrs })
        const trapezoid = (id: string, attrs: JsonObject): JsonObject => shape(id, 'trapezoid', 0, 0, 2, 1, { form: 'trapezoid', topWidth: 1, topOffset: 0, symmetric: true, ...attrs })
        const grid = (id: string, attrs: JsonObject): JsonObject => shape(id, 'grid', 0, 0, 2, 1, { columns: 2, rows: 2, differentInnerLines: false, ...attrs })
        const cases: [string, boolean, (id: string) => JsonObject][] = [
          ['no line width', true, id => cut(oblong(id, 0, 0, 2, 1), 'lineWidth')],
          ['no fill switch', true, id => cut(oblong(id, 0, 0, 2, 1), 'fillOpacity')],
          ['a negative fill switch', true, id => oblong(id, 0, 0, 2, 1, { fillOpacity: -1 })],
          ['a colour with an alpha', true, id => oblong(id, 0, 0, 2, 1, { strokeColor: '#11223344' })],
          ['a colour that is none, filled', true, id => oblong(id, 0, 0, 2, 1, { fillColor: '#12345', fillOpacity: 1 })],
          ['an unknown stroke style', true, id => oblong(id, 0, 0, 2, 1, { strokeStyle: 'waves' })],
          ['a negative corner radius', true, id => oblong(id, 0, 0, 2, 1, { cornerRadius: -0.1 })],
          ['a radius within its line', true, id => oblong(id, 0, 0, 2, 1, { cornerRadius: 0.01 })],
          ['an unknown outline position', true, id => el(id, { outlinePosition: 'between' })],
          ['no end angle', true, id => cut(el(id, {}), 'angleEnd')],
          ['an unknown form', true, id => trapezoid(id, { form: 'kite' })],
          ['no form', true, id => cut(trapezoid(id, {}), 'form')],
          ['no top width', true, id => cut(trapezoid(id, {}), 'topWidth')],
          ['no columns', true, id => cut(grid(id, {}), 'columns')],
          ['two and a half rows', true, id => grid(id, { rows: 2.5 })],
          ['a negative line width', true, id => oblong(id, 0, 0, 2, 1, { lineWidth: -0.01 })],
          ['nothing but what must be there', false, id => cut(oblong(id, 0, 0, 2, 1), 'strokeStyle', 'strokeColor', 'fillColor', 'cornerRadius')],
          ['colours in other forms', false, id => oblong(id, 0, 0, 2, 1, { strokeColor: '#F00', fillColor: 'White', fillOpacity: 1 })],
          ['a switch of a half', false, id => oblong(id, 0, 0, 2, 1, { fillOpacity: 0.5 })],
          ['a radius over half its side', false, id => oblong(id, 0, 0, 2, 1, { cornerRadius: 3 })],
          ['3D keys', false, id => oblong(id, 0, 0, 2, 1, { height: 1, base: 1, colors3d: { body: '#ff0000' } })],
          ['no outline position', false, id => cut(el(id, {}), 'outlinePosition')],
          ['a triangle with a stored top', false, id => trapezoid(id, { form: 'triangle', topWidth: 0.7 })],
          ['a symmetric one with a stored offset', false, id => trapezoid(id, { topOffset: 0.3 })],
          ['a trapezoid that is a rectangle', false, id => trapezoid(id, { topWidth: 2 })],
          ['inner lines\' own keys, not in use', false, id => grid(id, { innerLineWidth: 0.01, innerStrokeColor: '#ff0000', innerStrokeStyle: 'dashed', innerDashScale: 5 })]
        ]
        for (const [k, [what, listed, make]] of cases.entries()) {
          const id = `i-OddValue${String(k).padStart(2, '0')}`
          const file = drawing({ items: [make(id)] })
          const r = exporting(file, what)
          const back = importing(r.bytes, what)
          sameFile(what, back.simpledraw, file)
          check(notesProblems(back.notes).length === 0, `${what}: ${notesProblems(back.notes).join('; ')}`)
          const other = r.report.sections[1].lines.some(l => l.text.includes('other SimpleDraw-only detail'))
          check(other === listed, `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // Two overlapping filled rectangles, of one size, and of 6 and 5.9 m of width and
      // length together, 0.0002 apart on SimpleDraw's scale: the one behind keeps its
      // outline across the other's fill. Not at 4 m, 0.0057 apart, nor behind an unfilled
      // one. Read back, the file as written says nothing; with either moved, both are listed.
      id: 'shapes/outline-through-fill',
      run (c) {
        const pair = (length: number, fillOpacity = 1): JsonObject => drawing({ items: [oblong('i-Through001', 0, 0, 4, 2, { fillOpacity: 1 }), oblong('i-Through002', 1, 0.5, 4, length, { fillOpacity })] })
        for (const [what, file, want] of [['one size', pair(2), true], ['nearly', pair(1.9), true], ['smaller', pair(0.5), false], ['unfilled in front', pair(2, 0), false]] as [string, JsonObject, boolean][]) {
          const r = exporting(file, what)
          const lines = r.report.sections[1].lines.filter(l => l.text.includes('over the fill')).flatMap(l => l.ids ?? [])
          check(show(lines) === show(want ? ['i-Through001'] : []), `${what}: ${show(lines)}`)
          check(show(reported(importOfp(r.ofp))) === '{}', `${what}, unchanged: ${show(reported(importOfp(r.ofp)))}`)
          if (want) {
            const d = clone(r.ofp)
            const moved = shapeOf(d, 'i-Through002')
            moved.outer = (moved.outer as number[][]).map(([x, y]) => [x + 0.1, y])
            check(show(reported(importOfp(d)).order) === show(['i-Through001', 'i-Through002']), `${what}, one moved: ${show(reported(importOfp(d)))}`)
          }
          c.count(1)
        }
      }
    },
    {
      // An area's name is at the centre of its box where that is inside it. In an L the
      // centre is outside, so the name goes to the middle of the area level with it; with a
      // hole there, to the middle of the wider side; a U's two arms, the wider.
      id: 'shapes/area-name-inside',
      run (c) {
        const cases: [string, JsonObject, [number, number]][] = [
          ['a rectangle', { outer: [[0, 0], [4, 0], [4, 2], [0, 2]] }, [2, 1]],
          ['an L', { outer: [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]] }, [0.5, 2]],
          ['a hole at the centre', { outer: [[0, 0], [10, 0], [10, 4], [0, 4]], holes: [[[3, 1], [6, 1], [6, 3], [3, 3]]] }, [8, 2]],
          ['a hole beside it', { outer: [[0, 0], [10, 0], [10, 4], [0, 4]], holes: [[[1, 1], [3, 1], [3, 3], [1, 3]]] }, [5, 2]],
          ['a U', { outer: [[0, 0], [8, 0], [8, 4], [7, 4], [7, 1], [3, 1], [3, 4], [0, 4]] }, [1.5, 2]]
        ]
        for (const [what, area, want] of cases) {
          const r = importOfp({ openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-20, -20], [20, -20], [20, 20], [-20, 20]] }], defaultView: 'simpledraw.canvas', areas: [{ id: 'a', name: 'Terrace', polygon: area }] })
          const t = dataOf(fileOf(r), 'texts')
          check(t.length === 1 && t[0].content === 'Terrace' && show([t[0].x, t[0].y]) === show(want), `${what}: the name is at ${show(t.map(q => [q.x, q.y]))}, not ${show(want)}`)
          c.count(1)
        }
      }
    },
    {
      // SimpleDraw takes a filled half circle of 2 by 2 m to be of size 2, half of 4: it is in
      // front of a table of size 3 that comes later. Unfilled, it is of size 4, behind it.
      id: 'shapes/filled-arc-size',
      run (c) {
        const arc = (fillOpacity: number): JsonObject => shape('i-HalfRound1', 'ellipse', 0, 0, 2, 2, { angleStart: 0, angleEnd: 180, outlinePosition: 'inside', fillOpacity })
        const table = { id: 'i-HalfTable1', type: 'item', itemType: 'table', x: 0, y: 1, angle: 0, draft: false, width: 1.5, length: 1.5, itemAttributes: {} }
        for (const [what, fill, want] of [['filled', 1, null], ['unfilled', 0, { order: 1 }]] as [string, number, Json][]) {
          const ofp = exporting(drawing({ items: [arc(fill), table] }), what).ofp
          check(show(listIn(ofp, 'items')[0].stacking ?? null) === show(want), `${what}: the table's order is ${show(listIn(ofp, 'items')[0].stacking)}`)
          c.count(1)
        }
      }
    },
    {
      // An ellipse of 2 by 1 m with a line of 0.1 m, whose outline's middle is 3 mm off any
      // ellipse, is listed; with one of 0.01 m, 0.3 mm off, or drawn centred, it is not.
      id: 'shapes/ellipse-band',
      run (c) {
        for (const [what, lineWidth, outlinePosition, want] of [['a wide line', 0.1, 'inside', true], ['a wide line outside', 0.1, 'outside', true], ['a thin line', 0.01, 'inside', false], ['a wide line, centred', 0.1, 'centered', false]] as [string, number, string, boolean][]) {
          const r = exporting(drawing({ items: [shape('i-BandEllip1', 'ellipse', 0, 0, 2, 1, { lineWidth, outlinePosition, angleStart: 0, angleEnd: 360 })] }), what)
          check(r.report.sections[1].lines.some(l => l.text.includes('other SimpleDraw-only detail')) === want, `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // A grid's lines all overlap its filled outline, and each other. For four times the
      // grids, side by side, the pairs compared are under six times as many, where
      // comparing every line with every other would give sixteen; and the largest grid,
      // under a table, is ordered whole.
      id: 'stacking/shape-pairs-scaling',
      run (c) {
        const grid = (id: string, x: number, cells: number): JsonObject => shape(id, 'grid', x, 0, 2, 2, { columns: cells, rows: cells, differentInnerLines: false, fillOpacity: 1, lineWidth: 0.001 })
        const measure = (n: number): number => {
          comparedPairs.pairs = 0
          exporting(drawing({ items: Array.from({ length: n }, (_, k) => grid(`i-PairGrid${String(k).padStart(2, '0')}`, k * 3, 6)) }, { width: 400 }), `${n} grids`)
          check(comparedPairs.pairs >= n * 10, `${n} grids: ${comparedPairs.pairs} pairs compared, fewer than their lines and outlines`)
          return comparedPairs.pairs
        }
        const [small, large] = [measure(5), measure(20)]
        check(large < 6 * small, `5 grids: ${small} pairs compared; 20 grids: ${large}`)
        const ofp = exporting(drawing({ items: [grid('i-PairGridXL', 0, 100), { id: 'i-PairTable1', type: 'item', itemType: 'table', x: 0, y: 0, angle: 0, draft: false, width: 1, length: 1, itemAttributes: {} }] }), 'the largest grid').ofp
        check(show(listIn(ofp, 'items')[0].stacking) === show({ order: 199 }), `the table on 198 lines and their outline: ${show(listIn(ofp, 'items')[0].stacking)}`)
        c.count(2)
      }
    }
  ]
}
