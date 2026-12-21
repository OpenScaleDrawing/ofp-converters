#!/usr/bin/env node
// ofp-convert: SimpleDraw drawings to OFP files and back, from the command line. The input
// may also be an OFP package, or SimpleDraw's "Download all my data", whose drawings are all
// converted into a folder. `--images` gives a drawing's pictures, and it then becomes a
// package.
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
import { ConversionRefused, exportOutputName, importOutputName, packageOutputName, simpledraw } from '../index.ts'
import { printablePath } from '../simpledraw/report/format.ts'
import { DRAWINGS, convertDownload } from './download.ts'
import { InputRefused, USAGE, UsageError, decode, isZip, parseCommandLine, readInput, reading, recognise, type Args, type Format } from './inputs.ts'
import { WriteRefused, checkTargets, outputPath, reportPath } from './outputs.ts'
import { PLAN, fromPackage, outputBytes } from './package.ts'
import { folderPictures } from './pictures.ts'
import { PROGRAM, converted, quoted, refusal, refused, write, type Io } from './results.ts'
import { DOWNLOAD_LIMITS, ZipFile, ZipRefused } from './zip.ts'

export type { Io } from './results.ts'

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
  if (reading(args.input, () => isZip(args.input))) return convertZip(args, io)
  const bytes = readInput(args.input)
  const text = decode(bytes)
  const format: Format | undefined = args.from ?? recognise(text)
  if (format === undefined) {
    throw new InputRefused(`${quoted(args.input)} is neither a SimpleDraw drawing nor an OFP file; nothing was converted. If it is one of them, say which with --from simpledraw or --from ofp`)
  }
  if (format === 'ofp') {
    if (args.images !== undefined) throw new InputRefused(NO_IMAGES)
    const { output, report } = targets(args, importOutputName(args.input))
    return imported(args, output, report, simpledraw.fromOfp(bytes, { sourceName: args.input, outputName: output }), io)
  }
  const images = args.images === undefined ? undefined : folderPictures(args.images)
  // The report's name is the same whether the output is a file or a package.
  const { output, report } = targets(args, exportOutputName(args.input))
  const packaged = images === undefined ? output : outputPath(args.input, packageOutputName(args.input), args.out)
  if (packaged !== output) checkTargets(args.input, [packaged, report], args.force)
  let r
  try {
    r = simpledraw.toOfp(text, { sourceName: args.input, outputName: output, packageName: packaged, images })
  } catch (e) {
    if (!(e instanceof ConversionRefused)) throw e
    refused(quoted(args.input), e.message, output, report, e.report, args.force, io)
    return 1
  }
  const written = r.assets.length > 0 ? packaged : output
  write([{ file: written, data: outputBytes(r) }, { file: report, data: r.reportText }], args.force, io)
  io.stdout(converted(printablePath(args.input), written, report, r.report))
  return 0
}

const NO_IMAGES = '--images goes with a SimpleDraw drawing saved as .json, whose pictures are in a folder beside it; nothing was converted'

// The output's and its report's paths, once it is known that they may be written.
function targets (args: Args, defaultName: string): { output: string, report: string } {
  const output = outputPath(args.input, defaultName, args.out)
  const report = reportPath(output)
  checkTargets(args.input, [output, report], args.force)
  return { output, report }
}

function imported (args: Args, output: string, report: string, r: ReturnType<typeof simpledraw.fromOfp>, io: Io): 0 | 1 {
  if (!r.ok) {
    refused(quoted(args.input), r.reason, output, report, r.report, args.force, io)
    return 1
  }
  write([{ file: output, data: r.text }, { file: report, data: r.reportText }], args.force, io)
  io.stdout(converted(printablePath(args.input), output, report, r.report))
  return 0
}

// A zip is an OFP package, or everything SimpleDraw holds for an account; any other is
// refused, as is one that cannot be read safely.
function convertZip (args: Args, io: Io): 0 | 1 {
  if (args.images !== undefined) throw new InputRefused(NO_IMAGES)
  let zip: ZipFile | undefined
  try {
    zip = reading(args.input, () => new ZipFile(args.input, DOWNLOAD_LIMITS))
    if (zip.has(PLAN)) {
      if (args.from === 'simpledraw') throw new InputRefused(`${quoted(args.input)} is an OFP package, not a SimpleDraw drawing; nothing was converted`)
      const { output, report } = targets(args, importOutputName(args.input))
      return imported(args, output, report, fromPackage(zip, { sourceName: args.input, outputName: output }), io)
    }
    if (zip.names.some(n => n.startsWith(DRAWINGS))) {
      if (args.from === 'ofp') throw new InputRefused(`${quoted(args.input)} is a SimpleDraw data download, not an OFP file; nothing was converted`)
      return convertDownload(zip, args.input, args.out, args.force, io)
    }
    throw new ZipRefused(`it is neither an OFP package (${PLAN} at its root) nor a SimpleDraw data download (a drawings folder at its root)`)
  } catch (e) {
    if (!(e instanceof ZipRefused)) throw e
    const { output, report } = targets(args, importOutputName(args.input))
    refused(quoted(args.input), e.message, output, report, refusal('import', 'zip', `The zip cannot be converted: ${e.message}`, args.input, output), args.force, io)
    return 1
  } finally {
    zip?.close()
  }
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
