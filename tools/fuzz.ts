// A hostile-input fuzzer, each way. It takes real files (the samples for the export;
// for the import, the samples' exports, every import input in the repo and OFP's
// examples), changes each at random a few times over (a value of the wrong type or
// size, a key or an element gone, an element repeated, an id given to another, the
// text cut short), and converts the result. Most changes start inside an element, the
// rest anywhere in the file. An import is given one input in ten as bytes.
//
// Export: a drawing converts, or is refused. A refusal for a write-time check that
// failed, or for a report bug, and any other exception, is a failure.
// Import: a file converts, and every element it holds is in the SimpleDraw file or
// named in the report (`silentElements`, the test of `import/nothing-silent`); or it is
// refused as a file the converter cannot carry. A converter bug, a report bug, repairs
// that did not settle, an element that reaches the guard, and any exception, are
// failures. What an element whose extension a change edited loses is not judged, since
// the import trusts an extension as written. Nor is what the test of loss does not model
// in a seed: the elements of each seed it finds missing as the seed is, frozen in
// EXCUSED_FILE. A seed that imports otherwise than frozen, or no longer imports, is a
// failure too.
//
// Each input is made from its seed and its number alone, so a failure is the same
// every time:
//
//   node tools/fuzz.ts --way export|import [--count <n>] [--seed <n>] [--first <i>] [--out <dir>]
//   node tools/fuzz.ts --write-excused
//
// `--out` writes each failing input there, named by its number. `--write-excused` writes
// EXCUSED_FILE from the converter as it is, to be read and reviewed as an expected
// result. Exit codes: 0 every input converted or was refused as it may be; 1 a failure;
// 2 did not run, for a bad option or a seed that cannot be built.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { ConversionRefused, simpledraw } from '../src/index.ts'
import { checkOfp, isClean } from '../src/ofp/checks.ts'
import { parseOfp } from '../src/simpledraw/import/read.ts'
import { isJsonObject as isObj, type Json, type JsonObject } from '../src/util/json.ts'
import { samplePaths } from '../test/lib/convert.ts'
import { makeCaseContext } from '../test/lib/case.ts'
import { loadBuildStep } from '../test/lib/registry.ts'
import { repoInputs, silentElements } from '../test/suites/nothing-silent.ts'

export type Way = 'export' | 'import'

export interface Finding { index: number, from: string, what: string, input: string }

// `elements`: the inputs a change was made to an element of. `seedProblems`: each seed
// that imports otherwise than EXCUSED_FILE says (see `seedsFor`), which fails the run.
export interface FuzzRun { tried: number, refused: number, judged: number, elements: number, seedProblems: string[], findings: Finding[] }

export interface Seed { name: string, text: string, excused: ReadonlySet<string> }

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

const HOSTILE: readonly Json[] = [
  null, true, false, 0, -0, 1, -1, 0.5, 1e-12, -1e-12, 1e9, -1e9, 1e300, -1e300, 5e-324, 1.7976931348623157e308,
  '', 'x', '0', '1e999', '#zzz', 'rgb(1,2,3,4)', '../..', '\u0000', '\ud800', 'a'.repeat(5000),
  [], [0], [0, 0], [0, 0, 0], [[0, 0]], [[0, 0], [0, 0]], [null, null], {}, { id: 'x' }, [[[[[[[[0]]]]]]]]
]

// A container and a key in it, reached by a random walk from `root`, stopping sooner
// the deeper it goes, with the keys walked from the file's top (`path`). `from` is where
// the walk starts: an element, most of the time, so that most changes are to one.
function walk (rng: Rng, root: Json, from: (string | number)[] = []): { parent: JsonObject | Json[], key: string | number, path: (string | number)[] } | undefined {
  let at: Json = root
  for (const k of from) at = (at as Record<string | number, Json>)[k]
  const path = [...from]
  let found: { parent: JsonObject | Json[], key: string | number, path: (string | number)[] } | undefined
  if (from.length > 0) found = { parent: (from.length === 1 ? root : from.slice(0, -1).reduce<Json>((x, k) => (x as Record<string | number, Json>)[k], root)) as JsonObject | Json[], key: from[from.length - 1], path: [...from] }
  for (let depth = from.length === 0 ? 0 : 1; depth < 12; depth++) {
    if (from.length > 0 && depth > 1 && rng() < 0.3) break
    let key: string | number
    if (Array.isArray(at)) {
      if (at.length === 0) break
      key = Math.floor(rng() * at.length)
    } else if (isObj(at)) {
      const keys = Object.keys(at)
      if (keys.length === 0) break
      key = pick(rng, keys)
    } else break
    path.push(key)
    found = { parent: at, key, path: [...path] }
    at = (at as Record<string | number, Json>)[key]
    if (from.length === 0 && depth >= 1 && rng() < 0.3) break
  }
  return found
}

