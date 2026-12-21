// The public API: SimpleDraw ↔ OFP, each way with its loss report.

import { toOfpWithReport } from './simpledraw/export.ts'
import { importOfp } from './simpledraw/import/index.ts'
import type { ImportRefusal } from './simpledraw/report/build.ts'
import { baseName, type Report } from './simpledraw/report/format.ts'
import type { AssetSource, PictureSource } from './simpledraw/sections/images.ts'
import type { Json, JsonObject } from './util/json.ts'

export type { Report, ReportLine, ReportSection } from './simpledraw/report/format.ts'
export { ConversionRefused, type RefusalCause } from './simpledraw/export.ts'
export { MAPPING_REVISION } from './simpledraw/report/format.ts'
export type { AssetSource, PictureSource } from './simpledraw/sections/images.ts'
export type { ImportRefusal } from './simpledraw/report/build.ts'

// What a conversion's input and output are called in its report: the source's
// base name, or "input" when none is given. An export's output drops `.json` and
// adds `.ofp.json`, or `.ofp.zip` for a package. An import's output drops `.json` or `.zip`,
// then `.ofp`, and adds `.json`;
// when that would be the input's own name, it is `<name>.simpledraw.json` instead.
// A caller that writes the output under another name (the command line's `--out`)
// gives it as `outputName`.
export const exportOutputName = (sourceName = 'input'): string => `${baseName(sourceName).replace(/\.json$/i, '')}.ofp.json`
export const packageOutputName = (sourceName = 'input'): string => exportOutputName(sourceName).replace(/json$/, 'zip')
export const importOutputName = (sourceName = 'input'): string => {
  const input = baseName(sourceName)
  const name = input.replace(/\.(json|zip)$/i, '').replace(/\.ofp$/i, '')
  const output = `${name}.json`
  return output.toLowerCase() === input.toLowerCase() ? `${name}.simpledraw.json` : output
}
const names = (sourceName: string | undefined, output: string): { input: string, output: string } =>
  ({ input: baseName(sourceName ?? 'input'), output: baseName(output) })

export interface ConvertOptions {
  sourceName?: string
  outputName?: string
  // SimpleDraw → OFP only: convert what this version converts and keep the rest
  // whole for SimpleDraw, rather than refuse the file. Off by default.
  bestEffort?: boolean
  // SimpleDraw → OFP only: gives the picture with an id of SimpleDraw's image store, for
  // each image of the drawing. Those it gives come back as `assets`, to go in an OFP package
  // with the file; an image it has no picture for links to the store.
  images?: PictureSource
  // What the report calls the output when it is a package.
  packageName?: string
  // OFP → SimpleDraw only: gives the files of the package the file came in, by name.
  assets?: AssetSource
}

// A file of an OFP package, by its name there.
export interface Asset { name: string, data: Uint8Array }

export const simpledraw = {
  // Throws ConversionRefused, with its report, for a file it does not convert.
  toOfp (input: string | Json, options: ConvertOptions = {}): { ofp: JsonObject, bytes: Uint8Array, assets: Asset[], report: Report, reportText: string, checkedSha256: string } {
    const r = toOfpWithReport(input, {
      names: { ...names(options.sourceName, options.outputName ?? exportOutputName(options.sourceName)), packageOutput: baseName(options.packageName ?? packageOutputName(options.sourceName)) },
      bestEffort: options.bestEffort === true,
      images: options.images
    })
    return { ofp: r.ofp, bytes: r.bytes, assets: r.pictures.map(p => ({ name: `assets/${p.name}`, data: p.data })), report: r.report, reportText: r.reportText, checkedSha256: r.checkedSha256 }
  },

  fromOfp (input: string | Uint8Array, options: ConvertOptions = {}):
  { ok: true, simpledraw: JsonObject, text: string, report: Report, reportText: string } |
  { ok: false, kind: ImportRefusal['kind'], reason: string, report: Report, reportText: string } {
    const r = importOfp(input, { names: names(options.sourceName, options.outputName ?? importOutputName(options.sourceName)), assets: options.assets })
    if (!r.ok) return { ok: false, kind: r.kind, reason: r.reason, report: r.report, reportText: r.reportText }
    return { ok: true, simpledraw: r.simpledraw, text: r.text, report: r.report, reportText: r.reportText }
  }
}
