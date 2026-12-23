// Finding an OFP file's elements by id, as OFP's reader resolves a reference: the
// first element, level or view with the id, the lists taken in the reader's order.

import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'

// The order OFP's reader takes lists in to find the first of two elements, levels
// or views with one id, which keeps that id and which references resolve to.
// OFP's order does not name `worktops`; they are taken after `items`, where the
// schema lists them.
export const FIRST_ID_ORDER: readonly string[] = [
  'views', 'levels', 'walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings',
  'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars'
]

export interface FoundElement { list: string, index: number, el: JsonObject }

// The elements an OFP file's references name, by id, each list's ids indexed when it
// is first asked for, so a lookup costs the same in a file of any size. It holds for
// the document as it was then: one whose elements are added, removed or renamed
// needs a new one.
export interface ElementsById {
  // The first element of a list with this id.
  inList: (list: string, id: Json | undefined) => FoundElement | undefined
  // The element, level or view a reference names: the first with the id, the lists
  // taken in OFP's order, as a reference resolves to the first of two with one id.
  named: (id: Json | undefined) => FoundElement | undefined
  // The element of a list a SimpleDraw id was rebuilt from: the one with that id, or
  // whose residue gives it (`namesOf`, the same for every call); of several, the one
  // with the smallest id.
  naming: (list: string, sdId: string, namesOf: (el: JsonObject) => readonly string[]) => JsonObject | undefined
}

// Test only: how many elements the indexes below have gone through since a test last
// set it to 0, so a test can show that the work grows with a file and not with its
// square.
export const idLookups = { elements: 0 }

export function elementsById (doc: unknown): ElementsById {
  const lists = typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? doc as Record<string, Json> : {}
  const indexed = new Map<string, Map<string, FoundElement>>()
  const inList = (list: string, id: Json | undefined): FoundElement | undefined => {
    if (typeof id !== 'string') return undefined
    let ix = indexed.get(list)
    if (ix === undefined) {
      ix = new Map()
      const arr = Object.hasOwn(lists, list) ? lists[list] : undefined
      for (const [index, el] of (Array.isArray(arr) ? arr : []).entries()) {
        idLookups.elements++
        if (!isJsonObject(el)) continue
        const own = el.id
        if (typeof own === 'string' && !ix.has(own)) ix.set(own, { list, index, el })
      }
      indexed.set(list, ix)
    }
    return ix.get(id)
  }
  const named = (id: Json | undefined): FoundElement | undefined => {
    for (const list of FIRST_ID_ORDER) {
      const found = inList(list, id)
      if (found !== undefined) return found
    }
    return undefined
  }
  const byName = new Map<string, Map<string, JsonObject>>()
  const naming: ElementsById['naming'] = (list, sdId, namesOf) => {
    let names = byName.get(list)
    if (names === undefined) {
      names = new Map()
      const arr = Object.hasOwn(lists, list) ? lists[list] : undefined
      for (const el of Array.isArray(arr) ? arr : []) {
        idLookups.elements++
        if (!isJsonObject(el) || typeof el.id !== 'string') continue
        for (const n of new Set([el.id, ...namesOf(el)])) {
          const held = names.get(n)
          if (held === undefined || el.id < (held.id as string)) names.set(n, el)
        }
      }
      byName.set(list, names)
    }
    return names.get(sdId)
  }
  return { inList, named, naming }
}
