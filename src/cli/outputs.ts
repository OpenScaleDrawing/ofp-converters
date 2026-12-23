// Where the command line writes, and how: the output's path, its loss report's path
// beside it, the refusal to replace an existing file without `--force`, and the
// writes themselves, which never destroy a file that was there before.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { printablePath } from '../simpledraw/report/format.ts'

// A problem writing: exit 1.
export class WriteRefused extends Error {}

export const quoted = (s: string): string => `"${printablePath(s)}"`

// A path as the platform resolves it: `a.json/.` is `a.json`. The tests of a name's ending
// read this, so that a trailing `.` segment hides nothing.
const resolved = (p: string): string => path.normalize(p)

// The output's path: beside the input under its default name, or `--out`. An `--out`
// that is an existing folder, or ends with a path separator, names the folder the
// output goes in under its default name; otherwise it names the output itself. A name
// ending in a dot or a space is refused: Windows drops such an ending, so the file or
// folder written could not be opened or removed by name with its own tools.
export function outputPath (input: string, defaultName: string, out: string | undefined): string {
  if (out === undefined) return path.join(path.dirname(input), defaultName)
  const last = path.basename(resolved(out))
  if (last !== '.' && last !== '..' && /[. ]$/.test(last)) throw new WriteRefused(`${quoted(out)} ends in a dot or a space, which Windows drops from a name; nothing was written. Give --out a name without it`)
  if (/[\\/]$/.test(out) || isFolder(out)) return path.join(out, defaultName)
  return out
}

