import { read } from './read/read.ts'
import type { Report } from './report.ts'

export { version as planGeometryVersion } from '@open-scale-drawing/plan-geometry'
export type { Report, ReportEntry, Row } from './report.ts'

/** Options for render. Every option is optional. */
export interface RenderOptions {
  /** A view id; by default the file's default view, or every element if it has none. */
  view?: string
  /** Off draws every item as a labelled rectangle. Default on. */
  itemSymbols?: boolean
  /** Off ignores the file's style. Default on. */
  style?: boolean
  /** The level ids to show. Default all. */
  levels?: readonly string[]
  /** Frame the drawing to the view's bounds. Default off. */
  bounds?: boolean
  /** Prefix for the ids the SVG needs. Default a hash of the input text. */
  idPrefix?: string
}

export interface RenderResult {
  /** The drawing, absent when the file is rejected. */
  svg?: string
  report: Report
  /** The ids of the file's views, after repair. */
  views: string[]
  /** The ids of the file's levels, after repair, lowest first. */
  levels: string[]
}

/**
 * Renders an OFP file, given as its text, its UTF-8 bytes or already parsed,
 * as an SVG string. A parsed object is never changed.
 */
export function render (input: string | Uint8Array | object, options: RenderOptions = {}): RenderResult {
  void options
  const result = read(input)
  if (!result.doc) return { report: result.report, views: [], levels: [] }
  const ids = (list: unknown): string[] => Array.isArray(list) ? list.map(e => (e as { id: string }).id) : []
  return {
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    report: result.report,
    views: ids(result.doc.views),
    levels: ids(result.doc.levels)
  }
}
