// npm run consumer-check: installs plan-geometry, plan-symbols and svg-renderer into a
// scratch project laid out as the simpledraw converter's root is, and renders
// OpenFloorPlan example 01 through the installed package.
//
// The scratch project is <tmp>/<dir>/package.json with the three packages
// copied (without node_modules, dist or review) to <tmp>/<dir>/packages/. Its
// root has the converter's settings: typescript and @types/node in
// devDependencies with a file: dependency on svg-renderer, its own
// openfloorplan-spec pinned to a different commit from svg-renderer's, a
// prepare script running build-all.mjs, and its tsconfig.json (Node's types,
// no DOM, skipLibCheck off). Then:
// 1. npm install;
// 2. node_modules and every dist removed, then npm ci, so the build is from clean;
// 3. no packages/*/node_modules/typescript exists, so the build used the root's;
// 4. consumer.ts, importing render and its types, typechecks with tsc --noEmit,
//    which checks every built .d.ts it reaches;
// 5. from the root, import @open-scale-drawing/svg-renderer, check that
//    plan-geometry and plan-symbols resolve from svg-renderer's own dist, that the root and
//    svg-renderer each resolve their own openfloorplan-spec, and render example
//    01 (as svg-renderer's own openfloorplan-spec has it), comparing the SVG
//    with its golden file byte for byte.
//
// Exit 0 pass, 1 fail, 2 did not run. The scratch directory is removed on a
// pass and kept (its path printed) otherwise.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PACKAGES = ['plan-geometry', 'plan-symbols', 'svg-renderer']
const SKIP = new Set(['node_modules', 'dist', 'review'])

// The consumer's own pin of the spec, deliberately not svg-renderer's.
const CONSUMER_SPEC_SHA = 'e83ed37f452f0af7903284491a05463381e5ca98'
const CONSUMER_SPEC = `git+https://github.com/OpenScaleDrawing/OpenFloorPlan.git#${CONSUMER_SPEC_SHA}`
const rendererSpec = JSON.parse(fs.readFileSync(path.join(packagesDir, 'svg-renderer', 'package.json'), 'utf8')).dependencies['openfloorplan-spec']
const RENDERER_SPEC_SHA = String(rendererSpec).split('#')[1]

const TSCONFIG = {
  compilerOptions: {
    target: 'es2023',
    lib: ['es2023'],
    module: 'nodenext',
    moduleResolution: 'nodenext',
    strict: true,
    erasableSyntaxOnly: true,
    verbatimModuleSyntax: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    skipLibCheck: false,
    types: ['node'],
    noEmit: true
  },
  include: ['consumer.ts']
}

// Typechecked only: it uses the API as a consumer would, types included.
const CONSUMER_TS = `import { render, type RenderOptions, type RenderResult, type Report, type ReportEntry } from '@open-scale-drawing/svg-renderer'

const options: RenderOptions = { view: null, itemSymbols: true, style: true, bounds: false, hairline: 'non-scaling' }
const result: RenderResult = render('{}', options)
const report: Report = result.report
const svg: string | undefined = result.svg
const first: ReportEntry | undefined = report.repaired[0]
console.log(svg?.length, result.views.length, result.levels.length, first?.message)
`

