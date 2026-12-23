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
// backslashes. Each conversion runs apart, within a limit on its memory and its time
// (`isolated.ts`).

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { exportOutputName, importOutputName, packageOutputName, type simpledraw } from '../index.ts'
import { printablePath } from '../simpledraw/report/format.ts'
import { convertDownload, isDownload } from './download.ts'
import { InputRefused, USAGE, UsageError, isZip, parseCommandLine, reading, type Args } from './inputs.ts'
import { CONVERSION_LIMITS, INTERNAL, Isolated, overLimit, type Answer, type Limits } from './isolated.ts'
import { WriteRefused, checkEnding, checkTargets, outputPath, reportPath } from './outputs.ts'
import { PLAN, outputBytes } from './package.ts'
import { folderPictures } from './pictures.ts'
import { PROGRAM, converted, quoted, refusal, refused, write, type Io } from './results.ts'
import { DOWNLOAD_LIMITS, ZipFile, ZipRefused } from './zip.ts'

export type { Io } from './results.ts'

// `limits` is for tests, which need conversions stopped sooner.
export async function run (argv: string[], io: Io, limits: Limits = CONVERSION_LIMITS): Promise<0 | 1 | 2> {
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
  const worker = new Isolated(limits)
  try {
    return await convert(args, io, worker)
  } catch (e) {
    if (e instanceof InputRefused || e instanceof WriteRefused) {
      io.stderr(`${PROGRAM}: ${e.message}`)
      return 1
    }
    io.stderr(`${PROGRAM}: the converter stopped on an internal error; nothing was converted`)
    return 1
  } finally {
    await worker.close()
  }
}

// The answer, where it is of the kind asked for. One that says the input was refused before
// any conversion, or that the worker was stopped while reading it, is thrown as a refusal.
function expected<A extends Answer> (a: Answer, kind: A['kind'], input: string, limits: Limits): A {
  if (a.kind === kind) return a as A
  if (a.kind === 'input-refused') throw new InputRefused(a.message)
  if (a.kind === 'stopped') throw new InputRefused(`${quoted(input)} was not converted: ${a.why === 'internal' ? INTERNAL : `it ${overLimit(a.why, limits)}`}`)
  throw new Error(`unexpected answer ${a.kind}`)
}

const NO_IMAGES = '--images goes with a SimpleDraw drawing saved as .json, whose pictures are in a folder beside it; nothing was converted'

async function convert (args: Args, io: Io, worker: Isolated): Promise<0 | 1> {
  if (reading(args.input, () => isZip(args.input))) return await convertZip(args, io, worker)
  const { format } = expected<Answer & { kind: 'read' }>(await worker.do({ kind: 'read', file: args.input, from: args.from }), 'read', args.input, worker.limits)
  if (format === undefined) {
    throw new InputRefused(`${quoted(args.input)} is neither a SimpleDraw drawing nor an OFP file; nothing was converted. If it is one of them, say which with --from simpledraw or --from ofp`)
  }
  if (format === 'ofp') {
    if (args.images !== undefined) throw new InputRefused(NO_IMAGES)
    const { output, report } = targets(args, importOutputName(args.input), true)
    return imported(args, output, report, await worker.do({ kind: 'import', names: { sourceName: args.input, outputName: output } }), worker, io)
  }
  // Only to refuse a folder that is not there before anything else is done.
  if (args.images !== undefined) folderPictures(args.images)
  // The report's name is the same whether the output is a file or a package. With --images,
  // which of the two is written is known only once the drawing is converted, so the report
  // alone is checked before, and the output after. Only the one written is checked: an OFP
  // file there does not stop a package being written, nor a package an OFP file.
  const output = outputPath(args.input, exportOutputName(args.input), args.out)
  const report = reportPath(output)
  const packaged = args.images === undefined ? output : outputPath(args.input, packageOutputName(args.input), args.out)
  if (args.images === undefined) {
    checkEnding(output, false)
    checkTargets(args.input, [output, report], args.force)
  } else checkTargets(args.input, [report], args.force)
  const r = await worker.do({ kind: 'export', names: { sourceName: args.input, outputName: output, packageName: packaged }, images: args.images })
  if (r.kind === 'input-refused') throw new InputRefused(r.message)
  if (r.kind === 'refused') {
    refused(quoted(args.input), r.message, output, report, r.report, args.force, io)
    return 1
  }
  if (r.kind === 'stopped') return stopped(args, 'export', r.why, output, report, worker, io)
  if (r.kind !== 'exported') throw new Error(`unexpected answer ${r.kind}`)
  const written = r.assets.length > 0 ? packaged : output
  if (args.images !== undefined) {
    checkEnding(written, r.assets.length > 0, ', since no picture was used')
    checkTargets(args.input, [written, report], args.force)
  }
  write([{ file: written, data: outputBytes(r) }, { file: report, data: r.reportText }], args.force, io)
  io.stdout(converted(printablePath(args.input), written, report, r.report))
  return 0
}

