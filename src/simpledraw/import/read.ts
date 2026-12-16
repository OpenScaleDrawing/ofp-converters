// Reading an OFP file: parse it, refuse only what OFP says a reader must refuse,
// read any version as the one this converter knows, and check fingerprints and
// header guards on the file as read, before anything is repaired or moved, so
// that nothing the converter itself changes counts as another tool's edit.

import { clone, isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { READ_AS_VERSION } from '../../ofp/defaults.ts'
import { readFileResidue, type FileResidue, type IgnoredPart } from '../file-residue.ts'
import { GUARDED_KEYS, entryKey, guardFingerprint } from '../sections/envelope.ts'

export class OfpRefusedError extends Error {}

// The data as a JSON object; anything else is refused, as OFP's reader rules require.
export function parseOfp (input: string | Uint8Array): JsonObject {
  let doc: Json
  try {
    // A byte order mark is kept, so bytes and text are read alike.
    const text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input)
    doc = JSON.parse(text) as Json
  } catch (e) {
    throw new OfpRefusedError(`the data is not JSON (${(e as Error).message})`)
  }
  if (!isJsonObject(doc)) throw new OfpRefusedError('the data is not a JSON object')
  return doc
}

export interface ReadOfp {
  // The file as read.
  asRead: JsonObject
  // The working copy, its version rewritten to the one it is read as.
  doc: JsonObject
  // The version the file declares, when it is not the one it is read as.
  otherVersion?: string
  fileResidue?: FileResidue
  // Parts of the file residue ignored because they are not what that part holds.
  ignoredParts: IgnoredPart[]
  // For each header entry on a guarded key that carries a guard: whether the guard
  // matched the file as read.
  guards: Map<string, boolean>
}

// The file as read. Refused, as OFP's reader rules require, only when it is not a
// JSON object or has no `openfloorplan` version string.
export function readOfp (input: string | Uint8Array | JsonObject): ReadOfp {
  const asRead = typeof input === 'string' || input instanceof Uint8Array ? parseOfp(input) : clone(input)
  if (typeof asRead.openfloorplan !== 'string') throw new OfpRefusedError('the file has no openfloorplan version string')
  const doc = clone(asRead)
  const out: ReadOfp = { asRead, doc, ignoredParts: [], guards: new Map() }
  if (asRead.openfloorplan !== READ_AS_VERSION) {
    out.otherVersion = asRead.openfloorplan
    doc.openfloorplan = READ_AS_VERSION
  }
  const fr = readFileResidue(asRead)
  if (fr) {
    out.fileResidue = fr.residue
    out.ignoredParts = fr.ignored
    const guard = fr.residue.guard ?? {}
    for (const p of [...Object.keys(fr.residue.set ?? {}), ...(fr.residue.unset ?? [])]) {
      const k = entryKey(p)
      if (k === undefined || !GUARDED_KEYS.includes(k) || !Object.hasOwn(guard, p)) continue
      out.guards.set(p, guard[p] === guardFingerprint(k, asRead))
    }
  }
  return out
}
