// Where the command line writes, and how: the output's path, its loss report's path
// beside it, the refusal to replace an existing file without `--force`, and the
// writes themselves.

import fs from 'node:fs'
import path from 'node:path'
import { printable } from '../simpledraw/report/format.ts'

// A problem writing: exit 1.
export class WriteRefused extends Error {}

const quoted = (s: string): string => `"${printable(s)}"`

// The output's path: beside the input under its default name, or `--out`. An `--out`
// that is an existing folder, or ends with a path separator, names the folder the
// output goes in under its default name; otherwise it names the output itself.
export function outputPath (input: string, defaultName: string, out: string | undefined): string {
  if (out === undefined) return path.join(path.dirname(input), defaultName)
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

// The report sits beside the output: the output's name with its `.json` or `.zip`
// replaced by `.loss-report.txt`, or with `.loss-report.txt` added when it has
// neither.
export function reportPath (output: string): string {
  return output.replace(/\.(json|zip)$/i, '') + '.loss-report.txt'
}

const samePath = (a: string, b: string): boolean => {
  const ra = path.resolve(a)
  const rb = path.resolve(b)
  return process.platform === 'win32' || process.platform === 'darwin' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb
}

// Before anything is converted: the output and its report must not be the input,
// nor exist already unless `--force` says they may be replaced.
export function checkTargets (input: string, targets: string[], force: boolean): void {
  for (const t of targets) {
    if (samePath(t, input)) throw new WriteRefused(`${quoted(t)} is the input; give --out another path`)
  }
  if (samePath(targets[0], targets[1])) throw new WriteRefused(`the output and its loss report would both be ${quoted(targets[0])}`)
  if (force) return
  for (const t of targets) {
    if (exists(t)) throw new WriteRefused(`${quoted(t)} already exists; nothing was written. Use --force to replace it`)
  }
}

function exists (p: string): boolean {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

// Writes the file; without `--force`, only if nothing is there yet.
export function writeFile (file: string, data: Uint8Array | string, force: boolean): void {
  try {
    fs.writeFileSync(file, data, { flag: force ? 'w' : 'wx' })
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw new WriteRefused(`${quoted(file)} already exists; nothing was written. Use --force to replace it`)
    if (code === 'ENOENT') throw new WriteRefused(`cannot write ${quoted(file)}: its folder does not exist`)
    if (code === 'EISDIR') throw new WriteRefused(`cannot write ${quoted(file)}: it is a folder`)
    if (code === 'EACCES' || code === 'EPERM') throw new WriteRefused(`cannot write ${quoted(file)}: permission denied`)
    throw new WriteRefused(`cannot write ${quoted(file)}`)
  }
}

// Writes the output and then its report. If the report cannot be written, the
// output just written is removed, so no output is ever left without its report.
export function writeOutputAndReport (output: string, data: Uint8Array | string, report: string, reportText: string, force: boolean): void {
  writeFile(output, data, force)
  try {
    writeFile(report, reportText, force)
  } catch (e) {
    try { fs.unlinkSync(output) } catch {}
    throw e
  }
}
