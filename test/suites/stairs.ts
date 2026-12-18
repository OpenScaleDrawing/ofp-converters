// Staircases: the stairs worked example (sample 12's two flights, and the L-stair
// of sample 38), sample 29's stair, the tolerances that decide which parts chain into one run
// and which landing is one more going, a text attached to a later part of a run,
// and the rules each way. Expected values are worked out by hand from the samples
// and the worked examples, never taken from the converter.

import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { FINGERPRINTS_PATH } from './worked-examples.ts'
import { partialExport } from '../../src/simpledraw/partial.ts'
import { fingerprint } from '../../src/simpledraw/fingerprint.ts'
import { crossCheck } from '../../src/simpledraw/report/build.ts'
import type { EntryFacts } from '../../src/simpledraw/report/declarations.ts'
import { stairParts } from '../../src/simpledraw/sections/stairs.ts'
import { readsOf, residueNamesOf } from '../../src/simpledraw/import/rebuild.ts'
import { itemContext } from '../../src/simpledraw/sections/items.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'

// ---- Drawings -------------------------------------------------------------------

const drawing = (items: JsonObject[], extra: JsonObject = {}): JsonObject => ({
  name: 'Stairs', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data: { items }, formatVersion: 4, ...extra
})
// A staircase part: centre, angle (radians), width, length and its attributes.
const part = (id: string, x: number, y: number, angle: number, width: number, length: number, attrs: JsonObject): JsonObject => ({
  id, type: 'item', itemType: 'staircase', x, y, angle, draft: false, width, length, itemAttributes: attrs
})
// An OFP file with only the canvas view and these staircases.
const ofpFile = (stairs: JsonObject[]): JsonObject => ({
  openfloorplan: '0.0.1',
  metadata: { name: 'Stairs' },
  displayUnits: 'm',
  views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }],
  defaultView: 'simpledraw.canvas',
  stairs
})

const stairsOf = (r: ExportResult | JsonObject): JsonObject[] => {
  const doc = 'ofp' in r && isJsonObject(r.ofp) ? r.ofp : r as JsonObject
  return (Array.isArray(doc.stairs) ? doc.stairs : []) as JsonObject[]
}
const core = (el: JsonObject): JsonObject => {
  const c = { ...el }
  delete c.extensions
  return c
}
function stairOf (r: ExportResult | JsonObject, id: string): JsonObject {
  const s = stairsOf(r).find(x => x.id === id)
  if (s === undefined) fail(`no staircase ${id} in ${show(stairsOf(r).map(x => x.id))}`)
  return s
}
function sameJson (what: string, got: Json | undefined, want: Json): void {
  if (got === undefined || canonicalJson(got) !== canonicalJson(want)) fail(`${what}: ${show(got)}, expected ${show(want)}${got === undefined ? '' : ` (first difference ${show(firstDifference(got, want))})`}`)
}
const kept = (r: ExportResult, kind: string): string[] =>
  r.report.sections[1].lines.filter(l => l.text.includes(kind)).flatMap(l => l.ids ?? [])

// The export of a drawing, and its import, which must give the drawing back exactly
// with nothing noted.
function roundTrips (sd: JsonObject, what: string): ExportResult {
  const r = exporting(sd, what)
  const back = importing(r.bytes, what)
  if (canonicalJson(back.simpledraw) !== canonicalJson(sd)) fail(`${what}: the round trip differs at ${show(firstDifference(back.simpledraw, sd))}`)
  const problems = notesProblems(back.notes)
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return r
}

function sample (c: CaseContext, root: string, n: string): JsonObject {
  const rel = samplePaths(root).get(n)
  if (rel === undefined) throw new DidNotRun(`there is no sample ${n}`)
  return c.parseJson(c.readText(rel), rel) as JsonObject
}

// ---- The stairs worked example, and sample 29's stair ----------------------------------

