// npm run bundle: writes review/bundle.js, the package entry bundled for the
// browser as a classic script that sets the global OFPRenderer, and
// review/examples.js, the four OpenFloorPlan examples as the global
// OFP_EXAMPLES. tools/browser-smoke.html loads both; a classic script (not a
// module) is used so the page also works opened from disk.

import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exampleText } from '../test/lib/examples.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'review')
fs.mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(root, 'src', 'index.ts')],
  outfile: path.join(outDir, 'bundle.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'OFPRenderer',
  logLevel: 'warning'
})

const examples: Record<string, string> = {}
for (const name of ['01-single-room.json', '02-open-plan-flat.json', '03-two-level-house.json', '04-basic-shed-base.json']) {
  examples[name] = exampleText(name)
}
fs.writeFileSync(path.join(outDir, 'examples.js'), `globalThis.OFP_EXAMPLES = ${JSON.stringify(examples)}\n`, 'utf8')
console.log(`bundle: wrote ${path.relative(root, path.join(outDir, 'bundle.js'))} and ${path.relative(root, path.join(outDir, 'examples.js'))}`)
