// The converter as a browser runs it: the SHA-256 it uses in place of Node's, the
// keys a caller reads instead of the report's wording (each refusal's kind and
// cause, each report line's key), and the public API built for a browser.

import crypto from 'node:crypto'
import path from 'node:path'
import vm from 'node:vm'
import { build, transform } from 'esbuild'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { ConversionRefused, simpledraw, type Report } from '../../src/index.ts'
import { toOfpWithReport } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { DECLARATIONS, type Declaration } from '../../src/simpledraw/report/declarations.ts'
import { BEST_EFFORT_CHANGED_KEYS, BEST_EFFORT_JOIN, BEST_EFFORT_JOIN_DIMENSION, BEST_EFFORT_KEYS } from '../../src/simpledraw/report/kinds-best-effort.ts'
import { CATCH_ALL } from '../../src/simpledraw/report/kinds-export.ts'
import { BEST_EFFORT_SECTION, EXPORT_SECTIONS } from '../../src/simpledraw/report/format.ts'
import { simpledrawKinds } from '../../src/simpledraw/kinds.ts'
import { LANDED_SIMPLEDRAW } from '../../src/simpledraw/landed.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { landedOnly } from '../../src/simpledraw/best-effort.ts'
import { wallJoins } from '../../src/simpledraw/sections/joins.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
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

// ---- In a browser ------------------------------------------------------------------

// The public entry bundled as a browser's bundler would: ESM, for the browser
// platform. Rejects if anything (a node: import) cannot be resolved there.
async function bundleForBrowser (root: string): Promise<string> {
  let result
  try {
    result = await build({ entryPoints: [path.join(root, 'src/index.ts')], bundle: true, platform: 'browser', format: 'esm', write: false, logLevel: 'silent' })
  } catch (e) {
    fail(`the public entry does not bundle for a browser: ${(e as Error).message}`)
  }
  const file = result.outputFiles[0]
  if (file === undefined) fail('esbuild produced no output')
  return file.text
}

// The names a browser page does not have, which the evaluation context must not
// have either.
const NODE_ONLY_GLOBALS = ['process', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'global', 'setImmediate'] as const

// Evaluates an ESM bundle in a fresh vm context holding only the language's
// built-ins and TextEncoder, TextDecoder, console and structuredClone, and returns
// the context and the bundle's exports. The context is another realm, so the
// encoder's bytes are foreign to the bundle, as a frame's or a vm's would be.
async function inBrowserLikeContext (esm: string): Promise<{ context: vm.Context, exports: Record<string, unknown> }> {
  // vm has no ESM loader without a flag, so the bundle's export statement is turned
  // into a global assignment; the bundled code itself is unchanged.
  const { code } = await transform(esm, { format: 'iife', globalName: '__bundle', platform: 'browser' })
  const context = vm.createContext({ console, TextEncoder, TextDecoder, structuredClone })
  vm.runInContext(code, context, { filename: 'bundle.js' })
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== 'undefined') fail(`the context has ${name}`)
  }
  return { context, exports: vm.runInContext('__bundle', context) as Record<string, unknown> }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0

// ---- Best effort ------------------------------------------------------------------

type Converted = ReturnType<typeof simpledraw.toOfp>

// Every sample, read, with whether it holds a kind this version does not convert.
function samples (c: CaseContext): { n: string, text: string, unlanded: boolean }[] {
  return [...samplePaths(c.root)].map(([n, rel]) => {
    const text = c.readText(rel)
    const kinds = simpledrawKinds(loadSimpleDraw(text).view).flatMap(k => k.kinds)
    return { n, text, unlanded: kinds.some(k => !LANDED_SIMPLEDRAW.has(k)) }
  })
}

function bestEffort (input: string | Json, what: string): Converted {
  try {
    return simpledraw.toOfp(input, { bestEffort: true })
  } catch (e) {
    if (e instanceof ConversionRefused) fail(`${what}: best effort refused it (${e.kind}${e.cause !== undefined ? `, ${e.cause}` : ''}): ${e.message}`)
    throw e
  }
}

// The ids each line after Lost lists, by the line's key.
function keptByKey (r: Converted): Map<string, string[]> {
  return new Map(r.report.sections.slice(1).flatMap(s => (s.keys ?? []).map((k, i): [string, string[]] => [k, s.lines[i].ids ?? []])))
}

