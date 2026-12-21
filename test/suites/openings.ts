// Doors and windows. Every expected value here is worked out by hand from the
// format's door and window rules, never taken from the converter: the two
// controls on sample 09 (a withdrawn declaration fills the catch-all; an edited
// door wins), the window whose head is above the wall's top, each forward rule
// and its rebuild, each tolerance with a case just inside and one just outside
// it, each report row's condition, and the openings OFP cannot hold.

import crypto from 'node:crypto'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { ConversionRefused, simpledraw } from '../../src/index.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import type { RebuildNotes } from '../../src/simpledraw/import/rebuild.ts'
import { DECLARATIONS } from '../../src/simpledraw/report/declarations.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`

const FORWARD = 'test/fixtures/simpledraw/forward'

// ---- Drawings -------------------------------------------------------------------

const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({
  name: 'Openings', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4, ...extra
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })

// A 4 m wall from (-2, 0) to (2, 0), 0.3 m outside unless `widths` says otherwise,
// holding the line items given.
function onWall (items: JsonObject[], widths: JsonObject = { outsideWidth: 0.3 }, extra: JsonObject = {}): JsonObject {
  const thick = ((widths.outsideWidth as number | undefined) ?? 0) + ((widths.insideWidth as number | undefined) ?? 0) > 0.15
  return drawing({
    points: [point('p-OpStart001', -2, 0), point('p-OpEnd00001', 2, 0)],
    lines: [{ id: 'l-OpWall0001', type: 'line', start: 'p-OpStart001', end: 'p-OpEnd00001', draft: false, lineType: thick ? 'externalWall' : 'internalWall', ...(thick ? { fixedDirection: true } : {}), ...widths }],
    lineItems: items
  }, extra)
}
const door = (id: string, attrs: JsonObject = {}, extra: JsonObject = {}): JsonObject => ({
  id, type: 'lineItem', itemType: 'door', line: 'l-OpWall0001', position: 2, anchorPoint: 'p-OpStart001', width: 0.9, draft: false,
  itemAttributes: { width: 0.9, hinge: 'left', opening: 'inward', offset: 0, ...attrs }, ...extra
})
const window_ = (id: string, attrs: JsonObject = {}, extra: JsonObject = {}): JsonObject => ({
  id, type: 'lineItem', itemType: 'window', line: 'l-OpWall0001', position: 2, anchorPoint: 'p-OpStart001', width: 1.2, draft: false,
  itemAttributes: { width: 1.2, offset: 0.15, segments: 1, ...attrs }, ...extra
})

// A line item with one of its attributes left out.
const without = (li: JsonObject, key: string): JsonObject => {
  delete (li.itemAttributes as JsonObject)[key]
  return li
}

const openings = (r: ExportResult): JsonObject[] => (Array.isArray(r.ofp.openings) ? r.ofp.openings : []) as JsonObject[]
const opening = (r: ExportResult, id: string): JsonObject => {
  const o = openings(r).find(x => x.id === id)
  if (o === undefined) fail(`no opening ${id} in ${show(openings(r).map(x => x.id))}`)
  return o
}
const core = (o: JsonObject): JsonObject => {
  const c = { ...o }
  delete c.extensions
  return c
}
const kept = (r: ExportResult, kind: string): string[] =>
  r.report.sections[1].lines.filter(l => l.text.includes(kind)).flatMap(l => l.ids ?? [])
const catchAll = (r: ExportResult): string[] => kept(r, 'other SimpleDraw-only detail')
// The ids on the Lost line for doors and windows SimpleDraw does not draw.
const undrawn = (r: ExportResult): string[] =>
  r.report.sections[0].lines.filter(l => l.text.includes('which SimpleDraw does not draw')).flatMap(l => l.ids ?? [])

// The export of `sd` reads back as `sd` exactly, with nothing noted, and its OFP
// is valid.
function roundTrips (sd: JsonObject, what: string, lines: string[] = []): ExportResult {
  const r = exporting(sd, what)
  const back = importing(r.bytes, what)
  if (canonicalJson(back.simpledraw) !== canonicalJson(sd)) fail(`${what}: comes back different at ${show(firstDifference(back.simpledraw, sd))}`)
  const problems = notesProblems(back.notes, { lines })
  check(problems.length === 0, `${what}: the import noted ${problems.join('; ')}`)
  const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
  check(isClean(issues), `${what}: not valid OFP: ${show(issues)}`)
  return r
}

function sample (c: CaseContext, root: string, n: string): string {
  const rel = samplePaths(root).get(n)
  if (rel === undefined) fail(`there is no sample ${n}`)
  return c.readText(rel)
}

// ---- Another tool's file ------------------------------------------------------------

