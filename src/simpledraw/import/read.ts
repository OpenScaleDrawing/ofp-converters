// Reading an OFP file: parse it, refuse only what OFP says a reader must refuse,
// read any version as the one this converter knows, and check fingerprints and
// header guards on the file as read, before anything is repaired or moved, so
// that nothing the converter itself changes counts as another tool's edit.

import { NotJsonError, clone, isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { READ_AS_VERSION } from '../../ofp/defaults.ts'
import { readFileResidue, type FileResidue, type IgnoredEntry, type IgnoredPart } from '../file-residue.ts'
import { GUARDED_KEYS, entryKey, guardFingerprint } from '../sections/envelope.ts'
import { MAX_ELEMENTS, elementCount, overlargePolygon, tooLarge, tooManyPoints } from '../limits.ts'
import { NOUNS } from '../report/kinds-import.ts'

// Why a file was refused, as the report names it: not JSON, JSON that is not an
// object (what it is instead), an object with no version string, a value nested
// more deeply than the converter reads, more elements than it reads, or a polygon
// of more points.
export type Refusal = { kind: 'not-json' } | { kind: 'not-an-object', is: string } | { kind: 'no-version' } | { kind: 'value', reason: string } | { kind: 'too-large', count: number } | { kind: 'too-many-points', what: string, count: number }

export class OfpRefusedError extends Error {
  readonly refusal: Refusal
  constructor (message: string, refusal: Refusal) {
    super(message)
    this.refusal = refusal
  }
}

const BOM = '\uFEFF'

// How deeply the converter reads nested values. Its walks of a file are recursive,
// and the deepest a floor plan needs is a handful; far deeper, a walk would run out
// of stack, so such a file is refused before any is made.
export const MAX_DEPTH = 256

// How deeply a JSON value nests: 1 for a value that holds no other.
function depthOf (v: Json): number {
  let deepest = 0
  const stack: [Json, number][] = [[v, 1]]
  while (stack.length > 0) {
    const [x, d] = stack.pop()!
    if (d > deepest) deepest = d
    if (Array.isArray(x)) for (const y of x) stack.push([y, d + 1])
    else if (isJsonObject(x)) for (const y of Object.values(x)) stack.push([y, d + 1])
  }
  return deepest
}

function checkDepth (v: Json): void {
  if (depthOf(v) > MAX_DEPTH) throw new OfpRefusedError(`the file nests values more than ${MAX_DEPTH} deep`, { kind: 'value', reason: `values nested more than ${MAX_DEPTH} deep` })
}

// What a JSON value that is not an object is, in words.
const whatJson = (v: Json): string =>
  v === null ? 'JSON null' : Array.isArray(v) ? 'a JSON array' : `a JSON ${typeof v}`

// The data as a JSON object; anything else is refused, as OFP's reader rules require.
export function parseOfp (input: string | Uint8Array): JsonObject {
  let doc: Json
  try {
    // One leading byte order mark is skipped, as JSON's own rules let a parser
    // skip one; bytes and text are read alike, so the decoder keeps it for this.
    const text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input)
    doc = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text) as Json
  } catch (e) {
    throw new OfpRefusedError(`the data is not JSON (${(e as Error).message})`, { kind: 'not-json' })
  }
  if (!isJsonObject(doc)) throw new OfpRefusedError('the data is not a JSON object', { kind: 'not-an-object', is: whatJson(doc) })
  checkDepth(doc)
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
  // Guards ignored: not a string, on no header entry, or on an entry whose key
  // the rebuild does not take from core.
  ignoredGuards: IgnoredEntry[]
  // For each header entry on a guarded key that carries a guard: whether the guard
  // matched the file as read.
  guards: Map<string, boolean>
  // Once repaired: each list's elements' places in the file as read, in the
  // working copy's order.
  origin?: Map<string, number[]>
  // Once repaired: the later elements with an id already used, as the working copy
  // holds them. OFP gives each a new id.
  later?: ReadonlySet<JsonObject>
}

// The file as read. Refused, as OFP's reader rules require, only when it is not a
// JSON object or has no `openfloorplan` version string; and, as the converter's
// own limit, when it nests values too deeply to read.
// A parsed document given as the input, copied; what JSON cannot hold refuses it.
function copyOf (input: JsonObject): JsonObject {
  try {
    return clone(input)
  } catch (e) {
    if (e instanceof NotJsonError) throw new OfpRefusedError(`the file holds a value the converter cannot carry: ${e.message}`, { kind: 'value', reason: e.message })
    throw e
  }
}

export function readOfp (input: string | Uint8Array | JsonObject): ReadOfp {
  // Bytes are told by what they are, not by `instanceof`, which fails for bytes
  // made in another realm (another frame, a worker's transfer, a vm context).
  const raw = typeof input === 'string' || ArrayBuffer.isView(input)
  if (!raw) checkDepth(input)
  const asRead = raw ? parseOfp(input as string | Uint8Array) : copyOf(input as JsonObject)
  const count = elementCount(asRead)
  if (count > MAX_ELEMENTS) throw new OfpRefusedError(`the file is too large for this version of the converter: ${tooLarge(count)}`, { kind: 'too-large', count })
  const polygon = overlargePolygon(asRead)
  if (polygon !== undefined) {
    const what = `${NOUNS[polygon.list][0]} ${typeof polygon.id === 'string' && polygon.id !== '' ? polygon.id : `${polygon.list}[${polygon.index}]`}`
    throw new OfpRefusedError(`the file is too large for this version of the converter: ${tooManyPoints(what, polygon.count)}`, { kind: 'too-many-points', what, count: polygon.count })
  }
  if (typeof asRead.openfloorplan !== 'string') throw new OfpRefusedError('the file has no openfloorplan version string', { kind: 'no-version' })
  const doc = clone(asRead)
  const out: ReadOfp = { asRead, doc, ignoredParts: [], ignoredGuards: [], guards: new Map() }
  if (asRead.openfloorplan !== READ_AS_VERSION) {
    out.otherVersion = asRead.openfloorplan
    doc.openfloorplan = READ_AS_VERSION
  }
  const fr = readFileResidue(asRead)
  if (fr) {
    out.fileResidue = fr.residue
    out.ignoredParts = fr.ignored
    out.ignoredGuards = fr.ignoredGuards
    const guard = fr.residue.guard ?? {}
    const entries = new Set([...Object.keys(fr.residue.set ?? {}), ...(fr.residue.unset ?? [])])
    for (const p of entries) {
      const k = entryKey(p)
      if (k === undefined || !GUARDED_KEYS.includes(k) || !Object.hasOwn(guard, p)) continue
      out.guards.set(p, guard[p] === guardFingerprint(k, asRead))
    }
    for (const p of Object.keys(guard)) {
      const k = entryKey(p)
      if (!entries.has(p)) out.ignoredGuards.push({ part: 'guard', pointer: p, reason: 'no header entry has this pointer' })
      else if (k === undefined || !GUARDED_KEYS.includes(k)) out.ignoredGuards.push({ part: 'guard', pointer: p, reason: 'the rebuild does not take this key from core, so nothing guards it' })
    }
  }
  return out
}
