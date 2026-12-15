// The gate: `npm run gate -- --through <N>`. Runs `npm test` and `npm run
// test:slow` as child processes, reads their check and summary lines, and checks
// the rules that must hold before build step N is called done. See
// DESIGN-NOTES.md, "The gate".

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { LINE_RE, SUMMARY_RE } from './runner.ts'
import { MANIFEST_ROOTS, manifestPath, sha256File } from './manifest.ts'
import {
  LAST_STEP, PATHS, loadBaseline, loadBuildStep, loadRegistry, loadRequiredInputs, matchesAny, readJsonFile,
  type Baseline, type Registry, type RequiredInputs
} from './registry.ts'

export interface ChildResult {
  code: number | null
  stdout: string
}

export interface GateOptions {
  root: string
  through: number
  base?: string
  git?: string
  runChild?: (slow: boolean) => ChildResult
}

export type RuleId = '1' | '2' | '3' | '3b' | '4' | '5' | '6' | '7' | '8'

export interface Verdict {
  rule: RuleId
  title: string
  ok: boolean
  problems: string[]
}

export interface GateResult {
  verdicts: Verdict[]
  printed: string[]
  exitCode: 0 | 1 | 2
  output: string
}

export const REVIEW_PASS_FILES = [
  'test/expected/stage2-differences.json',
  'test/expected/ofp-defaults.json',
  'test/expected/fingerprints.json',
  'test/expected/stacking.json'
]
export const SAMPLE_38 = 'test/fixtures/simpledraw/samples/38-l-stair-parts.json'

export type ReviewClass = 'Diarmid' | 'review-pass'

// Whose review a path needs: the project owner's for anything inside an import
// case folder and for sample 38 (he loads them in SimpleDraw); the step's review
// pass for everything else, the import manifest included.
export function reviewClass (p: string): ReviewClass {
  if (p === SAMPLE_38) return 'Diarmid'
  if (/^test\/fixtures\/import\/[^/]+\/.+/.test(p)) return 'Diarmid'
  return 'review-pass'
}

interface ReviewRecord {
  reviewed?: { sha256?: string, by?: string, date?: string }
  loaded?: { sha256?: string, date?: string }
  inputSha256?: string
}
type ReviewStatus = Record<string, ReviewRecord>

interface Parsed {
  lines: Array<{ outcome: string, id: string, raw: string }>
  summary?: { ran: number, failed: number, didnotrun: number }
}

function parseChild (stdout: string): Parsed {
  const lines: Parsed['lines'] = []
  let summary: Parsed['summary']
  for (const raw of stdout.split(/\r?\n/)) {
    const m = LINE_RE.exec(raw)
    if (m) lines.push({ outcome: m[1], id: m[2], raw })
    const s = SUMMARY_RE.exec(raw)
    if (s) summary = { ran: Number(s[1]), failed: Number(s[3]), didnotrun: Number(s[4]) }
  }
  return { lines, summary }
}

function gitRunner (root: string, bin: string) {
  return (args: string[]): { ok: boolean, out: string, err: string } => {
    const r = spawnSync(bin, ['-C', root, ...args], { encoding: 'utf8' })
    if (r.error) return { ok: false, out: '', err: r.error.message }
    return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '').trim() }
  }
}

export function defaultRunChild (root: string): (slow: boolean) => ChildResult {
  return slow => {
    const args = [path.join(root, 'test/run.ts'), '--root', root]
    if (slow) args.push('--slow')
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return { code: r.status, stdout: (r.stdout ?? '') + (r.error ? `\n${r.error.message}` : '') }
  }
}

