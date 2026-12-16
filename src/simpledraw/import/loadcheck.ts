// The load check: what SimpleDraw would do on loading a file the import wrote.
// Every value that could make the load refuse the file, or silently drop part of
// it, is one the converter wrote, never the input: header entries, residues and
// file-residue elements that would cause one are ignored, dropped or repaired on
// the way. So a hit here is a converter bug, and the import stops rather than
// write the file. The load's value clamps are not checked: an exact round trip
// must give back a value the original held, clamped on load or not.

import type { JsonObject } from '../../util/json.ts'
import { loadView, refusals, type Removed } from '../load.ts'

// The one silent repair the load check counts: it changes which points a curve
// passes through.
export const KNOT_REPAIR = 'missing or repeated points removed'

export interface LoadChanges {
  // Why the load would refuse the file; when not empty, nothing else is computed.
  refused: string[]
  // Elements the load would drop, other than drafts and `delete: true` ones, which
  // the app removes as the original's own content.
  removed: Removed[]
  // Texts whose attachment the load would drop.
  attachmentsRemoved: string[]
  // Curves whose knots the load would change, with the knots it would keep.
  knots: { id: string, points: JsonObject['points'] }[]
}

// What SimpleDraw would refuse, drop or change in `file`, as the load check counts it.
export function loadChanges (file: JsonObject): LoadChanges {
  const refused = refusals(file)
  if (refused.length > 0) return { refused, removed: [], attachmentsRemoved: [], knots: [] }
  const lv = loadView(file)
  const curves = (lv.view.data as JsonObject).curves
  const knots = lv.repairs.filter(r => r.what === KNOT_REPAIR).map(r => ({
    id: r.id,
    points: ((Array.isArray(curves) ? curves : []) as JsonObject[]).find(c => c.id === r.id)?.points ?? []
  }))
  return {
    refused,
    removed: lv.removed.filter(r => r.reason !== 'draft' && r.reason !== 'delete'),
    attachmentsRemoved: lv.attachmentsRemoved,
    knots
  }
}

// What SimpleDraw would refuse or silently drop in `file`; empty if nothing.
export function loadCheckProblems (file: JsonObject): string[] {
  const c = loadChanges(file)
  if (c.refused.length > 0) return c.refused.map(r => `the load would refuse it: ${r}`)
  return [
    ...c.removed.map(r => `the load would drop ${r.list}[${r.index}] ${r.id} (${r.reason})`),
    ...c.attachmentsRemoved.map(id => `the load would drop text ${id}'s attachment`),
    ...c.knots.map(k => `the load would change curve ${k.id}: ${KNOT_REPAIR}`)
  ]
}
