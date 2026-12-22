// The file level, both ways (DESIGN-NOTES.md, "The file level" and "The
// write-time check"): what the export refuses; the write-time check, made to fail
// by dropping one file-residue entry after the file is complete, or by adding one
// its own import cannot use; the header entries' domain on every sample; free
// points; and the import's handling of a file residue another tool may have
// changed: header entries, guards, `elements` (with what the load would drop or
// repair in them), `order`, `formatVersion` and the canvas, the OFP content it
// does not carry, and the residue validation every applied residue gets.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { toOfp, WriteCheckError } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { readOfp } from '../../src/simpledraw/import/read.ts'
import { placementValidator, rebuild, removedAsWritten } from '../../src/simpledraw/import/rebuild.ts'
import {
  ARRAY_OF_TYPE, IdRefusedError, LoadRefusedError, loadSimpleDraw, loadView, RefusedError, SizeRefusedError, TypeRefusedError, ValueRefusedError
} from '../../src/simpledraw/load.ts'
import { applyCarriers, type Carrier } from '../../src/simpledraw/residue.ts'
import {
  CANVAS_VIEW_ID, GUARDED_KEYS, canvasFromView, entryKey, forwardHeader, guardFingerprint, headerEntries, outsideHeaderDomain
} from '../../src/simpledraw/sections/envelope.ts'
import { sha256Hex } from '../../src/util/hash.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'
// The samples the header-domain check counts: those the export must convert whole.
const HEADER_SAMPLES = /^(0[1-9]|[12]\d|3[0-7])$/

// A drawing with nothing but a header, as the app writes one.
const header = (extra: JsonObject = {}): JsonObject => ({
  name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', data: {}, formatVersion: 4, ...extra
})
const point = (id: string, x: number, y: number, extra: JsonObject = {}): JsonObject => ({ id, type: 'point', x, y, draft: false, ...extra })

function refusedWith<E extends RefusedError> (kind: new (...a: never[]) => E, input: string | Json, what: string): E {
  try {
    toOfp(input)
  } catch (e) {
    if (e instanceof kind) return e
    if (e instanceof Error) fail(`${what}: refused with ${e.constructor.name}: ${e.message}`)
    throw e
  }
  fail(`${what}: converted`)
}

// An OFP file with a canvas view and a file residue, as tests build them.
function ofpWith (residue: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    openfloorplan: '0.0.1',
    metadata: { name: 'Drawing' },
    displayUnits: 'm',
    views: [{ id: CANVAS_VIEW_ID, bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }],
    defaultView: CANVAS_VIEW_ID,
    ...extra,
    extensions: { simpledraw: residue }
  }
}

