// The test runner. Loads every suite under test/suites/, matches the cases they
// provide against the registry, runs the ones in scope, and prints one line per
// check and one fixed summary line. See DESIGN-NOTES.md, "The test runner".

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { classify, makeCaseContext, type Case, type Outcome, type Suite } from './case.ts'
import {
  loadBuildStep, loadRegistry, loadRequiredInputs, type Registry, type RequiredInputs
} from './registry.ts'

export interface RunOptions {
  root: string
  slow: boolean
}

export interface CheckLine {
  outcome: Outcome
  id: string
  reason?: string
}

export interface RunResult {
  lines: CheckLine[]
  pendingByStep: Map<number, number>
  summary: { ran: number, passed: number, failed: number, didnotrun: number, awaiting: number, pending: number }
  slowInScope: number
  exitCode: 0 | 1 | 2
  output: string
}

const LABEL: Record<Outcome, string> = { pass: 'PASS', fail: 'FAIL', didnotrun: 'DIDNOTRUN', awaiting: 'AWAITING' }

// A reason may span lines (a self-test quotes the output it checked); its
// continuation lines are indented so they can never read as a check line.
export function formatLine (l: CheckLine): string {
  const reason = l.reason ? `: ${l.reason.replace(/\r?\n/g, '\n    ')}` : ''
  return `${LABEL[l.outcome]} ${l.id}${reason}`
}

export function formatSummary (s: RunResult['summary']): string {
  return `ran=${s.ran} passed=${s.passed} failed=${s.failed} didnotrun=${s.didnotrun} awaiting=${s.awaiting} pending=${s.pending}`
}

export const SUITES_DIR = 'test/suites'

export async function runChecks (opts: RunOptions): Promise<RunResult> {
  const lines: CheckLine[] = []
  const pendingByStep = new Map<number, number>()
  let slowInScope = 0

  let registry: Registry
  let step: number
  let inputs: RequiredInputs
  try {
    registry = loadRegistry(opts.root)
    step = loadBuildStep(opts.root)
    inputs = loadRequiredInputs(opts.root)
  } catch (e) {
    lines.push({ outcome: 'didnotrun', id: 'harness/registry', reason: `cannot load the registry: ${(e as Error).message}` })
    return finish(lines, pendingByStep, opts.slow, 0)
  }

  // Load suites. A suite that cannot load did not run, whatever its checks' scope.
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
      cases = await mod.default({ root: opts.root, buildStep: step })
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
    if (e.from > step) {
      pendingByStep.set(e.from, (pendingByStep.get(e.from) ?? 0) + 1)
      continue
    }
    if (isSlow) slowInScope++
    const missing = (e.needs ?? []).filter(n => {
      const input = inputs[n]
      return !input || !fs.existsSync(path.join(opts.root, input.path))
    })
    if (missing.length) {
      lines.push({ outcome: 'awaiting', id, reason: `needs ${missing.join(', ')}` })
      continue
    }
    const c = provided.get(id)
    if (!c) {
      lines.push({ outcome: 'didnotrun', id, reason: 'in scope, but no suite provides it' })
      continue
    }
    const ctx = makeCaseContext(opts.root)
    let outcome: Outcome = 'pass'
    let reason: string | undefined
    try {
      await c.run(ctx)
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

  return finish(lines, pendingByStep, opts.slow, slowInScope)
}

function finish (lines: CheckLine[], pendingByStep: Map<number, number>, slow: boolean, slowInScope: number): RunResult {
  const count = (o: Outcome) => lines.filter(l => l.outcome === o).length
  const passed = count('pass')
  const failed = count('fail')
  const didnotrun = count('didnotrun')
  const awaiting = count('awaiting')
  const pending = [...pendingByStep.values()].reduce((a, b) => a + b, 0)
  const summary = { ran: passed + failed, passed, failed, didnotrun, awaiting, pending }

  let exitCode: 0 | 1 | 2
  if (failed > 0) exitCode = 1
  else if (didnotrun > 0) exitCode = 2
  else if (summary.ran === 0) exitCode = slow && slowInScope === 0 ? 0 : 2
  else exitCode = 0

  const out: string[] = lines.map(formatLine)
  for (const s of [...pendingByStep.keys()].sort((a, b) => a - b)) {
    out.push(`PENDING step ${s}: ${pendingByStep.get(s)} checks`)
  }
  if (summary.ran === 0 && exitCode === 2) out.push('NOTHING RAN: a run in which no check ran did not run')
  out.push(formatSummary(summary))
  return { lines, pendingByStep, summary, slowInScope, exitCode, output: out.join('\n') + '\n' }
}

export const SUMMARY_RE = /^ran=(\d+) passed=(\d+) failed=(\d+) didnotrun=(\d+) awaiting=(\d+) pending=(\d+)$/
export const LINE_RE = /^(PASS|FAIL|DIDNOTRUN|AWAITING) (\S+?)(?:: |$)/