export function runGate (opts: GateOptions): GateResult {
  const N = opts.through
  const root = opts.root
  const printed: string[] = []
  const verdicts: Verdict[] = []
  const verdict = (rule: RuleId, title: string, problems: string[]) => verdicts.push({ rule, title, ok: problems.length === 0, problems })

  let registry: Registry, baseline: Baseline, inputs: RequiredInputs, step: number
  try {
    registry = loadRegistry(root)
    baseline = loadBaseline(root)
    inputs = loadRequiredInputs(root)
    step = loadBuildStep(root)
  } catch (e) {
    const output = `GATE DID NOT RUN: cannot load the registry: ${(e as Error).message}\n`
    return { verdicts, printed, exitCode: 2, output }
  }
  const git = gitRunner(root, opts.git ?? 'git')
  const runChild = opts.runChild ?? defaultRunChild(root)
  const inScope = (id: string) => registry[id].from <= N

  // Rule 1
  verdict('1', `build step ≥ ${N}`, step >= N ? [] : [`test/build-step.json says ${step}`])

  // Children
  const normal = runChild(false)
  const slow = runChild(true)
  const pn = parseChild(normal.stdout)
  const ps = parseChild(slow.stdout)

  // Rule 2
  {
    const problems: string[] = []
    const seen = new Map<string, number>()
    for (const l of [...pn.lines, ...ps.lines]) seen.set(l.id, (seen.get(l.id) ?? 0) + 1)
    for (const [id, n] of seen) if (n > 1) problems.push(`${id} appears in ${n} check lines`)
    for (const l of [...pn.lines, ...ps.lines]) {
      if (l.outcome !== 'PASS') problems.push(l.raw)
    }
    const passed = new Set([...pn.lines, ...ps.lines].filter(l => l.outcome === 'PASS').map(l => l.id))
    for (const id of Object.keys(registry)) {
      if (inScope(id) && !passed.has(id)) problems.push(`${id} (from ${registry[id].from}) did not pass`)
    }
    verdict('2', `every check with from ≤ ${N} passed, nothing failed or did not run`, dedupe(problems))
  }

  // Rules 3 and 3b
  {
    const problems: string[] = []
    const minProblems: string[] = []
    for (const [id, base] of Object.entries(baseline.checks)) {
      if (base.from > N) continue
      const cur = registry[id]
      if (!cur) { problems.push(`${id} (baseline from ${base.from}) is no longer registered`); continue }
      if (cur.from > N) problems.push(`${id}: baseline from ${base.from}, now ${cur.from}`)
      else if (cur.from > base.from) printed.push(`DEFERRED within the gate: ${id} ${base.from} → ${cur.from}: ${cur.deferred ?? '(no reason)'}`)
    }
    for (const [id, cur] of Object.entries(registry)) {
      const base = baseline.checks[id]
      if (!base || cur.from > N) continue
      if ((cur.min ?? 0) < (base.min ?? 0)) minProblems.push(`${id}: min ${cur.min ?? 0}, baseline ${base.min ?? 0}${cur.minReason ? ` (reason given: ${cur.minReason})` : ''}`)
    }
    verdict('3', `no check with baseline from ≤ ${N} moved beyond ${N}`, problems)
    verdict('3b', `no check with from ≤ ${N} has a min below its baseline`, minProblems)
  }

  // Rule 4
  {
    const problems: string[] = []
    const byStep = new Map<number, string[]>()
    for (const [id, e] of Object.entries(registry)) {
      if (e.from <= N) continue
      byStep.set(e.from, [...(byStep.get(e.from) ?? []), id])
      if (N >= LAST_STEP && !matchesAny(id, baseline.phaseC)) problems.push(`${id} (from ${e.from}) is pending and matches no phase C pattern`)
    }
    for (const s of [...byStep.keys()].sort((a, b) => a - b)) {
      const ids = byStep.get(s)!.sort()
      printed.push(`PENDING step ${s}: ${ids.length} checks`)
      for (const id of ids) printed.push(`  ${id}`)
    }
    verdict('4', 'every pending check belongs to the next build', problems)
  }

  // Rule 5
  {
    const problems: string[] = []
    const present = (id: string) => inputs[id] !== undefined && fs.existsSync(path.join(root, inputs[id].path))
    const needed = new Set<string>()
    for (const [id, e] of Object.entries(registry)) if (inScope(id)) for (const n of e.needs ?? []) needed.add(n)
    for (const n of [...needed].sort()) if (!present(n)) problems.push(`external input ${n} is absent`)
    const llm = registry['llm/files']
    if (llm && inScope('llm/files')) {
      const count = Object.keys(inputs).filter(k => k.startsWith('llm-') && present(k)).length
      if (count < (llm.min ?? 0)) problems.push(`${count} LLM files present, llm/files needs at least ${llm.min}`)
    }
    verdict('5', 'every external input in scope is present', problems)
  }

  // Rule 6
  verdict('6', 'review status', reviewStatusProblems(root, registry, N, git, printed))

  // Rule 7
  {
    const problems: string[] = []
    if (!pn.summary) problems.push('npm test printed no summary line')
    if (!ps.summary) problems.push('npm run test:slow printed no summary line')
    else {
      if (ps.summary.ran < 1) problems.push('npm run test:slow ran nothing (ran=0)')
      if (ps.summary.failed !== 0) problems.push(`npm run test:slow: failed=${ps.summary.failed}`)
      if (ps.summary.didnotrun !== 0) problems.push(`npm run test:slow: didnotrun=${ps.summary.didnotrun}`)
    }
    if (slow.code !== 0) problems.push(`npm run test:slow exited ${slow.code}`)
    verdict('7', 'both runs reported, and the slow run ran and passed', problems)
  }

  // Rule 8
  let baselineSha = '(unreadable)'
  try { baselineSha = sha256File(path.join(root, PATHS.baseline)) } catch {}
  verdict('8', 'the baseline was committed once and is unchanged', baselineProblems(git, opts.base ?? 'main'))

  const out: string[] = []
  out.push(`Gate --through ${N}`)
  for (const v of verdicts) {
    out.push(`rule ${v.rule} ${v.ok ? 'PASS' : 'FAIL'}: ${v.title}`)
    for (const p of v.problems.slice(0, 50)) out.push(`  - ${p}`)
    if (v.problems.length > 50) out.push(`  - … and ${v.problems.length - 50} more`)
  }
  out.push(`baseline SHA-256: ${baselineSha}`)
  out.push(...printed)
  const ok = verdicts.every(v => v.ok)
  out.push(ok ? 'GATE PASS' : `GATE FAIL: rules ${verdicts.filter(v => !v.ok).map(v => v.rule).join(', ')}`)
  return { verdicts, printed, exitCode: ok ? 0 : 1, output: out.join('\n') + '\n' }
}

