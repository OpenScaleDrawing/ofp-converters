// npm test (and npm run test:slow): run every registered check in scope.
// Exit 0 pass, 1 fail, 2 did not run.

import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runChecks } from './lib/runner.ts'

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    slow: { type: 'boolean', default: false }
  }
})

const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))

try {
  const result = await runChecks({ root, slow: values.slow ?? false })
  process.stdout.write(result.output)
  process.exitCode = result.exitCode
} catch (e) {
  process.stdout.write(`DIDNOTRUN harness/runner: ${(e as Error).stack ?? String(e)}\n`)
  process.stdout.write('ran=0 passed=0 failed=0 didnotrun=1 awaiting=0 pending=0\n')
  process.exitCode = 2
}
