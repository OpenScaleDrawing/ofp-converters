// What an import noted, read as a verdict: a file the export has just written, read
// back unchanged, must import with nothing ignored, dropped, repaired, refused or
// moved. The export applies this to its own import of what it writes. That an element
// lies beyond SimpleDraw's largest canvas is none of these: it lay there in the drawing.

import type { RebuildNotes } from './rebuild.ts'
import { CANVAS_VIEW_ID } from '../sections/envelope.ts'

// Each thing `notes` records that an import of an unchanged file must not, in a
// stated form; empty if there is none. `allow.staleGuarded` lists header entries
// whose guard is expected to be stale (a test that edits core),
// `allow.notCarried` the pointers of content expected not to be carried (a test
// that adds some), `allow.lines` the report keys of element lines expected (a
// test that adds another tool's extensions), and `allow.order` the ids of elements
// expected to be drawn in another order (those the export reported it could not
// hold); each must be.
export function notesProblems (n: RebuildNotes, allow: { staleGuarded?: string[], notCarried?: string[], order?: string[], lines?: string[] } = {}): string[] {
  const out: string[] = []
  const lists: [string, unknown[]][] = [
    ['ignored', n.ignored], ['ignoredParts', n.ignoredParts], ['dropped', n.dropped], ['repaired', n.repaired],
    ['changed', n.changed], ['conflicts', n.conflicts], ['failed', n.failed],
    ['attachmentsRemoved', n.attachmentsRemoved], ['sizesFixed', n.sizesFixed], ['keptOnChanged', n.keptOnChanged],
    ['notConverted', n.notConverted], ['rotationsTooLarge', n.rotationsTooLarge], ['treadsClamped', n.treadsClamped],
    ['repairs', n.repairs],
    ['lines', n.lines.filter(l => l.key !== 'beyond-canvas' && !(allow.lines ?? []).includes(l.key))],
    ['droppedElements', n.droppedElements], ['problems', n.problems],
    ['order', n.order.filter(o => o.id === undefined || !(allow.order ?? []).includes(o.id))],
    ['notCarried', n.notCarried.filter(c => !(allow.notCarried ?? []).includes(c.pointer))]
  ]
  for (const [k, v] of lists) if (v.length > 0) out.push(`${k}: ${JSON.stringify(v)}`)
  const unordered = (allow.order ?? []).filter(id => !n.order.some(o => o.id === id))
  if (unordered.length > 0) out.push(`expected ${JSON.stringify(unordered)} to be drawn in another order`)
  const uncarried = (allow.notCarried ?? []).filter(p => !n.notCarried.some(c => c.pointer === p))
  if (uncarried.length > 0) out.push(`expected ${JSON.stringify(uncarried)} not to be carried`)
  const stale = n.staleGuarded.filter(p => !(allow.staleGuarded ?? []).includes(p))
  if (stale.length > 0) out.push(`staleGuarded: ${JSON.stringify(stale)}`)
  const missing = (allow.staleGuarded ?? []).filter(p => !n.staleGuarded.includes(p))
  if (missing.length > 0) out.push(`expected the guard of ${JSON.stringify(missing)} to be stale`)
  if (n.canvas.fromView !== CANVAS_VIEW_ID) out.push(`the canvas did not come from the ${CANVAS_VIEW_ID} view`)
  if (n.canvas.notABox || n.canvas.clamped) out.push(`canvas: ${JSON.stringify(n.canvas)}`)
  if (n.canvas.move[0] !== 0 || n.canvas.move[1] !== 0) out.push(`moved by ${JSON.stringify(n.canvas.move)}`)
  if (n.otherVersion !== undefined) out.push(`read as another version: ${n.otherVersion}`)
  return out
}
