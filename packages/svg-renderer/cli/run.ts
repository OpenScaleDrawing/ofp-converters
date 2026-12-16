import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { render, type RenderOptions, type RenderResult, type Report, type ReportEntry } from '@open-scale-drawing/svg-renderer'
import { isDataUrl, readConfined, refuseSource } from './assets.ts'
import { looksLikeZip, readPackage, ZIP_LIMITS, ZipRejected } from './zip.ts'

export const EXIT = { written: 0, other: 1, rejected: 2, unreadable: 3, notWritable: 4 } as const

export const USAGE = `usage: ofp-render <file> [-o out.svg] [--no-item-symbols] [--no-style]
                 [--levels a,b] [--view id | --all] [--bounds] [--assets dir]

Draws an Open Floor Plan file (.ofp.json, or a .ofp.zip package) as an SVG.
Without -o the SVG is written next to the file as <name>.svg. What the
renderer repaired, left out or could not draw is printed to stderr.
Exit: 0 written, 2 file rejected, 3 file unreadable or not found,
4 output not writable, 1 any other failure.
`

export interface Io {
  stdout: (text: string) => void
  stderr: (text: string) => void
}

export const processIo: Io = {
  stdout: text => { process.stdout.write(text) },
  stderr: text => { process.stderr.write(text) }
}

/** What the renderer is given for supplied images: the bytes of each, by the `src` the file gives it. */
export type Assets = Record<string, Uint8Array>

type CliOptions = RenderOptions & { assets?: Assets }

export interface Deps {
  render: (input: Uint8Array, options: CliOptions) => RenderResult
}

const realDeps: Deps = { render: (input, options) => render(input, options) }

/** The file name the SVG gets by default: `.ofp.json`, `.ofp.zip` or else the last extension is replaced by `.svg`, in the input's folder. */
export function outputPath (input: string): string {
  const base = path.basename(input)
  let stem = base.replace(/\.ofp\.(json|zip)$/i, '')
  if (stem === base) stem = base.replace(/\.[^.]*$/, '')
  if (stem === '') stem = 'output'
  return path.join(path.dirname(input), `${stem}.svg`)
}

const REPORT_ORDER: Array<[keyof Report, string]> = [
  ['repaired', 'repaired'],
  ['dropped', 'dropped'],
  ['notDrawn', 'not drawn'],
  ['images', 'image'],
  ['limits', 'limit'],
  ['layout', 'layout'],
  ['rendererFaults', 'renderer fault']
]

/** The report as lines of text, one entry to a line. */
export function formatReport (report: Report): string {
  const lines: string[] = []
  const line = (kind: string, e: ReportEntry): void => {
    const where = e.id !== undefined ? ` ${e.id}:` : e.at !== undefined ? ` ${e.at}:` : ''
    lines.push(`ofp-render: ${kind}:${where} ${e.message}`)
  }
  if (report.rejected) line('rejected', report.rejected)
  for (const [key, kind] of REPORT_ORDER) {
    for (const e of report[key] as ReportEntry[]) line(kind, e)
  }
  return lines.map(l => l + '\n').join('')
}

