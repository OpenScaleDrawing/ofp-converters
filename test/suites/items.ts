// Furniture and worktops. Every expected value here is worked out by hand from the
// format's item and 3D rules (its type table, its height and colour defaults) and
// from OFP's worktop rule (the top is `elevation`, the underside `elevation` less
// `thickness`), never taken from the converter: the control on sample 13 (an item
// another tool moved wins), the 3D values no residue may unset, sample 15's three
// worktop runs and sample 29's two, each tolerance with a case just inside and one
// just outside it, each forward rule and its rebuild, each type's default heights,
// the reading of a worktop's top, and the outlines runs make.

import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { crossCheck } from '../../src/simpledraw/report/build.ts'
import type { EntryFacts } from '../../src/simpledraw/report/declarations.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'

// ---- Drawings -------------------------------------------------------------------

const drawing = (items: JsonObject[], extra: JsonObject = {}): JsonObject => ({
  name: 'Items', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data: { items }, formatVersion: 4, ...extra
})
const item = (id: string, itemType: string, x: number, y: number, width: number, length: number, attrs: JsonObject = {}, extra: JsonObject = {}): JsonObject => ({
  id, type: 'item', itemType, x, y, angle: 0, draft: false, width, length, itemAttributes: attrs, ...extra
})
// A kitchen cabinet as the tool places one, 0.6 m square.
const cabinet = (id: string, x: number, y = 0, attrs: JsonObject = {}): JsonObject => item(id, 'kitchenCabinet', x, y, 0.6, 0.6, { unitType: 'hinged door', doors: 1, ...attrs })

const list = (r: ExportResult, name: string): JsonObject[] => (Array.isArray(r.ofp[name]) ? r.ofp[name] : []) as JsonObject[]
const core = (el: JsonObject): JsonObject => {
  const c = { ...el }
  delete c.extensions
  return c
}
const coreOf = (r: ExportResult, id: string): JsonObject => {
  const el = list(r, 'items').find(x => x.id === id)
  if (el === undefined) fail(`no item ${id} in ${show(list(r, 'items').map(x => x.id))}`)
  return core(el)
}
const kept = (r: ExportResult, kind: string): string[] =>
  r.report.sections[1].lines.filter(l => l.text.includes(kind)).flatMap(l => l.ids ?? [])

function sameJson (what: string, got: Json | undefined, want: Json): void {
  if (got === undefined || canonicalJson(got) !== canonicalJson(want)) fail(`${what}: ${show(got)}, expected ${show(want)}${got === undefined ? '' : ` (first difference ${show(firstDifference(got, want))})`}`)
}

