// Helpers for suites that run the converter: the samples by number, the export
// and import wrapped so that a refusal or a failed write-time check on a file the
// converter must convert is a failure, not a check that did not run, and what an
// import noted, so a case can require that it noted nothing.

import fs from 'node:fs'
import path from 'node:path'
import { DidNotRun, fail } from './case.ts'
import { toOfp, WriteCheckError, type ExportOptions, type ExportResult } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import type { RebuildNotes } from '../../src/simpledraw/import/rebuild.ts'
import { RefusedError } from '../../src/simpledraw/load.ts'
import type { Json, JsonObject } from '../../src/util/json.ts'

export const SAMPLES = 'test/fixtures/simpledraw/samples'

// Each sample's path, relative to the repo, by its two-digit number.
export function samplePaths (root: string): Map<string, string> {
  const out = new Map<string, string>()
  let names: string[]
  try {
    names = fs.readdirSync(path.join(root, SAMPLES))
  } catch (e) {
    throw new DidNotRun(`cannot list ${SAMPLES}: ${(e as Error).message}`)
  }
  for (const f of names.sort()) {
    const m = /^(\d\d)-.*\.json$/.exec(f)
    if (m) out.set(m[1], `${SAMPLES}/${f}`)
  }
  return out
}

export function exporting (input: string | Json, what: string, options: ExportOptions = {}): ExportResult {
  try {
    return toOfp(input, options)
  } catch (e) {
    if (e instanceof RefusedError || e instanceof WriteCheckError) fail(`${what}: the export failed: ${e.message}`)
    throw e
  }
}

export function importing (input: string | Uint8Array | JsonObject, what: string): { simpledraw: JsonObject, notes: RebuildNotes } {
  const r = importOfp(input)
  if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
  return r
}

// What an import noted that a file read back unchanged must not have: anything
// ignored, dropped, refused or moved, in a stated form.
export function notesProblems (n: RebuildNotes, allow: { staleGuarded?: string[] } = {}): string[] {
  const out: string[] = []
  const lists: [string, unknown[]][] = [
    ['ignored', n.ignored], ['ignoredParts', n.ignoredParts], ['dropped', n.dropped], ['conflicts', n.conflicts],
    ['failed', n.failed], ['attachmentsRemoved', n.attachmentsRemoved], ['notConverted', n.notConverted]
  ]
  for (const [k, v] of lists) if (v.length > 0) out.push(`${k}: ${JSON.stringify(v)}`)
  const stale = n.staleGuarded.filter(p => !(allow.staleGuarded ?? []).includes(p))
  if (stale.length > 0) out.push(`staleGuarded: ${JSON.stringify(stale)}`)
  const missing = (allow.staleGuarded ?? []).filter(p => !n.staleGuarded.includes(p))
  if (missing.length > 0) out.push(`expected the guard of ${JSON.stringify(missing)} to be stale`)
  if (!n.canvas.fromView) out.push('the canvas did not come from the canvas view')
  if (n.canvas.notABox || n.canvas.clamped) out.push(`canvas: ${JSON.stringify(n.canvas)}`)
  if (n.canvas.move[0] !== 0 || n.canvas.move[1] !== 0) out.push(`moved by ${JSON.stringify(n.canvas.move)}`)
  if (n.otherVersion !== undefined) out.push(`read as another version: ${n.otherVersion}`)
  return out
}
