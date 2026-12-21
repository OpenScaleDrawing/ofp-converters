// npm run gate:step -- --through <N>
// The gate, passed on exactly the problems a build in progress must have. Exit 0
// those and no others, 1 a problem unexpected or missing, 2 something did not run.

import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runStepGate } from './lib/gate-step.ts'

let values: { through?: string, root?: string }
try {
  ({ values } = parseArgs({ options: { through: { type: 'string' }, root: { type: 'string' } } }))
} catch (e) {
  console.error(`${(e as Error).message}\nusage: npm run gate:step -- --through <step>`)
  process.exit(2)
}
const through = Number(values.through)
if (!Number.isInteger(through) || through < 1) {
  console.error('usage: npm run gate:step -- --through <step>')
  process.exit(2)
}
const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const result = runStepGate({ root, through })
process.stdout.write(result.output)
process.exitCode = result.exitCode
