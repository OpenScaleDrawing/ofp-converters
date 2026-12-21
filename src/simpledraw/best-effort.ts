// Converting only the kinds this version converts. The partial export (tests only)
// and the best-effort export both take the elements of landed kinds and leave the
// rest; best effort then keeps every element it did not convert whole for
// SimpleDraw, in the file residue, and counts each once in its report. See
// DESIGN-NOTES.md, "Best-effort export".

import { isJsonObject, type JsonObject } from '../util/json.ts'
import type { Forward } from './forward.ts'
import { simpledrawKinds, type ClassifiedElement } from './kinds.ts'
import { LANDED_SIMPLEDRAW } from './landed.ts'
import { ELEMENT_ARRAYS, type LoadView } from './load.ts'
import { ReportError, type Listed } from './report/build.ts'
import { BEST_EFFORT_DEPENDENT, BEST_EFFORT_HELD_KINDS, BEST_EFFORT_UNKNOWN, UNCOUNTED_KINDS } from './report/kinds-best-effort.ts'

export interface LandedOnly {
  classified: ClassifiedElement[]
  // Whether every kind of an element is one this version converts.
  landed: (kinds: readonly string[]) => boolean
  // Whether to convert an element, by its array and the element as loaded. A point
  // a line uses goes with the line, so it is included whatever it is.
  include: (list: string, el: JsonObject) => boolean
}

export function landedOnly (lv: LoadView): LandedOnly {
  const classified = simpledrawKinds(lv.view)
  // By id, which the load has made unique, so that an element of the file as loaded
  // and the same element as the file holds it are both found.
  const kindsOf = new Map<string, string[]>()
  for (const c of classified) if (c.id !== undefined && !kindsOf.has(`${c.list}\u0000${c.id}`)) kindsOf.set(`${c.list}\u0000${c.id}`, c.kinds)
  const landed = (kinds: readonly string[]): boolean => kinds.length > 0 && kinds.every(k => LANDED_SIMPLEDRAW.has(k))
  const include = (list: string, el: JsonObject): boolean => {
    const kinds = kindsOf.get(`${list}\u0000${String(el.id)}`) ?? []
    return list === 'points' ? kinds.length === 0 || landed(kinds) : landed(kinds)
  }
  return { classified, landed, include }
}

// The elements of landed kinds that were not converted because an element they need
// was not: a door or window on a wall neither converted nor held, a text with the
// item it moves with, or whose sizes fill its tokens, not converted. Each with the
// id it needs.
export function dependents (lv: LoadView, fw: Forward, only: LandedOnly): { id: string, needs: string }[] {
  const data = lv.view.data as JsonObject
  const lines = new Map((Array.isArray(data.lines) ? data.lines : []).filter(isJsonObject).map(l => [l.id, l]))
  const heldIds = new Set(fw.held.map(el => el.id as string))
  const done = new Set([...fw.converted.flatMap(c => (c.list === 'stairs' ? c.sdIds : c.sdIds.slice(0, 1))), ...heldIds])
  const out: { id: string, needs: string }[] = []
  for (const c of only.classified) {
    if (!only.landed(c.kinds) || c.id === undefined || heldIds.has(c.id)) continue
    if (c.list === 'texts' && fw.needs.has(c.id)) out.push({ id: c.id, needs: fw.needs.get(c.id)! })
    if (c.list === 'lineItems' && !done.has(c.id)) {
      const line = (data.lineItems as JsonObject[])[c.index].line as string
      if (lines.has(line) && !done.has(line)) out.push({ id: c.id, needs: line })
    }
  }
  return out
}

export interface BestEffortHeld {
  // What the file residue holds whole: the elements the forward rules hold, and
  // every element not converted, in the format's array order.
  elements: JsonObject[]
  // The kinds best effort counted: kind → SimpleDraw ids, each id under one.
  listed: Listed
}

// Every element the forward rules neither converted nor held, kept whole, and the
// one kind each is counted under. Throws ReportError for an element with no reason
// to be kept whole that the report has a line for.
export function bestEffortHeld (lv: LoadView, fw: Forward, only: LandedOnly): BestEffortHeld {
  const absorbed = new Set(fw.converted.flatMap(c => c.sdIds))
  const heldByRules = new Set(fw.held)
  const kindsById = new Map<string, readonly string[]>()
  for (const c of only.classified) if (c.id !== undefined && !kindsById.has(c.id)) kindsById.set(c.id, c.kinds)
  const needing = new Set(dependents(lv, fw, only).map(d => d.id))
  const keyOf = new Map<string, string>()
  for (const k of BEST_EFFORT_HELD_KINDS) keyOf.set(k.kind, k.key)

  const elements: JsonObject[] = []
  const listed: Listed = new Map()
  const count = (key: string, id: string): void => {
    const ids = listed.get(key)
    if (ids === undefined) listed.set(key, new Set([id]))
    else ids.add(id)
  }
  const data = isJsonObject(lv.target.data) ? lv.target.data : {}
  for (const list of ELEMENT_ARRAYS) {
    for (const el of Array.isArray(data[list]) ? data[list] : []) {
      if (!isJsonObject(el)) continue
      if (heldByRules.has(el)) { elements.push(el); continue }
      const id = el.id as string
      if (absorbed.has(id)) continue
      elements.push(el)
      // A point is part of the line or curve that names it.
      if (list === 'points') continue
      const kinds = kindsById.get(id) ?? []
      const unlanded = kinds.filter(k => !LANDED_SIMPLEDRAW.has(k))
      if (unlanded.some(k => UNCOUNTED_KINDS.has(k))) continue
      const key = BEST_EFFORT_HELD_KINDS.find(k => unlanded.includes(k.kind))?.key ??
        (unlanded.some(k => k.startsWith('unknown:')) ? BEST_EFFORT_UNKNOWN.key : undefined)
      if (key !== undefined) count(key, id)
      else if (unlanded.length === 0 && needing.has(id)) count(BEST_EFFORT_DEPENDENT.key, id)
      else throw new ReportError(`best effort kept ${id} (${kinds.join(', ') || 'no kind'}) whole, and the report has no line for why`)
    }
  }
  return { elements, listed }
}