// The check, run with node in the scratch project's root.
const CHECK = `import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const fail = message => { console.error('consumer-check: ' + message); process.exit(1) }
const rel = p => path.relative(process.cwd(), p).split(path.sep).join('/')
const require = createRequire(path.join(process.cwd(), 'package.json'))
const rendererEntry = fs.realpathSync(require.resolve('@open-scale-drawing/svg-renderer'))
// plan-geometry and plan-symbols must resolve from svg-renderer's own dist, where their imports are.
const fromRenderer = createRequire(rendererEntry)
const geometry = fs.realpathSync(fromRenderer.resolve('@open-scale-drawing/plan-geometry'))
const symbols = fs.realpathSync(fromRenderer.resolve('@open-scale-drawing/plan-symbols'))
console.log('consumer-check: svg-renderer at ' + rel(rendererEntry))
console.log('consumer-check: plan-geometry resolves from it to ' + rel(geometry))
console.log('consumer-check: plan-symbols resolves from it to ' + rel(symbols))
if (!symbols.endsWith(path.join('packages', 'plan-symbols', 'dist', 'index.js'))) fail('plan-symbols resolves to ' + rel(symbols) + ', not packages/plan-symbols/dist/index.js')

// Each side's openfloorplan-spec, and the commit the lockfile records for it.
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages
const specOf = (from, label, sha) => {
  const pkg = fs.realpathSync(from.resolve('openfloorplan-spec/package.json'))
  const dir = rel(path.dirname(pkg))
  const resolved = lock[dir]?.resolved
  if (typeof resolved !== 'string') fail(label + ': no lockfile entry for ' + dir)
  console.log('consumer-check: ' + label + ' resolves openfloorplan-spec to ' + dir + ' (' + resolved + ')')
  if (!resolved.endsWith('#' + sha)) fail(label + ': expected openfloorplan-spec at ' + sha)
  return dir
}
const rootSpec = specOf(require, 'the root', ${JSON.stringify(CONSUMER_SPEC_SHA)})
const rendererSpec = specOf(fromRenderer, 'svg-renderer', ${JSON.stringify(RENDERER_SPEC_SHA)})
if (rootSpec === rendererSpec) fail('the root and svg-renderer share one openfloorplan-spec')

const { render } = await import('@open-scale-drawing/svg-renderer')
const text = fs.readFileSync(fromRenderer.resolve('openfloorplan-spec/examples/01-single-room.json'), 'utf8')
const result = render(text)
if (typeof result.svg !== 'string' || !result.svg.startsWith('<svg ')) {
  fail('render returned no svg: ' + JSON.stringify(result.report))
}
const golden = fs.readFileSync(path.join('packages', 'svg-renderer', 'test', 'golden', '01-single-room.view-proposed.symbols-on.svg'), 'utf8')
if (result.svg + '\\n' !== golden) fail('example 01 as installed differs from its golden file')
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

if (!RENDERER_SPEC_SHA || RENDERER_SPEC_SHA === CONSUMER_SPEC_SHA) {
  finish('didnotrun', `svg-renderer's openfloorplan-spec pin (${rendererSpec}) must be a commit other than the consumer's`)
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
      '@types/node': '^22',
      '@open-scale-drawing/svg-renderer': 'file:packages/svg-renderer'
    },
    dependencies: {
      'openfloorplan-spec': CONSUMER_SPEC
    }
  }, null, 2) + '\n')
  fs.writeFileSync(path.join(scratch, 'tsconfig.json'), JSON.stringify(TSCONFIG, null, 2) + '\n')
  fs.writeFileSync(path.join(scratch, 'consumer.ts'), CONSUMER_TS)
  fs.writeFileSync(path.join(scratch, 'check.mjs'), CHECK)
} catch (e) {
  finish('didnotrun', `could not set up the scratch project: ${e.message}`)
}

run('npm install', 'npm', ['install', '--no-audit', '--no-fund'])
fs.rmSync(path.join(scratch, 'node_modules'), { recursive: true, force: true })
for (const name of PACKAGES) {
  fs.rmSync(path.join(scratch, 'packages', name, 'node_modules'), { recursive: true, force: true })
  fs.rmSync(path.join(scratch, 'packages', name, 'dist'), { recursive: true, force: true })
}
run('npm ci from clean', 'npm', ['ci', '--no-audit', '--no-fund'])
for (const name of PACKAGES) {
  if (!fs.existsSync(path.join(scratch, 'packages', name, 'dist', 'index.js'))) {
    finish('fail', `npm ci did not build ${name} (no dist/index.js)`)
  }
  if (fs.existsSync(path.join(scratch, 'packages', name, 'node_modules', 'typescript'))) {
    finish('fail', `packages/${name}/node_modules/typescript exists, which would shadow the root's`)
  }
}
const tsc = path.join(scratch, 'node_modules', 'typescript', 'bin', 'tsc')
if (!fs.existsSync(tsc)) finish('fail', 'the root has no typescript after npm ci')
run('typecheck consumer.ts with tsc --noEmit', process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.json'])
run('render example 01 through the installed package', process.execPath, ['check.mjs'])
finish('pass', 'npm install, npm ci from clean, consumer.ts typechecked, both openfloorplan-spec pins resolved, example 01 rendered equal to its golden file')
