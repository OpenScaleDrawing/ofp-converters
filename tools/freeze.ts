// Freezes an import fixture: writes the converter's SimpleDraw file and report as
// the fixture's `expected.json` and `expected.loss-report.txt`, but only where the
// import agrees with every value, the move, the canvas and the report its
// `oracle.json` states, OFP's checks find nothing left to repair, and SimpleDraw's
// load would accept the file. The candidate is the converter's; what makes it
// trustworthy is the oracle it agrees with, which a person reviews, and the load in
// SimpleDraw at a sitting, which covers every field the oracle does not state.
//
//   node tools/freeze.ts [<fixture id> …] [--write] [--force]   (npm run freeze)
//
// With no ids, every import fixture that has no `expected.json` yet. Without
// `--write` it only says what it would freeze and why not; with it, it writes.
// An existing expected file is replaced only with `--force`. Refused fixtures
// (the oracle says the input is refused) have nothing to freeze; a fixture whose
// compare check is not yet in scope, or whose oracle still describes kinds this
// build does not convert, is not frozen.
//
// Writing changes the import manifest, so run `npm run manifest -- import`
// afterwards; both the new files and the manifest then need their review records.
//
// Exit codes: 0 every fixture named could be frozen (or, without ids, the run
// finished, whatever it found: it lists what it would freeze, and why not the
// rest); 1 a fixture named disagrees with its oracle, or was skipped, so was not
// frozen; 2 did not run.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { makeCaseContext } from '../test/lib/case.ts'
import { IMPORT_FIXTURES } from '../test/lib/fixture-ids.ts'
import { NO_VALUES } from '../test/lib/oracle-form.ts'
import { loadBuildStep, loadRegistry } from '../test/lib/registry.ts'
import { againstOracle, landingLater, reportBody, type Oracle } from '../test/suites/arrange.ts'
import { fixtureInput, fixtureNames } from '../test/suites/import-repairs.ts'
import { importOfp } from '../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../src/simpledraw/import/loadcheck.ts'

const DIR = 'test/fixtures/import'

export type Verdict =
  | { id: string, outcome: 'freeze', file: string, report: string }
  | { id: string, outcome: 'skip' | 'disagrees', reason: string }

// `importer` is the converter's import; a test gives another.
export function judge (root: string, id: string, importer: typeof importOfp = importOfp): Verdict {
  const c = makeCaseContext(root)
  const s = { root, buildStep: loadBuildStep(root) }
  const oracle = c.readJson(`${DIR}/${id}/oracle.json`) as Oracle
  const compare = loadRegistry(root)[`import/${id}/compare`]
  if (compare === undefined || compare.from > s.buildStep) return { id, outcome: 'skip', reason: `its compare check is not in scope at build step ${s.buildStep}` }
  if (oracle.refused !== undefined) return { id, outcome: 'skip', reason: 'its oracle says the input is refused, so there is no file to freeze' }
  const later = landingLater(c, s, id)
  if (later.length > 0) return { id, outcome: 'skip', reason: `its oracle describes ${later.length} element${later.length === 1 ? '' : 's'} of kinds this build does not convert yet` }
  const r = importer(fixtureInput(c, root, id), { names: fixtureNames(root, id) })
  const problems = againstOracle(oracle, r, later, Object.hasOwn(NO_VALUES, id))
  if (r.ok) {
    if (r.notes.problems.length > 0) problems.push(`OFP's checks still find ${JSON.stringify(r.notes.problems)}`)
    const load = loadCheckProblems(r.simpledraw)
    if (load.length > 0) problems.push(`SimpleDraw would not load it: ${load.join('; ')}`)
  }
  if (problems.length > 0 || !r.ok) return { id, outcome: 'disagrees', reason: problems.join('; ') || 'the import failed' }
  return { id, outcome: 'freeze', file: JSON.stringify(r.simpledraw, null, 2) + '\n', report: reportBody(r.reportText) }
}

export interface FreezeRun {
  root: string
  ids: readonly string[]
  // Whether the ids were named on the command line, rather than taken as every
  // fixture not yet frozen.
  named: boolean
  write: boolean
  force: boolean
  log: (line: string) => void
  judge?: (root: string, id: string) => Verdict
}

// Judges each fixture, and with `write` freezes those that agree. Returns the exit
// code the header gives.
export function freeze (run: FreezeRun): 0 | 1 | 2 {
  const judgeOne = run.judge ?? judge
  let code: 0 | 1 | 2 = 0
  let written = 0
  for (const id of run.ids) {
    let v: Verdict
    try {
      v = judgeOne(run.root, id)
    } catch (e) {
      run.log(`DID NOT RUN  ${id}: ${(e as Error).message}`)
      code = 2
      continue
    }
    if (v.outcome !== 'freeze') {
      run.log(`${v.outcome === 'skip' ? 'SKIP ' : 'DISAGREES'}  ${id}: ${v.reason}`)
      if (run.named && code === 0) code = 1
      continue
    }
    const exp = path.join(run.root, DIR, id, 'expected.json')
    const rep = path.join(run.root, DIR, id, 'expected.loss-report.txt')
    if (!run.write) { run.log(`WOULD FREEZE  ${id}`); continue }
    if (!run.force && (fs.existsSync(exp) || fs.existsSync(rep))) { run.log(`KEPT  ${id}: already frozen (use --force to replace)`); continue }
    fs.writeFileSync(exp, v.file)
    fs.writeFileSync(rep, v.report)
    written++
    run.log(`FROZE  ${id}`)
  }
  if (run.write && written > 0) run.log(`froze ${written}; now run npm run manifest -- import, and have the files and the manifest reviewed`)
  return code
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let ids: string[]
  let named = false
  let write = false
  let force = false
  try {
    const { values, positionals } = parseArgs({ options: { write: { type: 'boolean', default: false }, force: { type: 'boolean', default: false } }, allowPositionals: true })
    write = values.write
    force = values.force
    const all = Object.values(IMPORT_FIXTURES).flat().filter(id => fs.existsSync(path.join(root, DIR, id, 'oracle.json')))
    const known = new Set<string>(all)
    const unknown = positionals.filter(p => !known.has(p))
    if (unknown.length > 0) throw new Error(`no import fixture ${unknown.join(', ')}`)
    named = positionals.length > 0
    ids = named ? positionals : all.filter(id => !fs.existsSync(path.join(root, DIR, id, 'expected.json')))
  } catch (e) {
    console.log(`DID NOT RUN  ${(e as Error).message}; usage: node tools/freeze.ts [<fixture id> …] [--write] [--force]`)
    process.exit(2)
  }
  process.exitCode = freeze({ root, ids, named, write, force, log: line => console.log(line) })
}
