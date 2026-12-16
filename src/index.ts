// The public API: SimpleDraw ↔ OFP, each way with its loss report.

import { toOfp as exportOfp, WriteCheckError } from './simpledraw/export.ts'
import { importOfp } from './simpledraw/import/index.ts'
import { RefusedError } from './simpledraw/load.ts'
import { refusedExportReport } from './simpledraw/report/build.ts'
import { baseName, formatReport, type Report } from './simpledraw/report/format.ts'
import type { Json, JsonObject } from './util/json.ts'

export type { Report } from './simpledraw/report/format.ts'

// A SimpleDraw file the export did not convert. Nothing is written; the report
// says why.
export class ConversionRefused extends Error {
  readonly report: Report
  readonly reportText: string
  constructor (message: string, report: Report) {
    super(message)
    this.report = report
    this.reportText = formatReport(report)
  }
}

// What a conversion's input and output are called in its report: the source's
// base name, or "input" when none is given.
const exportNames = (sourceName = 'input'): { input: string, output: string } => {
  const input = baseName(sourceName)
  return { input, output: `${input.replace(/\.json$/i, '')}.ofp.json` }
}
const importNames = (sourceName = 'input'): { input: string, output: string } => {
  const input = baseName(sourceName)
  return { input, output: `${input.replace(/\.json$/i, '').replace(/\.ofp$/i, '')}.json` }
}

export const simpledraw = {
  toOfp (input: string | Json, options: { sourceName?: string } = {}): { ofp: JsonObject, bytes: Uint8Array, report: Report, reportText: string, checkedSha256: string } {
    const names = exportNames(options.sourceName)
    try {
      const r = exportOfp(input, { names })
      return { ofp: r.ofp, bytes: r.bytes, report: r.report, reportText: r.reportText, checkedSha256: r.checkedSha256 }
    } catch (e) {
      if (e instanceof RefusedError || e instanceof WriteCheckError) throw new ConversionRefused(e.message, refusedExportReport(e.message, names))
      throw e
    }
  },

  fromOfp (input: string | Uint8Array, options: { sourceName?: string } = {}):
  { ok: true, simpledraw: JsonObject, text: string, report: Report, reportText: string } |
  { ok: false, reason: string, report: Report, reportText: string } {
    const r = importOfp(input, { names: importNames(options.sourceName) })
    if (!r.ok) return { ok: false, reason: r.reason, report: r.report, reportText: r.reportText }
    return { ok: true, simpledraw: r.simpledraw, text: r.text, report: r.report, reportText: r.reportText }
  }
}
