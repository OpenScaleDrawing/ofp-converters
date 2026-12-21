#!/usr/bin/env node
// ofp-convert: SimpleDraw drawings to OFP files and back, from the command line.
//
//   ofp-convert <input> [--out <path>] [--images <dir>] [--from simpledraw|ofp] [--force] [--help]
//
// Exit codes: 0 converted (an import that dropped elements is still converted; its
// report says what); 1 refused or failed; 2 a usage error. Each conversion, refused
// or not, writes its loss report beside the output. On stdout, one line per output:
// the input, the output, the report, and how many lines each report section holds.
// Refusals and errors go to stderr. Every value printed is escaped; a path keeps its
// backslashes.

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ConversionRefused, exportOutputName, importOutputName, simpledraw } from '../index.ts'
import { REFUSED_SECTION, baseName, formatReport, printable, printablePath, type Report } from '../simpledraw/report/format.ts'
import { InputRefused, USAGE, UsageError, decode, isZip, parseCommandLine, readInput, recognise, type Args, type Format } from './inputs.ts'
import { WriteRefused, checkTargets, exists, outputPath, reportPath, writeFiles } from './outputs.ts'

export interface Io {
  stdout (line: string): void
  stderr (line: string): void
}

const PROGRAM = 'ofp-convert'
const quoted = (s: string): string => `"${printablePath(s)}"`

// The report's sections and how many lines each holds.
export function sectionCounts (report: Report): string {
  return report.sections.map(s => `${printable(s.title)} ${s.lines.length}`).join('; ')
}

export function run (argv: string[], io: Io): 0 | 1 | 2 {
  let args: Args
  try {
    args = parseCommandLine(argv)
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    io.stderr(`${PROGRAM}: ${e.message}`)
    io.stderr(USAGE)
    return 2
  }
  if (args.help) {
    io.stdout(USAGE)
    return 0
  }
  try {
    return convert(args, io)
  } catch (e) {
    if (e instanceof InputRefused || e instanceof WriteRefused) {
      io.stderr(`${PROGRAM}: ${e.message}`)
      return 1
    }
    io.stderr(`${PROGRAM}: the converter stopped on an internal error; nothing was converted`)
    return 1
  }
}

function convert (args: Args, io: Io): 0 | 1 {
  if (args.images !== undefined) {
    throw new InputRefused('this version of the converter does not read images, so --images is not available yet; nothing was converted')
  }
  const bytes = readInput(args.input)
  if (isZip(args.input, bytes)) {
    throw new InputRefused(`${quoted(args.input)} is a .zip file; this version of the converter does not read .zip files ("Download all my data" bundles or OFP packages) yet, only SimpleDraw drawings and OFP files saved as .json`)
  }
  const text = decode(bytes)
  const format: Format | undefined = args.from ?? recognise(text)
  if (format === undefined) {
    throw new InputRefused(`${quoted(args.input)} is neither a SimpleDraw drawing nor an OFP file; nothing was converted. If it is one of them, say which with --from simpledraw or --from ofp`)
  }
  const defaultName = format === 'simpledraw' ? exportOutputName(args.input) : importOutputName(args.input)
  const output = outputPath(args.input, defaultName, args.out)
  const report = reportPath(output)
  checkTargets(args.input, [output, report], args.force)
  const names = { sourceName: args.input, outputName: output }

  if (format === 'simpledraw') {
    let r
    try {
      r = simpledraw.toOfp(text, names)
    } catch (e) {
      if (!(e instanceof ConversionRefused)) throw e
      return refused(args.input, e.message, output, report, e.report, e.reportText, args.force, io)
    }
    write([{ file: output, data: r.bytes }, { file: report, data: r.reportText }], args.force, io)
    io.stdout(converted(args.input, output, report, r.report))
    return 0
  }
  const r = simpledraw.fromOfp(bytes, names)
  if (!r.ok) return refused(args.input, r.reason, output, report, r.report, r.reportText, args.force, io)
  write([{ file: output, data: r.text }, { file: report, data: r.reportText }], args.force, io)
  io.stdout(converted(args.input, output, report, r.report))
  return 0
}

function write (files: { file: string, data: Uint8Array | string }[], force: boolean, io: Io): void {
  for (const left of writeFiles(files, force)) io.stderr(`${PROGRAM}: could not remove ${quoted(left)}, which holds the file that was replaced`)
}

function converted (input: string, output: string, report: string, r: Report): string {
  return `${printablePath(input)} -> ${printablePath(output)}, report ${printablePath(report)}: ${sectionCounts(r)}`
}

// A refused conversion writes its report and no output, and never removes one that
// was there before: its report says so. `reason` comes escaped. If the report
// cannot be written, the reason is still printed.
function refused (input: string, reason: string, output: string, report: string, r: Report, reportText: string, force: boolean, io: Io): 1 {
  const text = exists(output) ? formatReport(withLine(r, `The file already at ${baseName(output)} was left unchanged; it is not this conversion's output`)) : reportText
  const why = `${PROGRAM}: ${quoted(input)} was not converted: ${reason}.`
  try {
    write([{ file: report, data: text }], force, io)
  } catch (e) {
    if (!(e instanceof WriteRefused)) throw e
    io.stderr(`${why} No report was written: ${e.message}`)
    return 1
  }
  io.stderr(`${why} Report: ${printablePath(report)}`)
  return 1
}

// The report with one more line in its "Refused" section.
function withLine (r: Report, text: string): Report {
  return { ...r, sections: r.sections.map(s => (s.title === REFUSED_SECTION ? { ...s, lines: [...s.lines, { text }] } : s)) }
}

const isMain = (): boolean => {
  if (process.argv[1] === undefined) return false
  try {
    // Through `npm link` or an installed bin, the script may be reached by a link.
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  process.exitCode = run(process.argv.slice(2), {
    stdout: line => { process.stdout.write(line + '\n') },
    stderr: line => { process.stderr.write(line + '\n') }
  })
}
