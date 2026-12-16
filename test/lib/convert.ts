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
export { notesProblems } from '../../src/simpledraw/import/notes.ts'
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
