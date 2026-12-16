// npm run consumer-check: installs plan-geometry and svg-renderer into a
// scratch project the way a consumer in this repo does, and renders
// OpenFloorPlan example 01 through the installed package.
//
// The scratch project is <tmp>/<dir>/package.json with the two packages
// copied (without node_modules or dist) to <tmp>/<dir>/packages/. Its root
// has typescript in devDependencies, a file: dependency on svg-renderer and a
// prepare script running build-all.mjs. Then:
// 1. npm install;
// 2. node_modules and every dist removed, then npm ci, so the build is from clean;
// 3. from the root, import @open-scale-drawing/svg-renderer, check that
//    plan-geometry resolves from svg-renderer's own dist, and render example 01
//    (as svg-renderer's own openfloorplan-spec has it), comparing the SVG with
//    its golden file byte for byte.
//
// Exit 0 pass, 1 fail, 2 did not run. The scratch directory is removed on a
// pass and kept (its path printed) otherwise.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PACKAGES = ['plan-geometry', 'svg-renderer']
const SKIP = new Set(['node_modules', 'dist', 'review'])

// The check, run with node in the scratch project's root.
const CHECK = `import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(path.join(process.cwd(), 'package.json'))
const rendererEntry = fs.realpathSync(require.resolve('@open-scale-drawing/svg-renderer'))
// plan-geometry must resolve from svg-renderer's own dist, where its import is.
const fromRenderer = createRequire(rendererEntry)
const geometry = fs.realpathSync(fromRenderer.resolve('@open-scale-drawing/plan-geometry'))
console.log('consumer-check: svg-renderer at ' + path.relative(process.cwd(), rendererEntry))
console.log('consumer-check: plan-geometry resolves from it to ' + path.relative(process.cwd(), geometry))

const { render } = await import('@open-scale-drawing/svg-renderer')
const text = fs.readFileSync(fromRenderer.resolve('openfloorplan-spec/examples/01-single-room.json'), 'utf8')
const result = render(text)
if (typeof result.svg !== 'string' || !result.svg.startsWith('<svg ')) {
  console.error('consumer-check: render returned no svg: ' + JSON.stringify(result.report))
  process.exit(1)
}
const golden = fs.readFileSync(path.join('packages', 'svg-renderer', 'test', 'golden', '01-single-room.view-proposed.symbols-on.svg'), 'utf8')
if (result.svg + '\\n' !== golden) {
  console.error('consumer-check: example 01 as installed differs from its golden file')
  process.exit(1)
}
console.log('consumer-check: example 01 rendered, ' + result.svg.length + ' characters, equal to its golden file')
`

let scratch
function finish (outcome, detail) {
  console.log(`consumer-check: ${outcome} ${detail}`)
  if (outcome === 'pass' && scratch) fs.rmSync(scratch, { recursive: true, force: true })
  else if (scratch) console.log(`consumer-check: scratch project kept at ${scratch}`)
  process.exit(outcome === 'pass' ? 0 : outcome === 'fail' ? 1 : 2)
}

function run (what, command, args) {
  console.log(`consumer-check: ${what}`)
  const result = spawnSync(command, args, {
    cwd: scratch,
    stdio: 'inherit',
    // npm is a .cmd script on Windows, which only a shell can start.
    shell: process.platform === 'win32' && command === 'npm'
  })
  if (result.error) finish('didnotrun', `${what}: could not start ${command}: ${result.error.message}`)
  if (result.status !== 0) finish('fail', `${what} exited ${result.status ?? result.signal}`)
}

try {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'svg-renderer-consumer-'))
  for (const name of PACKAGES) {
    fs.cpSync(path.join(packagesDir, name), path.join(scratch, 'packages', name), {
      recursive: true,
      filter: src => !SKIP.has(path.basename(src))
    })
  }
  fs.writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({
    name: 'svg-renderer-consumer-check',
    version: '0.0.0',
    private: true,
    type: 'module',
    scripts: { prepare: 'node packages/svg-renderer/tools/build-all.mjs' },
    devDependencies: {
      typescript: '^5.9',
      '@open-scale-drawing/svg-renderer': 'file:packages/svg-renderer'
    }
  }, null, 2) + '\n')
  fs.writeFileSync(path.join(scratch, 'check.mjs'), CHECK)
} catch (e) {
  finish('didnotrun', `could not set up the scratch project: ${e.message}`)
}

run('npm install', 'npm', ['install', '--no-audit', '--no-fund'])
fs.rmSync(path.join(scratch, 'node_modules'), { recursive: true, force: true })
for (const name of PACKAGES) fs.rmSync(path.join(scratch, 'packages', name, 'dist'), { recursive: true, force: true })
run('npm ci from clean', 'npm', ['ci', '--no-audit', '--no-fund'])
for (const name of PACKAGES) {
  if (!fs.existsSync(path.join(scratch, 'packages', name, 'dist', 'index.js'))) {
    finish('fail', `npm ci did not build ${name} (no dist/index.js)`)
  }
}
run('render example 01 through the installed package', process.execPath, ['check.mjs'])
finish('pass', 'npm install, npm ci from clean, import and render of example 01, equal to its golden file')
