// The report: what the renderer repaired, dropped, could not draw or limited,
// so that a person can be told (spec section 20.2: repair and report).

/**
 * Which rule an entry follows. Most are rows of spec section 20.2's tables;
 * the rest name the renderer's own rules (limits, forbidden combinations,
 * self-crossing rings), a note from the plan symbol library (`symbol`), or a
 * fault of the renderer itself.
 */
export type Row =
  | 'not-an-object'
  | 'no-version'
  | 'version'
  | 'missing-required'
  | 'optional-invalid'
  | 'invalid-sub-object'
  | 'unknown-value'
  | 'forbidden-combination'
  | 'id-characters'
  | 'duplicate-id'
  | 'ring-closed'
  | 'ring-invalid'
  | 'levels-order'
  | 'reserved-tag-unknown'
  | 'reserved-tag-repeated'
  | 'dangling-reference'
  | 'opening-wall-missing'
  | 'host-wall-missing'
  | 'stair-from'
  | 'opening-head'
  | 'not-a-list'
  | 'not-an-element'
  | 'limit'
  | 'not-drawn'
  | 'fallback'
  | 'wall-geometry'
  | 'symbol'
  | 'image'
  | 'layout'
  | 'xml-characters'
  | 'renderer-bug'

export interface ReportEntry {
  row: Row
  /** The element, level or view the entry is about, by its id as read (after any repair of the id). */
  id?: string
  /** Where in the file, when there is no id: "walls[3]", "defaultView", "metadata.created". */
  at?: string
  message: string
}

export interface Report {
  /** The file's `openfloorplan` property as written, or null if it has no version string. */
  version: string | null
  /** Why the file was rejected, when it was: no drawing is made. */
  rejected?: ReportEntry
  /** Properties and values the renderer changed, and kept the element. */
  repaired: ReportEntry[]
  /** Elements, levels and views the renderer left out, whatever the reason; a sub-object dropped from an element that is kept is under `repaired`. */
  dropped: ReportEntry[]
  /** Elements read but not drawn by this version of the renderer. */
  notDrawn: ReportEntry[]
  /** Images not drawn: missing, unsupported or unsafe sources. */
  images: ReportEntry[]
  /** Anything left out or capped because it went past one of the renderer's limits. */
  limits: ReportEntry[]
  /** Notes on how levels were placed. */
  layout: ReportEntry[]
  /**
   * Problems the renderer should have repaired and did not. Always empty
   * unless the renderer has a fault; please report any entry here.
   */
  rendererFaults: ReportEntry[]
}

export function emptyReport (version: string | null): Report {
  return { version, repaired: [], dropped: [], notDrawn: [], images: [], limits: [], layout: [], rendererFaults: [] }
}
