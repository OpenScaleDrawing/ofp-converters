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
      // A grid's inner lines: their own width is read only while `differentInnerLines` is
      // on, and one absent or not a number is the outline's; a width of 0 draws none in
      // SimpleDraw as in OFP, and an outline of no width still has its inner lines. None
      // of these is listed. An absent inner colour or style, whose fallback nobody has
      // said, still is.
      id: 'shapes/grid-inner-widths',
      run (c) {
        const grid = (attrs: JsonObject): JsonObject => shape('i-GiGrid0001', 'grid', 0, 0, 3, 3, { columns: 3, rows: 3, lineWidth: 0.01, differentInnerLines: true, innerStrokeColor: '#888888', innerStrokeStyle: 'solid', ...attrs })
        for (const [what, attrs, lines, width, listed] of [
          ['no outline, the flag off', { lineWidth: 0, differentInnerLines: false }, 0, undefined, false],
          ['inner lines of no width', { innerLineWidth: 0 }, 0, undefined, false],
          ['inner lines of a negative width', { innerLineWidth: -0.01 }, 0, undefined, false],
          ['no inner width', {}, 4, 0.01, false],
          ['an inner width that is text', { innerLineWidth: '0.005' }, 4, 0.01, false],
          ['an inner width, the flag off', { innerLineWidth: 0.005, differentInnerLines: false }, 4, 0.01, false],
          ['no outline, inner lines of their own', { lineWidth: 0, innerLineWidth: 0.005 }, 4, 0.005, false],
          ['no inner colour', { innerLineWidth: 0.005, innerStrokeColor: undefined }, 4, 0.005, true]
        ] as [string, JsonObject, number, number | undefined, boolean][]) {
          const r = exporting(drawing({ items: [JSON.parse(JSON.stringify(grid(attrs))) as JsonObject] }), what)
          const inner = listIn(r.ofp, 'shapes').filter(x => typeof x.id === 'string' && /^i-GiGrid0001\.[cr]\d$/.test(x.id))
          check(inner.length === lines, `${what}: ${inner.length} inner lines, not ${lines}`)
          check(inner.every(x => (x.style as JsonObject | undefined)?.width === width), `${what}: inner widths ${show(inner.map(x => (x.style as JsonObject | undefined)?.width))}`)
          const other = r.report.sections[1].lines.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? [])
          check(other.includes('i-GiGrid0001') === listed, `${what}: ${listed ? 'not ' : ''}listed as other detail: ${show(other)}`)
          c.count(1)
        }
      }
    },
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
          ['one with a corner 0.001 m out', [[0, 0], [4, 0], [4.001, 2], [0, 2]], 'oblong'],
          ['one with a corner 0.003 m out', [[0, 0], [4, 0], [4.003, 2], [0, 2]], 'trapezoid'],
          ['a leaning one whose top is 0.001 m shorter', [[0, 0], [4, 0], [4.999, 2], [1, 2]], 'parallelogram'],
          ['one whose top is 0.003 m shorter', [[0, 0], [4, 0], [4.997, 2], [1, 2]], 'trapezoid'],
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
      // Other tools often round to the millimetre. Turned rectangles, trapezoids and
      // parallelograms of random sizes and angles, their corners so rounded, come back as
      // themselves, filled, but that a parallelogram whose two sides came to differ by more
      // than 0.001 m is a trapezoid; rounded to the centimetre, most do not.
      id: 'shapes/rounded-to-the-millimetre',
      run (c) {
        let seed = 12345
        const random = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
        const turned = (corners: number[][], deg: number, at: number[], step: number): number[][] => {
          const [cs, sn] = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]
          return corners.map(([x, y]) => [x * cs - y * sn + at[0], x * sn + y * cs + at[1]].map(v => Math.round(v / step) * step))
        }
        const kinds: [string, (w: number, l: number) => number[][]][] = [
          ['oblong', (w, l) => [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]]],
          ['trapezoid', (w, l) => [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 4, l / 2], [-w / 3, l / 2]]],
          ['parallelogram', (w, l) => [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2 + l / 3, l / 2], [-w / 2 + l / 3, l / 2]]]
        ]
        const cm: Record<string, number> = {}
        for (let k = 0; k < 300; k++) {
          const [kind, make] = kinds[k % 3]
          const [w, l, deg, at] = [0.3 + random() * 5, 0.3 + random() * 5, random() * 360, [random() * 20 - 10, random() * 20 - 10]]
          const f = fileOf(importOfp({ openfloorplan: '0.0.1', shapes: [{ id: 'a', kind: 'polygon', outer: turned(make(w, l), deg, at, 0.001), style: { fill: '#ff0000' } }] }))
          const it = dataOf(f, 'items')[0]
          const got = it === undefined ? `${dataOf(f, 'lines').length} lines` : it.itemType === 'trapezoid' ? (it.itemAttributes as JsonObject).form : it.itemType
          check((got === kind || (kind === 'parallelogram' && got === 'trapezoid')) && ((it.itemAttributes as JsonObject).fillOpacity as number) > 0, `${kind} ${k} (${w} by ${l}, at ${deg}°): ${show(got)}`)
          const centimetre = typeOf(polygon(turned(make(w, l), deg, at, 0.01)))
          cm[String(centimetre === kind)] = (cm[String(centimetre === kind)] ?? 0) + 1
          c.count(1)
        }
        check((cm.false ?? 0) > (cm.true ?? 0), `rounded to the centimetre: ${show(cm)}`)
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
          // Read as 0, as on any other item.
          ['an angle of null', true, id => ({ ...oblong(id, 0, 0, 2, 1), angle: null })],
          ['an angle in a string, on a grid', true, id => ({ ...grid(id, {}), angle: '1' })],
          ['an angle of true, on a trapezoid', true, id => ({ ...trapezoid(id, {}), angle: true })],
          ['an angle that is an object', true, id => ({ ...oblong(id, 0, 0, 2, 1), angle: {} })],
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
      // Stored values the app reads otherwise. A symmetric trapezoid is centred whatever its
      // stored offset; a parallelogram's top is its base, whatever its stored top; columns
      // are at most 100; an arc whose sweep rounds to nothing has no core form and is kept
      // whole. The area a text shows of a part of a circle is the part a chord cuts off, as
      // SimpleDraw fills it, not a sector (FR leaves it open, so the text is listed). A label
      // on a turned rectangle whose corners, rounded, put its centre off the item's by no more
      // than rounding keeps its offset exactly.
      id: 'shapes/stored-values-read',
      run (c) {
        const bare = { lineWidth: 0 }
        const outerOf = (it: JsonObject): Json => shapeOf(exporting(drawing({ items: [it] }), String(it.id)).ofp, it.id as string).outer as Json
        const symmetric = outerOf(shape('i-ReadTrap01', 'trapezoid', 0, 0, 2, 1, { ...bare, form: 'trapezoid', topWidth: 1, topOffset: 0.3, symmetric: true }))
        check(show(symmetric) === show([[-1, -0.5], [1, -0.5], [0.5, 0.5], [-0.5, 0.5]]), `a symmetric trapezoid with an offset: ${show(symmetric)}`)
        const leaning = outerOf(shape('i-ReadPara01', 'trapezoid', 0, 0, 2, 1, { ...bare, form: 'parallelogram', topWidth: 0.5, topOffset: 0.3, symmetric: false }))
        check(show(leaning) === show([[-1.15, -0.5], [0.85, -0.5], [1.15, 0.5], [-0.85, 0.5]]), `a parallelogram with a stored top: ${show(leaning)}`)
        c.count(2)
        const grid = exporting(drawing({ items: [shape('i-ReadGrid01', 'grid', 0, 0, 20, 2, { columns: 150, rows: 1 })] }), 'a grid of 150 columns').ofp
        const lines = listIn(grid, 'shapes').filter(x => (x.id as string).startsWith('i-ReadGrid01.c')).length
        check(lines === 99, `a grid of 150 columns: ${lines} inner lines`)
        c.count(1)
        const sliver = shape('i-ReadArc001', 'ellipse', 0, 0, 2, 2, { angleStart: 0, angleEnd: 0.0001, outlinePosition: 'inside' })
        const r = exporting(drawing({ items: [sliver] }), 'an arc of no sweep')
        check(listIn(r.ofp, 'shapes').length === 0 && r.report.sections[1].lines.some(l => l.text.includes('other SimpleDraw-only detail') && (l.ids ?? []).includes('i-ReadArc001')), `an arc of no sweep: ${r.reportText}`)
        sameFile('an arc of no sweep', importing(r.bytes, 'an arc of no sweep').simpledraw, drawing({ items: [sliver] }))
        c.count(1)
        const quarter = shape('i-ReadQuart1', 'ellipse', 0, 0, 4, 4, { ...bare, angleStart: 0, angleEnd: 90, outlinePosition: 'inside', fillOpacity: 1 })
        const text = { id: 't-ReadArea01', type: 'text', x: 0, y: 0, draft: false, content: '{a}', fontSize: 0.2, angle: 0, color: '#000000', reference: 'i-ReadQuart1' }
        const said = listIn(exporting(drawing({ items: [quarter], texts: [text] }), 'a quarter circle\'s area').ofp, 'labels')[0]?.text
        // 2² × (π/2 − 1) / 2 = 1.1416 m².
        check(typeof said === 'string' && said.startsWith('1.14'), `a quarter circle's area: ${show(said)}`)
        c.count(1)
        const turned = { ...oblong('i-ReadTurn01', 1.23456, 2.34567, 2, 1), angle: 0.3 }
        const on = { id: 't-ReadTurn01', type: 'text', x: 1.358016, y: 2.14567, draft: false, content: 'Here', fontSize: 0.2, angle: 0, color: '#000000', attachment: { target: 'i-ReadTurn01', kind: 'centerOffset', params: { x: 0.123456, y: -0.2 }, deps: ['i-ReadTurn01'] } }
        const offset = (listIn(exporting(drawing({ items: [turned], texts: [on] }), 'a label on a turned rectangle').ofp, 'labels')[0].attachment as JsonObject).offset
        check(show(offset) === show([0.123456, -0.2]), `a label on a turned rectangle: its offset is ${show(offset)}`)
        c.count(1)
      }
    },
    {
      // Polygons other tools write, fitted to SimpleDraw's shapes. A rectangle whose sides
      // differ by less than OFP's precision runs along its first side. A rounded rectangle's
      // radius is the mean of what its two pairs of sides give. A trapezoid runs the way its
      // longer parallel side does. And OFP ranks an area by what it encloses less its holes.
      id: 'shapes/fits-from-other-tools',
      run (c) {
        const first = (shapes: JsonObject[]): JsonObject => dataOf(fileOf(importOfp({ openfloorplan: '0.0.1', shapes })), 'items')[0] ?? fail('no item')
        // Its upright sides lean by 0.0006 m, and are longer by 9e-8 m.
        const square = first([polygon([[0, 0], [2, 0], [2.0006, 2], [0.0006, 2]])])
        check(Math.abs(square.angle as number) < 1e-12 && square.itemType === 'oblong', `a square leaning 0.0006 m: ${show(square)}`)
        c.count(1)
        const rounded = clone(shapeOf(exporting(drawing({ items: [oblong('i-FitRound01', 0, 0, 2, 1, { lineWidth: 0, cornerRadius: 0.2, fillOpacity: 1 })] }), 'a rounded rectangle').ofp, 'i-FitRound01'))
        delete rounded.extensions
        rounded.outer = (rounded.outer as number[][]).map(([x, y]) => [x, y * 1.0008])
        // Its long sides give 0.2; its short ones (1.0008 − 0.6 × 1.0008) / 2 = 0.20016.
        const radius = (first([rounded]).itemAttributes as JsonObject).cornerRadius
        check(radius === 0.2001, `a rounded rectangle 0.08% taller: its radius is ${show(radius)}, not 0.2001`)
        c.count(1)
        const wide = first([polygon([[0, 0], [2, 0.0008], [3, 1], [-1, 1]])])
        check(Math.abs(wide.angle as number) < 1e-12 && (wide.itemAttributes as JsonObject).topWidth === 4, `a trapezoid wider at the top, its base 0.0008 m aslant: ${show(wide)}`)
        c.count(1)
        const ring = { id: 'ring', polygon: { outer: [[0, 0], [10, 0], [10, 10], [0, 10]], holes: [[[0.5, 0.5], [9.5, 0.5], [9.5, 9.5], [0.5, 9.5]]] }, style: { fill: '#99ccff' } }
        const pad = { id: 'pad', polygon: { outer: [[-2, -2], [3, -2], [3, 3], [-2, 3]] }, style: { fill: '#ffcc99' } }
        // OFP: the ring encloses 19 m², the pad 25, so the ring is drawn over it. SimpleDraw,
        // which has no holes, draws the pad, smaller, in front.
        check(show(reported(importOfp({ openfloorplan: '0.0.1', areas: [ring, pad] })).order) === show(['pad', 'ring']), `a ring of an area and a pad: ${show(reported(importOfp({ openfloorplan: '0.0.1', areas: [ring, pad] })))}`)
        c.count(1)
      }
    },
    {
      // A dash length is listed only where a dashed line is drawn: on an outline with a
      // width, and on a grid's own inner lines where it has some, of a width, with room for
      // them. Where nothing is drawn the key is not read, and nothing else is listed for
      // it. A grid whose inner lines have no width draws none in SimpleDraw, as in OFP, and
      // is not listed; one with no room for them is listed in the catch-all.
      id: 'shapes/dash-lengths-drawn',
      run (c) {
        const dashed = { strokeStyle: 'dashed', dashScale: 5 }
        const own = (attrs: JsonObject): JsonObject => ({ differentInnerLines: true, innerLineWidth: 0.01, innerStrokeColor: '#ff0000', innerStrokeStyle: 'dashed', innerDashScale: 5, ...attrs })
        const grid = (id: string, size: number, attrs: JsonObject): JsonObject => shape(id, 'grid', 0, 0, size, size, { columns: 2, rows: 2, ...attrs })
        const cases: [string, JsonObject, boolean, boolean, number][] = [
          ['a dashed outline of no width', oblong('i-DashDrawn1', 0, 0, 2, 1, { ...dashed, lineWidth: 0 }), false, false, 0],
          ['a dashed outline', oblong('i-DashDrawn1', 0, 0, 2, 1, dashed), true, false, 0],
          ['a grid of one cell, its own inner lines dashed', grid('i-DashDrawn1', 2, own({ columns: 1, rows: 1 })), false, false, 0],
          ['a grid of four cells, its own inner lines dashed', grid('i-DashDrawn1', 2, own({})), true, false, 2],
          ['the same, its inner lines of no width', grid('i-DashDrawn1', 2, own({ innerLineWidth: 0 })), false, false, 0],
          ['a grid with no room for its lines', grid('i-DashDrawn1', 0.03, own({})), false, true, 0]
        ]
        for (const [what, it, dash, other, lines] of cases) {
          const r = exporting(drawing({ items: [it] }), what)
          const kept = r.report.sections[1]
          check(kept.keys!.includes('dash lengths') === dash, `${what}: dash lengths ${dash ? 'not ' : ''}listed: ${r.reportText}`)
          check(kept.lines.some(l => l.text.includes('other SimpleDraw-only detail')) === other, `${what}: the catch-all ${other ? 'not ' : ''}listed: ${r.reportText}`)
          const got = listIn(r.ofp, 'shapes').filter(x => (x.id as string).startsWith('i-DashDrawn1.')).length
          check(got === lines, `${what}: ${got} inner lines written, not ${lines}`)
          sameFile(what, importing(r.bytes, what).simpledraw, drawing({ items: [it] }))
          c.count(1)
        }
      }
    },
    {
      // A shape's fill lies 0.001 behind it on SimpleDraw's scale of depth, against an item
      // as against a text: an item as large as a filled shape, or up to about
      // 0.01 × (s + 1)² larger in width + length, is drawn in front of the fill, and OFP must
      // draw it in front. The shape's outline is then in front of the item: where the
      // shape has one crossing the item, no order says it, and the pair is listed under
      // drawing order, by the export and by an import of other tools' files alike. With no
      // fill, and with an item clearly larger, nothing changes.
      id: 'shapes/item-over-fill',
      run (c) {
        const item = (id: string, itemType: string, x: number, width: number, length: number, attrs: JsonObject = {}): JsonObject =>
          ({ id, type: 'item', itemType, x, y: 0, angle: 0, draft: false, width, length, itemAttributes: attrs })
        const filled = (lineWidth: number): JsonObject => ({ fillOpacity: 1, lineWidth })
        const ofpOrder = (ofp: JsonObject, id: string): [string, number] => {
          const el = ['items', 'shapes', 'compasses', 'scaleBars'].flatMap(k => listIn(ofp, k)).find(x => x.id === id) ?? fail(`no element ${id}`)
          const st = (el.stacking ?? {}) as JsonObject
          return [String(st.band ?? ''), Number(st.order ?? 0)]
        }
        // Each case: two elements, the first drawn after; whether OFP must draw the item in
        // front, and the ids listed under drawing order.
        const cases: [string, JsonObject[], string, string, boolean, string[]][] = [
          ['a table a little larger than a filled rectangle with no outline', [oblong('i-FillRect01', 0, 0, 1.5, 0.88, filled(0)), item('i-FillTable1', 'table', 0, 1.5, 0.9)], 'i-FillTable1', 'i-FillRect01', true, []],
          ['the same with an outline', [oblong('i-FillRect01', 0, 0, 1.5, 0.88, filled(0.02)), item('i-FillTable1', 'table', 0, 1.5, 0.9)], 'i-FillTable1', 'i-FillRect01', true, ['i-FillRect01', 'i-FillTable1']],
          ['a compass and a filled square of its size after it', [item('i-FillComp01', 'compassRose', 0, 0.5, 1), oblong('i-FillSqr001', 0, 0, 0.75, 0.75, filled(0.02))], 'i-FillComp01', 'i-FillSqr001', true, ['i-FillComp01', 'i-FillSqr001']],
          ['a ceiling fan and a filled square a little smaller', [oblong('i-FillSqr001', 0, 0, 0.75, 0.75, filled(0)), item('i-FillFan001', 'electricalFanCeiling', 0, 0.76, 0.76)], 'i-FillFan001', 'i-FillSqr001', true, []],
          ['a scale bar before a filled shape of its size', [item('i-FillBar001', 'scale', 0, 2, 0.1), oblong('i-FillSqr001', 0, 0, 2, 0.1, filled(0))], 'i-FillBar001', 'i-FillSqr001', true, []],
          ['a bed clearly larger than a filled square', [item('i-FillRug001', 'bed', 0, 2, 2), oblong('i-FillSqr001', 0, 0, 1, 1, filled(0.02))], 'i-FillRug001', 'i-FillSqr001', false, []],
          ['a table on an unfilled rectangle', [oblong('i-FillRect01', 0, 0, 1.5, 0.88, { lineWidth: 0.02 }), item('i-FillTable1', 'table', 0, 1.5, 0.9)], 'i-FillTable1', 'i-FillRect01', false, []]
        ]
        for (const [what, items, front, back, inFront, listed] of cases) {
          const r = exporting(drawing({ items }), what)
          const [f, b] = [ofpOrder(r.ofp, front), ofpOrder(r.ofp, back)]
          // An item's band is above a filled shape's and below an unfilled one's: compared
          // by band first, then order.
          const bands = ['filledShapes', 'items', 'shapes', 'compasses', 'scaleBars']
          const rank = (id: string, [band, order]: [string, number]): [number, number] => {
            const list = ['items', 'shapes', 'compasses', 'scaleBars'].find(k => listIn(r.ofp, k).some(x => x.id === id))!
            const el = listIn(r.ofp, list).find(x => x.id === id)!
            const own = list === 'shapes' ? ((el.style as JsonObject | undefined)?.fill !== undefined ? 'filledShapes' : 'shapes') : list
            return [bands.indexOf(band === '' ? own : band), order]
          }
          const [rf, rb] = [rank(front, f), rank(back, b)]
          const ofpFront = rf[0] !== rb[0] ? rf[0] > rb[0] : rf[1] > rb[1]
          check(ofpFront === inFront, `${what}: OFP draws ${front} ${ofpFront ? 'in front of' : 'behind'} ${back} (${show(f)}, ${show(b)})`)
          const order = r.report.sections[1].lines.filter(l => l.text.includes('different order')).flatMap(l => [...(l.ids ?? [])])
          check(show(order) === show(listed), `${what}: drawing order lists ${show(order)}, not ${show(listed)}`)
          c.count(1)
        }
        // Another tool's compass, and a filled square of its size in the front band: SimpleDraw
        // draws the compass in front of the fill, so the pair is reported.
        const foreign = importOfp({
          openfloorplan: '0.0.1',
          compasses: [{ id: 'cmp', position: [0, 0], size: 1 }],
          shapes: [{ id: 'sq', kind: 'polygon', outer: [[-0.375, -0.375], [0.375, -0.375], [0.375, 0.375], [-0.375, 0.375]], style: { fill: '#888888' }, stacking: { band: 'front' } }]
        })
        check(show(reported(foreign).order) === show(['cmp', 'sq']), `another tool's compass under a filled square: ${show(reported(foreign))}`)
        c.count(1)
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
