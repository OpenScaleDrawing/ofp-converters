// The residue: what an OFP element's `extensions.simpledraw` holds, the
// difference between the SimpleDraw elements rebuilt from its core and the
// originals. Pointers are keyed by SimpleDraw id (`/<id>/<key>/…`), so one OFP
// element can carry entries for several SimpleDraw elements. See DESIGN-NOTES.md,
// "The residue".

import { applyEntries, diff, ApplyError, type Entries } from '../util/diff.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../util/json.ts'
import { PointerError } from '../util/pointer.ts'
import { POINT_ID_DISTANCE } from './constants.ts'

export interface Residue {
  fp: string
  // SimpleDraw ids for what the rebuild creates, in the order its rule gives.
  ids?: string[]
  set?: Record<string, Json>
  unset?: string[]
  // Discard this element's whole rebuild (an element the forward rule added).
  drop?: true
}

// An `extensions.simpledraw` is a residue only if it has an `fp` string; anything
// else there is ignored.
export function asResidue (ext: Json | undefined): Residue | undefined {
  if (!isJsonObject(ext) || typeof ext.fp !== 'string') return undefined
  const r: Residue = { fp: ext.fp }
  if (Array.isArray(ext.ids) && ext.ids.every(i => typeof i === 'string')) r.ids = ext.ids as string[]
  if (isJsonObject(ext.set)) r.set = ext.set
  if (Array.isArray(ext.unset) && ext.unset.every(p => typeof p === 'string')) r.unset = ext.unset as string[]
  if (ext.drop === true) r.drop = true
  return r
}

// The SimpleDraw elements a rebuild made, and the originals, keyed by id.
export type ById = Record<string, JsonObject>

// The entries that turn `rebuilt` into `original`. A whole element missing from
// the rebuild is one `set` of the element; a whole extra one, one `unset`.
export function residueEntries (rebuilt: ById, original: ById): Entries {
  return diff(rebuilt, original)
}

// A residue with nothing in it but its fingerprint is not written: an element
// whose rebuild is exact carries no extension.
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
  claim (id: string, xy: readonly [number, number]): boolean {
    const first = this.at.get(id)
    if (first === undefined) {
      this.at.set(id, xy)
      return true
    }
    return Math.hypot(xy[0] - first[0], xy[1] - first[1]) <= POINT_ID_DISTANCE
  }
}

// ---- Applying residues ------------------------------------------------------------

export interface Carrier {
  // The OFP element carrying the residue.
  id: string
  residue: Residue
  // Whether its fingerprint matched at read time.
  matched: boolean
  // For a generated sibling: the OFP id of its parent, whose residue must apply
  // for this one's `drop` to apply.
  parent?: string
}

export interface Conflict {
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
  // A carrier whose entries cannot be applied (a pointer through a value that
  // is not an object, say) is not applied either.
  failed: { carrier: string, reason: string }[]
}

// Applies each matching carrier's residue to the rebuilt elements, in the order
// given (OFP list order): its `set`, then its `unset`. Two carriers may write the
// same pointer (a point several walls share) only with the same value; the
// first in order wins, and the other is not applied at all. A `drop` applies only
// when its parent's residue applied.
export function applyCarriers (rebuilt: ById, carriers: readonly Carrier[]): Applied {
  let elements: JsonObject = rebuilt
  const applied = new Set<string>()
  const dropped = new Set<string>()
  const conflicts: Conflict[] = []
  const failed: Applied['failed'] = []
  const writtenBy = new Map<string, { carrier: string, value: Json | undefined }>()

  for (const c of carriers) {
    if (!c.matched) continue
    const set = c.residue.set ?? {}
    const unset = c.residue.unset ?? []
    // What each pointer ends as: `set` applies before `unset`.
    const mine = new Map<string, Json | undefined>(Object.entries(set))
    for (const p of unset) mine.set(p, undefined)
    const clash = [...mine].find(([p, v]) => {
      const w = writtenBy.get(p)
      return w !== undefined && !jsonEqual(w.value, v)
    })
    if (clash) {
      conflicts.push({ pointer: clash[0], first: writtenBy.get(clash[0])!.carrier, other: c.id })
      continue
    }
    try {
      elements = applyEntries(elements, { set, unset })
    } catch (e) {
      if (!(e instanceof ApplyError) && !(e instanceof PointerError)) throw e
      failed.push({ carrier: c.id, reason: e.message })
      continue
    }
    for (const [p, v] of mine) if (!writtenBy.has(p)) writtenBy.set(p, { carrier: c.id, value: v })
    applied.add(c.id)
  }
  for (const c of carriers) {
    if (!c.matched || c.residue.drop !== true) continue
    if (c.parent === undefined ? applied.has(c.id) : applied.has(c.parent)) dropped.add(c.id)
  }
  return { elements: elements as ById, applied, dropped, conflicts, failed }
}
