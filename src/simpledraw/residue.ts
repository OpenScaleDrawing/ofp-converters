// The residue: what an OFP element's `extensions.simpledraw` holds, the
// difference between the SimpleDraw elements rebuilt from its core and the
// originals. Pointers are keyed by SimpleDraw id (`/<id>/<key>/…`), so one OFP
// element can carry entries for several SimpleDraw elements. See DESIGN-NOTES.md,
// "The residue".

import { applyInPlace, diff, valueAt, ApplyError, type Entries } from '../util/diff.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../util/json.ts'
import { parsePointer, PointerError } from '../util/pointer.ts'
import { POINT_ID_DISTANCE } from './constants.ts'

export interface Residue {
  fp: string
  // SimpleDraw ids for what the rebuild creates, in the order its rule gives.
  ids?: string[]
  set?: Record<string, Json>
  unset?: string[]
  // Discard this element's whole rebuild (an element the forward rule added).
  drop?: true
  // The points a chain of plain lines ends at that three or more lines shared, where
  // SimpleDraw drew every end square.
  crowded?: string[]
  // The SHA-256 of the picture the export wrote for this image; it changes nothing in
  // the rebuild.
  picture?: string
}

// A residue with an `fp` whose other fields are not what a residue holds. It is
// never applied, in part or whole.
export interface MalformedResidue {
  fp: string
  malformed: string
}

export type ReadResidue = Residue | MalformedResidue

export const isMalformed = (r: ReadResidue): r is MalformedResidue => Object.hasOwn(r, 'malformed')

const isStrings = (v: Json): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

// An `extensions.simpledraw` is a residue only if it has an `fp` string; anything
// else there is ignored. A residue field present with the wrong type makes the
// whole residue malformed. Keys a residue does not have are ignored.
export function asResidue (ext: Json | undefined): ReadResidue | undefined {
  if (!isJsonObject(ext) || typeof ext.fp !== 'string') return undefined
  const r: Residue = { fp: ext.fp }
  const bad: string[] = []
  if (Object.hasOwn(ext, 'ids')) {
    if (isStrings(ext.ids)) r.ids = ext.ids
    else bad.push('ids is not a list of strings')
  }
  if (Object.hasOwn(ext, 'crowded')) {
    if (isStrings(ext.crowded)) r.crowded = ext.crowded
    else bad.push('crowded is not a list of strings')
  }
  if (Object.hasOwn(ext, 'set')) {
    if (isJsonObject(ext.set)) r.set = ext.set
    else bad.push('set is not an object')
  }
  if (Object.hasOwn(ext, 'unset')) {
    if (isStrings(ext.unset)) r.unset = ext.unset
    else bad.push('unset is not a list of strings')
  }
  if (Object.hasOwn(ext, 'drop')) {
    if (ext.drop === true) r.drop = true
    else bad.push('drop is not true')
  }
  if (Object.hasOwn(ext, 'picture')) {
    if (typeof ext.picture === 'string') r.picture = ext.picture
    else bad.push('picture is not a string')
  }
  return bad.length > 0 ? { fp: ext.fp, malformed: bad.join('; ') } : r
}

// Whether an extension with a fingerprint holds evidence alone: nothing of the element's
// own that would be lost when another tool changes it.
export const holdsOnlyEvidence = (ext: Json | undefined): boolean => isJsonObject(ext) && Object.keys(ext).every(k => k === 'fp' || k === 'picture')

// The SimpleDraw elements a rebuild made, and the originals, keyed by id.
export type ById = Record<string, JsonObject>

// The entries that turn `rebuilt` into `original`. A whole element missing from
// the rebuild is one `set` of the element; a whole extra one, one `unset`. Throws
// ApplyError for a key no entry can write (`__proto__`).
export function residueEntries (rebuilt: ById, original: ById): Entries {
  return diff(rebuilt, original)
}

// Whether a residue has nothing in it but its fingerprint. `residues` in export.ts says
// which elements carry one all the same.
export function isEmpty (e: Entries, ids: readonly string[] = []): boolean {
  return Object.keys(e.set).length === 0 && e.unset.length === 0 && ids.length === 0
}

// ---- Point ids ----------------------------------------------------------------

// The point ids residues name, as the rebuild claims them for wall ends. An id
// names the first end it is claimed for; a later end names the same point only
// if it lies within POINT_ID_DISTANCE of it (two walls sharing a corner).
// Otherwise the later end is not that point, and gets a new one.
export class PointIds {
  private readonly at = new Map<string, readonly [number, number]>()

