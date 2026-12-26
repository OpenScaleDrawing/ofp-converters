// Each import fixture's repairs: what the file got wrong and the import put right,
// each line with the elements it names, and the elements it dropped with their
// reasons, compared with the fixture's oracle. The whole SimpleDraw file and report are compared later in the build,
// once the import arranges the drawing. Every fixture also shows that nothing was
// left for OFP's checks to find after the repairs, and that SimpleDraw would load
// what was written; a rejected file is refused with the oracle's reason.

import fs from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { Awaiting, DidNotRun, check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { IMPORT_FIXTURES } from '../lib/fixture-ids.ts'
import { ofpPackageRoot } from '../lib/ofp-package.ts'
import { importOfp, type ImportOptions, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const DIR = 'test/fixtures/import'
const STAGE2 = 'test/fixtures/stage2'
const show = (v: unknown): string => JSON.stringify(v)

// A stage 2 output without the converter's extension, as another tool would hold
// it: every `extensions.simpledraw` removed, at the top level and on each element.
export function stripped (v: Json): Json {
  if (Array.isArray(v)) return v.map(stripped)
  if (!isJsonObject(v)) return v
  const out: JsonObject = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === 'extensions' && isJsonObject(x)) {
      const rest: JsonObject = {}
      for (const [ns, y] of Object.entries(x)) if (ns !== 'simpledraw') rest[ns] = stripped(y)
      out[k] = rest
    } else out[k] = stripped(x)
  }
  return out
}

// A fixture's own input file: OFP's JSON, or a package (a zip holding `plan.json`
// and its assets). Undefined where its input is kept elsewhere.
const OWN_INPUTS = ['input.ofp.json', 'input.ofp.zip'] as const
function ownInput (root: string, id: string): string | undefined {
  const own = OWN_INPUTS.map(f => `${DIR}/${id}/${f}`).filter(f => fs.existsSync(path.join(root, f)))
  if (own.length > 1) throw new DidNotRun(`${id} has two inputs, ${own.join(' and ')}`)
  return own[0]
}

// What a fixture's input and output are called in its report.
export function fixtureNames (root: string, id: string): { input: string, output: string } {
  return { input: ownInput(root, id)?.endsWith('.zip') === true ? `${id}.ofp.zip` : `${id}.ofp.json`, output: `${id}.json` }
}

// The OFP file of a fixture's input: the input itself, or a package's `plan.json`.
export function fixtureDocument (c: CaseContext, root: string, id: string): Json {
  const bytes = fixtureInput(c, root, id)
  const plan = ownInput(root, id)?.endsWith('.zip') === true ? unpacked(bytes, id)['plan.json'] : bytes
  return c.parseJson(new TextDecoder().decode(plan), `${id}'s input`) as Json
}

function unpacked (bytes: Uint8Array, id: string): Record<string, Uint8Array> {
  let entries: Record<string, Uint8Array>
  try { entries = unzipSync(bytes) } catch (e) { throw new DidNotRun(`${id}'s input is not a zip: ${(e as Error).message}`) }
  if (entries['plan.json'] === undefined) throw new DidNotRun(`${id}'s input has no plan.json`)
  return entries
}

// The import of a fixture's input: of a package, its `plan.json`, with the package's files.
export function importInput (input: string | Uint8Array, options: ImportOptions = {}): ImportResult {
  if (typeof input === 'string' || !(input[0] === 0x50 && input[1] === 0x4b)) return importOfp(input, options)
  const entries = unpacked(input, options.names?.input ?? 'the package')
  return importOfp(entries['plan.json'], { ...options, assets: name => (Object.hasOwn(entries, name) ? entries[name] : undefined) })
}

// A fixture's input, as bytes: its own (a package's are the zip's), an OFP example or
// conformance file from the pinned package, a stage 2 output stripped of the converter's extension, or an
// LLM-written file the registry names as an outside input.
export function fixtureInput (c: CaseContext, root: string, id: string): Uint8Array {
  const own = ownInput(root, id)
  if (own !== undefined) return new Uint8Array(c.readFixture(own))
  const pkg = ofpPackageRoot()
  let m = /^conformance-(.+)$/.exec(id)
  if (m) return new Uint8Array(fs.readFileSync(path.join(pkg, 'conformance', `${m[1]}.json`)))
  m = /^ofp-example-(\d\d)$/.exec(id)
  if (m) {
    const f = fs.readdirSync(path.join(pkg, 'examples')).find(n => n.startsWith(`${m![1]}-`))
    if (f === undefined) fail(`no OFP example ${m[1]}`)
    return new Uint8Array(fs.readFileSync(path.join(pkg, 'examples', f)))
  }
  m = /^stage2-(\d\d)$/.exec(id)
  if (m) {
    const f = fs.readdirSync(path.join(root, STAGE2)).find(n => n.startsWith(`${m![1]}-`) && n.endsWith('.ofp.json'))
    if (f === undefined) fail(`no stage 2 output ${m[1]}`)
    return new TextEncoder().encode(JSON.stringify(stripped(c.readJson(`${STAGE2}/${f}`) as Json)))
  }
  if (id.startsWith('llm-')) {
    const inputs = c.readJson('test/required-inputs.json') as Record<string, { path: string }>
    const rel = inputs[id]?.path
    if (rel === undefined || !fs.existsSync(path.join(root, rel))) throw new Awaiting(`${id}'s input is not committed`, [id])
    return new Uint8Array(c.readFixture(rel))
  }
  fail(`${id} has no input`)
}