// An outline as a sorted list of its corners, so that where it starts and which
// way it runs do not matter.
const corners = (ring: Json | undefined): string => show((Array.isArray(ring) ? [...ring] : []).map(p => show(p)).sort())
const rectangle = (x0: number, y0: number, x1: number, y1: number): number[][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

// A worktop's id, outline, top and colour, as expected; `top` undefined for OFP's
// default, 0.9.
interface Want { id: string, outer: number[][], top?: number, colour: string }
function sameWorktops (what: string, got: JsonObject[], want: Want[]): void {
  check(show(got.map(w => w.id)) === show(want.map(w => w.id)), `${what}: worktops ${show(got.map(w => w.id))}, expected ${show(want.map(w => w.id))}`)
  want.forEach((w, i) => {
    const g = got[i]
    const p = isJsonObject(g.polygon) ? g.polygon : {}
    check(corners(p.outer) === corners(w.outer), `${what}: ${w.id}'s outline ${show(p.outer)}, expected corners ${show(w.outer)}`)
    check(p.holes === undefined, `${what}: ${w.id} has holes ${show(p.holes)}`)
    check(g.elevation === w.top, `${what}: ${w.id}'s elevation ${show(g.elevation)}, expected ${show(w.top)}`)
    check(g.thickness === undefined, `${what}: ${w.id}'s thickness ${show(g.thickness)}`)
    sameJson(`${what}: ${w.id}'s finish`, g.finish, { color: w.colour })
    check(g.extensions === undefined, `${what}: ${w.id} carries an extension ${show(g.extensions)}`)
  })
}

// The export of `sd` reads back as `sd` exactly, with nothing noted.
function roundTrips (sd: JsonObject, what: string): ExportResult {
  const r = exporting(sd, what)
  const back = importing(r.bytes, what)
  if (canonicalJson(back.simpledraw) !== canonicalJson(sd)) fail(`${what}: comes back different at ${show(firstDifference(back.simpledraw, sd))}`)
  const problems = notesProblems(back.notes)
  check(problems.length === 0, `${what}: the import noted ${problems.join('; ')}`)
  return r
}

function sample (c: CaseContext, root: string, n: string): string {
  const rel = samplePaths(root).get(n)
  if (rel === undefined) fail(`there is no sample ${n}`)
  return c.readText(rel)
}

// ---- Another tool's file ------------------------------------------------------------

const ofpFile = (extra: JsonObject): JsonObject => ({
  openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }], defaultView: 'simpledraw.canvas', ...extra
})
// Two OFP kitchen cabinets 0.87 m tall (0.9 m in SimpleDraw's terms, the slab
// included), side by side from x -0.6 to 0.6, y -0.3 to 0.3.
const twoUnits = (extra: JsonObject = {}): JsonObject[] => [
  { id: 'i-OfUnit0001', type: 'kitchenCabinet', position: [-0.3, 0], width: 0.6, depth: 0.6, height: 0.87, ...extra },
  { id: 'i-OfUnit0002', type: 'kitchenCabinet', position: [0.3, 0], width: 0.6, depth: 0.6, height: 0.87, ...extra }
]
const overTwo = (extra: JsonObject = {}): JsonObject => ({ id: 'worktop-1', polygon: { outer: rectangle(-0.6, -0.3, 0.6, 0.3) }, finish: { color: '#123456' }, ...extra })
const itemsOf = (sd: JsonObject): JsonObject[] => ((sd.data as JsonObject).items ?? []) as JsonObject[]
const rebuilt = (sd: JsonObject, id: string): JsonObject => {
  const it = itemsOf(sd).find(x => x.id === id)
  if (it === undefined) fail(`no item ${id} in ${show(itemsOf(sd).map(x => x.id))}`)
  return it
}
// The worktops the import reports as matching no run of kitchen units.
const unmatched = (back: { notes: { lines: { key: string, id?: string }[] } }): string[] => back.notes.lines.filter(l => l.key === 'worktop-unmatched').map(l => l.id ?? '')
// Whether the import absorbed the worktop: each unit takes its colour, and it is
// not reported as matching no run.
function absorbed (doc: JsonObject, what: string): boolean {
  const back = importing(doc, what)
  const colours = ['i-OfUnit0001', 'i-OfUnit0002'].map(id => ((rebuilt(back.simpledraw, id).itemAttributes as JsonObject).colors3d as JsonObject | undefined)?.worktop)
  const listed = unmatched(back).length > 0
  if (colours.every(x => x === '#123456') && !listed) return true
  if (colours.every(x => x === undefined) && listed) return false
  return fail(`${what}: the units' worktop colours ${show(colours)}, unmatched ${show(unmatched(back))}`)
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // A kitchen cabinet with no unit type draws as drawers, one drawer front, whatever
      // its doors, so it is listed under unit fronts; so is one with a unit type it does
      // not know. One of hinged doors with no doors draws a plain box. Other unit types
      // with neither key are not answered, and are left as they were.
      id: 'items/cabinet-with-no-unit-type',
      run (c) {
        for (const [what, type, attrs, listed] of [
          ['a cabinet with neither key', 'kitchenCabinet', {}, true],
          ['a cabinet with no doors and no unit type', 'kitchenCabinet', { doors: 0 }, true],
          ['a cabinet of an unknown unit type', 'kitchenCabinet', { unitType: 'shelves', doors: 0 }, true],
          ['a cabinet of hinged doors with none', 'kitchenCabinet', { unitType: 'hinged door', doors: 0 }, false],
          ['a cabinet of hinged doors with one', 'kitchenCabinet', { unitType: 'hinged door', doors: 1 }, true],
          ['a cupboard with neither key', 'cupboard', {}, false]
        ] as [string, string, JsonObject, boolean][]) {
          const r = exporting(drawing([{ ...item('i-NuUnit0001', type, 0, 0, 0.6, 0.6), itemAttributes: attrs }]), what)
          check(show(kept(r, 'door or drawer fronts')) === show(listed ? ['i-NuUnit0001'] : []), `${what}: unit fronts ${show(kept(r, 'door or drawer fronts'))}`)
          c.count(1)
        }
      }
    },
    {
      // A kitchen unit too narrow for a worktop, stored just as the import would write it:
      // it converts, and comes back with nothing said, alone or beside a unit that has one.
      // The widths are about the least OFP's precision tells from none.
      id: 'items/unit-without-worktop',
      run (c) {
        for (const width of [0.00001, 0.00004, 0.0001]) {
          const thin = { ...cabinet('i-ThinUnit01', 0), width }
          for (const items of [[thin], [thin, cabinet('i-WideUnit01', 3)]]) {
            const r = roundTrips(drawing(items), `a unit ${width} m wide, of ${items.length}`)
            const tops = list(r, 'worktops').length
            check(tops === items.length - (width < 0.0001 ? 1 : 0), `${width} m wide, of ${items.length}: ${tops} worktops`)
            c.count(1)
          }
        }
      }
    },
    {
      // Another tool moving the table: its new place is taken, its residue (its
      // chairs) is not applied, so it comes back as the tool places a table with
      // no chairs, it is listed as changed, and everything else comes back exactly.
      id: 'sample/13/edit-wins',
      run (c) {
        const text = sample(c, s.root, '13')
        const doc = clone(exporting(text, 'sample 13').ofp)
        const t = ((doc.items ?? []) as JsonObject[]).find(x => x.id === 'i-1PnJLVxe7H')
        if (t === undefined) fail('sample 13 has no item i-1PnJLVxe7H')
        check(residueOf(t) !== undefined, 'i-1PnJLVxe7H has no residue to drop')
        t.position = [0.4, 0.2]
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const want = JSON.parse(text) as JsonObject
        const table = itemsOf(want).find(x => x.id === 'i-1PnJLVxe7H')!
        table.x = 0.4
        table.itemAttributes = { chairsPerEnd: 0, chairsPerSide: 0 }
        if (canonicalJson(back.simpledraw) !== canonicalJson(want)) fail(`sample 13 with the table moved: differs at ${show(firstDifference(back.simpledraw, want))}`)
        check(show(back.notes.changed) === show(['i-1PnJLVxe7H']), `changed: ${show(back.notes.changed)}`)
        const listed = back.report.sections.flatMap(x => x.lines).filter(l => l.text.includes('changed by another tool'))
        check(listed.length === 1 && show(listed[0].ids) === show(['i-1PnJLVxe7H']), `the report lists ${show(listed)}`)
        c.count(1)
      }
    },
    ...['15', '17'].map(n => ({
      // A 3D height or colour the rebuild writes that the original does not hold
      // would be one where the forward rule and the rebuild disagree on a default:
      // no residue may unset one. Both read the same defaults, so this cannot catch
      // a default that is wrong on both sides; items/default-heights does.
      id: `sample/${n}/no-3d-unset`,
      run (c: CaseContext) {
        const r = exporting(sample(c, s.root, n), `sample ${n}`)
        let residues = 0
        for (const el of list(r, 'items')) {
          const res = residueOf(el)
          if (res === undefined) continue
          residues++
          const bad = (res.unset ?? []).filter(p => /^\/[^/]+\/itemAttributes\/(height|base|colors3d)(\/|$)/.test(p))
          check(bad.length === 0, `sample ${n}: ${el.id as string}'s residue unsets ${show(bad)}`)
        }
        check(residues > 0, `sample ${n} has no item with a residue, so the check shows nothing`)
        c.count(residues)
      }
    })),
    {
      // Sample 15 (counterHeight 0.92, worktopColor #2f2f2f): two cabinets and the
      // sink, x -3 to -1; the cabinet at x 0.8 to 1.4, apart from them, the
      // dishwasher, hob and oven between; and the island, x -1.1 to 0.1, y -0.95 to
      // -0.05, 0.95 m tall with a white worktop of its own.
      id: 'sample/15/worktop-runs',
      run (c) {
        const r = exporting(sample(c, s.root, '15'), 'sample 15')
        sameWorktops('sample 15', list(r, 'worktops'), [
          { id: 'i-D2vlpLvrzk.worktop', outer: rectangle(-3, 1.9, -1, 2.5), top: 0.92, colour: '#2f2f2f' },
          { id: 'i-fGgH_IZzkq.worktop', outer: rectangle(0.8, 1.9, 1.4, 2.5), top: 0.92, colour: '#2f2f2f' },
          { id: 'i-cs6Sm-7z-M.worktop', outer: rectangle(-1.1, -0.95, 0.1, -0.05), top: 0.95, colour: '#ffffff' }
        ])
        // The units' heights in core exclude the slab.
        for (const [id, h] of [['i-D2vlpLvrzk', 0.89], ['i-mGziGgYzxs', 0.89], ['i-YhOaObBXP2', 0.89], ['i-fGgH_IZzkq', 0.89], ['i-cs6Sm-7z-M', 0.92]] as const) {
          check(coreOf(r, id).height === h, `sample 15: ${id}'s height ${show(coreOf(r, id).height)}, expected ${h}`)
        }
        c.count(3)
      }
    },
    {
      // Sample 29's two worktops: the six units of the L,
      // named by i-1UVTBatkkT, first of them in items, and the lone drawer unit; both
      // at the metric counter height (OFP's default top, so none written), in
      // slategrey.
      id: 'partial/29/worktops',
      run (c) {
        const ws = list(exporting(sample(c, s.root, '29'), 'sample 29'), 'worktops')
        check(show(ws.map(w => w.id)) === show(['i-1UVTBatkkT.worktop', 'i-ChW7vHl6Nu.worktop']), `sample 29's worktops: ${show(ws.map(w => w.id))}`)
        for (const w of ws) {
          check((w.elevation ?? 0.9) === 0.9 && w.thickness === undefined, `${w.id as string}: elevation ${show(w.elevation)}, thickness ${show(w.thickness)}`)
          sameJson(`${w.id as string}'s finish`, w.finish, { color: '#708090' })
        }
        // The L: along the south wall, x from 0.62121 (i-nrettIe8M5's west end) to
        // 4.0, y -3.8 to -3.2; up the east wall, x 3.4 to 4.0, to y -2.6. The
        // 1.5 mm and 1 mm overlaps and the 1.5 mm gap between the south units are
        // closed. Rounded to 0.1 mm.
        check(corners((ws[0].polygon as JsonObject).outer) === corners([[0.6212, -3.8], [4, -3.8], [4, -2.6], [3.4, -2.6], [3.4, -3.2], [0.6212, -3.2]]), `i-1UVTBatkkT.worktop: ${show(ws[0].polygon)}`)
        // The lone unit, turned a quarter: x 3.4 to 4.0, y -1.0255 to -0.6255.
        check(corners((ws[1].polygon as JsonObject).outer) === corners(rectangle(3.4, -1.0255, 4, -0.6255)), `i-ChW7vHl6Nu.worktop: ${show(ws[1].polygon)}`)
        c.count(ws.length)
      }
    },
    {
      // Two units 0.004 m apart are one run: one worktop over both, the gap closed.
      id: 'tolerance/worktop-run/inside',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/worktop-run-0004.json`), 'worktop-run-0004')
        sameWorktops('worktop-run-0004', list(r, 'worktops'), [{ id: 'i-Wr4Unit001.worktop', outer: rectangle(-0.3, -0.3, 0.904, 0.3), colour: '#708090' }])
        c.count(1)
      }
    },
    {
      // Two units 0.01 m apart are two runs.
      id: 'tolerance/worktop-run/outside',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/worktop-run-001.json`), 'worktop-run-001')
        sameWorktops('worktop-run-001', list(r, 'worktops'), [
          { id: 'i-Wr1Unit001.worktop', outer: rectangle(-0.3, -0.3, 0.3, 0.3), colour: '#708090' },
          { id: 'i-Wr1Unit002.worktop', outer: rectangle(0.31, -0.3, 0.91, 0.3), colour: '#708090' }
        ])
        c.count(2)
      }
    },
    {
      // Each side of the run tolerance, 0.005 m: gaps of 0.00499 and 0.00501 m;
      // overlaps of 0.0015 m (sample 29's) and 0.00501 m; and units that meet only
      // at a corner, which make no outline OFP can hold, so are two runs. Each
      // round-trips exactly.
      id: 'tolerance/worktop-run/boundary',
      run (c) {
        const runs = (b: JsonObject, what: string): string[] => list(roundTrips(drawing([cabinet('i-WbUnit0001', 0), b]), what), 'worktops').map(w => w.id as string)
        const one = ['i-WbUnit0001.worktop']
        const two = ['i-WbUnit0001.worktop', 'i-WbUnit0002.worktop']
        check(show(runs(cabinet('i-WbUnit0002', 0.60499), 'a gap of 0.00499 m')) === show(one), 'a gap of 0.00499 m is not one run')
        check(show(runs(cabinet('i-WbUnit0002', 0.60501), 'a gap of 0.00501 m')) === show(two), 'a gap of 0.00501 m is one run')
        check(show(runs(cabinet('i-WbUnit0002', 0.5985), 'an overlap of 0.0015 m')) === show(one), 'an overlap of 0.0015 m is not one run')
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0.6), 'a corner')) === show(two), 'units meeting at a corner are one run')
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0.59499), 'a corner overlapping 0.00501 m')) === show(one), 'units alongside for 0.00501 m are two runs')
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0.59501), 'a corner overlapping 0.00499 m')) === show(two), 'units alongside for 0.00499 m are one run')
        // Units of different heights, or different worktop colours, are two runs.
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0, { height: 0.95 }), 'another height')) === show(two), 'units of different heights are one run')
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0, { colors3d: { worktop: '#ffffff' } }), 'another colour')) === show(two), 'units of different worktop colours are one run')
        // The same colour named another way is one run.
        check(show(runs(cabinet('i-WbUnit0002', 0.6, 0, { colors3d: { worktop: 'SlateGray' } }), 'slategrey by another name')) === show(one), 'SlateGray and the default slategrey are two runs')
        // A third unit beside the first, x 0.3 to 0.9, makes a run of two with it; a
        // unit at the first's corner, or beside it at another height, stays apart,
        // and the run of two still has one worktop over both.
        for (const [what, other] of [['at a corner', cabinet('i-WbUnit0002', -0.6, 0.6)], ['at a corner, alongside for 0.003 m', cabinet('i-WbUnit0002', -0.597, 0.6)], ['at another height', cabinet('i-WbUnit0002', -0.6, 0, { height: 0.95 })]] as const) {
          const r = roundTrips(drawing([cabinet('i-WbUnit0001', 0), other, cabinet('i-WbUnit0003', 0.6)]), `a unit ${what}`)
          const ws = list(r, 'worktops')
          check(show(ws.map(w => w.id)) === show(['i-WbUnit0001.worktop', 'i-WbUnit0002.worktop']), `a unit ${what}: worktops ${show(ws.map(w => w.id))}`)
          check(corners((ws[0].polygon as JsonObject).outer) === corners(rectangle(-0.3, -0.3, 0.9, 0.3)), `a unit ${what}: the run of two ${show(ws[0].polygon)}`)
        }
        c.count(12)
      }
    },
    {
      // Two units on one footprint with different worktop colours are two runs, but
      // either run's outline lies over both units, so the import would absorb the
      // first worktop into both and leave the second over none. Neither is written:
      // each unit keeps its colour through its residue, and the drawing comes back
      // exactly. A third unit beside them, in a run of its own, keeps its worktop.
      id: 'worktops/only-what-comes-back',
      run (c) {
        const r = roundTrips(drawing([
          cabinet('i-OwUnit0001', 0, 0, { colors3d: { worktop: '#ff0000' } }),
          cabinet('i-OwUnit0002', 0, 0, { colors3d: { worktop: '#0000ff' } }),
          cabinet('i-OwUnit0003', 2, 0)
        ]), 'two units on one footprint')
        sameWorktops('two units on one footprint', list(r, 'worktops'), [{ id: 'i-OwUnit0003.worktop', outer: rectangle(1.7, -0.3, 2.3, 0.3), colour: '#708090' }])
        c.count(1)
      }
    },
    {
      // Another tool's worktop over two units 0.87 m tall: OFP's top 0.9 m and
      // thickness 0.03 m put its underside on them. 0.00009 m higher it still rests
      // on them, within the 0.0001 m tolerance, and is absorbed.
      id: 'tolerance/worktop-elevation/inside',
      run (c) {
        check(absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo()] }), 'a worktop at the default top'), 'a worktop at the default top was not absorbed')
        check(absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.90009 })] }), 'a worktop 0.00009 m high'), 'a worktop 0.00009 m high was not absorbed')
        check(absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.89991 })] }), 'a worktop 0.00009 m low'), 'a worktop 0.00009 m low was not absorbed')
        c.count(3)
      }
    },
    {
      // 0.00011 m off, it does not rest on them, and is not absorbed.
      id: 'tolerance/worktop-elevation/outside',
      run (c) {
        check(!absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.90011 })] }), 'a worktop 0.00011 m high'), 'a worktop 0.00011 m high was absorbed')
        check(!absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.89989 })] }), 'a worktop 0.00011 m low'), 'a worktop 0.00011 m low was absorbed')
        c.count(2)
      }
    },
    {
      // A worktop's elevation is its top surface and its underside is elevation
      // less thickness, in OFP. A 0.04 m worktop on 0.87 m units has its top at
      // 0.91 m: it rests on them. The same worktop with its top at 0.9 m would sink
      // 0.01 m into them: it does not. Units raised 0.1 m off the floor take a
      // worktop 0.1 m higher.
      id: 'worktops/rests-on-units',
      run (c) {
        check(absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.91, thickness: 0.04 })] }), 'a 0.04 m worktop at 0.91 m'), 'a 0.04 m worktop resting on the units was not absorbed')
        check(!absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ elevation: 0.9, thickness: 0.04 })] }), 'a 0.04 m worktop at 0.9 m'), 'a 0.04 m worktop sunk into the units was absorbed')
        check(absorbed(ofpFile({ items: twoUnits({ elevation: 0.1 }), worktops: [overTwo({ elevation: 1 })] }), 'units raised 0.1 m'), 'a worktop on raised units was not absorbed')
        check(!absorbed(ofpFile({ items: twoUnits({ elevation: 0.1 }), worktops: [overTwo()] }), 'units raised 0.1 m, the worktop at 0.9 m'), 'a worktop inside raised units was absorbed')
        // An outline 0.004 m wider is the units'; 0.006 m wider is not.
        check(absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ polygon: { outer: rectangle(-0.604, -0.3, 0.6, 0.3) } })] }), 'an outline 0.004 m wider'), 'an outline 0.004 m wider was not absorbed')
        check(!absorbed(ofpFile({ items: twoUnits(), worktops: [overTwo({ polygon: { outer: rectangle(-0.606, -0.3, 0.6, 0.3) } })] }), 'an outline 0.006 m wider'), 'an outline 0.006 m wider was absorbed')
        // Over one of two touching units: the units under it are its run, as when
        // two touching units have worktops of different colours. That unit takes
        // its colour; the other none.
        const one = importing(ofpFile({ items: twoUnits(), worktops: [overTwo({ polygon: { outer: rectangle(-0.6, -0.3, 0, 0.3) } })] }), 'a worktop over one of two touching units')
        const colourOf = (id: string): Json | undefined => ((rebuilt(one.simpledraw, id).itemAttributes as JsonObject).colors3d as JsonObject | undefined)?.worktop
        check(colourOf('i-OfUnit0001') === '#123456' && colourOf('i-OfUnit0002') === undefined && one.notes.notConverted.length === 0 && unmatched(one).length === 0, `a worktop over one of two touching units: ${show(itemsOf(one.simpledraw))}, ${show(one.notes.notConverted)}`)
        // In the drawing's default worktop colour, the units take none.
        const back = importing(ofpFile({ items: twoUnits(), worktops: [overTwo({ finish: { color: '#708090' } })] }), 'a slategrey worktop')
        check(back.notes.notConverted.length === 0 && unmatched(back).length === 0, `a slategrey worktop: not converted ${show(back.notes.notConverted)}`)
        check(((rebuilt(back.simpledraw, 'i-OfUnit0001').itemAttributes as JsonObject).colors3d === undefined), `a slategrey worktop: ${show(rebuilt(back.simpledraw, 'i-OfUnit0001'))}`)
        // In a drawing in feet, a unit with no height in core stands at the imperial
        // counter height, 36 in (0.9144 m), less the 0.03 m slab: 0.8844 m. A worktop
        // with its top at 0.9144 m rests on two such units; one at OFP's default 0.9
        // m (its underside at 0.87 m) does not.
        const feet = clone(exporting(drawing([cabinet('i-ImUnit0001', 0), cabinet('i-ImUnit0002', 0.6)], { units: 'ft' }), 'two units in feet').ofp)
        for (const o of feet.items as JsonObject[]) delete o.height
        const ws = (feet.worktops ?? []) as JsonObject[]
        if (ws.length !== 1) fail(`two units in feet: worktops ${show(ws)}`)
        ws[0].elevation = 0.9144
        const notConvertedIn = (doc: JsonObject, what: string): string[] => unmatched(importing(doc, what))
        check(notConvertedIn(feet, 'units in feet with no height, a worktop at 0.9144 m').length === 0, 'units in feet with no height: a worktop at 0.9144 m was not absorbed')
        delete ws[0].elevation
        check(show(notConvertedIn(feet, 'units in feet with no height, a worktop at the default top')) === show([ws[0].id]), 'units in feet with no height: a worktop at the default top was absorbed')
        c.count(10)
      }
    },
    {
      // Another tool recolouring sample 15's first run's worktop: each unit of that
      // run takes the new colour. The first unit's residue (its drawer front) reads
      // the worktop, so it is not applied, and the unit is listed as changed; the
      // other two had no residue. Everything else comes back exactly.
      id: 'worktops/recolour',
      run (c) {
        const text = sample(c, s.root, '15')
        const doc = clone(exporting(text, 'sample 15').ofp)
        const w = ((doc.worktops ?? []) as JsonObject[]).find(x => x.id === 'i-D2vlpLvrzk.worktop')
        if (w === undefined) fail('sample 15 has no worktop i-D2vlpLvrzk.worktop')
        w.finish = { color: '#445566' }
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const want = JSON.parse(text) as JsonObject
        for (const id of ['i-D2vlpLvrzk', 'i-mGziGgYzxs', 'i-YhOaObBXP2']) {
          const u = itemsOf(want).find(x => x.id === id)!
          const a = u.itemAttributes as JsonObject
          a.colors3d = { worktop: '#445566' }
          if (id === 'i-D2vlpLvrzk') a.unitType = 'hinged door'
        }
        if (canonicalJson(back.simpledraw) !== canonicalJson(want)) fail(`sample 15 with a worktop recoloured: differs at ${show(firstDifference(back.simpledraw, want))}`)
        check(show(back.notes.changed) === show(['i-D2vlpLvrzk']), `changed: ${show(back.notes.changed)}`)
        c.count(1)
      }
    },
    {
      // Units placed by hand drift: four cabinets in a row, each 0.002 m further
      // forward than the last, and five, each 0.0015 m (sample 29's scale). Each
      // pair meets, so each row is one run and gets one worktop, and comes back
      // exactly. Another tool's worktop drawn as the exact union of the units, its
      // steps included, is that run's: each unit takes its colour.
      id: 'worktops/drift',
      run (c) {
        for (const [step, n] of [[0.002, 4], [0.0015, 5]] as const) {
          const what = `${n} units drifting ${step} m`
          const units = Array.from({ length: n }, (_, k) => cabinet(`i-DfUnit000${k + 1}`, k * 0.6, k * step))
          const ws = list(roundTrips(drawing(units), what), 'worktops')
          check(show(ws.map(w => w.id)) === show(['i-DfUnit0001.worktop']), `${what}: worktops ${show(ws.map(w => w.id))}`)
          // The union: along the front, each unit's front edge in turn; back along
          // the rear, each unit's rear edge.
          const outer: number[][] = []
          for (let k = 0; k < n; k++) outer.push([k * 0.6 - 0.3, k * step - 0.3], [k * 0.6 + 0.3, k * step - 0.3])
          for (let k = n - 1; k >= 0; k--) outer.push([k * 0.6 + 0.3, k * step + 0.3], [k * 0.6 - 0.3, k * step + 0.3])
          const back = importing(ofpFile({
            items: units.map(u => ({ id: u.id, type: 'kitchenCabinet', position: [u.x, u.y], width: 0.6, depth: 0.6, height: 0.87 })),
            worktops: [{ id: 'worktop-1', polygon: { outer }, finish: { color: '#123456' } }]
          }), `${what}, another tool's worktop`)
          const colours = units.map(u => ((rebuilt(back.simpledraw, u.id as string).itemAttributes as JsonObject).colors3d as JsonObject | undefined)?.worktop)
          check(colours.every(x => x === '#123456') && back.notes.notConverted.length === 0 && unmatched(back).length === 0, `${what}, another tool's worktop: colours ${show(colours)}, not converted ${show(back.notes.notConverted)}`)
        }
        // A unit 0.004 m proud of its neighbours on two sides: A x 0 to 0.6, y 0 to
        // 0.6; B beside it, x 0.6 to 1.204, y 0.004 to 0.604; and C in front of both,
        // x 0 to 1.2, y -0.6 to 0. One run, one worktop, B's outer corner inside it:
        // x 0 to 1.204, y -0.6 to 0.604.
        const proud = roundTrips(drawing([
          cabinet('i-DfUnitA001', 0.3, 0.3),
          item('i-DfUnitB001', 'kitchenCabinet', 0.902, 0.304, 0.604, 0.6, { unitType: 'hinged door', doors: 1 }),
          item('i-DfUnitC001', 'kitchenCabinet', 0.6, -0.3, 1.2, 0.6, { unitType: 'hinged door', doors: 1 })
        ]), 'a unit proud on two sides')
        sameWorktops('a unit proud on two sides', list(proud, 'worktops'), [{ id: 'i-DfUnitA001.worktop', outer: rectangle(0, -0.6, 1.204, 0.604), colour: '#708090' }])
        // A 0.0015 m gap at a joint with another edge 0.0036 m short of it: A x 0 to
        // 0.6, y 0 to 0.6; B x 0.6015 to 1.2015 beside it; C behind A, x 0 to 0.5964,
        // y 0.6 to 1.2. The joint's two edges stay together and close; C's edge is
        // left as a 0.0036 m step. One worktop, an L: x 0 to 1.2015 along the front,
        // C's 0.5964 at the back.
        const step = roundTrips(drawing([
          cabinet('i-DfUnitA002', 0.3, 0.3),
          cabinet('i-DfUnitB002', 0.9015, 0.3),
          item('i-DfUnitC002', 'kitchenCabinet', 0.2982, 0.9, 0.5964, 0.6, { unitType: 'hinged door', doors: 1 })
        ]), 'a joint beside a step')
        sameWorktops('a joint beside a step', list(step, 'worktops'), [{ id: 'i-DfUnitA002.worktop', outer: [[0, 0], [1.2015, 0], [1.2015, 0.6], [0.5964, 0.6], [0.5964, 1.2], [0, 1.2]], colour: '#708090' }])
        c.count(4)
      }
    },
    {
      // A cabinet at (2, 1), and beside it a sink unit 0.8 m wide (x 2.3 to 3.1)
      // turned 0.00057° (1e-5 radians) either way, which OFP holds as rotation
      // 359.999 or 0.001, 0.001° from the cabinet's 0: one frame, one worktop over
      // both, x 1.7 to 3.1, y 0.7 to 1.3.
      id: 'tolerance/worktop-frame/inside',
      run (c) {
        for (const [angle, rotation] of [[1e-5, 359.999], [-1e-5, 0.001]] as const) {
          const r = roundTrips(drawing([cabinet('i-WfUnit0001', 2, 1), item('i-WfSink0002', 'kitchenSink', 2.7, 1, 0.8, 0.6, { doors: 2 }, { angle })]), `units ${rotation}° apart`)
          check(coreOf(r, 'i-WfSink0002').rotation === rotation, `the sink unit: ${show(coreOf(r, 'i-WfSink0002'))}`)
          sameWorktops(`units at 0 and ${rotation}`, list(r, 'worktops'), [{ id: 'i-WfUnit0001.worktop', outer: rectangle(1.7, 0.7, 3.1, 1.3), colour: '#708090' }])
        }
        // Three units at rotations 0.001, 0 and 359.999: the outer two are 0.002°
        // apart, but each is within 0.001° of the middle one, so they are one run
        // whichever comes first, and get one worktop, x 1.3 to 3.1, y 0.7 to 1.3.
        const three = [
          item('i-WfUnit0003', 'kitchenCabinet', 1.5, 1, 0.4, 0.6, { unitType: 'hinged door', doors: 1 }, { angle: -1e-5 }),
          cabinet('i-WfUnit0001', 2, 1),
          item('i-WfSink0002', 'kitchenSink', 2.7, 1, 0.8, 0.6, { doors: 2 }, { angle: 1e-5 })
        ]
        for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
          const units = order.map(k => three[k])
          const what = `units at 0.001, 0 and 359.999 in the order ${show(units.map(u => u.id))}`
          const r = roundTrips(drawing(units), what)
          sameWorktops(what, list(r, 'worktops'), [{ id: `${units[0].id as string}.worktop`, outer: rectangle(1.3, 0.7, 3.1, 1.3), colour: '#708090' }])
        }
        c.count(8)
      }
    },
    {
      // Turned 0.002° (3.5e-5 radians, rotation 359.998 or 0.002): two frames, two
      // worktops.
      id: 'tolerance/worktop-frame/outside',
      run (c) {
        for (const [angle, rotation] of [[3.5e-5, 359.998], [-3.5e-5, 0.002]] as const) {
          const r = roundTrips(drawing([cabinet('i-WfUnit0001', 2, 1), item('i-WfSink0002', 'kitchenSink', 2.7, 1, 0.8, 0.6, { doors: 2 }, { angle })]), `units ${rotation}° apart`)
          check(coreOf(r, 'i-WfSink0002').rotation === rotation, `the sink unit: ${show(coreOf(r, 'i-WfSink0002'))}`)
          check(show(list(r, 'worktops').map(w => w.id)) === show(['i-WfUnit0001.worktop', 'i-WfSink0002.worktop']), `units at 0 and ${rotation}: worktops ${show(list(r, 'worktops').map(w => w.id))}`)
        }
        c.count(2)
      }
    },
    {
      // Tops within 0.0001 m are one top, as the import reads a worktop resting on
      // its units: a unit 0.90009 m tall beside one 0.9 m tall is one run, and a
      // unit storing a base of 0.2 m, which a kitchen unit does not read, likewise.
      // The worktop takes the first unit's top, OFP's default.
      id: 'tolerance/worktop-top/inside',
      run (c) {
        for (const [what, attrs] of [['0.90009 m tall', { height: 0.90009 }], ['storing base 0.2 m', { base: 0.2 }]] as const) {
          const ws = list(roundTrips(drawing([cabinet('i-WtUnit0001', 0), cabinet('i-WtUnit0002', 0.6, 0, attrs)]), `a unit ${what}`), 'worktops')
          check(show(ws.map(w => [w.id, w.elevation])) === show([['i-WtUnit0001.worktop', undefined]]), `a unit ${what}: worktops ${show(ws)}`)
        }
        // A unit elsewhere in the drawing does not decide it: with a third unit 0.89995
        // m tall at (8, 8), touching neither, the two still share one worktop, and the
        // third has its own.
        const far = list(roundTrips(drawing([cabinet('i-WtUnit0001', 0), cabinet('i-WtUnit0002', 0.6, 0, { height: 0.90008 }), cabinet('i-WtUnit0003', 8, 8, { height: 0.89995 })]), 'a unit elsewhere'), 'worktops')
        check(show(far.map(w => [w.id, w.elevation])) === show([['i-WtUnit0001.worktop', undefined], ['i-WtUnit0003.worktop', 0.89995]]), `a unit elsewhere: worktops ${show(far)}`)
        c.count(3)
      }
    },
    {
      // 0.00011 m apart, they are two runs.
      id: 'tolerance/worktop-top/outside',
      run (c) {
        const ws = list(roundTrips(drawing([cabinet('i-WtUnit0001', 0), cabinet('i-WtUnit0002', 0.6, 0, { height: 0.90011 })]), 'a unit 0.90011 m tall'), 'worktops')
        check(show(ws.map(w => [w.id, w.elevation])) === show([['i-WtUnit0001.worktop', undefined], ['i-WtUnit0002.worktop', 0.90011]]), `a unit 0.90011 m tall: worktops ${show(ws)}`)
        // Three in a row at 0.9, 0.90006 and 0.90016: each within 0.0001 m of the next,
        // but 0.00016 m from end to end, so not one top. They part at the wider step:
        // the first two share a worktop at 0.9, the third has one at 0.90016.
        const chain = list(roundTrips(drawing([cabinet('i-WtUnit0001', 0), cabinet('i-WtUnit0002', 0.6, 0, { height: 0.90006 }), cabinet('i-WtUnit0003', 1.2, 0, { height: 0.90016 })]), 'tops 0.9, 0.90006 and 0.90016'), 'worktops')
        check(show(chain.map(w => [w.id, w.elevation])) === show([['i-WtUnit0001.worktop', undefined], ['i-WtUnit0003.worktop', 0.90016]]), `tops 0.9, 0.90006 and 0.90016: worktops ${show(chain)}`)
        c.count(2)
      }
    },
    {
      // A kitchen unit 1000 m wide, and one 1e7 m wide: the load accepts any width
      // above 0. Each converts both ways in under a second, with one worktop over
      // it, and so does another tool's worktop over such a unit.
      id: 'worktops/large-unit',
      run (c) {
        for (const w of [1000, 1e7]) {
          let t = performance.now()
          const r = roundTrips(drawing([item('i-LgUnit0001', 'kitchenCabinet', 0, 0, w, 0.6, { unitType: 'hinged door', doors: 1 })]), `a unit ${w} m wide`)
          let ms = performance.now() - t
          if (ms > 1000) fail(`a unit ${w} m wide took ${Math.round(ms)} ms to convert both ways`)
          sameWorktops(`a unit ${w} m wide`, list(r, 'worktops'), [{ id: 'i-LgUnit0001.worktop', outer: rectangle(-w / 2, -0.3, w / 2, 0.3), colour: '#708090' }])
          t = performance.now()
          const back = importing(ofpFile({
            items: [{ id: 'i-OfUnit0001', type: 'kitchenCabinet', position: [0, 0], width: w, depth: 0.6, height: 0.87 }],
            worktops: [{ id: 'worktop-1', polygon: { outer: rectangle(-w / 2, -0.3, w / 2, 0.3) }, finish: { color: '#123456' } }]
          }), `another tool's unit ${w} m wide`)
          ms = performance.now() - t
          if (ms > 1000) fail(`another tool's unit ${w} m wide took ${Math.round(ms)} ms to import`)
          const colour = ((rebuilt(back.simpledraw, 'i-OfUnit0001').itemAttributes as JsonObject).colors3d as JsonObject | undefined)?.worktop
          check(colour === '#123456' && back.notes.notConverted.length === 0 && unmatched(back).length === 0, `another tool's unit ${w} m wide: colour ${show(colour)}, not converted ${show(back.notes.notConverted)}`)
        }
        c.count(2)
      }
    },
    {
      // A unit's fingerprint reads the worktop that rests on it. Cabinet B stands
      // inside cabinet A's footprint, taller, so each has a worktop and A's outline
      // also lies over B. Another tool recolouring B's worktop: B takes the new
      // colour, its residue (a red worktop, gold handles) is not applied, and it is
      // listed as changed; A comes back exactly.
      id: 'worktops/fingerprint-rests-on',
      run (c) {
        const sd = drawing([
          item('i-FpUnitA001', 'kitchenCabinet', 0, 0, 1.2, 0.6, { unitType: 'hinged door', doors: 1 }),
          cabinet('i-FpUnitB001', 0, 0, { height: 0.95, colors3d: { worktop: 'red', handles: 'gold' } })
        ])
        const doc = clone(exporting(sd, 'a unit inside another').ofp)
        const w = ((doc.worktops ?? []) as JsonObject[]).find(x => x.id === 'i-FpUnitB001.worktop')
        if (w === undefined) fail(`a unit inside another: no worktop i-FpUnitB001.worktop in ${show(doc.worktops)}`)
        w.finish = { color: '#0000ff' }
        const back = importing(doc, 'a unit inside another, recoloured')
        sameJson('unit A', rebuilt(back.simpledraw, 'i-FpUnitA001'), itemsOf(sd)[0])
        sameJson('unit B', rebuilt(back.simpledraw, 'i-FpUnitB001').itemAttributes, { unitType: 'hinged door', doors: 1, height: 0.95, colors3d: { worktop: '#0000ff' } })
        check(show(back.notes.changed) === show(['i-FpUnitB001']), `changed: ${show(back.notes.changed)}`)
        // A second worktop another tool lays over a unit, after its own: the unit's
        // own is the one absorbed, so its residue (gold handles) still applies, and
        // the second matches no run.
        const doc2 = clone(exporting(drawing([cabinet('i-FpUnitC001', 0, 0, { colors3d: { handles: 'gold' } })]), 'a unit with gold handles').ofp)
        ;(doc2.worktops as JsonObject[]).push({ id: 'worktop-2', polygon: { outer: rectangle(-0.3, -0.3, 0.3, 0.3) }, finish: { color: '#654321' } })
        const back2 = importing(doc2, 'a second worktop over a unit')
        sameJson('the unit under two worktops', rebuilt(back2.simpledraw, 'i-FpUnitC001').itemAttributes, { unitType: 'hinged door', doors: 1, colors3d: { handles: 'gold' } })
        check(back2.notes.changed.length === 0, `a second worktop over a unit: changed ${show(back2.notes.changed)}`)
        check(back2.notes.notConverted.length === 0 && show(unmatched(back2)) === show(['worktop-2']), `a second worktop over a unit: not converted ${show(back2.notes.notConverted)}, unmatched ${show(unmatched(back2))}`)
        c.count(2)
      }
    },
    {
      // A ring of eight units round a 0.6 m square: one worktop, its hole kept.
      // Another tool's worktop over the ring is that run's only with the hole: a
      // solid one is not converted. One with a hole cut over a single unit is not
      // that unit's. Two worktops over one run: the first is absorbed, the second
      // not converted. And a run that touches itself at a corner (units round three
      // sides of a square and one more, whose corner meets the first's) makes no
      // outline OFP can hold: each unit gets a worktop of its own.
      id: 'worktops/outline-shapes',
      run (c) {
        const cells = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1]]
        const ring = cells.map(([i, j], k) => cabinet(`i-RgUnit000${k + 1}`, i * 0.6, j * 0.6))
        const ws = list(roundTrips(drawing(ring), 'a ring of units'), 'worktops')
        check(show(ws.map(w => w.id)) === show(['i-RgUnit0001.worktop']), `a ring of units: worktops ${show(ws.map(w => w.id))}`)
        const p = ws[0].polygon as JsonObject
        check(corners(p.outer) === corners(rectangle(-0.3, -0.3, 1.5, 1.5)), `a ring of units: outline ${show(p.outer)}`)
        check(Array.isArray(p.holes) && p.holes.length === 1 && corners(p.holes[0]) === corners(rectangle(0.3, 0.3, 0.9, 0.9)), `a ring of units: holes ${show(p.holes)}`)
        const units = (cs: number[][]): JsonObject[] => cs.map(([i, j], k) => ({ id: `i-RgUnit000${k + 1}`, type: 'kitchenCabinet', position: [i * 0.6, j * 0.6], width: 0.6, depth: 0.6, height: 0.87 }))
        const notConverted = (doc: JsonObject, what: string): string[] => unmatched(importing(doc, what))
        check(show(notConverted(ofpFile({ items: units(cells), worktops: [{ id: 'worktop-1', polygon: { outer: rectangle(-0.3, -0.3, 1.5, 1.5), holes: [rectangle(0.3, 0.3, 0.9, 0.9).reverse()] } }] }), 'a ring worktop')) === show([]), 'a ring worktop over the ring was not converted')
        check(show(notConverted(ofpFile({ items: units(cells), worktops: [{ id: 'worktop-1', polygon: { outer: rectangle(-0.3, -0.3, 1.5, 1.5) } }] }), 'a solid worktop')) === show(['worktop-1']), 'a solid worktop over the ring was converted')
        check(show(notConverted(ofpFile({ items: units([[0, 0]]), worktops: [{ id: 'worktop-1', polygon: { outer: rectangle(-0.3, -0.3, 0.3, 0.3), holes: [rectangle(-0.1, -0.1, 0.1, 0.1).reverse()] } }] }), 'a holed worktop')) === show(['worktop-1']), 'a worktop with a hole over one unit was converted')
        check(show(notConverted(ofpFile({ items: twoUnits(), worktops: [overTwo(), overTwo({ id: 'worktop-2', finish: { color: '#654321' } })] }), 'two worktops')) === show(['worktop-2']), 'of two worktops over one run, the second was converted')
        const touching = [[0, 0], [0, -1], [1, -1], [2, -1], [2, 0], [2, 1], [1, 1]].map(([i, j], k) => cabinet(`i-TcUnit000${k + 1}`, i * 0.6, j * 0.6))
        const tw = list(roundTrips(drawing(touching), 'a run touching itself'), 'worktops')
        check(show(tw.map(w => w.id)) === show(touching.map(u => `${u.id as string}.worktop`)), `a run touching itself: worktops ${show(tw.map(w => w.id))}`)
        c.count(6)
      }
    },
    {
      // The colour slots a type is known to have in full: a bed's are `frame` and
      // `mattress`, a coffee table's `surface`. A key outside them is drawn by nothing
      // and not listed; one inside them, other than the primary, is 3D detail. The
      // carcass types' lists are not known in full, so their other keys still are.
      id: 'items/slot-lists',
      run (c) {
        const listed = (type: string, colors3d: JsonObject): boolean =>
          kept(exporting(drawing([item('i-SlItem0001', type, 0, 0, 1, 1, { colors3d })]), `a ${type} with ${show(colors3d)}`), 'with 3D detail').length > 0
        const cases: [string, string, JsonObject, boolean][] = [
          ['a bed with a mattress colour', 'bed', { mattress: '#112233' }, true],
          ['a bed with a frame colour only', 'bed', { frame: '#654321' }, false],
          ['a bed with a carcass color', 'bed', { carcass: '#ff0000' }, false],
          ['a bed with a surface colour', 'bed', { surface: '#ff0000' }, false],
          ['a coffee table with a surface colour only', 'coffeeTable', { surface: '#ff0000' }, false],
          ['a coffee table with a carcass color', 'coffeeTable', { carcass: '#ff0000' }, false],
          ['a coffee table with a frame colour', 'coffeeTable', { frame: '#ff0000' }, false],
          ['a side table with a frame colour', 'sideTable', { frame: '#ff0000' }, true],
          ['a side table with a carcass color only', 'sideTable', { carcass: '#ff0000' }, false]
        ]
        for (const [what, type, colors3d, want] of cases) check(listed(type, colors3d) === want, `${what}: ${want ? 'not listed' : 'listed'} under 3D detail`)
        c.count(cases.length)
      }
    },
    {
      // A kitchen unit no worktop is written over is listed under 3D detail:
      // SimpleDraw draws a worktop slab on it, and core has none. A unit is drawn at
      // least 0.332 m tall, so one storing 0.03 m (the slab alone), or under a
      // 0.02 m counter height, is drawn 0.332 m tall with its worktop, and is not
      // listed; two units on one footprint in different colours get none
      // (worktops/only-what-comes-back). A unit with a worktop, whose colour is
      // spelt as a CSS name, is not listed.
      id: 'worktops/units-with-none',
      run (c) {
        const low = roundTrips(drawing([cabinet('i-NwUnit0001', 0, 0, { height: 0.03 })]), 'a unit 0.03 m tall')
        check(coreOf(low, 'i-NwUnit0001').height === 0.302, `a unit 0.03 m tall: ${show(coreOf(low, 'i-NwUnit0001'))}`)
        check(show(list(low, 'worktops').map(w => [w.id, w.elevation])) === show([['i-NwUnit0001.worktop', 0.332]]), `a unit 0.03 m tall: worktops ${show(list(low, 'worktops'))}`)
        check(kept(low, 'with 3D detail').length === 0 && kept(low, 'other SimpleDraw-only detail').length === 0, `a unit 0.03 m tall: ${show(low.report.sections[1].lines)}`)
        // The same unit at the end of a run of two: its top is not theirs, so it has
        // a worktop of its own.
        const beside = roundTrips(drawing([cabinet('i-NwUnit0002', 0), cabinet('i-NwUnit0003', 0.6), cabinet('i-NwUnit0001', 1.2, 0, { height: 0.03 })]), 'a unit 0.03 m tall beside a run')
        check(show(list(beside, 'worktops').map(w => w.id)) === show(['i-NwUnit0002.worktop', 'i-NwUnit0001.worktop']), `a unit 0.03 m tall beside a run: worktops ${show(list(beside, 'worktops'))}`)
        check(kept(beside, 'with 3D detail').length === 0, `a unit 0.03 m tall beside a run: ${show(beside.report.sections[1].lines)}`)
        // A unit with no height of its own in a drawing whose counter height is
        // 0.02 m is drawn 0.332 m tall too.
        const lower = roundTrips(drawing([cabinet('i-NwUnit0001', 0)], { drawingStyle3d: { counterHeight: 0.02 } }), 'a unit under a 0.02 m counter')
        check(coreOf(lower, 'i-NwUnit0001').height === 0.302 && show(list(lower, 'worktops').map(w => w.elevation)) === show([0.332]), `a unit under a 0.02 m counter: ${show(coreOf(lower, 'i-NwUnit0001'))}, worktops ${show(list(lower, 'worktops'))}`)
        // A kitchen unit never reads a stored `base`: it stands on the floor with its
        // worktop at its height (here the 0.9 m counter height, OFP's default top),
        // and the base is not listed. A negative height is drawn at the least.
        for (const [what, it, height, top] of [
          ['a unit storing base 0.5', cabinet('i-NwUnit0001', 0, 0, { base: 0.5 }), 0.87, undefined],
          ['a unit storing base -5', cabinet('i-NwUnit0001', 0, 0, { base: -5 }), 0.87, undefined],
          ['a sink unit storing base 0.3', item('i-NwUnit0001', 'kitchenSink', 0, 0, 0.8, 0.6, { doors: 2, base: 0.3 }), 0.87, undefined],
          ['a unit -1 m tall', cabinet('i-NwUnit0001', 0, 0, { height: -1 }), 0.302, 0.332],
          ['a unit 0.332 m tall', cabinet('i-NwUnit0001', 0, 0, { height: 0.332 }), 0.302, 0.332],
          // The sink unit's least is 0.58 m, its worktop included.
          ['a sink unit 0.2 m tall', item('i-NwUnit0001', 'kitchenSink', 0, 0, 0.8, 0.6, { doors: 2, height: 0.2 }), 0.55, 0.58],
          ['a sink unit 0.332 m tall', item('i-NwUnit0001', 'kitchenSink', 0, 0, 0.8, 0.6, { doors: 2, height: 0.332 }), 0.55, 0.58],
          ['a sink unit 0.58 m tall', item('i-NwUnit0001', 'kitchenSink', 0, 0, 0.8, 0.6, { doors: 2, height: 0.58 }), 0.55, 0.58],
          ['a sink unit 0.6 m tall', item('i-NwUnit0001', 'kitchenSink', 0, 0, 0.8, 0.6, { doors: 2, height: 0.6 }), 0.57, 0.6]
        ] as const) {
          const r = roundTrips(drawing([it]), what)
          const o = coreOf(r, 'i-NwUnit0001')
          check(o.height === height && o.elevation === undefined, `${what}: ${show(o)}`)
          check(show(list(r, 'worktops').map(w => [w.id, w.elevation])) === show([['i-NwUnit0001.worktop', top]]), `${what}: worktops ${show(list(r, 'worktops'))}`)
          const others = r.report.sections[1].lines.filter(l => !l.text.includes('with door or drawer fronts'))
          check(others.length === 0, `${what}: ${show(r.report.sections[1].lines)}`)
        }
        const two = roundTrips(drawing([
          cabinet('i-NwUnit0001', 0, 0, { colors3d: { worktop: '#ff0000' } }),
          cabinet('i-NwUnit0002', 0, 0, { colors3d: { worktop: '#0000ff' } })
        ]), 'two units on one footprint')
        check(show(kept(two, 'with 3D detail')) === show(['i-NwUnit0001', 'i-NwUnit0002']), `two units on one footprint: ${show(two.report.sections[1].lines)}`)
        check(kept(two, 'other SimpleDraw-only detail').length === 0, `two units on one footprint: ${show(two.report.sections[1].lines)}`)
        const red = roundTrips(drawing([cabinet('i-NwUnit0001', 0, 0, { colors3d: { worktop: 'red' } })]), 'a unit with a red worktop')
        check(list(red, 'worktops').length === 1, `a unit with a red worktop: worktops ${show(list(red, 'worktops'))}`)
        check(kept(red, 'with 3D detail').length === 0 && kept(red, 'other SimpleDraw-only detail').length === 0, `a unit with a red worktop: ${show(red.report.sections[1].lines)}`)
        // The declaration itself: a worktop colour left in a unit's residue names
        // 3D detail when core has no worktop over the unit, and is not listed (in
        // core elsewhere) when it has one.
        const unit = cabinet('i-NwUnit0001', 0, 0, { colors3d: { worktop: 'red' } })
        const entry = (noWorktop: boolean): EntryFacts => ({
          where: 'element', id: 'i-NwUnit0001', list: 'items', path: ['itemAttributes', 'colors3d', 'worktop'], original: unit, loaded: unit,
          rebuilt: cabinet('i-NwUnit0001', 0), file: drawing([unit]), ...(noWorktop ? { noWorktop } : {})
        })
        check(crossCheck([entry(true)], new Map()).has('i-NwUnit0001'), 'with no worktop in core, the worktop colour was excused with no kind counted')
        check(crossCheck([entry(true)], new Map([['3D detail', new Set(['i-NwUnit0001'])]])).size === 0, 'with no worktop in core, the worktop colour was not excused by 3D detail')
        check(crossCheck([entry(false)], new Map()).size === 0, 'with a worktop in core, the worktop colour was not excused')
        c.count(9)
      }
    },
    {
      // Each type's 3D height and height off the floor when it stores none, metric
      // and imperial, from the format's table: a fixed height the same in both; a
      // kitchen unit's core height its counter height less the 0.03 m slab, to
      // 0.0001 m; the hood and the hob off the floor, the wall cabinet up at its
      // base; none for the types whose height the app does not state.
      id: 'items/default-heights',
      run (c) {
        // Type → [metric m, imperial in].
        const heights: Record<string, readonly [number, number] | undefined> = {
          bath: [0.5, 20], shower: [2.0, 79], sink: [0.8, 31], bed: [0.6, 24], sideTable: [0.5, 20], wardrobe: [1.8, 72],
          shelves: [2.1, 84], cupboard: [2.15, 84], coffeeTable: [0.4, 16], sideboard: [0.85, 34], drawers: [0.9, 35],
          oven: [0.9, 36], fridgeFreezer: [1.8, 70], wallCabinet: [0.72, 30], kitchenCabinet: [0.9, 36], kitchenSink: [0.9, 36],
          toilet: undefined, sofa: undefined, armchair: undefined, stovetop: undefined, extractorHood: undefined
        }
        // Fixed heights (m), the same in both.
        const fixed: Record<string, number> = { table: 0.8, dishwasher: 0.9, washingMachine: 0.9, tumbleDryer: 0.9 }
        const bases: Record<string, readonly [number, number]> = { wallCabinet: [1.25, 54], stovetop: [0.9, 36], extractorHood: [1.8, 71] }
        const types = [...Object.keys(heights), ...Object.keys(fixed)]
        const idOf = (k: number): string => `i-DhItem${String(k).padStart(4, '0')}`
        const near = (a: Json | undefined, b: number | undefined): boolean => (a === undefined || b === undefined ? a === b : typeof a === 'number' && Math.abs(a - b) <= 1e-9)
        const to4 = (x: number): number => Math.round(x * 1e4) / 1e4
        let n = 0
        for (const imperial of [false, true]) {
          const what = imperial ? 'imperial' : 'metric'
          const r = exporting(drawing(types.map((t, k) => item(idOf(k), t, (k % 5) * 2 - 4, Math.floor(k / 5) * 2 - 4, 0.6, 0.6)), imperial ? { units: 'ft' } : {}), `${what} defaults`)
          types.forEach((t, k) => {
            const o = coreOf(r, idOf(k))
            const h = heights[t]
            let want = Object.hasOwn(fixed, t) ? fixed[t] : h === undefined ? undefined : imperial ? h[1] * 0.0254 : h[0]
            if (want !== undefined && (t === 'kitchenCabinet' || t === 'kitchenSink')) want = to4(want - 0.03)
            check(near(o.height, want), `${what} ${t}: height ${show(o.height)}, expected ${show(want)}`)
            const b = bases[t]
            const base = b === undefined ? undefined : imperial ? b[1] * 0.0254 : b[0]
            check(near(o.elevation, base), `${what} ${t}: elevation ${show(o.elevation)}, expected ${show(base)}`)
            n++
          })
        }
        c.count(n)
      }
    },
    {
      // The Listed kinds an item is counted under: a hob's burners with 2, 4 or 5
      // rings and not with 3; an appliance's mark only when it shows something; a
      // part colour other than the type's primary, but not a unit's own worktop
      // colour, nor a key that is none of the type's slots (a hob's body, an
      // oven's drum), which nothing draws; and a hob's surface colour is its
      // finish.
      id: 'items/listed-kinds',
      run (c) {
        const r = roundTrips(drawing([
          item('i-LkHob00002', 'stovetop', 0, 0, 0.6, 0.6, { rings: 2 }),
          item('i-LkHob00003', 'stovetop', 1, 0, 0.6, 0.6, { rings: 3 }),
          item('i-LkHob00004', 'stovetop', 2, 0, 0.6, 0.6, { rings: 4 }),
          item('i-LkHob00005', 'stovetop', 3, 0, 0.6, 0.6, { rings: 5, colors3d: { surface: '#123456' } }),
          item('i-LkHob00006', 'stovetop', 4, 0, 0.6, 0.6, { rings: 0, colors3d: { body: '#654321' } }),
          item('i-LkOven0001', 'oven', 0, 2, 0.6, 0.6, { applianceId: 'text', text: '' }),
          item('i-LkOven0002', 'oven', 1, 2, 0.6, 0.6, { applianceId: 'text', text: 'O' }),
          item('i-LkOven0003', 'oven', 2, 2, 0.6, 0.6, { colors3d: { drum: '#654321' } }),
          item('i-LkOven0004', 'oven', 4, 2, 0.6, 0.6, { colors3d: { trim: '#654321', drum: '#123456' } }),
          item('i-LkBed00001', 'bed', 6, 2, 1.4, 2, { colors3d: { frame: '#654321' } }),
          item('i-LkOven0005', 'oven', 0, 6, 0.6, 0.6, { colors3d: { body: '#ff0000', drum: '#123456' } }),
          cabinet('i-LkUnit0001', 3, 2, { colors3d: { worktop: '#ff0000' } }),
          item('i-LkShlv0001', 'shelves', 0, 4, 0.8, 0.3, { boards: 3 }),
          item('i-LkShlv0002', 'shelves', 1, 4, 0.8, 0.3, { drawers: 3 }),
          item('i-LkSide0001', 'sideTable', 2, 4, 0.5, 0.5, { drawers: 2 }),
          item('i-LkSide0002', 'sideTable', 3, 4, 0.5, 0.5, { boards: 2 }),
          item('i-LkDraw0001', 'drawers', 4, 4, 0.8, 0.5, { drawers: 4 }),
          item('i-LkDraw0002', 'drawers', 5, 4, 0.8, 0.5, { boards: 4 })
        ]), 'listed kinds')
        check(show(kept(r, 'with burners')) === show(['i-LkHob00002', 'i-LkHob00004', 'i-LkHob00005']), `hob burners: ${show(r.report.sections[1].lines)}`)
        check(show(kept(r, 'appliance mark')) === show(['i-LkOven0002']), `appliance marks: ${show(r.report.sections[1].lines)}`)
        check(show(kept(r, 'with 3D detail')) === show(['i-LkOven0004', 'i-LkShlv0001', 'i-LkSide0001', 'i-LkDraw0001']), `3D detail: ${show(r.report.sections[1].lines)}`)
        check(kept(r, 'other SimpleDraw-only detail').length === 0, `the catch-all: ${show(r.report.sections[1].lines)}`)
        sameJson('the hob in its own surface colour', coreOf(r, 'i-LkHob00005').finish, { color: '#123456' })
        // A hob draws no body: its surface keeps its default, black. A bed's frame colour is
        // its finish, and not 3D detail.
        sameJson('the hob with a body colour', coreOf(r, 'i-LkHob00006').finish, { color: '#000000' })
        sameJson('the bed with a frame colour', coreOf(r, 'i-LkBed00001').finish, { color: '#654321' })
        c.count(7)
      }
    },
    {
      // Values core holds as SimpleDraw draws them, so not listed: an item's own
      // colour that is its default, held as a whole colors3d (a bath in white, by
      // three names; a bed in its wood; a sofa in SaddleBrown; a wardrobe in its
      // wood, #D8B589; a unit's door in grey and worktop in slategrey; a bath in the
      // style's sanitaryware colour); a hood's base above the 2.3 m it is drawn at;
      // a unit's height with more than four decimals, which core rounds; a height or
      // base within 0.0001 m of the default, which the import leaves out (units at
      // 0.90009 and 0.89991, a bed 0.00009 m off the floor, a wall cabinet at
      // 1.25009, a wardrobe 1.79991 m tall); and a bed's empty colors3d. Each
      // round-trips exactly, with nothing under the catch-all.
      id: 'items/same-value',
      run (c) {
        const sd = drawing([
          item('i-SvBath0001', 'bath', 0, 0, 0.8, 1.7, { colors3d: { body: 'white' } }),
          item('i-SvBath0002', 'bath', 2, 0, 0.8, 1.7, { colors3d: { body: '#ffffff' } }),
          item('i-SvBath0003', 'bath', 4, 0, 0.8, 1.7, { colors3d: { body: 'White' } }),
          item('i-SvBed00001', 'bed', 6, 0, 1.4, 2, { colors3d: { frame: '#D8B589' } }),
          item('i-SvSofa0001', 'sofa', 0, 3, 2, 0.9, { colors3d: { upholstery: 'SaddleBrown' } }),
          item('i-SvWard0001', 'wardrobe', 3, 3, 1.5, 0.65, { doors: 2, doorType: 'hinged', colors3d: { carcass: '#D8B589' } }),
          cabinet('i-SvUnit0001', 0, 6, { colors3d: { door: 'grey' } }),
          cabinet('i-SvUnit0002', 2, 6, { colors3d: { worktop: 'slategrey' } }),
          item('i-SvHood0001', 'extractorHood', 4, 6, 0.6, 0.6, { rings: 4, base: 2.5 }),
          cabinet('i-SvUnit0003', 6, 6, { height: 0.91234 }),
          cabinet('i-SvUnit0004', 0, 9, { height: 0.90009 }),
          cabinet('i-SvUnit0005', 2, 9, { height: 0.89991 }),
          item('i-SvBed00002', 'bed', 4, 9, 1.4, 2, { base: 0.00009 }),
          item('i-SvWall0001', 'wallCabinet', 6, 9, 0.6, 0.3, { unitType: 'hinged door', doors: 1, doorType: 'hinged', base: 1.25009 }),
          item('i-SvWard0002', 'wardrobe', 8, 9, 1.5, 0.65, { doors: 2, doorType: 'hinged', height: 1.79991 }),
          item('i-SvBed00003', 'bed', 8, 3, 1.4, 2, { colors3d: {} })
        ])
        const r = roundTrips(sd, 'values drawn the same')
        check(kept(r, 'other SimpleDraw-only detail').length === 0, `values drawn the same: ${show(r.report.sections[1].lines)}`)
        check(coreOf(r, 'i-SvHood0001').elevation === 2.3 && coreOf(r, 'i-SvUnit0003').height === 0.8823, `the hood and the unit: ${show([coreOf(r, 'i-SvHood0001'), coreOf(r, 'i-SvUnit0003')])}`)
        // Core holds each near-default height or base as stored; the import leaves it
        // out as the default, and the residue gives it back.
        check(coreOf(r, 'i-SvUnit0004').height === 0.8701 && coreOf(r, 'i-SvUnit0005').height === 0.8699 && coreOf(r, 'i-SvBed00002').elevation === 0.00009 &&
          coreOf(r, 'i-SvWall0001').elevation === 1.25009 && coreOf(r, 'i-SvWard0002').height === 1.79991, `near-default heights: ${show(['i-SvUnit0004', 'i-SvUnit0005', 'i-SvBed00002', 'i-SvWall0001', 'i-SvWard0002'].map(id => coreOf(r, id)))}`)
        const beige = roundTrips(drawing([item('i-SvBath0001', 'bath', 0, 0, 0.8, 1.7, { colors3d: { body: '#f5f5dc' } })], { drawingStyle3d: { sanitarywareColor: '#f5f5dc' } }), 'a bath in the style\'s colour')
        check(kept(beige, 'other SimpleDraw-only detail').length === 0, `a bath in the style's colour: ${show(beige.report.sections[1].lines)}`)
        // A negative base is drawn at 0, a hob's and a hood's as well as any other
        // item's: core has no elevation, and nothing is listed.
        const below = roundTrips(drawing([
          item('i-SvSofa0002', 'sofa', 0, 0, 2, 0.9, { base: -5 }),
          item('i-SvHob00001', 'stovetop', 3, 0, 0.6, 0.6, { base: -1 }),
          item('i-SvHood0002', 'extractorHood', 5, 0, 0.6, 0.6, { base: -1 }),
          item('i-SvBed00004', 'bed', 7, 0, 1.4, 2, { base: -0.00001 })
        ]), 'negative bases')
        const elevations = ['i-SvSofa0002', 'i-SvHob00001', 'i-SvHood0002', 'i-SvBed00004'].map(id => coreOf(below, id).elevation ?? null)
        check(show(elevations) === show([null, null, null, null]) && below.report.sections.every(sec => sec.lines.length === 0),
          `negative bases: elevations ${show(elevations)}, ${below.reportText}`)
        c.count(18)
      }
    },
    {
      // An item with no type, a numeric one or an empty one has no type OFP can
      // name it by: it is kept whole in the file, like an item OFP cannot hold. The
      // drawing comes back exactly.
      id: 'items/no-type',
      run (c) {
        const none = item('i-NtItem0001', 'sofa', 0, 0, 2, 0.9)
        delete none.itemType
        const sd = drawing([none, item('i-NtItem0002', 'sofa', 3, 0, 2, 0.9, {}, { itemType: 7 }), item('i-NtItem0003', '', 6, 0, 2, 0.9), item('i-NtSofa0001', 'sofa', 9, 0, 2, 0.9)])
        const r = roundTrips(sd, 'items with no type')
        check(show(list(r, 'items').map(x => x.id)) === show(['i-NtSofa0001']), `items in core: ${show(list(r, 'items').map(x => x.id))}`)
        const held = ((r.ofp.extensions as JsonObject).simpledraw as JsonObject).elements as JsonObject[]
        check(show(held.map(x => x.id)) === show(['i-NtItem0001', 'i-NtItem0002', 'i-NtItem0003']), `held whole: ${show(held)}`)
        // The app draws an item whose type it does not know, or an empty one, as a
        // magenta cross: drawn differently, not the catch-all.
        check(show(kept(r, 'drawn differently')) === show(['i-NtItem0001', 'i-NtItem0002', 'i-NtItem0003']), `drawn differently: ${show(r.report.sections[1].lines)}`)
        check(kept(r, 'other SimpleDraw-only detail').length === 0, `the catch-all: ${show(r.report.sections[1].lines)}`)
        c.count(3)
      }
    },
    {
      // Each forward rule, on one drawing: a bath along a wall, a hinged cupboard,
      // an item of a type the converter does not know, a hood above its highest
      // place, a hob on the style's counter, a table at its fixed height, a toilet
      // and a coloured sofa, a coffee table with and without a colour, a shower in
      // the style's sanitaryware colour, a sink unit with its own worktop colour,
      // and a washing machine turned a quarter. Each round-trips exactly.
      id: 'items/forward-rules',
      run (c) {
        const sd = drawing([
          item('i-FrBath0001', 'bath', 1, 2, 0.8, 1.7, {}, { angle: Math.PI / 2 }),
          item('i-FrCupb0001', 'cupboard', 3, 2, 1, 0.4, { doors: 1, doorWidth: 0.9, doorType: 'hinged', hinge: 'right' }),
          item('i-FrUnkn0001', 'beanBag', 5, 2, 0.8, 0.8, { squish: 3 }),
          item('i-FrHood0001', 'extractorHood', 7, 2, 0.6, 0.6, { rings: 4, base: 2.5 }),
          item('i-FrHob00001', 'stovetop', 9, 2, 0.6, 0.6, { rings: 0 }),
          item('i-FrTabl0001', 'table', 1, 5, 0.9, 1.8, { chairsPerEnd: 0, chairsPerSide: 0 }),
          item('i-FrToil0001', 'toilet', 3, 5, 0.4, 0.6),
          item('i-FrSofa0001', 'sofa', 5, 5, 2, 0.9, { colors3d: { upholstery: 'red' } }),
          item('i-FrCoff0001', 'coffeeTable', 7, 5, 1.2, 0.6),
          item('i-FrCoff0002', 'coffeeTable', 9, 5, 1.2, 0.6, { colors3d: { surface: '#123456' } }),
          item('i-FrShow0001', 'shower', 1, 8, 0.9, 0.9),
          item('i-FrSink0001', 'kitchenSink', 3, 8, 0.8, 0.6, { doors: 2, colors3d: { worktop: 'red' } }),
          item('i-FrWash0001', 'washingMachine', 5, 8, 0.6, 0.6, { applianceId: 'none' }, { angle: -Math.PI / 2 })
        ], { drawingStyle3d: { counterHeight: 0.95, sanitarywareColor: '#f5f5dc' } })
        const r = roundTrips(sd, 'the forward rules')
        const base = (id: string, type: string, catalogId: string, x: number, y: number, width: number, depth: number): JsonObject =>
          ({ id, type, vendor: 'simpledraw', catalogId, position: [x, y], width, depth })
        // A bath's back is at local +x: at 90° anticlockwise its back faces 12 o'clock.
        sameJson('the bath', coreOf(r, 'i-FrBath0001'), { ...base('i-FrBath0001', 'bath', 'bath', 1, 2, 1.7, 0.8), height: 0.5, finish: { color: '#f5f5dc' } })
        sameJson('the cupboard', coreOf(r, 'i-FrCupb0001'), { ...base('i-FrCupb0001', 'cupboard', 'cupboard', 3, 2, 1, 0.4), height: 2.15, mirror: true, finish: { color: '#d8b589' } })
        sameJson('the bean bag', coreOf(r, 'i-FrUnkn0001'), { ...base('i-FrUnkn0001', 'other', 'beanBag', 5, 2, 0.8, 0.8), name: 'beanBag' })
        sameJson('the hood', coreOf(r, 'i-FrHood0001'), { ...base('i-FrHood0001', 'extractorHood', 'extractorHood', 7, 2, 0.6, 0.6), elevation: 2.3, finish: { color: '#708090' } })
        sameJson('the hob', coreOf(r, 'i-FrHob00001'), { ...base('i-FrHob00001', 'stovetop', 'stovetop', 9, 2, 0.6, 0.6), elevation: 0.95, finish: { color: '#000000' } })
        sameJson('the table', coreOf(r, 'i-FrTabl0001'), { ...base('i-FrTabl0001', 'diningTable', 'table', 1, 5, 0.9, 1.8), height: 0.8, finish: { color: '#d8b589' } })
        sameJson('the toilet', coreOf(r, 'i-FrToil0001'), { ...base('i-FrToil0001', 'toilet', 'toilet', 3, 5, 0.4, 0.6), finish: { color: '#f5f5dc' } })
        sameJson('the sofa', coreOf(r, 'i-FrSofa0001'), { ...base('i-FrSofa0001', 'sofa', 'sofa', 5, 5, 2, 0.9), finish: { color: '#ff0000' } })
        sameJson('the plain coffee table', coreOf(r, 'i-FrCoff0001'), { ...base('i-FrCoff0001', 'coffeeTable', 'coffeeTable', 7, 5, 1.2, 0.6), height: 0.4, finish: { color: '#d8b589' } })
        sameJson('the coloured coffee table', coreOf(r, 'i-FrCoff0002'), { ...base('i-FrCoff0002', 'coffeeTable', 'coffeeTable', 9, 5, 1.2, 0.6), height: 0.4, finish: { color: '#123456' } })
        sameJson('the shower', coreOf(r, 'i-FrShow0001'), { ...base('i-FrShow0001', 'shower', 'shower', 1, 8, 0.9, 0.9), height: 2, finish: { color: '#f5f5dc' } })
        sameJson('the sink unit', coreOf(r, 'i-FrSink0001'), { ...base('i-FrSink0001', 'kitchenSink', 'kitchenSink', 3, 8, 0.8, 0.6), height: 0.92, finish: { color: '#808080' } })
        sameJson('the washing machine', coreOf(r, 'i-FrWash0001'), { ...base('i-FrWash0001', 'washingMachine', 'washingMachine', 5, 8, 0.6, 0.6), height: 0.9, rotation: 90, finish: { color: '#ffffff' } })
        sameWorktops('the sink unit', list(r, 'worktops'), [{ id: 'i-FrSink0001.worktop', outer: rectangle(2.6, 7.7, 3.4, 8.3), top: 0.95, colour: '#ff0000' }])
        check(show(kept(r, 'items of a type this converter does not know').concat(kept(r, 'item of a type this converter does not know'))) === show(['i-FrUnkn0001']), `unknown items: ${show(r.report.sections[1].lines)}`)
        // The app draws an item of a type it does not know as a magenta cross.
        check(show(kept(r, 'item drawn differently')) === show(['i-FrUnkn0001']), `drawn differently: ${show(r.report.sections[1].lines)}`)
        // A table stores a height the app ignores (it draws every table 0.8 m tall),
        // and a toilet one the app ignores too: core holds what is drawn, and the
        // stored value is not read, so neither is listed.
        // A hob and a hood read no height at all, only their base.
        const fixed = roundTrips(drawing([
          item('i-FxTabl0001', 'table', 0, 0, 0.9, 1.8, { chairsPerEnd: 0, chairsPerSide: 0, height: 1.2 }),
          item('i-FxToil0001', 'toilet', 3, 0, 0.4, 0.6, { height: 0.5 }),
          item('i-FxHob00001', 'stovetop', 6, 0, 0.6, 0.6, { rings: 0, height: 0.1 }),
          item('i-FxHood0001', 'extractorHood', 9, 0, 0.6, 0.6, { rings: 0, height: 0.8 }),
          item('i-FxSofa0001', 'sofa', 12, 0, 2, 0.9, { height: 1.5 }),
          item('i-FxDish0001', 'dishwasher', 15, 0, 0.6, 0.6, { applianceId: 'none', height: 0.5 })
        ]), 'fixed heights stored')
        check(coreOf(fixed, 'i-FxTabl0001').height === 0.8, `the table: ${show(coreOf(fixed, 'i-FxTabl0001'))}`)
        check(coreOf(fixed, 'i-FxDish0001').height === 0.9, `the dishwasher: ${show(coreOf(fixed, 'i-FxDish0001'))}`)
        for (const id of ['i-FxToil0001', 'i-FxHob00001', 'i-FxHood0001', 'i-FxSofa0001']) check(coreOf(fixed, id).height === undefined, `${id}: ${show(coreOf(fixed, id))}`)
        check(kept(fixed, 'other SimpleDraw-only detail').length === 0, `the catch-all: ${show(fixed.report.sections[1].lines)}`)
        // Each primary slot's own colour, from SimpleDraw's table: furniture wood
        // #D8B589, which the drawing's carcassColor does not reach (it feeds only
        // the kitchen types' carcasses); appliance bodies (oven black; fridge-freezer,
        // dishwasher, dryer white); a kitchen unit's door the style's cabinetDoorColor.
        const styled = roundTrips(drawing([
          item('i-ClWard0001', 'wardrobe', 0, 0, 1.5, 0.65, { doors: 2, doorType: 'hinged' }),
          item('i-ClSide0001', 'sideTable', 2, 0, 0.5, 0.5),
          item('i-ClOven0001', 'oven', 4, 0, 0.6, 0.6, { applianceId: 'none' }),
          item('i-ClFrid0001', 'fridgeFreezer', 6, 0, 0.6, 0.6, { applianceId: 'none' }),
          item('i-ClDish0001', 'dishwasher', 8, 0, 0.6, 0.6, { applianceId: 'none' }),
          item('i-ClDryr0001', 'tumbleDryer', 10, 0, 0.6, 0.6, { applianceId: 'none' }),
          cabinet('i-ClUnit0001', 12, 0)
        ], { drawingStyle3d: { carcassColor: '#ff0000', cabinetDoorColor: '#00ff00' } }), 'colours with a carcass color in the style')
        for (const [id, colour] of [['i-ClWard0001', '#d8b589'], ['i-ClSide0001', '#d8b589'], ['i-ClOven0001', '#000000'], ['i-ClFrid0001', '#ffffff'],
          ['i-ClDish0001', '#ffffff'], ['i-ClDryr0001', '#ffffff'], ['i-ClUnit0001', '#00ff00']] as const) {
          sameJson(`${id}'s finish`, coreOf(styled, id).finish, { color: colour })
        }
        c.count(23)
      }
    },
    {
      // The imperial defaults: a wardrobe 72 in tall, kitchen units at 36 in, their
      // worktop's top there.
      id: 'items/imperial-defaults',
      run (c) {
        const r = roundTrips(drawing([item('i-ImWard0001', 'wardrobe', 0, 2, 1.5, 0.65, { doors: 2, doorType: 'hinged' }), cabinet('i-ImUnit0001', 0)], { units: 'ft' }), 'an imperial drawing')
        check(coreOf(r, 'i-ImWard0001').height === 1.8288, `the wardrobe: ${show(coreOf(r, 'i-ImWard0001'))}`)
        check(coreOf(r, 'i-ImUnit0001').height === 0.8844, `the unit: ${show(coreOf(r, 'i-ImUnit0001'))}`)
        check(list(r, 'worktops')[0]?.elevation === 0.9144, `the worktop: ${show(list(r, 'worktops'))}`)
        c.count(3)
      }
    },
    {
      // Another tool's items: each OFP type drawn as the SimpleDraw type the table
      // gives, as the tool places one, with the 3D values that differ from the
      // drawing's written.
      id: 'items/rebuild-rules',
      run (c) {
        const o = (id: string, type: string, extra: JsonObject = {}): JsonObject => ({ id, type, position: [1, 2], width: 1, depth: 0.5, ...extra })
        const back = importing(ofpFile({
          items: [
            o('i-RbTabl0001', 'desk'),
            o('i-RbFrid0001', 'fridge'),
            o('i-RbIsla0001', 'kitchenIsland', { height: 0.92 }),
            o('i-RbCupb0001', 'cupboard', { mirror: true }),
            o('i-RbBath0001', 'bath', { width: 1.7, depth: 0.8 }),
            o('i-RbBed00001', 'doubleBed', { finish: { color: '#D8B589' } }),
            o('i-RbBed00002', 'bed', { finish: { color: '#112233' }, rotation: 90 }),
            o('i-RbWall0001', 'wallCabinet', { elevation: 1.25 }),
            o('i-RbWall0002', 'wallCabinet', { elevation: 1.5, height: 0.6 }),
            o('i-RbSide0001', 'sideboard'),
            o('i-RbBed00003', 'bed', { mirror: true }),
            o('i-RbUnkn0001', 'other', { vendor: 'simpledraw', catalogId: 'beanBag', name: 'beanBag' })
          ]
        }), 'another tool\'s items')
        const sd = (id: string, itemType: string, attrs: JsonObject, extra: JsonObject = {}): JsonObject =>
          ({ id, type: 'item', itemType, x: 1, y: 2, angle: 0, draft: false, width: 1, length: 0.5, itemAttributes: attrs, ...extra })
        sameJson('a desk', rebuilt(back.simpledraw, 'i-RbTabl0001'), sd('i-RbTabl0001', 'table', { chairsPerEnd: 0, chairsPerSide: 0 }))
        sameJson('a fridge', rebuilt(back.simpledraw, 'i-RbFrid0001'), sd('i-RbFrid0001', 'fridgeFreezer', { doors: 1, doorWidth: 0.6, applianceId: 'none', text: 'F' }))
        // A unit or wall cabinet 1 m wide is drawn with two doors, one for about each 0.6 m.
        sameJson('an island', rebuilt(back.simpledraw, 'i-RbIsla0001'), sd('i-RbIsla0001', 'kitchenCabinet', { unitType: 'hinged door', doors: 2, height: 0.95 }))
        sameJson('a mirrored cupboard', rebuilt(back.simpledraw, 'i-RbCupb0001'), sd('i-RbCupb0001', 'cupboard', { doors: 1, doorWidth: 0.9, doorType: 'hinged', hinge: 'right' }))
        sameJson('a bath', rebuilt(back.simpledraw, 'i-RbBath0001'), sd('i-RbBath0001', 'bath', {}, { width: 0.8, length: 1.7, angle: Math.PI / 2 }))
        sameJson('a bed in the default wood', rebuilt(back.simpledraw, 'i-RbBed00001'), sd('i-RbBed00001', 'bed', {}))
        sameJson('a bed in another colour, turned', rebuilt(back.simpledraw, 'i-RbBed00002'), sd('i-RbBed00002', 'bed', { colors3d: { frame: '#112233' } }, { angle: -Math.PI / 2 }))
        sameJson('a wall cabinet at the default height', rebuilt(back.simpledraw, 'i-RbWall0001'), sd('i-RbWall0001', 'wallCabinet', { doors: 2, doorType: 'hinged' }))
        sameJson('a wall cabinet higher, shorter', rebuilt(back.simpledraw, 'i-RbWall0002'), sd('i-RbWall0002', 'wallCabinet', { doors: 2, doorType: 'hinged', height: 0.6, base: 1.5 }))
        // The sideboard tool's three doors 0.35 m wide; a bed has no hinge, so its
        // mirror gives none; an unknown SimpleDraw item named just by its type gets
        // no name, as the tool places one.
        sameJson('a sideboard', rebuilt(back.simpledraw, 'i-RbSide0001'), sd('i-RbSide0001', 'sideboard', { doors: 3, doorWidth: 0.35, doorType: 'hinged' }))
        sameJson('a mirrored bed', rebuilt(back.simpledraw, 'i-RbBed00003'), sd('i-RbBed00003', 'bed', {}))
        sameJson('a bean bag', rebuilt(back.simpledraw, 'i-RbUnkn0001'), sd('i-RbUnkn0001', 'beanBag', {}))
        // In an imperial drawing the tool stores its imperial door width, in metres:
        // a cupboard 32 in, a sideboard 14 in, a fridge-freezer 18 in.
        const imperial = importing(ofpFile({
          displayUnits: 'ftIn',
          items: [o('i-RbCupb0001', 'cupboard'), o('i-RbSide0001', 'sideboard'), o('i-RbFrid0001', 'fridge'), o('i-RbFrFr0001', 'fridgeFreezer')]
        }), 'another tool\'s items in an imperial drawing')
        sameJson('an imperial cupboard', rebuilt(imperial.simpledraw, 'i-RbCupb0001'), sd('i-RbCupb0001', 'cupboard', { doors: 1, doorWidth: 0.8128, doorType: 'hinged' }))
        sameJson('an imperial sideboard', rebuilt(imperial.simpledraw, 'i-RbSide0001'), sd('i-RbSide0001', 'sideboard', { doors: 3, doorWidth: 0.3556, doorType: 'hinged' }))
        sameJson('an imperial fridge', rebuilt(imperial.simpledraw, 'i-RbFrid0001'), sd('i-RbFrid0001', 'fridgeFreezer', { doors: 1, doorWidth: 0.4572, applianceId: 'none', text: 'F' }))
        sameJson('an imperial fridge-freezer', rebuilt(imperial.simpledraw, 'i-RbFrFr0001'), sd('i-RbFrFr0001', 'fridgeFreezer', { doors: 2, doorWidth: 0.4572, applianceId: 'none', text: 'F' }))
        c.count(16)
      }
    },
    {
      // An item's height comes back as the drawing's default within 0.0001 m of it,
      // and is written beyond that: a bed (0.6 m) 0.00009 m off and 0.00011 m off.
      id: 'tolerance/item-height-default/inside',
      run (c) {
        const back = importing(ofpFile({ items: [{ id: 'i-HtBed00001', type: 'bed', position: [0, 0], width: 1.4, depth: 2, height: 0.60009 }, { id: 'i-HtBed00002', type: 'bed', position: [3, 0], width: 1.4, depth: 2, height: 0.59991 }] }), 'beds within the tolerance')
        for (const id of ['i-HtBed00001', 'i-HtBed00002']) check((rebuilt(back.simpledraw, id).itemAttributes as JsonObject).height === undefined, `${id}: ${show(rebuilt(back.simpledraw, id))}`)
        c.count(2)
      }
    },
    {
      id: 'tolerance/item-height-default/outside',
      run (c) {
        const back = importing(ofpFile({ items: [{ id: 'i-HtBed00001', type: 'bed', position: [0, 0], width: 1.4, depth: 2, height: 0.60011 }, { id: 'i-HtBed00002', type: 'bed', position: [3, 0], width: 1.4, depth: 2, height: 0.59989 }] }), 'beds beyond the tolerance')
        check((rebuilt(back.simpledraw, 'i-HtBed00001').itemAttributes as JsonObject).height === 0.60011, `i-HtBed00001: ${show(rebuilt(back.simpledraw, 'i-HtBed00001'))}`)
        check((rebuilt(back.simpledraw, 'i-HtBed00002').itemAttributes as JsonObject).height === 0.59989, `i-HtBed00002: ${show(rebuilt(back.simpledraw, 'i-HtBed00002'))}`)
        c.count(2)
      }
    },
    {
      // An item OFP cannot hold is kept whole in the file. One whose width or
      // length is 0 or less, which the app draws flat or mirrored, is listed as
      // drawn differently; one with no centre goes to the catch-all.
      id: 'items/no-core-form',
      run (c) {
        const r = roundTrips(drawing([
          item('i-NcFlat0001', 'sofa', 0, 0, 0, 0.9),
          item('i-NcSofa0001', 'sofa', 3, 0, 2, 0.9),
          item('i-NcFlat0002', 'bed', 6, 0, 1.4, -2),
          item('i-NcNoCt0001', 'bed', 9, 0, 1.4, 2, {}, { x: null })
        ]), 'items of no width, a negative length, no centre')
        check(show(list(r, 'items').map(x => x.id)) === show(['i-NcSofa0001']), `items in core: ${show(list(r, 'items').map(x => x.id))}`)
        const held = ((r.ofp.extensions as JsonObject).simpledraw as JsonObject).elements as JsonObject[]
        check(show(held.map(x => x.id)) === show(['i-NcFlat0001', 'i-NcFlat0002', 'i-NcNoCt0001']), `held whole: ${show(held)}`)
        check(show(kept(r, 'drawn differently')) === show(['i-NcFlat0001', 'i-NcFlat0002']), `drawn differently: ${show(r.report.sections[1].lines)}`)
        check(show(kept(r, 'other SimpleDraw-only detail')) === show(['i-NcNoCt0001']), `the catch-all: ${show(r.report.sections[1].lines)}`)
        c.count(1)
      }
    },
    {
      // Another tool's furniture SimpleDraw draws as parts of one another, worked out by hand
      // from the footprints: dining chairs at a table's two ends become its chairs per end,
      // up to 0.3 m out and turned up to 10° (cases just inside and just outside each), but
      // not when the two ends differ; a dishwasher in a 3 m run splits it into two units of
      // two doors, the dishwasher, 0.5 m deep, drawn as deep as the run and in line with it;
      // an oven raised in a tall unit (over 1.2 m), within 5 mm of it, leaves the unit whole
      // and stands in front of it on the floor, up to its top, 1 cm narrower each side and its
      // front 5 mm forward of the unit's; 6 mm out it is an oven of its own, which also stands
      // on the floor up to its top; a unit whose front an L's other leg covers has no doors; a
      // 2.6 m wardrobe has four; a raised basin stands on the floor up to its top, and so does a
      // raised kitchen sink (OFP top 0.9 m, 0.93 m with SimpleDraw's slab); a raised 0.72 m
      // unit split round a dishwasher still stands on the floor, so says so, and gets no wall
      // cabinet over the 0.9 m dishwasher; an oven at the end of a 0.87 m base run splits it
      // like a dishwasher, with a 0.1 m wall cabinet from its 0.8 m top to the run's 0.9 m; a
      // raised kitchen sink whose top is a worktop's top or underside is the unit under it.
      id: 'items/fitted',
      run (c) {
        const table = (id: string, x: number): JsonObject => ({ id, type: 'diningTable', position: [x, 0], width: 1.4, depth: 0.8 })
        const chair = (id: string, x: number, y: number, rotation: number): JsonObject => ({ id, type: 'diningChair', position: [x, y], width: 0.45, depth: 0.5, rotation })
        const r = importOfp(ofpFile({
          views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [60, -10], [60, 40], [-10, 40]] }],
          items: [
            table('t-four', 0), chair('c-1', -0.35, 0.65, 0), chair('c-2', 0.35, 0.65, 0), chair('c-3', -0.35, -0.65, 180), chair('c-4', 0.35, -0.65, 180),
            table('t-reach-in', 10), chair('c-5', 10, 0.95, 0), chair('c-6', 10, -0.95, 180),
            table('t-reach-out', 20), chair('c-7', 20, 0.96, 0), chair('c-8', 20, -0.96, 180),
            table('t-turn-in', 30), chair('c-9', 30, 0.65, 10), chair('c-10', 30, -0.65, 190),
            table('t-turn-out', 40), chair('c-11', 40, 0.65, 10.5), chair('c-12', 40, -0.65, 190.5),
            table('t-uneven', 50), chair('c-13', 50, 0.65, 0),
            { id: 'run', type: 'kitchenCabinet', position: [0, 10], width: 3, depth: 0.6, height: 0.87 },
            { id: 'dishwasher', type: 'dishwasher', position: [0, 10.05], width: 0.6, depth: 0.5, height: 0.85 },
            { id: 'tall-in', type: 'kitchenCabinet', position: [10, 10], width: 1.2, depth: 0.6, height: 2.2 },
            { id: 'oven-in', type: 'oven', position: [10.3, 10.005], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.8 },
            { id: 'tall-out', type: 'kitchenCabinet', position: [20, 10], width: 1.2, depth: 0.6, height: 2.2 },
            { id: 'oven-out', type: 'oven', position: [20.3, 10.006], width: 0.6, depth: 0.6, height: 0.6, elevation: 0.8 },
            { id: 'corner', type: 'kitchenCabinet', position: [0, 20], width: 0.6, depth: 0.6, height: 0.87 },
            { id: 'leg', type: 'kitchenCabinet', position: [0, 19.1], width: 1.2, depth: 0.6, height: 0.87, rotation: 90 },
            { id: 'wardrobe', type: 'wardrobe', position: [10, 20], width: 2.6, depth: 0.6 },
            { id: 'basin', type: 'basin', position: [0, 30], width: 0.5, depth: 0.4, height: 0.2, elevation: 0.65 },
            { id: 'raised-sink', type: 'kitchenSink', position: [0, 35], width: 0.8, depth: 0.6, height: 0.8, elevation: 0.1 },
            { id: 'raised-run', type: 'kitchenCabinet', position: [10, 35], width: 1.8, depth: 0.6, height: 0.72, elevation: 0.15 },
            { id: 'dw-2', type: 'dishwasher', position: [10, 35], width: 0.6, depth: 0.6 },
            { id: 'base-run', type: 'kitchenCabinet', position: [20, 35], width: 1.8, depth: 0.6, height: 0.87 },
            { id: 'oven-under', type: 'oven', position: [19.4, 35], width: 0.6, depth: 0.6, height: 0.7, elevation: 0.1 },
            { id: 'set-sink', type: 'kitchenSink', position: [30, 35], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.7 },
            { id: 'under-sink', type: 'kitchenSink', position: [40, 35], width: 0.8, depth: 0.5, height: 0.2, elevation: 0.72 }
          ],
          worktops: [
            { id: 'wt-set', polygon: { outer: [[29.5, 34.6], [30.5, 34.6], [30.5, 35.4], [29.5, 35.4]] } },
            { id: 'wt-under', polygon: { outer: [[39.5, 34.6], [40.5, 34.6], [40.5, 35.4], [39.5, 35.4]] }, elevation: 0.95 }
          ]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const items = itemsOf(r.simpledraw)
        const at = (x: number, y: number, type: string): JsonObject => {
          const found = items.filter(it => it.itemType === type && Math.abs((it.x as number) - x) < 1e-6 && Math.abs((it.y as number) - y) < 1e-6)
          if (found.length !== 1) fail(`${found.length} items ${type} at ${x}, ${y}: ${show(items.map(it => [it.itemType, it.x, it.y]))}`)
          return found[0].itemAttributes as JsonObject
        }
        // The drawing is moved to center it; every place below is taken from the first table's.
        const t = items.find(it => it.itemType === 'table')!
        const [dx, dy] = [t.x as number, t.y as number]
        const chairs = (x: number): string => { const a = at(dx + x, dy, 'table'); return show([a.chairsPerEnd, a.chairsPerSide]) }
        check(chairs(0) === show([2, 0]), `four chairs at the ends: ${chairs(0)}`)
        check(chairs(10) === show([1, 0]) && chairs(20) === show([0, 0]), `0.3 m out: ${chairs(10)}; 0.31 m out: ${chairs(20)}`)
        check(chairs(30) === show([1, 0]) && chairs(40) === show([0, 0]), `turned 10°: ${chairs(30)}; 10.5°: ${chairs(40)}`)
        check(chairs(50) === show([0, 0]), `one chair at one end: ${chairs(50)}`)
        const outlines = items.filter(it => it.itemType === 'oblong').length
        check(outlines === 5, `the chairs left as outlines: ${outlines}, expected 5`)
        sameJson('the run, left of the dishwasher', at(dx - 0.9, dy + 10, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2 })
        sameJson('the run, right of the dishwasher', at(dx + 0.9, dy + 10, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2 })
        sameJson('the tall unit the oven is in', at(dx + 10, dy + 10, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2, height: 2.23 })
        check(!items.some(it => it.itemType === 'wallCabinet' && Math.abs((it.y as number) - (dy + 10)) < 1), `a wall cabinet: ${show(items.filter(it => it.itemType === 'wallCabinet'))}`)
        // The unit's front is at y 9.7; the oven's, 5 mm forward, at 9.695, so its centre is at 9.995.
        sameJson('the oven in the tall unit', at(dx + 10.3, dy + 9.995, 'oven'), { applianceId: 'text', text: 'O', height: 1.4 })
        const oven = items.find(it => it.itemType === 'oven' && Math.abs((it.y as number) - (dy + 9.995)) < 1e-6)!
        check(oven.width === 0.58 && oven.length === 0.6, `the oven's size: ${show(oven)}`)
        sameJson('the tall unit the oven is not in', at(dx + 20, dy + 10, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2, height: 2.23 })
        sameJson('the oven not in it', at(dx + 20.3, dy + 10.006, 'oven'), { applianceId: 'text', text: 'O', height: 1.4 })
        sameJson('the raised kitchen sink', at(dx, dy + 35, 'kitchenSink'), { doors: 2, height: 0.93 })
        // A sink whose top meets a worktop's top (0.9 m, the default), or its underside (an
        // undermounted sink under a worktop 0.95 m high), is the sink unit under that worktop.
        sameJson('the sink set into a worktop', at(dx + 30, dy + 35, 'kitchenSink'), { doors: 2 })
        sameJson('the sink under a worktop', at(dx + 40, dy + 35, 'kitchenSink'), { doors: 2, height: 0.95 })
        sameJson('the raised unit, left of its dishwasher', at(dx + 9.4, dy + 35, 'kitchenCabinet'), { unitType: 'hinged door', doors: 1, height: 0.75 })
        sameJson('the raised unit, right of its dishwasher', at(dx + 10.6, dy + 35, 'kitchenCabinet'), { unitType: 'hinged door', doors: 1, height: 0.75 })
        sameJson('the base run beside its oven', at(dx + 20.3, dy + 35, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2 })
        sameJson('the oven at the end of the base run', at(dx + 19.4, dy + 35, 'oven'), { applianceId: 'text', text: 'O', height: 0.8 })
        sameJson('the slice of run over that oven', at(dx + 19.4, dy + 35, 'wallCabinet'), { doors: 1, doorType: 'hinged', height: 0.1, base: 0.8 })
        check(!items.some(it => it.itemType === 'wallCabinet' && Math.abs((it.x as number) - (dx + 10)) < 1e-6 && Math.abs((it.y as number) - (dy + 35)) < 1e-6), 'a wall cabinet over the dishwasher in the raised unit')
        // What stands in a unit that is split is as deep as the unit and in line with it.
        const dishwasher = items.find(it => it.itemType === 'dishwasher' && Math.abs((it.x as number) - dx) < 1e-6)!
        check(dishwasher !== undefined && Math.abs((dishwasher.y as number) - (dy + 10)) < 1e-6 && dishwasher.length === 0.6, `the dishwasher: ${show(dishwasher)}`)
        sameJson('the corner unit', at(dx, dy + 20, 'kitchenCabinet'), { unitType: 'hinged door', doors: 0 })
        sameJson('the L\'s other leg', at(dx, dy + 19.1, 'kitchenCabinet'), { unitType: 'hinged door', doors: 2 })
        sameJson('the wardrobe', at(dx + 10, dy + 20, 'wardrobe'), { doors: 4, doorType: 'hinged' })
        sameJson('the basin', at(dx, dy + 30, 'sink'), { height: 0.85 })
        const keys = (key: string): string[] => r.notes.lines.filter(l => l.key === key).map(l => l.id ?? '')
        check(show(keys('chair-at-table')) === show(['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6', 'c-9', 'c-10']), `chairs at tables: ${show(keys('chair-at-table'))}`)
        check(show(keys('unit-split')) === show(['run', 'raised-run', 'base-run']), `units split: ${show(keys('unit-split'))}`)
        check(show(keys('item-on-floor')) === show(['oven-in', 'oven-out', 'basin', 'raised-sink', 'oven-under', 'set-sink', 'under-sink']), `on the floor: ${show(keys('item-on-floor'))}`)
        check(show(keys('item-flush')) === show(['dishwasher', 'dw-2', 'oven-under']) && show(keys('oven-in-front')) === show(['oven-in']), `flush: ${show(keys('item-flush'))}`)
        check(show(keys('unit-no-doors')) === show(['corner']), `no doors: ${show(keys('unit-no-doors'))}`)
        check(show(keys('unit-doors')) === show(['run', 'tall-in', 'tall-out', 'leg', 'wardrobe', 'base-run']) && show(keys('unit-on-floor')) === show(['raised-run']), `doors from the width: ${show(keys('unit-doors'))}`)
        check(r.reportText.includes('5 items of type diningChair, which SimpleDraw has no type for, drawn as labeled outlines'), `the outlines' line names their type: ${r.reportText}`)
        c.count(26)
      }
    },
    {
      // An open wall nothing hangs on is a plain line of no width; one with a door in it stays
      // a wall. A landing above a staircase's start is drawn one riser thick, its top at the
      // landing's height: four risers over 0.6 m, so 0.15 m thick, from 0.15 m to 0.3 m.
      id: 'items/railings-and-landings',
      run (c) {
        const r = importOfp(ofpFile({
          walls: [
            { id: 'rail', start: [0, 0], end: [3, 0], leftWidth: 0.025, rightWidth: 0.025, height: 1.1, construction: 'open' },
            { id: 'gated', start: [0, 3], end: [3, 3], leftWidth: 0.025, rightWidth: 0.025, height: 1.1, construction: 'open' }
          ],
          openings: [{ id: 'gate', wall: 'gated', kind: 'door', position: 1.5, width: 0.9 }],
          stairs: [{ id: 'stair', start: [6, 0], direction: 0, width: 1, rise: 0.6, segments: [{ type: 'flight', risers: 2, length: 0.5 }, { type: 'landing', length: 1 }, { type: 'flight', risers: 2, length: 0.5 }] }]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const lines = ((r.simpledraw.data as JsonObject).lines ?? []) as JsonObject[]
        check(show(lines.map(l => [l.lineType, l.outsideWidth, l.insideWidth]).sort()) === show([['internalWall', 0.025, 0.025], ['line', undefined, undefined]]), `the two open walls: ${show(lines)}`)
        const keys = (key: string): string[] => r.notes.lines.filter(l => l.key === key).map(l => l.id ?? '')
        check(show(keys('wall-open-line')) === show(['rail']) && show(keys('wall-open')) === show(['gated']), `open walls: as lines ${show(keys('wall-open-line'))}, solid ${show(keys('wall-open'))}`)
        const parts = itemsOf(r.simpledraw).filter(it => it.itemType === 'staircase').map(it => it.itemAttributes)
        check(show(parts) === show([{ height: 0.15, treads: 1 }, { height: 0.15, treads: 1, base: 0.15 }, { height: 0.15, treads: 1, base: 0.3 }]), `the parts: ${show(parts)}`)
        check(show(keys('stair-landing-thick')) === show(['stair']), `thick landings: ${show(keys('stair-landing-thick'))}`)
        c.count(4)
      }
    }
  ]
}