/** Runs the command and returns its exit code. */
export function run (argv: string[], io: Io = processIo, deps: Deps = realDeps): number {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        'no-item-symbols': { type: 'boolean' },
        'no-style': { type: 'boolean' },
        levels: { type: 'string' },
        view: { type: 'string' },
        all: { type: 'boolean' },
        bounds: { type: 'boolean' },
        assets: { type: 'string' },
        help: { type: 'boolean', short: 'h' }
      }
    })
  } catch (error) {
    io.stderr(`ofp-render: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
    return EXIT.other
  }
  const { values, positionals } = parsed
  if (values.help === true) { io.stdout(USAGE); return EXIT.written }
  if (positionals.length !== 1) {
    io.stderr(`ofp-render: expected one input file\n${USAGE}`)
    return EXIT.other
  }
  if (values.view !== undefined && values.all === true) {
    io.stderr(`ofp-render: --view and --all cannot be used together\n${USAGE}`)
    return EXIT.other
  }
  const input = positionals[0]
  const output = values.output ?? outputPath(input)
  if (path.resolve(output) === path.resolve(input)) {
    io.stderr('ofp-render: the output would overwrite the input file\n')
    return EXIT.other
  }

  let file: Uint8Array
  try {
    const buffer = fs.readFileSync(input)
    file = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length)
  } catch (error) {
    io.stderr(`ofp-render: cannot read ${input}: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.unreadable
  }

  const assetsDir = values.assets ?? path.dirname(input)
  if (values.assets !== undefined && !isDirectory(values.assets)) {
    io.stderr(`ofp-render: the assets folder ${values.assets} cannot be read\n`)
    return EXIT.unreadable
  }

  const assets: Assets = {}
  const notes: ReportEntry[] = []
  let plan: Uint8Array
  try {
    if (looksLikeZip(file)) {
      const pkg = readPackage(file, planBytes => sources(planBytes).map(s => s.src))
      plan = pkg.plan
      const total = { bytes: 0 }
      for (const source of sources(plan)) {
        const refused = refuseSource(source.src)
        const inPackage = refused === undefined ? pkg.assets.get(source.src) : undefined
        if (inPackage !== undefined) { assets[source.src] = inPackage; continue }
        gather(source, assetsDir, values.assets !== undefined, assets, notes, total)
      }
    } else {
      plan = file
      const total = { bytes: 0 }
      for (const source of sources(plan)) gather(source, assetsDir, true, assets, notes, total)
    }
  } catch (error) {
    if (error instanceof ZipRejected) {
      io.stderr(`ofp-render: rejected: ${error.message}\n`)
      return EXIT.rejected
    }
    io.stderr(`ofp-render: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.other
  }

  const options: CliOptions = { hairline: 'fixed' }
  if (values['no-item-symbols'] === true) options.itemSymbols = false
  if (values['no-style'] === true) options.style = false
  if (values.levels !== undefined) options.levels = values.levels.split(',').map(s => s.trim()).filter(s => s !== '')
  if (values.view !== undefined) options.view = values.view
  if (values.all === true) options.view = null
  if (values.bounds === true) options.bounds = true
  if (Object.keys(assets).length > 0) options.assets = assets

  let result: RenderResult
  try {
    result = deps.render(plan, options)
  } catch (error) {
    io.stderr(`ofp-render: the renderer failed: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.other
  }
  result.report.images.push(...notes)
  io.stderr(formatReport(result.report))
  if (result.svg === undefined) return EXIT.rejected

  try {
    fs.writeFileSync(output, result.svg)
  } catch (error) {
    io.stderr(`ofp-render: cannot write ${output}: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.notWritable
  }
  return EXIT.written
}

interface Source { src: string, id?: string }

/** The `src` of each of the plan's images that is not a `data:` source. Anything unreadable gives none: the renderer then rejects the file itself. */
function sources (planBytes: Uint8Array): Source[] {
  let doc: unknown
  try {
    doc = JSON.parse(new TextDecoder().decode(planBytes))
  } catch {
    return []
  }
  const images = doc !== null && typeof doc === 'object' ? (doc as { images?: unknown }).images : undefined
  if (!Array.isArray(images)) return []
  const out: Source[] = []
  const seen = new Set<string>()
  for (const image of images) {
    if (image === null || typeof image !== 'object') continue
    const { src, id } = image as { src?: unknown, id?: unknown }
    if (typeof src !== 'string' || isDataUrl(src) || seen.has(src)) continue
    seen.add(src)
    out.push({ src, id: typeof id === 'string' ? id : undefined })
  }
  return out
}

/** Reads one source from the assets folder, or notes why it was not read. */
function gather (source: Source, dir: string, wanted: boolean, assets: Assets, notes: ReportEntry[], total: { bytes: number }): void {
  const refused = refuseSource(source.src)
  if (refused !== undefined) {
    notes.push({ row: 'image', id: source.id, message: `${JSON.stringify(source.src)} was not read: ${refused}` })
    return
  }
  if (!wanted) return
  const read = readConfined(dir, source.src)
  if ('refused' in read) {
    notes.push({ row: 'image', id: source.id, message: `${JSON.stringify(source.src)} was not read: ${read.refused}` })
    return
  }
  total.bytes += read.length
  if (total.bytes > ZIP_LIMITS.totalBytes) {
    notes.push({ row: 'image', id: source.id, message: `${JSON.stringify(source.src)} was not read: the assets are larger than ${ZIP_LIMITS.totalBytes} bytes together` })
    return
  }
  assets[source.src] = read
}

function isDirectory (dir: string): boolean {
  try { return fs.statSync(dir).isDirectory() } catch { return false }
}

