// npm run gate -- --through <N>   (npm run test:core is --through 15)
// Exit 0 every rule passed, 1 a rule failed, 2 the gate (or a rule) could not run.
//
// There is no option to choose the branch rule 8 is measured against: it is always
// main as the remote origin reports it (see BASE_REMOTE), so the remote must be
// reachable and its main fetched.

import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { BASE_REF, runGate } from './lib/gate.ts'

let values: { through?: string, root?: string }
try {
  ({ values } = parseArgs({
    options: {
      through: { type: 'string' },
      root: { type: 'string' }
    }
  }))
} catch (e) {
  console.error(`${(e as Error).message}\nusage: npm run gate -- --through <step>   (rule 8 always measures against ${BASE_REF}; there is no --base)`)
  process.exit(2)
}

const through = Number(values.through)
if (!Number.isInteger(through) || through < 1) {
  console.error('usage: npm run gate -- --through <step>')
  process.exit(2)
}
const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const result = runGate({ root, through })
process.stdout.write(result.output)
process.exitCode = result.exitCode
