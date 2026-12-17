// tools/build.mjs as a consumer meets it: run from another directory, and run
// where no typescript can be found. Neither case touches this package's dist.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function envWithoutNodePath (): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.NODE_PATH
  delete env.NODE_TEST_CONTEXT
  return env
}

test('with no typescript to be found, the build says so and exits 2', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-symbols-build-'))
  try {
    fs.mkdirSync(path.join(dir, 'tools'))
    const script = path.join(dir, 'tools', 'build.mjs')
    fs.copyFileSync(path.join(root, 'tools', 'build.mjs'), script)
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'))

    // The case means something only if typescript really cannot be resolved
    // from there, by the same resolution the script uses.
    const probe = spawnSync(process.execPath, [
      '-e', "require('node:module').createRequire(process.argv[1]).resolve('typescript')", script
    ], { env: envWithoutNodePath(), encoding: 'utf8' })
    if (probe.status === 0) {
      t.skip(`typescript resolves from ${dir}, so this case cannot run here`)
      return
    }

    const r = spawnSync(process.execPath, [script], { cwd: dir, env: envWithoutNodePath(), encoding: 'utf8' })
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, /^build @open-scale-drawing\/plan-symbols: cannot find the typescript package from .+\. Install it here \(npm ci\) or in the project that depends on this package\.$/m)
    assert.equal(fs.existsSync(path.join(dir, 'dist')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('run from the directory above a copy of the package, the build writes that copy\'s dist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-symbols-build-'))
  try {
    const copy = path.join(dir, 'plan-symbols')
    fs.mkdirSync(copy)
    for (const name of ['src', 'tools']) fs.cpSync(path.join(root, name), path.join(copy, name), { recursive: true })
    for (const name of ['package.json', 'tsconfig.json', 'tsconfig.src.json', 'tsconfig.build.json']) {
      fs.copyFileSync(path.join(root, name), path.join(copy, name))
    }
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(copy, 'node_modules'), 'junction')

    const start = Date.now()
    const r = spawnSync(process.execPath, [path.join('plan-symbols', 'tools', 'build.mjs')], { cwd: dir, env: envWithoutNodePath(), encoding: 'utf8' })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    for (const out of ['index.js', 'index.d.ts']) {
      const file = path.join(copy, 'dist', out)
      assert.ok(fs.existsSync(file), `${out} was not written`)
      assert.ok(fs.statSync(file).mtimeMs > start, `${out} is older than the build`)
    }
    assert.equal(fs.existsSync(path.join(dir, 'dist')), false, 'the build wrote to the directory it was run from')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
