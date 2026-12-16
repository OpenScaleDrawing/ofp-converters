// The import, OFP to SimpleDraw: read the file, rebuild it, and check that
// SimpleDraw would load the result as written. Only a file OFP's reader rules
// refuse, or a converter bug the load check finds, stops it. Either way the
// result carries its loss report.

import type { JsonObject } from '../../util/json.ts'
import { importReport, refusedImportReport } from '../report/build.ts'
import { formatReport, type Report } from '../report/format.ts'
import { loadCheckProblems } from './loadcheck.ts'
import { OfpRefusedError, readOfp } from './read.ts'
import { rebuild, type RebuildNotes } from './rebuild.ts'

export type ImportResult =
  | { ok: true, simpledraw: JsonObject, text: string, notes: RebuildNotes, report: Report, reportText: string }
  | { ok: false, reason: string, notes?: RebuildNotes, report: Report, reportText: string }

export interface ImportOptions {
  // The input's and output's names, for the report's first line.
  names?: { input: string, output: string }
}

export function importOfp (input: string | Uint8Array | JsonObject, options: ImportOptions = {}): ImportResult {
  const names = options.names ?? { input: 'input', output: 'input.json' }
  let read
  try {
    read = readOfp(input)
  } catch (e) {
    if (e instanceof OfpRefusedError) {
      const report = refusedImportReport(e.refusal, names)
      return { ok: false, reason: e.message, report, reportText: formatReport(report) }
    }
    throw e
  }
  const { file, notes, asWritten } = rebuild(read)
  const problems = loadCheckProblems(file, asWritten)
  if (problems.length > 0) {
    const reason = `converter bug: ${problems.join('; ')}`
    const report = refusedImportReport({ kind: 'converter-bug', reason: problems.join('; ') }, names)
    return { ok: false, reason, notes, report, reportText: formatReport(report) }
  }
  const report = importReport(notes, read.asRead, names)
  // SimpleDraw writes its files with two-space indentation.
  return { ok: true, simpledraw: file, text: JSON.stringify(file, null, 2), notes, report, reportText: formatReport(report) }
}
