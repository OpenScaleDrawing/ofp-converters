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

type Converted = ReturnType<typeof simpledraw.toOfp>

// Every sample, read.
function samples (c: CaseContext): { n: string, text: string }[] {
  return [...samplePaths(c.root)].map(([n, rel]) => ({ n, text: c.readText(rel) }))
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
      // writes the same bytes and reports as in Node: samples 15, 29 and 31,
      // and stage 2 file 32 imported from text and from bytes.
      // Each run must convert, on both sides.
      id: 'browser/runs-without-node',
      async run (c) {
        const { context, exports } = await inBrowserLikeContext(await bundleForBrowser(c.root))
        const bundled = exports.simpledraw as typeof simpledraw
        check(typeof bundled?.toOfp === 'function' && typeof bundled.fromOfp === 'function', `the bundle exports ${show(Object.keys(exports))}`)
        const problems: string[] = []
        const paths = samplePaths(c.root)
        for (const n of ['15', '29', '31']) {
          const rel = paths.get(n)
          if (rel === undefined) fail(`there is no sample ${n}`)
          const text = c.readText(rel)
          const what = `sample ${n}`
          const run = (api: typeof simpledraw, side: string): Converted => {
            try {
              return api.toOfp(text, { sourceName: rel })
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
      // worked out when it loaded: each sample converted, and each stage 2 file imported, by two instances of the converter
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
        const run = (api: typeof simpledraw, text: string): { bytes?: Uint8Array, report: string } => {
          try {
            const r = api.toOfp(text)
            return { bytes: r.bytes, report: r.reportText }
          } catch (e) {
            const report = (e as { reportText?: unknown }).reportText
            if (typeof report !== 'string') throw e
            return { report }
          }
        }
        const same = (xs: { bytes?: Uint8Array, report: string }[]): boolean => xs.every(x => x.report === xs[0].report && (x.bytes === undefined) === (xs[0].bytes === undefined) && (x.bytes === undefined || sameBytes(x.bytes, xs[0].bytes!)))
        for (const x of samples(c)) {
          const plain = instances.map(api => run(api, x.text))
          if (!same(plain)) problems.push(`sample ${x.n}`)
          ;(plain[0].bytes !== undefined ? byBytes : byRefusal).push(x.n)
          c.count(1)
        }
        // Every sample converts, so a drawing the load refuses stands for the refusals.
        const refused = JSON.stringify({ ...JSON.parse(samples(c)[0].text) as JsonObject, width: '100abc' })
        const refusals = instances.map(api => run(api, refused))
        if (refusals.some(r => r.bytes !== undefined) || !same(refusals)) problems.push('a drawing the load refuses')
        else byRefusal.push('a drawing the load refuses')
        for (const [n, rel] of stage2Paths(c)) {
          const text = c.readText(rel)
          const got = instances.map(api => { const r = api.fromOfp(text); return `${r.ok ? r.text : ''}\u0000${r.reportText}` })
          if (got.some(g => g !== got[0])) problems.push(`stage 2 file ${n}`)
          c.count(1)
        }
        console.log(`  repeatable/outputs: by bytes, samples ${byBytes.join(' ')}; by refusal ${byRefusal.join(' ')}; each by this process and two fresh instances`)
        check(byBytes.length > 0 && byRefusal.length > 0, `compared ${byBytes.length} samples by bytes and ${byRefusal.length} by refusal`)
        if (problems.length) fail(`not repeatable: ${problems.join(' | ')}`)
      }
    }
  ]
}
