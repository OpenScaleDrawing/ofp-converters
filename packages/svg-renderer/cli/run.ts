import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { render, type RenderOptions, type RenderResult, type Report, type ReportEntry } from '@open-scale-drawing/svg-renderer'
import { assetName, isDataUrl, readConfined } from './assets.ts'
import { looksLikeZip, readPackage, ZIP_LIMITS, ZipRejected } from './zip.ts'

export const EXIT = { written: 0, other: 1, rejected: 2, unreadable: 3, notWritable: 4 } as const

export const USAGE = `usage: ofp-render <file> [-o out.svg] [--no-item-symbols] [--no-style]
                 [--levels a,b] [--view id | --all] [--bounds] [--assets dir]

Draws an Open Floor Plan file (.ofp.json, or a .ofp.zip package) as an SVG.
Without -o the SVG is written next to the file as <name>.svg. What the
renderer repaired, left out or could not draw is printed to stderr.
A package's images come from the package; a plain file's only from the
folder --assets names, and without it each is drawn as an empty frame.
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
export type Assets = Map<string, Uint8Array>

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
  if (sameFile(output, input)) {
    io.stderr('ofp-render: the output would overwrite the input file\n')
    return EXIT.other
  }

  const opened = readInput(input)
  if ('unreadable' in opened) {
    io.stderr(`ofp-render: cannot read ${input}: ${opened.unreadable}\n`)
    return EXIT.unreadable
  }
  if ('rejected' in opened) {
    io.stderr(`ofp-render: rejected: ${opened.rejected}\n`)
    return EXIT.rejected
  }
  const file = opened.bytes

  const assetsDir = values.assets
  if (assetsDir !== undefined && !isDirectory(assetsDir)) {
    io.stderr(`ofp-render: the assets folder ${assetsDir} cannot be read\n`)
    return EXIT.unreadable
  }

  const assets: Assets = new Map()
  const notes: ReportEntry[] = []
  let plan: Uint8Array
  try {
    const folder = assetsDir === undefined ? undefined : new Folder(assetsDir)
    if (looksLikeZip(file)) {
      const pkg = readPackage(file, planBytes => sources(planBytes).flatMap(s => 'name' in s.lookup ? [s.lookup.name] : []))
      plan = pkg.plan
      for (const source of sources(plan)) {
        if ('refused' in source.lookup) { notes.push(...notRead(source, source.lookup.refused)); continue }
        const name = source.lookup.name
        const inPackage = pkg.assets.get(name)
        if (inPackage !== undefined) { assets.set(source.src, inPackage); continue }
        const failed = pkg.failed.get(name)
        if (failed !== undefined) { notes.push(...notRead(source, failed, 'from the package')); continue }
        if (folder) folder.supply(source, name, assets, notes)
      }
    } else {
      plan = file
      const named = sources(plan)
      for (const source of named) {
        if ('refused' in source.lookup) { notes.push(...notRead(source, source.lookup.refused)); continue }
        if (folder) folder.supply(source, source.lookup.name, assets, notes)
      }
      const files = named.filter(s => 'name' in s.lookup).length
      if (!folder && files > 0) {
        notes.push({ row: 'image', message: `${files} image file(s) the plan names were not looked for: images are read from a folder only when --assets names one` })
      }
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
  if (assets.size > 0) options.assets = assets

  let result: RenderResult
  try {
    result = deps.render(plan, options)
  } catch (error) {
    io.stderr(`ofp-render: the renderer failed: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.other
  }
  // Where the command line has said why it did not read an image, the
  // renderer's own line for it, which can only say it was not supplied, is
  // left out.
  const explained = new Set(notes.map(n => n.id).filter(id => id !== undefined))
  result.report.images = result.report.images.filter(e => !(e.id !== undefined && explained.has(e.id) && e.message.includes('was not supplied (the renderer fetches nothing)')))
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

