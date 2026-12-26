// The test runner. Loads every suite under test/suites/, matches the cases they
// provide against the registry, runs them, and prints one line per check and one
// fixed summary line. See DESIGN-NOTES.md, "The test runner".

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DidNotRun, classify, makeCaseContext, type Case, type CaseContext, type Outcome, type Suite } from './case.ts'
import { loadRegistry, type Registry } from './registry.ts'

export interface RunOptions {
  root: string
  slow: boolean
  // Called with each output line as soon as it is known, so a run cut short has
  // already shown what it did.
  emit?: (line: string) => void
  caseTimeoutMs?: number
  // Called as each case starts, so an error that surfaces later can name it.
  onCaseStart?: (id: string) => void
  // Awaited after the last case and before the summary; the lines it returns
  // (errors no case caught) are counted in the summary like any other.
  beforeSummary?: () => Promise<CheckLine[]>
}

// A case that has not settled by then did not run. Generous, because the slow
// suite's cases cover a whole sample each.
export const CASE_TIMEOUT_MS = { normal: 120_000, slow: 900_000 }

export interface CheckLine {
  outcome: Outcome
  id: string
  reason?: string
}

export interface RunResult {
  lines: CheckLine[]
  summary: { ran: number, passed: number, failed: number, didnotrun: number }
  slowRegistered: number
  exitCode: 0 | 1 | 2
  output: string
}

const LABEL: Record<Outcome, string> = { pass: 'PASS', fail: 'FAIL', didnotrun: 'DIDNOTRUN' }

// A reason may span lines (a self-test quotes the output it checked); its
// continuation lines are indented so they can never read as a check line.
export function formatLine (l: CheckLine): string {
  const reason = l.reason ? `: ${l.reason.replace(/\r?\n/g, '\n    ')}` : ''
  return `${LABEL[l.outcome]} ${l.id}${reason}`
}

export function formatSummary (s: RunResult['summary']): string {
  return `ran=${s.ran} passed=${s.passed} failed=${s.failed} didnotrun=${s.didnotrun}`
}

export const SUITES_DIR = 'test/suites'

export async function runChecks (opts: RunOptions): Promise<RunResult> {
  const lines = emittingList(opts.emit)
  const timeoutMs = opts.caseTimeoutMs ?? (opts.slow ? CASE_TIMEOUT_MS.slow : CASE_TIMEOUT_MS.normal)
  let slowRegistered = 0

  let registry: Registry
  try {
    registry = loadRegistry(opts.root)
  } catch (e) {
    lines.push({ outcome: 'didnotrun', id: 'harness/registry', reason: `cannot load the registry: ${(e as Error).message}` })
    return finish(lines, opts.slow, 0, opts)
  }

  // Load suites. A suite that cannot load did not run, whatever its checks are.
  const provided = new Map<string, Case>()
  const twice = new Set<string>()
  const dir = path.join(opts.root, SUITES_DIR)
  let files: string[] = []
  try {
    files = fs.readdirSync(dir).filter(f => f.endsWith('.ts')).sort()
  } catch (e) {
    lines.push({ outcome: 'didnotrun', id: 'harness/suites', reason: `cannot list ${SUITES_DIR}: ${(e as Error).message}` })
  }
  for (const f of files) {
    let cases: Case[]
    try {
      const mod = await import(pathToFileURL(path.join(dir, f)).href) as { default?: Suite }
      if (typeof mod.default !== 'function') throw new Error('no default export function')
      cases = await mod.default({ root: opts.root })
      if (!Array.isArray(cases)) throw new Error('the suite did not return a list of cases')
    } catch (e) {
      lines.push({ outcome: 'didnotrun', id: `suite:${f}`, reason: `the suite failed to load: ${(e as Error).message}` })
      continue
    }
    for (const c of cases) {
      if (provided.has(c.id)) twice.add(c.id)
      else provided.set(c.id, c)
    }
  }
  if (files.length > 0 && provided.size === 0 && !lines.some(l => l.outcome === 'didnotrun')) {
    lines.push({ outcome: 'didnotrun', id: 'harness/cases', reason: 'the suites provided no cases at all' })
  }

  for (const id of [...twice].sort()) {
    lines.push({ outcome: 'fail', id, reason: 'this case id is provided more than once' })
  }
  for (const id of [...provided.keys()].sort()) {
    if (!(id in registry) && !twice.has(id)) lines.push({ outcome: 'fail', id, reason: 'a suite provides this case, but it has no registry entry' })
  }

  for (const id of Object.keys(registry).sort()) {
    if (twice.has(id)) continue
    const e = registry[id]
    const isSlow = e.suite === 'slow'
    if (isSlow !== opts.slow) continue
    if (isSlow) slowRegistered++
    const c = provided.get(id)
    if (!c) {
      lines.push({ outcome: 'didnotrun', id, reason: 'registered, but no suite provides it' })
      continue
    }
    const ctx = makeCaseContext(opts.root)
    let outcome: Outcome = 'pass'
    let reason: string | undefined
    try {
      opts.onCaseStart?.(id)
      await runWithTimeout(c, ctx, timeoutMs)
    } catch (err) {
      ({ outcome, reason } = classify(err))
    }
    const min = e.min ?? 0
    if (outcome === 'pass' && min > 0 && (ctx.items ?? 0) < min) {
      outcome = 'didnotrun'
      reason = ctx.items === undefined
        ? `min is ${min}, and the case reported no count`
        : `covered ${ctx.items} items, fewer than min ${min}`
    }
    lines.push({ outcome, id, reason })
  }

  return finish(lines, opts.slow, slowRegistered, opts)
}

function emittingList (emit: RunOptions['emit']): CheckLine[] {
  const lines: CheckLine[] = []
  if (!emit) return lines
  const push = lines.push.bind(lines)
  lines.push = (...ls: CheckLine[]) => {
    for (const l of ls) emit(formatLine(l))
    return push(...ls)
  }
  return lines
}

async function runWithTimeout (c: Case, ctx: CaseContext, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new DidNotRun(`the case did not finish within ${ms / 1000} s`)), ms)
  })
  try {
    await Promise.race([Promise.resolve().then(() => c.run(ctx)), expiry])
  } finally {
    clearTimeout(timer)
  }
}

async function finish (lines: CheckLine[], slow: boolean, slowRegistered: number, opts: RunOptions): Promise<RunResult> {
  const emit = opts.emit
  if (opts.beforeSummary) lines.push(...await opts.beforeSummary())
  const count = (o: Outcome) => lines.filter(l => l.outcome === o).length
  const passed = count('pass')
  const failed = count('fail')
  const didnotrun = count('didnotrun')
  const summary = { ran: passed + failed, passed, failed, didnotrun }

  let exitCode: 0 | 1 | 2
  if (failed > 0) exitCode = 1
  else if (didnotrun > 0) exitCode = 2
  else if (summary.ran === 0) exitCode = slow && slowRegistered === 0 ? 0 : 2
  else exitCode = 0

  const out: string[] = lines.map(formatLine)
  const tail: string[] = []
  if (summary.ran === 0 && exitCode === 2) tail.push('NOTHING RAN: a run in which no check ran did not run')
  tail.push(formatSummary(summary))
  if (emit) for (const t of tail) emit(t)
  out.push(...tail)
  return { lines, summary, slowRegistered, exitCode, output: out.join('\n') + '\n' }
}

export const LINE_RE = /^(PASS|FAIL|DIDNOTRUN) (\S+?)(?:: |$)/