// What an import of `doc` gives, with what it noted.
function imported (doc: JsonObject, what: string): ReturnType<typeof importing> {
  return importing(JSON.stringify(doc), what)
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'export/refuses/app-would-refuse',
      run (c) {
        const refused: [string, string | Json][] = [
          ['not JSON', '{"name": "x", '],
          ['a list', '[]'],
          ['no data', { name: 'x' }],
          ['data not an object', { data: [] }],
          ['width 0', header({ width: 0 })],
          ['height above 5000', header({ height: 5000.5 })],
          ['width null', header({ width: null })],
          ['width an empty string', header({ width: '' })],
          ['height "abc"', header({ height: 'abc' })],
          ['a point with no id', header({ data: { points: [{ type: 'point', x: 0, y: 0 }] } })],
          ['a point id not p-', header({ data: { points: [point('x-1', 0, 0)] } })],
          ['a point with no y', header({ data: { points: [{ id: 'p-1', type: 'point', x: 0 }] } })],
          ['a line with no id', header({ data: { lines: [{ type: 'line', start: 'p-1', end: 'p-2' }] } })],
          ['a door with no line', header({ data: { lineItems: [{ id: 'li-1', type: 'lineItem', itemType: 'door' }] } })],
          ['a text id not t-', header({ data: { texts: [{ id: 'x-1', type: 'text', x: 0, y: 0, fontSize: 0.1 }] } })],
          ['a text with no fontSize', header({ data: { texts: [{ id: 't-1', type: 'text', x: 0, y: 0 }] } })],
          ['an ellipse of radius 0', header({ data: { ellipses: [{ id: 'e-1', type: 'ellipse', x: 0, y: 0, radiusX: 0, radiusY: 1 }] } })],
          ['an element array that is not a list', header({ data: { points: {} } })],
          ['an element that is not an object', header({ data: { points: [3] } })]
        ]
        for (const [what, input] of refused) {
          refusedWith(LoadRefusedError, input, what)
          c.count(1)
        }
        // The limits themselves load.
        exporting(header({ width: 5000, height: 0.001 }), 'a 5000 by 0.001 canvas')
        const noWidth = header()
        delete noWidth.width
        exporting(noWidth, 'no width')
        // The load compares a width or height without testing its type, so a numeric
        // string passes and is kept as the string.
        const text = exporting(header({ width: '100', height: '60' }), 'width "100", height "60"')
        const bounds = (text.ofp.views as JsonObject[])[0].bounds
        check(show(bounds) === show([[-50, -30], [50, -30], [50, 30], [-50, 30]]), `width "100", height "60": bounds ${show(bounds)}`)
        const back = importing(text.bytes, 'width "100", height "60"').simpledraw
        check(back.width === '100' && back.height === '60', `width "100", height "60" came back as ${show(back.width)}, ${show(back.height)}`)
        refusedWith(LoadRefusedError, header({ width: '5000.5' }), 'width "5000.5"')
        // The comparison converts as JavaScript's Number does: whitespace is trimmed,
        // exponents, hexadecimal, binary, a sign and a bare point are read, true is 1,
        // and a list of one number or numeric string is that number. Each loads at that
        // size and comes back as stored.
        const accepted: [Json, number][] = [
          [' 100 ', 100], ['1e3', 1000], ['0x10', 16], ['\n50\t', 50], ['0b11', 3], ['+20', 20], ['.5', 0.5], [true, 1], [[100], 100], [['100'], 100]
        ]
        for (const [v, n] of accepted) {
          const what = `width ${show(v)}`
          const r = exporting(header({ width: v, height: 10 }), what)
          const b = (r.ofp.views as JsonObject[])[0].bounds as number[][]
          check(b[0][0] === -n / 2 && b[1][0] === n / 2, `${what}: bounds ${show(b)}`)
          check(show(importing(r.bytes, what).simpledraw.width) === show(v), `${what} did not come back as stored`)
          c.count(1)
        }
        // Anything Number reads as not a number, as 0, or as more than 5000 is refused.
        for (const v of ['100abc', [], 'Infinity', '5000.0001', '0', '-1', [1, 2], {}] as Json[]) {
          refusedWith(LoadRefusedError, header({ width: v }), `width ${show(v)}`)
          c.count(1)
        }
      }
    },
    {
      id: 'export/refuses/duplicate-id',
      run () {
        const e = refusedWith(IdRefusedError, header({ data: { points: [point('p-a', 0, 0), point('p-a', 1, 1)] } }), 'two points p-a')
        check(e.message.includes('p-a is used twice'), `the refusal does not name p-a: ${e.message}`)
        // One id space across the arrays: checked before kinds, so an item clashes too.
        const f = refusedWith(IdRefusedError, header({ data: { points: [point('p-x', 0, 0)], items: [{ id: 'p-x', type: 'item', itemType: 'bed', x: 0, y: 0 }] } }), 'a point and an item p-x')
        check(f.message.includes('p-x is used twice'), `the refusal does not name p-x: ${f.message}`)
      }
    },
    {
      // A file with more elements than the converter reads is refused before
      // anything else is done, in either direction; one at the limit is read on
      // (here to the next refusal: a duplicate id, or no version string). 50,000
      // elements is the limit.
      id: 'export/refuses/too-large',
      run (c) {
        const points = (n: number): JsonObject[] => Array.from({ length: n }, (_, i) => point(i === 1 ? 'p-0' : `p-${i}`, i, 0))
        const over = refusedWith(SizeRefusedError, header({ data: { points: points(50_001) } }), '50,001 points')
        check(over.message === 'the drawing is too large for this version of the converter: it holds 50001 elements, and the converter reads up to 50000', `50,001 points: ${over.message}`)
        refusedWith(IdRefusedError, header({ data: { points: points(50_000) } }), '50,000 points')
        // Counted across every list.
        refusedWith(SizeRefusedError, header({ data: { points: points(25_000), texts: Array.from({ length: 25_001 }, (_, i) => ({ id: `t-${i}`, type: 'text', x: 0, y: 0 })) } }), '50,001 points and texts')

        const walls = (n: number): Json[] => Array.from({ length: n }, () => 0)
        const big = importOfp(JSON.stringify({ openfloorplan: '0.0.1', walls: walls(50_001) }))
        check(!big.ok && big.reason === 'the file is too large for this version of the converter: it holds 50001 elements, and the converter reads up to 50000', `an OFP file of 50,001 elements: ${big.ok ? 'converted' : big.reason}`)
        check(!big.ok && big.reportText.includes('\nRefused\n  The file is too large for this version of the converter: it holds 50001 elements, and the converter reads up to 50000; no SimpleDraw file was written\n'), `its report: ${big.reportText}`)
        const atLimit = importOfp(JSON.stringify({ walls: walls(50_000) }))
        check(!atLimit.ok && atLimit.reason === 'the file has no openfloorplan version string', `an OFP file of 50,000 elements and no version: ${atLimit.ok ? 'converted' : atLimit.reason}`)
        c.count(5)
      }
    },
    {
      // An OFP polygon of more than 5,000 points, its rings counted together, is
      // refused before anything else is done, whichever element holds it; one of
      // 5,000 is read on (here to the next refusal: no version string). OFP's check
      // that a ring does not cross itself takes time that grows with the square of
      // its points.
      id: 'limits/polygon-points',
      run (c) {
        const ring = (n: number): Json[] => Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)])
        const holding = (n: number): Record<string, JsonObject> => ({
          views: { id: 'v1', bounds: ring(n) },
          levels: { id: 'g1', footprint: ring(n) },
          shapes: { id: 's1', kind: 'polygon', outer: ring(n) },
          areas: { id: 'a1', polygon: { outer: ring(n) } },
          floorOpenings: { id: 'f1', polygon: { outer: ring(n) } },
          worktops: { id: 'w1', polygon: { outer: ring(n) } },
          rooms: { id: 'r1', point: [0, 0], derived: { polygon: { outer: ring(n) } } }
        })
        const nouns: Record<string, string> = { views: 'view v1', levels: 'level g1', shapes: 'shape s1', areas: 'area a1', floorOpenings: 'floor opening f1', worktops: 'worktop w1', rooms: 'room r1' }
        for (const [list, el] of Object.entries(holding(5_001))) {
          const r = importOfp(JSON.stringify({ openfloorplan: '0.0.1', [list]: [el] }))
          const reason = `the file is too large for this version of the converter: ${nouns[list]} has a polygon of 5001 points, and the converter reads up to 5000 in one polygon`
          check(!r.ok && r.reason === reason, `a ${list} polygon of 5,001 points: ${r.ok ? 'converted' : r.reason}`)
          check(!r.ok && r.reportText.includes(`\nRefused\n  The file is too large for this version of the converter: ${nouns[list]} has a polygon of 5001 points, and the converter reads up to 5000 in one polygon; no SimpleDraw file was written\n`), `its report: ${r.reportText}`)
        }
        for (const [list, el] of Object.entries(holding(5_000))) {
          const r = importOfp(JSON.stringify({ [list]: [el] }))
          check(!r.ok && r.reason === 'the file has no openfloorplan version string', `a ${list} polygon of 5,000 points and no version: ${r.ok ? 'converted' : r.reason}`)
        }
        const holed = importOfp(JSON.stringify({ openfloorplan: '0.0.1', worktops: [{ polygon: { outer: ring(4_000), holes: [ring(500), ring(501)] } }] }))
        check(!holed.ok && holed.reason.endsWith('worktop worktops[0] has a polygon of 5001 points, and the converter reads up to 5000 in one polygon'), `a worktop of 4,000 points with holes of 500 and 501: ${holed.ok ? 'converted' : holed.reason}`)
        c.count(15)
      }
    },
    {
      id: 'export/refuses/id-characters',
      run () {
        for (const id of ['p-a b', 'p-é1', 'p-a.b']) {
          const e = refusedWith(IdRefusedError, header({ data: { points: [point(id, 0, 0)] } }), `point ${id}`)
          check(e.message.includes(JSON.stringify(id)), `the refusal does not name ${id}: ${e.message}`)
        }
        const e = refusedWith(IdRefusedError, header({ data: { items: [{ type: 'item', itemType: 'bed', x: 0, y: 0 }] } }), 'an item with no id')
        check(e.message.includes('items[0] has no id'), `the refusal does not name items[0]: ${e.message}`)
      }
    },
    {
      // A line of a type SimpleDraw does not know is not refused: it is kept whole, with
      // its points, and listed. An entry of a list that is not an object still is, by the load.
      id: 'export/refuses/unlanded-kind',
      run (c) {
        const fence = header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', lineType: 'fence' }] } })
        const kept = exporting(fence, 'a fence')
        const listed = kept.report.sections[1].lines.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => [...(l.ids ?? [])])
        check(show(listed) === show(['l-1']), `the fence is listed as ${show(listed)}`)
        check(canonicalJson(importing(kept.bytes, 'a fence').simpledraw) === canonicalJson(fence), 'the fence does not come back')
        refusedWith(LoadRefusedError, header({ data: { points: [], lines: [42] } }), 'a line that is a number')
        // A wall the load removes is not converted, so it does not stop the export.
        const draft = header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', lineType: 'externalWall', draft: true }] } })
        const r = exporting(draft, 'a draft wall')
        check(show(r.removed.map(x => x.id)) === show(['l-1']), `the draft wall: removed ${show(r.removed)}`)
      }
    },
    {
      id: 'export/refuses/format-version',
      run (c) {
        // Every version loads. One that is not a non-negative integer reads as 0, so
        // every migration runs; an integer of 5 or more runs none. Either way the
        // stored value comes back, at once whatever its size.
        const all = ['1', '2', '3', '4', 'always']
        const cases: [Json, string[]][] = [
          [5, ['always']], [9, ['always']], [1e300, ['always']],
          [-1, all], [3.5, all], ['4', all], ['3', all], [null, all], [-1e15, all]
        ]
        for (const [v, steps] of cases) {
          const started = Date.now()
          const r = exporting(header({ formatVersion: v }), `formatVersion ${show(v)}`)
          check(show(loadSimpleDraw(header({ formatVersion: v })).migrations) === show(steps), `formatVersion ${show(v)}: not the migrations ${show(steps)}`)
          const back = importing(r.bytes, `formatVersion ${show(v)}`).simpledraw
          check(jsonEqual(back.formatVersion, v), `formatVersion ${show(v)} came back as ${show(back.formatVersion)}`)
          check(Date.now() - started < 1000, `formatVersion ${show(v)} took ${Date.now() - started} ms`)
          c.count(1)
        }
        const absent = header()
        delete absent.formatVersion
        exporting(absent, 'no formatVersion')
        for (const v of [0, 1, 2, 3, 4]) exporting(header({ formatVersion: v }), `formatVersion ${v}`)
      }
    },
    {
      id: 'export/refuses/element-type',
      run (c) {
        const typed = (p: JsonObject): JsonObject => header({ data: { points: [p] } })
        const noType = point('p-a', 0, 0)
        delete noType.type
        const cases: [string, JsonObject, string][] = [
          ['a point with no type', typed(noType), 'p-a has no type'],
          ['a point typed as a line', typed(point('p-a', 0, 0, { type: 'line' })), 'p-a has type "line", not "point"'],
          ['a point typed "Point"', typed(point('p-a', 0, 0, { type: 'Point' })), 'p-a has type "Point", not "point"'],
          ['a line typed as a point', header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-1', type: 'point', start: 'p-1', end: 'p-2' }] } }), 'l-1 has type "point", not "line"']
        ]
        for (const [what, input, reason] of cases) {
          const e = refusedWith(TypeRefusedError, input, what)
          check(e.reasons.includes(reason), `${what}: refused for ${show(e.reasons)}`)
          c.count(1)
        }
        // An element the load removes is never converted, so its type does not matter.
        exporting(header({ data: { points: [point('p-a', 0, 0), point('p-b', 1, 1, { type: 'line', draft: true })] } }), 'a draft point typed as a line')
      }
    },
    {
      id: 'export/refuses/uncarriable',
      run (c) {
        const name = header({ name: 'x' })
        const cases: [string, string | Json, string][] = [
          ['a top-level __proto__ key', '{"name":"x","data":{},"__proto__":{"a":1}}', '/__proto__'],
          ['a __proto__ key in data', '{"name":"x","data":{"__proto__":1}}', '/data/__proto__'],
          ['a __proto__ key on a point', '{"data":{"points":[{"id":"p-a","type":"point","x":0,"y":0,"__proto__":{}}]}}', '/data/points/0/__proto__'],
          ['gridOpacity 1e400', '{"name":"x","data":{},"gridOpacity":1e400}', '/gridOpacity'],
          ['a lone surrogate in the name', JSON.stringify({ ...name, name: '\ud800' }), '/name'],
          ['a lone surrogate on a point', JSON.stringify(header({ data: { points: [point('p-a', 0, 0, { label: 'a\udc00' })] } })), '/data/points/0/label'],
          ['a canvas too small to write', header({ width: 5e-324 }), 'too small to write']
        ]
        for (const [what, input, named] of cases) {
          const e = refusedWith(ValueRefusedError, input, what)
          check(e.reasons.some(r => r.includes(named)), `${what}: refused for ${show(e.reasons)}, not naming ${named}`)
          c.count(1)
        }
        // The smallest canvases that still have an area convert.
        exporting(header({ width: 1e-320 }), 'a canvas 1e-320 wide')
      }
    },
    {
      id: 'export/sha256-of-bytes',
      run (c) {
        const inputs: [string, string | Json][] = [...['34', '35'].map(n => [n, c.readText(samplePaths(s.root).get(n)!)] as [string, string]),
          ['free points', header({ data: { points: [point('p-1', 1, 2)] } })]]
        for (const [what, input] of inputs) {
          const r = exporting(input, what)
          check(sha256Hex(r.bytes) === r.checkedSha256, `${what}: checked ${r.checkedSha256}, wrote ${sha256Hex(r.bytes)}`)
          c.count(1)
        }
      }
    },
    ...([
      ['fault/file-level/header-set-dropped', '35', '/mode', (d: JsonObject) => {
        const set = simpledrawOf(d).set
        if (!isJsonObject(set) || !Object.hasOwn(set, '/mode')) fail('sample 35\'s file residue has no set of /mode')
        delete set['/mode']
      }],
      ['fault/file-level/guarded-unset-dropped', '34', '/description', (d: JsonObject) => {
        const r = simpledrawOf(d)
        const unset = Array.isArray(r.unset) ? r.unset : []
        if (!unset.includes('/description')) fail('sample 34\'s file residue has no unset of /description')
        r.unset = unset.filter(p => p !== '/description')
        // The entry's guard goes with it.
        if (isJsonObject(r.guard)) delete r.guard['/description']
      }]
    ] as [string, string, string, (d: JsonObject) => void][]).map(([id, n, pointer, fault]): Case => ({
      id,
      run (c) {
        const text = c.readText(samplePaths(s.root).get(n)!)
        exporting(text, `sample ${n} with no fault`)
        let result: unknown
        try {
          result = toOfp(text, { fault })
        } catch (e) {
          if (!(e instanceof WriteCheckError)) throw e
          check(e.pointer === pointer, `the write-time check named ${show(e.pointer)}, not ${pointer}: ${e.message}`)
          check(e.message.includes(pointer), `the error does not name ${pointer}: ${e.message}`)
          return
        }
        fail(`sample ${n} converted with the fault, giving ${result === undefined ? 'nothing' : 'a file'}`)
      }
    })),
    {
      // Faults that leave the rebuild equal to the original, so only what the
      // import noted shows them: an element of a kind not converted yet, an
      // `elements` entry the import drops, and file-residue parts, guards, `order`
      // keys and other OFP content the import does not carry.
      id: 'fault/file-level/import-noted',
      run (c) {
        const input = c.parseJson(c.readText(samplePaths(s.root).get('34')!), 'sample 34') as JsonObject
        ;(input.data as JsonObject).points = [{ id: 'p-a', type: 'point', x: 1, y: 2 }]
        exporting(input, 'sample 34 with a free point and no fault')
        const guard = (d: JsonObject): JsonObject => {
          const r = simpledrawOf(d)
          if (!isJsonObject(r.guard)) r.guard = {}
          return r.guard as JsonObject
        }
        const view = { id: 'v-2', bounds: [[0, 0], [1, 0], [1, 1], [0, 1]] }
        const faults: [string, (d: JsonObject) => void, string, string][] = [
          ['a staircase with a winder added', d => { d.stairs = [{ id: 'g-x', segments: [{ type: 'flight', length: 1, risers: 4 }, { type: 'winder', turn: 'left', risers: 3 }, { type: 'flight', length: 1, risers: 4 }], start: [20, 20], direction: 0, width: 1, rise: 2.4 }] }, 'lines', 'g-x'],
          ['an order for walls', d => { simpledrawOf(d).order = { walls: ['x'] } }, 'ignored', 'walls'],
          ['an entry the import drops', d => { simpledrawOf(d).elements = [{ id: 'p-b', type: 'point', x: 'no', y: 0 }] }, 'dropped', 'p-b'],
          ['an order for an array the file lacks', d => { simpledrawOf(d).order = { lines: ['l-x'] } }, 'ignored', 'the file has no lines'],
          ['an order naming an id not there', d => { simpledrawOf(d).order = { points: ['p-zzz', 'p-a'] } }, 'ignored', 'p-zzz'],
          ['a guard with no entry', d => { guard(d)['/nope'] = 'x' }, 'ignored', '/nope'],
          ['a guard that is not a string', d => { guard(d)['/name'] = 5 }, 'ignored', '/name'],
          ['a second view', d => { (d.views as Json[]).push(clone(view)) }, 'notCarried', '/views/1'],
          // The canvas then comes from that view, and the canvas view is lost.
          ['the default view another', d => { (d.views as Json[]).push(clone(view)); d.defaultView = 'v-2' }, 'notCarried', '/views/0'],
          ['a default view naming no view', d => { d.defaultView = 'v-gone' }, 'notCarried', '/defaultView'],
          ['an unknown file-residue part', d => { simpledrawOf(d).elementz = [{ id: 'p-q', type: 'point', x: 0, y: 0 }] }, 'ignoredParts', 'elementz'],
          ['another metadata key', d => { (d.metadata as JsonObject).author = 'someone' }, 'notCarried', '/metadata/author'],
          ['a generator', d => { (d.metadata as JsonObject).generator = { tool: 'another tool' } }, 'notCarried', '/metadata/generator'],
          ['another tool\'s extension', d => { (d.extensions as JsonObject).acme = { x: 1 } }, 'notCarried', '/extensions/acme']
        ]
        for (const [what, fault, noted, named] of faults) {
          try {
            toOfp(input, { fault })
          } catch (e) {
            if (!(e instanceof WriteCheckError)) throw e
            check(e.message.includes(`${noted}:`) && e.message.includes(named), `${what}: the write-time check stopped it, but not for ${noted} naming ${named}: ${e.message}`)
            c.count(1)
            continue
          }
          fail(`${what}: sample 34 converted with the fault`)
        }
      }
    },
    {
      id: 'file-level/header-domain',
      run (c) {
        // The count is of samples 01-37 with a header entry; every forward fixture
        // file the manifest lists is checked too, and one listed but absent fails.
        const files = [...samplePaths(s.root).entries()].filter(([n]) => HEADER_SAMPLES.test(n)).map(([, rel]) => rel)
        const listed = Object.keys(c.readJson(`${FORWARD}/manifest.json`) as JsonObject).filter(f => f.endsWith('.json')).sort()
        const forward = listed.map(f => `${FORWARD}/${f}`)
        const absent = forward.filter(rel => !fs.existsSync(path.join(s.root, rel)))
        if (absent.length > 0) fail(`forward fixtures listed but not there: ${absent.join(', ')}`)
        const problems: string[] = []
        for (const rel of [...files, ...forward]) {
          const lv = loadSimpleDraw(c.readText(rel))
          const core = forwardHeader(lv.view)
          const e = headerEntries(lv.target, core, canvasFromView(core)!)
          const pointers: [string, 'set' | 'unset', Json | undefined][] = [
            ...Object.entries(e.set).map(([p, v]) => [p, 'set', v] as [string, 'set', Json]),
            ...e.unset.map(p => [p, 'unset', undefined] as [string, 'unset', undefined])
          ]
          for (const [p, op, v] of pointers) {
            const outside = outsideHeaderDomain(p, op, v)
            if (outside !== undefined) problems.push(`${rel}: ${op} ${p}: ${outside}`)
            const k = entryKey(p)
            if (k !== undefined && GUARDED_KEYS.includes(k) && e.guard[p] !== guardFingerprint(k, core)) problems.push(`${rel}: ${op} ${p} has no guard`)
          }
          if (pointers.length > 0 && files.includes(rel)) c.count(1)
        }
        if (problems.length > 0) fail(problems.join(' | '))
      }
    },
    {
      id: 'export/free-points',
      run () {
        const original = header({
          description: 'Two markers', units: 'ft', width: 12.5,
          data: { points: [point('p-a', 1, 2, { selected: false }), point('point-b', -3.25, 0.1)] }
        })
        const r = exporting(original, 'free points')
        const elements = simpledrawOf(r.ofp).elements
        check(jsonEqual(elements, (original.data as JsonObject).points), `the points are not in the file residue's elements whole: ${show(elements)}`)
        check(r.ofp.displayUnits === 'ftIn' && jsonEqual(r.ofp.metadata, { name: 'Drawing', description: 'Two markers' }), `the header's core: ${show(r.ofp)}`)
        const back = importing(r.bytes, 'free points')
        check(jsonEqual(back.simpledraw, original), `read back as ${show(back.simpledraw)}`)
        // A free point still being drawn is not part of the drawing.
        const drafted = clone(original)
        ;((drafted.data as JsonObject).points as JsonObject[])[0].draft = true
        const d = exporting(drafted, 'a draft free point')
        check(show(d.removed) === show([{ list: 'points', index: 0, id: 'p-a', reason: 'draft' }]), `removed ${show(d.removed)}`)
        const want = clone(drafted)
        ;(want.data as JsonObject).points = [((drafted.data as JsonObject).points as Json[])[1]]
        check(jsonEqual(importing(d.bytes, 'a draft free point').simpledraw, want), 'the draft point came back, or another did not')
      }
    },
    {
      id: 'import/refuses',
      run (c) {
        for (const input of ['[]', '"plan"', '{}', '{"openfloorplan": 1}', '{"openfloorplan": ', new Uint8Array([0x7b, 0xff, 0x7d]), '\uFEFF\uFEFF{"openfloorplan": "0.0.1"}', new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x7b, 0x7d])]) {
          const r = importOfp(input)
          check(!r.ok, `${show(input)} was imported`)
          c.count(1)
        }
        // One leading byte order mark is skipped, in text or in bytes; a second is not.
        for (const input of ['\uFEFF{"openfloorplan": "0.0.1"}', new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"openfloorplan": "0.0.1"}')])]) {
          const r = importOfp(input)
          if (!r.ok) fail(`${show(input)} was refused: ${r.reason}`)
          c.count(1)
        }
        const other = importOfp('{"openfloorplan": "0.1"}')
        if (!other.ok) fail(`a file declaring 0.1 was refused: ${other.reason}`)
        check(other.notes.otherVersion === '0.1', `another version not noted: ${show(other.notes)}`)
        const empty = imported({ openfloorplan: '0.0.1' } as JsonObject, 'an empty file')
        check(empty.simpledraw.width === 10 && empty.simpledraw.height === 10 && jsonEqual(empty.simpledraw.data, {}), `an empty file: ${show(empty.simpledraw)}`)
      }
    },
    {
      // The header residue is the difference from one header that never changes, so that an
      // export reads back as it was written by whichever version wrote it: a file from the
      // export, with a file residue or an element's residue, starts from it, with the
      // measurement settings the converter first gave a new drawing, and header entries
      // written against it keep their meaning. A drawing made from OFP, with neither, gets a
      // new drawing's settings as SimpleDraw saves them. A drawing at either comes back at
      // it, an empty one too, whose export then states its settings to carry a residue.
      id: 'file-level/import/header-base',
      run (c) {
        const settings = (doc: JsonObject, what: string): Json => imported(doc, what).simpledraw.measurementSettings ?? null
        const NEW = { textSize: 0.7, minDisplayValue: 0.05, omitUnitsOnMeasurements: false, rotateMeasurementTextToFit: true, omitUnitsToFit: false }
        const BASE = { textSize: 0.7, minDisplayValue: 0.1, maxContextualItemGap: 2 }
        for (const [what, doc, want] of [
          ['no file residue', ofpWith({}), NEW],
          ['a file residue with no header entries', ofpWith({ order: {} }), BASE],
          ['a file residue setting the minimum only', ofpWith({ set: { '/measurementSettings/minDisplayValue': 0.05 } }), { ...BASE, minDisplayValue: 0.05 }],
          ['no file residue, an element\'s residue', ofpWith({}, { labels: [{ id: 't-HbText0001', text: 'A', size: 0.2, position: [0, 0], extensions: { simpledraw: { fp: 'x' } } }] }), BASE],
          ['no file residue, an element\'s extension with no fingerprint', ofpWith({}, { labels: [{ id: 't-HbText0001', text: 'A', size: 0.2, position: [0, 0], extensions: { simpledraw: { template: '{w}' } } }] }), NEW]
        ] as [string, JsonObject, JsonObject][]) {
          check(show(settings(doc, what)) === show(want), `${what}: ${show(settings(doc, what))}`)
          c.count(1)
        }
        for (const [what, ms] of [['the base', BASE], ['a new drawing\'s', NEW], ['others', { textSize: 1, minDisplayValue: 0.2 }]] as [string, JsonObject][]) {
          const sd = { name: 'Drawing', description: '', width: 10, height: 10, units: 'm', mode: 'floorplan', formatVersion: 4, measurementSettings: ms, data: { points: [{ id: 'p-HbA0000001', type: 'point', x: 0, y: 0, draft: false }, { id: 'p-HbB0000001', type: 'point', x: 2, y: 0, draft: false }], lines: [{ id: 'l-HbWall0001', type: 'line', start: 'p-HbA0000001', end: 'p-HbB0000001', draft: false, lineType: 'externalWall', outsideWidth: 0.2 }] } }
          const back = importing(exporting(sd, what).bytes, what).simpledraw
          check(show(back.measurementSettings) === show(ms), `${what}, back: ${show(back.measurementSettings)}`)
          // Empty, and with every other header key as a new drawing saves it (mapping section 2),
          // so that at the base there is nothing else to carry a residue.
          const plainHeader = { ...sd, versionDescription: '', precisionZoomDifference: 1.75, data: {}, gridOpacity: 1, pointSize: 0.04, drawingVR: {}, drawingStyle3d: {}, drawingOrigin: { anchor: 'top-left', offsetX: 0, offsetY: 0, yDirection: 'down' }, legacyText: false, exportSettings: { sizeMode: 'scaleDpi', pixelWidth: 2000, dpi: 300, hairlinePx: 2, hairlineMm: 0.35, showGrid: false, showPoints: false, transparent: false, includeCredit: true, blueprint: false } }
          const out = exporting(plainHeader, `${what}, empty`)
          const empty = importing(out.bytes, `${what}, empty`).simpledraw
          check(show(empty.measurementSettings) === show(ms), `${what}, empty, back: ${show(empty.measurementSettings)}`)
          if (what === 'the base') check(isJsonObject(out.ofp.extensions), `${what}, empty: no file residue to read it by`)
          c.count(1)
        }
      }
    },
    {
      id: 'file-level/import/header-entries',
      run () {
        // Header entries apply to the residue's base, which a file with a file residue starts from.
        const plain = imported(ofpWith({ order: {} }), 'no entries').simpledraw
        const fpOf = (k: string, doc: JsonObject): string => guardFingerprint(k, doc)
        const base = ofpWith({})
        const doc = ofpWith({
          set: {
            '/mode': 'basic',
            '/data/saved': true,
            '/data/curves': [],
            '/data/points': [{ id: 'p-1', type: 'point', x: 0, y: 0 }],
            '/data/lines/0': {},
            '/name': 'unguarded',
            '/units': 'cm',
            '/width': 6000,
            '/height': 8,
            '/measurementSettings/textSize': 1,
            '': {}
          },
          unset: ['/data', '/legacyText', '/description', ''],
          guard: { '/units': 'not the fingerprint', '/width': fpOf('width', base), '/height': fpOf('height', base), '/description': fpOf('description', base) }
        })
        const { simpledraw: got, notes } = imported(doc, 'header entries')
        const want = clone(plain)
        want.mode = 'basic'
        ;(want.data as JsonObject).saved = true
        ;(want.data as JsonObject).curves = []
        want.height = 8
        ;(want.measurementSettings as JsonObject).textSize = 1
        delete want.legacyText
        delete want.description
        check(jsonEqual(got, want), `got ${show(got)}`)
        const ignored = notes.ignored.map(i => `${i.part} ${i.pointer}`).sort()
        check(show(ignored) === show(['set ', 'set /data/lines/0', 'set /data/points', 'set /name', 'set /width', 'unset ', 'unset /data'].sort()), `ignored ${show(ignored)}`)
        check(show(notes.staleGuarded) === show(['/units']), `stale guards ${show(notes.staleGuarded)}`)
        // A part of the wrong shape is ignored on its own; the others still apply.
        const bad = imported(ofpWith({ set: [], unset: '/mode', guard: 3, elements: {}, order: [] , extra: 1 }), 'malformed parts')
        check(show(bad.notes.ignoredParts.map(p => p.part)) === show(['set', 'unset', 'guard', 'elements', 'order', 'extra']), `ignored parts ${show(bad.notes.ignoredParts)}`)
        check(jsonEqual(bad.simpledraw, plain), 'a malformed part changed the file')
        // The canvas guard reads the view the canvas is taken from: another tool making
        // a 4 by 2 m view the default changes the canvas, so the height entry written
        // against the canvas view is stale, and the canvas is that view's.
        const heightEntry = { set: { '/height': 8 }, guard: { '/height': fpOf('height', base) } }
        const kept = imported(ofpWith(heightEntry), 'a height entry, canvas view the default')
        check(kept.simpledraw.height === 8 && kept.notes.staleGuarded.length === 0, `canvas view the default: height ${show(kept.simpledraw.height)}, stale ${show(kept.notes.staleGuarded)}`)
        const moved = imported(ofpWith(heightEntry, {
          views: [{ id: CANVAS_VIEW_ID, bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }, { id: 'v-2', bounds: [[0, 0], [4, 0], [4, 2], [0, 2]] }],
          defaultView: 'v-2'
        }), 'a height entry, another view the default')
        check(moved.simpledraw.width === 4 && moved.simpledraw.height === 2 && show(moved.notes.staleGuarded) === show(['/height']),
          `another view the default: ${show([moved.simpledraw.width, moved.simpledraw.height])}, stale ${show(moved.notes.staleGuarded)}`)
      }
    },
    {
      id: 'file-level/import/elements',
      run () {
        const doc = ofpWith({
          elements: [
            { id: 'p-a', type: 'point', x: 1, y: 1 },
            { id: 'q-b', type: 'point', x: 1, y: 1 },
            { id: 'p-a', type: 'point', x: 2, y: 2 },
            7,
            { id: 'i-a', type: 'chair', x: 0, y: 0 },
            { id: 'p-c', type: 'point', x: 3, y: 3 },
            { id: 'l-ok', type: 'line', start: 'p-a', end: 'p-c' },
            { id: 'l-bad', type: 'line', start: 'p-a', end: 'p-gone' },
            { id: 'li-on-bad', type: 'lineItem', itemType: 'door', line: 'l-bad' },
            { id: 'li-on-ok', type: 'lineItem', itemType: 'door', line: 'l-ok' },
            { id: 't-a', type: 'text', x: 0, y: 0, fontSize: 0.1, attachment: { target: 'i-none', kind: 'centerOffset', params: { x: 0, y: 0 }, deps: ['i-none'] } }
          ],
          order: { points: ['p-c', 'p-missing', 'p-a', 'p-c'], items: 'not a list', walls: ['x'] }
        })
        const { simpledraw: got, notes } = imported(doc, 'elements')
        const data = got.data as JsonObject
        check(show((data.points as JsonObject[]).map(p => p.id)) === show(['p-c', 'p-a']), `points ${show(data.points)}`)
        check(show((data.lines as JsonObject[]).map(p => p.id)) === show(['l-ok']), `lines ${show(data.lines)}`)
        check(show((data.lineItems as JsonObject[]).map(p => p.id)) === show(['li-on-ok']), `doors ${show(data.lineItems)}`)
        check(jsonEqual(data.texts, [{ id: 't-a', type: 'text', x: 0, y: 0, fontSize: 0.1 }]), `texts ${show(data.texts)}`)
        check(show(notes.attachmentsRemoved) === show(['t-a']), `attachments removed ${show(notes.attachmentsRemoved)}`)
        check(show(notes.dropped.map(d => d.index)) === show([1, 2, 3, 4, 7, 8]), `dropped ${show(notes.dropped)}`)
        check(show(notes.ignored.map(i => `${i.pointer}: ${i.reason}`)) === show([
          'points: it lists p-missing, which points does not hold', 'points: it lists p-c more than once',
          'items: it is not a list of ids', 'walls: it is not an element array'
        ]), `ignored ${show(notes.ignored)}`)
        // An entry the import drops is noted once: its place in `order` is not noted
        // again, whether its array is left empty or not. An id never there still is.
        const line = (id: string, start: string, end: string): JsonObject => ({ id, type: 'line', start, end })
        const gone = imported(ofpWith({ elements: [line('l-1', 'p-a', 'p-gone')], order: { lines: ['l-1'] } }), 'an ordered line dropped, no lines left')
        check(show(gone.notes.dropped.map(d => d.id)) === show(['l-1']) && gone.notes.ignored.length === 0, `no lines left: dropped ${show(gone.notes.dropped)}, ignored ${show(gone.notes.ignored)}`)
        const left = imported(ofpWith({
          elements: [{ id: 'p-a', type: 'point', x: 0, y: 0 }, { id: 'p-b', type: 'point', x: 1, y: 0 }, line('l-ok', 'p-a', 'p-b'), line('l-1', 'p-a', 'p-gone')],
          order: { lines: ['l-1', 'l-ok', 'l-none'] }
        }), 'an ordered line dropped, another left')
        check(show(left.notes.dropped.map(d => d.id)) === show(['l-1']), `another left: dropped ${show(left.notes.dropped)}`)
        check(show(left.notes.ignored.map(i => i.reason)) === show(['it lists l-none, which lines does not hold']), `another left: ignored ${show(left.notes.ignored)}`)
        // An empty list for an array the file does not have is noted too.
        const empty = imported(ofpWith({ elements: [], order: { lines: [] } }), 'an empty list for a missing array')
        check(show(empty.notes.ignored.map(i => i.reason)) === show(['the file has no lines']), `an empty list: ignored ${show(empty.notes.ignored)}`)
      }
    },
    {
      // What the load would drop or repair in `elements` is dropped or repaired
      // on the way in, so SimpleDraw loads what the import wrote.
      id: 'file-level/import/elements-load',
      run (c) {
        const p = (id: string, x = 0, extra: JsonObject = {}): JsonObject => ({ id, type: 'point', x, y: 0, ...extra })
        const cases: [string, Json[], { points?: string[], lines?: string[], curves?: string[], lineItems?: string[] }, number[], number[]][] = [
          ['a curve with a repeated knot', [p('p-a'), p('p-b', 1), { id: 'c-1', type: 'curve', points: ['p-a', 'p-a', 'p-b'] }], { points: ['p-a', 'p-b'], curves: ['c-1'] }, [], [2]],
          ['a curve with one knot', [p('p-a'), { id: 'c-1', type: 'curve', points: ['p-a'] }], {}, [0, 1], []],
          ['a line whose start point is deleted', [p('p-a', 0, { delete: true }), p('p-b', 1), { id: 'l-1', type: 'line', start: 'p-a', end: 'p-b' }], { points: ['p-a'] }, [1, 2], []],
          ['a door on a draft line', [p('p-a'), p('p-b', 1), { id: 'l-1', type: 'line', start: 'p-a', end: 'p-b', draft: true }, { id: 'li-1', type: 'lineItem', itemType: 'door', line: 'l-1' }],
            { points: ['p-a', 'p-b'], lines: ['l-1'] }, [3], []],
          // The load keeps the draft point for the line, then drops the line for its
          // deleted end; the curve still holds the point. Dropping the line here must
          // not leave the point a draft the next load removes.
          ['a draft point on a line that loses its other end, and on a curve',
            [p('p-a', 0, { draft: true }), p('p-b', 1), p('p-c', 2), p('p-gone', 3, { delete: true }),
              { id: 'l-1', type: 'line', start: 'p-a', end: 'p-gone' }, { id: 'c-1', type: 'curve', points: ['p-a', 'p-b', 'p-c'] }],
            { points: ['p-a', 'p-b', 'p-c', 'p-gone'], curves: ['c-1'] }, [4], [0]],
          // The same draft point with the line intact: the app keeps it on every load,
          // so it is written as it was.
          ['a draft point on a committed line, and on a curve',
            [p('p-a', 0, { draft: true }), p('p-b', 1), p('p-c', 2), { id: 'l-1', type: 'line', start: 'p-a', end: 'p-b' }, { id: 'c-1', type: 'curve', points: ['p-a', 'p-b', 'p-c'] }],
            { points: ['p-a', 'p-b', 'p-c'], lines: ['l-1'], curves: ['c-1'] }, [], []],
          // A draft point nothing keeps stays a draft, for the app to remove.
          ['a draft point on no line', [p('p-a', 0, { draft: true }), p('p-b', 1)], { points: ['p-a', 'p-b'] }, [], []],
          // A line whose other end is not in the file at all: the app still keeps the
          // draft point for it before dropping it, so the curve keeps its knot.
          ['a draft point on a line whose other end is not there, and on a curve',
            [p('p-a', 0, { draft: true }), p('p-b', 1), p('p-c', 2),
              { id: 'l-1', type: 'line', start: 'p-a', end: 'p-missing' }, { id: 'c-1', type: 'curve', points: ['p-a', 'p-b', 'p-c'] }],
            { points: ['p-a', 'p-b', 'p-c'], curves: ['c-1'] }, [3], [0]],
          // The same with a two-knot curve, which losing the knot would drop whole.
          ['a draft point on a line whose other end is not there, and on a two-knot curve',
            [p('p-a', 0, { draft: true }), p('p-b', 1),
              { id: 'l-1', type: 'line', start: 'p-a', end: 'p-missing' }, { id: 'c-1', type: 'curve', points: ['p-a', 'p-b'] }],
            { points: ['p-a', 'p-b'], curves: ['c-1'] }, [2], [0]],
          // The app frees a point that only the dropped line used.
          ['a point only a line whose other end is not there uses',
            [p('p-a'), p('p-b', 1), { id: 'l-1', type: 'line', start: 'p-a', end: 'p-missing' }, { id: 'l-2', type: 'line', start: 'p-b', end: 'p-b' }],
            { points: ['p-b'], lines: ['l-2'] }, [0, 2], []]
        ]
        for (const [what, elements, want, dropped, repaired] of cases) {
          const { simpledraw: got, notes } = imported(ofpWith({ elements }), what)
          const data = got.data as JsonObject
          for (const list of ['points', 'lines', 'curves', 'lineItems']) {
            const ids = Array.isArray(data[list]) ? (data[list] as JsonObject[]).map(e => e.id) : undefined
            check(show(ids) === show((want as Record<string, string[] | undefined>)[list]), `${what}: ${list} ${show(ids)}`)
          }
          check(show(notes.dropped.map(d => d.index)) === show(dropped), `${what}: dropped ${show(notes.dropped)}`)
          check(show(notes.repaired.map(d => d.index)) === show(repaired), `${what}: repaired ${show(notes.repaired)}`)
          // What the app shows from the file written is what it would show from the
          // entries as written.
          const asWritten = clone(got)
          const asWrittenData: JsonObject = {}
          for (const el of elements as JsonObject[]) {
            const list = ARRAY_OF_TYPE[el.type as string]
            asWrittenData[list] = [...(Array.isArray(asWrittenData[list]) ? asWrittenData[list] : []), el]
          }
          asWritten.data = asWrittenData
          const shown = (f: JsonObject): Json => {
            const d = loadView(f).view.data as JsonObject
            return Object.fromEntries(Object.entries(d).filter(([, v]) => !Array.isArray(v) || v.length > 0))
          }
          check(jsonEqual(shown(got), shown(asWritten)), `${what}: SimpleDraw shows ${show(shown(got))} from the file written, but ${show(shown(asWritten))} from the entries as written`)
          c.count(1)
        }
        // A text attached to an item the app does not keep, a draft or a deleted one,
        // loses its attachment, as the app does; the import does not stop for it.
        const bed = (id: string, extra: JsonObject = {}): JsonObject => ({ id, type: 'item', itemType: 'bed', x: 1, y: 1, ...extra })
        const text = (attachment: JsonObject): JsonObject => ({ id: 't-1', type: 'text', x: 0, y: 0, fontSize: 1, text: 'a', attachment })
        const attached: [string, Json[], string[]][] = [
          ['a text attached to a draft item', [bed('i-1', { draft: true }), text({ target: 'i-1', params: { x: 0, y: 0 } })], ['t-1']],
          ['a text attached to a deleted item', [bed('i-1', { delete: true }), text({ target: 'i-1', params: { x: 0, y: 0 } })], ['t-1']],
          ['a text depending on a draft item', [bed('i-1'), bed('i-2', { draft: true }), text({ target: 'i-1', deps: ['i-2'], params: { x: 0, y: 0 } })], ['t-1']],
          ['a text attached to a live item', [bed('i-1'), text({ target: 'i-1', params: { x: 0, y: 0 } })], []]
        ]
        for (const [what, elements, removed] of attached) {
          const { simpledraw: got, notes } = imported(ofpWith({ elements }), what)
          check(show(notes.attachmentsRemoved) === show(removed), `${what}: attachments removed ${show(notes.attachmentsRemoved)}`)
          const texts = (got.data as JsonObject).texts as JsonObject[]
          check(show(texts.map(t => Object.hasOwn(t, 'attachment'))) === show([removed.length === 0]), `${what}: texts ${show(texts)}`)
          c.count(1)
        }
        const curve = imported(ofpWith({ elements: cases[0][1] }), 'the repeated knot').simpledraw
        check(show(((curve.data as JsonObject).curves as JsonObject[])[0].points) === show(['p-a', 'p-b']), 'the curve was not written as the load repairs it')
        // Coordinates near the largest number: kept where the move leaves them
        // finite, dropped where it would not.
        const off = (bounds: Json, x: number): ReturnType<typeof importing> =>
          imported(ofpWith({ elements: [p('p-a', x)] }, { views: [{ id: CANVAS_VIEW_ID, bounds }] }), `a point at ${x}`)
        const huge = off([[0, 0], [10, 0], [10, 10], [0, 10]], 1e305)
        check(show(((huge.simpledraw.data as JsonObject).points as JsonObject[]).map(q => q.x)) === show([1e305 - 5]), `a point at 1e305: ${show(huge.simpledraw.data)}`)
        const wide = off([[0, 0], [1e308, 0], [1e308, 1e308], [0, 1e308]], 1)
        check(((wide.simpledraw.data as JsonObject).points as JsonObject[]).length === 1, `bounds of 1e308: ${show(wide.notes.dropped)}`)
        const beyond = off([[-1.7e308, 0], [-1e308, 0], [-1e308, 10], [-1.7e308, 10]], 1.7e308)
        check(show(beyond.notes.dropped.map(d => d.reason)) === show(['moving it onto the canvas takes it beyond the largest number']), `a point the move overflows: ${show(beyond.notes.dropped)}`)
        // A box whose corners sum beyond the largest number still has a centre.
        const far = off([[1e308, 0], [1.7e308, 0], [1.7e308, 10], [1e308, 10]], 1.2e308)
        check(show(far.notes.canvas.move) === show([-1.35e308, -5]), `a box from 1e308 to 1.7e308: moved by ${show(far.notes.canvas.move)}`)
        check(show(((far.simpledraw.data as JsonObject).points as JsonObject[] | undefined)?.map(q => q.x)) === show([1.2e308 - 1.35e308]), `a point at 1.2e308 in that box: ${show(far.simpledraw.data)}, dropped ${show(far.notes.dropped)}`)
        // The drafts and deleted entries the load check lets the app remove are the
        // input's own, not whatever placement wrote: a kept entry made a draft or
        // deleted on the way is not among them.
        const entries: Json[] = [p('p-a'), p('p-b', 1, { draft: true }), p('p-c', 2, { delete: true })]
        const placedEls = [p('p-a', 0, { delete: true }), p('p-b', 1, { draft: true }), p('p-c', 2)]
        const candidate: JsonObject = { name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points: placedEls } }
        const removed = removedAsWritten(candidate, placedEls.map((el, index) => ({ index, list: 'points' as const, el })), entries)
        check(show([...removed].sort()) === show(['p-b', 'p-c']), `the input's own drafts and deleted entries: ${show([...removed])}`)
        // `rebuild` hands the load check that same set, whatever it then does to the
        // file: here it un-drafts p-a, which the app keeps for a line the file then loses.
        const rebuilt = rebuild(readOfp(ofpWith({ elements: [
          p('p-a', 0, { draft: true }), p('p-b', 1), p('p-c', 2, { delete: true }), p('p-d', 3, { draft: true }),
          { id: 'l-1', type: 'line', start: 'p-a', end: 'p-gone' }, { id: 'c-1', type: 'curve', points: ['p-a', 'p-b'] }
        ] })))
        check(show([...rebuilt.asWritten].sort()) === show(['p-c', 'p-d']), `what rebuild exempts: ${show([...rebuilt.asWritten])}`)
        check(show(((rebuilt.file.data as JsonObject).points as JsonObject[]).map(q => q.draft ?? 'none')) === show([false, 'none', 'none', true]), `the settled points ${show((rebuilt.file.data as JsonObject).points)}`)
      }
    },
    {
      // OFP content SimpleDraw has no place for, and guards the import cannot use,
      // are noted, each by its pointer, and the rest of the file still applies.
      id: 'file-level/import/not-carried',
      run (c) {
        const doc = ofpWith({
          set: { '/mode': 'basic' },
          guard: { '/nope': 'x', '/mode': 'x', '/name': 5 }
        }, {
          metadata: { name: 'Drawing', description: 3, generator: { tool: 'a tool' }, northAngle: 10 },
          displayUnits: 'furlong',
          views: [
            { id: 'v-1', name: 'Another' },
            { id: CANVAS_VIEW_ID, name: 'Canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]], origin: [0, 0] },
            { id: CANVAS_VIEW_ID, bounds: [[0, 0], [1, 0], [1, 1], [0, 1]] }
          ],
          // The default view is not the first view, but it is the canvas view the
          // canvas is taken from: carried.
          defaultView: CANVAS_VIEW_ID,
          walls: {},
          another: [1]
        })
        ;(doc.extensions as JsonObject).acme = { x: 1 }
        const { simpledraw: got, notes } = imported(doc, 'content not carried')
        check(show(notes.notCarried.map(n => `${n.pointer}: ${n.reason}`)) === show([
          '/metadata/description: it is not a string',
          '/metadata/generator: the import does not carry it',
          '/metadata/northAngle: the import does not carry it',
          '/displayUnits: SimpleDraw has no such display unit',
          '/views/0: SimpleDraw has one view, its canvas',
          '/views/1/name: the canvas has no place for it',
          '/views/1/origin: the canvas has no place for it',
          '/views/2: SimpleDraw has one view, its canvas',
          '/walls: it is not a list',
          '/another: OFP does not define it',
          '/extensions/acme: another tool\'s extension'
        ]), `not carried ${show(notes.notCarried)}`)
        check(show(notes.ignored.map(i => `${i.part} ${i.pointer}: ${i.reason}`)) === show([
          'guard /name: the guard is not a string',
          'guard /nope: no header entry has this pointer',
          'guard /mode: the rebuild does not take this key from core, so nothing guards it'
        ]), `ignored ${show(notes.ignored)}`)
        check(got.mode === 'basic' && got.name === 'Drawing' && got.units === 'm', `the rest did not apply: ${show(got)}`)
        // Metadata and views of the wrong shape: the default view then names no view.
        const shapes = imported(ofpWith({}, { metadata: 'Drawing', views: {} }), 'metadata and views of the wrong shape')
        check(show(shapes.notes.notCarried.map(n => `${n.pointer}: ${n.reason}`)) === show(['/metadata: it is not an object', '/views: it is not a list', '/defaultView: it names no view the file has']), `not carried ${show(shapes.notes.notCarried)}`)
        // A file residue that is not an object is no file residue.
        const listed = ofpWith({})
        listed.extensions = { simpledraw: [] }
        const none = imported(listed, 'a file residue that is a list')
        check(show(none.notes.notCarried.map(n => n.pointer)) === show(['/extensions/simpledraw']), `not carried ${show(none.notes.notCarried)}`)
        // SimpleDraw's own file carries all of it.
        const own = exporting(c.readText(samplePaths(s.root).get('34')!), 'sample 34')
        const ownNotes = importing(own.bytes, 'sample 34').notes
        check(ownNotes.notCarried.length === 0, 'sample 34\'s own file noted content not carried')
        // Content a test expects not to be carried must have been noted.
        const expected = notesProblems(ownNotes, { notCarried: ['/views/0'] })
        check(show(expected) === show(['expected ["/views/0"] not to be carried']), `expecting /views/0 not to be carried: ${show(expected)}`)
      }
    },
    {
      // A header entry may give the file any format version: SimpleDraw loads every
      // one, reading one that is not a non-negative integer as 0.
      id: 'file-level/import/format-version',
      run (c) {
        for (const v of [5, -1, -1e15, 3.5, 'abc', null]) {
          const started = Date.now()
          const { simpledraw: got, notes } = imported(ofpWith({ set: { '/formatVersion': v } }), `set /formatVersion ${show(v)}`)
          check(jsonEqual(got.formatVersion, v), `set /formatVersion ${show(v)} gave ${show(got.formatVersion)}`)
          check(notes.ignored.length === 0, `set /formatVersion ${show(v)}: ignored ${show(notes.ignored)}`)
          check(Date.now() - started < 1000, `set /formatVersion ${show(v)} took ${Date.now() - started} ms`)
          c.count(1)
        }
        for (const v of [0, 3]) {
          const { simpledraw: got, notes } = imported(ofpWith({ set: { '/formatVersion': v } }), `set /formatVersion ${v}`)
          check(got.formatVersion === v && notes.ignored.length === 0, `set /formatVersion ${v}: ${show(got.formatVersion)}, ignored ${show(notes.ignored)}`)
        }
      }
    },
    {
      id: 'file-level/import/canvas',
      run () {
        const withBounds = (bounds: Json, elements: Json[] = []): ReturnType<typeof importing> =>
          imported(ofpWith(elements.length > 0 ? { elements } : {}, { views: [{ id: CANVAS_VIEW_ID, bounds }] }), show(bounds))
        const box = withBounds([[-4, -3], [4, -3], [4, 3], [-4, 3]])
        check(box.simpledraw.width === 8 && box.simpledraw.height === 6 && notesProblems(box.notes).length === 0, `8 by 6: ${show(box.notes)}`)
        const off = withBounds([[0, 0], [10, 0], [10, 4], [0, 4]], [{ id: 'p-a', type: 'point', x: 1.00001, y: 1 }])
        check(show(off.notes.canvas.move) === show([-5, -2]), `moved by ${show(off.notes.canvas.move)}`)
        check(jsonEqual((off.simpledraw.data as JsonObject).points, [{ id: 'p-a', type: 'point', x: -4, y: -1 }]), `the point after the move: ${show(off.simpledraw.data)}`)
        const near = withBounds([[-5.00005, -5], [4.99995, -5], [4.99995, 5], [-5.00005, 5]], [{ id: 'p-a', type: 'point', x: 1.00001, y: 1 }])
        check(show(near.notes.canvas.move) === show([0, 0]) && jsonEqual((near.simpledraw.data as JsonObject).points, [{ id: 'p-a', type: 'point', x: 1.00001, y: 1 }]), `a centre within 0.00005: ${show(near.notes.canvas)}`)
        const turned = withBounds([[0, -5], [5, 0], [0, 5], [-5, 0]])
        check(turned.notes.canvas.notABox && turned.simpledraw.width === 10, `a turned ring: ${show(turned.notes.canvas)}`)
        const huge = withBounds([[-3000, -1], [3000, -1], [3000, 1], [-3000, 1]])
        check(huge.notes.canvas.clamped && huge.simpledraw.width === 5000 && huge.simpledraw.height === 2, `6000 wide: ${show(huge.notes.canvas)}`)
        for (const unusable of [[[-1, 0], [1, 0], [1, 0], [-1, 0]], 'none', [[0, 0], [1, 1]]]) {
          const u = withBounds(unusable)
          check(!u.notes.canvas.fromView && u.simpledraw.width === 10 && u.simpledraw.height === 10, `${show(unusable)}: ${show(u.notes.canvas)}`)
        }
      }
    },
    {
      id: 'import/residue-validation',
      run () {
        const rebuilt = {
          'p-a': { id: 'p-a', type: 'point', x: 0, y: 0 },
          'p-j': { id: 'p-j', type: 'point', x: 1, y: 0 },
          'p-b': { id: 'p-b', type: 'point', x: 2, y: 0 }
        }
        const owners = new Map([['p-a', new Set(['w-1'])], ['p-j', new Set(['w-1', 'w-2'])], ['p-b', new Set(['w-3'])]])
        const carrier = (id: string, set: JsonObject): Carrier => ({ id, residue: { fp: '0000000000000000', set }, matched: true })
        const r = applyCarriers(rebuilt, [
          carrier('w-1', { '/p-a/selected': true, '/p-j/selected': true }),
          carrier('w-2', { '/p-j/selected': true }),
          carrier('w-4', { '/p-a/name': 'taken' }),
          carrier('w-5', { '/t-x': { id: 't-x', type: 'text', x: 0, y: 0 } }),
          carrier('w-6', { '/x-1': { id: 'x-1', type: 'point', x: 0, y: 0 } }),
          carrier('w-7', { '/p-new': { id: 'p-new', type: 'point', x: 5, y: 5 } }),
          carrier('w-8', { '/p-new/name': 'taken too' }),
          carrier('w-3', { '/p-b/id': 'p-c' }),
          carrier('w-9', { '/i-1': { id: 'i-1', type: 'sofa' } })
        ], placementValidator(owners))
        check(show([...r.applied]) === show(['w-1', 'w-2', 'w-7']), `applied ${show([...r.applied])}`)
        check(show(r.failed.map(f => f.carrier)) === show(['w-4', 'w-5', 'w-6', 'w-3', 'w-9']), `failed ${show(r.failed)}`)
        // A write into an element another carrier set whole is a conflict, found before validation.
        check(show(r.conflicts.map(f => f.other)) === show(['w-8']), `conflicts ${show(r.conflicts)}`)
        check(r.elements['p-b'].id === 'p-b' && !Object.hasOwn(r.elements, 't-x') && !Object.hasOwn(r.elements, 'x-1'), 'a refused carrier left a change')
      }
    },
    {
      id: 'import/load-check',
      run (c) {
        const bad: [string, JsonObject][] = [
          ['width 0', header({ width: 0 })],
          ['a line missing a point', header({ data: { points: [point('p-1', 0, 0)], lines: [{ id: 'l-1', type: 'line', start: 'p-1', end: 'p-2' }] } })],
          ['a curve of one point', header({ data: { points: [point('p-1', 0, 0)], curves: [{ id: 'c-1', type: 'curve', points: ['p-1', 'p-9'] }] } })],
          ['a repeated knot', header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], curves: [{ id: 'c-1', type: 'curve', points: ['p-1', 'p-1', 'p-2'] }] } })],
          ['an attachment to nothing', header({ data: { texts: [{ id: 't-1', type: 'text', x: 0, y: 0, fontSize: 0.1, attachment: { target: 'i-1', deps: ['i-1'] } }] } })]
        ]
        for (const [what, f] of bad) {
          check(loadCheckProblems(f).length > 0, `${what}: the load check found nothing`)
          c.count(1)
        }
        const ok = header({ data: { points: [point('p-1', 0, 0, { draft: true })], items: [{ id: 'i-1', type: 'item', x: 0, y: 0, itemAttributes: { colors3d: { body: 'nonsense' } } }] } })
        check(loadCheckProblems(ok, new Set(['p-1'])).length === 0, `the input's own draft and a value the load clamps: ${show(loadCheckProblems(ok, new Set(['p-1'])))}`)
        // A draft the input did not have as one, removed by the load, is a loss.
        check(show(loadCheckProblems(ok)) === show(['the load would drop points[0] p-1 (draft)']), `a draft that is not the input's own: ${show(loadCheckProblems(ok))}`)
      }
    }
  ]
}

function simpledrawOf (doc: JsonObject): JsonObject {
  const ext = isJsonObject(doc.extensions) ? doc.extensions.simpledraw : undefined
  if (!isJsonObject(ext)) fail(`the file has no file residue: ${JSON.stringify(doc)}`)
  return ext
}
