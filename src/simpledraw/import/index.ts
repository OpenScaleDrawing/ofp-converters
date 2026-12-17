// The import, OFP to SimpleDraw: read the file, rebuild it, and check that
// SimpleDraw would load the result as written. Only a file OFP's reader rules
// refuse, a value the rebuild's arithmetic cannot carry, or a converter bug (a file
// the load check finds SimpleDraw would not load, or something found that the
// report has no line for) stops it. Either way the result carries its loss report.

import type { JsonObject } from '../../util/json.ts'
import { notFinite } from '../../util/pointer.ts'
import { ReportError, importReport, refusedImportReport } from '../report/build.ts'
import { formatReport, printable, type Report } from '../report/format.ts'
import { loadCheckProblems } from './loadcheck.ts'
import { OfpRefusedError, readOfp } from './read.ts'
import { rebuild, type RebuildNotes } from './rebuild.ts'

export type ImportResult =
  | { ok: true, simpledraw: JsonObject, text: string, notes: RebuildNotes, report: Report, reportText: string }
  | { ok: false, reason: string, notes?: RebuildNotes, report: Report, reportText: string }

export interface ImportOptions {
  // The input's and output's names, for the report's first line.
  names?: { input: string, output: string }
  // Test only: changes the SimpleDraw file and the notes after the rebuild, before
  // the load check and the report, so a test can show that a file SimpleDraw would
  // not load, or a note the report has no line for, stops the import.
  fault?: (file: JsonObject, notes: RebuildNotes) => void
}

export function importOfp (input: string | Uint8Array | JsonObject, options: ImportOptions = {}): ImportResult {
  const names = options.names ?? { input: 'input', output: 'input.json' }
  let read
  try {
    read = readOfp(input)
  } catch (e) {
    if (e instanceof OfpRefusedError) {
      const report = refusedImportReport(e.refusal, names)
      return { ok: false, reason: printable(e.message), report, reportText: formatReport(report) }
    }
    throw e
  }
  const { file, notes, asWritten } = rebuild(read)
  options.fault?.(file, notes)
  // A number the rebuild's arithmetic took past the largest (a label's size so
  // large that its fontSize is Infinity) cannot be written as JSON.
  const unworkable = notFinite(file)
  if (unworkable.length > 0) {
    const reason = `${unworkable.join(', ')} works out to a number too large to write`
    const report = refusedImportReport({ kind: 'value', reason }, names)
    return { ok: false, reason: printable(reason), notes, report, reportText: formatReport(report) }
  }
  const problems = loadCheckProblems(file, asWritten)
  if (problems.length > 0) {
    const reason = printable(`converter bug: ${problems.join('; ')}`)
    const report = refusedImportReport({ kind: 'converter-bug', reason: problems.join('; ') }, names)
    return { ok: false, reason, notes, report, reportText: formatReport(report) }
  }
  let report: Report
  try {
    report = importReport(notes, read.asRead, names)
  } catch (e) {
    if (!(e instanceof ReportError)) throw e
    const refused = refusedImportReport({ kind: 'report', reason: e.message }, names)
    return { ok: false, reason: printable(`converter bug: ${e.message}`), notes, report: refused, reportText: formatReport(refused) }
  }
  // SimpleDraw writes its files with two-space indentation.
  return { ok: true, simpledraw: file, text: JSON.stringify(file, null, 2), notes, report, reportText: formatReport(report) }
}
