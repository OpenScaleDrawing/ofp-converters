// The file residue: the top-level `extensions.simpledraw`. It holds the header's
// residue (`set`, `unset`, and a `guard` for each entry on a key the rebuild takes
// from core), the SimpleDraw elements with no core form (`elements`), and the
// original order of each `data` array whose rebuilt order differs (`order`). It
// has no fingerprint: each part applies on its own evidence. See DESIGN-NOTES.md,
// "The file level".

import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'

export interface FileResidue {
  set?: Record<string, Json>
  unset?: string[]
  guard?: Record<string, string>
  elements?: Json[]
  order?: Record<string, Json>
}

// A part of a file residue that is not what that part holds, or is no part the
// file residue has. It is ignored, and reported, and the other parts still apply.
export interface IgnoredPart {
  part: string
  reason: string
}

// One entry of a part that the import cannot use: a header entry, a guard, an
// `order` key, or a staircase residue's name for a later part that another element
// holds, with the entries on it. It is ignored, and reported.
export interface IgnoredEntry {
  // `set`, `unset`, `guard`, `order` or `ids`.
  part: string
  // The entry's pointer; for `order` its key, for `ids` the name.
  pointer: string
  reason: string
  // An entry of a wall's residue that a dimension in core replaced: the wall.
  replacedOn?: string
}

const PARTS: ReadonlySet<string> = new Set(['set', 'unset', 'guard', 'elements', 'order'])

const isStrings = (v: Json): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

// The file residue a document carries, with each malformed or unknown part, and
// each guard that is not a string, left out and named. No `extensions.simpledraw`
// object means no file residue.
export function readFileResidue (doc: JsonObject): { residue: FileResidue, ignored: IgnoredPart[], ignoredGuards: IgnoredEntry[] } | undefined {
  const ext = isJsonObject(doc.extensions) ? doc.extensions.simpledraw : undefined
  if (!isJsonObject(ext)) return undefined
  // An extension holding none of the parts is not a file residue (another copy of
  // SimpleDraw's header, say): ignored, as an element's extension with no
  // fingerprint is.
  if (!Object.keys(ext).some(k => PARTS.has(k))) return undefined
  const residue: FileResidue = {}
  const ignored: IgnoredPart[] = []
  const ignoredGuards: IgnoredEntry[] = []
  if (Object.hasOwn(ext, 'set')) {
    if (isJsonObject(ext.set)) residue.set = ext.set
    else ignored.push({ part: 'set', reason: 'not an object' })
  }
  if (Object.hasOwn(ext, 'unset')) {
    if (isStrings(ext.unset)) residue.unset = ext.unset
    else ignored.push({ part: 'unset', reason: 'not a list of strings' })
  }
  if (Object.hasOwn(ext, 'guard')) {
    // A guard that is not a string guards nothing: its entry is then on a guarded
    // key without a guard, and is ignored as such.
    if (isJsonObject(ext.guard)) {
      residue.guard = {}
      for (const [p, g] of Object.entries(ext.guard)) {
        if (typeof g === 'string') residue.guard[p] = g
        else ignoredGuards.push({ part: 'guard', pointer: p, reason: 'the guard is not a string' })
      }
    } else ignored.push({ part: 'guard', reason: 'not an object' })
  }
  if (Object.hasOwn(ext, 'elements')) {
    if (Array.isArray(ext.elements)) residue.elements = ext.elements
    else ignored.push({ part: 'elements', reason: 'not a list' })
  }
  if (Object.hasOwn(ext, 'order')) {
    if (isJsonObject(ext.order)) residue.order = ext.order
    else ignored.push({ part: 'order', reason: 'not an object' })
  }
  for (const k of Object.keys(ext)) if (!PARTS.has(k)) ignored.push({ part: k, reason: 'the file residue has no such part' })
  return { residue, ignored, ignoredGuards }
}

// Whether any element of a document carries a residue the export wrote, which always has a
// fingerprint: then the file came from SimpleDraw's export, whose header is rebuilt from the
// header residue's base, file residue or not. Another `simpledraw` extension (a hand-written
// template, say) is not one.
export function carriesElementResidue (doc: JsonObject): boolean {
  return Object.values(doc).some(list => Array.isArray(list) && list.some(el => isJsonObject(el) && isJsonObject(el.extensions) && isJsonObject(el.extensions.simpledraw) && typeof el.extensions.simpledraw.fp === 'string'))
}

// The file residue as written: only the parts that hold something, in a fixed
// order; undefined when it holds nothing.
export function fileResidue (r: FileResidue): JsonObject | undefined {
  const out: JsonObject = {}
  if (r.set && Object.keys(r.set).length > 0) out.set = r.set
  if (r.unset && r.unset.length > 0) out.unset = r.unset
  if (r.guard && Object.keys(r.guard).length > 0) out.guard = r.guard
  if (r.elements && r.elements.length > 0) out.elements = r.elements
  if (r.order && Object.keys(r.order).length > 0) out.order = r.order
  return Object.keys(out).length > 0 ? out : undefined
}
