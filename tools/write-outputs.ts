// Writes the OFP output of every sample and forward fixture whose round trip is in
// scope at the current build step, so that OFP's own validator, at whatever commit
// its checkout is on, can be run over them: a file that passes at the converter's
// pinned OFP and fails at OFP's head means the pin is behind.
//
//   node tools/write-outputs.ts [--out <dir>]      (npm run write-outputs)
//
// Writes `<dir>/samples/<sample>.ofp.json` and `<dir>/forward/<fixture>.ofp.json`;
// `<dir>` is `out/` (gitignored) unless given. The `.ofp.json` files already in those
// two folders are removed first, so nothing left from an earlier run is validated as
// if this run wrote it; a folder holding anything else is refused, and nothing is
// removed. Prints how many files it wrote, and how many the registry's in-scope
// round trips call for.
//
// Exit codes: 0 every file written, and as many as the registry's in-scope
// `sample/*/round-trip` and `forward/*/round-trip` entries; 1 a conversion refused,
// or a count that differs; 2 did not run (the registry unreadable, nothing in
// scope, a folder that holds other files or could not be written).

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { ConversionRefused, simpledraw } from '../src/index.ts'
import { printable, printablePath } from '../src/simpledraw/report/format.ts'
import { loadBuildStep, loadRegistry } from '../test/lib/registry.ts'

export const SAMPLES_DIR = 'test/fixtures/simpledraw/samples'
export const FORWARD_DIR = 'test/fixtures/simpledraw/forward'

const SAMPLE_RE = /^sample\/(\d\d)\/round-trip$/
const FORWARD_RE = /^forward\/([^/]+)\/round-trip$/

export interface Planned {
  // The registry entry that calls for this output.
  id: string
  input: string
  output: string
}

class DidNotRun extends Error {}

// What the registry's in-scope round trips call for, each with its input and output.
export function plan (root: string, outDir: string): Planned[] {
  let registry, step
  try {
    registry = loadRegistry(root)
    step = loadBuildStep(root)
  } catch (e) {
    throw new DidNotRun(`cannot read the registry: ${(e as Error).message}`)
  }
  let samples: string[]
  try {
    samples = fs.readdirSync(path.join(root, SAMPLES_DIR))
  } catch {
    throw new DidNotRun(`cannot list ${SAMPLES_DIR}`)
  }
  const out: Planned[] = []
  for (const [id, e] of Object.entries(registry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (e.from > step || e.suite === 'slow') continue
    const s = SAMPLE_RE.exec(id)
    const f = FORWARD_RE.exec(id)
    if (s) {
      const name = samples.find(n => n.startsWith(`${s[1]}-`) && n.endsWith('.json'))
      if (name === undefined) throw new DidNotRun(`${id} is in scope, and there is no sample ${s[1]} in ${SAMPLES_DIR}`)
      out.push({ id, input: path.join(root, SAMPLES_DIR, name), output: path.join(outDir, 'samples', name.replace(/\.json$/, '.ofp.json')) })
    } else if (f) {
      out.push({ id, input: path.join(root, FORWARD_DIR, `${f[1]}.json`), output: path.join(outDir, 'forward', `${f[1]}.ofp.json`) })
    }
  }
  return out
}

export function writeOutputs (root: string, outDir: string, log: (line: string) => void): 0 | 1 | 2 {
  let planned: Planned[]
  try {
    planned = plan(root, outDir)
  } catch (e) {
    if (!(e instanceof DidNotRun)) throw e
    log(`DID NOT RUN  ${printable(e.message)}`)
    return 2
  }
  if (planned.length === 0) {
    log('DID NOT RUN  no sample or forward round trip is in scope, so there is nothing to write')
    return 2
  }
  const prepared = prepare(outDir)
  if (prepared !== undefined) {
    log(`DID NOT RUN  ${prepared}`)
    return 2
  }
  const failures: string[] = []
  for (const p of planned) {
    let text: string
    try {
      text = fs.readFileSync(p.input, 'utf8')
    } catch {
      failures.push(`${p.id}: cannot read ${printablePath(path.relative(root, p.input))}`)
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = simpledraw.toOfp(text, { sourceName: p.input, outputName: p.output }).bytes
    } catch (e) {
      failures.push(`${p.id}: ${e instanceof ConversionRefused ? `refused: ${e.message}` : 'the converter stopped on an internal error'}`)
      continue
    }
    try {
      fs.writeFileSync(p.output, bytes, { flag: 'wx' })
    } catch {
      failures.push(`${p.id}: cannot write ${printablePath(p.output)}`)
    }
  }
  // Counted on disk, not as the loop went: what the validator will be given.
  const written = ['samples', 'forward'].reduce((n, sub) => n + fs.readdirSync(path.join(outDir, sub)).filter(f => f.endsWith('.ofp.json')).length, 0)
  for (const f of failures) log(`FAIL  ${f}`)
  log(`wrote ${written} OFP files to ${printablePath(outDir)}; the registry's in-scope sample and forward round trips call for ${planned.length}`)
  return failures.length === 0 && written === planned.length ? 0 : 1
}

// Readies `samples/` and `forward/` under `outDir`: removes the `.ofp.json` files an
// earlier run wrote, and nothing else. If either folder holds anything else, nothing
// is removed and the reason is returned.
function prepare (outDir: string): string | undefined {
  const found: [string, fs.Dirent[]][] = []
  for (const sub of ['samples', 'forward']) {
    const dir = path.join(outDir, sub)
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return `cannot read ${printablePath(dir)}`
      entries = []
    }
    const other = entries.filter(d => !(d.isFile() && d.name.endsWith('.ofp.json'))).map(d => d.name).sort()
    if (other.length > 0) {
      return `${printablePath(dir)} holds ${other.length === 1 ? 'a file' : 'files'} this tool did not write (${other.slice(0, 3).map(n => `"${printablePath(n)}"`).join(', ')}${other.length > 3 ? ', …' : ''}); nothing was removed. Give --out a folder of its own`
    }
    found.push([dir, entries])
  }
  try {
    for (const [dir, entries] of found) {
      for (const d of entries) fs.unlinkSync(path.join(dir, d.name))
      fs.mkdirSync(dir, { recursive: true })
    }
  } catch {
    return `cannot prepare ${printablePath(outDir)}`
  }
  return undefined
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let outDir = path.join(root, 'out')
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' } } })
    if (values.out !== undefined) outDir = path.resolve(values.out)
  } catch {
    console.log('DID NOT RUN  usage: node tools/write-outputs.ts [--out <dir>]')
    process.exit(2)
  }
  process.exitCode = writeOutputs(root, outDir, line => console.log(line))
}
