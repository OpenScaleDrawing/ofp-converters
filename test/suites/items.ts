// Furniture and worktops. Every expected value here is worked out by hand from the
// format's item and 3D rules (its type table, its height and colour defaults) and
// from OFP's worktop rule (the top is `elevation`, the underside `elevation` less
// `thickness`), never taken from the converter: the control on sample 13 (an item
// another tool moved wins), the 3D values no residue may unset, sample 15's three
// worktop runs and sample 29's two, each tolerance with a case just inside and one
// just outside it, each forward rule and its rebuild, the reading of a worktop's
// top, and what this build does not convert yet.

import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { partialExport } from '../../src/simpledraw/partial.ts'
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
// Whether the import absorbed the worktop: each unit takes its colour, and it is
// not listed as not converted.
function absorbed (doc: JsonObject, what: string): boolean {
  const back = importing(doc, what)
  const colours = ['i-OfUnit0001', 'i-OfUnit0002'].map(id => ((rebuilt(back.simpledraw, id).itemAttributes as JsonObject).colors3d as JsonObject | undefined)?.worktop)
  const listed = back.notes.notConverted.some(n => n.list === 'worktops')
  if (colours.every(x => x === '#123456') && !listed) return true
  if (colours.every(x => x === undefined) && listed) return false
  return fail(`${what}: the units' worktop colours ${show(colours)}, not converted ${show(back.notes.notConverted)}`)
}

