// SimpleDraw's "Download all my data": a zip with a folder for each drawing under
// `drawings`, holding every version of it, and the account's pictures under `images`. The
// latest version of each drawing is converted, one at a time, into one folder, with a
// summary of them all. The files about the account are never opened, and nothing written or
// printed mentions them.

import path from 'node:path'
import { ConversionRefused, MAPPING_REVISION, simpledraw } from '../index.ts'
import { baseName, printable, printablePath, type Report } from '../simpledraw/report/format.ts'
import { MAX_PICTURE_BYTES } from '../simpledraw/sections/images.ts'
import { decode } from './inputs.ts'
import { WriteRefused, checkTargets, makeFolder, outputPath, reportPath, sameFile } from './outputs.ts'
import { outputBytes } from './package.ts'
import { byPictureId } from './pictures.ts'
import { converted, quoted, refusal, refused, write, type Io } from './results.ts'
import { MAX_READ_BYTES, MIB, type ZipFile } from './zip.ts'

export const DRAWINGS = 'drawings/'
const IMAGES = 'images/'
const MAX_DRAWING_BYTES = 50 * MIB
// A download is read a drawing at a time, so what it unpacks to in all has no limit of its
// own; one that unpacks to far more than itself is stopped.
const MAX_GROWTH = 100
const LATEST = / latest \(v(\d+)\)\.json$/

const inOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// A name from the archive as a file name Windows allows: never a path, and never a device.
export function safeName (name: string): string {
  const s = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g, '_').replace(/[. ]+$/, '')
  return s === '' ? '_' : s.replace(/^((?:con|prn|aux|nul|com\d|lpt\d) *)(?=\.|$)/i, '$1_')
}

interface Drawings {
  // Each drawing's latest version, and the name its output takes, in the order of the paths.
  latest: { entry: string, name: string }[]
  // The other versions.
  older: string[]
  // Folders with no latest version, and drawings in no folder of their own.
  noLatest: string[]
  misplaced: string[]
}

export function drawingsIn (names: readonly string[]): Drawings {
  const folders = new Map<string, string[]>()
  const misplaced: string[] = []
  for (const name of names) {
    if (!name.startsWith(DRAWINGS) || name === DRAWINGS) continue
    const [folder, file, ...deeper] = name.slice(DRAWINGS.length).split('/')
    if (file === undefined || deeper.length > 0) {
      if (/\.json$/i.test(name)) misplaced.push(name)
      if (file === undefined) continue
    }
    const files = folders.get(folder) ?? []
    folders.set(folder, files)
    if (deeper.length === 0 && /\.json$/i.test(file)) files.push(name)
  }
  const latest: { entry: string, folder: string }[] = []
  const older: string[] = []
  const noLatest: string[] = []
  for (const [folder, files] of folders) {
    const version = (f: string): number => Number(LATEST.exec(f)?.[1] ?? -1)
    const [last, ...rest] = files.sort((a, b) => version(b) - version(a) || inOrder(a, b))
    if (last === undefined || version(last) < 0) {
      noLatest.push(`${DRAWINGS}${folder}/`)
      older.push(...files)
    } else {
      latest.push({ entry: last, folder })
      older.push(...rest)
    }
  }
  latest.sort((a, b) => inOrder(a.entry, b.entry))
  const taken = new Set<string>()
  const named = latest.map(({ entry, folder }) => {
    const base = safeName(folder)
    let name = base
    for (let k = 2; taken.has(name.normalize('NFC').toLowerCase()); k++) name = `${base} (${k})`
    taken.add(name.normalize('NFC').toLowerCase())
    return { entry, name }
  })
  return { latest: named, older: older.sort(inOrder), noLatest: noLatest.sort(inOrder), misplaced: misplaced.sort(inOrder) }
}

const refusedDrawing = (reason: string): string => `The drawing ${reason}`

