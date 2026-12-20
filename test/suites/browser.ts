// The converter as a browser runs it: the SHA-256 it uses in place of Node's, the
// keys a caller reads instead of the report's wording (each refusal's kind and
// cause, each report line's key), and the public API built for a browser.

import crypto from 'node:crypto'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { ConversionRefused, simpledraw, type Report } from '../../src/index.ts'
import { toOfpWithReport } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { DECLARATIONS, type Declaration } from '../../src/simpledraw/report/declarations.ts'
import { sha256Base64url, sha256Bytes, sha256Hex } from '../../src/util/sha256.ts'
import type { Json, JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)

const STAGE2 = 'test/fixtures/stage2'

// The stage 2 OFP files, by their two-digit number.
function stage2Paths (c: CaseContext): Map<string, string> {
  const out = new Map<string, string>()
  const listing = JSON.parse(c.readText(`${STAGE2}/manifest.json`)) as { files?: Record<string, string> } | Record<string, string>
  const names = Object.keys('files' in listing && typeof listing.files === 'object' ? listing.files : listing)
  for (const f of names.sort()) {
    const m = /^(\d\d)-.*\.ofp\.json$/.exec(f)
    if (m) out.set(m[1], `${STAGE2}/${f}`)
  }
  if (out.size === 0) fail(`${STAGE2}/manifest.json names no stage 2 file`)
  return out
}

// A drawing with nothing but a header, as the app writes one.
const header = (extra: JsonObject = {}): JsonObject => ({
  name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', data: {}, formatVersion: 4, ...extra
})
const point = (id: string, x: number, y: number, extra: JsonObject = {}): JsonObject => ({ id, type: 'point', x, y, draft: false, ...extra })

const ofpFile = (extra: JsonObject): JsonObject => ({
  openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }], defaultView: 'simpledraw.canvas', ...extra
})

// Every section's keys, and its fileLevel flags where it has them, against its lines.
function keyProblems (what: string, r: Report): string[] {
  const out: string[] = []
  for (const s of r.sections) {
    if (!Array.isArray(s.keys)) { out.push(`${what}: "${s.title}" has no keys`); continue }
    if (s.keys.length !== s.lines.length) out.push(`${what}: "${s.title}" has ${s.keys.length} keys for ${s.lines.length} lines`)
    s.keys.forEach((k, i) => { if (typeof k !== 'string' || k === '') out.push(`${what}: "${s.title}" line ${i} has the key ${show(k)}`) })
    if (r.direction === 'export') {
      if (!Array.isArray(s.fileLevel)) out.push(`${what}: "${s.title}" has no fileLevel flags`)
      else if (s.fileLevel.length !== s.lines.length || s.fileLevel.some(f => typeof f !== 'boolean')) out.push(`${what}: "${s.title}" has fileLevel ${show(s.fileLevel)} for ${s.lines.length} lines`)
    }
  }
  return out
}

