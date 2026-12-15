// npm test (and npm run test:slow): run every registered check in scope.
// Exit 0 pass, 1 fail, 2 did not run.
//
// Each line is printed as soon as it is known. If the process exits before the
// runner has printed its own summary (a case called process.exit, or the event
// loop emptied while a case was still waiting), the exit hook reports the run as
// did not run, so a run cut short can never look like a clean one.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { LINE_RE, formatSummary, runChecks } from './lib/runner.ts'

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
let finished = false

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

process.on('exit', code => {
  if (finished) return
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

let exitCode: number
try {
  const result = await runChecks({ root, slow: values.slow ?? false, emit, caseTimeoutMs })
  exitCode = result.exitCode
} catch (e) {
  out(`DIDNOTRUN harness/runner: ${(e as Error).stack ?? String(e)}`)
  out('ran=0 passed=0 failed=0 didnotrun=1 awaiting=0 pending=0')
  exitCode = 2
}
finished = true
// A case that timed out may have left work behind it; it must not keep the run alive.
process.exit(exitCode)