function dedupe (xs: string[]): string[] {
  return [...new Set(xs)]
}

function baselineProblems (git: ReturnType<typeof gitRunner>, base: string): string[] {
  const mb = git(['merge-base', 'HEAD', base])
  if (!mb.ok) return [`git merge-base HEAD ${base} failed: ${mb.err || 'no git'}`]
  const log = git(['log', '--format=%H', `${mb.out.trim()}..HEAD`, '--', PATHS.baseline])
  if (!log.ok) return [`git log failed: ${log.err}`]
  const commits = log.out.split('\n').filter(Boolean)
  if (commits.length !== 1) return [`${PATHS.baseline} is touched by ${commits.length} commits since the branch left ${base}; it must be exactly one`]
  const diff = git(['diff', '--quiet', commits[0], '--', PATHS.baseline])
  if (!diff.ok) return [`the working tree's ${PATHS.baseline} differs from commit ${commits[0].slice(0, 12)}${diff.err ? ` (${diff.err})` : ''}`]
  return []
}

function readReviewStatus (root: string): ReviewStatus | undefined {
  try {
    return readJsonFile(root, PATHS.reviewStatus) as ReviewStatus
  } catch {
    return undefined
  }
}

function fileSha (root: string, rel: string): string | undefined {
  try { return sha256File(path.join(root, rel)) } catch { return undefined }
}

function reviewStatusProblems (root: string, registry: Registry, N: number, git: ReturnType<typeof gitRunner>, printed: string[]): string[] {
  const problems: string[] = []
  const rs = readReviewStatus(root)
  if (!rs) return [`cannot read ${PATHS.reviewStatus}`]
  const inScope = Object.keys(registry).filter(id => registry[id].from <= N)

  const required = new Set<string>()
  for (const id of inScope) for (const f of registry[id].files ?? []) required.add(f)
  for (const f of REVIEW_PASS_FILES) required.add(f)
  for (const r of MANIFEST_ROOTS) if (registry[`manifest/${r}`] && registry[`manifest/${r}`].from <= N) required.add(manifestPath(r))
  const sample38InScope = inScope.some(id => id.startsWith('sample/38/'))
  if (sample38InScope) required.add(SAMPLE_38)

  for (const p of [...required].sort()) {
    const sha = fileSha(root, p)
    if (sha === undefined) { problems.push(`${p} is missing`); continue }
    const rec = rs[p]?.reviewed
    if (!rec) { problems.push(`${p} has no review record`); continue }
    if (rec.sha256 !== sha) problems.push(`${p} changed since its review (record ${String(rec.sha256).slice(0, 12)}, file ${sha.slice(0, 12)})`)
  }

  // Load records: every import fixture in scope, and sample 38.
  const fixtures = new Set<string>()
  for (const id of inScope) {
    const m = /^import\/([^/]+)\/(repairs|compare)$/.exec(id)
    if (m) fixtures.add(m[1])
  }
  for (const f of [...fixtures].sort()) {
    const oracle = `test/fixtures/import/${f}/oracle.json`
    let refused = false
    try { refused = (JSON.parse(fs.readFileSync(path.join(root, oracle), 'utf8')) as { refused?: unknown }).refused !== undefined } catch {}
    const loaded = rs[oracle]?.loaded
    if (!loaded) { problems.push(`import fixture ${f} has no load record`); continue }
    if (refused) {
      if (loaded.sha256 !== 'refused') problems.push(`import fixture ${f} is a rejection, but its load record is not "refused"`)
    } else {
      const exp = fileSha(root, `test/fixtures/import/${f}/expected.json`)
      if (exp === undefined) problems.push(`import fixture ${f} has no expected.json`)
      else if (loaded.sha256 !== exp) problems.push(`import fixture ${f}: its load record is not the current expected.json's hash`)
    }
  }
  if (sample38InScope) {
    const sha = fileSha(root, SAMPLE_38)
    const loaded = rs[SAMPLE_38]?.loaded
    if (!loaded) problems.push('sample 38 has no load record')
    else if (loaded.sha256 !== sha) problems.push('sample 38\'s load record is not its current hash')
  }

  // Who may write each record.
  for (const [p, rec] of Object.entries(rs)) {
    const cls = reviewClass(p)
    if (rec.reviewed && rec.reviewed.by !== cls) problems.push(`${p}: reviewed by "${rec.reviewed.by}", but its path needs "${cls}"`)
    if (rec.loaded && cls !== 'Diarmid') problems.push(`${p}: has a load record, but only the project owner's paths are loaded`)
  }

  problems.push(...sittingPrints(root, rs, git, printed))
  return problems
}