// A small seeded generator, so the random inputs are the same on every run.
function seeded (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A random string mixing ASCII, other BMP characters, characters outside the BMP
// (surrogate pairs) and lone surrogates of both halves.
function randomString (next: () => number): string {
  const len = Math.floor(next() * 120)
  let s = ''
  for (let i = 0; i < len; i++) {
    const r = next()
    if (r < 0.4) s += String.fromCharCode(32 + Math.floor(next() * 95))
    else if (r < 0.6) s += String.fromCharCode(0x80 + Math.floor(next() * (0xd800 - 0x80)))
    else if (r < 0.75) s += String.fromCodePoint(0x10000 + Math.floor(next() * 0xfffff))
    else if (r < 0.85) s += String.fromCharCode(0xd800 + Math.floor(next() * 0x400))
    else if (r < 0.95) s += String.fromCharCode(0xdc00 + Math.floor(next() * 0x400))
    else s += String.fromCharCode(Math.floor(next() * 32))
  }
  return s
}

// FIPS 180-4's examples (as published with the standard), and the million a's.
const FIPS: [string, string][] = [
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['a'.repeat(1000000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0']
]

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'util/sha256-node-parity',
      run (c) {
        const problems: string[] = []
        const compare = (what: string, data: string | Uint8Array): void => {
          const hex = crypto.createHash('sha256').update(data).digest('hex')
          const b64 = crypto.createHash('sha256').update(data).digest('base64url')
          const ours = sha256Hex(data)
          if (ours !== hex) problems.push(`${what}: hex ${ours}, node:crypto ${hex}`)
          const ours64 = sha256Base64url(data)
          if (ours64 !== b64) problems.push(`${what}: base64url ${ours64}, node:crypto ${b64}`)
          if (Buffer.from(sha256Bytes(data)).toString('hex') !== hex) problems.push(`${what}: bytes differ`)
          c.count(1)
        }
        for (const [msg, want] of FIPS) {
          if (sha256Hex(msg) !== want) problems.push(`FIPS ${msg.slice(0, 12)}… (${msg.length}): ${sha256Hex(msg)}`)
          compare(`FIPS (${msg.length})`, msg)
        }
        const next = seeded(0x5eed)
        for (let n = 0; n <= 200; n++) {
          const bytes = new Uint8Array(n)
          for (let i = 0; i < n; i++) bytes[i] = Math.floor(next() * 256)
          compare(`${n} bytes`, bytes)
          compare(`${n} ASCII characters`, 'x'.repeat(n))
        }
        for (let i = 0; i < 5000; i++) compare(`random string ${i}`, randomString(next))
        if (problems.length) fail(`${problems.length} differences: ${problems.slice(0, 10).join(' | ')}`)
      }
    },
    {
      // Every refusal says which it is, for a caller that must not match on wording:
      // an export's kind and cause on the error, an import's kind on its result, and
      // each refused report's one line keyed `refused/<kind>`.
      id: 'api/refusal-kinds',
      run (c) {
        const problems: string[] = []
        const n = { input: 'in.json', output: 'in.ofp.json' }
        const exportCase = (what: string, f: () => unknown, kind: string, cause: string | undefined): void => {
          try {
            f()
            problems.push(`${what}: converted`)
          } catch (e) {
            if (!(e instanceof ConversionRefused)) throw e
            if (e.kind !== kind || e.cause !== cause) problems.push(`${what}: kind ${show(e.kind)}, cause ${show(e.cause)}; want ${kind}, ${show(cause)}`)
            const keys = e.report.sections.map(s => s.keys)
            if (show(keys) !== show([[`refused/${kind}`]])) problems.push(`${what}: the report's keys are ${show(keys)}`)
            problems.push(...keyProblems(what, e.report))
          }
          c.count(1)
        }
        const viaApi = (input: string | Json) => () => simpledraw.toOfp(input)
        exportCase('a width that is not a number', viaApi(header({ width: '100abc' })), 'refused', 'load')
        exportCase('50,001 points', viaApi(header({ data: { points: Array.from({ length: 50_001 }, (_, i) => point(`p-${i}`, i, 0)) } })), 'refused', 'size')
        exportCase('two points p-a', viaApi(header({ data: { points: [point('p-a', 0, 0), point('p-a', 1, 1)] } })), 'refused', 'ids')
        exportCase('a point typed as a line', viaApi(header({ data: { points: [point('p-a', 0, 0, { type: 'line' })] } })), 'refused', 'types')
        exportCase('a canvas too small to write', viaApi(header({ width: 5e-324 })), 'refused', 'values')
        exportCase('a plain line', viaApi(header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', lineType: 'line' }] } })), 'refused', 'not-converted')
        exportCase('a file written that does not read back', () => toOfpWithReport(header(), { names: n, fault: doc => { (doc.metadata as JsonObject).name = 'Changed' } }), 'write-check', undefined)
        const rogue: Declaration = { id: 'rogue', kinds: [], declare: e => (e.where === 'header' ? { kind: 'nonsense' } : undefined) }
        exportCase('a kind the report does not have', () => toOfpWithReport(header({ mode: 'basic' }), { names: n, declarations: [...DECLARATIONS, rogue] }), 'report', undefined)

        const importCase = (what: string, r: { ok: true } | { ok: false, kind: string, report: Report }, kind: string): void => {
          if (r.ok) { problems.push(`${what}: converted`); return }
          if (r.kind !== kind) problems.push(`${what}: kind ${show(r.kind)}, want ${kind}`)
          const keys = r.report.sections.map(s => s.keys)
          if (show(keys) !== show([[`refused/${kind}`]])) problems.push(`${what}: the report's keys are ${show(keys)}`)
          c.count(1)
        }
        const viaFromOfp = (input: string): ReturnType<typeof simpledraw.fromOfp> => simpledraw.fromOfp(input)
        importCase('not JSON', viaFromOfp('abc'), 'not-json')
        importCase('an array', viaFromOfp('[1]'), 'not-an-object')
        importCase('no version', viaFromOfp('{}'), 'no-version')
        importCase('values 300 deep', viaFromOfp(`{"openfloorplan":"0.0.1","metadata":${'['.repeat(300)}${']'.repeat(300)}}`), 'value')
        importCase('50,001 elements', viaFromOfp(JSON.stringify({ openfloorplan: '0.0.1', walls: Array.from({ length: 50_001 }, () => 0) })), 'too-large')
        const ring = Array.from({ length: 5_001 }, (_, i) => [Math.cos((2 * Math.PI * i) / 5_001), Math.sin((2 * Math.PI * i) / 5_001)])
        importCase('a polygon of 5,001 points', viaFromOfp(JSON.stringify({ openfloorplan: '0.0.1', views: [{ id: 'v1', bounds: ring }] })), 'too-many-points')
        const sd = simpledraw.toOfp(header()).bytes
        importCase('a file SimpleDraw would not load', importOfp(sd, { fault: file => { (file.data as JsonObject).points = [{ id: 'x', type: 'point', x: 0, y: 0 }] } }), 'converter-bug')
        importCase('a note the report has no line for', importOfp(sd, { fault: (_, notes) => { notes.notCarried.push({ pointer: '/sparkle/x', reason: '' }) } }), 'report')
        const zero = ofpFile({ walls: [{ id: 'w-1', start: [0, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 }], openings: [{ id: 'o-1', wall: 'w-1', kind: 'door', position: 0, width: 0.8 }] })
        importCase('repairs that do not settle', importOfp(zero, { repairs: { extraPass: () => true } }), 'unsettled')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Every line of every report carries its kind's key, index-aligned: each
      // sample's export (or refusal) and each stage 2 file's import. A line that
      // counts the drawing's header as well as items says so.
      id: 'api/line-keys',
      run (c) {
        const problems: string[] = []
        for (const [n, rel] of samplePaths(c.root)) {
          let report: Report
          try {
            report = simpledraw.toOfp(c.readText(rel)).report
          } catch (e) {
            if (!(e instanceof ConversionRefused)) throw e
            report = e.report
          }
          problems.push(...keyProblems(`sample ${n}`, report))
          c.count(1)
        }
        for (const [n, rel] of stage2Paths(c)) {
          problems.push(...keyProblems(`stage 2 file ${n}`, simpledraw.fromOfp(c.readFixture(rel)).report))
          c.count(1)
        }
        // Sample 15: its 3D detail line counts items and the header's colours.
        const rel = samplePaths(c.root).get('15')
        if (rel === undefined) fail('there is no sample 15')
        const kept = simpledraw.toOfp(c.readText(rel)).report.sections[1]
        const at = kept.keys?.indexOf('3D detail') ?? -1
        check(at >= 0, `sample 15 has no 3D detail line: ${show(kept.lines.map(l => l.text))}`)
        check(kept.fileLevel?.[at] === true && (kept.lines[at].ids ?? []).length > 0, `sample 15's 3D detail line ${show(kept.lines[at])} has fileLevel ${show(kept.fileLevel?.[at])}`)
        check(kept.fileLevel?.filter(f => f).length === 1, `sample 15 has fileLevel ${show(kept.fileLevel)}`)
        // A drawing whose only 3D detail is the header's: one line, no ids, not flagged.
        const floor = simpledraw.toOfp(header({ drawingStyle3d: { floorColor: '#ff0000' } })).report.sections[1]
        const f = floor.keys?.indexOf('3D detail') ?? -1
        check(f >= 0 && floor.lines[f].ids === undefined && floor.fileLevel?.[f] === false, `the floor colour alone: ${show(floor)}`)
        if (problems.length) fail(problems.join(' | '))
      }
    }
  ]
}
