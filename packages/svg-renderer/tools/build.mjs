// npm run build: compiles src to dist with tsconfig.build.json, then the
// command line (cli) to dist/cli with tsconfig.cli.json, which imports the
// library through its own package name and so needs the first pass's output.
//
// TypeScript is found by normal module resolution from this package, so when
// the package is linked into another project (a file: dependency) and has no
// node_modules of its own, the project's own typescript is used. Plain
// JavaScript, so it runs where type stripping is not available to a linked
// package. Exit 0 built, 1 failed, 2 could not run (no typescript).

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const name = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).name
const require = createRequire(import.meta.url)

let tsc
try {
  tsc = require.resolve('typescript/bin/tsc')
} catch {
  console.error(`build ${name}: cannot find the typescript package from ${packageDir}. ` +
    'Install it here (npm ci) or in the project that depends on this package.')
  process.exit(2)
}

for (const config of ['tsconfig.build.json', 'tsconfig.cli.json']) {
  const result = spawnSync(process.execPath, [tsc, '-p', config, '--noEmitOnError'], {
    cwd: packageDir,
    stdio: 'inherit'
  })
  if (result.error) {
    console.error(`build ${name}: could not run ${tsc}: ${result.error.message}`)
    process.exit(2)
  }
  if (result.status !== 0) {
    console.error(`build ${name}: tsc failed on ${config} (exit ${result.status ?? result.signal})`)
    process.exit(1)
  }
}
console.log(`build ${name}: done (typescript from ${path.relative(packageDir, tsc) || tsc})`)
