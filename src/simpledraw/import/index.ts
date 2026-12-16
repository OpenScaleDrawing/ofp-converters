// The import, OFP to SimpleDraw: read the file, rebuild it, and check that
// SimpleDraw would load the result as written. Only a file OFP's reader rules
// refuse, or a converter bug the load check finds, stops it.

import type { JsonObject } from '../../util/json.ts'
import { loadCheckProblems } from './loadcheck.ts'
import { OfpRefusedError, readOfp } from './read.ts'
import { rebuild, type RebuildNotes } from './rebuild.ts'

export type ImportResult =
  | { ok: true, simpledraw: JsonObject, text: string, notes: RebuildNotes }
  | { ok: false, reason: string, notes?: RebuildNotes }

export function importOfp (input: string | Uint8Array | JsonObject): ImportResult {
  let read
  try {
    read = readOfp(input)
  } catch (e) {
    if (e instanceof OfpRefusedError) return { ok: false, reason: e.message }
    throw e
  }
  const { file, notes, asWritten } = rebuild(read)
  const problems = loadCheckProblems(file, asWritten)
  if (problems.length > 0) return { ok: false, reason: `converter bug: ${problems.join('; ')}`, notes }
  // SimpleDraw writes its files with two-space indentation.
  return { ok: true, simpledraw: file, text: JSON.stringify(file, null, 2), notes }
}