  // True if `id` names the end at `xy` (its first claim, or the same point again).
  claim (id: string, xy: readonly [number, number], within = POINT_ID_DISTANCE): boolean {
    const first = this.at.get(id)
    if (first === undefined) {
      this.at.set(id, xy)
      return true
    }
    return Math.hypot(xy[0] - first[0], xy[1] - first[1]) <= within
  }
}

// ---- Applying residues ------------------------------------------------------------

export interface Carrier {
  // The OFP element carrying the residue.
  id: string
  residue: ReadResidue
  // Whether its fingerprint matched at read time.
  matched: boolean
  // For a generated sibling: the OFP id of its parent, whose residue must apply
  // for this one's `drop` to apply.
  parent?: string
}

export interface Conflict {
  // Where the two carriers disagree: the deeper of the two pointers.
  pointer: string
  // The carrier whose entry applied, and the one that disagreed with it.
  first: string
  other: string
}

export interface Applied {
  elements: ById
  // Carriers whose residue applied.
  applied: Set<string>
  // OFP ids whose rebuild is discarded.
  dropped: Set<string>
  // A carrier that disagrees with an earlier one is not applied; nothing it
  // holds is restored.
  conflicts: Conflict[]
  // A carrier whose residue is malformed, whose entries cannot be applied (a
  // `set` through a value that is not an object, say), or whose result the
  // validation refuses, is not applied either.
  failed: { carrier: string, reason: string }[]
}

// Checks the elements as they stand once a carrier's residue is applied, against
// what a loaded file must satisfy. `touched` holds the SimpleDraw ids the residue's
// entries name, and `before` holds each of them as it stood before the residue
// was applied (undefined for an id that was not there), so a rule such as "an id
// not already placed" can see what the carrier overwrote. Returns why the result
// is refused, or undefined to keep it. It must change neither `elements` nor
// `before`. Carriers are validated in order, each against the result of the ones
// kept before it.
export type Validate = (
  elements: Readonly<ById>,
  touched: readonly string[],
  carrier: Carrier,
  before: Readonly<Record<string, JsonObject | undefined>>
) => string | undefined

// What a carrier's residue leaves at a pointer it names: undefined if removed.
interface Write {
  pointer: string
  tokens: string[]
  value: Json | undefined
}

// The value each of a residue's pointers ends with, `set` then `unset` applied.
// What a residue leaves at a pointer it names depends on the residue alone (a
// `set` replaces everything below it), so applying it to an empty document gives
// the same values as applying it to the rebuild. Throws as applying would.
function writesOf (r: Residue): Write[] {
  const scratch: JsonObject = {}
  applyInPlace(scratch, { set: r.set ?? {}, unset: r.unset ?? [] })
  const pointers = new Set([...Object.keys(r.set ?? {}), ...(r.unset ?? [])])
  return [...pointers].map(pointer => {
    const tokens = parsePointer(pointer)
    return { pointer, tokens, value: valueAt(scratch, tokens) }
  })
}

const isPrefix = (a: readonly string[], b: readonly string[]): boolean =>
  a.length <= b.length && a.every((t, i) => t === b[i])

