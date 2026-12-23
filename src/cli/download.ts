// SimpleDraw's "Download all my data": a zip with a folder for each drawing under
// `drawings`, holding every version of it, and the account's pictures under `images`. The
// latest version of each drawing is converted, one at a time, into one folder, with a
// summary of them all. Each drawing is converted apart, within a limit on its memory and its
// time, so one that cannot be converted stops nothing else. The files about the account are
// never opened, and nothing written or printed mentions them.
//
// SimpleDraw splits a large download into parts, each a zip of its own. Every part but the
// last has a `part-{n}.txt` at its root, and only the last has the account's files; one
// drawing's versions, and its pictures, can be in different parts. A part is converted as a
// download is, and its summary says what may be in another part. Parts are never joined.

import path from 'node:path'
import { MAPPING_REVISION } from '../index.ts'
import { baseName, printable, printablePath, type Report } from '../simpledraw/report/format.ts'
import { INTERNAL, overLimit, type Isolated } from './isolated.ts'
import { WriteRefused, checkFolderEnding, checkTargets, makeFolder, outputPath, reportPath, sameFile } from './outputs.ts'
import { outputBytes } from './package.ts'
import { PROGRAM, converted, quoted, refusal, refusalText, refused, write, type Io } from './results.ts'
import { DOWNLOAD_ADVICE, DOWNLOAD_LIMITS, MAX_READ_BYTES, MIB, type ZipFile } from './zip.ts'

export const DRAWINGS = 'drawings/'
export const IMAGES = 'images/'
export const MAX_DRAWING_BYTES = 50 * MIB
// The most one run writes from a download, its outputs and every report, refusals' too: as
// much as it may read of one. A picture many drawings show is read once but packed into each
// drawing's output, so what a small download writes is limited here, not by what it unpacks
// to. `summary.txt`, written last, is not limited: it holds one short line per entry.
export const MAX_WRITTEN_BYTES = DOWNLOAD_LIMITS.bytes
// A download is read a drawing at a time, so what it unpacks to in all has no limit of its
// own; one that unpacks to far more than itself is stopped.
const MAX_GROWTH = 100
const LATEST = / latest \(v(\d+)\)\.json$/i
const PART_FILE = /^part-(\d+)\.txt$/i

// The account's files, which only a whole download, or the last of its parts, has at its root.
const ACCOUNT_FILES = ['account.json', 'contents.txt']
const hasAccountFiles = (names: readonly string[]): boolean => ACCOUNT_FILES.some(f => names.includes(f))

// Whether a zip is a download: drawings or a part file at its root, or the account's files
// with pictures, as the last part of a split download can be with no drawings. The account's
// files alone are not enough: `contents.txt` is a common name.
export function isDownload (names: readonly string[]): boolean {
  return names.some(n => n.startsWith(DRAWINGS) || PART_FILE.test(n)) ||
    (hasAccountFiles(names) && names.some(n => n.startsWith(IMAGES) && !n.endsWith('/')))
}

// Whether a zip is a part of a split download, and its part file and number where it has
// one part file and the number is a whole one: a part file at its root, or drawings, with
// neither of the account's files, which only the last part has. A part file beside the
// account's files is in no part SimpleDraw writes: the zip is taken as the whole download
// its account's files say it is.
export function partOf (names: readonly string[]): { file?: string, number?: number } | undefined {
  if (hasAccountFiles(names)) return undefined
  const files = names.filter(n => PART_FILE.test(n))
  if (files.length > 0) {
    const n = Number(PART_FILE.exec(files[0])![1])
    return files.length === 1 && Number.isSafeInteger(n) ? { file: files[0], number: n } : {}
  }
  return names.some(n => n.startsWith(DRAWINGS)) ? {} : undefined
}

const inOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// The most UTF-16 code units of a name made from a folder's: room for ` (2)` and the longest
// ending after it, `.ofp.loss-report.txt`, within the 255 a Windows file name may have.
const MAX_NAME = 200
// The most characters printed of a name from the archive.
const MAX_SHOWN = 300

// A name from the archive as a file name Windows allows: never a path, never a device, and
// never one whose characters would show it otherwise than it is (a right-to-left override, a
// character of no width). One too long is cut, keeping a drawing's ` (<id>)` at its end.
export function safeName (name: string): string {
  let s = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\p{Cf}\u2028\u2029]/gu, '_').replace(/[. ]+$/, '')
  if (s.length > MAX_NAME) {
    const id = / \([^()]{1,16}\)$/.exec(s)?.[0] ?? ''
    s = cut(s.slice(0, s.length - id.length), MAX_NAME - id.length).replace(/[. ]+$/, '') + id
  }
  return s === '' ? '_' : s.replace(/^((?:con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]) *)(?=\.|$)/i, '$1_')
}

// The first `n` code units of `s`, less half a pair.
const cut = (s: string, n: number): string => s.slice(0, /[\uD800-\uDBFF]/.test(s[n - 1] ?? '') ? n - 1 : n)