// Where an element of a file lies: the export's in `data`'s lists, the import's in the
// file's own.
function elementsAt (doc: Json, way: Way): (string | number)[][] {
  const lists = way === 'export' ? (isObj(doc) && isObj(doc.data) ? doc.data : undefined) : (isObj(doc) ? doc : undefined)
  if (lists === undefined) return []
  const base = way === 'export' ? ['data'] : []
  return Object.entries(lists).filter(([, v]) => Array.isArray(v) && v.length > 0).map(([k]) => [...base, k])
}

// Whether a change at `path` is to an element: inside an entry of one of its lists.
function inElement (path: readonly (string | number)[], way: Way): boolean {
  return way === 'export' ? path[0] === 'data' && typeof path[2] === 'number' : typeof path[0] === 'string' && typeof path[1] === 'number'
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

// One change to a parsed file, in place: what it was, whether it was to an element, and
// what of the file it changed an extension's content of, which the import trusts as
// written: an element, by `<list> <id>` as `silentElements` names it, or the whole file.
interface Change { what: string, element: boolean, extension?: string }
function change (rng: Rng, doc: Json, ids: readonly string[], way: Way): Change {
  const lists = elementsAt(doc, way)
  let from: (string | number)[] = []
  if (lists.length > 0 && rng() < 0.8) {
    const list = pick(rng, lists)
    const els = list.reduce<Json>((x, k) => (x as Record<string | number, Json>)[k], doc) as Json[]
    from = [...list, Math.floor(rng() * els.length)]
  }
  const at = walk(rng, doc, from)
  if (at === undefined) return { what: 'nothing', element: false }
  const { parent, key, path } = at
  // An import's element is its list's entry; the export's lists are not judged.
  const owner = (): string => {
    if (way === 'import' && typeof path[0] === 'string' && typeof path[1] === 'number') {
      const el = ((doc as JsonObject)[path[0]] as Json[])[path[1]]
      return `${path[0]} ${isObj(el) && typeof el.id === 'string' && el.id !== '' ? el.id : `[${path[1]}]`}`
    }
    return 'the file'
  }
  const said = (what: string, more: string[] = []): Change => {
    const extension = [...path, ...more].includes('extensions') ? owner() : undefined
    return { what, element: inElement(path, way), ...(extension !== undefined ? { extension } : {}) }
  }
  const was = get(parent, key)
  const r = rng()
  if (r < 0.3) {
    const v = structuredClone(pick(rng, HOSTILE))
    set(parent, key, v)
    return said(`${String(key)} = ${JSON.stringify(v).slice(0, 40)}`)
  }
  if (r < 0.45) {
    if (Array.isArray(parent)) parent.splice(key as number, 1)
    else delete parent[key as string]
    return said(`${String(key)} removed`)
  }
  if (r < 0.55 && Array.isArray(parent)) {
    parent.splice(key as number, 0, structuredClone(was))
    return said(`[${String(key)}] repeated`)
  }
  if (r < 0.7 && ids.length > 0) {
    const v = pick(rng, ids)
    set(parent, key, v)
    return said(`${String(key)} = ${JSON.stringify(v).slice(0, 40)}`)
  }
  if (r < 0.8 && typeof was === 'number') {
    const v = pick(rng, [was * -1, was * 1e6, was / 1e6, was + 1e-9, Math.round(was), was * (0.5 + rng())])
    set(parent, key, v)
    return said(`${String(key)} ${was} → ${v}`)
  }
  if (r < 0.85) {
    set(parent, key, typeof was === 'number' ? String(was) : typeof was === 'string' && was !== '' && Number.isFinite(Number(was)) ? Number(was) : [was])
    return said(`${String(key)}'s type changed`)
  }
  if (r < 0.92 && Array.isArray(was) && was.length > 1) {
    const i = Math.floor(rng() * was.length)
    const j = Math.floor(rng() * was.length)
    const t = was[i]; was[i] = was[j]; was[j] = t
    return said(`${String(key)}[${i}] and [${j}] swapped`)
  }
  if (isObj(was)) {
    const extra = pick(rng, ['extensions', 'id', 'type', 'tags', 'metadata', 'attachment', 'from', 'of', '__proto__', 'constructor'])
    const v = structuredClone(pick(rng, HOSTILE))
    // An own key, so that `__proto__` reaches the text as a key and not the object's
    // prototype.
    Object.defineProperty(was, extra, { value: v, enumerable: true, writable: true, configurable: true })
    return said(`${String(key)}.${extra} = ${JSON.stringify(v).slice(0, 40)}`, [extra])
  }
  set(parent, key, structuredClone(pick(rng, HOSTILE)))
  return said(`${String(key)} replaced`)
}

// Input `index` of a run: a seed file changed one to four times, or now and then its
// text cut or a byte put in it. `element`: a change was to an element. `judged`: whether
// what it loses is judged: not when a change was to the file's own extension, which the
// import trusts as written; `excused`, the elements whose extension a change was to,
// which are not. `bytes`: an import is given it as bytes, not text.
export interface Input { from: string, text: string, seed: Seed, element: boolean, judged: boolean, excused: ReadonlySet<string>, bytes: boolean }

export function makeInput (seeds: readonly Seed[], seed: number, index: number, way: Way = 'import'): Input {
  const rng = numbers(seed * 1_000_003 + index)
  const s = seeds[Math.floor(rng() * seeds.length)]
  if (rng() < 0.03) {
    const cut = Math.floor(rng() * s.text.length)
    return rng() < 0.5
      ? { from: `${s.name}, cut at ${cut}`, text: s.text.slice(0, cut), seed: s, element: false, judged: true, excused: new Set(), bytes: false }
      : { from: `${s.name}, a byte put in at ${cut}`, text: s.text.slice(0, cut) + pick(rng, ['{', ']', '"', ',', '\\', '\u0000', '9e9']) + s.text.slice(cut), seed: s, element: false, judged: true, excused: new Set(), bytes: false }
  }
  const doc = JSON.parse(s.text) as Json
  const ids = [...new Set(strings(doc))].slice(0, 2000)
  const changes: string[] = []
  let element = false
  const excused = new Set<string>()
  // An export takes one: SimpleDraw's load refuses about a third of the files one change
  // makes, and nearly half of those two make, which is too near the suite's floor.
  const n = way === 'export' ? 1 : 1 + Math.floor(rng() * 4)
  for (let i = 0; i < n; i++) {
    const c = change(rng, doc, ids, way)
    changes.push(c.what)
    element ||= c.element
    if (c.extension !== undefined) excused.add(c.extension)
  }
  return { from: `${s.name}: ${changes.join('; ')}`, text: JSON.stringify(doc), seed: s, element, judged: !excused.has('the file'), excused, bytes: rng() < 0.1 }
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

export function tryImport (text: string, judged = true, excused: ReadonlySet<string> = new Set(), bytes = false): { problem?: string, refused: boolean } {
  try {
    const r = simpledraw.fromOfp(bytes ? new TextEncoder().encode(text) : text)
    if (!r.ok) {
      if (IMPORT_REFUSALS.has(r.kind)) return { refused: true }
      return { problem: `refused as ${r.kind}: ${r.reason.slice(0, 300)}`, refused: true }
    }
    // The guard lists what no rule takes, which a fuzzed file must never reach: one that
    // does shows a rule or a repair missing.
    const guarded = r.report.sections.flatMap(x => x.lines).filter(l => / this converter cannot convert$/.test(l.text)).flatMap(l => l.ids ?? [])
    if (guarded.length > 0 || r.report.sections.some(x => (x.keys ?? []).includes('not-converted'))) return { problem: `reached the guard: ${guarded.slice(0, 5).join('; ')}`, refused: false }
    if (!judged) return { refused: false }
    const silent = silentElements(parseOfp(text), r.simpledraw, r.reportText).filter(x => !excused.has(silentKey(x)))
    if (silent.length > 0) return { problem: `neither converted nor named: ${silent.slice(0, 5).join('; ')}`, refused: false }
    return { refused: false }
  } catch (e) {
    return { problem: `threw ${message(e)}`, refused: false }
  }
}

// What `silentElements` says is missing, without what it looked for: `<list> <id>`.
const silentKey = (s: string): string => s.slice(0, s.indexOf(': '))

// For each import seed in which the test of loss finds something missing as the seed is,
// which it does not model (a text whose figure SimpleDraw fills in, a grid's line, a plain
// line's length, an image of SimpleDraw's store), those elements, as `<list> <id>`.
export const EXCUSED_FILE = 'test/expected/fuzz-excused.json'

export function readExcused (root: string): Map<string, string[]> {
  const v = JSON.parse(fs.readFileSync(path.join(root, EXCUSED_FILE), 'utf8')) as Json
  if (!isObj(v) || !Object.values(v).every(x => Array.isArray(x) && x.length > 0 && x.every(k => typeof k === 'string'))) throw new Error(`${EXCUSED_FILE} is not an object of lists of element keys`)
  return new Map(Object.entries(v as Record<string, string[]>))
}

// What the test of loss finds missing in each import seed as the converter under test
// imports it, by seed; undefined for a seed it refuses.
function excusedNow (seeds: readonly { name: string, text: string }[]): Map<string, string[] | undefined> {
  return new Map(seeds.map(({ name, text }) => {
    const r = simpledraw.fromOfp(text)
    return [name, r.ok ? silentElements(parseOfp(text), r.simpledraw, r.reportText).map(silentKey).sort() : undefined]
  }))
}

// How each seed imports otherwise than `frozen` says: one that is refused, one with an
// element missing that is not frozen or frozen and not missing, and a frozen seed there
// is none of.
export function seedDifferences (frozen: ReadonlyMap<string, readonly string[]>, now: ReadonlyMap<string, readonly string[] | undefined>): string[] {
  const out: string[] = []
  for (const [name, keys] of now) {
    if (keys === undefined) { out.push(`${name} is refused`); continue }
    const was = new Set(frozen.get(name) ?? [])
    const more = keys.filter(k => !was.has(k))
    const fewer = [...was].filter(k => !keys.includes(k))
    if (more.length > 0) out.push(`${name} loses ${more.join(', ')}, which ${EXCUSED_FILE} does not excuse`)
    if (fewer.length > 0) out.push(`${name} no longer loses ${fewer.join(', ')}, which ${EXCUSED_FILE} excuses`)
  }
  for (const name of frozen.keys()) if (!now.has(name)) out.push(`${EXCUSED_FILE} names ${name}, which is not a seed`)
  return out
}

// The files each way starts from, and for the import how each seed imports otherwise than
// EXCUSED_FILE says. An import seed's `excused` is what that file says, never what the
// converter under test loses: what a changed file loses is judged but for those.
export function seedsFor (root: string, way: Way): Seed[] {
  return seedsAndProblems(root, way).seeds
}

// A seed that cannot be built: the run cannot start, so it did not run.
class SeedsNotBuilt extends Error {}

function seedFiles (root: string, way: Way): { name: string, text: string }[] {
  try {
    return buildSeedFiles(root, way)
  } catch (e) {
    throw new SeedsNotBuilt(`the ${way} seeds cannot be built: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function buildSeedFiles (root: string, way: Way): { name: string, text: string }[] {
  const samples = [...samplePaths(root)].map(([n, rel]) => ({ name: `sample ${n}`, text: fs.readFileSync(path.join(root, rel), 'utf8') }))
  if (way === 'export') return samples
  const out: { name: string, text: string }[] = []
  const add = (name: string, text: string): void => { out.push({ name, text }) }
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

function seedsAndProblems (root: string, way: Way): { seeds: Seed[], problems: string[] } {
  const files = seedFiles(root, way)
  if (way === 'export') return { seeds: files.map(f => ({ ...f, excused: new Set<string>() })), problems: [] }
  const frozen = readExcused(root)
  return { seeds: files.map(f => ({ ...f, excused: new Set(frozen.get(f.name) ?? []) })), problems: seedDifferences(frozen, excusedNow(files)) }
}

export function fuzz (root: string, way: Way, count: number, seed: number, first = 0, onFinding?: (f: Finding) => void): FuzzRun {
  const { seeds, problems } = seedsAndProblems(root, way)
  if (seeds.length === 0) throw new Error(`no ${way} seeds`)
  const run: FuzzRun = { tried: 0, refused: 0, judged: 0, elements: 0, seedProblems: problems, findings: [] }
  for (let index = first; index < first + count; index++) {
    const input = makeInput(seeds, seed, index, way)
    const r = way === 'export' ? tryExport(input.text) : tryImport(input.text, input.judged, new Set([...input.seed.excused, ...input.excused]), input.bytes)
    run.tried++
    if (input.judged) run.judged++
    if (input.element) run.elements++
    if (r.refused) run.refused++
    if (r.problem !== undefined) {
      const f = { index, from: input.from, what: r.problem, input: input.text }
      run.findings.push(f)
      onFinding?.(f)
    }
  }
  return run
}

function main (): number {
  try {
    return runMain()
  } catch (e) {
    if (!(e instanceof SeedsNotBuilt)) throw e
    console.error(`fuzz: ${e.message}`)
    return 2
  }
}

function runMain (): number {
  let values
  try {
    values = parseArgs({ options: { way: { type: 'string' }, count: { type: 'string', default: '1000' }, seed: { type: 'string', default: '1' }, first: { type: 'string', default: '0' }, out: { type: 'string' }, 'write-excused': { type: 'boolean', default: false } } }).values
  } catch (e) {
    console.error(`fuzz: ${(e as Error).message}`)
    return 2
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  if (values['write-excused']) {
    const now = excusedNow(seedFiles(root, 'import'))
    const refused = [...now].filter(([, k]) => k === undefined).map(([n]) => n)
    if (refused.length > 0) {
      console.error(`fuzz: seeds refused, so nothing is written: ${refused.join(', ')}`)
      return 1
    }
    fs.writeFileSync(path.join(root, EXCUSED_FILE), JSON.stringify(Object.fromEntries([...now].filter(([, k]) => k!.length > 0)), null, 2) + '\n')
    console.log(`wrote ${EXCUSED_FILE}`)
    return 0
  }
  const way = values.way
  const count = Number(values.count)
  const seed = Number(values.seed)
  const first = Number(values.first)
  if ((way !== 'export' && way !== 'import') || !Number.isInteger(count) || count < 1 || !Number.isInteger(seed) || !Number.isInteger(first) || first < 0) {
    console.error('usage: node tools/fuzz.ts --way export|import [--count <n>] [--seed <n>] [--first <i>] [--out <dir>]')
    return 2
  }
  if (values.out !== undefined) fs.mkdirSync(values.out, { recursive: true })
  const run = fuzz(root, way, count, seed, first, f => {
    console.log(`FAIL ${f.index} (${f.from.slice(0, 200)}): ${f.what}`)
    if (values.out !== undefined) fs.writeFileSync(path.join(values.out, `${way}-${seed}-${f.index}.json`), f.input)
  })
  for (const p of run.seedProblems) console.log(`FAIL seed: ${p}`)
  console.log(`${way}: tried=${run.tried} refused=${run.refused} judged=${run.judged} elements=${run.elements} failed=${run.findings.length} seeds-failed=${run.seedProblems.length} (seed ${seed}, from ${first})`)
  if (run.tried !== count) return 2
  return run.findings.length > 0 || run.seedProblems.length > 0 ? 1 : 0
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
