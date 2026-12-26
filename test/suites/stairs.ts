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
import { heightDrifts, stairParts } from '../../src/simpledraw/sections/stairs.ts'
import { attachmentTargetOf, readsOf, residueNamesOf } from '../../src/simpledraw/import/rebuild.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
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
        // Each part within the tolerance of where the run puts it, though the two
        // offsets add up past it: the lower flight runs north from y 0 to 2, a 1 m
        // landing lies 0.0099 m beyond its top, and the upper flight's bottom edge is
        // 0.005 m short of where the run puts it, 0.0149 m short of the landing's own
        // top. One staircase, in every order the three are stored in, though the upper
        // flight has the smallest id.
        const sumLo = part('i-ChSumLo001', 0, 1, 0, 1, 2, { height: 1.6, treads: 8 })
        const sumMd = part('i-ChSumMd001', 0, 2.5099, 0, 1, 1, { height: 0, treads: 1, base: 1.6 })
        const sumHi = part('i-ChSumHi001', 0, 3.995, 0, 1, 2, { height: 1.6, treads: 8, base: 1.6 })
        for (const o of [[sumLo, sumMd, sumHi], [sumLo, sumHi, sumMd], [sumMd, sumLo, sumHi], [sumMd, sumHi, sumLo], [sumHi, sumLo, sumMd], [sumHi, sumMd, sumLo]]) {
          const what = `offsets adding past the tolerance, stored ${show(o.map(x => x.id))}`
          const r = roundTrips(drawing(o), what)
          check(show(stairsOf(r).map(x => [x.id, residueOf(x)?.ids])) === show([['i-ChSumLo001', ['i-ChSumMd001', 'i-ChSumHi001']]]), `${what}: ${show(stairsOf(r).map(x => [x.id, residueOf(x)?.ids]))}`)
          c.count(1)
        }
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
          // Through an import too: it converts, as one part of 12 treads.
          const back = importing(ofpFile([patternStair(extra)]), `a landing ${extra} m past one going`)
          const items = ((back.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
          check(back.notes.notConverted.length === 0, `a landing ${extra} m past one going is listed as not converted: ${show(back.notes.notConverted)}`)
          check(items.length === 1 && (items[0].itemAttributes as JsonObject).treads === 12 && Math.abs((items[0].length as number) - (3 + extra)) < 1e-12, `a landing ${extra} m past one going imports as ${show(items)}`)
          c.count(1)
        }
      }
    },
    {
      // 0.05 m longer, or just outside the 0.001 m tolerance at 0.0011 m: the flight
      // is a part of 11 treads and the landing a flat part. The staircase converts,
      // and the report has its line for the top riser such a part loses. A flight
      // with no landing at all is a part of 11 treads, reported the same way.
      id: 'tolerance/stair-pattern/outside',
      run (c) {
        for (const extra of [0.05, 0.0011]) {
          const parts = stairParts(patternStair(extra))
          check(parts !== undefined && parts.length === 2 && parts[0].treads === 11 && parts[0].l === 2.75 && parts[1].treads === 1 && Math.abs(parts[1].l - (0.25 + extra)) < 1e-12,
            `a landing ${extra} m past one going: ${show(parts)}`)
          const back = importing(ofpFile([patternStair(extra)]), `a landing ${extra} m past one going`)
          check(back.notes.notConverted.length === 0, `a landing ${extra} m past one going is listed as not converted: ${show(back.notes.notConverted)}`)
          check(show(back.notes.lines.filter(l => l.key === 'stair-top-riser').map(l => l.id)) === show([patternStair(extra).id]), `a landing ${extra} m past one going: lines ${show(back.notes.lines)}`)
          c.count(1)
        }
        const alone: JsonObject = { ...patternStair(0.05), segments: [{ type: 'flight', risers: 12, length: 2.75 }] }
        const back = importing(ofpFile([alone]), 'a flight alone')
        const items = ((back.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        check(items.length === 1 && (items[0].itemAttributes as JsonObject).treads === 11 && items[0].length === 2.75, `a flight alone imports as ${show(items)}`)
        check(show(back.notes.lines.filter(l => l.key === 'stair-top-riser').map(l => l.id)) === show([alone.id]), `a flight alone: lines ${show(back.notes.lines)}`)
        c.count(1)
      }
    },
    {
      // The drift a run's rebuild may give a part's height or base is the run's own:
      // 1e-9 m for each of its risers, which may each differ by that much, and 1e-9 m
      // for each part and once more, each base being the last top within 1e-9 m; plus
      // the bound of the staircase whose landing it starts on. A run of two parts of 6
      // risers: 12e-9 + 3e-9 = 1.5e-8 m. A staircase of one 6-riser part starting on
      // its landing: 6e-9 + 2e-9 + 1.5e-8 = 2.3e-8 m. Each side of 1.5e-8 m: within
      // it, not listed (rounding); beyond it, the catch-all.
      id: 'tolerance/stair-drift',
      run (c) {
        const flight: JsonObject[] = [{ type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }]
        const drifts = heightDrifts([
          { core: { id: 'i-DrStairB01', from: { stair: 'i-DrStairA01', segment: 3 }, segments: flight }, sdIds: ['i-DrStairB01'] },
          { core: { id: 'i-DrStairA01', segments: [...flight, ...flight] }, sdIds: ['i-DrStairA01', 'i-DrStairA02'] }
        ])
        const near = (x: number | undefined, want: number): boolean => x !== undefined && Math.abs(x - want) < 1e-20
        check(near(drifts.get('i-DrStairA01'), 1.5e-8) && near(drifts.get('i-DrStairA02'), 1.5e-8), `the run's bound: ${show([...drifts])}`)
        check(near(drifts.get('i-DrStairB01'), 2.3e-8), `the bound of a staircase starting on the run's landing: ${show([...drifts])}`)
        const entry = (key: string, stored: number, rebuilt: number): EntryFacts => {
          const el = part('i-DrStair001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, [key]: stored })
          const re = part('i-DrStair001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, [key]: rebuilt })
          const file = drawing([el])
          return { where: 'element', id: 'i-DrStair001', list: 'items', path: ['itemAttributes', key], original: el, loaded: el, rebuilt: re, file, loadedFile: file, heightDrift: 1.5e-8 }
        }
        for (const key of ['height', 'base']) {
          check(crossCheck([entry(key, 1.2, 1.2 + 1.4e-8)], new Map()).size === 0, `a ${key} 1.4e-8 m off reaches the catch-all`)
          check(crossCheck([entry(key, 1.2, 1.2 + 1.6e-8)], new Map()).size === 1, `a ${key} 1.6e-8 m off is not in the catch-all`)
          c.count(1)
        }
        // Through an export: a second part whose risers are 0.9e-9 m higher chains,
        // and the 2.7e-9 m its rebuilt height lies from the stored one is not reported.
        const r = roundTrips(drawing([
          part('i-DrRunA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-DrRunB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2 + 6 * 0.9e-9, treads: 6, base: 1.2 })
        ]), 'risers 0.9e-9 m apart')
        check(stairsOf(r).length === 1 && r.report.sections.every(x => x.lines.length === 0), `risers 0.9e-9 m apart: ${r.reportText}`)
        c.count(2)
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
        check(metric.report.sections.every(x => x.lines.length === 0), `a staircase with no height is reported: ${metric.reportText}`)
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
        // A flat part draws its tread lines across its own direction, so a quarter
        // turn shows; OFP's landing has none, so a flat part with tread lines is
        // listed, turned or not. One tread draws none, and is not.
        for (const [treads, angle, listed] of [[6, Math.PI / 2, true], [6, 0, true], [1, Math.PI / 2, false]] as const) {
          const flat = roundTrips(drawing([part('i-FrFlat0001', 0, 0, angle, 1, 2, { height: 0, treads })]), `a flat part of ${treads} treads at ${angle}`)
          check(show(kept(flat, 'staircase drawn differently')) === show(listed ? ['i-FrFlat0001'] : []), `a flat part of ${treads} treads at ${angle}: ${flat.reportText}`)
        }
        // The plan rounds a half up: 12.5 draws 13.
        for (const [treads, risers] of [[12.4, 12], [12.6, 13], [12.5, 13], [2000, 1000]] as const) {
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
        // A part with no tread colour is drawn as one in #D8B589, so the two chain,
        // whichever is first.
        for (const [a, b] of [[undefined, '#D8B589'], ['#D8B589', undefined], [undefined, '#d8b589']] as const) {
          const plain = roundTrips(drawing([
            part('i-FrColA0001', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6, ...(a === undefined ? {} : { colors3d: { treads: a } }) }),
            part('i-FrColB0001', 0, 1.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, ...(b === undefined ? {} : { colors3d: { treads: b } }) })
          ]), `treads ${a ?? 'unset'} then ${b ?? 'unset'}`)
          check(stairsOf(plain).length === 1, `treads ${a ?? 'unset'} then ${b ?? 'unset'} do not chain: ${show(stairsOf(plain).map(core))}`)
          check(plain.report.sections.every(x => x.lines.length === 0), `treads ${a ?? 'unset'} then ${b ?? 'unset'}: ${plain.reportText}`)
        }
        const red = coloured('red')
        sameJson('the tread finish', stairOf(red, 'i-FrColA0001').treadFinish, { color: '#ff0000' })
        check(stairsOf(red).length === 1, 'parts coloured #F00 and red do not chain')
        check(red.report.sections.every(x => x.lines.length === 0), `the same colour named two ways is reported: ${red.reportText}`)
        // A staircase has one colour slot, its treads'; the app draws no other, so
        // another is not read and not listed, on its own or beside the treads'.
        const rail = roundTrips(drawing([part('i-FrRail0001', 0, 0, 0, 1, 3, { height: 2.4, treads: 12, colors3d: { treads: '#ff0000', rail: '#00ff00' } })]), 'a rail colour')
        check(rail.report.sections.every(x => x.lines.length === 0), `a rail colour: ${rail.reportText}`)
        const railOnly = roundTrips(drawing([part('i-FrRail0001', 0, 0, 0, 1, 3, { height: 2.4, treads: 12, colors3d: { rail: '#00ff00' } })]), 'a rail colour alone')
        check(railOnly.report.sections.every(x => x.lines.length === 0), `a rail colour alone: ${railOnly.reportText}`)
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
          ['an angle not a number', part('i-NcStair001', 0, 0, 0, 1, 3, { height: 2.4, treads: 12 })]
        ]
        ;(bad[1][1] as JsonObject).angle = 'north'
        for (const [what, el] of bad) {
          const r = roundTrips(drawing([el]), what)
          check(stairsOf(r).length === 0, `${what}: written as a staircase`)
          check(show(kept(r, 'other SimpleDraw-only detail')) === show(['i-NcStair001']), `${what}: not in the catch-all`)
          c.count(1)
        }
        // A negative height is drawn flat, so the part is a landing; the plan reads
        // a tread count that is not a number as 1 (the box with no tread lines).
        // Each converts, listed as a staircase drawn differently.
        const drawn: [string, JsonObject, JsonObject][] = [
          ['a negative height', part('i-NcStair001', 0, 0, 0, 1, 3, { height: -1, treads: 12 }), { type: 'landing', length: 3 }],
          ['treads not a number', part('i-NcStair001', 0, 0, 0, 1, 3, { height: 2.4, treads: 'twelve' }), { type: 'landing', length: 3 }]
        ]
        for (const [what, el, segment] of drawn) {
          const r = roundTrips(drawing([el]), what)
          const s = stairsOf(r)
          check(s.length === 1 && show(s[0].segments) === show([segment]), `${what}: ${show(s)}`)
          check(show(kept(r, 'staircase drawn differently')) === show(['i-NcStair001']), `${what}: ${r.reportText}`)
          check(kept(r, 'other SimpleDraw-only detail').length === 0, `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // Another tool's staircases: a flight with its landing one going after it is one
      // part; a run of two is two parts, the second named by the clash rule's suffix;
      // a 90° turn is a flat part of the turn's outline, drawn one riser (0.2 m) thick
      // with its top at the landing's height.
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
        sameJson('the turn', { x: turn.x, y: turn.y, angle: turn.angle, width: turn.width, length: turn.length, a: turn.itemAttributes }, { x: 0, y: 2.3, angle: 0, width: 1, length: 1, a: { height: 0.2, treads: 1, base: 1 } })
        sameJson('B', { x: b.x, y: b.y, angle: b.angle, a: b.itemAttributes }, { x: 1.4, y: 2.3, angle: -Math.PI / 2, a: { height: 1.2, treads: 6, base: 1.2 } })
        check(back.notes.notConverted.length === 0, `not converted: ${show(back.notes.notConverted)}`)
        // A turn wider than the flight it leaves: the flat part faces the way it is
        // entered, as wide as the entry (1 m) and as long as the turn is wide (1.2 m).
        const wide = clone(run)
        ;((wide.segments as JsonObject[])[2]).width = 1.2
        const parts = ((importing(ofpFile([wide]), 'a wide turn').simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        sameJson('the wide turn', { x: parts[1].x, y: parts[1].y, width: parts[1].width, length: parts[1].length }, { x: 0, y: 2.4, width: 1, length: 1.2 })
        // A first segment that is a turn starts from an edge as wide as the turn, not
        // the staircase: a 1.5 m square on x -0.75 to 0.75, y 0 to 1.5, leaving east
        // from x 0.75; the flight, 1.8 m long with its landing, centred at x 1.65.
        const first: JsonObject = {
          id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 1.2,
          segments: [{ type: 'landing', turn: 'right', width: 1.5 }, { type: 'flight', risers: 6, length: 1.5, width: 1.5 }, { type: 'landing', length: 0.3, width: 1.5 }]
        }
        const firstBack = importing(ofpFile([first]), 'a turn first')
        const fp = ((firstBack.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        check(fp.length === 2 && firstBack.notes.notConverted.length === 0, `a turn first: ${show(fp)}, ${show(firstBack.notes.notConverted)}`)
        sameJson('a turn first', fp.map(i => [i.x, i.y, i.width, i.length] as Json), [[0, 0.75, 1.5, 1.5], [1.65, 0.75, 1.5, 1.8]])
        c.count(3)
      }
    },
    {
      // Levels, finishes and a missing rise: each staircase converts, with the line for
      // what it loses. A start on a missing staircase, on a flight, or in a loop is
      // repaired and reported. A flight with no landing one going after it converts, its
      // top riser reported.
      id: 'stairs/repaired-starts',
      run (c) {
        const flight = (extra: JsonObject = {}, segments?: JsonObject[]): JsonObject => ({
          id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 2.4,
          segments: segments ?? [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }], ...extra
        })
        // Levels, finishes and a missing rise no longer hold a staircase back: each
        // converts, with the line for what it loses. Its rise is its `to` level's
        // elevation less its starting height (2.7 m here), else its `rise`, else its
        // `from` level's height (none here: OFP's 2.4 m), reported.
        const now: [string, JsonObject, string[], number][] = [
          ['levels', flight({ to: 'first' }), [], 2.7],
          ['a structure finish', flight({ finish: { color: '#ffffff' } }), ['stair-finish'], 2.4],
          ['a tread material', flight({ treadFinish: { color: '#ffffff', material: 'wood' } }), ['stair-finish'], 2.4],
          ['a level to start from', flight({ from: 'ground' }), [], 2.4],
          ['no rise', (() => { const f = flight(); delete f.rise; return f })(), ['stair-no-rise'], 2.4]
        ]
        for (const [what, stair, keys, rise] of now) {
          const doc = ofpFile([JSON.parse(JSON.stringify(stair)) as JsonObject])
          doc.levels = [{ id: 'ground' }, { id: 'first', elevation: 2.7 }]
          const back = importing(doc, what)
          const lines = back.notes.lines.filter(l => l.list === 'stairs').map(l => l.key).filter(k => k !== 'stair-top-riser')
          const parts = ((back.simpledraw.data as JsonObject).items as JsonObject[]).filter(it => it.itemType === 'staircase')
          const height = parts.reduce((h, p) => h + ((p.itemAttributes as JsonObject).height as number), 0)
          check(back.notes.notConverted.length === 0 && show(lines) === show(keys) && Math.abs(height - rise) <= 1e-9,
            `${what}: not converted ${show(back.notes.notConverted)}, lines ${show(lines)}, expected ${show(keys)}, rise ${height}, expected ${rise}`)
          c.count(1)
        }
        // A start the repairs read as absent: on a staircase that does not exist, on
        // a segment that is not a landing, or round a loop. The staircase then
        // converts, starting on the first level, and the repair is reported.
        const repaired: [string, JsonObject[], string, string[]][] = [
          ['a missing staircase', [flight({ from: { stair: 'stair-0', segment: 1 } })], 'stair-from-not-landing', ['stair-1']],
          ['a flight to start on', [flight({ id: 'stair-0' }), flight({ from: { stair: 'stair-0', segment: 0 } })], 'stair-from-not-landing', ['stair-1']],
          ['a loop', [flight({ id: 'stair-0', from: { stair: 'stair-1', segment: 1 } }), flight({ from: { stair: 'stair-0', segment: 1 } })], 'stair-from-loop', ['stair-0', 'stair-1']]
        ]
        for (const [what, stairs, key, ids] of repaired) {
          const back = importing(ofpFile(stairs.map(st => JSON.parse(JSON.stringify(st)) as JsonObject)), what)
          check(back.notes.notConverted.length === 0, `${what}: ${show(back.notes.notConverted)}`)
          const noted = back.notes.repairs.filter(r => r.key === key).flatMap(r => r.refs.map(x => x.id)).sort()
          check(show(noted) === show(ids), `${what}: ${key} noted for ${show(noted)}, expected ${show(ids)}`)
          c.count(1)
        }
        // One that starts on a landing of a staircase that converts, converts.
        const ok = importing(ofpFile([flight({ id: 'stair-0' }), flight({ from: { stair: 'stair-0', segment: 1 } })]), 'a landing to start on')
        check(ok.notes.notConverted.length === 0, `a landing to start on: ${show(ok.notes.notConverted)}`)
        // A start resolves to the first staircase with the id: the second, which has a
        // landing at segment 2, is not the one named.
        const twice = importing(ofpFile([
          flight({ id: 'stair-0' }),
          flight({ id: 'stair-0' }, [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }, { type: 'landing', length: 1 }]),
          flight({ from: { stair: 'stair-0', segment: 2 } })
        ]), 'two staircases with one id')
        check(twice.notes.repairs.some(r => r.key === 'stair-from-not-landing' && r.refs.some(x => x.index === 2)), `a start on the second staircase with an id was read: ${show(twice.notes.repairs)}`)
        c.count(1)
      }
    },
    ...(['winder', 'other-turn', 'one-riser'] as const).map((which): Case => ({
      // Segments SimpleDraw has no part for, among walls, a sofa, a label on the staircase
      // and another staircase that starts on its landing: each staircase is either
      // converted to its parts or named in the report, and here both, under its own line.
      // A winder is a part of its risers on the rectangle round its turn; a landing that
      // turns by other than 90° a flat part on that rectangle; a flight of one riser no
      // part at all. The label on one left with no part is listed.
      id: `stairs/${which}-converted-or-named`,
      run (c) {
        const cases: Record<typeof which, [string, JsonObject[], number, string][]> = {
          winder: [
            ['a right winder after a flight', [{ type: 'flight', risers: 4, length: 0.9 }, { type: 'winder', turn: 'right', risers: 3 }, { type: 'flight', risers: 5, length: 1.2 }, { type: 'landing', length: 0.3 }], 3, 'stair-winder'],
            ['a left winder of 60° first', [{ type: 'winder', turn: 'left', angle: 60, risers: 2 }, { type: 'flight', risers: 6, length: 1.5 }], 2, 'stair-winder']
          ],
          'other-turn': [
            ['a left landing of 45°', [{ type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', turn: 'left', angle: 45 }, { type: 'flight', risers: 6, length: 1.5 }], 3, 'stair-landing-angle'],
            ['a right landing of 30° first', [{ type: 'landing', turn: 'right', angle: 30 }, { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }], 2, 'stair-landing-angle']
          ],
          'one-riser': [
            ['a step up to a landing', [{ type: 'flight', risers: 1, length: 0.3 }, { type: 'landing', length: 1 }, { type: 'flight', risers: 6, length: 1.5 }], 2, 'stair-one-riser'],
            ['one step and nothing else', [{ type: 'flight', risers: 1, length: 0.3 }], 0, 'stair-one-riser']
          ]
        }
        for (const [what, segments, parts, key] of cases[which]) {
          const landing = segments.findIndex(g => g.type === 'landing' && (g.turn === undefined || g.turn === 'none'))
          const doc = ofpFile([
            { id: 'stair-odd', start: [0, 0], direction: 0, width: 1, rise: 2.4, segments },
            ...(landing >= 0 ? [{ id: 'stair-on', from: { stair: 'stair-odd', segment: landing }, start: [5, 5], direction: 90, width: 0.9, rise: 0.6, segments: [{ type: 'flight', risers: 3, length: 0.6 }] }] : [])
          ])
          doc.walls = [{ id: 'wall-a', start: [-3, -1], end: [3, -1], leftWidth: 0.1, rightWidth: 0.1 }]
          doc.items = [{ id: 'sofa', type: 'sofa', position: [-2, 3], width: 2, depth: 0.9 }]
          doc.labels = [{ id: 'label-on-stair', text: 'Up', size: 0.2, attachment: { element: 'stair-odd', offset: [0.5, 0] } }]
          const back = importing(doc, what)
          const items = ((back.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
          const own = items.filter(it => it.itemType === 'staircase').length - (landing >= 0 ? 1 : 0)
          const named = back.notes.lines.filter(l => l.list === 'stairs' && l.id === 'stair-odd').map(l => l.key)
          check(own === parts, `${what}: ${own} parts, not ${parts}`)
          check(named.includes(key), `${what}: the staircase is listed under ${show(named)}, not ${key}`)
          const label = back.notes.lines.filter(l => l.id === 'label-on-stair').map(l => l.key)
          check(parts > 0 || label.length > 0, `${what}: the label on it is not listed`)
          check(back.notes.notConverted.length === 0, `${what}: not converted ${show(back.notes.notConverted)}`)
          c.count(1)
        }
      }
    })),
    {
      // A turn that is a staircase's first segment is entered from a bottom edge as wide
      // as the turn, centred on `start` (OFP §17.1), a winder as much as a turning
      // landing. Worked by hand: a staircase 1 m wide from (0, 0) facing north, whose first
      // segment turns left 90° and is 2 m wide, is entered from x −1 to 1; the turn is
      // the 2 × 2 m square centred at (0, 1), and its exit edge faces west, centred at
      // (−1, 1). A 1 m flight of 4 risers after it is a part centred 0.5 m further west.
      id: 'stairs/first-turn-entered-as-wide-as-the-turn',
      run (c) {
        const stair = (first: JsonObject): JsonObject => ({
          id: 's', start: [0, 0], direction: 0, width: 1, rise: 2.4,
          segments: [first, { type: 'flight', risers: 4, length: 1, width: 2 }]
        })
        const box = (p: { centre: number[], w: number, l: number }): string => show([...p.centre.map(v => Math.round(v * 1e9) / 1e9), p.w, p.l].map(v => Object.is(v, -0) ? 0 : v))
        const winder = stairParts(stair({ type: 'winder', turn: 'left', risers: 3, width: 2 }))
        check(winder.length === 2, `a first winder of 2 m: ${winder.length} parts`)
        check(box(winder[0]) === show([0, 1, 2, 2]) && winder[0].treads === 3, `a first winder of 2 m: its part is ${box(winder[0])}, ${winder[0].treads} treads, expected ${show([0, 1, 2, 2])}, 3 treads`)
        check(box(winder[1]) === show([-1.5, 1, 2, 1]), `a first winder of 2 m: the flight after it is ${box(winder[1])}, expected ${show([-1.5, 1, 2, 1])}`)
        c.count(1)
        // The same turn as a winder and as a turning landing covers the same rectangle,
        // and every later part lies in the same place, at 90° and at other angles, wider
        // and narrower than the staircase.
        for (const angle of [90, 60, 45, 30]) {
          for (const width of [2, 1.5, 0.6]) {
            const turn = { turn: 'right', angle, width }
            const w = stairParts(stair({ type: 'winder', risers: 3, ...turn }))
            const l = stairParts(stair({ type: 'landing', ...turn }))
            check(show(w.map(box)) === show(l.map(box)), `a first turn of ${angle}°, ${width} m: as a winder ${show(w.map(box))}, as a landing ${show(l.map(box))}`)
            c.count(1)
          }
        }
      }
    },
    {
      // A turn so small that the rectangle round it has almost no length still gives a
      // part OFP's writer can hold, 0.0001 m long at the least, so that the export of what
      // the import wrote converts it, and does not keep it back as SimpleDraw-only detail.
      id: 'stairs/tiny-turn-comes-back',
      run (c) {
        for (const type of ['winder', 'landing'] as const) {
          for (const angle of [1e-9, 1e-6, 1e-4]) {
            for (const turn of ['left', 'right']) {
              const what = `a ${type} turning ${turn} by ${angle}°`
              const turning: JsonObject = { type, turn, angle, ...(type === 'winder' ? { risers: 3 } : {}) }
              const back = importing(ofpFile([{ id: 'stair-t', start: [0, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 5, length: 1.25 }, turning, { type: 'flight', risers: 5, length: 1.25 }] }]), what)
              const parts = ((back.simpledraw.data as JsonObject).items as JsonObject[]).filter(it => it.itemType === 'staircase')
              check(parts.length === 3 && parts.every(p => (p.length as number) >= 0.0001 && (p.width as number) >= 0.0001), `${what}: parts ${show(parts.map(p => [p.width, p.length]))}`)
              const again = exporting(back.simpledraw, what)
              const held = kept(again, 'other SimpleDraw-only detail')
              check(held.length === 0, `${what}: the export of the import keeps back ${show(held)}`)
              c.count(1)
            }
          }
        }
      }
    },
    {
      // Straight on is by footprint: each corner of the part as SimpleDraw draws it
      // within 0.01 m of the same corner of the footprint the run gives it. A is 1 m
      // wide and 1.8 m long, from y -0.9 to 0.9. Each B below has its bottom edge
      // centred on A's top edge and its base at A's top, but is turned: it does not
      // join A's run, and is a staircase of its own direction. Where both ends of its
      // bottom edge are on A's top landing, within 0.01 m, it starts from that landing
      // (segment 1); turned 45°, the ends are 0.35 m off it, and it does not.
      id: 'stairs/straight-on-footprint',
      run (c) {
        const a = part('i-SoStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        // B's bottom edge centred at (0, 0.9), turned by `th` (anticlockwise), `l` long.
        const turned = (th: number, w: number, l = 1.8): JsonObject => part('i-SoStairB01', -Math.sin(th) * l / 2, 0.9 + Math.cos(th) * l / 2, th, w, l, { height: 1.2, treads: 6, base: 1.2 })
        const onLanding = { stair: 'i-SoStairA01', segment: 1 }
        for (const [what, b, direction, from] of [
          ['0.1 m wide, turned 10°', turned(10 * Math.PI / 180, 0.1), 350, onLanding],
          ['0.01 m wide, turned 60°', turned(60 * Math.PI / 180, 0.01), 300, onLanding],
          ['1 m wide, turned 1°', turned(Math.PI / 180, 1), 359, onLanding],
          ['1 m wide, turned 45°', turned(Math.PI / 4, 1), 315, undefined]
        ] as const) {
          const r = roundTrips(drawing([a, b]), what)
          const sb = stairsOf(r).find(x => x.id === 'i-SoStairB01')
          check(stairsOf(r).length === 2 && sb !== undefined && sb.direction === direction, `${what}: ${show(stairsOf(r).map(core))}`)
          if (from === undefined) check(sb!.from === undefined && sb!.baseHeight === 1.2, `${what}: ${show(core(sb!))}`)
          else sameJson(`${what}: B's start`, sb!.from, from)
          c.count(1)
        }
        // A half turn on the very footprint straight on would take: the same corners,
        // but not the same corner for corner. Its bottom edge is at y 2.7, on nothing.
        const half = roundTrips(drawing([a, part('i-SoStairB01', 0, 1.8, Math.PI, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })]), 'a half turn')
        check(stairsOf(half).length === 2 && stairOf(half, 'i-SoStairB01').from === undefined, `a half turn: ${show(stairsOf(half).map(core))}`)
        // The footprint is the one SimpleDraw draws from the stored angle, not the
        // direction OFP holds: a part 2000 m long turned 0.0004°, which OFP's 0.001°
        // holds as 0°, has its far corners 2000 × 6.98e-6 = 0.014 m off.
        const long = exporting(drawing([a, turned(0.0004 * Math.PI / 180, 1, 2000)], { width: 5000, height: 5000 }), 'a part 2000 m long turned 0.0004°')
        check(stairsOf(long).length === 2, `a part 2000 m long turned 0.0004°: ${show(stairsOf(long).map(core))}`)
        c.count(2)
      }
    },
    {
      // A flat part is read by its footprint alone. Between A (y -0.9 to 0.9) and C
      // (y 1.9 to 3.7), a landing 1.2 m across and 1 m along, from y 0.9 to 1.9, is a
      // straight landing of the run, 1 m long and 1.2 m wide, whichever of the three
      // ways it is stored: at angle 0, at π, or a quarter turn round with its width
      // and length swapped; and whatever order the parts are stored in.
      id: 'stairs/flat-parts-by-footprint',
      run (c) {
        const a = part('i-FfStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        const cc = part('i-FfStairC01', 0, 2.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        const want: Json = [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }, { type: 'landing', length: 1, width: 1.2 },
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
        ]
        for (const [what, angle, w, l] of [['at angle 0', 0, 1.2, 1], ['at π', Math.PI, 1.2, 1], ['a quarter turn round', Math.PI / 2, 1, 1.2]] as const) {
          const landing = part('i-FfStairL01', 0, 1.4, angle, w, l, { height: 0, treads: 1, base: 1.2 })
          for (const order of [[a, landing, cc], [landing, cc, a]]) {
            const r = roundTrips(drawing(order), `a landing ${what}`)
            check(stairsOf(r).length === 1, `a landing ${what}, stored ${show(order.map(x => x.id))}: ${show(stairsOf(r).map(core))}`)
            sameJson(`a landing ${what}`, stairOf(r, 'i-FfStairA01').segments, want)
            c.count(1)
          }
        }
        // A landing that is the outline of a turn from A's top edge (1.008 m across,
        // within the tolerance of A's 1 m) with no part leaving it to either side is a
        // straight landing as wide as A, so with no width of its own.
        const outline = roundTrips(drawing([a, part('i-FfStairL01', 0, 1.4, 0, 1.008, 1, { height: 0, treads: 1, base: 1.2 }), cc]), 'an outline straight on')
        sameJson('an outline straight on', (stairOf(outline, 'i-FfStairA01').segments as JsonObject[])[2], { type: 'landing', length: 1 })
        // Three abutting 1 m landings in a line, each stored at angle 0, are one
        // staircase from the bottom one, in every order they can be stored in; the
        // middle one has the smallest id.
        const lands = [
          part('i-FlLineC001', 0, 0, 0, 1, 1, { height: 0, treads: 1, base: 1 }),
          part('i-FlLineA001', 0, 1, 0, 1, 1, { height: 0, treads: 1, base: 1 }),
          part('i-FlLineB001', 0, 2, 0, 1, 1, { height: 0, treads: 1, base: 1 })
        ]
        for (const o of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
          const r = roundTrips(drawing(o.map(i => lands[i])), `three landings stored ${show(o)}`)
          check(show(stairsOf(r).map(x => x.id)) === show(['i-FlLineC001']) && (stairOf(r, 'i-FlLineC001').segments as JsonObject[]).length === 3, `three landings stored ${show(o)}: ${show(stairsOf(r).map(core))}`)
          c.count(1)
        }
        // Abutting 1 m landings at base 1, whose runs each take the other: ids decide
        // the staircase, never the order they are stored in. Two side by side, the
        // west one facing east and the east one facing west: each one's run would take
        // the other, so the one with the smaller id starts it.
        const flat = (id: string, x: number, angle: number): JsonObject => part(id, x, 0, angle, 1, 1, { height: 0, treads: 1, base: 1 })
        const pair = [flat('i-FoPairA001', 0, -Math.PI / 2), flat('i-FoPairB001', 1, Math.PI / 2)]
        // Three in a line, the west one facing east, the other two north: only the west
        // one's run takes another, and it takes both, straight on east.
        const line = [flat('i-FoLineA001', 0, -Math.PI / 2), flat('i-FoLineB001', 1, 0), flat('i-FoLineC001', 2, 0)]
        const orders = (xs: JsonObject[]): JsonObject[][] => xs.length <= 1 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map(o => [x, ...o]))
        for (const [what, parts, want] of [
          ['two landings, each taken by the other\'s run', pair, [['i-FoPairA001', ['i-FoPairB001']]]],
          ['three landings, one run taking both others', line, [['i-FoLineA001', ['i-FoLineB001', 'i-FoLineC001']]]]
        ] as const) {
          for (const o of orders([...parts])) {
            const r = roundTrips(drawing(o), `${what}, stored ${show(o.map(x => x.id))}`)
            check(show(stairsOf(r).map(x => [x.id, residueOf(x)?.ids])) === show(want), `${what}, stored ${show(o.map(x => x.id))}: ${show(stairsOf(r).map(x => [x.id, residueOf(x)?.ids]))}`)
            c.count(1)
          }
        }
      }
    },
    {
      // A flat part is a turn only when a part that may join the run leaves its exit
      // edge. A runs north to y 0.9; the landing covers x -0.5 to 0.5, y 0.9 to 1.9.
      id: 'stairs/turn-needs-a-part-that-joins',
      run (c) {
        const a = part('i-TjStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        const at = (dx: number): JsonObject => part('i-TjStairL01', dx, 1.4, 0, 1, 1, { height: 0, treads: 1, base: 1.2 })
        const east = (attrs: JsonObject): JsonObject => part('i-TjStairB01', 1.4, 1.4, -Math.PI / 2, 1, 1.8, { height: 1.2, treads: 6, base: 1.2, ...attrs })
        const north = part('i-TjStairD01', 0, 2.8, 0, 1, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        const segs = (r: ExportResult): JsonObject[] => stairOf(r, 'i-TjStairA01').segments as JsonObject[]
        // B, leaving east, has another tread colour: no turn, and the flight going
        // north from the landing joins the run instead; B starts on the landing.
        const colour = roundTrips(drawing([a, at(0), east({ colors3d: { treads: '#ff0000' } }), north]), 'a part of another colour at the exit')
        sameJson('a part of another colour at the exit', segs(colour), [
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }, { type: 'landing', length: 1 },
          { type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 0.3 }
        ])
        sameJson('B\'s start', stairOf(colour, 'i-TjStairB01').from, { stair: 'i-TjStairA01', segment: 2 })
        // A flat part leaving east does not make the landing a turn.
        const flat = roundTrips(drawing([a, at(0), east({ height: 0, treads: 1 })]), 'a flat part at the exit')
        check(segs(flat).length === 3 && segs(flat)[2].turn === undefined, `a flat part at the exit: ${show(segs(flat))}`)
        // The outline's tolerance, 0.01 m at every corner: the landing 0.0099 m off
        // is a right turn, 0.0101 m off it is not in A's run at all.
        const inside = roundTrips(drawing([a, at(0.0099), east({})]), 'an outline 0.0099 m off')
        check(segs(inside).length === 5 && segs(inside)[2].turn === 'right', `an outline 0.0099 m off: ${show(segs(inside))}`)
        const outside = roundTrips(drawing([a, at(0.0101), east({})]), 'an outline 0.0101 m off')
        check(segs(outside).length === 2, `an outline 0.0101 m off: ${show(segs(outside))}`)
        c.count(4)
      }
    },
    {
      // A part starts on a landing of another run when both ends of its bottom edge lie
      // on that landing, within 0.01 m. A's top landing is its last going: x -0.5 to
      // 0.5, y 0.6 to 0.9. Each B runs west.
      id: 'stairs/starts-on-a-landing',
      run (c) {
        const a = part('i-SlStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        // B's bottom edge at x `x`, centred at y `y`, `w` wide.
        const west = (x: number, y: number, w: number): JsonObject => part('i-SlStairB01', x - 0.9, y, Math.PI / 2, w, 1.8, { height: 1.2, treads: 6, base: 1.2 })
        const startOf = (r: ExportResult): Json | undefined => stairOf(r, 'i-SlStairB01').from
        // Its bottom edge well inside the landing.
        sameJson('well inside', startOf(roundTrips(drawing([a, west(0, 0.75, 0.2)]), 'well inside')), { stair: 'i-SlStairA01', segment: 1 })
        // One end 0.0099 m beyond the landing's edge, then 0.0101 m.
        sameJson('0.0099 m beyond', startOf(roundTrips(drawing([a, west(-0.5, 0.75 + 0.0099, 0.3)]), '0.0099 m beyond')), { stair: 'i-SlStairA01', segment: 1 })
        const beyond = roundTrips(drawing([a, west(-0.5, 0.75 + 0.0101, 0.3)]), '0.0101 m beyond')
        check(startOf(beyond) === undefined && stairOf(beyond, 'i-SlStairB01').baseHeight === 1.2, `0.0101 m beyond: ${show(core(stairOf(beyond, 'i-SlStairB01')))}`)
        // On A's flight below its top landing: not a landing.
        const low = roundTrips(drawing([a, west(-0.5, -0.3, 0.2)]), 'on the flight')
        check(startOf(low) === undefined, `on the flight: ${show(core(stairOf(low, 'i-SlStairB01')))}`)
        // On two landings at once, the first part in `items` order holding one.
        const twin = part('i-SlStairA02', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 })
        sameJson('on two landings', startOf(roundTrips(drawing([twin, a, west(0, 0.75, 0.2)]), 'on two landings')), { stair: 'i-SlStairA02', segment: 1 })
        // Two flights arriving at one landing, F1 from the south and F2 from the east,
        // and F3 leaving it north: the one with the smaller id, F1, takes the landing
        // and F3 straight on, whichever is stored first. F2 ends on the landing, so it
        // is a staircase of its own, not one starting on it.
        const f1 = part('i-SlImpF1001', 0, 1, 0, 1, 2, { height: 1.6, treads: 8 })
        const f2 = part('i-SlImpF2001', 1.5, 2.5, Math.PI / 2, 1, 2, { height: 1.6, treads: 8 })
        const mid = part('i-SlImpL0001', 0, 2.5, 0, 1, 1, { height: 0, treads: 1, base: 1.6 })
        const f3 = part('i-SlImpF3001', 0, 4, 0, 1, 2, { height: 1.6, treads: 8, base: 1.6 })
        for (const o of [[f1, f2, mid, f3], [f2, f1, mid, f3], [mid, f3, f2, f1]]) {
          const what = `two flights arriving at one landing, stored ${show(o.map(x => x.id))}`
          const r = roundTrips(drawing(o), what)
          const got = stairsOf(r).map(x => [x.id, residueOf(x)?.ids ?? [], x.from ?? null]).sort((x, y) => (x[0] as string).localeCompare(y[0] as string))
          check(show(got) === show([['i-SlImpF1001', ['i-SlImpL0001', 'i-SlImpF3001'], null], ['i-SlImpF2001', [], null]]), `${what}: ${show(got)}`)
          c.count(1)
        }
        // Two abutting 1 m landings at one base facing away from each other, A west and
        // B east: neither run takes the other, and each one's bottom edge lies on the
        // other. Both cannot start on each other; the one with the smaller id, A, starts
        // on B, whichever is stored first.
        const lw = part('i-SlLoopA001', 0, 0, Math.PI / 2, 1, 1, { height: 0, treads: 1, base: 1 })
        const le = part('i-SlLoopB001', 1, 0, -Math.PI / 2, 1, 1, { height: 0, treads: 1, base: 1 })
        for (const o of [[lw, le], [le, lw]]) {
          const what = `two landings each on the other, stored ${show(o.map(x => x.id))}`
          const r = roundTrips(drawing(o), what)
          sameJson(`${what}: A's start`, stairOf(r, 'i-SlLoopA001').from ?? null, { stair: 'i-SlLoopB001', segment: 0 })
          check(stairOf(r, 'i-SlLoopB001').from === undefined, `${what}: ${show(core(stairOf(r, 'i-SlLoopB001')))}`)
          c.count(1)
        }
        c.count(5)
      }
    },
    {
      // Risers are equal between every pair of parts in a run, within 1e-9 m. B's are
      // 0.9e-9 m higher than A's and chain; C's 0.9e-9 m lower than A's, 1.8e-9 m lower
      // than B's: C does not join the run, and starts on its top landing.
      id: 'tolerance/riser-equality/pairwise',
      run (c) {
        const d = 0.9e-9
        const r = roundTrips(drawing([
          part('i-RpStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-RpStairB01', 0, 1.8, 0, 1, 1.8, { height: 1.2 + 6 * d, treads: 6, base: 1.2 }),
          part('i-RpStairC01', 0, 3.6, 0, 1, 1.8, { height: 1.2 - 6 * d, treads: 6, base: 2.4 + 6 * d })
        ]), 'risers apart by pairs')
        check(stairsOf(r).length === 2 && show(residueOf(stairOf(r, 'i-RpStairA01'))?.ids) === show(['i-RpStairB01']), `risers apart by pairs: ${show(stairsOf(r).map(x => [x.id, residueOf(x)?.ids]))}`)
        sameJson('C\'s start', stairOf(r, 'i-RpStairC01').from, { stair: 'i-RpStairA01', segment: 3 })
        // C2's risers 0.9e-9 m higher than B's, so 1.8e-9 m higher than A's: within the
        // tolerance of the last part's, not of every part's. C2 does not join the run.
        const up = roundTrips(drawing([
          part('i-RpStairA01', 0, 0, 0, 1, 1.8, { height: 1.2, treads: 6 }),
          part('i-RpStairB01', 0, 1.8, 0, 1, 1.8, { height: 1.2 + 6 * d, treads: 6, base: 1.2 }),
          part('i-RpStairC02', 0, 3.6, 0, 1, 1.8, { height: 1.2 + 12 * d, treads: 6, base: 2.4 + 6 * d })
        ]), 'risers drifting up a part at a time')
        check(stairsOf(up).length === 2 && show(residueOf(stairOf(up, 'i-RpStairA01'))?.ids) === show(['i-RpStairB01']), `risers drifting up a part at a time: ${show(stairsOf(up).map(x => [x.id, residueOf(x)?.ids]))}`)
        sameJson('C2\'s start', stairOf(up, 'i-RpStairC02').from, { stair: 'i-RpStairA01', segment: 3 })
        c.count(2)
      }
    },
    {
      // A staircase residue's names for its later parts. One that repeats, or names
      // the staircase's own id, makes the residue malformed: not applied, and
      // reported. One that another element holds (a part another staircase's residue
      // names first, or a wall's point) is set aside: the part takes a new id, the
      // entries on that name are ignored, both are reported, and the rest applies.
      id: 'stairs/residue-names',
      run (c) {
        const flight = (id: string, x: number, y: number, base: number): JsonObject => part(id, x, y, 0, 1, 1.8, { height: 1.2, treads: 6, ...(base !== 0 ? { base } : {}) })
        const residueAt = (doc: JsonObject, id: string): JsonObject => ((stairOf(doc, id).extensions as JsonObject).simpledraw as JsonObject)
        // A run of three: its residue's names repeated, or its own id.
        const three = exporting(drawing([flight('i-RnStairA01', 0, 0, 0), flight('i-RnStairB01', 0, 1.8, 1.2), flight('i-RnStairC01', 0, 3.6, 2.4)]), 'a run of three')
        for (const [what, ids] of [['a name repeated', ['i-RnStairB01', 'i-RnStairB01']], ['its own id', ['i-RnStairA01', 'i-RnStairC01']]] as const) {
          const doc = clone(three.ofp)
          residueAt(doc, 'i-RnStairA01').ids = [...ids]
          const back = importing(doc, what)
          check(back.notes.failed.some(f => f.carrier === 'i-RnStairA01'), `${what}: ${show(back.notes.failed)}`)
          c.count(1)
        }
        // Two runs, A to B and C to D, D 0.005 m east of straight on, so the residue
        // gives back its x. C's residue then names B for its later part, its entries
        // moved onto B with it: a `set` and an `unset`, neither of which reaches B.
        const two = exporting(drawing([flight('i-RnStairA01', 0, 0, 0), flight('i-RnStairB01', 0, 1.8, 1.2), flight('i-RnStairC01', 5, 0, 0), flight('i-RnStairD01', 5.005, 1.8, 1.2)]), 'two runs')
        const doc = clone(two.ofp)
        const rc = residueAt(doc, 'i-RnStairC01')
        check(isJsonObject(rc.set) && rc.set['/i-RnStairD01/x'] === 5.005, `C's residue: ${show(rc)}`)
        rc.ids = ['i-RnStairB01']
        rc.set = { '/i-RnStairB01/x': 5.005 }
        rc.unset = ['/i-RnStairB01/itemAttributes/base']
        const back = importing(doc, 'two residues naming one part')
        const items = ((back.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        const b = items.find(i => i.id === 'i-RnStairB01')
        check(items.length === 4 && b !== undefined && b.x === 0 && b.y === 1.8 && (b.itemAttributes as JsonObject).base === 1.2, `two residues naming one part: ${show(items.map(i => [i.id, i.x, i.y, (i.itemAttributes as JsonObject).base]))}`)
        check(items.some(i => !['i-RnStairA01', 'i-RnStairB01', 'i-RnStairC01', 'i-RnStairD01'].includes(i.id as string) && i.x === 5 && i.y === 1.8), `C's later part: ${show(items.map(i => [i.id, i.x, i.y]))}`)
        sameJson('what was ignored', back.notes.ignored.map(e => [e.part, e.pointer]), [['ids', 'i-RnStairB01'], ['set', '/i-RnStairB01/x'], ['unset', '/i-RnStairB01/itemAttributes/base']])
        check(back.notes.conflicts.length === 0 && back.notes.failed.length === 0, `two residues naming one part: ${show(back.notes)}`)
        // A wall's point: sample 01's wall, and a run of two whose residue names the
        // wall's first point.
        const sd = sample(c, s.root, '01')
        ;(sd.data as JsonObject).items = [flight('i-RnStairA01', 0, 1.5, 0), flight('i-RnStairB01', 0, 3.3, 1.2)]
        const withWall = clone(exporting(sd, 'a wall and a run').ofp)
        residueAt(withWall, 'i-RnStairA01').ids = ['p-vVyMlONy32']
        const r = importOfp(withWall)
        check(r.ok, `a part named as a wall's point: ${r.ok ? '' : r.reason}`)
        if (r.ok) {
          const data = r.simpledraw.data as JsonObject
          check(((data.points ?? []) as JsonObject[]).some(p => p.id === 'p-vVyMlONy32' && p.x === -3) && ((data.items ?? []) as JsonObject[]).length === 2, `a part named as a wall's point: ${show(data)}`)
          sameJson('what was ignored', r.notes.ignored.map(e => [e.part, e.pointer]), [['ids', 'p-vVyMlONy32']])
          check(r.reportText.includes('1 entry in the file\'s SimpleDraw extension ignored'), `a part named as a wall's point: ${r.reportText}`)
        }
        // Another staircase's own id: A's, named by C's residue.
        const own = clone(two.ofp)
        const ro = residueAt(own, 'i-RnStairC01')
        ro.ids = ['i-RnStairA01']
        delete ro.set
        const ownBack = importing(own, 'a residue naming another staircase')
        const ownItems = ((ownBack.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        check(ownItems.length === 4 && ownItems.some(i => i.id === 'i-RnStairA01' && i.x === 0 && i.y === 0), `a residue naming another staircase: ${show(ownItems.map(i => [i.id, i.x, i.y]))}`)
        sameJson('what was ignored', ownBack.notes.ignored.map(e => [e.part, e.pointer]), [['ids', 'i-RnStairA01']])
        // A point the file residue holds: a point no line uses, kept whole.
        const free = drawing([flight('i-RnStairA01', 0, 0, 0), flight('i-RnStairB01', 0, 1.8, 1.2)])
        ;(free.data as JsonObject).points = [{ id: 'p-RnFreePt01', type: 'point', x: 4, y: 4, draft: false }]
        const freeDoc = clone(exporting(free, 'a free point and a run').ofp)
        residueAt(freeDoc, 'i-RnStairA01').ids = ['p-RnFreePt01']
        const freeBack = importing(freeDoc, 'a part named as a free point')
        const freeData = freeBack.simpledraw.data as JsonObject
        check(((freeData.points ?? []) as JsonObject[]).some(q => q.id === 'p-RnFreePt01' && q.x === 4) && ((freeData.items ?? []) as JsonObject[]).length === 2 && freeBack.notes.dropped.length === 0, `a part named as a free point: ${show(freeData)}, dropped ${show(freeBack.notes.dropped)}`)
        sameJson('what was ignored', freeBack.notes.ignored.map(e => [e.part, e.pointer]), [['ids', 'p-RnFreePt01']])
        c.count(5)
      }
    },
    {
      // An OFP flight of more than 1000 risers keeps its count, which SimpleDraw's plan
      // draws as 1000 treads: a line of its own. 1000 risers: none.
      id: 'stairs/import-many-risers',
      run (c) {
        const many = (n: number): JsonObject => ({ id: 'stair-1', start: [0, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: n, length: (n - 1) * 0.0003 }, { type: 'landing', length: 0.0003 }] })
        const r = importOfp(ofpFile([many(1001)]))
        check(r.ok && show(r.notes.treadsClamped) === show([{ list: 'stairs', index: 0, id: 'stair-1' }]), `1001 risers: ${r.ok ? show(r.notes.treadsClamped) : r.reason}`)
        check(r.reportText.includes('1 staircase drawn differently: a flight of more than 1000 risers, whose plan SimpleDraw draws with 1000 treads'), `1001 risers: ${r.reportText}`)
        const at = importing(ofpFile([many(1000)]), '1000 risers')
        check(at.notes.treadsClamped.length === 0, `1000 risers: ${show(at.notes.treadsClamped)}`)
        c.count(2)
      }
    },
    {
      // What the staircase rows of the report hold, one at a time.
      id: 'stairs/report-rows',
      run (c) {
        // A flat part of 2 treads is listed with the staircases; so is a part of one
        // riser with no height, and neither reaches the catch-all.
        for (const [what, attrs] of [['a flat part of 2 treads', { height: 0, treads: 2 }], ['one riser, no height', { treads: 1 }]] as const) {
          const r = roundTrips(drawing([part('i-RrStair001', 0, 0, 0, 1, 0.3, { ...attrs })]), what)
          check(show(kept(r, 'staircase')) === show(['i-RrStair001']) && kept(r, 'other SimpleDraw-only detail').length === 0, `${what}: ${r.reportText}`)
          c.count(1)
        }
        // A flight whose rounded going is 0 (0.0001 m over 12 treads) has no core form.
        const tiny = roundTrips(drawing([part('i-RrStair001', 0, 0, 0, 1, 0.0001, { height: 2.4, treads: 12 })]), 'a going of 0')
        check(stairsOf(tiny).length === 0 && show(kept(tiny, 'other SimpleDraw-only detail')) === show(['i-RrStair001']), `a going of 0: ${tiny.reportText}`)
        // The footprint row covers only the keys that place the part: another key at
        // the top level reaches the catch-all, even with the footprint the same.
        const at = part('i-RrStair001', 0, 0.5, 0, 0.01, 1, { height: 0, treads: 1 })
        const entry = (path: string[], stored: JsonObject, rebuilt: JsonObject): EntryFacts => {
          const file = drawing([stored])
          return { where: 'element', id: 'i-RrStair001', list: 'items', path, original: stored, loaded: stored, rebuilt, file, loadedFile: file }
        }
        check(crossCheck([entry(['zz'], { ...at, zz: 1 }, at)], new Map()).size === 1, 'another top-level key is excused')
        // The same corners both ways: a part 0.01 m wide and 1 m long has every corner
        // within 0.01 m of a corner of a square on its diagonal, but the square's other
        // two corners are 0.5 m from any of its own.
        const diamond = part('i-RrStair001', 0, 0.5, Math.PI / 4, Math.SQRT1_2, Math.SQRT1_2, { height: 0, treads: 1 })
        check(crossCheck([entry(['angle'], at, diamond)], new Map()).size === 1, 'a footprint the same one way only is excused')
        // A label's residue that sets its attachment's target alone names that target.
        check(attachmentTargetOf({ fp: '', set: { '/t-RrLabel001/attachment/target': 'i-RrStair001' } }, 't-RrLabel001') === 'i-RrStair001', 'a target set alone is not read')
        // Two parts whose heights add up to 0.30000000000000004: a rise of 0.3.
        const sum = roundTrips(drawing([
          part('i-RrSumA0001', 0, 0, 0, 1, 0.6, { height: 0.1, treads: 2 }),
          part('i-RrSumB0001', 0, 0.9, 0, 1, 1.2, { height: 0.2, treads: 4, base: 0.1 })
        ]), 'a rise of 0.1 and 0.2')
        check(stairsOf(sum).length === 1 && stairOf(sum, 'i-RrSumA0001').rise === 0.3, `a rise of 0.1 and 0.2: ${show(stairsOf(sum).map(core))}`)
        c.count(5)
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