export default function suite (s: SuiteContext): Case[] {
  return [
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
      // would be one the forward rule resolved from the wrong default: no residue
      // may unset one.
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
      // Sample 29's two worktops, from the partial export: the six units of the L,
      // named by i-1UVTBatkkT, first of them in items, and the lone drawer unit; both
      // at the metric counter height (OFP's default top, so none written), in
      // slategrey.
      id: 'partial/29/worktops',
      run (c) {
        const p = partialExport(sample(c, s.root, '29'))
        const ws = (Array.isArray(p.doc.worktops) ? p.doc.worktops : []) as JsonObject[]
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
        for (const [what, other] of [['at a corner', cabinet('i-WbUnit0002', -0.6, 0.6)], ['at another height', cabinet('i-WbUnit0002', -0.6, 0, { height: 0.95 })]] as const) {
          const r = roundTrips(drawing([cabinet('i-WbUnit0001', 0), other, cabinet('i-WbUnit0003', 0.6)]), `a unit ${what}`)
          const ws = list(r, 'worktops')
          check(show(ws.map(w => w.id)) === show(['i-WbUnit0001.worktop', 'i-WbUnit0002.worktop']), `a unit ${what}: worktops ${show(ws.map(w => w.id))}`)
          check(corners((ws[0].polygon as JsonObject).outer) === corners(rectangle(-0.3, -0.3, 0.9, 0.3)), `a unit ${what}: the run of two ${show(ws[0].polygon)}`)
        }
        c.count(11)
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
        check(colourOf('i-OfUnit0001') === '#123456' && colourOf('i-OfUnit0002') === undefined && one.notes.notConverted.length === 0, `a worktop over one of two touching units: ${show(itemsOf(one.simpledraw))}, ${show(one.notes.notConverted)}`)
        // In the drawing's default worktop colour, the units take none.
        const back = importing(ofpFile({ items: twoUnits(), worktops: [overTwo({ finish: { color: '#708090' } })] }), 'a slategrey worktop')
        check(back.notes.notConverted.length === 0, `a slategrey worktop: not converted ${show(back.notes.notConverted)}`)
        check(((rebuilt(back.simpledraw, 'i-OfUnit0001').itemAttributes as JsonObject).colors3d === undefined), `a slategrey worktop: ${show(rebuilt(back.simpledraw, 'i-OfUnit0001'))}`)
        c.count(8)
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
        sameJson('the cupboard', coreOf(r, 'i-FrCupb0001'), { ...base('i-FrCupb0001', 'cupboard', 'cupboard', 3, 2, 1, 0.4), height: 2.15, mirror: true, finish: { color: '#d3d3d3' } })
        sameJson('the bean bag', coreOf(r, 'i-FrUnkn0001'), { ...base('i-FrUnkn0001', 'other', 'beanBag', 5, 2, 0.8, 0.8), name: 'beanBag' })
        sameJson('the hood', coreOf(r, 'i-FrHood0001'), { ...base('i-FrHood0001', 'extractorHood', 'extractorHood', 7, 2, 0.6, 0.6), elevation: 2.3 })
        sameJson('the hob', coreOf(r, 'i-FrHob00001'), { ...base('i-FrHob00001', 'stovetop', 'stovetop', 9, 2, 0.6, 0.6), elevation: 0.95 })
        sameJson('the table', coreOf(r, 'i-FrTabl0001'), { ...base('i-FrTabl0001', 'diningTable', 'table', 1, 5, 0.9, 1.8), height: 0.8 })
        sameJson('the toilet', coreOf(r, 'i-FrToil0001'), { ...base('i-FrToil0001', 'toilet', 'toilet', 3, 5, 0.4, 0.6), finish: { color: '#f5f5dc' } })
        sameJson('the sofa', coreOf(r, 'i-FrSofa0001'), { ...base('i-FrSofa0001', 'sofa', 'sofa', 5, 5, 2, 0.9), finish: { color: '#ff0000' } })
        sameJson('the plain coffee table', coreOf(r, 'i-FrCoff0001'), { ...base('i-FrCoff0001', 'coffeeTable', 'coffeeTable', 7, 5, 1.2, 0.6), height: 0.4 })
        sameJson('the coloured coffee table', coreOf(r, 'i-FrCoff0002'), { ...base('i-FrCoff0002', 'coffeeTable', 'coffeeTable', 9, 5, 1.2, 0.6), height: 0.4, finish: { color: '#123456' } })
        sameJson('the shower', coreOf(r, 'i-FrShow0001'), { ...base('i-FrShow0001', 'shower', 'shower', 1, 8, 0.9, 0.9), height: 2, finish: { color: '#f5f5dc' } })
        sameJson('the sink unit', coreOf(r, 'i-FrSink0001'), { ...base('i-FrSink0001', 'kitchenSink', 'kitchenSink', 3, 8, 0.8, 0.6), height: 0.92, finish: { color: '#808080' } })
        sameJson('the washing machine', coreOf(r, 'i-FrWash0001'), { ...base('i-FrWash0001', 'washingMachine', 'washingMachine', 5, 8, 0.6, 0.6), height: 0.9, rotation: 90 })
        sameWorktops('the sink unit', list(r, 'worktops'), [{ id: 'i-FrSink0001.worktop', outer: rectangle(2.6, 7.7, 3.4, 8.3), top: 0.95, colour: '#ff0000' }])
        check(show(kept(r, 'items of a type this converter does not know').concat(kept(r, 'item of a type this converter does not know'))) === show(['i-FrUnkn0001']), `unknown items: ${show(r.report.sections[1].lines)}`)
        // A table stores a height the app ignores (it draws every table 0.8 m tall),
        // and a toilet one the app ignores too: core holds what is drawn. No row
        // declares the stored value, so both reach the catch-all.
        const fixed = roundTrips(drawing([
          item('i-FxTabl0001', 'table', 0, 0, 0.9, 1.8, { chairsPerEnd: 0, chairsPerSide: 0, height: 1.2 }),
          item('i-FxToil0001', 'toilet', 3, 0, 0.4, 0.6, { height: 0.5 })
        ]), 'fixed heights stored')
        check(coreOf(fixed, 'i-FxTabl0001').height === 0.8, `the table: ${show(coreOf(fixed, 'i-FxTabl0001'))}`)
        check(coreOf(fixed, 'i-FxToil0001').height === undefined, `the toilet: ${show(coreOf(fixed, 'i-FxToil0001'))}`)
        check(show(kept(fixed, 'other SimpleDraw-only detail')) === show(['i-FxTabl0001', 'i-FxToil0001']), `the catch-all: ${show(fixed.report.sections[1].lines)}`)
        c.count(16)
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
            o('i-RbWall0002', 'wallCabinet', { elevation: 1.5, height: 0.6 })
          ]
        }), 'another tool\'s items')
        const sd = (id: string, itemType: string, attrs: JsonObject, extra: JsonObject = {}): JsonObject =>
          ({ id, type: 'item', itemType, x: 1, y: 2, angle: 0, draft: false, width: 1, length: 0.5, itemAttributes: attrs, ...extra })
        sameJson('a desk', rebuilt(back.simpledraw, 'i-RbTabl0001'), sd('i-RbTabl0001', 'table', { chairsPerEnd: 0, chairsPerSide: 0 }))
        sameJson('a fridge', rebuilt(back.simpledraw, 'i-RbFrid0001'), sd('i-RbFrid0001', 'fridgeFreezer', { doors: 1, doorWidth: 0.6, applianceId: 'none', text: 'F' }))
        sameJson('an island', rebuilt(back.simpledraw, 'i-RbIsla0001'), sd('i-RbIsla0001', 'kitchenCabinet', { unitType: 'hinged door', doors: 1, height: 0.95 }))
        sameJson('a mirrored cupboard', rebuilt(back.simpledraw, 'i-RbCupb0001'), sd('i-RbCupb0001', 'cupboard', { doors: 1, doorWidth: 0.9, doorType: 'hinged', hinge: 'right' }))
        sameJson('a bath', rebuilt(back.simpledraw, 'i-RbBath0001'), sd('i-RbBath0001', 'bath', {}, { width: 0.8, length: 1.7, angle: Math.PI / 2 }))
        sameJson('a bed in the default wood', rebuilt(back.simpledraw, 'i-RbBed00001'), sd('i-RbBed00001', 'bed', {}))
        sameJson('a bed in another colour, turned', rebuilt(back.simpledraw, 'i-RbBed00002'), sd('i-RbBed00002', 'bed', { colors3d: { frame: '#112233' } }, { angle: -Math.PI / 2 }))
        sameJson('a wall cabinet at the default height', rebuilt(back.simpledraw, 'i-RbWall0001'), sd('i-RbWall0001', 'wallCabinet', { doors: 1, doorType: 'hinged' }))
        sameJson('a wall cabinet higher, shorter', rebuilt(back.simpledraw, 'i-RbWall0002'), sd('i-RbWall0002', 'wallCabinet', { doors: 1, doorType: 'hinged', height: 0.6, base: 1.5 }))
        c.count(9)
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
      // An item OFP cannot hold (a width of 0) is kept whole in the file, and goes
      // to the catch-all; an item with no centre likewise.
      id: 'items/no-core-form',
      run (c) {
        const r = roundTrips(drawing([item('i-NcFlat0001', 'sofa', 0, 0, 0, 0.9), item('i-NcSofa0001', 'sofa', 3, 0, 2, 0.9)]), 'a sofa of no width')
        check(show(list(r, 'items').map(x => x.id)) === show(['i-NcSofa0001']), `items in core: ${show(list(r, 'items').map(x => x.id))}`)
        const held = ((r.ofp.extensions as JsonObject).simpledraw as JsonObject).elements as JsonObject[]
        check(show(held.map(x => x.id)) === show(['i-NcFlat0001']), `held whole: ${show(held)}`)
        check(show(kept(r, 'other SimpleDraw-only detail')) === show(['i-NcFlat0001']), `the catch-all: ${show(r.report.sections[1].lines)}`)
        c.count(1)
      }
    },
    {
      // What this build does not convert yet is listed, never dropped: an item
      // hosted on a wall, an item of a type SimpleDraw has none for, and a worktop
      // that is no run of units (one over a single bed).
      id: 'items/not-converted-yet',
      run (c) {
        const back = importing(ofpFile({
          items: [
            { id: 'i-NyRadi0001', type: 'kitchenCabinet', width: 0.6, depth: 0.6, host: { wall: 'l-NyWall0001', position: 1, face: 'left' } },
            { id: 'i-NyTv000001', type: 'tv', position: [0, 3], width: 1, depth: 0.1 },
            { id: 'i-NyBed00001', type: 'bed', position: [0, 6], width: 1.4, depth: 2 }
          ],
          worktops: [{ id: 'worktop-1', polygon: { outer: rectangle(-0.7, 5, 0.7, 7) } }]
        }), 'what is not converted yet')
        check(show(back.notes.notConverted.map(n => [n.list, n.id]).sort()) === show([['items', 'i-NyRadi0001'], ['items', 'i-NyTv000001'], ['worktops', 'worktop-1']]), `not converted: ${show(back.notes.notConverted)}`)
        check(show(itemsOf(back.simpledraw).map(x => x.id)) === show(['i-NyBed00001']), `items written: ${show(itemsOf(back.simpledraw))}`)
        c.count(3)
      }
    }
  ]
}
