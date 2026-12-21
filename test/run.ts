// npm test (and npm run test:slow): run every registered check in scope.
// Exit 0 pass, 1 fail, 2 did not run.
//
// Each line is printed as soon as it is known. Three things keep a run that went
// wrong from looking clean:
// - An error no case caught (a rejected promise nothing awaited, a throw from a
//   timer) is a FAIL line of its own, `harness/unhandled`. Before the summary the
//   runner yields to let pending callbacks run, so such errors are counted in it.
//   One that surfaces after the summary is still printed and sets a non-zero exit,
//   and the summary is then no longer the last line, which the gate refuses.
// - If the process exits before the runner has printed its own summary (a case
//   called process.exit, or the event loop emptied while a case was still waiting),
//   the exit hook reports the run as did not run.
// - After the summary the process ends on its own, so late timers still fire; if
//   work a case left behind keeps it alive past LEFTOVER_LIMIT_MS, that is did not run.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { LINE_RE, formatLine, formatSummary, runChecks, type CheckLine } from './lib/runner.ts'

const LEFTOVER_LIMIT_MS = 30_000
const DRAIN_TURNS = 3

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    slow: { type: 'boolean', default: false },
    'case-timeout-ms': { type: 'string' }
  }
})

const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const caseTimeoutMs = values['case-timeout-ms'] === undefined ? undefined : Number(values['case-timeout-ms'])

const counts = { pass: 0, fail: 0, didnotrun: 0, awaiting: 0 }
let summaryWritten = false
let currentCase: string | undefined
const unhandled: CheckLine[] = []

function out (line: string): void {
  // Synchronous, so nothing printed is lost if a case ends the process.
  fs.writeSync(1, line + '\n')
}

function emit (line: string): void {
  const m = LINE_RE.exec(line)
  if (m) {
    const label = m[1]
    if (label === 'PASS') counts.pass++
    else if (label === 'FAIL') counts.fail++
    else if (label === 'DIDNOTRUN') counts.didnotrun++
    else counts.awaiting++
  }
  out(line)
}

function onUnhandled (kind: string) {
  return (err: unknown) => {
    const message = err instanceof Error ? (err.stack ?? err.message) : String(err)
    const where = currentCase ? ` (last case started: ${currentCase})` : ''
    const line: CheckLine = { outcome: 'fail', id: 'harness/unhandled', reason: `${kind}${where}: ${message}` }
    if (summaryWritten) emit(formatLine(line))
    else unhandled.push(line)
    process.exitCode = 1
  }
}
process.on('unhandledRejection', onUnhandled('a rejected promise that nothing awaited'))
process.on('uncaughtException', onUnhandled('an exception that nothing caught'))

process.on('exit', code => {
  if (summaryWritten) return
  const reason = `the process exited (code ${code}) before the run finished`
  try {
    out(`DIDNOTRUN harness/runner: ${reason}`)
    out(formatSummary({
      ran: counts.pass + counts.fail,
      passed: counts.pass,
      failed: counts.fail,
      didnotrun: counts.didnotrun + 1,
      awaiting: counts.awaiting,
      pending: 0
    }))
  } catch {}
  process.exitCode = counts.fail > 0 ? 1 : 2
})

async function beforeSummary (): Promise<CheckLine[]> {
  for (let i = 0; i < DRAIN_TURNS; i++) await new Promise(resolve => setImmediate(resolve))
  return unhandled.splice(0)
}

let exitCode: number
try {
  const result = await runChecks({
    root,
    slow: values.slow ?? false,
    emit: line => { if (/^ran=/.test(line)) summaryWritten = true; emit(line) },
    caseTimeoutMs,
    onCaseStart: id => { currentCase = id },
    beforeSummary
  })
  exitCode = result.exitCode
  // Wait for the run to end on its own, so a late error can still be reported,
  // unless a case timed out: its leftover work may never finish.
  if (result.lines.some(l => l.outcome === 'didnotrun' && /did not finish within/.test(l.reason ?? ''))) {
    process.exit(exitCode)
  }
} catch (e) {
  out(`DIDNOTRUN harness/runner: ${(e as Error).stack ?? String(e)}`)
  out('ran=0 passed=0 failed=0 didnotrun=1 awaiting=0 pending=0')
  summaryWritten = true
  exitCode = 2
}
if (process.exitCode === undefined || process.exitCode === 0) process.exitCode = exitCode
setTimeout(() => {
  out(`DIDNOTRUN harness/runner: work left behind by a case kept the process running ${LEFTOVER_LIMIT_MS / 1000} s after the run`)
  process.exit(process.exitCode === 1 ? 1 : 2)
}, LEFTOVER_LIMIT_MS).unref()
