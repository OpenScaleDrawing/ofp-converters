// The partial export, for tests only: never on the public entry. While the build
// is converting kind by kind, a file holding a kind not converted yet is refused
// whole; this converts the elements of the kinds already converted, reading the
// whole file (so joins count every line), and skips the rest. An element whose
// rule needs an element it skips is skipped too. It returns the core and residues
// of what it converted, the residue entries with the report's cross-check of them,
// and what it skipped: no file, no write-time check, no round trip, no report.

import { isJsonObject, type JsonObject } from '../util/json.ts'
import { residues } from './export.ts'
import { forward } from './forward.ts'
import { simpledrawKinds } from './kinds.ts'
import { LANDED_SIMPLEDRAW } from './landed.ts'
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
  const classified = simpledrawKinds(lv.view)
  const kindsOf = new Map(classified.map(c => [`${c.list}\u0000${c.index}`, c.kinds]))
  const landed = (kinds: readonly string[]): boolean => kinds.length > 0 && kinds.every(k => LANDED_SIMPLEDRAW.has(k))
  const data = lv.view.data as JsonObject
  const indexOf = (list: string, el: JsonObject): number => (Array.isArray(data[list]) ? data[list].indexOf(el) : -1)
  // Lines are converted when every kind they are is; a point a line uses goes
  // with the line, so it is included whatever it is.
  const include = (list: string, el: JsonObject): boolean => {
    const kinds = kindsOf.get(`${list}\u0000${indexOf(list, el)}`) ?? []
    return list === 'points' ? kinds.length === 0 || landed(kinds) : landed(kinds)
  }
  const fw = forward(lv, include)

  // A door or window goes with its wall: one on a wall that is not converted, or
  // not held, is skipped. A text goes with the item it moves with, and the item
  // whose sizes fill its tokens.
  const lines = new Map((Array.isArray(data.lines) ? data.lines : []).filter(isJsonObject).map(l => [l.id, l]))
  const heldIds = new Set(fw.held.map(el => el.id as string))
  const skipped: PartialExport['skipped'] = []
  // A worktop is no SimpleDraw element: its units are converted. A staircase
  // absorbs every part of its run; a wall's other ids name its points.
  const converted: string[] = fw.converted.flatMap(c => (c.list === 'stairs' ? c.sdIds : c.sdIds.slice(0, 1)))
  const done = new Set([...converted, ...heldIds])
  for (const c of classified) {
    if (!landed(c.kinds) || c.id === undefined) continue
    if (heldIds.has(c.id)) { converted.push(c.id); continue }
    if (c.list === 'texts' && fw.needs.has(c.id)) skipped.push({ id: c.id, needs: fw.needs.get(c.id)! })
    if (c.list === 'lineItems' && !done.has(c.id)) {
      const line = (data.lineItems as JsonObject[])[c.index].line as string
      if (lines.has(line) && !done.has(line)) skipped.push({ id: c.id, needs: line })
    }
  }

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
