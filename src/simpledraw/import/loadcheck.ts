// The load check: what SimpleDraw would do on loading a file the import wrote.
// Every value that could make the load refuse the file, or silently drop part of
// it, is one the converter wrote, never the input: header entries, residues and
// file-residue elements that would cause one are ignored, dropped or repaired on
// the way. So a hit here is a converter bug, and the import stops rather than
// write the file. The load's value clamps are not checked: an exact round trip
// must give back a value the original held, clamped on load or not.

import type { JsonObject } from '../../util/json.ts'
import { KNOT_REPAIR, loadView, refusals, type Removed } from '../load.ts'

export interface LoadChanges {
  // Why the load would refuse the file; when not empty, nothing else is computed.
  refused: string[]
  // Elements the load would drop, other than the file's own drafts and deleted
  // elements (`asWritten`).
  removed: Removed[]
  // Texts whose attachment the load would drop.
  attachmentsRemoved: string[]
  // Curves whose knots the load would change, with the knots it would keep.
  knots: { id: string, points: JsonObject['points'] }[]
}

// What SimpleDraw would refuse, drop or change in `file`, as the load check counts
// it. `asWritten` names the drafts and deleted elements the app removes from the
// input itself, loaded as it was written: the import writes those as they were, and
// the app removes them again. Any other draft or deleted element the load removes
// is one the app would have kept.
export function loadChanges (file: JsonObject, asWritten: ReadonlySet<string> = new Set()): LoadChanges {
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
    removed: lv.removed.filter(r => !((r.reason === 'draft' || r.reason === 'delete') && asWritten.has(r.id))),
    attachmentsRemoved: lv.attachmentsRemoved,
    knots
  }
}

// What SimpleDraw would refuse or silently drop in `file`; empty if nothing.
export function loadCheckProblems (file: JsonObject, asWritten: ReadonlySet<string> = new Set()): string[] {
  const c = loadChanges(file, asWritten)
  if (c.refused.length > 0) return c.refused.map(r => `the load would refuse it: ${r}`)
  return [
    ...c.removed.map(r => `the load would drop ${r.list}[${r.index}] ${r.id} (${r.reason})`),
    ...c.attachmentsRemoved.map(id => `the load would drop text ${id}'s attachment`),
    ...c.knots.map(k => `the load would change curve ${k.id}: ${KNOT_REPAIR}`)
  ]
}
