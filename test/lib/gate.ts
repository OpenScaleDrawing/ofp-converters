// The gate: `npm run gate -- --through <N>`. Runs `npm test` and `npm run
// test:slow` as child processes, reads their check and summary lines, and checks
// the rules that must hold before build step N is called done. See
// DESIGN-NOTES.md, "The gate".

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { printable } from '../../src/simpledraw/report/format.ts'
import { WHOLE_FROM } from './fixture-ids.ts'
import { LINE_RE, SUMMARY_RE } from './runner.ts'
import { MANIFEST_ROOTS, manifestPath, sha256, sha256File } from './manifest.ts'
import {
  LAST_STEP, MAX_STEP, PATHS, baselineLosses, loadBaseline, loadBuildStep, loadRegistry, loadRequiredInputs, matchesAny, readJsonFile, removedForReason,
  type Baseline, type Entry, type Registry, type RequiredInputs
} from './registry.ts'

export interface ChildResult {
  code: number | null
  stdout: string
}

export interface GateOptions {
  root: string
  through: number
  git?: string
  // Stands in for the two runs, in self-tests.
  runChild?: (slow: boolean) => ChildResult
  // The step gate's own, so that it does not ask git again what the gate asked.
  ask?: Git
}

// What the branch is measured against for rule 8: main as the remote has it now,
// asked of the remote itself (git ls-remote), because any local ref, origin/main
// included, can be moved so that a second commit editing the baseline falls
// outside the range. Not an option, for the same reason. If the remote cannot be
// reached, or its commit has not been fetched, rule 8 did not run.
export const BASE_REMOTE = 'origin'
export const BASE_BRANCH = 'refs/heads/main'
export const BASE_REF = `${BASE_REMOTE}/main`

// The baseline's SHA-256, recorded when the baseline was reviewed, in a file of its
// own. Rule 8 compares the baseline with it, so a baseline rewritten anywhere in the
// branch's history still fails unless this file changes too, which shows in review.
export const BASELINE_PIN = 'test/baseline.sha256'

// Each child run may take this long before the gate gives up on it.
export const CHILD_TIMEOUT_MS = 3 * 60 * 60 * 1000

export type RuleId = '1' | '2' | '3' | '3b' | '4' | '5' | '6a' | '6b' | '7' | '8'

