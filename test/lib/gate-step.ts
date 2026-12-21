// The gate at the end of a build step: `npm run gate:step -- --through <N>`. While
// the build runs, the gate itself cannot pass: the project owner has not reviewed
// what is his, and files changed since the last review pass wait for the next one.
// This runs the gate, works out from the registry and from git exactly which
// problems those are, and passes on that set of problems and no other: one more is a
// failure, and so is one missing. See DESIGN-NOTES.md, "The step gate".

import fs from 'node:fs'
import path from 'node:path'
import {
  PROBLEM, SAMPLE_38, gitRunner, importFixturesInScope, requiredPaths, reviewClass, runGate, sample38InScope,
  type ChildResult, type GateResult, type RuleId
} from './gate.ts'
import { sha256 } from './manifest.ts'
import { PATHS, loadBuildStep, loadRegistry, readJsonFile, type Registry } from './registry.ts'
import { NotChecked, blobId, branchCut, expectedChanges, filesAt, jsonAt, must, scopeChanges, stampsAndBatches, uncommitted, type Found, type Repo } from './step-changes.ts'

// Which review batch is open: `{ "batch": "<commit>" }`, the full hash of the commit
// it began at. Nothing else about the state is stored. One batch closes when the
// next opens: its files are stamped in a commit of their own, and a later commit sets
// the batch to that one or a later one. `null`, no batch at all, is refused: with
// nothing to measure from, whatever is stamped would pass unnamed.
export const STATE_PATH = 'test/gate-step.json'

export interface StepGateOptions {
  root: string
  through: number
  git?: string
  runChild?: (slow: boolean) => ChildResult
}

export interface StepGateResult {
  // Problems nothing explains, problems that should be there and are not, and what
  // could not be checked, each with its rule.
  unexpected: string[]
  missing: string[]
  didNotRun: string[]
  exitCode: 0 | 1 | 2
  output: string
}

function readBatch (root: string): string | null {
  let v: unknown
  try { v = readJsonFile(root, STATE_PATH) } catch (e) { throw new NotChecked(`cannot read ${STATE_PATH}: ${(e as Error).message}`) }
  const batch = typeof v === 'object' && v !== null ? (v as { batch?: unknown }).batch : undefined
  if (batch === null) return null
  if (typeof batch !== 'string' || !/^[0-9a-f]{40}$/.test(batch)) throw new NotChecked(`${STATE_PATH}: "batch" must be a commit's full hash, or null`)
  return batch
}

// Rule 6a: with a batch open, the review pass still to come on each of the agents'
// files that changed since the batch began, or that first comes into scope at one of
// its steps. What is expected of a file is worked out from its review record as it
// was then, so a file stamped before the batch closes shows as a problem missing.
function reviewsToCome (repo: Repo, registry: Registry, N: number, batch: string, info: string[]): string[] {
  must(repo.git(['cat-file', '-e', `${batch}^{commit}`]), `the commit the open batch began at, ${batch.slice(0, 12)}, is not in this repository`)
  const ancestor = repo.git(['merge-base', '--is-ancestor', batch, 'HEAD'])
  if (!ancestor.ok) throw new NotChecked(`the commit the open batch began at, ${batch.slice(0, 12)}, is not an ancestor of HEAD${ancestor.err ? ` (${ancestor.err})` : ''}`)
  const then = <T>(rel: string): T => jsonAt<T>(repo, batch, rel)
  const step = then<{ step: number }>(PATHS.buildStep).step
  const registryThen = then<Registry>(PATHS.scope)
  const statusThen = then<Record<string, { reviewed?: { sha256?: string } }>>(PATHS.reviewStatus)
  const blobs = filesAt(repo, batch)
  info.push(`open batch: began at ${batch.slice(0, 12)}, ${must(repo.git(['log', '-1', '--format=%cs %s', batch]), 'cannot read the commit the open batch began at')}; its steps are those after ${step}`)

  const wasInScope = new Set(requiredPaths(registryThen, step))
  const out: string[] = []
  for (const p of requiredPaths(registry, N)) {
    if (reviewClass(p) !== 'review-pass') continue
    let bytes: Buffer
    // A missing file is a problem of its own, never one to expect.
    try { bytes = fs.readFileSync(path.join(repo.root, p)) } catch { continue }
    if (blobs.get(p) === blobId(bytes) && wasInScope.has(p)) continue
    const now = sha256(bytes)
    const rec = Object.hasOwn(statusThen, p) ? statusThen[p].reviewed : undefined
    if (rec === undefined) out.push(PROBLEM.noReview(p))
    else if (rec.sha256 !== now) out.push(PROBLEM.staleReview(p, rec.sha256, now))
  }
  return out
}

// Rule 6b: the project owner has reviewed and loaded nothing of what is his.
function ownersProblems (registry: Registry, N: number): string[] {
  const out: string[] = []
  for (const f of importFixturesInScope(registry, N)) out.push(PROBLEM.noReview(`test/fixtures/import/${f}/oracle.json`), PROBLEM.noLoad(f))
  if (sample38InScope(registry, N)) out.push(PROBLEM.noReview(SAMPLE_38), PROBLEM.sample38NoLoad)
  return out
}

