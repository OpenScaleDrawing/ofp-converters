// The public API: SimpleDraw ↔ OFP, each way with its loss report.

import { toOfpWithReport } from './simpledraw/export.ts'
import { importOfp } from './simpledraw/import/index.ts'
import { baseName, type Report } from './simpledraw/report/format.ts'
import type { Json, JsonObject } from './util/json.ts'

export type { Report } from './simpledraw/report/format.ts'
export { ConversionRefused } from './simpledraw/export.ts'

// What a conversion's input and output are called in its report: the source's
// base name, or "input" when none is given. An import's output drops `.json`, then
// `.ofp`, and adds `.json`; when that would be the input's own name, it is
// `<name>.simpledraw.json` instead.
const exportNames = (sourceName = 'input'): { input: string, output: string } => {
  const input = baseName(sourceName)
  return { input, output: `${input.replace(/\.json$/i, '')}.ofp.json` }
}
const importNames = (sourceName = 'input'): { input: string, output: string } => {
  const input = baseName(sourceName)
  const name = input.replace(/\.json$/i, '').replace(/\.ofp$/i, '')
  const output = `${name}.json`
  return { input, output: output.toLowerCase() === input.toLowerCase() ? `${name}.simpledraw.json` : output }
}

export const simpledraw = {
  // Throws ConversionRefused, with its report, for a file it does not convert.
  toOfp (input: string | Json, options: { sourceName?: string } = {}): { ofp: JsonObject, bytes: Uint8Array, report: Report, reportText: string, checkedSha256: string } {
    const r = toOfpWithReport(input, { names: exportNames(options.sourceName) })
    return { ofp: r.ofp, bytes: r.bytes, report: r.report, reportText: r.reportText, checkedSha256: r.checkedSha256 }
  },

  fromOfp (input: string | Uint8Array, options: { sourceName?: string } = {}):
  { ok: true, simpledraw: JsonObject, text: string, report: Report, reportText: string } |
  { ok: false, reason: string, report: Report, reportText: string } {
    const r = importOfp(input, { names: importNames(options.sourceName) })
    if (!r.ok) return { ok: false, reason: r.reason, report: r.report, reportText: r.reportText }
    return { ok: true, simpledraw: r.simpledraw, text: r.text, report: r.report, reportText: r.reportText }
  }
}
