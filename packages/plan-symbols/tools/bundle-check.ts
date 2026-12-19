// npm run bundle-check: bundles each entry for the browser the way a
// consumer's bundler would (esbuild, platform browser, ESM) and fails on any
// error or warning, so nothing the entry reaches needs Node.
//
// node tools/bundle-check.ts [entry ...]; with no entries, src/index.ts and the
// built dist/index.js. Exit 0 pass, 1 fail, 2 did not run (an entry missing).

import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const entries = args.length > 0
  ? args.map(a => path.resolve(a))
  : [path.join(root, 'src', 'index.ts'), path.join(root, 'dist', 'index.js')]

let failed = false
for (const entry of entries) {
  const name = path.relative(root, entry).split(path.sep).join('/')
  if (!fs.existsSync(entry)) {
    console.error(`bundle-check: ${name} is missing${name === 'dist/index.js' ? '; run npm run build' : ''}`)
    process.exit(2)
  }
  try {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      logLevel: 'silent'
    })
    if (result.warnings.length > 0) {
      failed = true
      for (const w of result.warnings) console.error(`bundle-check: ${name}: warning: ${w.text}`)
    } else {
      console.log(`bundle-check: ${name} bundles for the browser`)
    }
  } catch (e) {
    failed = true
    const errors = (e as { errors?: Array<{ text: string }> }).errors
    for (const text of errors?.map(x => x.text) ?? [String(e)]) console.error(`bundle-check: ${name}: error: ${text}`)
  }
}
process.exitCode = failed ? 1 : 0