export interface Verdict {
  rule: RuleId
  title: string
  ok: boolean
  // Nothing the rule could check is wrong, but part of it could not be checked. It
  // is not a pass: the gate fails, exit 2 if nothing else failed.
  didNotRun?: boolean
  problems: string[]
  // What could not be checked, and why; never mixed with the problems.
  notChecked: string[]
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

// The wording of the problems that `gate:step` expects by name, so that both write
// one text.
export const PROBLEM = {
  noReview: (p: string): string => `${p} has no review record`,
  staleReview: (p: string, recorded: unknown, now: string): string => `${p} changed since its review (record ${String(recorded).slice(0, 12)}, file ${now.slice(0, 12)})`,
  noLoad: (fixture: string): string => `import fixture ${fixture} has no load record`,
  sample38NoLoad: 'sample 38 has no load record'
} as const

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

interface Summary { ran: number, passed: number, failed: number, didnotrun: number, awaiting: number }

interface Parsed {
  lines: Array<{ outcome: string, id: string, raw: string }>
  summary?: Summary
  summaries: number
  summaryLast: boolean
}

function parseChild (stdout: string): Parsed {
  const lines: Parsed['lines'] = []
  let summary: Summary | undefined
  let summaries = 0
  let lastNonEmpty = ''
  for (const raw of stdout.split(/\r?\n/)) {
    if (raw.trim() !== '') lastNonEmpty = raw
    const m = LINE_RE.exec(raw)
    if (m) lines.push({ outcome: m[1], id: m[2], raw })
    const s = SUMMARY_RE.exec(raw)
    if (s) {
      summaries++
      summary = { ran: Number(s[1]), passed: Number(s[2]), failed: Number(s[3]), didnotrun: Number(s[4]), awaiting: Number(s[5]) }
    }
  }
  return { lines, summary, summaries, summaryLast: SUMMARY_RE.test(lastNonEmpty) }
}

// A child run's own report: exactly one summary line, last, agreeing with the
// check lines above it, and the exit code the runner gives that outcome. Exit 2,
// where the summary says why, is checks that did not run, not a failure.
function childProblems (name: string, child: ChildResult, p: Parsed, notChecked: string[]): string[] {
  const problems: string[] = []
  if (child.code === 2 && p.summary !== undefined && p.summary.didnotrun > 0) notChecked.push(`${name} exited 2: ${p.summary.didnotrun} did not run`)
  else if (child.code !== 0) problems.push(`${name} exited ${child.code === null ? 'without an exit code (killed or timed out)' : child.code}`)
  if (!p.summary) return [...problems, `${name} printed no summary line`]
  if (p.summaries > 1) problems.push(`${name} printed ${p.summaries} summary lines`)
  if (!p.summaryLast) problems.push(`${name}'s summary line is not its last line`)
  const n = (label: string) => p.lines.filter(l => l.outcome === label).length
  const s = p.summary
  const want: Summary = { ran: n('PASS') + n('FAIL'), passed: n('PASS'), failed: n('FAIL'), didnotrun: n('DIDNOTRUN'), awaiting: n('AWAITING') }
  for (const k of Object.keys(want) as Array<keyof Summary>) {
    if (s[k] !== want[k]) problems.push(`${name}'s summary says ${k}=${s[k]}, its check lines give ${want[k]}`)
  }
  return problems
}

// The gate runs unattended: git must fail rather than ask for credentials.
const NO_PROMPT = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

export type Git = (args: string[], input?: string) => { ok: boolean, out: string, err: string }
type GitRaw = (args: string[]) => { ok: boolean, out: Buffer, err: string }

// Asks git, and each question once: nothing here changes the repository, so while one
// gate looks at it the answer to the same question is the same.
export function gitRunner (root: string, bin: string): Git {
  const asked = new Map<string, ReturnType<Git>>()
  return (args, input) => {
    const key = [...args, input ?? ''].join('\0')
    let answer = asked.get(key)
    if (answer === undefined) {
      const r = spawnSync(bin, ['-C', root, ...args], { encoding: 'utf8', env: NO_PROMPT, input, maxBuffer: 1024 * 1024 * 1024 })
      answer = r.error ? { ok: false, out: '', err: r.error.message } : { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '').trim() }
      asked.set(key, answer)
    }
    return answer
  }
}

function gitRawRunner (root: string, bin: string): GitRaw {
  return (args: string[]) => {
    const r = spawnSync(bin, ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024, env: NO_PROMPT })
    if (r.error) return { ok: false, out: Buffer.alloc(0), err: r.error.message }
    return { ok: r.status === 0, out: r.stdout ?? Buffer.alloc(0), err: (r.stderr ?? Buffer.alloc(0)).toString('utf8').trim() }
  }
}

