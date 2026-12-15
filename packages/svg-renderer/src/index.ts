import { createChecks } from 'openfloorplan-spec/checks-core'
import schema from 'openfloorplan-spec/schema' with { type: 'json' }

export { version as planGeometryVersion } from '@open-scale-drawing/plan-geometry'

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

/** One line of the report: something the renderer repaired, dropped or could not read. */
export interface ReportEntry {
  message: string
  id?: string
}

export interface Report {
  /** The file's version (its openfloorplan property) as written, or null if it has none. */
  version: string | null
  entries: ReportEntry[]
}

export interface RenderResult {
  /** The drawing, absent when the file is rejected. */
  svg?: string
  report: Report
  views: string[]
  levels: string[]
}

/**
 * Renders an OFP file, given as its text or already parsed, as an SVG string.
 */
export function render (input: string | object, options: RenderOptions = {}): RenderResult {
  void options
  let doc: unknown = input
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input)
    } catch (e) {
      return rejected(null, `the file is not JSON: ${(e as Error).message}`)
    }
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return rejected(null, 'the file is not a JSON object')
  }
  const version = (doc as { openfloorplan?: unknown }).openfloorplan
  if (typeof version !== 'string') return rejected(null, 'the file has no version')
  createChecks(schema)
  return {
    svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    report: { version, entries: [] },
    views: [],
    levels: []
  }
}

function rejected (version: string | null, message: string): RenderResult {
  return { report: { version, entries: [{ message }] }, views: [], levels: [] }
}