// What the project owner's sittings recorded, and every record of his that no
// sitting commit holds, so a record re-stamped by an agent shows in the output.
function sittingPrints (root: string, rs: ReviewStatus, git: ReturnType<typeof gitRunner>, printed: string[]): string[] {
  const problems: string[] = []
  let sittings: Record<string, string> = {}
  if (fs.existsSync(path.join(root, PATHS.sittings))) {
    try { sittings = readJsonFile(root, PATHS.sittings) as Record<string, string> } catch (e) {
      return [`cannot read ${PATHS.sittings}: ${(e as Error).message}`]
    }
  }
  const keys = Object.keys(sittings)
  if (!keys.length) printed.push('SITTINGS: none recorded yet')
  const atSitting = new Map<string, ReviewStatus>()
  const seen = new Set<string>()
  for (const k of keys) {
    const commit = sittings[k]
    const show = git(['show', `${commit}:${PATHS.reviewStatus}`])
    const info = git(['log', '-1', '--format=%cs %s', commit])
    if (!show.ok || !info.ok) { problems.push(`sitting ${k}: cannot read commit ${commit}`); continue }
    let rsAt: ReviewStatus
    try { rsAt = JSON.parse(show.out) } catch { problems.push(`sitting ${k}: ${PATHS.reviewStatus} at ${commit} is not JSON`); continue }
    atSitting.set(k, rsAt)
    let first = 0
    for (const [p, r] of Object.entries(rsAt)) {
      const key = `${p} ${JSON.stringify(r)}`
      if (!seen.has(key)) { seen.add(key); first++ }
    }
    printed.push(`SITTING ${k}: ${commit.slice(0, 12)} ${info.out.trim()}; ${first} records first appear in it`)
  }

  for (const [p, rec] of Object.entries(rs)) {
    const owners = rec.reviewed?.by === 'Diarmid' || rec.loaded !== undefined || reviewClass(p) === 'Diarmid'
    if (!owners) continue
    const held = [...atSitting.values()].some(at => {
      const a = at[p]
      if (!a) return false
      return JSON.stringify(a.reviewed) === JSON.stringify(rec.reviewed) && JSON.stringify(a.loaded) === JSON.stringify(rec.loaded)
    })
    if (!held) printed.push(`NOT IN ANY SITTING: ${p} (${[rec.reviewed ? `reviewed by ${rec.reviewed.by}` : '', rec.loaded ? 'loaded' : ''].filter(Boolean).join(', ')})`)
  }

  const latest = keys[keys.length - 1]
  if (latest !== undefined) {
    const show = git(['show', `${sittings[latest]}:${manifestPath('import')}`])
    let then: Record<string, string> = {}
    if (show.ok) { try { then = JSON.parse(show.out) } catch {} }
    let now: Record<string, string> = {}
    try { now = readJsonFile(root, manifestPath('import')) as Record<string, string> } catch {}
    for (const f of [...new Set([...Object.keys(then), ...Object.keys(now)])].sort()) {
      if (!f.includes('/')) continue
      if (then[f] !== now[f]) printed.push(`IMPORT INPUT CHANGED SINCE SITTING ${latest}: ${f}`)
    }
  }
  return problems
}

