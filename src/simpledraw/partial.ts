// The partial export, for tests only: never on the public entry. While the build
// is converting kind by kind, a file holding a kind not converted yet is refused
// whole; this converts the elements of the kinds already converted, reading the
// whole file (so joins count every line), and skips the rest. An element whose
// rule needs an element it skips is skipped too. It returns the core and residues
// of what it converted, the residue entries with the report's cross-check of them,
// and what it skipped: no file, no write-time check, no round trip, no report.

import type { JsonObject } from '../util/json.ts'
import { dependents, landedOnly } from './best-effort.ts'
import { residues } from './export.ts'
import { forward } from './forward.ts'
import { ARRAY_OF_TYPE, loadSimpleDraw } from './load.ts'
import { crossCheck, fileLevelEntries, type Listed } from './report/build.ts'
import { DECLARATIONS, type Declaration, type EntryFacts } from './report/declarations.ts'
import { forwardHeader } from './sections/envelope.ts'

export interface PartialExport {
  // The header's core and the converted elements' core, with their residues.
  doc: JsonObject
  // The SimpleDraw ids of the elements of converted kinds that were converted.
  converted: string[]
  // Elements of converted kinds that were not, each with the element of another
  // kind it needed.
  skipped: { id: string, needs: string }[]
  entries: EntryFacts[]
  listed: Listed
  // The elements the cross-check puts under "other SimpleDraw-only detail".
  catchAll: Set<string>
}

export function partialExport (input: string | JsonObject, declarations: readonly Declaration[] = DECLARATIONS): PartialExport {
  const lv = loadSimpleDraw(input)
  const only = landedOnly(lv)
  const fw = forward(lv, only.include)

  // A door or window goes with its wall: one on a wall that is not converted, or
  // not held, is skipped. A text goes with the item it moves with, and the item
  // whose sizes fill its tokens.
  const heldIds = new Set(fw.held.map(el => el.id as string))
  // A worktop is no SimpleDraw element: its units are converted. A staircase
  // absorbs every part of its run; a wall's other ids name its points.
  const converted: string[] = fw.converted.flatMap(c => (c.list === 'stairs' ? c.sdIds : c.sdIds.slice(0, 1)))
  for (const c of only.classified) if (only.landed(c.kinds) && c.id !== undefined && heldIds.has(c.id)) converted.push(c.id)
  const skipped: PartialExport['skipped'] = dependents(lv, fw, only)

  const header: JsonObject = forwardHeader(lv.view)
  const r = residues(fw, header, lv.target, lv.view)
  const entries = [
    ...fileLevelEntries({
      target: lv.target,
      loaded: lv.view,
      rebuiltHeader: {},
      header: { set: {}, unset: [] },
      elements: fw.held,
      listOf: el => (typeof el.type === 'string' ? ARRAY_OF_TYPE[el.type] : undefined)
    }),
    ...r.entries
  ]
  return {
    doc: { ...header, ...r.lists },
    converted,
    skipped,
    entries,
    listed: fw.listed,
    catchAll: crossCheck(entries, fw.listed, declarations)
  }
}