// The two runs, side by side: they share nothing. If the process that starts them
// fails, neither has an exit code or any output, which rule 7 refuses.
export function runBoth (root: string, limitMs = CHILD_TIMEOUT_MS): { normal: ChildResult, slow: ChildResult } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofpc-runs-'))
  try {
    const results = path.join(dir, 'results.json')
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./run-both.ts', import.meta.url)), root, String(limitMs), results], { encoding: 'utf8', timeout: limitMs + 60_000 })
    try {
      return JSON.parse(fs.readFileSync(results, 'utf8')) as { normal: ChildResult, slow: ChildResult }
    } catch {
      const none = { code: null, stdout: `the two runs were not started: ${r.error?.message ?? r.stderr}` }
      return { normal: none, slow: none }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function runGate (opts: GateOptions): GateResult {
  const N = opts.through
  const root = opts.root
  const printed: string[] = []
  const verdicts: Verdict[] = []
  const verdict = (rule: RuleId, title: string, problems: string[], notChecked: string[] = []) =>
    verdicts.push({ rule, title, ok: problems.length === 0 && notChecked.length === 0, didNotRun: (problems.length === 0 && notChecked.length > 0) || undefined, problems, notChecked })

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
  const git = opts.ask ?? gitRunner(root, opts.git ?? 'git')
  const gitRaw = gitRawRunner(root, opts.git ?? 'git')
  const inScope = (id: string) => registry[id].from <= N

  // Rule 1
  verdict('1', `build step ≥ ${N}`, step >= N ? [] : [`test/build-step.json says ${step}`])

  // Children
  const { normal, slow } = opts.runChild ? { normal: opts.runChild(false), slow: opts.runChild(true) } : runBoth(root)
  const pn = parseChild(normal.stdout)
  const ps = parseChild(slow.stdout)

  // Rule 2
  {
    const problems: string[] = []
    const notChecked: string[] = []
    const seen = new Map<string, number>()
    for (const l of [...pn.lines, ...ps.lines]) seen.set(l.id, (seen.get(l.id) ?? 0) + 1)
    for (const [id, n] of seen) if (n > 1) problems.push(`${id} appears in ${n} check lines`)
    for (const l of [...pn.lines, ...ps.lines]) {
      if (l.outcome !== 'PASS') (l.outcome === 'FAIL' ? problems : notChecked).push(l.raw)
    }
    // One that said it did not run is listed as that, once.
    const unrun = new Set([...pn.lines, ...ps.lines].filter(l => l.outcome === 'DIDNOTRUN' || l.outcome === 'AWAITING').map(l => l.id))
    const passed = new Set([...pn.lines, ...ps.lines].filter(l => l.outcome === 'PASS').map(l => l.id))
    for (const id of Object.keys(registry)) {
      if (inScope(id) && !passed.has(id) && !unrun.has(id)) problems.push(`${id} (from ${registry[id].from}) did not pass`)
    }
    verdict('2', `every check with from ≤ ${N} passed, nothing failed or did not run`, dedupe(problems), dedupe(notChecked))
  }

  // Rules 3 and 3b
  {
    const problems: string[] = []
    const notChecked: string[] = []
    const minProblems: string[] = []
    let removed = new Map<string, string>()
    try {
      const reasons = removedForReason(root, registry, baseline)
      removed = reasons.removed
      problems.push(...reasons.problems)
    } catch (e) {
      notChecked.push((e as Error).message)
    }
    for (const [id, reason] of removed) printed.push(removalLine(id, baseline.checks[id], registry, reason))
    for (const [id, base] of Object.entries(baseline.checks)) {
      if (base.from > N) continue
      const cur = registry[id]
      if (!cur) {
        if (!removed.has(id)) problems.push(`${id} (baseline from ${base.from}) is no longer registered`)
        continue
      }
      if (cur.from > N) problems.push(`${id}: baseline from ${base.from}, now ${cur.from}`)
      else if (cur.from > base.from) printed.push(`DEFERRED within the gate: ${id} ${base.from} → ${cur.from}: ${printable(cur.deferred ?? '(no reason)')}`)
    }
    for (const [id, cur] of Object.entries(registry)) {
      const base = baseline.checks[id]
      if (!base || cur.from > N) continue
      if ((cur.min ?? 0) < (base.min ?? 0)) minProblems.push(`${id}: min ${cur.min ?? 0}, baseline ${base.min ?? 0}${cur.minReason ? ` (reason given: ${cur.minReason})` : ''}`)
    }
    verdict('3', `no check with baseline from ≤ ${N} moved beyond ${N}, or was removed without a reason`, problems, notChecked)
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
    verdict('5', 'every external input a check in scope names (needs), and the LLM files llm/files requires, are present', problems)
  }

  // Rule 6: the agents' work, and the project owner's.
  const rs = reviewStatusProblems(root, registry, N, git, printed)
  verdict('6a', 'the agents\' work is reviewed and complete, and no record of the project owner\'s was made without him', rs.agents, rs.agentsNotChecked)
  verdict('6b', 'the project owner has reviewed and loaded what is his', rs.owner, rs.ownerNotChecked)

  // Rule 7
  {
    const notChecked: string[] = []
    const problems = [...childProblems('npm test', normal, pn, notChecked), ...childProblems('npm run test:slow', slow, ps, notChecked)]
    if (ps.summary) {
      if (ps.summary.ran < 1) problems.push('npm run test:slow ran nothing (ran=0)')
      if (ps.summary.failed !== 0) problems.push(`npm run test:slow: failed=${ps.summary.failed}`)
      if (ps.summary.didnotrun !== 0) notChecked.push(`npm run test:slow: didnotrun=${ps.summary.didnotrun}`)
    }
    verdict('7', 'both runs reported and exited 0, and the slow run ran and passed', dedupe(problems), dedupe(notChecked))
  }

  // Rule 8
  let baselineSha = '(unreadable)'
  try { baselineSha = sha256File(path.join(root, PATHS.baseline)) } catch {}
  const r8 = baselineRule(git, gitRaw, baselineSha, root)
  verdict('8', 'the baseline was committed once, and is unchanged and keeps what main\'s holds', r8.problems, r8.notChecked)

  const out: string[] = []
  out.push(`Gate --through ${N}`)
  for (const v of verdicts) {
    out.push(`rule ${v.rule} ${v.ok ? 'PASS' : v.didNotRun ? 'DIDNOTRUN' : 'FAIL'}: ${v.title}`)
    for (const p of v.problems.slice(0, 50)) out.push(`  - ${p}`)
    if (v.problems.length > 50) out.push(`  - … and ${v.problems.length - 50} more`)
    for (const p of v.notChecked.slice(0, 50)) out.push(`  - did not run: ${p}`)
    if (v.notChecked.length > 50) out.push(`  - did not run: … and ${v.notChecked.length - 50} more`)
  }
  out.push(`baseline SHA-256: ${baselineSha}`)
  out.push(...r8.info)
  out.push(...printed)
  const ok = verdicts.every(v => v.ok)
  const failed = verdicts.some(v => v.problems.length > 0)
  out.push(ok ? 'GATE PASS' : `GATE FAIL: ${verdictLine(verdicts)}`)
  return { verdicts, printed, exitCode: ok ? 0 : failed ? 1 : 2, output: out.join('\n') + '\n' }
}

// `rules 6b; did not run: rules 8`: the rules that failed, then those that could not
// be checked, or not wholly.
export function verdictLine (verdicts: readonly Verdict[]): string {
  const rules = (vs: readonly Verdict[]): string => `rules ${vs.map(v => v.rule).join(', ')}`
  const failed = verdicts.filter(v => v.problems.length > 0)
  const unrun = verdicts.filter(v => v.notChecked.length > 0)
  return [failed.length > 0 ? rules(failed) : '', unrun.length > 0 ? `did not run: ${rules(unrun)}` : ''].filter(Boolean).join('; ')
}

function dedupe (xs: string[]): string[] {
  return [...new Set(xs)]
}

// Rule 8. The baseline is written on this branch in a commit of its own and never
// touched again. Where main already holds one, from an earlier build, a commit is
// not needed; if there is one, what it writes must hold everything main's does
// (see baselineLosses). Two anchors, each enough on its own to show an edit: the commits
// that touch the file since the branch left BASE_REF (exactly one), and the
// file's SHA-256 now against its SHA-256 in that one commit. The base, the merge
// base, the baseline commit and both hashes are printed, so a reader can compare
// them with the values recorded when the baseline was reviewed.
function baselineRule (git: Git, gitRaw: GitRaw, fileSha: string, root: string): { problems: string[], notChecked: string[], info: string[] } {
  const info: string[] = []
  const problems: string[] = []
  const didNotRun = (why: string) => ({ problems, notChecked: [why], info })
  const done = () => ({ problems, notChecked: [], info })

  // The pin first: it needs no git, and holds even if the history was rewritten.
  let pin: string | undefined
  try { pin = fs.readFileSync(path.join(root, BASELINE_PIN), 'utf8').trim() } catch {}
  if (pin === undefined) problems.push(`${BASELINE_PIN} is missing; it holds the baseline's reviewed SHA-256`)
  else if (!/^[0-9a-f]{64}$/.test(pin)) problems.push(`${BASELINE_PIN} does not hold a SHA-256`)
  else {
    info.push(`rule 8 pinned baseline SHA-256 (${BASELINE_PIN}): ${pin}`)
    if (pin !== fileSha) problems.push(`${PATHS.baseline} (SHA-256 ${fileSha.slice(0, 12)}) differs from the pinned SHA-256 ${pin.slice(0, 12)}`)
  }

  const remote = git(['ls-remote', '--exit-code', BASE_REMOTE, BASE_BRANCH])
  if (!remote.ok) return didNotRun(`cannot ask ${BASE_REMOTE} for ${BASE_BRANCH}${remote.err ? ` (${remote.err})` : ''}`)
  const baseSha = remote.out.trim().split(/\s+/)[0]
  if (!/^[0-9a-f]{40}$/.test(baseSha)) return didNotRun(`${BASE_REMOTE} gave no commit for ${BASE_BRANCH}`)
  info.push(`rule 8 base: ${BASE_REMOTE} ${BASE_BRANCH} = ${baseSha}`)
  const known = git(['cat-file', '-e', `${baseSha}^{commit}`])
  if (!known.ok) return didNotRun(`${BASE_REMOTE}'s main (${baseSha.slice(0, 12)}) is not in this repository; fetch and run the gate again`)
  const ancestor = git(['merge-base', '--is-ancestor', baseSha, 'HEAD'])
  if (!ancestor.ok) {
    if (ancestor.err) return didNotRun(`git merge-base --is-ancestor failed: ${ancestor.err}`)
    problems.push(`${BASE_REMOTE}'s main (${baseSha.slice(0, 12)}) is not an ancestor of HEAD; merge it first`)
    return done()
  }
  const mbSha = baseSha
  info.push(`rule 8 merge base: ${mbSha}`)

  const inBase = git(['ls-tree', '--name-only', mbSha, '--', PATHS.baseline])
  if (!inBase.ok) return didNotRun(`git ls-tree at the merge base failed: ${inBase.err}`)
  const mainHolds = inBase.out.trim() !== ''
  let mainsSha: string | undefined
  if (mainHolds) {
    const shown = gitRaw(['show', `${mbSha}:${PATHS.baseline}`])
    if (!shown.ok) return didNotRun(`cannot read ${PATHS.baseline} at ${mbSha.slice(0, 12)}: ${shown.err}`)
    mainsSha = sha256(shown.out)
    info.push(`rule 8 main's baseline SHA-256: ${mainsSha}`)
    let mains: Baseline, now: Baseline
    try {
      mains = JSON.parse(shown.out.toString('utf8')) as Baseline
      now = loadBaseline(root)
    } catch (e) {
      return didNotRun(`cannot compare ${PATHS.baseline} with main's: ${(e as Error).message}`)
    }
    const { losses, changes } = baselineLosses(mains, now)
    for (const l of losses) problems.push(`${PATHS.baseline} loses what main's holds: ${l}`)
    for (const c of changes) info.push(`rule 8 CHANGED from main's baseline: ${c}`)
  }

  const touched = commitsTouching(git, `${mbSha}..HEAD`, [PATHS.baseline])
  if ('err' in touched) return didNotRun(`git log failed: ${touched.err}`)
  const commits = touched.commits
  if (commits.length === 0 && mainHolds) {
    info.push('rule 8 baseline commit: none on this branch; it is main\'s')
    if (mainsSha !== fileSha) problems.push(`${PATHS.baseline} (SHA-256 ${fileSha.slice(0, 12)}) differs from main's (${mainsSha!.slice(0, 12)}), and no commit changes it`)
    return done()
  }
  if (commits.length === 0) {
    problems.push(`no commit since the merge base touches ${PATHS.baseline}`)
    return done()
  }
  const first = commits[0]
  info.push(`rule 8 baseline commit: ${first.sha} ${first.subject}`)
  for (const later of commits.slice(1)) {
    problems.push(`${PATHS.baseline} is touched again by ${later.sha.slice(0, 12)} ${later.subject}; only its first commit may touch it`)
  }
  const shown = gitRaw(['show', `${first.sha}:${PATHS.baseline}`])
  if (!shown.ok) return didNotRun(`cannot read ${PATHS.baseline} at ${first.sha.slice(0, 12)}: ${shown.err}`)
  const committedSha = sha256(shown.out)
  info.push(`rule 8 baseline SHA-256 in that commit: ${committedSha}`)
  if (committedSha !== fileSha) {
    problems.push(`${PATHS.baseline} now (SHA-256 ${fileSha.slice(0, 12)}) differs from its baseline commit (${committedSha.slice(0, 12)})`)
  }
  return done()
}

export interface Touch { sha: string, date: string, subject: string, merge: boolean, files: { path: string, blob: string, added: boolean }[] }

// The commits in a range that change any of these paths, oldest first, over the full
// history: by default git leaves out a side branch whose change a merge did not take,
// or took whole, and an edit brought in that way would not show. A merge counts only
// where its own content is none of its parents'.
export function commitsTouching (git: Git, range: string, paths: readonly string[]): { commits: Touch[] } | { err: string } {
  const r = git(['log', '--reverse', '--topo-order', '--full-history', '-c', '--raw', '--no-abbrev', '--no-renames', '--format=%x01%H%x02%cs%x02%s%x02%P', range, '--', ...paths])
  if (!r.ok) return { err: r.err }
  const commits: Touch[] = []
  for (const block of r.out.split('\x01').slice(1)) {
    const [head, ...lines] = block.split('\n')
    const [sha, date, subject, parents] = head.split('\x02')
    const files: Touch['files'] = []
    for (const l of lines) {
      const m = /^:+[0-7 ]+ ([0-9a-f ]+) ([A-Z]+)\t(.*)$/.exec(l)
      if (m) files.push({ path: m[3], blob: m[1].split(' ').at(-1)!, added: /^A+$/.test(m[2]) })
    }
    if (files.length > 0) commits.push({ sha, date, subject, merge: parents.includes(' '), files })
  }
  return { commits }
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

// Every path whose review rule 6 needs at step N, whoever's it is.
export function requiredPaths (registry: Registry, N: number): string[] {
  const required = new Set<string>(REVIEW_PASS_FILES)
  for (const e of Object.values(registry)) if (e.from <= N) for (const f of e.files ?? []) required.add(f)
  for (const r of MANIFEST_ROOTS) if (registry[`manifest/${r}`] && registry[`manifest/${r}`].from <= N) required.add(manifestPath(r))
  if (sample38InScope(registry, N)) required.add(SAMPLE_38)
  return [...required].sort()
}

// A check removed from the registry: what the baseline held for it, and which reviews and
// loads of the project owner's nothing asks for any more.
function removalLine (id: string, was: Entry, registry: Registry, reason: string): string {
  const alone: Registry = { [id]: was }
  const asked = (r: Registry): string[] => [
    ...requiredPaths(r, MAX_STEP).filter(p => reviewClass(p) === 'Diarmid').map(p => `the review of ${p}`),
    ...importFixturesInScope(r, MAX_STEP).map(f => `the load of import fixture ${f}`),
    ...(sample38InScope(r, MAX_STEP) ? ['the load of sample 38'] : [])
  ]
  const still = new Set(asked(registry))
  const unasked = asked(alone).filter(a => !still.has(a))
  const held = [
    `from ${was.from}`,
    ...(was.min === undefined ? [] : [`min ${was.min}`]),
    ...(was.needs === undefined ? [] : [`needs ${was.needs.join(', ')}`]),
    ...(was.files === undefined ? [] : [`files ${was.files.join(', ')}`])
  ].join('; ')
  return printable(`REMOVED FROM THE BASELINE ${id} (${held}): ${reason}${unasked.length > 0 ? ` NO LONGER ASKED OF THE PROJECT OWNER: ${unasked.join(', ')}` : ''}`)
}

export const sample38InScope = (registry: Registry, N: number): boolean =>
  Object.keys(registry).some(id => id.startsWith('sample/38/') && registry[id].from <= N)

// The import fixtures in scope at step N, by either of their checks.
export function importFixturesInScope (registry: Registry, N: number): string[] {
  const out = new Set<string>()
  for (const [id, e] of Object.entries(registry)) {
    const m = /^import\/([^/]+)\/(repairs|compare)$/.exec(id)
    if (m && e.from <= N) out.add(m[1])
  }
  return [...out].sort()
}

const RECORD_KEYS: Record<string, readonly string[]> = { '': ['reviewed', 'loaded', 'inputSha256'], reviewed: ['sha256', 'by', 'date', 'note'], loaded: ['sha256', 'date'] }

function unknownKeys (rec: ReviewRecord): string[] {
  const out: string[] = []
  for (const [at, allowed] of Object.entries(RECORD_KEYS)) {
    const o = at === '' ? rec : (rec as Record<string, unknown>)[at]
    if (typeof o === 'object' && o !== null) for (const k of Object.keys(o)) if (!allowed.includes(k)) out.push(at === '' ? k : `${at}.${k}`)
  }
  return out
}

interface ReviewProblems {
  // What only the agents can put right: their own reviews, the files that must
  // exist, and any record of the project owner's that he did not make.
  agents: string[]
  agentsNotChecked: string[]
  // What only the project owner can: his reviews and loads.
  owner: string[]
  ownerNotChecked: string[]
}

function reviewStatusProblems (root: string, registry: Registry, N: number, git: Git, printed: string[]): ReviewProblems {
  const agents: string[] = []
  const owner: string[] = []
  const agentsNotChecked: string[] = []
  const rs = readReviewStatus(root)
  if (!rs) {
    const why = `cannot read ${PATHS.reviewStatus}`
    return { agents, agentsNotChecked: [why], owner, ownerNotChecked: [why] }
  }

  // Reviews. A record on one of the owner's paths that another wrote is not his.
  let noReview = 0
  let staleReview = 0
  for (const p of requiredPaths(registry, N)) {
    const sha = fileSha(root, p)
    if (sha === undefined) { agents.push(`${p} is missing`); continue }
    const his = reviewClass(p) === 'Diarmid'
    const rec = rs[p]?.reviewed
    if (!rec || (his && rec.by !== 'Diarmid')) {
      (his ? owner : agents).push(PROBLEM.noReview(p))
      if (his) noReview++
    } else if (rec.sha256 !== sha) {
      (his ? owner : agents).push(PROBLEM.staleReview(p, rec.sha256, sha))
      if (his) staleReview++
    }
  }

  // Load records: every import fixture in scope, and sample 38. Whether or not it
  // is loaded yet, a fixture whose whole file is compared has one to load.
  let noLoad = 0
  let staleLoad = 0
  const stale = (what: string): void => { owner.push(what); staleLoad++ }
  for (const f of importFixturesInScope(registry, N)) {
    const oracle = `test/fixtures/import/${f}/oracle.json`
    let refused = false
    try { refused = (JSON.parse(fs.readFileSync(path.join(root, oracle), 'utf8')) as { refused?: unknown }).refused !== undefined } catch {}
    const exp = fileSha(root, `test/fixtures/import/${f}/expected.json`)
    const report = `test/fixtures/import/${f}/expected.loss-report.txt`
    if (!refused && registry[`import/${f}/compare`]?.from <= N) {
      if (Object.hasOwn(WHOLE_FROM, f) && WHOLE_FROM[f] > N) printed.push(`NOT FROZEN until step ${WHOLE_FROM[f]}, when every kind it holds is converted: import fixture ${f}`)
      else {
        if (exp === undefined) agents.push(`import fixture ${f} has no expected.json`)
        if (fileSha(root, report) === undefined) agents.push(`import fixture ${f} has no expected.loss-report.txt`)
      }
    }
    const loaded = rs[oracle]?.loaded
    if (!loaded) { owner.push(PROBLEM.noLoad(f)); noLoad++; continue }
    if (refused) {
      if (loaded.sha256 !== 'refused') stale(`import fixture ${f} is a rejection, but its load record is not "refused"`)
    } else if (exp === undefined || loaded.sha256 !== exp) stale(`import fixture ${f}: its load record is not the current expected.json's hash`)
  }
  if (sample38InScope(registry, N)) {
    const loaded = rs[SAMPLE_38]?.loaded
    if (!loaded) { owner.push(PROBLEM.sample38NoLoad); noLoad++ } else if (loaded.sha256 !== fileSha(root, SAMPLE_38)) stale('sample 38\'s load record is not its current hash')
  }
  printed.push(`THE PROJECT OWNER'S: reviews missing ${noReview}, out of date ${staleReview}; loads missing ${noLoad}, out of date ${staleLoad}`)

  // Who may write each record, for what, and what one may hold: anything else would
  // stand in the file unread.
  const known = new Set(requiredPaths(registry, MAX_STEP))
  for (const [p, rec] of Object.entries(rs)) {
    if (!known.has(p)) agents.push(`${p}: has a review record, but no check or rule needs one there`)
    for (const k of unknownKeys(rec)) agents.push(`${p}: its review record has a key "${k}", which nothing reads`)
    const cls = reviewClass(p)
    if (rec.reviewed && rec.reviewed.by !== cls) agents.push(`${p}: reviewed by "${rec.reviewed.by}", but its path needs "${cls}"`)
    if (rec.loaded && cls !== 'Diarmid') agents.push(`${p}: has a load record, but only the project owner's paths are loaded`)
  }

  const s = sittingProblems(root, rs, git, printed)
  return { agents: [...agents, ...s.problems], agentsNotChecked: [...agentsNotChecked, ...s.notChecked], owner, ownerNotChecked: [] }
}

// What the project owner's sittings recorded, and every record of his that no
// sitting commit holds: he did not make it, so it fails as the agents' doing.
// Without git, or where a sitting's commit cannot be read, that cannot be checked.
function sittingProblems (root: string, rs: ReviewStatus, git: Git, printed: string[]): { problems: string[], notChecked: string[] } {
  const problems: string[] = []
  const notChecked: string[] = []
  let sittings: Record<string, string> = {}
  if (fs.existsSync(path.join(root, PATHS.sittings))) {
    try { sittings = readJsonFile(root, PATHS.sittings) as Record<string, string> } catch (e) {
      return { problems, notChecked: [`cannot read ${PATHS.sittings}: ${(e as Error).message}`] }
    }
  }
  const keys = Object.keys(sittings)
  if (!keys.length) printed.push('SITTINGS: none recorded yet')
  const atSitting = new Map<string, ReviewStatus>()
  const seen = new Set<string>()
  for (const k of keys) {
    const commit = sittings[k]
    // A name such as HEAD would hold whatever was committed last.
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) { problems.push(`sitting ${k}: ${JSON.stringify(commit)} is not a commit's full hash`); continue }
    const show = git(['show', `${commit}:${PATHS.reviewStatus}`])
    const info = git(['log', '-1', '--format=%cs %s', commit])
    if (!show.ok || !info.ok) { notChecked.push(`sitting ${k}: cannot read commit ${commit}`); continue }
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

  if (notChecked.length === 0) for (const [p, rec] of Object.entries(rs)) {
    const owners = rec.reviewed?.by === 'Diarmid' || rec.loaded !== undefined || reviewClass(p) === 'Diarmid'
    if (!owners) continue
    // Each part of it is one a sitting recorded; a part taken away is only missing.
    const held = (['reviewed', 'loaded', 'inputSha256'] as const).every(part =>
      rec[part] === undefined || [...atSitting.values()].some(at => isDeepStrictEqual(at[p]?.[part], rec[part])))
    if (!held) problems.push(`NOT IN ANY SITTING: ${p} (${[rec.reviewed ? `reviewed by ${rec.reviewed.by}` : '', rec.loaded ? 'loaded' : ''].filter(Boolean).join(', ')})`)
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
  return { problems, notChecked }
}

