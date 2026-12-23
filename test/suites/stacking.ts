// Drawing order: the stacking cases the samples hold (test/expected/stacking.json),
// written from the mapping before this step's code; the predicate that back lines
// of one colour never disagree, each way; the overlap threshold either side; and
// the corrections for each layer. Expected values are worked out by hand from the
// mapping, never taken from the converter.

import { readPng } from '../lib/png.ts'
import { pngFrame, toPixel } from '../../tools/preview.ts'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { disagree, drawnOf, groupsOf, overlappingPairs, overlaps, placesOf, sdInFront, sharedArea, type Drawn, type DrawnSource } from '../../src/simpledraw/stacking.ts'
import { joinedWalls } from '../../src/simpledraw/sections/faces.ts'
import { shapeSize } from '../../src/simpledraw/sections/shapes.ts'
import { STACKING_SAMPLES } from '../../tools/scope-from-kinds.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import type { Vec } from '../../src/util/geometry.ts'

const show = (v: unknown): string => JSON.stringify(v)
const STACKING = 'test/expected/stacking.json'
const FORWARD = 'test/fixtures/simpledraw/forward'

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}

const LISTS = ['walls', 'openings', 'items', 'stairs', 'labels', 'shapes']
const elementsOf = (doc: JsonObject): JsonObject[] => LISTS.flatMap(k => (Array.isArray(doc[k]) ? doc[k] : []) as JsonObject[])

// The elements of an export as both apps draw them, independently of the export's
// own grouping: each OFP element with the SimpleDraw elements its residue names.
function drawnElements (sd: JsonObject, ofp: JsonObject): Drawn[] {
  const places = placesOf(loadSimpleDraw(sd).view)
  const sources: DrawnSource[] = []
  for (const list of LISTS) {
    ;((Array.isArray(ofp[list]) ? ofp[list] : []) as JsonObject[]).forEach((el, index) => {
      const own = places.get(el.id as string)
      if (own === undefined) return
      const ext = isJsonObject(el.extensions) && isJsonObject(el.extensions.simpledraw) ? el.extensions.simpledraw : {}
      const later = list === 'stairs' && Array.isArray(ext.ids) ? (ext.ids as string[]).map(id => places.get(id)!).filter(p => p !== undefined) : []
      sources.push({ list, index, core: el, sd: [own.el, ...later.map(p => p.el)], place: own.place, places: [own.place, ...later.map(p => p.place)] })
    })
  }
  return drawnOf(sources, (Array.isArray(ofp.walls) ? ofp.walls : []) as JsonObject[])
}

function sampleText (c: CaseContext, root: string, n: string): string {
  const rel = samplePaths(root).get(n)
  if (rel === undefined) fail(`there is no sample ${n}`)
  return c.readText(rel)
}

// ---- Drawings -------------------------------------------------------------------