// A name from the archive as it is printed: escaped, and cut short where it is long.
export function shown (name: string): string {
  const p = printable(name)
  if (p.length <= MAX_SHOWN) return p
  let end = MAX_SHOWN
  // Not within an escape: `\u` and four digits, or a backslash and one character.
  const escape = /\\(?:u[0-9a-fA-F]{0,4}|.)?$/.exec(p.slice(Math.max(0, end - 6), end))
  if (escape !== null) end -= escape[0].length
  return `${cut(p, end)}... (${p.length - end} more characters)`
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
  // Folders listed by an entry of their own, and folders holding something deeper.
  const listed = new Set<string>()
  const deep = new Set<string>()
  for (const name of names) {
    if (!name.startsWith(DRAWINGS) || name === DRAWINGS) continue
    const [folder, file, ...deeper] = name.slice(DRAWINGS.length).split('/')
    if (file === '' && deeper.length === 0) {
      listed.add(folder)
      continue
    }
    if (file === undefined || deeper.length > 0) {
      if (/\.json$/i.test(name)) misplaced.push(name)
      deep.add(folder)
      continue
    }
    const files = folders.get(folder) ?? []
    folders.set(folder, files)
    if (/\.json$/i.test(file)) files.push(name)
  }
  // A folder holding only what is deeper holds no drawing of its own; an empty one is named.
  for (const folder of listed) if (!folders.has(folder) && !deep.has(folder)) folders.set(folder, [])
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

const overWritten = (limit: number): string => `was not converted: the files written from this download would come to over ${limit / MIB} MiB, the most this converter writes from one download. ${DOWNLOAD_ADVICE.replace('convert each part of it', 'Convert each part of the download')}`
const NO_ROOM = 'its report was not written: the files written from this download came to the most this converter writes from one download'
// Of the folders with no latest version and the drawings in no folder of their own, how many
// are named on stderr; summary.txt names them all.
const MAX_NAMED = 20

// What a run made of a download, for `summary.txt`: a line for each drawing.
interface Outcome { part: ReturnType<typeof partOf>, none: boolean, done: readonly string[], failed: readonly string[], older: readonly string[] }

function summaryText (input: string, folder: string, { part, none, done, failed, older }: Outcome): string {
  const section = (title: string, lines: readonly string[]): string[] => ['', title, ...(lines.length > 0 ? lines : ['Nothing.']).map(l => `  ${l}`)]
  const lines = [
    `Data download: ${shown(baseName(input))} -> ${shown(baseName(folder))}`,
    `Mapping revision ${MAPPING_REVISION}`
  ]
  if (part?.file !== undefined && part.number !== undefined) {
    lines.push(`Part ${part.number} of a download SimpleDraw split into parts (${shown(part.file)}): a drawing's versions and pictures can be in another part, so convert each part.`)
  } else if (part !== undefined) {
    lines.push('This looks like a part of a download SimpleDraw split into parts (it has neither account.json nor contents.txt): a drawing\'s versions and pictures can be in another part, so convert each part.')
  }
  if (none) lines.push(`This zip holds no drawings.${part === undefined ? ' If it is the last part of a download SimpleDraw split into parts, that is expected: convert each part.' : ''}`)
  lines.push(...section('Converted', done), ...section('Not converted', failed), ...section('Older versions, skipped', older.map(shown)))
  return lines.join('\n') + '\n'
}

// Converts each drawing's latest version into the output folder, with a report for each, and
// writes `summary.txt` last. One that fails does not stop the rest, and makes the exit code 1.
export async function convertDownload (zip: ZipFile, input: string, out: string | undefined, force: boolean, io: Io, worker: Isolated): Promise<0 | 1> {
  const drawings = drawingsIn(zip.names)
  const part = partOf(zip.names)
  const folder = outputPath(input, `${baseName(input).replace(/\.zip$/i, '')}-ofp`, out)
  checkFolderEnding(folder)
  makeFolder(folder, force)
  const summary = path.join(folder, 'summary.txt')
  if (sameFile(summary, input)) throw new WriteRefused(`${quoted(summary)} is the input; give --out another path`)

  const done: string[] = []
  const failed: { path: string, line: string }[] = []
  // What the drawings read so far have unpacked to, with their pictures. Each entry counts
  // once, however many drawings read it: a picture many drawings show is one file.
  let read = 0
  const counted = new Map<string, number>()
  // What the outputs and reports written so far come to. Once the next output would take it
  // past the limit, no more drawings are converted; a refusal's report that would is not
  // written, and the summary says so.
  const limit = worker.limits.downloadWrittenBytes ?? MAX_WRITTEN_BYTES
  let written = 0
  let full = false
  for (const { entry, name } of drawings.latest) {
    const plain = path.join(folder, `${name}.ofp.json`)
    const report = reportPath(plain)
    const label = `${printablePath(input)}: ${shown(entry)}`
    const fail = (reason: string, r: Report, message = printable(reason)): void => {
      let why = `see ${printable(baseName(report))}`
      try {
        checkTargets(input, [plain, report], force)
        const text = refusalText(r, plain)
        const size = Buffer.byteLength(text)
        if (written + size > limit) {
          io.stderr(`${PROGRAM}: ${label} was not converted: ${message}. No report was written: the files written from this download came to the most this converter writes from one download`)
          failed.push({ path: entry, line: `${shown(entry)}: ${NO_ROOM}` })
          return
        }
        if (refused(label, message, plain, report, r, force, io, text)) written += size
        else why = 'its report could not be written'
      } catch (e) {
        if (!(e instanceof WriteRefused)) throw e
        io.stderr(`${PROGRAM}: ${label} was not converted: ${message}. No report was written: ${e.message}`)
        why = 'its report could not be written'
      }
      failed.push({ path: entry, line: `${shown(entry)}: ${why}` })
    }
    const failWith = (key: string, reason: string): void => fail(reason, refusal('export', key, `The drawing ${reason}`, entry, plain), `the drawing ${reason}`)

    if (full) { failWith('write-limit', overWritten(limit)); continue }
    if (read > Math.max(MAX_READ_BYTES, MAX_GROWTH * zip.bytes)) { failWith('zip-growth', `was not read: the zip unpacks to over ${MAX_GROWTH} times its size`); continue }
    const r = await worker.do({ kind: 'drawing', zip: input, entry, names: { sourceName: entry, outputName: plain, packageName: `${name}.ofp.zip` } })
    for (const [name, bytes] of r.read ?? []) {
      const before = counted.get(name) ?? 0
      if (bytes > before) {
        read += bytes - before
        counted.set(name, bytes)
      }
    }
    if (r.kind === 'entry') { failWith('zip-entry', r.problem === 'too large' ? `is over ${MAX_DRAWING_BYTES / MIB} MiB, the most this converter reads` : 'is damaged in the zip'); continue }
    if (r.kind === 'refused') { fail(r.message, r.report, r.message); continue }
    if (r.kind === 'stopped' && r.why !== 'internal') { failWith(`${r.why}-limit`, overLimit(r.why, worker.limits)); continue }
    if (r.kind !== 'exported') { failWith('internal', `was not converted: ${INTERNAL}`); continue }
    const output = path.join(folder, `${name}.ofp.${r.assets.length > 0 ? 'zip' : 'json'}`)
    const data = outputBytes(r)
    const size = data.length + Buffer.byteLength(r.reportText)
    if (written + size > limit) {
      full = true
      failWith('write-limit', overWritten(limit))
      continue
    }
    try {
      checkTargets(input, [output, report], force)
      write([{ file: output, data }, { file: report, data: r.reportText }], force, io)
      written += size
    } catch (e) {
      if (!(e instanceof WriteRefused)) { failWith('internal', `was not converted: ${INTERNAL}`); continue }
      io.stderr(`${PROGRAM}: ${label} was not converted: ${e.message}`)
      failed.push({ path: entry, line: `${shown(entry)}: its output could not be written` })
      continue
    }
    io.stdout(converted(label, output, report, r.report))
    const elsewhere = part === undefined || r.missing === undefined || r.missing.length === 0 ? '' : `; ${r.missing.length} picture${r.missing.length === 1 ? '' : 's'} not in this part: probably in another part of this download, or not in it, so linked from SimpleDraw's image store`
    done.push(`${shown(entry)} -> ${printable(baseName(output))}${elsewhere}`)
  }
  const named = (what: string[], line: (p: string) => string): void => {
    for (const p of what.slice(0, MAX_NAMED)) io.stderr(`${PROGRAM}: ${printablePath(input)}: ${line(shown(p))}`)
    if (what.length > MAX_NAMED) io.stderr(`${PROGRAM}: ${printablePath(input)}: and ${what.length - MAX_NAMED} more, named in ${printablePath(summary)}`)
  }
  // In a part, a drawing whose latest version is in another part is no failure: the line says
  // what to do, and the exit code does not change for it.
  const noLatest = part === undefined ? 'it has no latest version' : 'its latest version is probably in another part of this download; convert that part too'
  const expectedElsewhere = part === undefined ? 0 : drawings.noLatest.length
  for (const p of drawings.noLatest) failed.push({ path: p, line: `${shown(p)}: ${noLatest}` })
  named(drawings.noLatest, p => (part === undefined ? `${p} has no latest version` : `${p} has no latest version in this part; it is probably in another part of this download`))
  for (const p of drawings.misplaced) failed.push({ path: p, line: `${shown(p)}: it is not in a folder of its own` })
  named(drawings.misplaced, p => `${p} is not in a folder of its own, so it was not converted`)
  failed.sort((a, b) => inOrder(a.path, b.path))

  const none = drawings.latest.length + drawings.older.length + drawings.noLatest.length + drawings.misplaced.length === 0
  const text = summaryText(input, folder, { part, none, done, failed: failed.map(f => f.line), older: drawings.older })
  write([{ file: summary, data: text }], force, io)
  io.stdout(`${printablePath(input)} -> ${printablePath(folder)}, summary ${printablePath(summary)}: Converted ${done.length}; Not converted ${failed.length}${none ? '; it holds no drawings' : ''}`)
  return failed.length > expectedElsewhere ? 1 : 0
}