// The straight flight and the flight turned by 180°, as the example gives them.
const WE2_STRAIGHT: JsonObject = {
  id: 'i-Tfm4WfeDV0', start: [-4, -1.5], direction: 0, width: 1, rise: 2.4,
  segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }]
}
const WE2_TURNED: JsonObject = {
  id: 'i-ZCs9aQKZiu', start: [-1, 1.5], direction: 180, width: 1, rise: 2.6,
  segments: [{ type: 'flight', risers: 14, length: 2.7857 }, { type: 'landing', length: 0.2143 }]
}
// The L-stair from parts, as the example gives it.
const WE2_L: JsonObject = {
  id: 'i-y1qQaccQCn', start: [1.1, -2], direction: 90, width: 0.9, rise: 2.4,
  segments: [
    { type: 'flight', risers: 6, length: 1.5 },
    { type: 'landing', length: 0.3 },
    { type: 'landing', turn: 'left' },
    { type: 'flight', risers: 6, length: 1.5 },
    { type: 'landing', length: 0.3 }
  ]
}
// Sample 29's stair, as the whole-plan worked example gives it, less the stacking
// that drawing order adds.
const SAMPLE_29_STAIR: JsonObject = {
  id: 'i-97M1AKtuvd', start: [-3.5, 2.45], direction: 180, width: 1, rise: 2.4,
  segments: [{ type: 'flight', risers: 12, length: 2.2917 }, { type: 'landing', length: 0.2083 }]
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // Both of sample 12's flights, core exactly as the example gives it.
      id: 'partial/12/we2-core',
      run (c) {
        const doc = partialExport(sample(c, s.root, '12')).doc
        for (const want of [WE2_STRAIGHT, WE2_TURNED]) {
          sameJson(`sample 12's ${want.id as string}`, core(stairOf(doc, want.id as string)), want)
          c.count(1)
        }
      }
    },
    {
      // The straight flight comes back exactly and carries no extension; the turned
      // one gives back only its stored angle, 3.141593, which 180° rebuilds as π.
      id: 'partial/12/we2-residue',
      run (c) {
        const doc = partialExport(sample(c, s.root, '12')).doc
        const straight = stairOf(doc, 'i-Tfm4WfeDV0')
        check(straight.extensions === undefined, `i-Tfm4WfeDV0 carries ${show(straight.extensions)}`)
        const r = residueOf(stairOf(doc, 'i-ZCs9aQKZiu'))
        check(r !== undefined, 'i-ZCs9aQKZiu has no residue')
        const rest = { ...r } as JsonObject
        delete rest.fp
        sameJson('i-ZCs9aQKZiu\'s residue', rest, { set: { '/i-ZCs9aQKZiu/angle': 3.141593 } })
        c.count(2)
      }
    },
    {
      // Two assertions under one id. (a) The core and reads the turned flight's
      // fingerprint is taken over are the example's: its core as written there, and
      // no other element (it starts on no landing). This holds whatever the hash.
      // (b) The hash is the one published with the example (as corrected, where the
      // expected file records a correction), or the expected file marks that value
      // withdrawn, with a reason; either change needs a current review record, which
      // the gate checks. The published value is never replaced by the converter's.
      id: 'we/2/fingerprint',
      run (c) {
        const expected = c.readJson(FINGERPRINTS_PATH)
        if (!isJsonObject(expected)) throw new DidNotRun(`${FINGERPRINTS_PATH} is not an object`)
        const want = expected['i-ZCs9aQKZiu']
        if (!isJsonObject(want) || typeof want.fp !== 'string') throw new DidNotRun(`${FINGERPRINTS_PATH} has no fingerprint for i-ZCs9aQKZiu`)
        const doc = partialExport(sample(c, s.root, '12')).doc
        const el = stairOf(doc, 'i-ZCs9aQKZiu')
        sameJson('(a) i-ZCs9aQKZiu\'s core', core(el), WE2_TURNED)
        const written = residueOf(el)?.fp
        const ofExample = fingerprint('stair', WE2_TURNED)
        check(written === ofExample, `(a) the written fingerprint ${show(written)} is not that of the example's core with no reads, ${ofExample}`)
        c.count(1)
        if (want.status === 'withdrawn') {
          check(typeof want.reason === 'string' && want.reason !== '', `(b) ${FINGERPRINTS_PATH} withdraws i-ZCs9aQKZiu's value with no reason`)
        } else {
          check(written === want.fp, `(b) i-ZCs9aQKZiu: the converter writes ${show(written)}, the example publishes ${want.fp} (${String(want.status)}); the core and reads agree with the example field by field, so the published value does not reproduce from them`)
        }
        c.count(1)
      }
    },
    {
      // Sample 29's stair, core exactly as its worked example gives it, drawing order aside.
      id: 'partial/29/stairs',
      run (c) {
        const doc = partialExport(sample(c, s.root, '29')).doc
        check(stairsOf(doc).length === 1, `sample 29 has ${stairsOf(doc).length} staircases`)
        const got = core(stairOf(doc, 'i-97M1AKtuvd'))
        delete got.stacking
        sameJson('sample 29\'s i-97M1AKtuvd', got, SAMPLE_29_STAIR)
        c.count(1)
      }
    },
    {
      // Sample 38's L-stair is one OFP staircase as the worked example describes it: flight
      // A, a 90° left turn where the flat part lies, flight B. Its residue names the
      // flat part and B, in that order, and gives back A's stored angle; neither
      // later part is an OFP element of its own. The three flights not chained stay
      // staircases of their own.
      id: 'sample/38/one-stair',
      run (c) {
        const r = exporting(sample(c, s.root, '38'), 'sample 38')
        sameJson('sample 38\'s L-stair', core(stairOf(r, 'i-y1qQaccQCn')), WE2_L)
        const res = residueOf(stairOf(r, 'i-y1qQaccQCn'))
        check(res !== undefined && show(res.ids) === show(['i-UQv08ZGIXk', 'i-mlnL85sME4']), `the L-stair's residue ids: ${show(res?.ids)}`)
        check(res!.set?.['/i-y1qQaccQCn/angle'] === -1.570796, `the L-stair's residue does not give back A's angle: ${show(res!.set)}`)
        check(show(stairsOf(r).map(x => x.id)) === show(['i-Tfm4WfeDV0', 'i-ZCs9aQKZiu', 'i-M9qqZwY3u4', 'i-y1qQaccQCn']), `sample 38's staircases: ${show(stairsOf(r).map(x => x.id))}`)
        c.count(1)
      }
    },

    // ---- Tolerances ---------------------------------------------------------------------
    {
      // A part whose bottom edge is 0.005 m past the last one's top edge chains: one
      // staircase, its residue naming the second part and giving back where it
      // stands. Just inside the 0.01 m tolerance, 0.0099 m, chains too.
      id: 'tolerance/stair-chaining/inside',
      run (c) {
        const r = roundTrips(c.parseJson(c.readText(`${FORWARD}/chaining-0005.json`), 'chaining-0005') as JsonObject, 'chaining-0005')
        check(stairsOf(r).length === 1, `chaining-0005 has ${stairsOf(r).length} staircases`)
        const res = residueOf(stairOf(r, 'i-Ch0005A001'))
        check(show(res?.ids) === show(['i-Ch0005B001']), `chaining-0005's residue ids: ${show(res?.ids)}`)
        check(res?.set?.['/i-Ch0005B001/y'] === 1.805, `chaining-0005's residue does not give back B's y: ${show(res?.set)}`)
        sameJson('chaining-0005\'s segments', stairOf(r, 'i-Ch0005A001').segments, [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 },
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
        ])
        // A at the origin, 1.8 m long: its top edge is at y 0.9; B's centre 0.9 m
        // beyond its own bottom edge.
        const near = roundTrips(drawing([
          part('i-ChNearA001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-ChNearB001', 0, 1.8099, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        ]), 'a gap of 0.0099 m')
        check(stairsOf(near).length === 1, `a gap of 0.0099 m gives ${stairsOf(near).length} staircases`)
        c.count(2)
      }
    },
    {
      // 0.02 m apart, and just outside the tolerance, 0.0101 m: two staircases, the
      // second with its own base height, since its bottom edge is not on the first's
      // top landing either.
      id: 'tolerance/stair-chaining/outside',
      run (c) {
        const r = roundTrips(c.parseJson(c.readText(`${FORWARD}/chaining-002.json`), 'chaining-002') as JsonObject, 'chaining-002')
        check(stairsOf(r).length === 2, `chaining-002 has ${stairsOf(r).length} staircases`)
        const b = stairOf(r, 'i-Ch0020B001')
        check(b.baseHeight === 1.2 && b.from === undefined, `chaining-002's second staircase: baseHeight ${show(b.baseHeight)}, from ${show(b.from)}`)
        const far = roundTrips(drawing([
          part('i-ChFarA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-ChFarB0001', 0, 1.8101, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        ]), 'a gap of 0.0101 m')
        check(stairsOf(far).length === 2 && stairOf(far, 'i-ChFarB0001').from === undefined, `a gap of 0.0101 m: ${show(stairsOf(far).map(core))}`)
        c.count(2)
      }
    },
    {
      // Risers 1e-6 m apart are not equal: two staircases, the second starting on the
      // first's top landing (segment 1). Just outside the 1e-9 m tolerance, 1.1e-9 m
      // a riser, the same; just inside, 0.9e-9 m, one staircase.
      id: 'tolerance/riser-equality/outside',
      run (c) {
        const r = roundTrips(c.parseJson(c.readText(`${FORWARD}/riser-equality-1e-6.json`), 'riser-equality-1e-6') as JsonObject, 'riser-equality-1e-6')
        check(stairsOf(r).length === 2, `riser-equality-1e-6 has ${stairsOf(r).length} staircases`)
        sameJson('riser-equality-1e-6\'s second staircase\'s start', stairOf(r, 'i-ReStairB01').from, { stair: 'i-ReStairA01', segment: 1 })
        const pair = (d: number, what: string): ExportResult => roundTrips(drawing([
          part('i-ReTolA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-ReTolB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2 + 6 * d, treads: 6, base: 1.2 })
        ]), what)
        check(stairsOf(pair(1.1e-9, '1.1e-9 m a riser')).length === 2, 'risers 1.1e-9 m apart chained')
        check(stairsOf(pair(0.9e-9, '0.9e-9 m a riser')).length === 1, 'risers 0.9e-9 m apart did not chain')
        c.count(3)
      }
    },
    {
      // A part whose base is the last one's top within 1e-9 m chains: 0.9e-9 m off,
      // one staircase; 1.1e-9 m off, two, the second with its own base height.
      id: 'tolerance/stair-base',
      run (c) {
        const pair = (d: number, what: string): ExportResult => roundTrips(drawing([
          part('i-BsTolA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-BsTolB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 + d })
        ]), what)
        check(stairsOf(pair(0.9e-9, '0.9e-9 m off')).length === 1, 'a base 0.9e-9 m off did not chain')
        const apart = pair(1.1e-9, '1.1e-9 m off')
        check(stairsOf(apart).length === 2 && stairOf(apart, 'i-BsTolB0001').baseHeight === 1.2 + 1.1e-9, `a base 1.1e-9 m off: ${show(stairsOf(apart).map(core))}`)
        c.count(2)
      }
    },
    {
      // A landing 0.0005 m longer than one going after a flight is that flight's top
      // tread: one part. So is one 0.0009 m longer.
      id: 'tolerance/stair-pattern/inside',
      run (c) {
        for (const extra of [0.0005, 0.0009]) {
          const parts = stairParts(patternStair(extra))
          check(parts !== undefined && parts.length === 1 && parts[0].treads === 12, `a landing ${extra} m past one going: ${show(parts)}`)
          check(Math.abs(parts![0].l - (3 + extra)) < 1e-12, `a landing ${extra} m past one going gives a part ${parts![0].l} m long`)
          c.count(1)
        }
      }
    },
    {
      // 0.05 m longer, or just outside the 0.001 m tolerance at 0.0011 m: the flight
      // is a part of 11 treads and the landing a flat part. Until the report has a
      // line for the top riser such a part loses, the import lists the staircase as
      // not converted yet.
      id: 'tolerance/stair-pattern/outside',
      run (c) {
        for (const extra of [0.05, 0.0011]) {
          const parts = stairParts(patternStair(extra))
          check(parts !== undefined && parts.length === 2 && parts[0].treads === 11 && parts[0].l === 2.75 && parts[1].treads === 1 && Math.abs(parts[1].l - (0.25 + extra)) < 1e-12,
            `a landing ${extra} m past one going: ${show(parts)}`)
          const back = importing(ofpFile([patternStair(extra)]), `a landing ${extra} m past one going`)
          check(back.notes.notConverted.some(n => n.list === 'stairs'), `a landing ${extra} m past one going is not listed as not converted`)
          c.count(1)
        }
      }
    },
    {
      // Each side of the drift a run's rebuild may give a part's height or base,
      // 1e-6 m: within it, not listed (rounding); beyond it, the catch-all.
      id: 'tolerance/stair-drift',
      run (c) {
        const entry = (key: string, stored: number, rebuilt: number): EntryFacts => {
          const el = part('i-DrStair001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, [key]: stored })
          const re = part('i-DrStair001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, [key]: rebuilt })
          const file = drawing([el])
          return { where: 'element', id: 'i-DrStair001', list: 'items', path: ['itemAttributes', key], original: el, loaded: el, rebuilt: re, file, loadedFile: file }
        }
        for (const key of ['height', 'base']) {
          check(crossCheck([entry(key, 1.2, 1.2 + 0.9e-6)], new Map()).size === 0, `a ${key} 0.9e-6 m off reaches the catch-all`)
          check(crossCheck([entry(key, 1.2, 1.2 + 1.1e-6)], new Map()).size === 1, `a ${key} 1.1e-6 m off is not in the catch-all`)
          c.count(1)
        }
      }
    },
    {
      // Each side of the footprint a run's rebuild may give a later part, the 0.01 m
      // chaining tolerance at a corner: within it, not listed (rounding); beyond it,
      // the catch-all. A square flat part stored a quarter turn round has the same
      // footprint.
      id: 'tolerance/stair-footprint',
      run (c) {
        const at = (x: number, angle = 0): JsonObject => part('i-FpStair001', x, 0, angle, 0.9, 0.9, { height: 0, treads: 1, base: 1.2 })
        const entry = (key: string, stored: JsonObject, rebuilt: JsonObject): EntryFacts => {
          const file = drawing([stored])
          return { where: 'element', id: 'i-FpStair001', list: 'items', path: [key], original: stored, loaded: stored, rebuilt, file, loadedFile: file }
        }
        check(crossCheck([entry('x', at(0.0099), at(0))], new Map()).size === 0, 'a part 0.0099 m off reaches the catch-all')
        check(crossCheck([entry('x', at(0.0101), at(0))], new Map()).size === 1, 'a part 0.0101 m off is not in the catch-all')
        check(crossCheck([entry('angle', at(0, Math.PI / 2), at(0))], new Map()).size === 0, 'a square part stored a quarter turn round reaches the catch-all')
        check(crossCheck([entry('angle', at(0, Math.PI / 4), at(0))], new Map()).size === 1, 'a square part stored an eighth of a turn round is not in the catch-all')
        c.count(4)
      }
    },

    // ---- A text attached to a later part of a run ---------------------------------------
    {
      // The text is written where it is drawn, with no core attachment: OFP gives a
      // staircase no centre. Its attachment comes back through its residue, and the
      // run's residue names the part it is attached to.
      id: 'forward/text-on-stair/no-core-attachment',
      run (c) {
        const sd = c.parseJson(c.readText(`${FORWARD}/text-on-stair.json`), 'text-on-stair') as JsonObject
        const r = roundTrips(sd, 'text-on-stair')
        const label = ((r.ofp.labels ?? []) as JsonObject[]).find(l => l.id === 't-TsLabel001')
        check(label !== undefined && label.attachment === undefined && show(label.position) === show([0, 1.8]), `the label: ${show(label)}`)
        const text = ((sd.data as JsonObject).texts as JsonObject[])[0]
        sameJson('the label\'s residue', residueOf(label)?.set, { '/t-TsLabel001/attachment': text.attachment as Json })
        check(show(residueOf(stairOf(r, 'i-TsStairA01'))?.ids) === show(['i-TsStairB01']), 'the run\'s residue does not name i-TsStairB01')
        c.count(1)
      }
    },
    {
      // The label's fingerprint reads the staircase, keyed by the run's OFP id, the
      // first part's: moving the staircase breaks it, and the text comes back
      // unattached where the label stands, its staircase and itself listed as changed.
      id: 'forward/text-on-stair/fingerprint-reads-stair',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/text-on-stair.json`), 'text-on-stair')
        const label = ((r.ofp.labels ?? []) as JsonObject[]).find(l => l.id === 't-TsLabel001')!
        const stair = stairOf(r, 'i-TsStairA01')
        const fp = residueOf(label)?.fp
        const reads = fingerprint('label', label, [{ id: 'i-TsStairA01', kind: 'stair', element: stair, read: 'core' }])
        check(fp === reads, `the label's fingerprint ${show(fp)} is not that of its core reading the staircase as i-TsStairA01, ${reads}`)
        check(fp !== fingerprint('label', label), 'the label\'s fingerprint does not depend on the staircase')
        const moved = clone(r.ofp)
        stairOf(moved, 'i-TsStairA01').start = [0.5, -0.9]
        const back = importing(JSON.stringify(moved), 'text-on-stair, its staircase moved')
        const text = ((back.simpledraw.data as JsonObject).texts as JsonObject[]).find(t => t.id === 't-TsLabel001')
        check(text !== undefined && text.attachment === undefined && text.x === 0 && text.y === 1.8, `the text after the move: ${show(text)}`)
        check(back.notes.changed.includes('t-TsLabel001') && back.notes.changed.includes('i-TsStairA01'), `listed as changed: ${show(back.notes.changed)}`)
        c.count(1)
      }
    },
    {
      // With the staircase deleted, as another tool might, the import does not stop:
      // the text stands at its x, y with no attachment, and the label is listed as
      // changed.
      id: 'forward/text-on-stair/stair-deleted-reimport',
      run (c) {
        const r = exporting(c.readText(`${FORWARD}/text-on-stair.json`), 'text-on-stair')
        const doc = clone(r.ofp)
        delete doc.stairs
        const back = importing(JSON.stringify(doc), 'text-on-stair, its staircase deleted')
        const data = back.simpledraw.data as JsonObject
        const text = (data.texts as JsonObject[]).find(t => t.id === 't-TsLabel001')
        check(text !== undefined && text.attachment === undefined && text.x === 0 && text.y === 1.8, `the text: ${show(text)}`)
        check(!Array.isArray(data.items) || data.items.length === 0, `items left: ${show(data.items)}`)
        check(back.notes.changed.includes('t-TsLabel001'), `listed as changed: ${show(back.notes.changed)}`)
        c.count(1)
      }
    },

    // ---- The rules each way ----------------------------------------------------------------
    {
      id: 'stairs/forward-rules',
      run (c) {
        // No height: SimpleDraw's 2.4 m, or 96 in in an imperial drawing; the round
        // trip still gives back no height.
        const metric = roundTrips(drawing([part('i-FrNoHgt001', 0, 0, 0, 1, 3, { treads: 12 })]), 'no height')
        check(stairOf(metric, 'i-FrNoHgt001').rise === 2.4, `no height: rise ${show(stairOf(metric, 'i-FrNoHgt001').rise)}`)
        const imperial = roundTrips(drawing([part('i-FrNoHgt001', 0, 0, 0, 1, 3, { treads: 12 })], { units: 'ft' }), 'no height, imperial')
        check(stairOf(imperial, 'i-FrNoHgt001').rise === 2.4384, `no height, imperial: rise ${show(stairOf(imperial, 'i-FrNoHgt001').rise)}`)
        check(kept(metric, 'staircase').length === 0, 'a staircase with no height is listed')
        // No treads: the plan's 12.
        const noTreads = roundTrips(drawing([part('i-FrNoTrd001', 0, 0, 0, 1, 3, { height: 2.4 })]), 'no treads')
        check((stairOf(noTreads, 'i-FrNoTrd001').segments as JsonObject[])[0].risers === 12, `no treads: ${show(stairOf(noTreads, 'i-FrNoTrd001').segments)}`)
        // Parts stored top first still make one run, under the bottom part's id.
        const reversed = roundTrips(drawing([
          part('i-FrRevB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 }),
          part('i-FrRevA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        ]), 'parts stored top first')
        check(show(stairsOf(reversed).map(x => x.id)) === show(['i-FrRevA0001']), `parts stored top first: ${show(stairsOf(reversed).map(core))}`)
        // Treads rounded (12.4 → 12) and clamped (2000 → 1000; 0 → 1, a part of one
        // riser): risers as drawn, the stored count back through the residue, listed.
        for (const [treads, risers] of [[12.4, 12], [12.6, 13], [2000, 1000]] as const) {
          const r = roundTrips(drawing([part('i-FrTreads01', 0, 0, 0, 1, 300, { height: 2.4, treads })]), `treads ${treads}`)
          check((stairOf(r, 'i-FrTreads01').segments as JsonObject[])[0].risers === risers, `treads ${treads}: ${show(stairOf(r, 'i-FrTreads01').segments)}`)
          check(show(kept(r, 'staircase')) === show(['i-FrTreads01']), `treads ${treads} is not listed`)
        }
        const zero = roundTrips(drawing([part('i-FrTreads01', 0, 0, 0, 1, 0.3, { height: 0.2, treads: 0 })]), 'treads 0')
        sameJson('treads 0', core(stairOf(zero, 'i-FrTreads01')), { id: 'i-FrTreads01', start: [0, -0.15], direction: 0, width: 1, segments: [{ type: 'landing', length: 0.3 }] })
        // A tread colour is the tread finish; parts of other colours do not chain;
        // the same colour named another way does.
        const coloured = (b: string): ExportResult => roundTrips(drawing([
          part('i-FrColA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, colors3d: { treads: '#F00' } }),
          part('i-FrColB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, colors3d: { treads: b } })
        ]), `treads #F00 then ${b}`)
        const red = coloured('red')
        sameJson('the tread finish', stairOf(red, 'i-FrColA0001').treadFinish, { color: '#ff0000' })
        check(stairsOf(red).length === 1, 'parts coloured #F00 and red do not chain')
        check(red.report.sections.every(x => x.lines.length === 0), `the same colour named two ways is reported: ${red.reportText}`)
        // A colour slot other than the treads' is 3D detail.
        const rail = roundTrips(drawing([part('i-FrRail0001', 0, 0, 0, 1, 3, { height: 2.4, treads: 12, colors3d: { treads: '#ff0000', rail: '#00ff00' } })]), 'a rail colour')
        check(show(kept(rail, '3D detail')) === show(['i-FrRail0001']), `a rail colour: ${rail.reportText}`)
        // A length the two rounded segments do not add up to comes back from them,
        // with no residue: 1.077 m over 12 treads is 0.9873 and 0.0898 m, which add
        // up to 1.0771 m.
        const odd = roundTrips(drawing([part('i-FrOdd00001', 0, 0, 0, 1, 1.077, { height: 2.4, treads: 12 })]), 'a length of 1.077 m')
        check(stairOf(odd, 'i-FrOdd00001').extensions === undefined, `a length of 1.077 m: ${show(stairOf(odd, 'i-FrOdd00001'))}`)
        check(stairsOf(coloured('#00ff00')).length === 2, 'parts coloured red and green chain')
        // A flat part straight on between two flights is a straight landing.
        const straight = roundTrips(drawing([
          part('i-FrStrA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-FrStrL0001', 0, 1.4, 0, 1, 1, { height: 0, treads: 1, base: 1.2 }),
          part('i-FrStrB0001', 0, 2.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        ]), 'a straight landing')
        sameJson('a straight landing', stairOf(straight, 'i-FrStrA0001').segments, [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }, { type: 'landing', length: 1 },
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
        ])
        // A flat part with B leaving to its right is a right turn. A runs north to
        // y 0.9; the landing covers x -0.5 to 0.5, y 0.9 to 1.9; B runs east from x 0.5.
        const right = roundTrips(drawing([
          part('i-FrRgtA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-FrRgtL0001', 0, 1.4, 0, 1, 1, { height: 0, treads: 1, base: 1.2 }),
          part('i-FrRgtB0001', 1.4, 1.4, -Math.PI / 2, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        ]), 'a right turn')
        sameJson('a right turn', stairOf(right, 'i-FrRgtA0001').segments, [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }, { type: 'landing', turn: 'right' },
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
        ])
        // A wider flight straight on, centred, takes its own segment width.
        const wider = roundTrips(drawing([
          part('i-FrWidA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-FrWidB0001', 0, 1.8, 0, 1.2, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        ]), 'a wider flight')
        sameJson('a wider flight', stairOf(wider, 'i-FrWidA0001').segments, [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 },
          { type: 'flight', risers: 6, length: 1.5, width: 1.2 }, { type: 'landing', length: 0.3, width: 1.2 }
        ])
        // A part of one riser is never merged: a flight on top of it starts its own
        // staircase on the first's landing, and the one-riser part has its own base.
        const one = roundTrips(drawing([
          part('i-FrOneA0001', 0, 0, 0, 1, 0.3, { height: 0.2, treads: 1, base: 0.5 }),
          part('i-FrOneB0001', 0, 1.05, 0, 1, 1.8, { height: 1.2, treads: 6, base: 0.7 })
        ]), 'a part of one riser')
        check(stairsOf(one).length === 2 && stairOf(one, 'i-FrOneA0001').baseHeight === 0.5, `a part of one riser: ${show(stairsOf(one).map(core))}`)
        // Nor does it start on another's landing: on top of a flight, it keeps its base.
        const onTop = roundTrips(drawing([
          part('i-FrTopA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-FrTopB0001', 0, 1.05, 0, 1, 0.3, { height: 0.2, treads: 1, base: 1.2 })
        ]), 'a part of one riser on a flight')
        const top = stairOf(onTop, 'i-FrTopB0001')
        check(top.from === undefined && top.baseHeight === 1.2, `a part of one riser on a flight: ${show(core(top))}`)
        c.count(15)
      }
    },
    {
      // A flight that turns off the side of another's top landing, with no flat part,
      // starts from that landing: no base height of its own, its base given back by
      // the landing's height. A runs north, two treads, its top landing x -0.5 to
      // 0.5, y 0 to 0.9; B runs west from its left edge.
      id: 'stairs/by-parts',
      run (c) {
        const r = roundTrips(drawing([
          part('i-BpStairA01', 0, 0, 0, 1, 1.8, { height: 0.4, treads: 2 }),
          part('i-BpStairB01', -1.4, 0.45, Math.PI / 2, 0.9, 1.8, { height: 1.2, treads: 6, base: 0.4 })
        ]), 'by parts')
        const b = stairOf(r, 'i-BpStairB01')
        sameJson('B\'s start', b.from, { stair: 'i-BpStairA01', segment: 1 })
        check(b.baseHeight === undefined && b.direction === 270, `B: ${show(core(b))}`)
        // Two flat parts on one footprint, facing opposite ways, each with its bottom
        // edge on the other: the first starts on the second's landing, and the second
        // has a base height of its own, since starting on the first's would be a loop.
        const loop = roundTrips(drawing([
          part('i-BpLoopA001', 0, 0, 0, 1, 1, { height: 0, treads: 1, base: 1 }),
          part('i-BpLoopB001', 0, 0, Math.PI, 1, 1, { height: 0, treads: 1, base: 1 })
        ]), 'two landings on each other')
        sameJson('two landings on each other', stairsOf(loop).map(x => [x.id, x.from ?? null, x.baseHeight ?? null]), [['i-BpLoopA001', { stair: 'i-BpLoopB001', segment: 0 }, null], ['i-BpLoopB001', null, 1]])
        const reads = readsOf('stairs', b, r.ofp, itemContext(drawing([])))
        check(reads.length === 1 && reads[0].id === 'i-BpStairA01' && reads[0].read === 'core' && reads[0].element === stairOf(r, 'i-BpStairA01'), `B's fingerprint reads ${show(reads.map(x => [x.id, x.read]))}, not the staircase it starts on`)
        c.count(1)
      }
    },
    {
      // Of two staircases whose residues both name the part a text is attached to,
      // the label's fingerprint reads the one with the smaller id.
      id: 'stairs/attached-stair-tie',
      run (c) {
        const st = (id: string): JsonObject => ({ id, start: [0, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }], extensions: { simpledraw: { fp: '0', ids: ['i-TieStair01'] } } })
        const doc = ofpFile([st('stair-b'), st('stair-a')])
        const reads = readsOf('labels', { id: 't-TieLabel01', text: 'x', size: 0.1, position: [0, 0] }, doc, itemContext(drawing([])), { target: 'i-TieStair01', namesOf: residueNamesOf })
        check(reads.length === 1 && reads[0].id === 'stair-a', `reads ${show(reads.map(x => x.id))}`)
        c.count(1)
      }
    },
    {
      // A staircase with no core form is kept whole and reported by the catch-all: no
      // width, a negative height, a tread count or an angle that is not a number.
      id: 'stairs/no-core-form',
      run (c) {
        const bad: [string, JsonObject][] = [
          ['no width', part('i-NcStair001', 0, 0, 0, 0, 3, { height: 2.4, treads: 12 })],
          ['a negative height', part('i-NcStair001', 0, 0, 0, 1, 3, { height: -1, treads: 12 })],
          ['treads not a number', part('i-NcStair001', 0, 0, 0, 1, 3, { height: 2.4, treads: 'twelve' })],
          ['an angle not a number', part('i-NcStair001', 0, 0, 0, 1, 3, { height: 2.4, treads: 12 })]
        ]
        ;(bad[3][1] as JsonObject).angle = 'north'
        for (const [what, el] of bad) {
          const r = roundTrips(drawing([el]), what)
          check(stairsOf(r).length === 0, `${what}: written as a staircase`)
          check(show(kept(r, 'other SimpleDraw-only detail')) === show(['i-NcStair001']), `${what}: not in the catch-all`)
          c.count(1)
        }
      }
    },
    {
      // Another tool's staircases: a flight with its landing one going after it is one
      // part; a run of two is two parts, the second named by the clash rule's suffix;
      // a 90° turn is a flat part of the turn's outline.
      id: 'stairs/rebuild-rules',
      run (c) {
        const run: JsonObject = {
          id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 2.4,
          segments: [
            { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 },
            { type: 'landing', turn: 'right' },
            { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
          ]
        }
        const back = importing(ofpFile([run]), 'another tool\'s run')
        const items = ((back.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        check(items.length === 3, `${items.length} parts: ${show(items)}`)
        const ids = items.map(i => i.id as string)
        check(ids.every(id => /^i-[A-Za-z0-9_-]{10}$/.test(id)) && new Set(ids).size === 3, `ids ${show(ids)}`)
        // A, 1.8 m north from the origin; the turn on x -0.5 to 0.5, y 1.8 to 2.8,
        // entered facing north; B east from x 0.5, centre y 2.3.
        const [a, turn, b] = items
        sameJson('A', { x: a.x, y: a.y, angle: a.angle, width: a.width, length: a.length, a: a.itemAttributes }, { x: 0, y: 0.9, angle: 0, width: 1, length: 1.8, a: { height: 1.2, treads: 6 } })
        sameJson('the turn', { x: turn.x, y: turn.y, angle: turn.angle, width: turn.width, length: turn.length, a: turn.itemAttributes }, { x: 0, y: 2.3, angle: 0, width: 1, length: 1, a: { height: 0, treads: 1, base: 1.2 } })
        sameJson('B', { x: b.x, y: b.y, angle: b.angle, a: b.itemAttributes }, { x: 1.4, y: 2.3, angle: -Math.PI / 2, a: { height: 1.2, treads: 6, base: 1.2 } })
        check(back.notes.notConverted.length === 0, `not converted: ${show(back.notes.notConverted)}`)
        // A turn wider than the flight it leaves: the flat part faces the way it is
        // entered, as wide as the entry (1 m) and as long as the turn is wide (1.2 m).
        const wide = clone(run)
        ;((wide.segments as JsonObject[])[2]).width = 1.2
        const parts = ((importing(ofpFile([wide]), 'a wide turn').simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        sameJson('the wide turn', { x: parts[1].x, y: parts[1].y, width: parts[1].width, length: parts[1].length }, { x: 0, y: 2.4, width: 1, length: 1.2 })
        c.count(2)
      }
    },
    {
      // What a staircase loses that the report has no line for yet: listed as not
      // converted. A winder; a turn of 45°; a flight of one riser; a flight with no
      // landing one going after it; levels; a structure finish; a tread finish with
      // a material; risers with no stated rise; a start on a missing staircase, on a
      // flight, or in a loop.
      id: 'stairs/not-converted-yet',
      run (c) {
        const flight = (extra: JsonObject = {}, segments?: JsonObject[]): JsonObject => ({
          id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 2.4,
          segments: segments ?? [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }], ...extra
        })
        const cases: [string, JsonObject[]][] = [
          ['a winder', [flight({}, [{ type: 'winder', turn: 'left', risers: 3 }])]],
          ['a 45° turn', [flight({}, [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }, { type: 'landing', turn: 'left', angle: 45 }])]],
          ['a flight of one riser', [flight({}, [{ type: 'flight', risers: 1, length: 0.3 }])]],
          ['a flight alone', [flight({}, [{ type: 'flight', risers: 12, length: 2.75 }])]],
          ['levels', [flight({ to: 'first' })]],
          ['a structure finish', [flight({ finish: { color: '#ffffff' } })]],
          ['a tread material', [flight({ treadFinish: { color: '#ffffff', material: 'oak' } })]],
          ['no rise', [(() => { const f = flight(); delete f.rise; return f })()]],
          ['a missing staircase', [flight({ from: { stair: 'stair-0', segment: 1 } })]],
          ['a flight to start on', [flight({ id: 'stair-0' }), flight({ from: { stair: 'stair-0', segment: 0 } })]],
          ['a loop', [flight({ id: 'stair-0', from: { stair: 'stair-1', segment: 1 } }), flight({ from: { stair: 'stair-0', segment: 1 } })]]
        ]
        for (const [what, stairs] of cases) {
          const doc = ofpFile(stairs.map(st => JSON.parse(JSON.stringify(st)) as JsonObject))
          const back = importing(doc, what)
          const listed = back.notes.notConverted.filter(n => n.list === 'stairs').map(n => n.id)
          const want = what === 'a flight to start on' ? ['stair-1'] : stairs.map(st => st.id as string)
          check(show(listed) === show(want), `${what}: listed ${show(listed)}, expected ${show(want)}`)
          c.count(1)
        }
        // One that starts on a landing of a staircase that converts, converts.
        const ok = importing(ofpFile([flight({ id: 'stair-0' }), flight({ from: { stair: 'stair-0', segment: 1 } })]), 'a landing to start on')
        check(ok.notes.notConverted.length === 0, `a landing to start on: ${show(ok.notes.notConverted)}`)
      }
    }
  ]
}

// A flight of 12 risers over 2.75 m, then a landing `extra` m longer than one going.
function patternStair (extra: number): JsonObject {
  return {
    id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 2.4,
    segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 + extra }]
  }
}
