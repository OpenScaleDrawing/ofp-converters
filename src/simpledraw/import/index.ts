// The import, OFP to SimpleDraw: read the file, rebuild it, and check that
// SimpleDraw would load the result as written. Only a file OFP's reader rules
// refuse, a value the rebuild's arithmetic cannot carry, or a converter bug (repairs
// that do not settle, a file the load check finds SimpleDraw would not load, or
// something found that the report has no line for) stops it. Either way the result carries
// its loss report.

import { boundedList } from '../../util/bounded.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { getAt, notFinite, parsePointer } from '../../util/pointer.ts'
import { ReportError, importReport, ofpRef, refusedImportReport, type ImportRefusal } from '../report/build.ts'
import { NOUNS } from '../report/kinds-import.ts'
import { formatReport, printable, type Report } from '../report/format.ts'
import type { AssetSource } from '../sections/images.ts'
import { loadCheckProblems } from './loadcheck.ts'
import { OfpRefusedError, readOfp } from './read.ts'
import { rebuild, type MadeFrom, type RebuildNotes } from './rebuild.ts'
import { RepairsUnsettledError, type RepairOptions } from './repair.ts'

export type ImportResult =
  | { ok: true, simpledraw: JsonObject, text: string, notes: RebuildNotes, report: Report, reportText: string }
  | { ok: false, kind: ImportRefusal['kind'], reason: string, notes?: RebuildNotes, report: Report, reportText: string }

export interface ImportOptions {
  // The input's and output's names, for the report's first line.
  names?: { input: string, output: string }
  // The files of the package the document came in, by name.
  assets?: AssetSource
  // Test only: changes the SimpleDraw file and the notes after the rebuild, before
  // the load check and the report, so a test can show that a file SimpleDraw would
  // not load, or a note the report has no line for, stops the import.
  fault?: (file: JsonObject, notes: RebuildNotes) => void
  // Test only: the stair-pattern tolerance the rebuild uses.
  stairPattern?: number
  // Test only: how the repairs run.
  repairs?: RepairOptions
}

export function importOfp (input: string | Uint8Array | JsonObject, options: ImportOptions = {}): ImportResult {
  const names = options.names ?? { input: 'input', output: 'input.json' }
  let read
  try {
    read = readOfp(input)
    const file = read.asRead
    // Parsed data may hold numbers JSON has no form for. Checked here and not in
    // `readOfp`, which the export also reads its own rebuild through: a number its
    // arithmetic took too far is refused there in its own words. Text is not checked:
    // JSON allows a number too large to read, and the repairs treat it as any other
    // wrong value.
    if (typeof input !== 'string' && !ArrayBuffer.isView(input)) {
      const reasons = notFinite(file).map(p => `${p} is ${String(getAt(file, p))}, which JSON cannot hold`)
      if (reasons.length > 0) throw new OfpRefusedError(`the file holds a value the converter cannot carry: ${boundedList(reasons)}`, { kind: 'value', reason: boundedList(reasons) })
    }
  } catch (e) {
    if (e instanceof OfpRefusedError) {
      const report = refusedImportReport(e.refusal, names)
      return { ok: false, kind: e.refusal.kind, reason: printable(e.message), report, reportText: formatReport(report) }
    }
    throw e
  }
  let rebuilt
  try {
    rebuilt = rebuild(read, { stairPattern: options.stairPattern, repairs: options.repairs, assets: options.assets })
  } catch (e) {
    if (e instanceof OfpRefusedError) {
      const report = refusedImportReport(e.refusal, names)
      return { ok: false, kind: e.refusal.kind, reason: printable(e.message), report, reportText: formatReport(report) }
    }
    if (!(e instanceof RepairsUnsettledError)) throw e
    const report = refusedImportReport({ kind: 'unsettled', reason: e.message }, names)
    return { ok: false, kind: 'unsettled', reason: printable(`converter bug: ${e.message}`), report, reportText: formatReport(report) }
  }
  const { file, notes, asWritten, madeFrom } = rebuilt
  options.fault?.(file, notes)
  // A number the rebuild's arithmetic took past the largest (a label's size so
  // large that its fontSize is Infinity) cannot be written as JSON. It is named as
  // the OFP file holds it.
  const unworkable = [...new Set(notFinite(file).map(p => tooLarge(file, p, madeFrom)))]
  if (unworkable.length > 0) {
    const reason = boundedList(unworkable)
    const report = refusedImportReport({ kind: 'value', reason }, names)
    return { ok: false, kind: 'value', reason: printable(reason), notes, report, reportText: formatReport(report) }
  }
  const problems = loadCheckProblems(file, asWritten)
  if (problems.length > 0) {
    const reason = printable(`converter bug: ${boundedList(problems)}`)
    const report = refusedImportReport({ kind: 'converter-bug', reason: boundedList(problems) }, names)
    return { ok: false, kind: 'converter-bug', reason, notes, report, reportText: formatReport(report) }
  }
  let report: Report
  try {
    report = importReport(notes, read.asRead, names)
  } catch (e) {
    if (!(e instanceof ReportError)) throw e
    const refused = refusedImportReport({ kind: 'report', reason: e.message }, names)
    return { ok: false, kind: 'report', reason: printable(`converter bug: ${e.message}`), notes, report: refused, reportText: formatReport(refused) }
  }
  // SimpleDraw writes its files with two-space indentation.
  return { ok: true, simpledraw: file, text: JSON.stringify(file, null, 2), notes, report, reportText: formatReport(report) }
}

// A value of the file written that is too large to write, by the OFP element and
// property it was rebuilt from; a value no OFP property gave, generically.
function tooLarge (file: JsonObject, pointer: string, madeFrom: ReadonlyMap<string, MadeFrom>): string {
  const [top, list, index, key] = parsePointer(pointer)
  const data = isJsonObject(file.data) ? file.data : {}
  const el: Json | undefined = top === 'data' && Array.isArray(data[list]) ? data[list][Number(index)] : undefined
  const from = isJsonObject(el) && typeof el.id === 'string' ? madeFrom.get(el.id) : undefined
  if (from === undefined || !Object.hasOwn(from.fields, key)) return 'a value in the file is too large to convert'
  const noun = Object.hasOwn(NOUNS, from.list) ? NOUNS[from.list][0] : 'element'
  return `${noun} ${ofpRef(from.list, from.index, from.id).id}'s ${from.fields[key]} is too large to convert`
}