export function runStepGate (opts: StepGateOptions): StepGateResult {
  const { root, through } = opts
  const gate: GateResult = runGate(opts)
  const repo: Repo = { root, git: gitRunner(root, opts.git ?? 'git') }
  const unexpected: string[] = []
  const missing: string[] = []
  const didNotRun: string[] = []
  const info: string[] = []
  const expectedLines: string[] = []

  const finish = (): StepGateResult => {
    const out = [gate.output.trimEnd(), '', `Step gate --through ${through}`, ...info, ...expectedLines]
    for (const [label, list] of [['UNEXPECTED', unexpected], ['MISSING', missing], ['DID NOT RUN', didNotRun]] as const) for (const x of list) out.push(`${label} ${x}`)
    const verdict = [
      unexpected.length > 0 ? `${unexpected.length} unexpected` : '',
      missing.length > 0 ? `${missing.length} missing` : '',
      didNotRun.length > 0 ? `did not run: ${didNotRun.length}` : ''
    ].filter(Boolean).join('; ')
    out.push(verdict === '' ? 'STEP GATE PASS' : `STEP GATE FAIL: ${verdict}`)
    const exitCode = unexpected.length + missing.length > 0 ? 1 : didNotRun.length > 0 ? 2 : 0
    return { unexpected, missing, didNotRun, exitCode, output: out.join('\n') + '\n' }
  }
  if (gate.verdicts.length === 0) {
    didNotRun.push('the gate')
    return finish()
  }

  const registry = loadRegistry(root)
  // A rule whose expected problems cannot be worked out did not run, whatever the
  // gate said of it.
  const expected = new Map<RuleId, string[]>()
  const cannotSay = new Set<RuleId>()
  const work = (rule: RuleId, f: () => string[]): void => {
    try {
      expected.set(rule, f())
    } catch (e) {
      if (!(e instanceof NotChecked)) throw e
      didNotRun.push(`rule ${rule}: ${e.message}`)
      cannotSay.add(rule)
    }
  }
  let batch: string | null | undefined
  work('6a', () => {
    batch = readBatch(root)
    if (batch !== null) return reviewsToCome(repo, registry, through, batch, info)
    unexpected.push(`${STATE_PATH}: no batch is open, so nothing says what has changed and not been reviewed; the next batch opens as one closes`)
    return []
  })
  work('6b', () => ownersProblems(registry, through))

  for (const v of gate.verdicts) {
    for (const p of v.notChecked) didNotRun.push(`rule ${v.rule}: ${p}`)
    if (cannotSay.has(v.rule)) continue
    const want = expected.get(v.rule) ?? []
    const left = [...want]
    const matched: string[] = []
    for (const p of v.problems) {
      const i = left.indexOf(p)
      if (i >= 0) matched.push(...left.splice(i, 1))
      else unexpected.push(`rule ${v.rule}: ${p}`)
    }
    // What a rule could not finish checking is not a problem gone missing.
    if (v.notChecked.length === 0) for (const p of left) missing.push(`rule ${v.rule}: expected "${p}", which the gate did not report`)
    if (matched.length === 0) continue
    // The owner's are counted; the agents' are named.
    if (v.rule === '6b') expectedLines.push(`EXPECTED rule 6b: ${matched.length} problems, the reviews and loads only the project owner can make`)
    else for (const p of matched) expectedLines.push(`EXPECTED rule ${v.rule}: ${p}`)
  }

  // Beyond the gate's rules: what the build may not quietly give up.
  const look = (what: string, f: () => Found): void => {
    try {
      const { problems, printed } = f()
      unexpected.push(...problems.map(p => `${what}: ${p}`))
      info.push(...printed)
    } catch (e) {
      if (!(e instanceof NotChecked)) throw e
      didNotRun.push(`${what}: ${e.message}`)
    }
  }
  const step = loadBuildStep(root)
  if (step !== through) unexpected.push(`${PATHS.buildStep} is at step ${step}, and the gate was asked about step ${through}; only the step the build has reached can be passed`)
  look('files', () => ({ problems: uncommitted(repo).map(l => `not committed: ${l}`), printed: [] }))
  let batches: string[] | undefined
  look('reviews', () => {
    const r = stampsAndBatches(repo, branchCut(repo), STATE_PATH)
    batches = r.batches
    return r
  })
  look('checks', () => {
    if (batches === undefined) throw new NotChecked('the batches since the branch was cut are not known')
    return scopeChanges(repo, registry, typeof batch === 'string' ? [...batches, batch] : batches)
  })
  look('expected results', () => {
    if (typeof batch !== 'string') throw new NotChecked('no batch is open to measure them from')
    return expectedChanges(repo, batch)
  })

  // The project owner has held no sitting yet, so a recorded one was made for him.
  if (fs.existsSync(path.join(root, PATHS.sittings))) {
    try {
      const s = readJsonFile(root, PATHS.sittings)
      const n = typeof s === 'object' && s !== null ? Object.keys(s) : [String(s)]
      if (n.length > 0) unexpected.push(`${PATHS.sittings} records a sitting (${n.join(', ')}); there has been none`)
    } catch (e) {
      didNotRun.push(`${PATHS.sittings}: ${(e as Error).message}`)
    }
  }
  return finish()
}
