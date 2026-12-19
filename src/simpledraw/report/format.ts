// The loss report as text. Every conversion, in either direction, writes one,
// even when there is nothing to report, so a missing report always means the
// conversion did not run. It opens with the input's and output's names and the
// mapping revision the converter implements, then any opening lines (where an
// import took its canvas from), then its sections, always all of them, in a fixed
// order. An empty section says "Nothing.". Each line is a count and a wording, or
// a line about the file as a whole; the ids it counts follow, indented. Every
// value from a file (a name, an id, a key) is printed escaped, so that no value can
// break a line or start one. See DESIGN-NOTES.md, "The loss report".

// The revision of the SimpleDraw ↔ OFP mapping this converter implements.
export const MAPPING_REVISION = 31

export const EXPORT_SECTIONS = ['Lost', 'Kept in the file, but other tools won\'t show'] as const
export const IMPORT_SECTIONS = ['Repaired', 'Lost', 'Changed to fit SimpleDraw'] as const
export const REFUSED_SECTION = 'Refused'

export interface ReportLine {
  text: string
  // The ids the line counts, in source order. None for a line about the file.
  ids?: string[]
}

export interface ReportSection {
  title: string
  lines: ReportLine[]
}

export interface Report {
  direction: 'export' | 'import'
  // Base names, never paths, so a report does not depend on where it was written.
  input: string
  output: string
  opening: string[]
  sections: ReportSection[]
}

// Ids per line under a count. SimpleDraw ids never hold a space, so an export
// report puts several on a line; an OFP id read from another tool may, before it
// is repaired, so an import report puts one on each.
const IDS_PER_LINE: Record<Report['direction'], number> = { export: 5, import: 1 }

// "1 table", "2 tables": the count and the wording for that count.
export function counted (n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// A backslash, a control character (C0, DEL, C1), a line or paragraph separator, a
// character that draws nothing or changes the direction text is shown in (zero-width
// spaces and joiners, direction marks, embeddings, overrides and isolates, the word
// joiner, invisible operators and the byte order mark), or half a surrogate pair.
const UNPRINTABLE = /[\\\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
const SHORT: Readonly<Record<string, string>> = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }

// The text with each character that could break a line, be misread as one that
// does, or hide or reorder the text around it, written as a JSON string writes it
// (`\n`, `\u2028`); a backslash is doubled, so the escaped form is never ambiguous.
// The converter's own wording holds none.
export function printable (text: string): string {
  return text.replace(UNPRINTABLE, c => SHORT[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export function formatReport (r: Report): string {
  const out: string[] = [`Loss report: ${printable(r.input)} -> ${printable(r.output)}`, `Mapping revision ${MAPPING_REVISION}`, ...r.opening.map(printable)]
  const perLine = IDS_PER_LINE[r.direction]
  for (const s of r.sections) {
    out.push('', printable(s.title))
    if (s.lines.length === 0) out.push('  Nothing.')
    for (const l of s.lines) {
      out.push(`  ${printable(l.text)}`)
      const ids = (l.ids ?? []).map(printable)
      for (let i = 0; i < ids.length; i += perLine) out.push(`      ${ids.slice(i, i + perLine).join(' ')}`)
    }
  }
  return out.join('\n') + '\n'
}

// The report without its first lines, up to and including the mapping revision:
// the part that depends only on the conversion, not on file names or on the
// mapping's revision number.
export function reportBody (text: string): string {
  const lines = text.split('\n')
  const at = lines.findIndex(l => /^Mapping revision \d+$/.test(l))
  if (at < 0) throw new Error('the report has no mapping revision line')
  return lines.slice(at + 1).join('\n')
}

// A file's base name: its path without folders.
export function baseName (name: string): string {
  const parts = name.split(/[\\/]/)
  return parts[parts.length - 1]
}