// The converted walls' connections, by wall id.
function connectionsOf (doc: JsonObject): Map<string, string> {
  return new Map(((doc.walls ?? []) as JsonObject[]).map(w => [w.id as string, show(w.connections ?? [])]))
}

// A synthetic drawing: walls by their ends and widths, a held one showing intervals.
interface WallSpec { id: string, from: [number, number], to: [number, number], left: number, right: number, held?: boolean, extra?: JsonObject }
function walls (specs: readonly WallSpec[], points: Record<string, [number, number]> = {}): JsonObject {
  const at = new Map<string, string>()
  const pts: JsonObject[] = []
  const pointAt = (p: [number, number]): string => {
    const key = `${p[0]},${p[1]}`
    if (!at.has(key)) {
      const id = `p-Pt${String(at.size).padStart(8, '0')}`
      at.set(key, id)
      pts.push(point(id, p[0], p[1]))
    }
    return at.get(key)!
  }
  for (const [id, p] of Object.entries(points)) pts.push(point(id, p[0], p[1]))
  const lines = specs.map(w => ({
    id: w.id,
    type: 'line',
    start: pointAt(w.from),
    end: pointAt(w.to),
    draft: false,
    lineType: 'externalWall',
    outsideWidth: w.left,
    insideWidth: w.right,
    ...(w.held === true ? { showPrimaryIntervals: 'always' } : {}),
    ...(w.extra ?? {})
  }))
  return header({ data: { points: pts, lines } })
}

// The same drawing with each wall's ends on points of its own, at the same places.
function unshared (drawing: JsonObject): JsonObject {
  const data = drawing.data as { points: JsonObject[], lines: JsonObject[] }
  const at = new Map(data.points.map(p => [p.id as string, p]))
  const points: JsonObject[] = []
  const own = (id: Json, line: number, end: string): string => {
    const p = { ...at.get(id as string)!, id: `p-${end}${String(line).padStart(7, '0')}` }
    points.push(p)
    return p.id
  }
  const lines = data.lines.map((l, i) => ({ ...l, start: own(l.start, i, 'S'), end: own(l.end, i, 'E') }))
  return { ...drawing, data: { points, lines } }
}

