// A hostile-input fuzzer, each way. It takes real files (the samples for the export;
// for the import, the samples' exports, every import input in the repo and OFP's
// examples), changes each at random a few times over (a value of the wrong type or
// size, a key or an element gone, an element repeated, an id given to another, the
// text cut short), and converts the result.
//
// Export: a drawing converts, or is refused. A refusal for a write-time check that
// failed, or for a report bug, and any other exception, is a failure.
// Import: a file converts, and every element it holds is in the SimpleDraw file or
// named in the report (`silentElements`, the test of `import/nothing-silent`); or it is
// refused as a file the converter cannot carry. A converter bug, a report bug, repairs
// that did not settle, and any exception, are failures.
//
// Each input is made from its seed and its number alone, so a failure is the same
// every time:
//
//   node tools/fuzz.ts --way export|import [--count <n>] [--seed <n>] [--first <i>] [--out <dir>]
//
// `--out` writes each failing input there, named by its number. Exit codes: 0 every
// input converted or was refused as it may be; 1 a failure; 2 did not run.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { ConversionRefused, simpledraw } from '../src/index.ts'
import { checkOfp, isClean } from '../src/ofp/checks.ts'
import { parseOfp } from '../src/simpledraw/import/read.ts'
import type { Json, JsonObject } from '../src/util/json.ts'
import { samplePaths } from '../test/lib/convert.ts'
import { makeCaseContext } from '../test/lib/case.ts'
import { loadBuildStep } from '../test/lib/registry.ts'
import { repoInputs, silentElements } from '../test/suites/nothing-silent.ts'

export type Way = 'export' | 'import'

export interface Finding { index: number, from: string, what: string, input: string }

export interface FuzzRun { tried: number, refused: number, judged: number, findings: Finding[] }

// `judged`: whether `silentElements` holds of the file as it is. Some forms the
// export round-trips through its residue (a text whose figure SimpleDraw fills in,
// a grid, a plain line's length, an image of SimpleDraw's store) are drawn in a way
// that test does not model, so it finds them missing in the unchanged file. Inputs
// made from such a file are converted and must not crash or be refused as a bug, but
// what they lose is not judged.
export interface Seed { name: string, text: string, judged: boolean }

// A generator of numbers from 0 up to 1 (mulberry32).
function numbers (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rng = () => number
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
const isObj = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)

const HOSTILE: readonly Json[] = [
  null, true, false, 0, -0, 1, -1, 0.5, 1e-12, -1e-12, 1e9, -1e9, 1e300, -1e300, 5e-324, 1.7976931348623157e308,
  '', 'x', '0', '1e999', '#zzz', 'rgb(1,2,3,4)', '../..', '\u0000', '\ud800', 'a'.repeat(5000),
  [], [0], [0, 0], [0, 0, 0], [[0, 0]], [[0, 0], [0, 0]], [null, null], {}, { id: 'x' }, [[[[[[[[0]]]]]]]]
]

// A container and a key in it, reached by a random walk from the root, stopping
// sooner the deeper it goes.
function walk (rng: Rng, root: Json): { parent: JsonObject | Json[], key: string | number } | undefined {
  let at: Json = root
  let found: { parent: JsonObject | Json[], key: string | number } | undefined
  for (let depth = 0; depth < 12; depth++) {
    let key: string | number
    if (Array.isArray(at)) {
      if (at.length === 0) break
      key = Math.floor(rng() * at.length)
    } else if (isObj(at)) {
      const keys = Object.keys(at)
      if (keys.length === 0) break
      key = pick(rng, keys)
    } else break
    found = { parent: at, key }
    at = (at as Record<string | number, Json>)[key]
    if (depth >= 1 && rng() < 0.3) break
  }
  return found
}

// Every string in a value, up to a few thousand: the ids and references to give
// another element.
function strings (v: Json, out: string[] = []): string[] {
  if (out.length > 5000) return out
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) strings(x, out)
  else if (isObj(v)) for (const x of Object.values(v)) strings(x, out)
  return out
}

const get = (p: JsonObject | Json[], k: string | number): Json => (p as Record<string | number, Json>)[k]
const set = (p: JsonObject | Json[], k: string | number, v: Json): void => { (p as Record<string | number, Json>)[k] = v }