const drawing = (data: JsonObject): JsonObject => ({
  name: 'Order', description: '', width: 40, height: 40, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const wallLine = (id: string, start: string, end: string, width: number, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: width > 0.15 ? 'externalWall' : 'internalWall', ...(width > 0.15 ? { fixedDirection: true } : {}), outsideWidth: width / 2, insideWidth: width / 2, ...extra })
const item = (id: string, itemType: string, x: number, y: number, width: number, length: number): JsonObject =>
  ({ id, type: 'item', itemType, x, y, angle: 0, draft: false, width, length, itemAttributes: {} })
// Two crossing walls, one along y = 0 and one along x = 2, sharing no point.
function crossing (a: { id: string, width: number, extra?: JsonObject }, b: { id: string, width: number, extra?: JsonObject }): JsonObject {
  return drawing({
    points: [point('p-CrossA0001', 0, 0), point('p-CrossA0002', 4, 0), point('p-CrossB0001', 2, -1), point('p-CrossB0002', 2, 1)],
    lines: [wallLine(a.id, 'p-CrossA0001', 'p-CrossA0002', a.width, a.extra), wallLine(b.id, 'p-CrossB0001', 'p-CrossB0002', b.width, b.extra)]
  })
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
const stackingOf = (doc: JsonObject, id: string): Json | undefined => {
  const el = elementsOf(doc).find(x => x.id === id)
  if (el === undefined) fail(`no element ${id}`)
  return el.stacking
}
function sameStacking (doc: JsonObject, want: Record<string, JsonObject>): void {
  for (const [id, st] of Object.entries(want)) {
    const got = stackingOf(doc, id) ?? {}
    if (canonicalJson(got) !== canonicalJson(st)) fail(`${id}'s stacking is ${show(got)}, not ${show(st)}`)
  }
}

// An OFP file of these walls, as another tool writes one.
const ofpWalls = (walls: JsonObject[]): JsonObject => ({
  openfloorplan: '0.0.1',
  metadata: { name: 'Order' },
  displayUnits: 'm',
  views: [{ id: 'simpledraw.canvas', bounds: [[-20, -20], [20, -20], [20, 20], [-20, 20]] }],
  defaultView: 'simpledraw.canvas',
  walls
})

// Two unit squares side by side, sharing a strip `w` wide: an area of `w` m².
const square = (x: number): Vec[][] => [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1]]]
const bare = (pieces: Vec[][]): Drawn => ({ list: 'items', index: 0, core: { id: 'x' }, pieces, layer: 4, size: 2, dark: 0, hue: -1, colour: '#000000', place: 0 })

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []
  for (const n of STACKING_SAMPLES) {
    const rel = samplePaths(s.root).get(n)
    if (rel === undefined) continue
    const key = rel.slice(rel.lastIndexOf('/') + 1, -'.json'.length)
    cases.push({
      // Each case: the elements named take exactly the stacking stated, and lie in
      // one group of overlapping elements; or, "no correction", neither takes any,
      // and the pair, if it overlaps, does not disagree.
      id: `sample/${n}/stacking`,
      run (c) {
        const all = c.readJson(STACKING) as Record<string, { ids: string[], expect: Record<string, JsonObject> | 'no correction' }[]>
        const list = all[key]
        if (!Array.isArray(list) || list.length === 0) fail(`${STACKING} has no cases for ${key}`)
        const text = sampleText(c, s.root, n)
        const r = exporting(text, `sample ${n}`)
        const drawn = drawnElements(JSON.parse(text) as JsonObject, r.ofp)
        const at = (id: string): number => {
          const i = drawn.findIndex(d => d.core.id === id)
          if (i < 0) fail(`sample ${n}: ${id} is not drawn`)
          return i
        }
        const groups = groupsOf(drawn, overlappingPairs(drawn))
        for (const k of list) {
          if (k.expect === 'no correction') {
            for (const id of k.ids) check(stackingOf(r.ofp, id) === undefined, `sample ${n}: ${id} has stacking ${show(stackingOf(r.ofp, id))}`)
            const [a, b] = k.ids.map(at)
            check(!(overlaps(drawn[a], drawn[b]) && disagree(drawn[a], drawn[b])), `sample ${n}: ${show(k.ids)} overlap and disagree`)
          } else {
            sameStacking(r.ofp, k.expect)
            const g = groups.find(x => x.members.includes(at(k.ids[0])))
            check(g !== undefined && k.ids.every(id => g.members.includes(at(id))), `sample ${n}: ${show(k.ids)} are not one group of overlapping elements`)
          }
          c.count(1)
        }
      }
    })
  }
  cases.push(
    {
      // A filled ellipse's size in the drawing order is scaled by its stored sweep taken
      // round the circle, (end − start) mod 360 made positive, 0 counting as a whole turn,
      // and absent angles 0 and 360; not by the drawn sweep. An unfilled one keeps its
      // whole size. Each is a 2 × 1 ellipse, of size 3.
      id: 'stacking/filled-arc-share',
      run (c) {
        const ellipse = (attrs: JsonObject): JsonObject => ({ id: 'i-ArcShare01', type: 'item', itemType: 'ellipse', x: 0, y: 0, angle: 0, width: 2, length: 1, draft: false, itemAttributes: { fillOpacity: 1, ...attrs } })
        for (const [what, attrs, want] of [
          ['a quarter', { angleStart: 0, angleEnd: 90 }, 0.75],
          ['a quarter drawn the other way', { angleStart: 0, angleEnd: -90 }, 2.25],
          ['a turn and a quarter', { angleStart: 0, angleEnd: 450 }, 0.75],
          ['two whole turns', { angleStart: 0, angleEnd: 720 }, 3],
          ['start and end the same', { angleStart: 90, angleEnd: 90 }, 3],
          ['no angles', {}, 3],
          ['no end', { angleStart: 270 }, 0.75],
          ['a quarter drawn the other way, unfilled', { angleStart: 0, angleEnd: -90, fillOpacity: 0 }, 3]
        ] as [string, JsonObject, number][]) {
          const got = shapeSize(ellipse(attrs))
          check(Math.abs(got - want) < 1e-12, `${what}: size ${got}, not ${want}`)
          c.count(1)
        }
      }
    },
    {
      // Two overlapping walls of one colour, 0.3 m and 0.1 m, no connection, their
      // ids in the order that makes OFP draw the wider on top: no stacking forward,
      // and no order line when another tool's file holds them. Another colour on
      // the narrower one does disagree, each way, so the check can fail.
      id: 'stacking/same-colour-different-width',
      run (c) {
        const same = roundTrip('two walls of one colour', crossing({ id: 'l-SameWide01', width: 0.3 }, { id: 'l-SameNarr01', width: 0.1 }))
        check(stackingOf(same, 'l-SameWide01') === undefined && stackingOf(same, 'l-SameNarr01') === undefined, 'walls of one colour were given stacking')
        const other = roundTrip('two walls of two colours', crossing({ id: 'l-SameWide01', width: 0.3 }, { id: 'l-SameNarr01', width: 0.1, extra: { color: '#ff0000' } }))
        check(stackingOf(other, 'l-SameNarr01') !== undefined, 'walls of two colours were given no stacking')
        const walls = (colour?: string): JsonObject[] => [
          { id: 'l-SameWide01', start: [0, 0], end: [4, 0], leftWidth: 0.15, rightWidth: 0.15 },
          { id: 'l-SameNarr01', start: [2, -1], end: [2, 1], leftWidth: 0.05, rightWidth: 0.05, ...(colour !== undefined ? { style: { stroke: colour } } : {}) }
        ]
        const oneColour = importing(ofpWalls(walls('#000000')), 'another tool\'s walls of one colour')
        check(oneColour.notes.order.length === 0, `walls of one colour reported as drawn in another order: ${show(oneColour.notes.order)}`)
        const twoColours = importOfp(ofpWalls(walls('#ff0000')))
        if (!twoColours.ok) fail(`another tool's walls of two colours: the import failed: ${twoColours.reason}`)
        check(show(twoColours.notes.order.map(o => o.id)) === show(['l-SameWide01', 'l-SameNarr01']), `walls of two colours: ${show(twoColours.notes.order)}`)
        check(twoColours.reportText.includes('2 elements drawn in a different order where they overlap'), `the report has no order line:\n${twoColours.reportText}`)
        c.count(1)
      }
    },
    {
      // A plain line with width is drawn by a wall's shader, so its colour is read as a
      // wall's when two lines' colours are compared: a plain line 0.3 m wide and a wall 0.1 m
      // wide crossing it, in the order in which SimpleDraw and OFP draw different colours
      // differently, both `rgb(255,0,0)` (or `" red"`, which a wall reads with its space
      // trimmed), are of one colour, and neither takes stacking; `rgb(0,0,255)` on the wall
      // differs, and does, so the check can fail.
      id: 'stacking/thick-line-colour-as-wall',
      run (c) {
        for (const [what, wallColour, lineColour, differ] of [
          ['rgb(255,0,0) on both', 'rgb(255,0,0)', 'rgb(255,0,0)', false],
          ['" red" on the line, red on the wall', 'red', ' red', false],
          ['rgb(0,0,255) on the wall', 'rgb(0,0,255)', 'rgb(255,0,0)', true]
        ] as [string, string, string, boolean][]) {
          const r = exporting(crossing({ id: 'l-SameWide01', width: 0.3, extra: { lineType: 'line', color: lineColour } }, { id: 'l-SameNarr01', width: 0.1, extra: { color: wallColour } }), what)
          const stacked = stackingOf(r.ofp, 'l-SameWide01') !== undefined || stackingOf(r.ofp, 'l-SameNarr01') !== undefined
          check(stacked === differ, `${what}: ${stacked ? '' : 'no '}stacking`)
          c.count(1)
        }
      }
    },
    {
      // Sharing just under the threshold, 1e-6 m², is touching: no group. The
      // two coffee tables of `overlap-touching`, turned 0.0001° and touching, are
      // not one group either.
      id: 'tolerance/overlap/inside',
      run (c) {
        for (const w of [0.999e-6, 0.9e-6]) {
          const a = sharedArea(square(0), square(1 - w))
          check(Math.abs(a - w) < 1e-12, `two squares sharing a strip ${w} wide share ${a} m²`)
          check(!overlaps(bare(square(0)), bare(square(1 - w))), `two squares sharing ${w} m² overlap`)
        }
        const text = c.readText(`${FORWARD}/overlap-touching.json`)
        const r = exporting(text, 'overlap-touching')
        const drawn = drawnElements(JSON.parse(text) as JsonObject, r.ofp)
        check(drawn.length === 2 && overlappingPairs(drawn).length === 0, `the touching tables: ${show(overlappingPairs(drawn))}, sharing ${drawn.length === 2 ? sharedArea(drawn[0].pieces, drawn[1].pieces) : '?'} m²`)
        c.count(3)
      }
    },
    {
      // Sharing more than 1e-6 m² is an overlap: a group. The two coffee tables of
      // `overlap-1mm` overlap by 1 mm and are one group; tied in both orders, the
      // later in front, they agree, so neither takes stacking.
      id: 'tolerance/overlap/outside',
      run (c) {
        for (const w of [1.001e-6, 0.001]) check(overlaps(bare(square(0)), bare(square(1 - w))), `two squares sharing ${w} m² do not overlap`)
        const text = c.readText(`${FORWARD}/overlap-1mm.json`)
        const r = exporting(text, 'overlap-1mm')
        const drawn = drawnElements(JSON.parse(text) as JsonObject, r.ofp)
        check(drawn.length === 2 && overlappingPairs(drawn).length === 1, `the overlapping tables: ${show(overlappingPairs(drawn))}`)
        check(!disagree(drawn[0], drawn[1]), 'the overlapping tables disagree')
        check(stackingOf(r.ofp, 'i-O1Table001') === undefined && stackingOf(r.ofp, 'i-O1Table002') === undefined, 'the overlapping tables were given stacking')
        c.count(3)
      }
    },
    {
      // A staircase and a sofa of one size (1.2 + 1.2 m): SimpleDraw draws the later
      // stored in front. Stair first, the sofa is in front, as OFP's bands have it:
      // nothing written. Sofa first, the stair is in front: it takes the items band
      // above the sofa. Apart, the sofa stored first still reads back in its place.
      // Each round-trips exactly with nothing noted.
      id: 'stacking/stair-and-item-tie',
      run (c) {
        const stair = (x: number): JsonObject => ({ ...item('i-TieStair01', 'staircase', x, 0, 1.2, 1.2), itemAttributes: { stairType: 'flight', treads: 6, height: 1 } })
        const sofa = item('i-TieSofa001', 'sofa', 0.5, 0, 1.2, 1.2)
        const stairFirst = roundTrip('a stair stored before a sofa it overlaps', drawing({ items: [stair(0), sofa] }))
        sameStacking(stairFirst, { 'i-TieStair01': {}, 'i-TieSofa001': {} })
        const sofaFirst = roundTrip('a sofa stored before a stair it overlaps', drawing({ items: [sofa, stair(0)] }))
        sameStacking(sofaFirst, { 'i-TieStair01': { band: 'items', order: 1 }, 'i-TieSofa001': {} })
        const apart = roundTrip('a sofa stored before a stair apart from it', drawing({ items: [sofa, stair(5)] }))
        sameStacking(apart, { 'i-TieStair01': {}, 'i-TieSofa001': {} })
        c.count(3)
      }
    },
    {
      // A drawing of 60 items and a text, reduced from several samples merged, where
      // SimpleDraw's ranking goes round: a bed in front of a filled oblong a little
      // smaller, which ties with a grid and, later, is in front of it, which is smaller
      // than the bed. Ranked by a sort alone, two beds came behind the grid they overlap,
      // and the export's own file failed its write-time check. Now it converts, and the
      // file read back reports as drawn in another order only the pair the export lists:
      // a bed between the oblong's fill and its outline.
      id: 'stacking/ranking-goes-round',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/order-ranking-cycle.json`), 'a drawing whose ranking goes round')
        const listed = r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes('drawn in a different order')).flatMap(l => l.ids)
        check(show([...listed].sort()) === show(['i-4PxW0Gk9Z7', 'i-X9DyVXouKr']), `the export lists ${show(listed)}`)
        const back = importing(r.bytes, 'the drawing whose ranking goes round, read back')
        const order = back.notes.order.map(o => o.id)
        check(show([...order].sort()) === show(['i-4PxW0Gk9Z7', 'i-X9DyVXouKr']), `read back, drawn in another order: ${show(order)}`)
        c.count(1)
      }
    },
    {
      // A bed 1.65 × 1.6 (3.25), a filled trapezoid 1.6 × 1.6 (3.2) and a filled grid
      // 1.7 × 1.55 (3.25), all overlapping, the bed stored first. SimpleDraw ranks the
      // bed against the shapes' fills, a little behind, so in front of both; the grid's
      // lines, which are not a fill, by size, the bed tying and stored earlier, so in
      // front of the bed; and the trapezoid, smaller, in front of the grid's lines. That
      // goes round, so no order holds it, and the export lists the grid's lines. Read
      // back, the file reports as drawn in another order exactly what the export lists,
      // the grid's lines among them, ranked as the export ranks them: the grid's
      // element at its place in the group.
      id: 'stacking/grid-lines-go-round',
      run (c) {
        const attrs = { lineWidth: 0.01, strokeColor: '#000000', strokeStyle: 'solid', fillColor: '#888888', fillOpacity: 1 }
        const file = drawing({
          items: [
            { ...item('i-RoundBed01', 'bed', 0.3, 0.6, 1.65, 1.6), itemAttributes: { height: 0.5 } },
            { ...item('i-RoundTrap1', 'trapezoid', 0.3, 1, 1.6, 1.6), itemAttributes: { form: 'trapezoid', topWidth: 0.96, topOffset: 0, symmetric: true, ...attrs } },
            { ...item('i-RoundGrid1', 'grid', 0.6, 0.1, 1.7, 1.55), itemAttributes: { ...attrs, columns: 3, rows: 2, dashScale: 3, differentInnerLines: false } }
          ],
          texts: []
        })
        const r = exporting(file, 'a bed, a trapezoid and a grid whose ranking goes round')
        const listed = r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes('drawn in a different order')).flatMap(l => l.ids).sort()
        check(['i-RoundGrid1.c1', 'i-RoundGrid1.c2'].every(id => listed.includes(id)), `the export lists ${show(listed)}`)
        const back = importing(r.bytes, 'the bed, trapezoid and grid, read back')
        sameFile('the bed, trapezoid and grid, read back', back.simpledraw, file)
        check(show(back.notes.order.map(o => o.id).sort()) === show(listed), `read back, drawn in another order: ${show(back.notes.order.map(o => o.id))}`)
        // A filled arc beside a sofa it overlaps: its fill, behind it in its group, is read
        // back at that place, so nothing is drawn in another order.
        const arc = drawing({
          items: [
            item('i-RoundSofa1', 'sofa', 0.2, 0.3, 1, 0.8),
            { ...item('i-RoundArc01', 'ellipse', 0, 0, 2, 2), itemAttributes: { ...attrs, angleStart: 0, angleEnd: 180, outlinePosition: 'inside' } }
          ],
          texts: []
        })
        roundTrip('a sofa and a filled arc', arc)
        c.count(2)
      }
    },
    {
      // A staircase of two parts, A 1 × 3 (width + length 4) and B 1 × 0.6 (1.6),
      // chained straight on, and a sofa 1.2 × 1.2 (2.4). SimpleDraw ranks each part
      // as an item of its own. Over B only, the sofa is behind B: the staircase goes
      // above it in the items band. Over A only (the sizes swapped), the sofa is in
      // front, as OFP's bands have it: nothing written. Over both, A is behind the
      // sofa and B in front, which one order cannot hold: the staircase and the sofa
      // are listed, ranked by the first part, A, so the sofa takes `order: 1`, and
      // the import reports both. Each part has its own place for exact ties. Each
      // round-trips exactly.
      id: 'stacking/staircase-parts',
      run (c) {
        const part = (id: string, y: number, length: number, attrs: JsonObject): JsonObject =>
          ({ id, type: 'item', itemType: 'staircase', x: 0, y, angle: 0, draft: false, width: 1, length, itemAttributes: attrs })
        const sofa = (y: number): JsonObject => item('i-PartsSofa1', 'sofa', 0, y, 1.2, 1.2)
        const bigFirst = [part('i-PartsStA01', 0, 3, { height: 1.2, treads: 6 }), part('i-PartsStB01', 1.8, 0.6, { height: 0.4, treads: 2, base: 1.2 })]
        const smallFirst = [part('i-PartsStA01', 0, 0.6, { height: 0.4, treads: 2 }), part('i-PartsStB01', 1.8, 3, { height: 1.2, treads: 6, base: 0.4 })]
        const lines = (r: ReturnType<typeof exporting>): string[] => r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes('different order')).flatMap(l => [l.text, ...(l.ids ?? [])])
        // Over B only: B spans y 1.5 to 2.1, the sofa 1.8 to 3.0.
        const overB = roundTrip('a sofa over the small second part', drawing({ items: [...bigFirst, sofa(2.4)] }))
        const stairs = (Array.isArray(overB.stairs) ? overB.stairs : []) as JsonObject[]
        check(stairs.length === 1, `not one staircase: ${show(stairs.map(x => x.id))}`)
        sameStacking(overB, { 'i-PartsStA01': { band: 'items', order: 1 }, 'i-PartsSofa1': {} })
        // A stool 0.8 × 0.8 (1.6, B's size) over B only, stored between A and B: an
        // exact tie, which the later stored, B, wins, so the staircase goes above it.
        const tie = roundTrip('a stool tied with the second part', drawing({ items: [bigFirst[0], item('i-PartsStool', 'coffeeTable', 0, 2, 0.8, 0.8), bigFirst[1]] }))
        sameStacking(tie, { 'i-PartsStA01': { band: 'items', order: 1 }, 'i-PartsStool': {} })
        // Over the large second part only: B spans y 0.3 to 3.3, the sofa 3.0 to 4.2.
        const overLarge = roundTrip('a sofa over the large second part', drawing({ items: [...smallFirst, sofa(3.6)] }))
        sameStacking(overLarge, { 'i-PartsStA01': {}, 'i-PartsSofa1': {} })
        // Over A, and grazing B by a strip 1e-7 m deep (1e-7 m², no more than the
        // overlap threshold): only A's overlap counts, and the sofa, smaller than A,
        // is in front of it, as OFP draws it, so nothing is written or listed, though
        // B, smaller than the sofa, would be in front of it.
        const graze = exporting(drawing({ items: [...bigFirst, item('i-PartsSofa1', 'sofa', 0, 1.00000005, 1.2, 1.0000001)] }), 'a sofa over A, grazing B')
        sameStacking(graze.ofp, { 'i-PartsStA01': {}, 'i-PartsSofa1': {} })
        check(lines(graze).length === 0, `a sofa over A, grazing B: ${show(lines(graze))}`)
        // Over both: A spans y -1.5 to 1.5, B 1.5 to 2.1, the sofa 1.0 to 2.2.
        const file = drawing({ items: [...bigFirst, sofa(1.6)] })
        const r = exporting(file, 'a sofa over both parts')
        sameStacking(r.ofp, { 'i-PartsStA01': { band: 'items' }, 'i-PartsSofa1': { order: 1 } })
        check(show(lines(r)) === show(["2 elements drawn in a different order where they overlap, because SimpleDraw draws one between two parts of the other: a staircase's flights, or a shape's fill and outline", 'i-PartsStA01', 'i-PartsSofa1']), `the report: ${show(lines(r))}`)
        const back = importing(r.bytes, 'a sofa over both parts')
        sameFile('a sofa over both parts', back.simpledraw, file)
        check(show(back.notes.order.map(o => o.id)) === show(['i-PartsStA01', 'i-PartsSofa1']), `the import's order notes: ${show(back.notes.order)}`)
        // The write-time check holds the import to exactly the elements the export listed.
        check(notesProblems(back.notes, { order: ['i-PartsStA01', 'i-PartsSofa1'] }).length === 0, 'the listed elements are not accepted')
        check(notesProblems(back.notes, { order: ['i-PartsStA01'] }).length > 0, 'an element not listed is accepted')
        check(notesProblems(back.notes, { order: ['i-PartsStA01', 'i-PartsSofa1', 'i-PartsNone1'] }).length > 0, 'a listed element the import does not report is accepted')
        c.count(5)
      }
    },
    {
      // A door 0.9 m wide at 3 m along a 6 m wall, 0.1 m each side, its leaf 0.9 m
      // swinging to the left from the start jamb at x = 2.55 on the left face
      // (y = 0.1), in another tool's file. SimpleDraw draws doors over items, OFP
      // below them, so a chair the swing covers is reported with the door; one it
      // misses is not. The swing is the leaf's quarter circle about its hinge:
      // hinged at the end jamb (3.45, 0.1), it misses a 0.2 m chair whose nearest
      // corner (2.75, 0.8) is 0.99 m away; open 30°, it misses a chair at 74.7° or
      // more from the wall; inset 0.15 m, the hinge is at y = -0.05 and the leaf
      // reaches y = 0.85, short of a 0.1 m chair from y = 0.93.
      id: 'stacking/door-swings',
      run (c) {
        const file = (door: JsonObject, at: [number, number], size: number): JsonObject => ({
          ...ofpWalls([{ id: 'l-SwingWall1', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }]),
          openings: [{ id: 'li-SwingDoor', wall: 'l-SwingWall1', kind: 'door', position: 3, width: 0.9, ...door }],
          items: [{ id: 'i-SwingChair', type: 'sofa', position: at, width: size, depth: size }]
        })
        const cases: [string, JsonObject, [number, number], number, boolean][] = [
          ['hinged at the start', { hingeEnd: 'start' }, [2.65, 0.9], 0.2, true],
          ['hinged at the end', { hingeEnd: 'end' }, [2.65, 0.9], 0.2, false],
          ['open 90°', { hingeEnd: 'start', openAngle: 90 }, [2.6, 0.75], 0.2, true],
          ['open 30°', { hingeEnd: 'start', openAngle: 30 }, [2.6, 0.75], 0.2, false],
          ['inset 0', { hingeEnd: 'start', inset: 0 }, [2.65, 0.98], 0.1, true],
          ['inset 0.15 m', { hingeEnd: 'start', inset: 0.15, insetFace: 'left' }, [2.65, 0.98], 0.1, false]
        ]
        for (const [what, door, at, size, covered] of cases) {
          const r = importOfp(file(door, at, size))
          if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
          const want = covered ? ['li-SwingDoor', 'i-SwingChair'] : []
          check(show(r.notes.order.map(o => o.id)) === show(want), `${what}: ${show(r.notes.order)}, not ${show(want)}`)
        }
        c.count(cases.length)
      }
    },
    {
      // A text of two lines, "Kitchen" and "X", at fontSize 0.25: its drawn size is
      // 0.25 × (42 / 23.583984375) × 11.2 / 11.7 = 0.4262 m, so its box is
      // 7 × 0.55 × 0.4262 = 1.641 m wide and two lines, 0.852 m, tall, from y = -0.426
      // to 0.426. A 0.1 m stool at y 0.28 to 0.38 lies in the second line only.
      // SimpleDraw puts the stool (0.2) in front of the text (2.49); OFP's labels
      // band is above items.
      id: 'stacking/text-lines',
      run (c) {
        const r = roundTrip('a stool under a text\'s second line', drawing({
          items: [item('i-LinesStool', 'coffeeTable', 0, 0.33, 0.1, 0.1)],
          texts: [{ id: 't-LinesText1', type: 'text', x: 0, y: 0, angle: 0, draft: false, content: 'Kitchen\nX', fontSize: 0.25, color: '#000000' }]
        }))
        sameStacking(r, { 't-LinesText1': { band: 'items' }, 'i-LinesStool': { order: 1 } })
        c.count(1)
      }
    },
    {
      // Two doors or windows never disagree: SimpleDraw gives no order among them.
      id: 'stacking/openings-never-disagree',
      run (c) {
        const window = (id: string, position: number): JsonObject => ({ id, type: 'lineItem', itemType: 'window', line: 'l-TwoWins001', position, anchorPoint: 'p-TwoWins00a', width: 1, draft: false, itemAttributes: { width: 1, offset: 0, segments: 1 } })
        const r = roundTrip('two windows that share 0.1 m', drawing({
          points: [point('p-TwoWins00a', 0, 0), point('p-TwoWins00b', 6, 0)],
          lines: [wallLine('l-TwoWins001', 'p-TwoWins00a', 'p-TwoWins00b', 0.2)],
          lineItems: [window('li-ZWindow0001', 1.5), window('li-AWindow0001', 2.4)]
        }))
        sameStacking(r, { 'li-ZWindow0001': {}, 'li-AWindow0001': {} })
        c.count(1)
      }
    },
    {
      // The converter takes the later of two shapes of one size to be in front. In sample
      // 26's picture, where the two equal rectangles overlap, the fill is the later one's
      // (#9999ff, not #ff9999), and the earlier one's right and bottom edges run across it.
      id: 'stacking/exact-tie-picture',
      run (c) {
        const base = 'test/fixtures/simpledraw/samples/26-drawing-order'
        const file = JSON.parse(c.readText(`${base}.json`)) as JsonObject
        const items = (file.data as JsonObject).items as JsonObject[]
        check(items[0].id === 'i-fj6hDdjSH9' && items[1].id === 'i-I_hSNtIcvX', 'sample 26 does not begin with its two rectangles')
        const png = readPng(c.readFixture(`${base}.png`))
        const frame = pngFrame(file.width as number, png.width, png.height)
        const colour = (x: number, y: number): string => {
          const at = toPixel(frame, [x, y]).map(Math.floor)
          return `#${[0, 1, 2].map(k => png.rgb[(at[1] * png.width + at[0]) * 3 + k].toString(16).padStart(2, '0')).join('')}`
        }
        for (const [what, x, y, want] of [
          ['the earlier one alone', -2, 0.7, '#ff9999'], ['the later one alone', 1.3, 0.2, '#9999ff'], ['the overlap', -1, -0.3, '#9999ff'],
          ['the earlier one\'s right edge in the overlap', 0.495, 0.2, '#000000'], ['its bottom edge there', -1, -0.995, '#000000']
        ] as const) check(colour(x, y) === want, `${what} is ${colour(x, y)}, not ${want}`)
        c.count(1)
      }
    },
    {
      // A text a little larger than the item under it is still in front of the item's
      // fill, which lies 0.001 behind it: over a 1 x 1 m item, of size 2, up to a size
      // of 2.093. Ten characters are 5.5 em long and 1 em tall, and `fontSize` f is
      // drawn at an em of 1.72690 f, so f 0.182 is 2.043 and f 0.190 is 2.133.
      id: 'stacking/text-near-tie',
      run (c) {
        const over = (fontSize: number): JsonObject => drawing({
          items: [item('i-NearTie001', 'bed', 0, 0, 1, 1)],
          texts: [{ id: 't-NearTie001', type: 'text', x: 0, y: 0, draft: false, content: 'ten  chars', fontSize, angle: 0, color: '#000000' }]
        })
        sameStacking(roundTrip('a text within the near tie', over(0.182)), { 'i-NearTie001': {}, 't-NearTie001': {} })
        sameStacking(roundTrip('a text beyond it', over(0.19)), { 'i-NearTie001': { order: 1 }, 't-NearTie001': { band: 'items' } })
        c.count(2)
      }
    },
    {
      // Back walls of one width and different colours, ranked by SimpleDraw's rules
      // (FR answer 5: the narrower, then the darker, then by hue; darkness the mean
      // of red, green and blue): in each pair OFP's ids put the second on top and
      // SimpleDraw the first, so the first takes `order: 1`.
      // - #ff0000 (mean 85) is darker than #606060 (96).
      // - #00ff80 and #ff0080 are equally dark (127.67); hues 150.1° and 329.9°
      //   (-30.1° wrapped into 0–360), so the green is in front.
      // - #f00 is #ff0000: mean 85, hue 0°; #fe0100 also has mean 85, hue 0.236°.
      // - #ff000080 ranks as black (mean 0, no hue), darker than #404040 (64): the
      //   key reads only #rgb and #rrggbb, not the first six digits of one with an
      //   alpha.
      // - 0.2 m on the outside only is narrower than 0.3 m on the inside only.
      id: 'stacking/back-line-colours',
      run (c) {
        const pairs: [string, JsonObject, JsonObject][] = [
          ['mean darkness', { id: 'l-E16ARed001', color: '#ff0000' }, { id: 'l-E16ZGry001', color: '#606060' }],
          ['hue wrapped', { id: 'l-E17AGrn001', color: '#00ff80' }, { id: 'l-E17ZPnk001', color: '#ff0080' }],
          ['#rgb', { id: 'l-E18AShort1', color: '#f00' }, { id: 'l-E18ZLong01', color: '#fe0100' }],
          ['alpha', { id: 'l-E19ARed001', color: '#ff000080' }, { id: 'l-E19ZGry001', color: '#404040' }],
          ['both widths', { id: 'l-E29AThin01', outsideWidth: 0.2, insideWidth: 0 }, { id: 'l-E29ZWide01', outsideWidth: 0, insideWidth: 0.3, color: '#ff0000' }]
        ]
        for (const [what, a, b] of pairs) {
          const wall = (w: JsonObject, start: string, end: string): JsonObject => {
            const { id, ...rest } = w
            const l = wallLine(id as string, start, end, 0.1, rest)
            if (rest.outsideWidth !== undefined || rest.insideWidth !== undefined) {
              const o = (rest.outsideWidth ?? 0) as number
              const i = (rest.insideWidth ?? 0) as number
              delete l.outsideWidth
              delete l.insideWidth
              if (o > 0) l.outsideWidth = o
              if (i > 0) l.insideWidth = i
              l.lineType = o + i > 0.15 ? 'externalWall' : 'internalWall'
              if (o + i > 0.15) l.fixedDirection = true
              else delete l.fixedDirection
            }
            return l
          }
          const r = roundTrip(what, drawing({
            points: [point('p-CrossA0001', 0, 0), point('p-CrossA0002', 4, 0), point('p-CrossB0001', 2, -1), point('p-CrossB0002', 2, 1)],
            lines: [wall(a, 'p-CrossA0001', 'p-CrossA0002'), wall(b, 'p-CrossB0001', 'p-CrossB0002')]
          }))
          sameStacking(r, { [a.id as string]: { order: 1 }, [b.id as string]: {} })
        }
        c.count(pairs.length)

        // A wall colour that names nothing draws white but ranks as black: in front of
        // grey; tied with black, so the later is in front, and the two differ; one
        // body with white, so not ordered. Its core stroke is white, and the stored
        // value is listed.
        const invalid = { color: 'notacolour' }
        const grey = roundTrip('an unknown colour over grey', crossing({ id: 'l-AInvld001', width: 0.1, extra: invalid }, { id: 'l-ZGrey0001', width: 0.1, extra: { color: '#808080' } }))
        sameStacking(grey, { 'l-AInvld001': { order: 1 }, 'l-ZGrey0001': {} })
        const stroke = elementsOf(grey).find(x => x.id === 'l-AInvld001')?.style
        check(show(stroke) === show({ stroke: '#ffffff' }), `the unknown colour's stroke is ${show(stroke)}`)
        sameStacking(roundTrip('an unknown colour tied with black', crossing({ id: 'l-ZInvld001', width: 0.1, extra: invalid }, { id: 'l-ABlack001', width: 0.1, extra: { color: '#000000' } })),
          { 'l-ABlack001': { order: 1 }, 'l-ZInvld001': {} })
        sameStacking(roundTrip('an unknown colour over white', crossing({ id: 'l-AInvld002', width: 0.1, extra: invalid }, { id: 'l-ZWhite001', width: 0.1, extra: { color: '#ffffff' } })),
          { 'l-AInvld002': {}, 'l-ZWhite001': {} })
        const listed = exporting(crossing({ id: 'l-AInvld001', width: 0.1, extra: invalid }, { id: 'l-ZGrey0001', width: 0.1, extra: { color: '#808080' } }), 'an unknown colour, reported')
        check(listed.report.sections[1].lines.some(l => l.text.includes('other SimpleDraw-only detail') && (l.ids ?? []).includes('l-AInvld001')), `an unknown colour is not listed: ${listed.reportText}`)
        // A stored null is no colour at all, as the app reads it: the black of an
        // absent one, so no stroke, ranked as black.
        const nul = roundTrip('a null colour', crossing({ id: 'l-ANull0001', width: 0.1, extra: { color: null } }, { id: 'l-ZGrey0001', width: 0.1, extra: { color: '#808080' } }))
        check(elementsOf(nul).find(x => x.id === 'l-ANull0001')?.style === undefined, `a null colour's style is ${show(elementsOf(nul).find(x => x.id === 'l-ANull0001')?.style)}`)
        sameStacking(nul, { 'l-ANull0001': { order: 1 }, 'l-ZGrey0001': {} })

        // Front lines have no colour ordering: of one width, the later (blue) is in
        // front, though red ranks before blue among back lines; OFP's ids put red in
        // front, so blue is ordered over it.
        const front = roundTrip('front lines red and blue', crossing(
          { id: 'l-ZRed00001', width: 0.1, extra: { color: '#ff0000', displayLayer: 'front' } },
          { id: 'l-ABlue0001', width: 0.1, extra: { color: '#0000ff', displayLayer: 'front' } }))
        const fr = (stackingOf(front, 'l-ZRed00001') ?? {}) as JsonObject
        const fb = (stackingOf(front, 'l-ABlue0001') ?? {}) as JsonObject
        check(((fb.order ?? 0) as number) > ((fr.order ?? 0) as number) && fb.band === fr.band, `front lines: red ${show(fr)}, blue ${show(fb)}`)
        // Front lines are ordered by width, as back lines are: the 0.1 m line is in
        // front of the 0.3 m one stored after it, which OFP's ids would put on top. Of
        // one colour, they are one body, and neither is ordered.
        const front2 = (colour: string): JsonObject => crossing(
          { id: 'l-AThinFr001', width: 0.1, extra: { displayLayer: 'front' } },
          { id: 'l-ZWideFr001', width: 0.3, extra: { displayLayer: 'front', color: colour } })
        sameStacking(roundTrip('front lines of one colour', front2('#000000')), { 'l-AThinFr001': {}, 'l-ZWideFr001': {} })
        const widths = roundTrip('front lines 0.1 and 0.3 m wide', front2('#0000ff'))
        const ft = (stackingOf(widths, 'l-AThinFr001') ?? {}) as JsonObject
        const fw = (stackingOf(widths, 'l-ZWideFr001') ?? {}) as JsonObject
        check(((ft.order ?? 0) as number) > ((fw.order ?? 0) as number) && ft.band === fw.band, `front lines of two widths: thin ${show(ft)}, wide ${show(fw)}`)

        // Plain lines. A front one keeps its own band, above the items and below the
        // figures of dimensions, unless a front wall in its group takes it to `front`. A
        // back one in a group that disagrees goes to the walls' band, under the items.
        const rug = item('i-LineRug001', 'sofa', 2, 0, 3, 3)
        const withLines = (lines: JsonObject[]): JsonObject => drawing({
          points: [point('p-LnA0000001', 0, 0), point('p-LnA0000002', 4, 0), point('p-LnB0000001', 2, -1), point('p-LnB0000002', 2, 1)], lines, items: [rug]
        })
        const plainLine = (id: string, start: string, end: string, extra: JsonObject): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType: 'line', outsideWidth: 0.05, insideWidth: 0.05, ...extra })
        const back = plainLine('l-LnBack0001', 'p-LnA0000001', 'p-LnA0000002', { displayLayer: 'back' })
        const over = plainLine('l-LnFront001', 'p-LnB0000001', 'p-LnB0000002', { displayLayer: 'front', color: '#ff0000' })
        sameStacking(roundTrip('a back and a front plain line over a sofa', withLines([back, over])), { 'l-LnBack0001': { band: 'walls' }, 'l-LnFront001': {}, 'i-LineRug001': {} })
        sameStacking(roundTrip('a front plain line over a front wall', withLines([wallLine('l-LnWall0001', 'p-LnA0000001', 'p-LnA0000002', 0.2, { displayLayer: 'front' }), over])),
          { 'l-LnWall0001': { band: 'front' }, 'l-LnFront001': { band: 'front', order: 1 }, 'i-LineRug001': {} })

        // A wall of no width is a hairline at its layer's place, the nearest line in
        // it: a back one behind every item, a front one in front of every item, and
        // in front of a wider back wall it runs across.
        const hairline = (layer: JsonObject): JsonObject => drawing({
          points: [point('p-HairS00001', 0, 0), point('p-HairE00001', 4, 0)],
          lines: [wallLine('l-HairWall01', 'p-HairS00001', 'p-HairE00001', 0, layer)],
          items: [item('i-HairSofa01', 'sofa', 2, 0, 2, 0.9)]
        })
        check((stackingOf(roundTrip('a front hairline over a sofa', hairline({ displayLayer: 'front' })), 'l-HairWall01') as JsonObject | undefined)?.band === 'front', 'a front hairline over a sofa is not in the front band')
        sameStacking(roundTrip('a back hairline under a sofa', hairline({})), { 'l-HairWall01': {}, 'i-HairSofa01': {} })
        sameStacking(roundTrip('a hairline across a wider wall', crossing({ id: 'l-AHair0001', width: 0, extra: { color: '#ff0000' } }, { id: 'l-ZWide0001', width: 0.3 })),
          { 'l-AHair0001': { order: 1 }, 'l-ZWide0001': {} })
        // A hairline lying exactly along a staircase's edge only touches it, as a wall
        // with a width would: neither is ordered. One just inside it overlaps it.
        const stair = { id: 'i-EdgeStair1', type: 'item', itemType: 'staircase', x: 0, y: 0, angle: 0, draft: false, width: 1, length: 3, itemAttributes: { height: 2.4, treads: 12 } }
        const along = (x: number): JsonObject => roundTrip(`a hairline at x = ${x}`, drawing({
          points: [point('p-EdgeA00001', x, -2), point('p-EdgeB00001', x, 2)],
          lines: [wallLine('l-EdgeHair01', 'p-EdgeA00001', 'p-EdgeB00001', 0)],
          items: [stair]
        }))
        sameStacking(along(0.5), { 'l-EdgeHair01': {}, 'i-EdgeStair1': {} })
        check(stackingOf(along(0.49), 'i-EdgeStair1') !== undefined, 'a hairline just inside a staircase does not overlap it')
        // Two hairlines never overlap, even lying along each other: red and grey, which
        // would be ordered as crossing walls of width, are not.
        sameStacking(roundTrip('two hairlines along each other', drawing({
          points: [point('p-AlongA0001', 0, 0), point('p-AlongA0002', 4, 0), point('p-AlongB0001', 1, 0), point('p-AlongB0002', 3, 0)],
          lines: [wallLine('l-E16ARed001', 'p-AlongA0001', 'p-AlongA0002', 0, { color: '#ff0000' }), wallLine('l-E16ZGry001', 'p-AlongB0001', 'p-AlongB0002', 0, { color: '#606060' })]
        })), { 'l-E16ARed001': {}, 'l-E16ZGry001': {} })

        // A wall with a width is cut at its doors, so a front wall does not overlap a
        // door in it, and neither is ordered.
        const cut = roundTrip('a door in a front wall', drawing({
          points: [point('p-CutS000001', 0, 0), point('p-CutE000001', 4, 0)],
          lines: [wallLine('l-CutWall001', 'p-CutS000001', 'p-CutE000001', 0.3, { displayLayer: 'front' })],
          lineItems: [{ id: 'li-CutDoor01', type: 'lineItem', itemType: 'door', line: 'l-CutWall001', position: 2, anchorPoint: 'p-CutS000001', width: 0.9, draft: false, itemAttributes: { width: 0.9, hinge: 'left', opening: 'inward', offset: 0 } }]
        }))
        sameStacking(cut, { 'l-CutWall001': {}, 'li-CutDoor01': {} })
        // A wall of no width is not cut: a front hairline is drawn over a door in it,
        // so it is put in the front band.
        const uncut = roundTrip('a door in a front hairline', drawing({
          points: [point('p-CutS000001', 0, 0), point('p-CutE000001', 4, 0)],
          lines: [wallLine('l-CutWall001', 'p-CutS000001', 'p-CutE000001', 0, { displayLayer: 'front' })],
          lineItems: [{ id: 'li-CutDoor01', type: 'lineItem', itemType: 'door', line: 'l-CutWall001', position: 2, anchorPoint: 'p-CutS000001', width: 0.9, draft: false, itemAttributes: { width: 0.9, hinge: 'left', opening: 'inward', offset: 0 } }]
        }))
        check((stackingOf(uncut, 'l-CutWall001') as JsonObject | undefined)?.band === 'front', `a door in a front hairline: ${show(stackingOf(uncut, 'l-CutWall001'))}`)

        // An exact tie between a text and an item: the text is in front of the item's
        // fill, whichever is stored later. (Layer 4 is items, stairs and texts.)
        const tied = (list: string, place: number): Drawn => ({ list, index: 0, core: { id: list }, pieces: [], layer: 4, size: 2, dark: 0, hue: -1, colour: '#000000', place })
        check(sdInFront(tied('labels', 1), tied('items', 9)) && !sdInFront(tied('items', 9), tied('labels', 1)), 'a text tied with a later item is not in front of it')
        check(sdInFront(tied('labels', 9), tied('items', 1)) && !sdInFront(tied('items', 1), tied('labels', 9)), 'a text tied with an earlier item is not in front of it')
      }
    },
    {
      // Wall bodies as OFP joins them. W runs (0, 0) to (4, 0), 0.1 m a side.
      // - Two corners at one end (X and Y, both leaving it): the end stays square,
      //   (4, ±0.1), though X alone would mitre W's right face to (4.1, -0.1).
      // - A T and a corner at one end: square too, though the T alone would take W
      //   to its host's near face at x = 4.2.
      // - A corner of nearly collinear walls of different widths, W 0.1 + 0.3 and V
      //   0.1 + 0.1 turning 2.5e-5 rad: the right faces cross about 8 km back, so
      //   the face's end is there. The face keeps that mitre; the body cuts it
      //   square, as 7.5 × 0.3 m is far shorter, so a wall 500 m away is not
      //   reported as overlapping it.
      id: 'stacking/joined-bodies',
      run (c) {
        const W = { id: 'l-BodyW00001', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }
        const two = joinedWalls([
          { ...W, connections: [{ at: 'end', to: 'l-BodyX00001', toEnd: 'start' }, { at: 'end', to: 'l-BodyY00001', toEnd: 'start' }] },
          { id: 'l-BodyX00001', start: [4, 0], end: [4, 4], leftWidth: 0.1, rightWidth: 0.1 },
          { id: 'l-BodyY00001', start: [4, 0], end: [4, -4], leftWidth: 0.1, rightWidth: 0.1 }
        ]).get('l-BodyW00001')
        check(two !== undefined && show(two.left[1]) === show([4, 0.1]) && show(two.right[1]) === show([4, -0.1]), `two corners at one end: ${show(two)}`)
        const tee = joinedWalls([
          { ...W, connections: [{ at: 'end', to: 'l-BodyH00001' }, { at: 'end', to: 'l-BodyX00001', toEnd: 'start' }] },
          { id: 'l-BodyX00001', start: [4, 0], end: [4, 4], leftWidth: 0.1, rightWidth: 0.1 },
          { id: 'l-BodyH00001', start: [4.3, -2], end: [4.3, 2], leftWidth: 0.1, rightWidth: 0.1 }
        ]).get('l-BodyW00001')
        check(tee !== undefined && show(tee.left[1]) === show([4, 0.1]) && show(tee.right[1]) === show([4, -0.1]), `a T and a corner at one end: ${show(tee)}`)
        const spikeWalls: JsonObject[] = [
          { id: 'l-BodyW00002', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.3, connections: [{ at: 'end', to: 'l-BodyV00002', toEnd: 'start' }] },
          { id: 'l-BodyV00002', start: [4, 0], end: [8, 0.0001], leftWidth: 0.1, rightWidth: 0.1 }
        ]
        const spike = joinedWalls(spikeWalls).get('l-BodyW00002')
        // W's right face, y = -0.3, meets V's, y = -0.1 + 2.5e-5 (x - 4), at x = -7996.
        check(spike !== undefined && Math.abs(spike.right[1][0] + 7996) < 0.01, `the mitred face: ${show(spike?.right)}`)
        check(spike !== undefined && show(spike.body.map(p => p[0])) === show([0, 4, 4, 0]), `the body: ${show(spike?.body)}`)
        const far = importOfp(ofpWalls([...spikeWalls, { id: 'l-BodyFar001', start: [-500, -5], end: [-500, 5], leftWidth: 0.05, rightWidth: 0.05, style: { stroke: '#ff0000' } }]))
        if (!far.ok) fail(`the import failed: ${far.reason}`)
        check(far.notes.order.length === 0, `a wall 500 m away reported: ${show(far.notes.order)}`)
        c.count(4)
      }
    },
    {
      // The corrections, layer by layer, each round-tripping exactly and imported
      // back with no order line: a front wall over an item takes the front band; two
      // back walls of different colours, the narrower in front, are ranked; a
      // colour name ranks as black with no hue, so a `white` wall is darker than a
      // grey one; at equal width and darkness the lower hue is in front; a text
      // larger than the item under it goes behind it in the items band; a door's
      // swing over an item puts the door above it in the items band; OFP's areas
      // are compared rounded.
      id: 'stacking/forward-rules',
      run (c) {
        // A front wall across a sofa: SimpleDraw draws it over the sofa, OFP's walls
        // band is below items.
        const front = roundTrip('a front wall across a sofa', drawing({
          points: [point('p-FrontW0001', 0, 0), point('p-FrontW0002', 4, 0)],
          lines: [wallLine('l-FrontWall1', 'p-FrontW0001', 'p-FrontW0002', 0.1, { displayLayer: 'front' })],
          items: [item('i-FrontSofa1', 'sofa', 2, 0, 2, 0.9)]
        }))
        sameStacking(front, { 'l-FrontWall1': { band: 'front' }, 'i-FrontSofa1': {} })
        // Black 0.3 m under red 0.1 m: SimpleDraw puts the narrower in front; OFP's ids
        // would put the wider on top.
        const widths = roundTrip('two walls of two widths and colours', crossing({ id: 'l-WidthsZZ01', width: 0.3 }, { id: 'l-WidthsAA01', width: 0.1, extra: { color: '#ff0000' } }))
        sameStacking(widths, { 'l-WidthsZZ01': {}, 'l-WidthsAA01': { order: 1 } })
        // `white`, a name, ranks as black, so it is darker than #808080 and in front.
        const named = roundTrip('a named colour over a grey wall', crossing({ id: 'l-AWhite0001', width: 0.1, extra: { color: 'white' } }, { id: 'l-ZGrey00001', width: 0.1, extra: { color: '#808080' } }))
        sameStacking(named, { 'l-AWhite0001': { order: 1 }, 'l-ZGrey00001': {} })
        // #00ff00 and #ff0000 are equally dark; the lower hue, red, is in front.
        const hues = roundTrip('two walls of one darkness', crossing({ id: 'l-HueAARed01', width: 0.1, extra: { color: '#ff0000' } }, { id: 'l-HueZZGrn01', width: 0.1, extra: { color: '#00ff00' } }))
        sameStacking(hues, { 'l-HueAARed01': { order: 1 }, 'l-HueZZGrn01': {} })
        // A text larger than the stool under it: SimpleDraw puts the stool in front;
        // OFP's labels band is above items.
        const text = roundTrip('a text over a stool', drawing({
          items: [item('i-TextStool1', 'coffeeTable', 0, 0, 0.4, 0.4)],
          texts: [{ id: 't-TextOver01', type: 'text', x: 0, y: 0, angle: 0, draft: false, content: 'Kitchen', fontSize: 0.5, color: '#000000' }]
        }))
        sameStacking(text, { 't-TextOver01': { band: 'items' }, 'i-TextStool1': { order: 1 } })
        // A door swinging over a chair: SimpleDraw draws doors over items; OFP's
        // openings band is below items.
        const door = roundTrip('a door over a chair', drawing({
          points: [point('p-DoorWall01', 0, 0), point('p-DoorWall02', 4, 0)],
          lines: [wallLine('l-DoorWall01', 'p-DoorWall01', 'p-DoorWall02', 0.1)],
          lineItems: [{ id: 'li-DoorOver1', type: 'lineItem', itemType: 'door', line: 'l-DoorWall01', position: 1.5, anchorPoint: 'p-DoorWall01', width: 0.8, draft: false, itemAttributes: { width: 0.8 } }],
          items: [item('i-DoorChair1', 'chair', 2, -0.5, 0.5, 0.5)]
        }))
        sameStacking(door, { 'li-DoorOver1': { band: 'items', order: 1 }, 'i-DoorChair1': {}, 'l-DoorWall01': {} })
        // OFP compares areas at 0.001 m²: a 0.6 × 0.6 table and a 0.6 × 0.6004 one tie
        // there, so OFP's ids put the second on top, while SimpleDraw puts the first
        // (the smaller width + length) in front. Unrounded, OFP would agree.
        const areas = roundTrip('two tables 0.00024 m² apart', drawing({
          items: [item('i-AaSmall001', 'coffeeTable', 0, 0, 0.6, 0.6), item('i-ZzLarge001', 'coffeeTable', 0.3, 0, 0.6, 0.6004)]
        }))
        sameStacking(areas, { 'i-AaSmall001': { order: 1 }, 'i-ZzLarge001': {} })
        c.count(7)
      }
    }
  )
  return cases
}
