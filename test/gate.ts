// npm run gate -- --through <N>   (npm run test:core is --through 15)
// Exit 0 every rule passed, 1 a rule failed, 2 the gate could not run.

import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runGate } from './lib/gate.ts'

const { values } = parseArgs({
  options: {
    through: { type: 'string' },
    root: { type: 'string' },
    base: { type: 'string', default: 'main' }
  }
})

const through = Number(values.through)
if (!Number.isInteger(through) || through < 1) {
  console.error('usage: npm run gate -- --through <step>')
  process.exit(2)
}
const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const result = runGate({ root, through, base: values.base })
process.stdout.write(result.output)
process.exitCode = result.exitCode
