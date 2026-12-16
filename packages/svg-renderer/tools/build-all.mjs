// Builds this package and the packages it depends on, in dependency order:
// plan-geometry, then plan-symbols if it is present, then svg-renderer. Each
// is built by its own tools/build.mjs. A project that depends on these
// packages through file: links runs this from its own prepare script, which
// npm runs after every link exists.
//
// Stops at the first failure and exits non-zero naming the package, so a
// consumer never goes on with a stale dist. Exit 0 built, 1 a build failed,
// 2 a build could not run.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packages = path.dirname(here)
const order = [
  { dir: path.join(packages, 'plan-geometry'), required: true },
  { dir: path.join(packages, 'plan-symbols'), required: false },
  { dir: here, required: true }
]

for (const { dir, required } of order) {
  const name = path.basename(dir)
  const script = path.join(dir, 'tools', 'build.mjs')
  if (!fs.existsSync(dir)) {
    if (!required) continue
    console.error(`build-all: ${name} is missing (expected at ${dir})`)
    process.exit(2)
  }
  if (!fs.existsSync(script)) {
    console.error(`build-all: ${name} has no tools/build.mjs`)
    process.exit(2)
  }
  const result = spawnSync(process.execPath, [script], { cwd: dir, stdio: 'inherit' })
  if (result.error || result.status !== 0) {
    const why = result.error ? result.error.message : `exit ${result.status ?? result.signal}`
    console.error(`build-all: building ${name} failed (${why})`)
    process.exit(result.status === 2 || result.error ? 2 : 1)
  }
}
console.log('build-all: done')