// One change to a parsed file, in place, named.
function change (rng: Rng, doc: Json, ids: readonly string[]): string {
  const at = walk(rng, doc)
  if (at === undefined) return 'nothing'
  const { parent, key } = at
  const was = get(parent, key)
  const r = rng()
  if (r < 0.3) {
    const v = structuredClone(pick(rng, HOSTILE))
    set(parent, key, v)
    return `${String(key)} = ${JSON.stringify(v).slice(0, 40)}`
  }
  if (r < 0.45) {
    if (Array.isArray(parent)) parent.splice(key as number, 1)
    else delete parent[key as string]
    return `${String(key)} removed`
  }
  if (r < 0.55 && Array.isArray(parent)) {
    parent.splice(key as number, 0, structuredClone(was))
    return `[${String(key)}] repeated`
  }
  if (r < 0.7 && ids.length > 0) {
    const v = pick(rng, ids)
    set(parent, key, v)
    return `${String(key)} = ${JSON.stringify(v).slice(0, 40)}`
  }
  if (r < 0.8 && typeof was === 'number') {
    const v = pick(rng, [was * -1, was * 1e6, was / 1e6, was + 1e-9, Math.round(was), was * (0.5 + rng())])
    set(parent, key, v)
    return `${String(key)} ${was} → ${v}`
  }
  if (r < 0.85) {
    set(parent, key, typeof was === 'number' ? String(was) : typeof was === 'string' && was !== '' && Number.isFinite(Number(was)) ? Number(was) : [was])
    return `${String(key)}'s type changed`
  }
  if (r < 0.92 && Array.isArray(was) && was.length > 1) {
    const i = Math.floor(rng() * was.length)
    const j = Math.floor(rng() * was.length)
    const t = was[i]; was[i] = was[j]; was[j] = t
    return `${String(key)}[${i}] and [${j}] swapped`
  }
  if (isObj(was)) {
    const extra = pick(rng, ['extensions', 'id', 'type', 'tags', 'metadata', 'attachment', 'from', 'of', '__proto__', 'constructor'])
    const v = structuredClone(pick(rng, HOSTILE))
    was[extra] = v
    return `${String(key)}.${extra} = ${JSON.stringify(v).slice(0, 40)}`
  }
  set(parent, key, structuredClone(pick(rng, HOSTILE)))
  return `${String(key)} replaced`
}

// Input `index` of a run: a seed file changed one to four times, or now and then its
// text cut or a byte put in it.
export function makeInput (seeds: readonly Seed[], seed: number, index: number): { from: string, text: string, judged: boolean } {
  const rng = numbers(seed * 1_000_003 + index)
  const s = seeds[Math.floor(rng() * seeds.length)]
  if (rng() < 0.03) {
    const cut = Math.floor(rng() * s.text.length)
    return rng() < 0.5
      ? { from: `${s.name}, cut at ${cut}`, text: s.text.slice(0, cut), judged: s.judged }
      : { from: `${s.name}, a byte put in at ${cut}`, text: s.text.slice(0, cut) + pick(rng, ['{', ']', '"', ',', '\\', '\u0000', '9e9']) + s.text.slice(cut), judged: s.judged }
  }
  const doc = JSON.parse(s.text) as Json
  const ids = [...new Set(strings(doc))].slice(0, 2000)
  const changes: string[] = []
  const n = 1 + Math.floor(rng() * 4)
  for (let i = 0; i < n; i++) changes.push(change(rng, doc, ids))
  return { from: `${s.name}: ${changes.join('; ')}`, text: JSON.stringify(doc), judged: s.judged }
}

const message = (e: unknown): string => (e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e)).slice(0, 500)

// What is wrong with one input's conversion, or undefined; and whether it was refused.
export function tryExport (text: string): { problem?: string, refused: boolean } {
  try {
    const r = simpledraw.toOfp(text)
    const checked = checkOfp(r.ofp)
    if (!isClean(checked)) return { problem: `the OFP file written is not valid: ${JSON.stringify(checked).slice(0, 300)}`, refused: false }
    return { refused: false }
  } catch (e) {
    if (e instanceof ConversionRefused) {
      if (e.kind === 'refused') return { refused: true }
      return { problem: `refused as ${e.kind}: ${e.message.slice(0, 300)}`, refused: true }
    }
    return { problem: `threw ${message(e)}`, refused: false }
  }
}

