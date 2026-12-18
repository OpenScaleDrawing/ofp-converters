// Drawing order: the stacking cases the samples hold (test/expected/stacking.json),
// written from the mapping before this step's code; the predicate that back lines
// of one colour never disagree, each way; the overlap threshold either side; and
// the corrections for each layer. Expected values are worked out by hand from the
// mapping, never taken from the converter.

import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { disagree, drawnOf, groupsOf, overlappingPairs, overlaps, placesOf, sharedArea, type Drawn, type DrawnSource } from '../../src/simpledraw/stacking.ts'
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

const LISTS = ['walls', 'openings', 'items', 'stairs', 'labels']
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