interface Oracle {
  repairs: string[]
  dropped: { id: string, reason: string }[]
  refused?: string
  report?: string
}

// A report's Repaired section as written, each line with the ids under it.
function repairedBlock (text: string): string[] {
  const lines = text.split('\n')
  const at = lines.indexOf('Repaired')
  if (at < 0) return []
  const end = lines.indexOf('', at)
  return lines.slice(at + 1, end < 0 ? undefined : end)
}

const keyOf = (d: { id: string, reason: string }): string => `${d.id}\u0000${d.reason}`

// Each LLM-written file the registry names: present (or awaited), an OFP file by
// its version string, from the corpus image the registry records, and imported.
function llmFiles (s: SuiteContext): Case {
  return {
    id: 'llm/files',
    run (c) {
      const inputs = c.readJson('test/required-inputs.json') as Record<string, { path: string, source: string, imageSha256: string }>
      const corpus = c.readJson('test/fixtures/llm/corpus.json') as { files: { slug: string, sha256: string }[] }
      const ids = IMPORT_FIXTURES['LLM-written']
      const missing = ids.filter(id => inputs[id] === undefined || !fs.existsSync(path.join(s.root, inputs[id].path)))
      if (missing.length > 0) throw new Awaiting(`LLM-written files not committed: ${missing.join(', ')}`, missing)
      for (const id of ids) {
        const { path: rel, source, imageSha256 } = inputs[id]
        const image = corpus.files.find(f => f.slug === source)
        check(image !== undefined && image.sha256 === imageSha256, `${id}: its image ${source} is not the corpus's ${show(image?.sha256)}`)
        const doc = c.readJson(rel)
        check(isJsonObject(doc) && typeof doc.openfloorplan === 'string', `${id} is not an OFP file`)
        const r = importOfp(new Uint8Array(c.readFixture(rel)))
        if (!r.ok) fail(`${id}: the import failed: ${r.reason}`)
        c.count(1)
      }
    }
  }
}

export default function suite (s: SuiteContext): Case[] {
  const ids = Object.values(IMPORT_FIXTURES).flat()
  return [llmFiles(s), ...ids.map((id): Case => ({
    id: `import/${id}/repairs`,
    run (c) {
      const oracle = c.readJson(`${DIR}/${id}/oracle.json`) as Oracle
      const r = importInput(fixtureInput(c, s.root, id), { names: fixtureNames(s.root, id) })
      if (oracle.refused !== undefined) {
        check(!r.ok, `${id} was imported, not refused`)
        const refused = r.report.sections.find(x => x.title === 'Refused')?.lines.map(l => l.text) ?? []
        check(refused.length === 1 && refused[0].startsWith(`${oracle.refused};`), `${id} was refused with ${show(refused)}, expected ${show(oracle.refused)}`)
        c.count(1)
        return
      }
      if (!r.ok) fail(`${id}: the import failed: ${r.reason}`)
      const repaired = r.report.sections.find(x => x.title === 'Repaired')?.lines.map(l => l.text) ?? []
      check(show(repaired) === show(oracle.repairs), `${id}: repaired ${show(repaired)}, expected ${show(oracle.repairs)}`)
      // The elements each line names, as the oracle's report lists them.
      if (oracle.report === undefined) fail(`${id}: the oracle has no report to compare the repairs' ids with`)
      check(show(repairedBlock(r.reportText)) === show(repairedBlock(oracle.report)), `${id}: repaired, with ids, ${show(repairedBlock(r.reportText))}, expected ${show(repairedBlock(oracle.report))}`)
      const got = r.notes.droppedElements.map(d => ({ id: d.id, reason: d.reason }))
      const a = got.map(keyOf).sort()
      const b = oracle.dropped.map(keyOf).sort()
      check(show(a) === show(b), `${id}: dropped ${show(got)}, expected ${show(oracle.dropped)}`)
      check(r.notes.problems.length === 0 && !r.reportText.includes('The converter found a problem'), `${id}: OFP's checks still find ${show(r.notes.problems)}`)
      const load = loadCheckProblems(r.simpledraw)
      check(load.length === 0, `${id}: SimpleDraw would not load the result as written: ${load.join('; ')}`)
      c.count(1)
    }
  }))]
}