export function convertDownload (zip: ZipFile, input: string, out: string | undefined, force: boolean, io: Io): 0 | 1 {
  const drawings = drawingsIn(zip.names)
  const pictures = new Map([...byPictureId(zip.names.filter(n => n.startsWith(IMAGES)).map(n => n.slice(IMAGES.length)))].map(([id, name]) => [id, IMAGES + name]))
  const folder = outputPath(input, `${baseName(input).replace(/\.zip$/i, '')}-ofp`, out)
  makeFolder(folder, force)
  const summary = path.join(folder, 'summary.txt')
  if (sameFile(summary, input)) throw new WriteRefused(`${quoted(summary)} is the input; give --out another path`)

  const done: string[] = []
  const failed: { path: string, line: string }[] = []
  for (const { entry, name } of drawings.latest) {
    const plain = path.join(folder, `${name}.ofp.json`)
    const report = reportPath(plain)
    const label = `${printablePath(input)}: ${printable(entry)}`
    const fail = (reason: string, r: Report, message = printable(reason)): void => {
      let why = `see ${printable(baseName(report))}`
      try {
        checkTargets(input, [plain, report], force)
        if (!refused(label, message, plain, report, r, force, io)) why = 'its report could not be written'
      } catch (e) {
        if (!(e instanceof WriteRefused)) throw e
        io.stderr(`ofp-convert: ${label} was not converted: ${message}. No report was written: ${e.message}`)
        why = 'its report could not be written'
      }
      failed.push({ path: entry, line: `${printable(entry)}: ${why}` })
    }
    const failWith = (key: string, reason: string): void => fail(reason, refusal('export', key, refusedDrawing(reason), entry, plain), `the drawing ${reason}`)

    if (zip.read > Math.max(MAX_READ_BYTES, MAX_GROWTH * zip.bytes)) { failWith('zip-growth', `was not read: the zip unpacks to over ${MAX_GROWTH} times its size`); continue }
    const before = zip.read
    const bytes = zip.entry(entry, MAX_DRAWING_BYTES)
    if (typeof bytes === 'string') { failWith('zip-entry', bytes === 'too large' ? `is over ${MAX_DRAWING_BYTES / MIB} MiB, the most this converter reads` : 'is damaged in the zip'); continue }
    try {
      const r = simpledraw.toOfp(decode(bytes), {
        sourceName: entry,
        outputName: plain,
        packageName: `${name}.ofp.zip`,
        images: id => {
          const at = pictures.get(id)
          if (at === undefined) return undefined
          const left = MAX_READ_BYTES - (zip.read - before)
          const got = zip.entry(at, Math.min(MAX_PICTURE_BYTES, left))
          if (got === 'too large' && left < MAX_PICTURE_BYTES) throw new OverLimit()
          return typeof got === 'string' ? undefined : got
        }
      })
      const output = path.join(folder, `${name}.ofp.${r.assets.length > 0 ? 'zip' : 'json'}`)
      checkTargets(input, [output, report], force)
      write([{ file: output, data: outputBytes(r) }, { file: report, data: r.reportText }], force, io)
      io.stdout(converted(label, output, report, r.report))
      done.push(`${printable(entry)} -> ${printable(baseName(output))}`)
    } catch (e) {
      if (e instanceof ConversionRefused) fail(e.message, e.report, e.message)
      else if (e instanceof OverLimit) failWith('zip-entry', `and its images are over ${MAX_READ_BYTES / MIB} MiB together, the most this converter reads`)
      else if (e instanceof WriteRefused) {
        io.stderr(`ofp-convert: ${label} was not converted: ${e.message}`)
        failed.push({ path: entry, line: `${printable(entry)}: its output could not be written` })
      } else failWith('internal', 'was not converted: the converter stopped on an internal error')
    }
  }
  for (const p of drawings.noLatest) {
    failed.push({ path: p, line: `${printable(p)}: it has no latest version` })
    io.stderr(`ofp-convert: ${printablePath(input)}: ${printable(p)} has no latest version`)
  }
  for (const p of drawings.misplaced) {
    failed.push({ path: p, line: `${printable(p)}: it is not in a folder of its own` })
    io.stderr(`ofp-convert: ${printablePath(input)}: ${printable(p)} is not in a folder of its own, so it was not converted`)
  }
  failed.sort((a, b) => inOrder(a.path, b.path))

  const section = (title: string, lines: string[]): string[] => ['', title, ...(lines.length > 0 ? lines : ['Nothing.']).map(l => `  ${l}`)]
  const text = [
    `Data download: ${printable(baseName(input))} -> ${printable(baseName(folder))}`,
    `Mapping revision ${MAPPING_REVISION}`,
    ...section('Converted', done),
    ...section('Not converted', failed.map(f => f.line)),
    ...section('Older versions, skipped', drawings.older.map(printable))
  ].join('\n') + '\n'
  write([{ file: summary, data: text }], force, io)
  io.stdout(`${printablePath(input)} -> ${printablePath(folder)}, summary ${printablePath(summary)}: Converted ${done.length}; Not converted ${failed.length}`)
  return failed.length > 0 ? 1 : 0
}

// A drawing and its pictures come to more than is read for one.
class OverLimit extends Error {}