// Applies each matching carrier's residue to the rebuilt elements, in the order
// given (OFP list order): its `set`, then its `unset`, then the validation. Two
// carriers may write the same location (a point several walls share) only with the
// same value, whether they name it by the same pointer or one names a value the
// other's pointer lies inside or above; a removal and a write under it disagree.
// The first in order wins, and the other is not applied at all. A carrier that
// fails is undone whole, and what it would have written binds no later carrier.
// A `drop` applies only when its parent's residue applied (or, with no parent,
// its own). A parent whose generated sibling's residue is malformed does not
// apply either, so the group is restored whole or not at all. `rebuilt` is not
// changed.
export function applyCarriers (rebuilt: ById, carriers: readonly Carrier[], validate: Validate): Applied {
  const elements: ById = clone(rebuilt)
  const applied = new Set<string>()
  const dropped = new Set<string>()
  const conflicts: Conflict[] = []
  const failed: Applied['failed'] = []
  // Where each element sits in the result: the rebuild's order, then the order the
  // kept carriers created the rest in. An element a refused carrier removed comes
  // back at the end of the object, so the order is put right once, afterwards.
  const place = new Map<string, number>(Object.keys(elements).map((id, i) => [id, i]))
  let nextPlace = place.size
  let displaced = false
  // The matched generated siblings whose residue is malformed, by parent.
  const malformedUnder = new Map<string, string>()
  for (const c of carriers) {
    if (c.matched && c.parent !== undefined && isMalformed(c.residue) && !malformedUnder.has(c.parent)) malformedUnder.set(c.parent, c.id)
  }
  // Every applied carrier's writes, by the SimpleDraw id they start with: two
  // pointers can overlap only if they name the same element.
  const written = new Map<string, (Write & { carrier: string })[]>()

  const clashOf = (w: Write): { pointer: string, first: string } | undefined => {
    for (const r of written.get(w.tokens[0]) ?? []) {
      if (isPrefix(r.tokens, w.tokens)) {
        if (!jsonEqual(valueAt(r.value, w.tokens.slice(r.tokens.length)), w.value)) return { pointer: w.pointer, first: r.carrier }
      } else if (isPrefix(w.tokens, r.tokens)) {
        if (!jsonEqual(valueAt(w.value, r.tokens.slice(w.tokens.length)), r.value)) return { pointer: r.pointer, first: r.carrier }
      }
    }
    return undefined
  }

  for (const c of carriers) {
    if (!c.matched) continue
    const r = c.residue
    if (isMalformed(r)) {
      failed.push({ carrier: c.id, reason: `its residue is malformed: ${r.malformed}` })
      continue
    }
    const sibling = malformedUnder.get(c.id)
    if (sibling !== undefined) {
      failed.push({ carrier: c.id, reason: `the residue of its generated element ${sibling} is malformed` })
      continue
    }
    let writes: Write[]
    try {
      writes = writesOf(r)
    } catch (e) {
      if (!(e instanceof ApplyError) && !(e instanceof PointerError)) throw e
      failed.push({ carrier: c.id, reason: e.message })
      continue
    }
    let clash: { pointer: string, first: string } | undefined
    for (const w of writes) if ((clash = clashOf(w)) !== undefined) break
    if (clash) {
      conflicts.push({ pointer: clash.pointer, first: clash.first, other: c.id })
      continue
    }

    // Each element the residue names is copied before it is written, so undoing
    // the carrier puts the untouched originals back.
    const touched = [...new Set(writes.map(w => w.tokens[0]))]
    const saved = touched.map(id => [id, Object.hasOwn(elements, id) ? elements[id] : undefined] as const)
    const before = Object.fromEntries(saved)
    const removes = writes.some(w => w.tokens.length === 1 && w.value === undefined && Object.hasOwn(elements, w.tokens[0]))
    for (const [id, v] of saved) if (v !== undefined) elements[id] = clone(v)
    let reason: string | undefined
    try {
      applyInPlace(elements, { set: r.set ?? {}, unset: r.unset ?? [] })
      reason = validate(elements, touched, c, before)
    } catch (e) {
      if (!(e instanceof ApplyError) && !(e instanceof PointerError)) throw e
      reason = e.message
    }
    if (reason !== undefined) {
      restore(elements, saved)
      if (removes) displaced = true
      failed.push({ carrier: c.id, reason })
      continue
    }
    for (const id of touched) {
      if (Object.hasOwn(elements, id) && !place.has(id)) place.set(id, nextPlace++)
    }
    for (const w of writes) {
      const list = written.get(w.tokens[0])
      if (list) list.push({ ...w, carrier: c.id })
      else written.set(w.tokens[0], [{ ...w, carrier: c.id }])
    }
    applied.add(c.id)
  }
  for (const c of carriers) {
    if (!c.matched || isMalformed(c.residue) || c.residue.drop !== true) continue
    if (c.parent === undefined ? applied.has(c.id) : applied.has(c.parent)) dropped.add(c.id)
  }
  if (displaced) inOrder(elements, place)
  return { elements, applied, dropped, conflicts, failed }
}

function restore (elements: ById, saved: readonly (readonly [string, JsonObject | undefined])[]): void {
  for (const [id, v] of saved) {
    if (v === undefined) delete elements[id]
    else elements[id] = v
  }
}

// Puts the keys of `elements` in the order of `place`, which names every one.
function inOrder (elements: ById, place: ReadonlyMap<string, number>): void {
  const all = { ...elements }
  const ids = Object.keys(all).sort((a, b) => place.get(a)! - place.get(b)!)
  for (const id of ids) delete elements[id]
  for (const id of ids) elements[id] = all[id]
}