const IMPORT_REFUSALS: ReadonlySet<string> = new Set(['not-json', 'not-an-object', 'no-version', 'too-large', 'too-many-points', 'value'])

export function tryImport (text: string, judged = true): { problem?: string, refused: boolean } {
  try {
    const r = simpledraw.fromOfp(text)
    if (!r.ok) {
      if (IMPORT_REFUSALS.has(r.kind)) return { refused: true }
      return { problem: `refused as ${r.kind}: ${r.reason.slice(0, 300)}`, refused: true }
    }
    if (!judged) return { refused: false }
    const silent = silentElements(parseOfp(text), r.simpledraw, r.reportText)
    if (silent.length > 0) return { problem: `neither converted nor named: ${silent.slice(0, 5).join('; ')}`, refused: false }
    return { refused: false }
  } catch (e) {
    return { problem: `threw ${message(e)}`, refused: false }
  }
}

// The files each way starts from.
export function seedsFor (root: string, way: Way): Seed[] {
  const samples = [...samplePaths(root)].map(([n, rel]) => ({ name: `sample ${n}`, text: fs.readFileSync(path.join(root, rel), 'utf8'), judged: true }))
  if (way === 'export') return samples
  const out: Seed[] = []
  const add = (name: string, text: string): void => { out.push({ name, text, judged: tryImport(text).problem === undefined }) }
  for (const s of samples) add(`${s.name}'s export`, new TextDecoder().decode(simpledraw.toOfp(s.text).bytes))
  const c = makeCaseContext(root)
  for (const i of repoInputs(c, { root, buildStep: loadBuildStep(root) })) {
    if (i.refused) continue
    const text = i.document ?? (typeof i.bytes === 'string' ? i.bytes : new TextDecoder().decode(i.bytes))
    try { JSON.parse(text) } catch { continue }
    add(i.name, text)
  }
  return out
}

export function fuzz (root: string, way: Way, count: number, seed: number, first = 0, onFinding?: (f: Finding) => void): FuzzRun {
  const seeds = seedsFor(root, way)
  if (seeds.length === 0) throw new Error(`no ${way} seeds`)
  const run: FuzzRun = { tried: 0, refused: 0, judged: 0, findings: [] }
  for (let index = first; index < first + count; index++) {
    const { from, text, judged } = makeInput(seeds, seed, index)
    const r = way === 'export' ? tryExport(text) : tryImport(text, judged)
    run.tried++
    if (judged) run.judged++
    if (r.refused) run.refused++
    if (r.problem !== undefined) {
      const f = { index, from, what: r.problem, input: text }
      run.findings.push(f)
      onFinding?.(f)
    }
  }
  return run
}

function main (): number {
  let values
  try {
    values = parseArgs({ options: { way: { type: 'string' }, count: { type: 'string', default: '1000' }, seed: { type: 'string', default: '1' }, first: { type: 'string', default: '0' }, out: { type: 'string' } } }).values
  } catch (e) {
    console.error(`fuzz: ${(e as Error).message}`)
    return 2
  }
  const way = values.way
  const count = Number(values.count)
  const seed = Number(values.seed)
  const first = Number(values.first)
  if ((way !== 'export' && way !== 'import') || !Number.isInteger(count) || count < 1 || !Number.isInteger(seed) || !Number.isInteger(first) || first < 0) {
    console.error('usage: node tools/fuzz.ts --way export|import [--count <n>] [--seed <n>] [--first <i>] [--out <dir>]')
    return 2
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  if (values.out !== undefined) fs.mkdirSync(values.out, { recursive: true })
  const run = fuzz(root, way, count, seed, first, f => {
    console.log(`FAIL ${f.index} (${f.from.slice(0, 200)}): ${f.what}`)
    if (values.out !== undefined) fs.writeFileSync(path.join(values.out, `${way}-${seed}-${f.index}.json`), f.input)
  })
  console.log(`${way}: tried=${run.tried} refused=${run.refused} judged=${run.judged} failed=${run.findings.length} (seed ${seed}, from ${first})`)
  if (run.tried !== count) return 2
  return run.findings.length > 0 ? 1 : 0
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