/** A `src` the plan names, and the ids of every image naming it. */
interface Source { src: string, ids: string[], lookup: ReturnType<typeof assetName> }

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
  const seen = new Map<string, Source>()
  for (const image of images) {
    if (image === null || typeof image !== 'object') continue
    const { src, id } = image as { src?: unknown, id?: unknown }
    if (typeof src !== 'string' || isDataUrl(src)) continue
    const known = seen.get(src)
    if (known) { if (typeof id === 'string') known.ids.push(id); continue }
    const source: Source = { src, ids: typeof id === 'string' ? [id] : [], lookup: assetName(src) }
    seen.set(src, source)
    out.push(source)
  }
  return out
}

/** The report lines for a source not read: one for each image naming it, or one with no id. */
function notRead (source: Source, reason: string, where = ''): ReportEntry[] {
  const message = `${JSON.stringify(source.src)} was not read${where ? ` ${where}` : ''}: ${reason}`
  return source.ids.length === 0 ? [{ row: 'image', message }] : source.ids.map(id => ({ row: 'image', id, message }))
}

/** The assets folder: each file read once, however many sources name it, and all of them held to the total. */
class Folder {
  private readonly dir: string
  private readonly read = new Map<string, Uint8Array | { refused: string }>()
  private total = 0

  constructor (dir: string) { this.dir = dir }

  supply (source: Source, name: string, assets: Assets, notes: ReportEntry[]): void {
    let got = this.read.get(name)
    if (got === undefined) {
      got = readConfined(this.dir, name)
      if (!('refused' in got)) {
        if (this.total + got.length > ZIP_LIMITS.totalBytes) {
          got = { refused: `the images read together would be over the ${ZIP_LIMITS.totalBytes / 1024 / 1024} MB limit` }
        } else {
          this.total += got.length
        }
      }
      this.read.set(name, got)
    }
    if ('refused' in got) notes.push(...notRead(source, got.refused))
    else assets.set(source.src, got)
  }
}

/**
 * True when the two paths are the same existing file: by device and inode,
 * which also catches a hard link and a change of case; where the file system
 * gives no inode, by real path, case-insensitively on Windows and macOS.
 */
function sameFile (a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a, { bigint: true })
    const sb = fs.statSync(b, { bigint: true })
    if (sa.ino !== 0n) return sa.dev === sb.dev && sa.ino === sb.ino
    const ra = fs.realpathSync.native(a)
    const rb = fs.realpathSync.native(b)
    return process.platform === 'win32' || process.platform === 'darwin' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb
  } catch {
    return false
  }
}

/**
 * The input's bytes, after its size is checked from stat: a package may be
 * up to ZIP_LIMITS.archiveBytes, any other file up to the renderer's 50 MB,
 * so nothing over a limit is read into memory.
 */
function readInput (input: string): { bytes: Uint8Array } | { unreadable: string } | { rejected: string } {
  let fd: number
  try {
    fd = fs.openSync(input, 'r')
  } catch (error) {
    return { unreadable: error instanceof Error ? error.message : String(error) }
  }
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) return { unreadable: 'it is not a file' }
    const head = new Uint8Array(4)
    fs.readSync(fd, head, 0, 4, 0)
    const zip = looksLikeZip(head)
    const limit = zip ? ZIP_LIMITS.archiveBytes : ZIP_LIMITS.planBytes
    const over = (size: number): { rejected: string } => ({ rejected: `the ${zip ? 'package' : 'file'} is ${size} bytes, over the ${limit / 1024 / 1024} MB limit` })
    if (stat.size > limit) return over(stat.size)
    const bytes = new Uint8Array(stat.size)
    let at = 0
    for (let n; at < bytes.length && (n = fs.readSync(fd, bytes, at, bytes.length - at, at)) > 0;) at += n
    // Never more than stat said: a file that changed size meanwhile is not read on.
    if (at !== bytes.length || fs.readSync(fd, new Uint8Array(1), 0, 1, at) > 0) return { unreadable: 'it changed size while it was read' }
    return { bytes }
  } catch (error) {
    return { unreadable: error instanceof Error ? error.message : String(error) }
  } finally {
    fs.closeSync(fd)
  }
}

function isDirectory (dir: string): boolean {
  try { return fs.statSync(dir).isDirectory() } catch { return false }
}