function isFolder (p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

// An output's name says what it holds: a package's ends `.zip`, and an OFP or SimpleDraw
// file's does not, so that a reader that goes by the name opens it as what it is. `why`
// says why the output is not a package, where that may not be plain.
export function checkEnding (output: string, packaged: boolean, why = ''): void {
  const zip = /\.zip$/i.test(output)
  if (packaged && !zip) throw new WriteRefused(`the output is an OFP package, whose name ends .zip, and ${quoted(output)} does not; nothing was written. Give --out a name ending .zip`)
  if (!packaged && zip) throw new WriteRefused(`the output is a JSON file${why}, and ${quoted(output)} ends .zip, as a package's name does; nothing was written. Give --out a name ending .json`)
}

// A data download's output is a folder, whose name, by the same rule, ends neither as a
// package's nor as a file's.
export function checkFolderEnding (folder: string): void {
  const ending = /\.(zip|json)$/i.exec(resolved(folder))?.[0]
  if (ending !== undefined) throw new WriteRefused(`the output is a folder, and ${quoted(folder)} ends ${ending}, as a file's name does; nothing was written. Give --out a name without that ending`)
}

// The report sits beside the output: the output's name with its `.json` or `.zip`
// replaced by `.loss-report.txt`, or with `.loss-report.txt` added when it has
// neither.
export function reportPath (output: string): string {
  return output.replace(/\.(json|zip)$/i, '') + '.loss-report.txt'
}

// Two paths compared as text, as the platform compares names: without regard to
// case on Windows and macOS.
export function samePath (a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const ra = path.resolve(a)
  const rb = path.resolve(b)
  return platform === 'win32' || platform === 'darwin' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb
}

function identity (p: string): fs.BigIntStats | undefined {
  try {
    return fs.statSync(p, { bigint: true })
  } catch {
    return undefined
  }
}

// Whether two paths name one file. Where both exist, by the file's identity (its
// device and file number), so that a link to a file, or another name for it (a
// short 8.3 name, another case), is the file; otherwise, or where the file system
// gives no file number, by the paths themselves.
export function sameFile (a: string, b: string): boolean {
  const ia = identity(a)
  const ib = identity(b)
  if (ia !== undefined && ib !== undefined && ia.ino !== 0n && ib.ino !== 0n) return ia.dev === ib.dev && ia.ino === ib.ino
  return samePath(a, b)
}

// Before anything is written: the output and its report must not be the input,
// nor exist already unless `--force` says they may be replaced; and what `--force`
// would replace must be a file that can be written. With one target, the report alone.
export function checkTargets (input: string, targets: [string, string] | [string], force: boolean): void {
  for (const t of targets) {
    if (sameFile(t, input)) throw new WriteRefused(`${quoted(t)} is the input; give --out another path`)
  }
  if (targets.length === 2 && sameFile(targets[0], targets[1])) throw new WriteRefused(`the output and its loss report would both be ${quoted(targets[0])}`)
  for (const t of targets) {
    let st: fs.Stats
    try {
      st = fs.lstatSync(t)
    } catch {
      continue
    }
    if (!force) throw new WriteRefused(`${quoted(t)} already exists; nothing was written. Use --force to replace it`)
    if (st.isDirectory()) throw new WriteRefused(`cannot write ${quoted(t)}: it is a folder`)
    if (st.isSymbolicLink()) continue
    try {
      fs.accessSync(t, fs.constants.W_OK)
    } catch {
      throw new WriteRefused(`cannot write ${quoted(t)}: permission denied`)
    }
  }
}

// Makes the folder a conversion of several files writes in. One that is there already is
// written in only with `--force`, unless it is empty (as a run that was stopped before it
// wrote anything leaves it), and never through a link.
export function makeFolder (folder: string, force: boolean): void {
  if (!exists(folder)) {
    try {
      fs.mkdirSync(folder)
    } catch (e) {
      throw problem(e, folder)
    }
    return
  }
  if (!fs.lstatSync(folder).isDirectory()) throw new WriteRefused(`cannot write in ${quoted(folder)}: it is not a folder`)
  if (!force && !isEmpty(folder)) throw new WriteRefused(`${quoted(folder)} already exists; nothing was written. Use --force to replace the files in it`)
}

function isEmpty (folder: string): boolean {
  try {
    return fs.readdirSync(folder).length === 0
  } catch {
    return false
  }
}

export function exists (p: string): boolean {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

const problem = (e: unknown, file: string): WriteRefused => {
  const code = (e as NodeJS.ErrnoException).code
  if (code === 'EEXIST') return new WriteRefused(`${quoted(file)} already exists; nothing was written. Use --force to replace it`)
  if (code === 'ENOENT') return new WriteRefused(`cannot write ${quoted(file)}: its folder does not exist`)
  if (code === 'EISDIR') return new WriteRefused(`cannot write ${quoted(file)}: it is a folder`)
  if (code === 'EACCES' || code === 'EPERM') return new WriteRefused(`cannot write ${quoted(file)}: permission denied`)
  if (code === 'EBUSY') return new WriteRefused(`cannot write ${quoted(file)}: it is in use`)
  return new WriteRefused(`cannot write ${quoted(file)}`)
}

// A temporary name beside `file`. It carries random bytes as well as the process
// id, so that a file left by an interrupted run (whose process id may come round
// again) is not met; and a name that is met all the same is passed over, never
// replaced or removed.
const NAME_TRIES = 100
const besideName = (file: string): string =>
  path.join(path.dirname(file), `.ofp-convert-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`)

// Writes `data` under a new temporary name beside `file`, created exclusively.
// Test only: `taken` is given each name before it is tried.
function writeTemporary (file: string, data: Uint8Array | string, taken?: (name: string) => void): string {
  for (let i = 0; i < NAME_TRIES; i++) {
    const t = besideName(file)
    taken?.(t)
    try {
      fs.writeFileSync(t, data, { flag: 'wx' })
      return t
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
      // The name was free and the write began, so what is there is this run's.
      try { fs.unlinkSync(t) } catch {}
      throw e
    }
  }
  throw new Error('no free temporary name')
}

// A temporary name beside `file` that nothing has, to move `file` aside to.
function asideName (file: string, taken?: (name: string) => void): string {
  for (let i = 0; i < NAME_TRIES; i++) {
    const b = besideName(file)
    taken?.(b)
    if (!exists(b)) return b
  }
  throw new Error('no free temporary name')
}

export interface Planned {
  file: string
  data: Uint8Array | string
}

// Test only: called before each step of `writeFiles`; a throw stands for that
// step failing.
export type Fault = (step: 'temporary' | 'aside' | 'place', file: string) => void
// Test only: given each temporary name before it is tried, so a test can put a
// file there first.
export type NameHook = (name: string) => void

// Writes each file under a temporary name beside it, then puts it in place: with
// `--force`, a file already there is first moved aside, and removed only once every
// file is in place; without, a file that appears meanwhile is not replaced. If any
// step fails, every file is left as it was before, and nothing this run wrote is
// left behind. Returns the names of files moved aside that could not be removed
// after all: each holds what was there before.
export function writeFiles (files: Planned[], force: boolean, fault?: Fault, names?: NameHook): string[] {
  const temporary: string[] = []
  const aside: [string, string][] = []
  const placed: string[] = []
  try {
    for (const f of files) {
      try {
        fault?.('temporary', f.file)
        temporary.push(writeTemporary(f.file, f.data, names))
      } catch (e) {
        throw problem(e, f.file)
      }
    }
    if (force) {
      for (const f of files) {
        if (!exists(f.file)) continue
        let b: string
        try {
          b = asideName(f.file, names)
          fault?.('aside', f.file)
          fs.renameSync(f.file, b)
        } catch (e) {
          throw problem(e, f.file)
        }
        aside.push([f.file, b])
      }
    }
    files.forEach((f, i) => {
      try {
        fault?.('place', f.file)
        put(temporary[i], f.file, force)
      } catch (e) {
        throw problem(e, f.file)
      }
      placed.push(f.file)
    })
  } catch (e) {
    for (const p of placed) try { fs.unlinkSync(p) } catch {}
    const kept: string[] = []
    for (const [f, b] of aside) {
      try {
        fs.renameSync(b, f)
      } catch {
        kept.push(`the earlier ${quoted(f)} is kept as ${quoted(b)}`)
      }
    }
    for (const t of temporary) try { fs.unlinkSync(t) } catch {}
    if (kept.length > 0 && e instanceof Error) e.message += `; ${kept.join('; ')}`
    throw e
  }
  const left: string[] = []
  for (const [, b] of aside) {
    try {
      fs.unlinkSync(b)
    } catch {
      left.push(b)
    }
  }
  return left
}

// Gives the temporary file its name. Without `--force`, by a link, which fails if
// the name is taken; where the file system has no links, by an exclusive copy.
function put (temporary: string, file: string, force: boolean): void {
  if (force) {
    fs.renameSync(temporary, file)
    return
  }
  try {
    fs.linkSync(temporary, file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e
    fs.copyFileSync(temporary, file, fs.constants.COPYFILE_EXCL)
  }
  fs.unlinkSync(temporary)
}