// An OFP file with the same 4 m wall and the openings given, as another tool might
// write it: no canvas view, no extensions.
const ofpWall = (widths: JsonObject = { leftWidth: 0.3, rightWidth: 0 }): JsonObject => ({ id: 'l-OpWall0001', start: [-2, 0], end: [2, 0], ...widths })
function ofpWith (ops: JsonObject[], extra: JsonObject = {}, widths?: JsonObject): JsonObject {
  return { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }], defaultView: 'simpledraw.canvas', walls: [ofpWall(widths)], openings: ops, ...extra }
}
// The line item the import makes of the one opening in `doc`.
// The one line item another tool's file gives, which must note nothing but the
// report lines `lines` names, each of them.
function imported (doc: JsonObject, what: string, lines: string[] = []): JsonObject {
  const back = importing(doc, what)
  const items = ((back.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
  check(items.length === 1, `${what}: ${items.length} line items`)
  const problems = notesProblems(back.notes, { lines })
  check(problems.length === 0, `${what}: the import noted ${problems.join('; ')}`)
  const got = back.notes.lines.map(l => l.key).sort()
  check(show(got) === show([...lines].sort()), `${what}: report lines ${show(got)}, expected ${show(lines)}`)
  return items[0]
}
const START = hash('p', 'l-OpWall0001:start')
const END = hash('p', 'l-OpWall0001:end')
const item = (itemType: string, attrs: JsonObject, extra: JsonObject = {}): JsonObject => ({
  id: 'li-OpOther001', type: 'lineItem', itemType, line: 'l-OpWall0001', position: 2, anchorPoint: START, width: 0.9, draft: false, itemAttributes: { width: 0.9, ...attrs }, ...extra
})
const ofpDoor = (extra: JsonObject): JsonObject => ({ id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'door', position: 2, width: 0.9, ...extra })

function sameItem (what: string, got: Json, want: JsonObject): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: ${show(got)}, expected ${show(want)} (first difference ${show(firstDifference(got, want))})`)
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // Withdrawing the row that declares an explicit percentOpen of 50 not listed
      // puts every door of sample 09 that stores one under the catch-all, the two
      // of the worked example among them.
      id: 'control-a/sample-09',
      run (c) {
        const text = sample(c, s.root, '09')
        check(catchAll(exporting(text, 'sample 09')).length === 0, 'sample 09 has a catch-all entry before any row is withdrawn')
        const without = DECLARATIONS.filter(d => d.id !== 'door/same-value')
        check(without.length === DECLARATIONS.length - 1, 'there is no row door/same-value to withdraw')
        const named = catchAll(exporting(text, 'sample 09', { declarations: without }))
        for (const id of ['li-_xw1Ktv2i-', 'li-0LADu_FskN']) check(named.includes(id), `the catch-all names ${show(named)}, not ${id}`)
        check(!named.includes('li-g42VneB34a'), `the catch-all names li-g42VneB34a, which stores no percentOpen: ${show(named)}`)
        c.count(named.length)
      }
    },
    {
      // Another tool closing a door to 45°: the angle is taken (percentOpen 25),
      // the door's residue (its explicit 50) is not applied, it is listed as changed,
      // and everything else comes back exactly.
      id: 'sample/09/edit-wins',
      run (c) {
        const text = sample(c, s.root, '09')
        const r = exporting(text, 'sample 09')
        const doc = clone(r.ofp)
        const d = ((doc.openings ?? []) as JsonObject[]).find(o => o.id === 'li-_xw1Ktv2i-')
        if (d === undefined) fail('sample 09 has no opening li-_xw1Ktv2i-')
        check(residueOf(d) !== undefined, 'li-_xw1Ktv2i- has no residue to drop')
        d.openAngle = 45
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const want = JSON.parse(text) as JsonObject
        const li = ((want.data as JsonObject).lineItems as JsonObject[]).find(x => x.id === 'li-_xw1Ktv2i-')!
        ;(li.itemAttributes as JsonObject).percentOpen = 25
        if (canonicalJson(back.simpledraw) !== canonicalJson(want)) fail(`sample 09 with a door closed to 45°: differs at ${show(firstDifference(back.simpledraw, want))}`)
        check(show(back.notes.changed) === show(['li-_xw1Ktv2i-']), `changed: ${show(back.notes.changed)}`)
        const listed = back.report.sections.flatMap(x => x.lines).filter(l => l.text.includes('changed by another tool'))
        check(listed.length === 1 && show(listed[0].ids) === show(['li-_xw1Ktv2i-']), `the report lists ${show(listed)}`)
        c.count(1)
      }
    },
    {
      // An opening's fingerprint covers its wall's widths, which its rebuild reads:
      // another tool thinning the wall changes the door too, and the door's own
      // residue (its explicit percentOpen of 50) is not applied.
      id: 'openings/reads-wall-widths',
      run (c) {
        const text = sample(c, s.root, '09')
        const doc = clone(exporting(text, 'sample 09').ofp)
        const w = ((doc.walls ?? []) as JsonObject[]).find(x => x.id === 'l-xdvCJnZdXx')
        if (w === undefined) fail('sample 09 has no wall l-xdvCJnZdXx')
        w.leftWidth = 0.25
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        check(show(back.notes.changed) === show(['l-xdvCJnZdXx', 'li-_xw1Ktv2i-']), `changed: ${show(back.notes.changed)}`)
        const li = ((back.simpledraw.data as JsonObject).lineItems as JsonObject[]).find(x => x.id === 'li-_xw1Ktv2i-')!
        check(!Object.hasOwn(li.itemAttributes as JsonObject, 'percentOpen'), `the door's residue applied: ${show(li)}`)
        // A door on another wall is untouched.
        const other = ((back.simpledraw.data as JsonObject).lineItems as JsonObject[]).find(x => x.id === 'li-0LADu_FskN')!
        check((other.itemAttributes as JsonObject).percentOpen === 50, `li-0LADu_FskN: ${show(other)}`)
        c.count(1)
      }
    },
    {
      // The window's head is at 2.6 m, above the wall's top: its opening always
      // carries an extension with a fingerprint, so a re-import knows the head is
      // SimpleDraw's own.
      id: 'forward/window-head-2-6/fp-extension',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/window-head-2-6.json`), 'window-head-2-6')
        const res = residueOf(opening(r, 'li-WhWin00001'))
        check(res !== undefined && /^[0-9a-f]{16}$/.test(res.fp), `li-WhWin00001's extension: ${show(opening(r, 'li-WhWin00001').extensions)}`)
        check(opening(r, 'li-WhWin00001').sillHeight === 1.4 && opening(r, 'li-WhWin00001').height === undefined, `its core: ${show(core(opening(r, 'li-WhWin00001')))}`)
        // A window at 2.4 m exactly, whose rebuild is exact, carries none.
        const at = exporting(onWall([window_('li-OpWin00001', { base: 1.2 })]), 'a window whose head is at 2.4 m')
        check(opening(at, 'li-OpWin00001').extensions === undefined, `a head at 2.4 m: ${show(opening(at, 'li-OpWin00001').extensions)}`)
        // A door 2.5 m tall whose rebuild is exact carries its fingerprint alone; one
        // 2.4 m tall carries nothing.
        const tall = exporting(onWall([door('li-OpDoor0001', { height: 2.5 })]), 'a door 2.5 m tall')
        const ext = opening(tall, 'li-OpDoor0001').extensions
        check(isJsonObject(ext) && isJsonObject(ext.simpledraw) && Object.keys(ext.simpledraw).join() === 'fp', `a door 2.5 m tall: ${show(ext)}`)
        const full = exporting(onWall([door('li-OpDoor0001', { height: 2.4 })]), 'a door 2.4 m tall')
        check(opening(full, 'li-OpDoor0001').extensions === undefined, `a door 2.4 m tall: ${show(opening(full, 'li-OpDoor0001').extensions)}`)
        // A window whose core head is 5e-10 m above 2.4 m (sill 1.4, height 1.0000000005)
        // is at the wall's top within 1e-9 m: with an exact rebuild it carries none.
        const near = exporting(onWall([window_('li-OpWin00001', { base: 1.4, height: 1.0000000005 })]), 'a window whose head is 5e-10 m above 2.4 m')
        check(opening(near, 'li-OpWin00001').extensions === undefined, `a head 5e-10 m above 2.4 m: ${show(opening(near, 'li-OpWin00001').extensions)}`)
        c.count(1)
      }
    },
    {
      // Its output, read back, reports nothing in any section.
      id: 'forward/window-head-2-6/reimport',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/window-head-2-6.json`), 'window-head-2-6')
        const back = importOfp(r.bytes)
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        check(back.report.sections.length === 3 && back.report.sections.every(x => x.lines.length === 0), `the re-import reports ${show(back.report.sections)}`)
        c.count(1)
      }
    },
    {
      // Each door kind's operation, leaves and open measure, and where its leaf sits.
      id: 'openings/door-kinds',
      run (c) {
        const kinds: [JsonObject, JsonObject][] = [
          [{}, { kind: 'door', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          [{ doorKind: 'hinged', leaves: 2, percentOpen: 25 }, { kind: 'door', inset: 0, insetFace: 'right', leaves: 2, hingeEnd: 'start', swingSide: 'right', openAngle: 45 }],
          [{ doorKind: 'pocket', offset: 0.135 }, { kind: 'door', operation: 'pocket', inset: 0.135, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          [{ doorKind: 'slidingFront', percentOpen: 60 }, { kind: 'door', operation: 'slidingFace', hingeEnd: 'start', swingSide: 'right', openFraction: 0.6 }],
          [{ doorKind: 'slidingInOpening' }, { kind: 'door', operation: 'sliding', inset: 0, insetFace: 'right', leaves: 2, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          // Glazing on a barn door and on sliding panels.
          [{ doorKind: 'slidingFront', glazed: true }, { kind: 'door', operation: 'slidingFace', glazed: true, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          [{ doorKind: 'slidingInOpening', glazed: true }, { kind: 'door', operation: 'sliding', inset: 0, insetFace: 'right', leaves: 2, glazed: true, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          // 0.57 × 100 is 56.99999999999999 in floating point: the percent comes back as 57.
          [{ doorKind: 'pocket', offset: 0.135, percentOpen: 57 }, { kind: 'door', operation: 'pocket', inset: 0.135, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openFraction: 0.57 }],
          [{ doorKind: 'bifold', leaves: 4, percentOpen: 30 }, { kind: 'door', operation: 'folding', inset: 0, insetFace: 'right', leaves: 4, hingeEnd: 'start', swingSide: 'right', openFraction: 0.3 }],
          [{ doorKind: 'verticalSliding', percentOpen: 100 }, { kind: 'door', operation: 'verticalSliding', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openFraction: 1 }],
          // A vertical sliding door shows one plain leaf: its stored leaves and glazing
          // are not core's.
          [{ doorKind: 'verticalSliding', leaves: 3, glazed: true }, { kind: 'door', operation: 'verticalSliding', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          // A doorway carries no leaf at all; an arch no wider than its 2.0 m head is
          // a semicircle (OFP's default rise).
          [{ doorKind: 'opening', percentOpen: 50 }, { kind: 'doorway' }],
          [{ doorKind: 'arch' }, { kind: 'doorway', shape: 'arched' }],
          // The open angle is capped at 90 when the leaf is set back.
          [{ percentOpen: 80, offset: 0.1 }, { kind: 'door', inset: 0.1, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          [{ percentOpen: 80 }, { kind: 'door', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openAngle: 144 }],
          // A leaf count is drawn rounded (halves up), then clamped to the kind's range:
          // 1-2, sliding panels 2-3, bifold 2-8.
          [{ leaves: 1.6 }, { kind: 'door', inset: 0, insetFace: 'right', leaves: 2, hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          [{ leaves: 1.5 }, { kind: 'door', inset: 0, insetFace: 'right', leaves: 2, hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          [{ leaves: 1.4 }, { kind: 'door', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          [{ doorKind: 'slidingInOpening', leaves: 2.5 }, { kind: 'door', operation: 'sliding', inset: 0, insetFace: 'right', leaves: 3, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          [{ doorKind: 'bifold', leaves: 7.5 }, { kind: 'door', operation: 'folding', inset: 0, insetFace: 'right', leaves: 8, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          [{ doorKind: 'bifold', leaves: 2.4 }, { kind: 'door', operation: 'folding', inset: 0, insetFace: 'right', leaves: 2, hingeEnd: 'start', swingSide: 'right', openFraction: 0.5 }],
          // glazed: false is a door that is not glazed.
          [{ glazed: false }, { kind: 'door', inset: 0, insetFace: 'right', hingeEnd: 'start', swingSide: 'right', openAngle: 90 }],
          // A glazed door, and one 2.1 m tall.
          [{ glazed: true, height: 2.1 }, { kind: 'door', height: 2.1, inset: 0, insetFace: 'right', glazed: true, hingeEnd: 'start', swingSide: 'right', openAngle: 90 }]
        ]
        for (const [attrs, want] of kinds) {
          const id = 'li-OpDoor0001'
          const r = roundTrips(onWall([door(id, attrs)]), `a door ${show(attrs)}`)
          sameItem(`a door ${show(attrs)}`, core(opening(r, id)), { id, wall: 'l-OpWall0001', position: 2, width: 0.9, ...want })
          c.count(1)
        }
      }
    },
    {
      // The hinge jamb from hinge and opening together, the swing side from opening,
      // and the anchor end.
      id: 'openings/hinge-and-swing',
      run (c) {
        const table: [string, string, string, string][] = [
          ['left', 'inward', 'start', 'right'], ['right', 'inward', 'end', 'right'],
          ['left', 'outward', 'end', 'left'], ['right', 'outward', 'start', 'left']
        ]
        for (const [hinge, opening_, hingeEnd, swingSide] of table) {
          // Anything but the start counts as the end, an anchor naming neither too.
          for (const anchor of ['p-OpStart001', 'p-OpEnd00001', 'p-Nowhere001']) {
            const id = 'li-OpDoor0001'
            const r = roundTrips(onWall([door(id, { hinge, opening: opening_ }, { anchorPoint: anchor })]), `a door hinged ${hinge}, opening ${opening_}`)
            const o = opening(r, id)
            check(o.hingeEnd === hingeEnd && o.swingSide === swingSide && o.insetFace === swingSide, `hinge ${hinge}, ${opening_}: ${show(core(o))}`)
            check(anchor === 'p-OpStart001' ? o.anchor === undefined : o.anchor === 'end', `anchored at ${anchor}: ${show(o.anchor)}`)
            c.count(1)
          }
        }
        // A door with no keys is hinged on the left and opens inward: with no
        // `opening`, a left hinge is the start jamb, swinging right; with no `hinge`,
        // an outward door is hinged at the end, swinging left.
        const keyless: [JsonObject, string, string][] = [
          [without(door('li-OpDoor0001', { hinge: 'left' }), 'opening'), 'start', 'right'],
          [without(door('li-OpDoor0001', { opening: 'outward' }), 'hinge'), 'end', 'left'],
          [without(without(door('li-OpDoor0001'), 'hinge'), 'opening'), 'start', 'right']
        ]
        for (const [li, hingeEnd, swingSide] of keyless) {
          const o = opening(roundTrips(onWall([li]), `a door ${show(li.itemAttributes)}`), 'li-OpDoor0001')
          check(o.hingeEnd === hingeEnd && o.swingSide === swingSide && o.insetFace === swingSide, `a door ${show(li.itemAttributes)}: ${show(core(o))}`)
          c.count(1)
        }
      }
    },
    {
      // A window's frame, measured from the face it is nearer, its panes, and its
      // heights; one with no panes is a doorway with a sill.
      id: 'openings/windows',
      run (c) {
        const cases: [JsonObject, JsonObject, JsonObject][] = [
          [{ outsideWidth: 0.3 }, { offset: 0.15 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { offset: 0.3 }, { kind: 'window', inset: 0, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { offset: 0 }, { kind: 'window', inset: 0.3, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3, insideWidth: 0.1 }, { offset: -0.05 }, { kind: 'window', inset: 0.35, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.2, insideWidth: 0.1 }, { offset: 0.5 }, { kind: 'window', inset: 0.6, insetFace: 'right', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { segments: 3 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 3 }],
          [{ outsideWidth: 0.3 }, { base: 1, height: 1 }, { kind: 'window', height: 1, inset: 0.15, insetFace: 'left', sillHeight: 1 }],
          [{ outsideWidth: 0.3 }, { colors3d: { frame: '#2f4f4f' } }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, finish: { color: '#2f4f4f' } }],
          [{ outsideWidth: 0.3 }, { segments: 0 }, { kind: 'doorway', height: 1.2, inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          // The plan draws `segments` rounded up, at most 1000; 0, a negative count or
          // one that is not a number draws none.
          [{ outsideWidth: 0.3 }, { segments: 2.6 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 3 }],
          [{ outsideWidth: 0.3 }, { segments: 2.5 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 3 }],
          [{ outsideWidth: 0.3 }, { segments: 2.2 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 3 }],
          [{ outsideWidth: 0.3 }, { segments: 0.6 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { segments: 0.4 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { segments: 1000 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 1000 }],
          [{ outsideWidth: 0.3 }, { segments: 1500.5 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0.8, leaves: 1000 }],
          [{ outsideWidth: 0.3 }, { segments: -2 }, { kind: 'doorway', height: 1.2, inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          [{ outsideWidth: 0.3 }, { segments: '3' }, { kind: 'doorway', height: 1.2, inset: 0.15, insetFace: 'left', sillHeight: 0.8 }],
          // A window at the floor.
          [{ outsideWidth: 0.3 }, { base: 0 }, { kind: 'window', inset: 0.15, insetFace: 'left', sillHeight: 0 }]
        ]
        for (const [widths, attrs, want] of cases) {
          const id = 'li-OpWin00001'
          const r = roundTrips(onWall([window_(id, attrs)], widths), `a window ${show(attrs)} in ${show(widths)}`)
          sameItem(`a window ${show(attrs)}`, core(opening(r, id)), { id, wall: 'l-OpWall0001', position: 2, width: 1.2, ...want })
          c.count(1)
        }
        // The imperial fixture's window stores no sill or height: 32 in and 48 in.
        const im = exporting(c.readText(`${FORWARD}/imperial-door-window-no-height.json`), 'imperial-door-window-no-height')
        sameItem('the imperial window', core(opening(im, 'li-ImWin00001')),
          { id: 'li-ImWin00001', wall: 'l-ImWall0001', kind: 'window', position: 4, width: 1.2192, height: 1.2192, sillHeight: 0.8128, inset: 0.1524, insetFace: 'left' })
        c.count(1)
      }
    },
    {
      // A door's leaf colour and a window's frame colour are written whenever the
      // element or the drawing's 3D style sets one, even to SimpleDraw's own grey or
      // white; only a leaf or frame whose colour nothing sets carries none. Each
      // comes back exactly.
      id: 'openings/colours',
      run (c) {
        const leaf = (attrs: JsonObject, extra: JsonObject = {}): JsonObject | undefined =>
          opening(roundTrips(onWall([door('li-OpDoor0001', attrs)], { outsideWidth: 0.3 }, extra), `a door ${show(attrs)} ${show(extra)}`), 'li-OpDoor0001').finish as JsonObject | undefined
        const frame = (attrs: JsonObject, extra: JsonObject = {}): JsonObject | undefined =>
          opening(roundTrips(onWall([window_('li-OpWin00001', attrs)], { outsideWidth: 0.3 }, extra), `a window ${show(attrs)} ${show(extra)}`), 'li-OpWin00001').finish as JsonObject | undefined
        check(leaf({}) === undefined, `a default door: ${show(leaf({}))}`)
        check(show(leaf({ colors3d: { leaf: 'grey' } })) === show({ color: '#808080' }), 'a door whose leaf is grey, named')
        check(show(leaf({ colors3d: { leaf: 'Red' } })) === show({ color: '#ff0000' }), 'a red door')
        check(show(leaf({}, { drawingStyle3d: { doorLeafColor: '#00ff00' } })) === show({ color: '#00ff00' }), 'a door in a green style')
        check(show(leaf({ colors3d: { leaf: '#808080' } }, { drawingStyle3d: { doorLeafColor: '#00ff00' } })) === show({ color: '#808080' }), 'a grey door in a green style')
        check(show(leaf({}, { drawingStyle3d: { doorLeafColor: 'grey' } })) === show({ color: '#808080' }), 'a door in a grey style')
        check(frame({}) === undefined, 'a default window')
        check(show(frame({ colors3d: { frame: 'white' } })) === show({ color: '#ffffff' }), 'a window whose frame is white, named')
        check(show(frame({}, { drawingStyle3d: { windowColor: 'black' } })) === show({ color: '#000000' }), 'a window in a black style')
        check(show(frame({}, { drawingStyle3d: { windowColor: '#FFFFFF' } })) === show({ color: '#ffffff' }), 'a window in a white style')
        // A style that colours one slot sets nothing on the other.
        check(frame({}, { drawingStyle3d: { doorLeafColor: '#00ff00' } }) === undefined, 'a window in a style that colours only door leaves')
        check(leaf({}, { drawingStyle3d: { windowColor: 'black' } }) === undefined, 'a door in a style that colours only window frames')
        c.count(12)
      }
    },
    {
      // Arches: a semicircle while the opening is no wider than its head, else a rise
      // of half the head; a plain doorway once the head reaches the wall's top. The
      // head is the height clamped to 0.1-2.4 m.
      id: 'tolerance/arch',
      run (c) {
        const arch = (width: number, height: number | undefined): JsonObject => {
          const attrs: JsonObject = { doorKind: 'arch', width, ...(height !== undefined ? { height } : {}) }
          const r = roundTrips(onWall([door('li-OpArch0001', attrs, { width })]), `an arch ${width} wide, ${String(height)} tall`)
          return core(opening(r, 'li-OpArch0001'))
        }
        const shape = (o: JsonObject): string => `${String(o.shape)} ${String(o.archRise)}`
        check(shape(arch(2, undefined)) === 'arched undefined', `2.0 wide, 2.0 tall: ${shape(arch(2, undefined))}`)
        check(shape(arch(2.0001, undefined)) === 'arched 1', `2.0001 wide, 2.0 tall: ${shape(arch(2.0001, undefined))}`)
        check(shape(arch(1, 2.4)) === 'undefined undefined', `2.4 tall: ${shape(arch(1, 2.4))}`)
        check(shape(arch(1, 2.6)) === 'undefined undefined', `2.6 tall (clamped to 2.4): ${shape(arch(1, 2.6))}`)
        check(shape(arch(1, 2.3999)) === 'arched undefined', `2.3999 tall: ${shape(arch(1, 2.3999))}`)
        check(shape(arch(3, 2.3999)) === 'arched 1.2', `3 wide, 2.3999 tall: ${shape(arch(3, 2.3999))}`)
        check(shape(arch(0.5, 0.05)) === 'arched 0.05', `0.5 wide, 0.05 tall (clamped to 0.1): ${shape(arch(0.5, 0.05))}`)
        c.count(7)
      }
    },
    {
      // An opening that runs past an end of its wall (4 m), by any amount, as the
      // app's test has no allowance, is one SimpleDraw does not draw: it is on the
      // Lost line, and not also drawn differently. One that ends exactly at an end
      // is not listed.
      id: 'tolerance/opening-overhang',
      run (c) {
        const listed = (position: number, width: number): boolean => {
          const r = roundTrips(onWall([door('li-OpDoor0001', { width }, { position, width })]), `a door ${width} wide at ${position}`)
          if (kept(r, 'drawn differently').length > 0) fail(`a door ${width} wide at ${position}: also drawn differently`)
          return undrawn(r).includes('li-OpDoor0001')
        }
        check(!listed(0.45, 0.9), 'flush with the start')
        check(listed(0.45 - 2e-9, 0.9), '2e-9 m past the start')
        check(listed(0.45 - 1e-9, 0.9), '1e-9 m past the start')
        check(listed(0.45 - 5e-10, 0.9), '5e-10 m past the start')
        check(!listed(3.55, 0.9), 'flush with the end')
        check(listed(3.55 + 2e-9, 0.9), '2e-9 m past the end')
        check(listed(3.55 + 1e-9, 0.9), '1e-9 m past the end')
        check(listed(3.55 + 5e-10, 0.9), '5e-10 m past the end')
        // A door centred on the wall's start overhangs it, and is still in core; so is
        // a door past the far end whose head, above the wall, would otherwise be
        // listed as drawn differently. Each is on the Lost line, with a window at a
        // negative position.
        const atStart = roundTrips(onWall([door('li-OpDoor0001', {}, { position: 0 })]), 'a door at position 0')
        check(openings(atStart).some(o => o.id === 'li-OpDoor0001' && o.position === 0) && !kept(atStart, 'drawn differently').includes('li-OpDoor0001') &&
          show(atStart.report.sections[0].lines) === show([{ text: '1 door or window at a negative position or past an end of its wall, which SimpleDraw does not draw', ids: ['li-OpDoor0001'] }]),
        `a door at position 0: ${show(openings(atStart).map(o => o.id))}, ${show(atStart.report.sections)}`)
        const both = roundTrips(onWall([door('li-OpDoor0001', {}, { position: 0 }), door('li-OpDoor0002', { height: 2.6 }, { position: 3.9 }), window_('li-OpHeld0001', {}, { position: -1 })]), 'two doors past the ends and a window at -1 m')
        check(show(both.report.sections[0].lines) === show([{ text: '3 doors and windows at a negative position or past an end of their wall, which SimpleDraw does not draw', ids: ['li-OpDoor0001', 'li-OpDoor0002', 'li-OpHeld0001'] }]) &&
          kept(both, 'drawn differently').length === 0 && catchAll(both).length === 0, `two doors past the ends and a window at -1 m: ${show(both.report.sections)}`)
        c.count(10)
      }
    },
    {
      // A door whose leaf the app clamps: set back further than the wall's
      // thickness less the leaf (0.03 m; panels each 0.03 m), or, but for a hinged
      // door, in a wall thinner than the leaf.
      id: 'tolerance/leaf-clamp',
      run (c) {
        const listed = (attrs: JsonObject, widths: JsonObject = { outsideWidth: 0.3 }): boolean => {
          const r = roundTrips(onWall([door('li-OpDoor0001', attrs)], widths), `a door ${show(attrs)} in ${show(widths)}`)
          return kept(r, 'drawn differently').includes('li-OpDoor0001')
        }
        check(!listed({ offset: 0.27 - 5e-10 }), 'hinged, offset 0.27 m less 5e-10')
        check(listed({ offset: 0.27 + 2e-9 }), 'hinged, offset 0.27 m and 2e-9')
        check(!listed({ doorKind: 'slidingInOpening', leaves: 3, offset: 0.21 }), 'three panels, offset 0.21 m')
        check(listed({ doorKind: 'slidingInOpening', leaves: 3, offset: 0.21 + 2e-9 }), 'three panels, offset 0.21 m and 2e-9')
        check(!listed({ doorKind: 'slidingFront', offset: 5 }), 'a barn door ignores its offset')
        check(!listed({ doorKind: 'opening', offset: 5 }), 'a doorway has no leaf')
        check(!listed({}, { outsideWidth: 0.02 }), 'hinged, offset 0, in a 0.02 m wall')
        check(listed({ offset: 0.001 }, { outsideWidth: 0.02 }), 'hinged, offset 0.001 m, in a 0.02 m wall')
        check(listed({ doorKind: 'pocket' }, { outsideWidth: 0.02 }), 'pocket in a 0.02 m wall')
        check(listed({ doorKind: 'pocket' }, { outsideWidth: 0.03 - 2e-9 }), 'pocket in a wall 2e-9 m thinner than the leaf')
        check(!listed({ doorKind: 'pocket' }, { outsideWidth: 0.03 - 5e-10 }), 'pocket in a wall 5e-10 m thinner than the leaf')
        c.count(11)
      }
    },
    {
      // An opening whose head is above the wall's 2.4 m top is drawn lowered to it, so
      // drawn differently: a window's head is its sill plus its height, with the
      // imperial defaults where it stores none; a door's or doorway's is its height.
      id: 'tolerance/window-head',
      run (c) {
        const listed = (attrs: JsonObject, extra: JsonObject = {}): boolean => {
          const r = roundTrips(onWall([window_('li-OpWin00001', attrs)], { outsideWidth: 0.3 }, extra), `a window ${show(attrs)} ${show(extra)}`)
          return kept(r, 'drawn differently').includes('li-OpWin00001')
        }
        check(!listed({ base: 1.2, height: 1.2 }), 'head at 2.4 m')
        check(listed({ base: 1.2 + 2e-9, height: 1.2 }), 'head 2e-9 m above 2.4')
        check(!listed({ base: 1.2 + 5e-10, height: 1.2 }), 'head 5e-10 m above 2.4')
        check(listed({ base: 1.6 }), 'sill 1.6 m, height the default 1.2 m')
        check(!listed({ base: 1.1808 }, { units: 'ft' }), 'imperial: sill 1.1808 m, height the default 1.2192 m, head 2.4 m')
        check(listed({ base: 1.181 }, { units: 'ft' }), 'imperial: sill 1.181 m, head above 2.4 m')
        const doorListed = (attrs: JsonObject): boolean => {
          const r = roundTrips(onWall([door('li-OpDoor0001', attrs)]), `a door ${show(attrs)}`)
          return kept(r, 'drawn differently').includes('li-OpDoor0001')
        }
        check(doorListed({ height: 2.5 }), 'a door 2.5 m tall')
        check(doorListed({ height: 2.4 + 2e-9 }), 'a door 2e-9 m above 2.4 m')
        check(!doorListed({ height: 2.4 }), 'a door 2.4 m tall')
        // A door has no sill: a stored base does not raise its head, and is not read,
        // so it is not listed at all.
        check(!doorListed({ height: 2.0, base: 1 }), 'a door 2 m tall with base 1')
        const based = roundTrips(onWall([door('li-OpDoor0001', { base: 1 })]), 'a door with base 1')
        check(based.report.sections.every(sec => sec.lines.length === 0), `a door with base 1: ${based.reportText}`)
        for (const kind of ['opening', 'arch', 'pocket', 'verticalSliding']) {
          check(doorListed({ doorKind: kind, height: 2.6 }), `a ${kind} door 2.6 m tall`)
          check(!doorListed({ doorKind: kind, height: 2.4 }), `a ${kind} door 2.4 m tall`)
        }
        c.count(16)
      }
    },
    {
      // An opening shorter than 0.1 m, which the app draws 0.1 m tall, is drawn
      // differently: core holds its stored height. An arch's head is clamped the same
      // way, so its rise (half the 0.1 m head) can exceed the height core holds.
      id: 'tolerance/opening-least-height',
      run (c) {
        const listed = (li: JsonObject): boolean => {
          const r = roundTrips(onWall([li]), `${show(li.itemType)} ${show(li.itemAttributes)}`)
          return kept(r, 'drawn differently').includes(li.id as string)
        }
        check(listed(window_('li-OpWin00001', { height: 0.05 })), 'a window 0.05 m tall')
        check(!listed(window_('li-OpWin00001', { height: 0.1 })), 'a window 0.1 m tall')
        check(listed(window_('li-OpWin00001', { height: 0.1 - 2e-9 })), 'a window 2e-9 m under 0.1 m tall')
        check(!listed(window_('li-OpWin00001', { height: 0.1 - 5e-10 })), 'a window 5e-10 m under 0.1 m tall')
        check(listed(door('li-OpDoor0001', { height: 0.05 })), 'a door 0.05 m tall')
        check(listed(door('li-OpArch0001', { doorKind: 'arch', height: 0.03 })), 'an arch 0.9 m wide and 0.03 m tall')
        check(!listed(door('li-OpArch0001', { doorKind: 'arch', height: 0.1 })), 'an arch 0.1 m tall')
        c.count(7)
      }
    },
    {
      // Core's height and sill come back as the drawing's default (left out) within
      // 0.0001 m of it, and written out beyond it.
      id: 'tolerance/opening-default',
      run (c) {
        const metric = (extra: JsonObject = {}): JsonObject => ofpWith([ofpDoor(extra)])
        const attrs = (doc: JsonObject): JsonObject => imported(doc, 'another tool\'s door').itemAttributes as JsonObject
        // 0.0001 m, in floating point, with 1e-9 m allowed for its error.
        check(attrs(metric({ height: 2.0001 })).height === undefined, 'door 2.0001 m tall')
        check(attrs(metric({ height: 2.0001 + 5e-10 })).height === undefined, 'door 2.0001 m and 5e-10 tall')
        check(attrs(metric({ height: 2.0001 + 2e-9 })).height === 2.0001 + 2e-9, 'door 2.0001 m and 2e-9 tall')
        check(attrs(metric({ height: 1.9999 - 5e-10 })).height === undefined, 'door 1.9999 m less 5e-10 tall')
        check(attrs(metric({ height: 1.9999 - 2e-9 })).height === 1.9999 - 2e-9, 'door 1.9999 m less 2e-9 tall')
        const ft = (extra: JsonObject): JsonObject => ofpWith([ofpDoor(extra)], { displayUnits: 'ftIn' })
        check(attrs(ft({ height: 2.032 })).height === undefined, 'imperial door 2.032 m tall')
        check(attrs(ft({ height: 2.0 })).height === 2.0, 'imperial door 2.0 m tall')
        const win = (extra: JsonObject): JsonObject => attrs(ofpWith([{ id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9, ...extra }]))
        check(win({ sillHeight: 0.8001 + 5e-10 }).base === undefined && win({ sillHeight: 0.8001 + 2e-9 }).base === 0.8001 + 2e-9, 'window sill 0.8001 m and 5e-10, and 2e-9')
        check(win({ height: 1.1999 - 5e-10 }).height === undefined && win({ height: 1.1999 - 2e-9 }).height === 1.1999 - 2e-9, 'window 1.1999 m less 5e-10, and 2e-9, tall')
        c.count(9)
      }
    },
    {
      // Another tool's openings, rebuilt as the door and window tools write them.
      id: 'openings/rebuild',
      run (c) {
        const cases: [string, JsonObject, JsonObject, JsonObject?][] = [
          ['a swing door with no open angle', ofpDoor({}), item('door', { hinge: 'right', opening: 'outward', offset: 0 })],
          ['a swing door at 45°, hinged at the end, swinging right', ofpDoor({ openAngle: 45, hingeEnd: 'end', swingSide: 'right' }), item('door', { hinge: 'right', opening: 'inward', offset: 0.27, percentOpen: 25 })],
          ['a door inset from the face it swings into', ofpDoor({ swingSide: 'right', inset: 0.1, insetFace: 'right' }), item('door', { hinge: 'left', opening: 'inward', offset: 0.1 })],
          ['a door at 60° (percentOpen 33.33…)', ofpDoor({ openAngle: 60, swingSide: 'left', insetFace: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, percentOpen: 33.3333 })],
          ['a double-acting door', ofpDoor({ operation: 'doubleActing', openAngle: 90, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0 })],
          ['a pocket door, no fraction', ofpDoor({ operation: 'pocket', swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'pocket', percentOpen: 100 })],
          ['a barn door at 0.07 (7.000000000000001 if multiplied)', ofpDoor({ operation: 'slidingFace', openFraction: 0.07, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'slidingFront', percentOpen: 7 })],
          ['a barn door at 0.3', ofpDoor({ operation: 'slidingFace', openFraction: 0.3, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'slidingFront', percentOpen: 30 })],
          // The shortest decimal that gives the fraction back exactly, not one near it.
          ['a barn door at 0.333333', ofpDoor({ operation: 'slidingFace', openFraction: 0.333333, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'slidingFront', percentOpen: 33.3333 })],
          // An angle past 180° is open all the way: percentOpen at most 100.
          ['a swing door at 270°', ofpDoor({ openAngle: 270, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, percentOpen: 100 })],
          ['sliding panels, one leaf', ofpDoor({ operation: 'sliding', openFraction: 0.5, swingSide: 'right', insetFace: 'right' }), item('door', { hinge: 'left', opening: 'inward', offset: 0, doorKind: 'slidingInOpening', leaves: 2 })],
          ['a bifold of 9 leaves', ofpDoor({ operation: 'folding', leaves: 9, openFraction: 0.5, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'bifold', leaves: 8 })],
          ['a roller door', ofpDoor({ operation: 'rollUp', openFraction: 0.5, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, doorKind: 'verticalSliding' })],
          ['a revolving door of 4 wings', ofpDoor({ operation: 'revolving', leaves: 4, openFraction: 0.5, swingSide: 'left' }), item('door', { hinge: 'right', opening: 'outward', offset: 0 })],
          ['a gate', { ...ofpDoor({ swingSide: 'left' }), kind: 'gate' }, item('door', { hinge: 'right', opening: 'outward', offset: 0 })],
          ['a glazed door 2.1 m tall in a red finish', ofpDoor({ glazed: true, height: 2.1, swingSide: 'left', finish: { color: '#FF0000' } }), item('door', { hinge: 'right', opening: 'outward', offset: 0, glazed: true, height: 2.1, colors3d: { leaf: '#ff0000' } })],
          ['a doorway', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'doorway', position: 2, width: 0.9 }, item('door', { hinge: 'left', opening: 'inward', offset: 0, doorKind: 'opening' })],
          ['an arched doorway', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'doorway', shape: 'arched', position: 2, width: 0.9, height: 2.2 }, item('door', { hinge: 'left', opening: 'inward', offset: 0, doorKind: 'arch', height: 2.2 })],
          // Its head at the wall's top: a doorway's default 2.0 m on a 1 m sill would be
          // above it, and lowered.
          ['a doorway with a sill', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'doorway', position: 2, width: 0.9, sillHeight: 1, height: 1.4 }, item('window', { offset: 0.3, segments: 0, base: 1, height: 1.4 })],
          ['a window', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9 }, item('window', { offset: 0.3, segments: 1, base: 0.9 })],
          ['a window of 2 panes on the right face', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9, leaves: 2, sillHeight: 0.8, inset: 0.2, insetFace: 'right' }, item('window', { offset: 0.1, segments: 2 }), { leftWidth: 0.2, rightWidth: 0.1 }],
          // Offsets worked out by subtraction come back as the shortest decimal for
          // the same place: 0.3 - 0.1 is 0.2; 0.3 - 0.1 - 0.03 is 0.17, and
          // 0.3 - 0.05 - 0.03 is 0.22 (0.22000000000000003 in floating point).
          ['a window inset 0.1 m in a 0.3 m wall', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9, inset: 0.1 }, item('window', { offset: 0.2, segments: 1, base: 0.9 })],
          ['a door inset 0.1 m from the face it does not swing into', ofpDoor({ swingSide: 'right', inset: 0.1, insetFace: 'left' }), item('door', { hinge: 'left', opening: 'inward', offset: 0.17 })],
          ['a door inset 0.05 m from the face it does not swing into', ofpDoor({ swingSide: 'right', inset: 0.05, insetFace: 'left' }), item('door', { hinge: 'left', opening: 'inward', offset: 0.22 })],
          // A window at a face whose width is not on the 0.0001 m grid is at offset 0,
          // not at the subtraction's noise (6e-17, 3e-17).
          ['a window at the face of a 0.1 + 0.2 m wall', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9, inset: 0.3 }, item('window', { offset: 0, segments: 1, base: 0.9 }), { leftWidth: 0.1 + 0.2, rightWidth: 0 }],
          ['a window at the face of a 0.15000000000000002 m side', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', position: 2, width: 0.9, inset: 0.15 }, item('window', { offset: 0, segments: 1, base: 0.9 }), { leftWidth: 0.15000000000000002, rightWidth: 0.1 }],
          // An inset deeper than the wall leaves room for: the leaf at the other face.
          ['a door inset 0.29 m from the face it does not swing into', ofpDoor({ swingSide: 'right', inset: 0.29, insetFace: 'left' }), item('door', { hinge: 'left', opening: 'inward', offset: 0 })],
          ['a window anchored at the end, framed white', { id: 'li-OpOther001', wall: 'l-OpWall0001', kind: 'window', anchor: 'end', position: 1, width: 0.9, sillHeight: 0.8, inset: 0.15, finish: { color: '#ffffff' } }, item('window', { offset: 0.15, segments: 1 }, { position: 1, anchorPoint: END })]
        ]
        // What SimpleDraw draws otherwise than the file says is reported.
        const reported: Record<string, string[]> = {
          'a double-acting door': ['door-kind'],
          'a swing door at 270°': ['open-angle-capped'],
          'a bifold of 9 leaves': ['leaves-clamped'],
          // No count is OFP's one leaf, which sliding panels (two or three) clamp.
          'sliding panels, one leaf': ['leaves-clamped'],
          'a roller door': ['door-kind'],
          'a revolving door of 4 wings': ['door-kind'],
          'a gate': ['door-kind']
        }
        for (const [what, o, want, widths] of cases) {
          sameItem(what, imported(ofpWith([o], {}, widths), what, reported[what] ?? []), want)
          c.count(1)
        }
        // In a drawing whose 3D style colours leaves green, a door with no finish
        // follows the style; one finished green is left to the style too; one finished
        // grey is written out.
        const styled = (finish: JsonObject | undefined): JsonObject => {
          const doc = ofpWith([ofpDoor({ swingSide: 'left', ...(finish ? { finish } : {}) })], { extensions: { simpledraw: { set: { '/drawingStyle3d': { doorLeafColor: '#00ff00' } } } } })
          return imported(doc, 'a door in a green style')
        }
        sameItem('no finish, green style', styled(undefined), item('door', { hinge: 'right', opening: 'outward', offset: 0 }))
        sameItem('green finish, green style', styled({ color: '#00FF00' }), item('door', { hinge: 'right', opening: 'outward', offset: 0 }))
        sameItem('grey finish, green style', styled({ color: '#808080' }), item('door', { hinge: 'right', opening: 'outward', offset: 0, colors3d: { leaf: '#808080' } }))
        // With no style, grey is the drawing's default: left to it.
        sameItem('grey finish, no style', imported(ofpWith([ofpDoor({ swingSide: 'left', finish: { color: '#808080' } })]), 'a grey door'), item('door', { hinge: 'right', opening: 'outward', offset: 0 }))
        // A gate with no height is OFP's default for a gate, the lower of 2.0 m and its
        // wall's height: the wall's own, else its level's (the first level when it
        // names none or one the file lacks). The wall's height and the levels themselves are not carried, so
        // only the gate's line item is compared here.
        const gate = (wall: JsonObject, extra: JsonObject = {}): Json => {
          const doc = ofpWith([{ ...ofpDoor({ swingSide: 'left' }), kind: 'gate' }], extra, { leftWidth: 0.3, rightWidth: 0, ...wall })
          const items = ((importing(doc, 'a gate').simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
          return items.length === 1 ? items[0] : items
        }
        const gateOf = (h?: number): JsonObject => item('door', { hinge: 'right', opening: 'outward', offset: 0, ...(h !== undefined ? { height: h } : {}) })
        sameItem('a gate in a 1.2 m wall', gate({ height: 1.2 }), gateOf(1.2))
        sameItem('a gate in a 2.6 m wall', gate({ height: 2.6 }), gateOf())
        sameItem('a gate on a first level 1.5 m high', gate({}, { levels: [{ id: 'lv1', height: 1.5 }, { id: 'lv2', height: 1.8 }] }), gateOf(1.5))
        sameItem('a gate on a level 1.8 m high', gate({ level: 'lv2' }, { levels: [{ id: 'lv1', height: 1.5 }, { id: 'lv2', height: 1.8 }] }), gateOf(1.8))
        // OFP's first level is the lowest (levels out of order are sorted by
        // elevation, the list's order kept between equal ones), and a level the file
        // lacks is read as none named.
        sameItem('a gate whose wall names no level, levels out of order', gate({}, { levels: [{ id: 'up', elevation: 3, height: 3 }, { id: 'gr', elevation: 0, height: 1.5 }] }), gateOf(1.5))
        sameItem('a gate whose wall names no level, two at one elevation', gate({}, { levels: [{ id: 'up', elevation: 3, height: 3 }, { id: 'a', height: 1.5 }, { id: 'b', height: 1.8 }] }), gateOf(1.5))
        sameItem('a gate whose wall names a level the file lacks', gate({ level: 'nope' }, { levels: [{ id: 'up', elevation: 3, height: 3 }, { id: 'gr', elevation: 0, height: 1.5 }] }), gateOf(1.5))
        c.count(7)
        // An id without SimpleDraw's form is hashed from the OFP id.
        sameItem('a door named d1', imported(ofpWith([{ ...ofpDoor({ swingSide: 'left' }), id: 'd1' }]), 'a door named d1'),
          { ...item('door', { hinge: 'right', opening: 'outward', offset: 0 }), id: hash('li', 'd1') })
        // An opening whose wall is missing, or is a wall of no length (which the
        // repairs drop), is dropped, with its reason, and nothing is written.
        const wallOf = (d: { notes: RebuildNotes }): string => show(d.notes.droppedElements.filter(x => x.list === 'openings').map(x => [x.id, x.reason]))
        const dropped = show([['li-OpOther001', 'its wall does not exist']])
        for (const [what, doc] of [
          ['an opening on a missing wall', ofpWith([{ ...ofpDoor({}), wall: 'l-Missing001' }])],
          ['an opening on a wall of no length', ofpWith([ofpDoor({})], {}, { start: [0, 0], end: [0, 0] })]
        ] as [string, JsonObject][]) {
          let back
          try {
            back = importing(doc, what)
          } catch (e) {
            fail(`${what}: the import threw ${(e as Error)?.message}`)
          }
          check((back.simpledraw.data as JsonObject).lineItems === undefined, `${what}: ${show((back.simpledraw.data as JsonObject).lineItems)}`)
          check(wallOf(back) === dropped, `${what}: dropped ${wallOf(back)}`)
        }
        c.count(4)
        // Two walls with one id: the opening's wall is the first of them, as OFP
        // resolves a reference. Both converted, the door is on the first.
        const second = { ...ofpWall(), start: [-2, 5], end: [2, 5] }
        const both = importing({ ...ofpWith([ofpDoor({ swingSide: 'left' })]), walls: [ofpWall(), second] }, 'two walls with one id')
        const onFirst = ((both.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
        check(onFirst.length === 1 && onFirst[0].line === 'l-OpWall0001', `two walls with one id: ${show(onFirst)}`)
        // The first dropped (a negative width): the door resolved to it, as ids are
        // settled before any element is dropped, so it is dropped too, not moved onto
        // the second.
        const firstBad = importing({ ...ofpWith([ofpDoor({ swingSide: 'left' })]), walls: [{ ...ofpWall(), leftWidth: -1 }, second] }, 'the first of two walls dropped')
        check((firstBad.simpledraw.data as JsonObject).lineItems === undefined, `the first of two walls dropped: ${show((firstBad.simpledraw.data as JsonObject).lineItems)}`)
        check(wallOf(firstBad) === dropped, `the first of two walls dropped: ${wallOf(firstBad)}`)
        // A door's fingerprint reads the first wall's widths too: a second wall with
        // the id and other widths leaves the door's residue (its explicit 50) applied.
        const own = exporting(onWall([door('li-OpDoor0001', { percentOpen: 50 })]), 'a door with a residue')
        const withSecond = clone(own.ofp)
        ;(withSecond.walls as JsonObject[]).push({ id: 'l-OpWall0001', start: [-2, 5], end: [2, 5], leftWidth: 0.1, rightWidth: 0.1 })
        const read = importOfp(JSON.stringify(withSecond))
        if (!read.ok) fail(`a second wall with the door's wall's id: the import failed: ${read.reason}`)
        const restored = (((read.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]).find(x => x.id === 'li-OpDoor0001')
        check(restored !== undefined && (restored.itemAttributes as JsonObject).percentOpen === 50 && !read.notes.changed.includes('li-OpDoor0001'),
          `a second wall with the door's wall's id: ${show(restored)}, changed ${show(read.notes.changed)}`)
        c.count(3)
      }
    },
    {
      // An opening OFP cannot hold is kept whole. One at a negative position, which
      // the app draws neither in plan nor as a gap in its wall, is listed as lost; a
      // width of 0, a door of no height or a window with a negative sill, which the
      // app draws otherwise, as drawn differently. Nothing is under the catch-all.
      id: 'openings/no-core-form',
      run (c) {
        const cases: [string, JsonObject, boolean][] = [
          ['a door 0 m wide', door('li-OpHeld0001', { width: 0 }, { width: 0 }), false],
          ['a door at -0.1 m', door('li-OpHeld0001', {}, { position: -0.1 }), true],
          ['a window at -0.1 m', window_('li-OpHeld0001', {}, { position: -0.1 }), true],
          ['a door 0 m wide at -0.1 m', door('li-OpHeld0001', { width: 0 }, { width: 0, position: -0.1 }), true],
          ['a door 0 m tall', door('li-OpHeld0001', { height: 0 }), false],
          ['a door -1 m tall', door('li-OpHeld0001', { height: -1 }), false],
          ['a window with a sill of -0.1 m', window_('li-OpHeld0001', { base: -0.1 }), false]
        ]
        for (const [what, li, lost] of cases) {
          const r = roundTrips(onWall([li, door('li-OpDoor0001')]), what)
          check(openings(r).map(o => o.id).join() === 'li-OpDoor0001', `${what}: openings ${show(openings(r).map(o => o.id))}`)
          const held = isJsonObject(r.ofp.extensions) && isJsonObject(r.ofp.extensions.simpledraw) ? r.ofp.extensions.simpledraw.elements : undefined
          check(Array.isArray(held) && held.length === 1 && canonicalJson(held[0]) === canonicalJson(li), `${what}: held ${show(held)}`)
          check(show(kept(r, 'drawn differently')) === show(lost ? [] : ['li-OpHeld0001']), `${what}: listed ${show(kept(r, 'drawn differently'))}`)
          const lostLines = r.report.sections[0].lines
          const want = lost ? [{ text: '1 door or window at a negative position or past an end of its wall, which SimpleDraw does not draw', ids: ['li-OpHeld0001'] }] : []
          check(show(lostLines) === show(want), `${what}: Lost ${show(lostLines)}`)
          check(catchAll(r).length === 0, `${what}: catch-all ${show(catchAll(r))}`)
          c.count(1)
        }
        // Two, and the plural.
        const two = roundTrips(onWall([door('li-OpHeld0001', {}, { position: -0.1 }), window_('li-OpHeld0002', {}, { position: -2 })]), 'two openings at negative positions')
        check(show(two.report.sections[0].lines) === show([{ text: '2 doors and windows at a negative position or past an end of their wall, which SimpleDraw does not draw', ids: ['li-OpHeld0001', 'li-OpHeld0002'] }]), `two: Lost ${show(two.report.sections[0].lines)}`)
      }
    },
    {
      // A window offset that takes its inset past the largest number is refused, in
      // the converter's words, named as the SimpleDraw file holds it.
      id: 'refusal/opening-values',
      run (c) {
        const cases: [string, JsonObject, string][] = [
          ['a window offset of -1e308', onWall([window_('li-OpWin00001', { offset: -1e308 })]), "li-OpWin00001's offset is too large to convert"],
          ['a door at 1e308 m with a residue', onWall([door('li-OpDoor0001', { percentOpen: 50 }, { position: 1e308 })]), 'li-OpDoor0001 holds a number too large to round']
        ]
        for (const [what, sd, reason] of cases) {
          try {
            simpledraw.toOfp(sd)
            fail(`${what}: the export wrote a file`)
          } catch (e) {
            if (!(e instanceof ConversionRefused)) fail(`${what}: threw ${(e as Error)?.constructor?.name}: ${(e as Error)?.message}`)
            check(e.reportText.includes('The file holds values the converter cannot carry: ') && e.reportText.includes(reason), `${what}: ${e.reportText}`)
          }
          c.count(1)
        }
        // With nothing to restore, a door at 1e308 m has no fingerprint to round,
        // and converts. With none, read back it is another tool's door, overhanging.
        roundTrips(onWall([door('li-OpDoor0001', {}, { position: 1e308 })]), 'a door at 1e308 m', ['opening-overhang'])
        c.count(1)
      }
    },
    {
      // Each report row on doors and windows holds only under its own condition:
      // SimpleDraw's own values written out or left out are not listed; a sliding
      // door with its arrows off is; a value no row names is the catch-all's.
      id: 'report/export/opening-same-value',
      run (c) {
        const notListed: [string, JsonObject[], JsonObject?, JsonObject?][] = [
          ['percentOpen 50 written out', [door('li-OpDoor0001', { percentOpen: 50 })]],
          ['no offset', [without(door('li-OpDoor0001'), 'offset')]],
          ['a barn door with an offset', [door('li-OpDoor0001', { doorKind: 'slidingFront', offset: 0.2 })]],
          ['a percentOpen capped by an offset', [door('li-OpDoor0001', { percentOpen: 80, offset: 0.1 })]],
          ['a bifold with no leaves', [door('li-OpDoor0001', { doorKind: 'bifold' })]],
          ['sliding panels with no leaves', [door('li-OpDoor0001', { doorKind: 'slidingInOpening' })]],
          ['one leaf written out', [door('li-OpDoor0001', { leaves: 1 })]],
          ['a bifold of 9 leaves (clamped to 8)', [door('li-OpDoor0001', { doorKind: 'bifold', leaves: 9 })]],
          ['an arch at 2.4 m', [door('li-OpDoor0001', { doorKind: 'arch', height: 2.4 })]],
          ['a doorway\'s leaf keys', [door('li-OpDoor0001', { doorKind: 'opening', percentOpen: 30, hinge: 'right', glazed: true, leaves: 2, arrows: false })]],
          ['arrows on a hinged door', [door('li-OpDoor0001', { arrows: false })]],
          ['a vertical sliding door\'s leaves and glazing', [door('li-OpDoor0001', { doorKind: 'verticalSliding', leaves: 3, glazed: true })]],
          ['a vertical sliding door of 2.5 leaves', [door('li-OpDoor0001', { doorKind: 'verticalSliding', leaves: 2.5 })]],
          ['a stale width', [door('li-OpDoor0001', { width: 1 })]],
          ['an anchor naming neither end', [door('li-OpDoor0001', {}, { anchorPoint: 'p-Nowhere001' })]],
          ['a leaf colour named grey', [door('li-OpDoor0001', { colors3d: { leaf: 'Grey' } })]],
          ['a leaf colour equal to the style\'s', [door('li-OpDoor0001', { colors3d: { leaf: '#00FF00' } })], undefined, { drawingStyle3d: { doorLeafColor: 'lime' } }],
          ['a door height of 2.0 written out', [door('li-OpDoor0001', { height: 2 })]],
          ['an imperial door height of 80 in written out', [door('li-OpDoor0001', { height: 2.032 })], undefined, { units: 'in' }],
          ['no segments', [without(window_('li-OpWin00001'), 'segments')]],
          ['a sill and height written out', [window_('li-OpWin00001', { base: 0.8, height: 1.2 })]],
          ['an imperial sill and height written out', [window_('li-OpWin00001', { base: 0.8128, height: 1.2192, offset: 0.1524 })], { outsideWidth: 0.3048 }, { units: 'ft' }],
          ['a frame colour named white', [window_('li-OpWin00001', { colors3d: { frame: 'White' } })]],
          ['hinge and opening on a window', [window_('li-OpWin00001', { hinge: 'left', opening: 'inward' })]],
          // A percent whose angle (1.8 per cent) is off OFP's 0.001° grid: 22.22222202°
          // is held as 22.222°, and 0.00018° as 0°.
          ['a percentOpen of 12.3456789', [door('li-OpDoor0001', { percentOpen: 12.3456789 })]],
          ['a percentOpen of 0.0001', [door('li-OpDoor0001', { percentOpen: 0.0001 })]],
          // SimpleDraw's own defaults, written out or left out.
          ['no hinge', [without(door('li-OpDoor0001'), 'hinge')]],
          ['no opening', [without(door('li-OpDoor0001'), 'opening')]],
          ['glazed: false written out', [door('li-OpDoor0001', { glazed: false })]],
          ['doorKind hinged written out', [door('li-OpDoor0001', { doorKind: 'hinged' })]],
          ['an empty colors3d on a door', [door('li-OpDoor0001', { colors3d: {} })]],
          ['an empty colors3d on a window', [window_('li-OpWin00001', { colors3d: {} })]],
          ['a window with no offset', [without(window_('li-OpWin00001'), 'offset')]],
          // In a wall whose width is off the 0.0001 m grid (2¼ in is 0.05715 m):
          // no offset is still 0, and an offset of 1 in (inset 0.03175 m, held as
          // 0.0318 m) is one of several four-decimal offsets at core's inset.
          ['a window with no offset in a 2¼ in wall', [without(window_('li-OpWin00001'), 'offset')], { outsideWidth: 0.05715 }, { units: 'in' }],
          ['a window 1 in out in a 2¼ in wall', [window_('li-OpWin00001', { offset: 0.0254 })], { outsideWidth: 0.05715 }, { units: 'in' }],
          // An offset with more decimals than core keeps: inset 0.149996 m, held as 0.15.
          ['a window offset 0.150004 m', [window_('li-OpWin00001', { offset: 0.150004 })]]
        ]
        for (const [what, items, widths, extra] of notListed) {
          const r = roundTrips(onWall(items, widths ?? { outsideWidth: 0.3 }, extra ?? {}), what)
          check(r.report.sections[1].lines.length === 0, `${what}: ${show(r.report.sections[1].lines)}`)
          const res = residueOf(openings(r)[0])
          check(res !== undefined && (Object.keys(res.set ?? {}).length > 0 || (res.unset ?? []).length > 0), `${what}: no residue entry, so no row was asked`)
          c.count(1)
        }
        // A sliding door with its arrows off is listed under its kind only.
        const slide = roundTrips(onWall([door('li-OpDoor0001', { doorKind: 'pocket', arrows: false })]), 'a pocket door without arrows')
        check(show(kept(slide, 'without arrows')) === show(['li-OpDoor0001']) && catchAll(slide).length === 0, `a pocket door without arrows: ${show(slide.report.sections[1].lines)}`)
        // Values no row names: the catch-all, and nothing else.
        const caught: [string, JsonObject, JsonObject?][] = [
          ['a door 2.00005 m tall', door('li-OpDoor0001', { height: 2.00005 })],
          ['a grey leaf beside a colour slot the app does not know', door('li-OpDoor0001', { colors3d: { leaf: 'grey', trim: 'red' } })]
        ]
        for (const [what, li, widths] of caught) {
          const r = roundTrips(onWall([li], widths ?? { outsideWidth: 0.3 }), what)
          check(show(catchAll(r)) === show([li.id]) && r.report.sections[1].lines.length === 1, `${what}: ${show(r.report.sections[1].lines)}`)
          c.count(1)
        }
        // A window's offset is rebuilt by subtraction from its inset; each of these
        // subtractions is inexact in binary (0.3 - 0.2 is 0.09999999999999998), and
        // each offset still comes back as stored, with no extension at all.
        const exact: [JsonObject, number][] = [
          [{ outsideWidth: 0.3 }, 0.1], [{ outsideWidth: 0.3 }, 0.2], [{ outsideWidth: 0.2 }, 0.05],
          [{ outsideWidth: 0.3048 }, 0.0762], [{ outsideWidth: 0.3048 }, 0.1016],
          // On the right face: inset 0.05 + 0.15 m, and back 0.2 - 0.05.
          [{ outsideWidth: 0.05, insideWidth: 0.05 }, 0.15],
          // Off the 0.0001 m grid, at offset 0: core's inset is 0.0572, and 0.05715 -
          // 0.0572 is not 0.
          [{ outsideWidth: 0.05715 }, 0], [{ outsideWidth: 0.12345 }, 0]
        ]
        for (const [widths, offset] of exact) {
          const r = roundTrips(onWall([window_('li-OpWin00001', { offset })], widths), `a window at offset ${offset} in ${show(widths)}`)
          check(opening(r, 'li-OpWin00001').extensions === undefined, `a window at offset ${offset} in ${show(widths)}: ${show(opening(r, 'li-OpWin00001').extensions)}`)
          c.count(1)
        }
      }
    }
  ]
}