// What a best-effort export of a drawing lists under the two keys for what changed.
function changedListed (r: Converted): string[] {
  const by = keptByKey(r)
  return [...BEST_EFFORT_CHANGED_KEYS].flatMap(k => (by.get(k) ?? []).map(id => `${k}: ${id}`))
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
      // The 64-bit length's high word is not reached here (it needs 512 MB); a
      // 2^29 + 5 byte input was compared with node:crypto by hand.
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
        exportCase('a plain line showing intervals', viaApi(header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', lineType: 'line', showPrimaryIntervals: 'always' }] } })), 'refused', 'not-converted')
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
    },
    {
      // The public entry, bundled for a browser and run where no Node API exists,
      // writes the same bytes and reports as in Node: samples 15 and 29, sample 31
      // under best effort, and stage 2 file 32 imported from text and from bytes.
      // Each run must convert, on both sides.
      id: 'browser/runs-without-node',
      async run (c) {
        const { context, exports } = await inBrowserLikeContext(await bundleForBrowser(c.root))
        const bundled = exports.simpledraw as typeof simpledraw
        check(typeof bundled?.toOfp === 'function' && typeof bundled.fromOfp === 'function', `the bundle exports ${show(Object.keys(exports))}`)
        const problems: string[] = []
        const paths = samplePaths(c.root)
        const exports_: [string, boolean][] = [['15', false], ['29', false], ['31', true]]
        for (const [n, be] of exports_) {
          const rel = paths.get(n)
          if (rel === undefined) fail(`there is no sample ${n}`)
          const text = c.readText(rel)
          const what = `sample ${n}${be ? ' with bestEffort' : ''}`
          const run = (api: typeof simpledraw, side: string): Converted => {
            try {
              return api.toOfp(text, { bestEffort: be, sourceName: rel })
            } catch (e) {
              fail(`${what}: ${side} did not convert it: ${(e as Error).message}`)
            }
          }
          const here = run(simpledraw, 'Node')
          const there = run(bundled, 'the bundle')
          if (!sameBytes(here.bytes, there.bytes)) problems.push(`${what}: the bytes differ`)
          if (here.reportText !== there.reportText) problems.push(`${what}: the reports differ`)
          if (here.checkedSha256 !== there.checkedSha256) problems.push(`${what}: the checked hashes differ`)
          c.count(1)
        }
        const rel32 = stage2Paths(c).get('32')
        if (rel32 === undefined) fail('there is no stage 2 file 32')
        const bytes = c.readFixture(rel32)
        const ContextBytes = vm.runInContext('Uint8Array', context) as Uint8ArrayConstructor
        const inputs: [string, string | Uint8Array, string | Uint8Array][] = [
          ['text', bytes.toString('utf8'), bytes.toString('utf8')],
          ['bytes', new Uint8Array(bytes), new ContextBytes(bytes)],
          ['bytes made in another realm', new Uint8Array(bytes), new Uint8Array(bytes)]
        ]
        for (const [how, mine, theirs] of inputs) {
          const here = simpledraw.fromOfp(mine, { sourceName: rel32 })
          const there = bundled.fromOfp(theirs, { sourceName: rel32 })
          if (!here.ok || !there.ok) { problems.push(`stage 2 file 32 from ${how}: Node ${here.ok ? 'converted' : here.reason}, the bundle ${there.ok ? 'converted' : there.reason}`); continue }
          if (here.text !== there.text) problems.push(`stage 2 file 32 from ${how}: the SimpleDraw files differ`)
          if (here.reportText !== there.reportText) problems.push(`stage 2 file 32 from ${how}: the reports differ`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Nothing in a conversion depends on a clock, on chance, or on what a module
      // worked out when it loaded: each sample converted, with best effort and
      // without, and each stage 2 file imported, by two instances of the converter
      // each loaded afresh (the browser bundle, in two contexts) and by this
      // process, gives the same bytes, or the same refusal.
      id: 'repeatable/outputs',
      async run (c) {
        const esm = await bundleForBrowser(c.root)
        const instances = [simpledraw, ...await Promise.all([1, 2].map(async () => (await inBrowserLikeContext(esm)).exports.simpledraw as typeof simpledraw))]
        const problems: string[] = []
        const byBytes: string[] = []
        const byRefusal: string[] = []
        // The bytes, or the refusal's report; a refusal from a bundle is not this
        // process's ConversionRefused, so it is told by its report.
        const run = (api: typeof simpledraw, text: string, be: boolean): { bytes?: Uint8Array, report: string } => {
          try {
            const r = api.toOfp(text, { bestEffort: be })
            return { bytes: r.bytes, report: r.reportText }
          } catch (e) {
            const report = (e as { reportText?: unknown }).reportText
            if (typeof report !== 'string') throw e
            return { report }
          }
        }
        const same = (xs: { bytes?: Uint8Array, report: string }[]): boolean => xs.every(x => x.report === xs[0].report && (x.bytes === undefined) === (xs[0].bytes === undefined) && (x.bytes === undefined || sameBytes(x.bytes, xs[0].bytes!)))
        for (const x of samples(c)) {
          const be = instances.map(api => run(api, x.text, true))
          if (be.some(r => r.bytes === undefined)) problems.push(`sample ${x.n} was refused with best effort`)
          else if (!same(be)) problems.push(`sample ${x.n} with best effort`)
          const plain = instances.map(api => run(api, x.text, false))
          if (!same(plain)) problems.push(`sample ${x.n}`)
          ;(plain[0].bytes !== undefined ? byBytes : byRefusal).push(x.n)
          c.count(1)
        }
        for (const [n, rel] of stage2Paths(c)) {
          const text = c.readText(rel)
          const got = instances.map(api => { const r = api.fromOfp(text); return `${r.ok ? r.text : ''}\u0000${r.reportText}` })
          if (got.some(g => g !== got[0])) problems.push(`stage 2 file ${n}`)
          c.count(1)
        }
        console.log(`  repeatable/outputs: by bytes, without best effort, samples ${byBytes.join(' ')}; by refusal ${byRefusal.join(' ')}; with best effort, all ${byBytes.length + byRefusal.length} by bytes; each by this process and two fresh instances`)
        check(byBytes.length > 0 && byRefusal.length > 0, `compared ${byBytes.length} samples by bytes and ${byRefusal.length} by refusal`)
        if (problems.length) fail(`not repeatable: ${problems.join(' | ')}`)
      }
    },
    {
      // Every sample holding a kind this version does not convert converts under best
      // effort, its report keyed line by line. A failed write-time check is a
      // converter bug, never a pass.
      id: 'best-effort/every-sample',
      run (c) {
        const problems: string[] = []
        for (const x of samples(c).filter(x => x.unlanded)) {
          try {
            const r = simpledraw.toOfp(x.text, { bestEffort: true })
            const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
            if (!isClean(issues)) problems.push(`sample ${x.n}: not valid OFP: ${show(issues)}`)
            // The report a page reads under best effort, keyed line by line.
            problems.push(...keyProblems(`sample ${x.n}`, r.report))
            // What changed is in its own section, there only when it lists something.
            const titles = r.report.sections.map(s => s.title)
            const changes = r.report.sections.flatMap(s => s.keys ?? []).filter(k => BEST_EFFORT_CHANGED_KEYS.has(k)).length
            if (show(titles) !== show(changes > 0 ? [...EXPORT_SECTIONS, BEST_EFFORT_SECTION] : EXPORT_SECTIONS)) problems.push(`sample ${x.n}: the sections are ${show(titles)}`)
            if (r.report.sections[1].keys?.some(k => BEST_EFFORT_CHANGED_KEYS.has(k)) === true) problems.push(`sample ${x.n}: a change is listed under Kept`)
          } catch (e) {
            if (!(e instanceof ConversionRefused)) throw e
            problems.push(`sample ${x.n}: ${e.kind}${e.cause !== undefined ? ` (${e.cause})` : ''}: ${e.message}`)
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Each element best effort keeps whole is counted once: never in two lines,
      // never under the catch-all. The points a held line names, and a legacy
      // ellipse, are kept and never listed.
      id: 'best-effort/one-line-per-id',
      run (c) {
        const problems: string[] = []
        const ellipse = header({ data: { points: [point('p-1', 0, 0), point('p-2', 1, 0)], lines: [{ id: 'l-PlainLine1', type: 'line', start: 'p-1', end: 'p-2', draft: false, lineType: 'line' }], ellipses: [{ id: 'e-Ellipse001', type: 'ellipse', x: 0, y: 0, radiusX: 1, radiusY: 2 }] } })
        const inputs = [...samples(c).filter(x => x.unlanded).map(x => ({ what: `sample ${x.n}`, input: x.text as string | Json })), { what: 'a plain line and an ellipse', input: ellipse }]
        let ellipses = 0
        for (const { what, input } of inputs) {
          const r = bestEffort(input, what)
          const residue = ((r.ofp.extensions as JsonObject | undefined)?.simpledraw as JsonObject | undefined)?.elements as JsonObject[] | undefined ?? []
          const lines = r.report.sections.flatMap(s => s.lines.map((l, i) => ({ key: s.keys?.[i], ids: l.ids ?? [] })))
          const kinds = new Map(simpledrawKinds(loadSimpleDraw(input as string).view).map(k => [k.id, k.kinds]))
          for (const el of residue) {
            const id = el.id as string
            const listing = lines.filter(l => l.ids.includes(id))
            if (listing.length > 1) problems.push(`${what}: ${id} is in ${listing.length} lines (${listing.map(l => l.key).join(', ')})`)
            if (listing.some(l => l.key === CATCH_ALL)) problems.push(`${what}: ${id} is under the catch-all`)
            if (el.type === 'point' && listing.length > 0) problems.push(`${what}: the point ${id} is listed under ${listing[0].key}`)
            if (el.type === 'ellipse') {
              ellipses++
              if (listing.length > 0) problems.push(`${what}: the ellipse ${id} is listed under ${listing[0].key}`)
            }
            const unlanded = (kinds.get(id) ?? []).filter(k => !LANDED_SIMPLEDRAW.has(k) && k !== 'legacy-ellipse')
            if (unlanded.length > 0 && listing.length !== 1) problems.push(`${what}: ${id} (${unlanded.join(', ')}) is in ${listing.length} lines, not 1`)
          }
          c.count(1)
        }
        check(ellipses > 0, 'no input held an ellipse')
        // A wall showing intervals, the door and window on it, two items showing their
        // measurements; and the two walls joined to that wall, each with a dimension.
        const s23 = samples(c).find(x => x.n === '23')
        if (s23 === undefined) fail('there is no sample 23')
        const by = keptByKey(bestEffort(s23.text, 'sample 23'))
        const counted = [...by].filter(([k]) => BEST_EFFORT_KEYS.has(k)).flatMap(([, ids]) => ids)
        check(counted.length === 9, `sample 23 has ${counted.length} best-effort entries, not 9: ${show([...by])}`)
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // On a file the default path converts, best effort writes the same bytes and
      // the same report.
      id: 'best-effort/landed-unchanged',
      run (c) {
        const problems: string[] = []
        for (const x of samples(c).filter(x => !x.unlanded)) {
          const plain = simpledraw.toOfp(x.text)
          const be = bestEffort(x.text, `sample ${x.n}`)
          if (Buffer.compare(Buffer.from(plain.bytes), Buffer.from(be.bytes)) !== 0) problems.push(`sample ${x.n}: the bytes differ`)
          if (plain.reportText !== be.reportText) problems.push(`sample ${x.n}: the reports differ`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Each converted wall states every join SimpleDraw makes, less those to a wall
      // kept whole, whatever order the file lists the walls in.
      id: 'best-effort/joins-kept',
      run (c) {
        const problems: string[] = []
        const inputs: { what: string, input: string | Json }[] = samples(c).map(x => ({ what: `sample ${x.n}`, input: x.text }))
        const s23 = inputs.find(x => x.what === 'sample 23')
        if (s23 === undefined) fail('there is no sample 23')
        const moved = JSON.parse(s23.input as string) as JsonObject
        const lines = (moved.data as JsonObject).lines as JsonObject[]
        lines.push(lines.shift()!)
        inputs.push({ what: 'sample 23, its first line last', input: moved })
        let laterHosts = 0
        for (const { what, input } of inputs) {
          const r = bestEffort(input, what)
          const view = loadSimpleDraw(input as string).view
          const joins = wallJoins(view)
          const written = connectionsOf(r.ofp)
          const order = (((view.data as JsonObject).lines ?? []) as JsonObject[]).map(l => l.id as string)
          for (const [id, got] of written) {
            const want = (joins.connections.get(id) ?? []).filter(x => written.has(x.to))
            if (show(want) !== got) problems.push(`${what}: ${id} states ${got}, not ${show(want)}`)
            laterHosts += want.filter(x => x.toEnd === undefined && order.indexOf(x.to) > order.indexOf(id)).length
          }
          c.count(1)
        }
        check(laterHosts > 0, 'no input has a T whose host comes later in the file, so the order the walls convert in was not tested')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Sample 23's held wall, in either order: the joins to it are not written, and
      // the two walls whose ends then change, with their outer faces' dimensions, are
      // listed. Where SimpleDraw and OFP draw the end alike, nothing is listed.
      id: 'best-effort/joins-dropped',
      run (c) {
        const problems: string[] = []
        const s23 = samples(c).find(x => x.n === '23')
        if (s23 === undefined) fail('there is no sample 23')
        const moved = JSON.parse(s23.text) as JsonObject
        const lines = (moved.data as JsonObject).lines as JsonObject[]
        check(lines[0].id === 'l-qZFNRVyNiV', `sample 23's first line is ${show(lines[0].id)}`)
        lines.push(lines.shift()!)
        for (const [what, input] of [['sample 23', s23.text], ['sample 23, its held wall last', moved]] as const) {
          const r = bestEffort(input, what)
          const held = 'l-qZFNRVyNiV'
          for (const [id, conn] of connectionsOf(r.ofp)) if (conn.includes(`"${held}"`)) problems.push(`${what}: ${id} still joins ${held}`)
          check(!connectionsOf(r.ofp).has(held), `${what}: ${held} was converted`)
          const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
          if (issues.referenceIssues.length > 0) problems.push(`${what}: reference issues ${show(issues.referenceIssues)}`)
          const by = keptByKey(r)
          const joinsListed = [...(by.get(BEST_EFFORT_JOIN.key) ?? [])].sort()
          if (show(joinsListed) !== show(['l-Cp5vry-DEg', 'l-lTTOBLoowI'])) problems.push(`${what}: walls listed under the joins key: ${show(joinsListed)}`)
          const dims = [...(by.get(BEST_EFFORT_JOIN_DIMENSION.key) ?? [])].sort()
          if (show(dims) !== show(['l-Cp5vry-DEg.secondary', 'l-lTTOBLoowI.secondary'])) problems.push(`${what}: dimensions listed under the dimension key: ${show(dims)}`)
          const plain = by.get('dimensions') ?? []
          for (const d of dims) if (plain.includes(d)) problems.push(`${what}: ${d} is also under dimensions`)
          for (const w of joinsListed) if ((by.get('wall corners') ?? []).includes(w)) problems.push(`${what}: ${w} is also under wall corners`)
          // What changed has its own section, after Kept.
          const titles = r.report.sections.map(s => s.title)
          if (show(titles) !== show([...EXPORT_SECTIONS, BEST_EFFORT_SECTION])) problems.push(`${what}: the sections are ${show(titles)}`)
          if (show(r.report.sections[2]?.keys) !== show([BEST_EFFORT_JOIN.key, BEST_EFFORT_JOIN_DIMENSION.key])) problems.push(`${what}: the changed section's keys are ${show(r.report.sections[2]?.keys)}`)
          c.count(1)
        }
        // Where the outlines agree, nothing is listed under either key.
        const T = 'showTertiaryLength'
        const none: [string, JsonObject][] = [
          ['a converted wall ending in a T on a held one', walls([
            { id: 'l-HostWall01', from: [0, 0], to: [10, 0], left: 0.15, right: 0.15, held: true },
            { id: 'l-Branch0001', from: [5, 0.15], to: [5, 5], left: 0.1, right: 0.1, extra: { showPrimaryLength: 'always', showSecondaryLength: 'always' } }
          ])],
          ['a held wall ending in a T on a converted one', walls([
            { id: 'l-Branch0001', from: [5, 0.15], to: [5, 5], left: 0.1, right: 0.1, held: true },
            { id: 'l-HostWall01', from: [0, 0], to: [10, 0], left: 0.15, right: 0.15, extra: { showPrimaryLength: 'always', showSecondaryLength: 'always' } }
          ])],
          ['faces of no width at a dropped corner', walls([
            { id: 'l-Converted1', from: [0, 0], to: [5, 0], left: 0.3, right: 0, extra: { showPrimaryLength: 'always', showSecondaryLength: 'always' } },
            { id: 'l-HeldWall01', from: [5, 0], to: [5, 5], left: 0, right: 0.1, held: true }
          ])],
          ['an end SimpleDraw cuts square', walls([
            { id: 'l-ShortWall1', from: [0, 0], to: [0.1, 0], left: 0.05, right: 0.05, extra: { showPrimaryLength: 'always', showSecondaryLength: 'always' } },
            { id: 'l-HeldWall01', from: [0.1, 0], to: [-0.9, 0.3], left: 0.05, right: 0.05, held: true }
          ])]
        ]
        // Precondition: each drawing has two walls, one held, and SimpleDraw joins them.
        const joinsHeld = (input: JsonObject): boolean => [...wallJoins(loadSimpleDraw(input).view).connections.values()].some(list => list.length > 0)
        for (const [what, input] of none) {
          check(joinsHeld(input), `${what}: SimpleDraw does not join the two walls`)
          const r = bestEffort(input, what)
          check(r.report.sections[1].keys?.some(k => k.startsWith('kept whole:')) === true, `${what}: nothing was kept whole`)
          const listed = changedListed(r)
          if (listed.length > 0) problems.push(`${what}: listed ${show(listed)}`)
          c.count(1)
        }
        // Two ends at one place that share no point are cut as a shared point's are, so
        // the converted wall and its dimensions are listed as for a shared point,
        // whichever way the walls run and in either order.
        const dims = { showPrimaryLength: 'always', showSecondaryLength: 'always' }
        const pairs: [string, [number, number], [number, number]][] = [['head to tail', [5, 0], [5, 5]], ['head to head', [5, 5], [5, 0]]]
        for (const [what, from, to] of pairs) {
          for (const heldFirst of [false, true]) {
            const kept = { id: 'l-HeldWall01', from, to, left: 0.1, right: 0.1, held: true }
            const conv = { id: 'l-Converted1', from: [0, 0] as [number, number], to: [5, 0] as [number, number], left: 0.1, right: 0.1, extra: dims }
            const input = walls(heldFirst ? [kept, conv] : [conv, kept])
            const apart = unshared(input)
            check(joinsHeld(apart), `${what}, no shared point: SimpleDraw does not join the two walls`)
            const [together, separate] = [input, apart].map(x => changedListed(bestEffort(x, what)))
            check(together.length > 0, `${what}, a shared point: nothing was listed`)
            if (show(separate) !== show(together)) problems.push(`${what}, ${heldFirst ? 'held first' : 'held last'}, no shared point: listed ${show(separate)}, not ${show(together)}`)
            c.count(1)
          }
        }
        // A centre-line track at a dropped corner measures the reference line, which
        // does not move: never listed as changed, though the wall's corner is.
        const tertiary = bestEffort(walls([
          { id: 'l-Converted1', from: [0, 0], to: [5, 0], left: 0.1, right: 0.1, extra: { [T]: 'always' } },
          { id: 'l-HeldWall01', from: [5, 0], to: [5, 5], left: 0.1, right: 0.1, held: true }
        ]), 'a centre-line track at a dropped corner')
        const tl = changedListed(tertiary)
        if (show(tl) !== show([`${BEST_EFFORT_JOIN.key}: l-Converted1`])) problems.push(`a centre-line track at a dropped corner: listed ${show(tl)}`)
        c.count(1)
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Which elements best effort converts is the same whether an element is asked
      // about as the file holds it or as SimpleDraw loads it: each copy of every
      // element of sample 23 gives the answer its kinds give.
      id: 'best-effort/include-by-id',
      run (c) {
        const s23 = samples(c).find(x => x.n === '23')
        if (s23 === undefined) fail('there is no sample 23')
        const lv = loadSimpleDraw(s23.text)
        const only = landedOnly(lv)
        const problems: string[] = []
        let asked = 0
        for (const k of only.classified) {
          const want = k.list === 'points' ? k.kinds.length === 0 || only.landed(k.kinds) : only.landed(k.kinds)
          for (const [copy, file] of [['as loaded', lv.view], ['as held', lv.target]] as const) {
            const el = (((file.data as JsonObject)[k.list] ?? []) as JsonObject[]).find(e => e.id === k.id)
            if (el === undefined) continue
            if (only.include(k.list, el) !== want) problems.push(`${k.list} ${String(k.id)} ${copy}: ${!want ? 'included' : 'left out'}`)
            asked++
          }
        }
        check(asked > 0 && only.classified.some(k => only.landed(k.kinds)) && only.classified.some(k => !only.landed(k.kinds) && k.list !== 'points'), 'sample 23 does not hold both kinds converted and kinds not')
        c.count(asked)
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // Sample 25's compass roses are kept whole and listed; OFP gets none.
      id: 'best-effort/compass-kept',
      run (c) {
        const s25 = samples(c).find(x => x.n === '25')
        if (s25 === undefined) fail('there is no sample 25')
        const compasses = (((JSON.parse(s25.text) as JsonObject).data as JsonObject).items as JsonObject[]).filter(i => i.itemType === 'compassRose').map(i => i.id as string)
        check(compasses.length > 0, 'sample 25 holds no compass rose')
        const r = bestEffort(s25.text, 'sample 25')
        const listed = keptByKey(r).get('kept whole: compass') ?? []
        check(show(listed) === show(compasses), `the compass line lists ${show(listed)}, not ${show(compasses)}`)
        const ofp = r.ofp.compasses
        check(ofp === undefined || (Array.isArray(ofp) && ofp.length === 0), `the OFP file has compasses ${show(ofp)}`)
        c.count(compasses.length)
      }
    },
    {
      // Without the option, the same samples are refused, naming the kinds.
      id: 'best-effort/default-refuses',
      run (c) {
        const problems: string[] = []
        for (const x of samples(c).filter(x => x.unlanded)) {
          try {
            simpledraw.toOfp(x.text)
            problems.push(`sample ${x.n}: converted`)
          } catch (e) {
            if (!(e instanceof ConversionRefused)) throw e
            if (e.kind !== 'refused' || e.cause !== 'not-converted') problems.push(`sample ${x.n}: ${e.kind}, ${show(e.cause)}`)
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // What best effort writes reads back, through the public import, as the
      // drawing SimpleDraw loads.
      id: 'best-effort/round-trip',
      run (c) {
        const problems: string[] = []
        for (const x of samples(c).filter(x => x.unlanded)) {
          const back = simpledraw.fromOfp(bestEffort(x.text, `sample ${x.n}`).bytes)
          if (!back.ok) { problems.push(`sample ${x.n}: the import refused it: ${back.reason}`); continue }
          if (canonicalJson(back.simpledraw) !== canonicalJson(loadSimpleDraw(x.text).target)) problems.push(`sample ${x.n}: it reads back differently`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    }
  ]
}
