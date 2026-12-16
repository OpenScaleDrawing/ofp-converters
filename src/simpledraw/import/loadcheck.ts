// The load check: what SimpleDraw would do on loading a file the import wrote.
// Every value that could make the load refuse the file, or silently drop part of
// it, is one the converter wrote, never the input: header entries, residues and
// file-residue elements that would cause one are ignored or dropped on the way.
// So a hit here is a converter bug, and the import stops rather than write the
// file. The load's value clamps are not checked: an exact round trip must give
// back a value the original held, clamped on load or not.

import type { JsonObject } from '../../util/json.ts'
import { loadView, refusals } from '../load.ts'

// What SimpleDraw would refuse or silently drop in `file`; empty if nothing.
export function loadCheckProblems (file: JsonObject): string[] {
  const refused = refusals(file)
  if (refused.length > 0) return refused.map(r => `the load would refuse it: ${r}`)
  const lv = loadView(file)
  const out: string[] = []
  for (const r of lv.removed) {
    if (r.reason === 'draft' || r.reason === 'delete') continue
    out.push(`the load would drop ${r.list}[${r.index}] ${r.id} (${r.reason})`)
  }
  for (const id of lv.attachmentsRemoved) out.push(`the load would drop text ${id}'s attachment`)
  for (const r of lv.repairs) {
    if (r.what === 'missing or repeated points removed') out.push(`the load would change curve ${r.id}: ${r.what}`)
  }
  return out
}