// The output's and its report's paths, once it is known that they may be written.
// `writesFile` says that a SimpleDraw file is to be written, whose name must not end .zip; a
// refusal writes the report alone.
function targets (args: Args, defaultName: string, writesFile: boolean): { output: string, report: string } {
  const output = outputPath(args.input, defaultName, args.out)
  const report = reportPath(output)
  if (writesFile) checkEnding(output, false)
  checkTargets(args.input, [output, report], args.force)
  return { output, report }
}

// A conversion stopped at a limit: its report says so, and nothing else is written.
function stopped (args: Args, direction: 'export' | 'import', why: 'memory' | 'time' | 'internal', output: string, report: string, worker: Isolated, io: Io): 1 {
  if (why === 'internal') {
    refused(quoted(args.input), INTERNAL, output, report, refusal(direction, 'internal', `The file was not converted: ${INTERNAL}`, args.input, output), args.force, io)
    return 1
  }
  refused(quoted(args.input), `it ${overLimit(why, worker.limits)}`, output, report, refusal(direction, `${why}-limit`, `The file ${overLimit(why, worker.limits)}`, args.input, output), args.force, io)
  return 1
}

function imported (args: Args, output: string, report: string, a: Answer, worker: Isolated, io: Io): 0 | 1 {
  if (a.kind === 'zip-refused') throw new ZipRefused(a.message)
  if (a.kind === 'stopped') return stopped(args, 'import', a.why, output, report, worker, io)
  if (a.kind !== 'imported') throw new Error(`unexpected answer ${a.kind}`)
  const r: ReturnType<typeof simpledraw.fromOfp> = a.result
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
async function convertZip (args: Args, io: Io, worker: Isolated): Promise<0 | 1> {
  if (args.images !== undefined) throw new InputRefused(NO_IMAGES)
  let zip: ZipFile | undefined
  try {
    zip = reading(args.input, () => new ZipFile(args.input, DOWNLOAD_LIMITS))
    if (zip.has(PLAN)) {
      if (args.from === 'simpledraw') throw new InputRefused(`${quoted(args.input)} is an OFP package, not a SimpleDraw drawing; nothing was converted`)
      const { output, report } = targets(args, importOutputName(args.input), true)
      return imported(args, output, report, await worker.do({ kind: 'package', zip: args.input, names: { sourceName: args.input, outputName: output } }), worker, io)
    }
    // The last part of a split download, holding only the account's files and pictures, is
    // still a download, with nothing to convert.
    if (isDownload(zip.names)) {
      if (args.from === 'ofp') throw new InputRefused(`${quoted(args.input)} is a SimpleDraw data download, not an OFP file; nothing was converted`)
      return await convertDownload(zip, args.input, args.out, args.force, io, worker)
    }
    throw new ZipRefused(`it is neither an OFP package (${PLAN} at its root) nor a SimpleDraw data download (a drawings folder or a part file at its root, or account.json or contents.txt with pictures)`)
  } catch (e) {
    if (!(e instanceof ZipRefused)) throw e
    const { output, report } = targets(args, importOutputName(args.input), false)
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
  void run(process.argv.slice(2), {
    stdout: line => { process.stdout.write(line + '\n') },
    stderr: line => { process.stderr.write(line + '\n') }
  }).then(code => { process.exitCode = code })
}
