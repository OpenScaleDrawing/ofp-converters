// What the command line writes and prints for each conversion: the output with its report,
// or, for an input it refuses, the report alone.

import { REFUSED_SECTION, baseName, formatReport, printable, printablePath, type Report } from '../simpledraw/report/format.ts'
import { WriteRefused, exists, quoted, writeFiles, type Planned } from './outputs.ts'

export { quoted }

export interface Io {
  stdout (line: string): void
  stderr (line: string): void
}

export const PROGRAM = 'ofp-convert'

// The report's sections and how many lines each holds.
export function sectionCounts (report: Report): string {
  return report.sections.map(s => `${printable(s.title)} ${s.lines.length}`).join('; ')
}

export function write (files: Planned[], force: boolean, io: Io): void {
  for (const left of writeFiles(files, force)) io.stderr(`${PROGRAM}: could not remove ${quoted(left)}, which holds the file that was replaced`)
}

export function converted (input: string, output: string, report: string, r: Report): string {
  return `${input} -> ${printablePath(output)}, report ${printablePath(report)}: ${sectionCounts(r)}`
}

// A report that says only why an input was not converted, for a reason found before any
// conversion began. `reason` is a sentence in the converter's own words.
export function refusal (direction: Report['direction'], key: string, reason: string, input: string, output: string): Report {
  const what = direction === 'export' ? 'OFP' : 'SimpleDraw'
  return {
    direction,
    input: baseName(input),
    output: baseName(output),
    opening: [],
    sections: [{
      title: REFUSED_SECTION,
      lines: [{ text: `${reason}; no ${what} file was written` }],
      keys: [`refused/${key}`],
      ...(direction === 'export' ? { fileLevel: [false] } : {})
    }]
  }
}

// The text of a refused conversion's report: it writes no output, and never removes one
// that was there before, and the report then says so.
export function refusalText (r: Report, output: string): string {
  return formatReport(exists(output) ? withLine(r, `The file already at ${baseName(output)} was left unchanged; it is not this conversion's output`) : r)
}

// A refused conversion writes its report (`text`, by default `refusalText`'s) and no
// output. `input` and `reason` come escaped. If the report cannot be written, the reason is
// still printed, and it returns false.
export function refused (input: string, reason: string, output: string, report: string, r: Report, force: boolean, io: Io, text = refusalText(r, output)): boolean {
  const why = `${PROGRAM}: ${input} was not converted: ${reason}.`
  try {
    write([{ file: report, data: text }], force, io)
  } catch (e) {
    if (!(e instanceof WriteRefused)) throw e
    io.stderr(`${why} No report was written: ${e.message}`)
    return false
  }
  io.stderr(`${why} Report: ${printablePath(report)}`)
  return true
}

// The report with one more line in its "Refused" section.
function withLine (r: Report, text: string): Report {
  return { ...r, sections: r.sections.map(s => (s.title === REFUSED_SECTION ? { ...s, lines: [...s.lines, { text }] } : s)) }
}
