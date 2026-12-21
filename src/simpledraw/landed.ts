// Which kinds this build converts. The converter is built kind by kind; until
// every kind is converted, an export of a file holding any other kind is refused,
// naming the kinds, and an import lists the OFP elements of other kinds as not
// converted yet, rather than drop them silently. The kind names are those of
// kinds.ts. This file goes once every kind is converted.

import { validateElement } from '../ofp/checks.ts'
import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { ofpKinds, simpledrawKinds } from './kinds.ts'
import { retyped, sdTypeOf } from './sections/items.ts'
import { stairParts } from './sections/stairs.ts'
import { onlyAsLines } from './sections/lines.ts'
import { isZeroLength } from './sections/walls.ts'

export const LANDED_SIMPLEDRAW: ReadonlySet<string> = new Set(['point', 'wall', 'text', 'opening-on-zero-length-wall', 'door', 'window', 'item', 'text-attached', 'text-reference', 'staircase', 'wall-dimension', 'line', 'line-dimension', 'opening-on-line', 'curve'])
export const LANDED_OFP: ReadonlySet<string> = new Set(['view', 'level', 'wall', 'opening', 'label', 'item', 'worktop', 'label-attached', 'stair', 'dimension-of', 'dimension-free', 'separator', 'room', 'floor-opening', 'shape-polyline', 'shape-curve'])

// The SimpleDraw kinds in a file that this build does not convert, each once, in
// the order first met.
export function unlandedSimpleDrawKinds (file: unknown): string[] {
  const out = new Set<string>()
  for (const el of simpledrawKinds(file)) for (const k of el.kinds) if (!LANDED_SIMPLEDRAW.has(k)) out.add(k)
  return [...out]
}

export interface OfpElementRef { list: string, index: number, id: string | undefined, kind: string }

const isPoint = (v: Json | undefined): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')

// Why an element of a landed kind is not converted yet: the repairs that make an
// invalid element valid, the rule for a wall of no length, the placing of an item
// hosted on a wall, the outline drawn for an item of a type SimpleDraw has none
// for, and the report's lines for what a staircase loses, come later in the build.
// Until then such an element is listed with those of kinds not converted.
function notYet (list: string, el: Json): boolean {
  if (validateElement(list, arrangedOpening(list, el)).length > 0) return true
  if (list === 'walls' && isJsonObject(el) && isPoint(el.start) && isPoint(el.end)) return isZeroLength(el.start, el.end)
  if (list === 'items' && isJsonObject(el)) return !isPoint(el.position) || (sdTypeOf(el) === undefined && simpledrawOwn(el))
  if (list === 'stairs' && isJsonObject(el)) return !stairConvertsNow(el)
  return false
}

// A polygon this build converts: one whose outline can only be a chain of plain lines,
// or one of `chains`, those whose residue applies. The outlines SimpleDraw has shapes
// for come later in the build.
const polygonConverts = (el: Json, chains: ReadonlySet<JsonObject>): boolean =>
  isJsonObject(el) && (chains.has(el) || (Array.isArray(el.outer) && onlyAsLines(el.outer)))

// An opening as it is validated once the walls are arranged. A join that moves a
// wall's end inward keeps an opening anchored there at its place on the plan, so an
// opening centred in the part the join trims off is left at a negative position. It
// stays in the file, past the wall's end, and is reported as an overhang. (The
// repairs have already dropped an opening the file itself gave a negative position.)
function arrangedOpening (list: string, el: Json): Json {
  if (list !== 'openings' || !isJsonObject(el) || typeof el.position !== 'number' || el.position >= 0) return el
  return { ...el, position: 0 }
}

// An item SimpleDraw itself wrote with no furniture type (an electrical symbol, a
// shape, a compass): those kinds convert later in the build. Another item with no
// SimpleDraw type is drawn as a labelled outline.
const simpledrawOwn = (el: JsonObject): boolean => el.vendor === 'simpledraw' && typeof el.catalogId === 'string' && el.catalogId !== '' && !retyped(el)

// A staircase this build converts: one whose every segment gives back a part (a
// flight, with or without the landing one going after it, a straight landing, a
// 90° turn), and, if it starts on another staircase's landing, a landing of one
// this build converts. Its levels, its rise and its finishes are the import's to
// arrange and report.
function stairConvertsNow (stair: JsonObject): boolean {
  return stairParts(stair) !== undefined
}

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

// The OFP elements of a file that this build does not convert: list, index, id
// and kind. A top-level array OFP does not define holds no OFP elements. An
// opening is converted only on a wall that is, the first wall with its id (OFP:
// a reference resolves to the first of two elements with one id): the repair that
// drops one whose wall is missing comes later in the build. Likewise an attached
// label is converted only when the element it is attached to is an item that is,
// and it follows that item's position only: the repairs for a dangling attachment,
// the rules for other elements and for following an item's rotation come later.
// `chains` holds the polygons whose residue applies, which are chains of plain lines.
export function unlandedOfpElements (doc: unknown, chains: ReadonlySet<JsonObject> = new Set()): OfpElementRef[] {
  const out: OfpElementRef[] = []
  const openings: OfpElementRef[] = []
  const attached: OfpElementRef[] = []
  const stairs: OfpElementRef[] = []
  const dimensions: OfpElementRef[] = []
  // The first wall with each id, and whether it converts; the items that convert,
  // by list index.
  const walls = new Map<string, boolean>()
  const items = new Set<number>()
  for (const el of ofpKinds(doc)) {
    if (el.kinds.some(k => k.startsWith('unknown:list-'))) continue
    const chain = el.kinds[0] === 'shape-polygon' && polygonConverts((doc as Record<string, Json[]>)[el.list][el.index], chains)
    const kind = chain ? undefined : el.kinds.find(k => !LANDED_OFP.has(k))
    let converts = false
    if (kind !== undefined) out.push({ list: el.list, index: el.index, id: el.id, kind })
    else if (el.list !== 'views' && el.list !== 'levels' && notYet(el.list, (doc as Record<string, Json[]>)[el.list][el.index])) out.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
    else {
      converts = true
      if (el.list === 'stairs') stairs.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.list === 'openings') openings.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.kinds[0] === 'dimension-of') dimensions.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.kinds[0] === 'label-attached') attached.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.list === 'items') items.add(el.index)
    }
    if (el.list === 'walls' && el.id !== undefined && !walls.has(el.id)) walls.set(el.id, converts)
  }
  for (const o of openings) {
    const wall = ((doc as Record<string, Json[]>).openings[o.index] as Record<string, Json>).wall
    if (typeof wall !== 'string' || walls.get(wall) !== true) out.push(o)
  }
  // A dimension converts only on a wall that is, the first wall with its id.
  for (const d of dimensions) {
    const of = ((doc as Record<string, Json[]>).dimensions[d.index] as JsonObject).of as JsonObject
    if (walls.get(of.element as string) !== true) out.push(d)
  }
  // A staircase that starts on another's landing converts only when the other is
  // the first staircase with its id, converts, and has a landing at that segment,
  // and the starts lead round in no loop.
  const stairList = (doc as Record<string, Json[]>).stairs
  const converting = new Map<number, JsonObject>()
  for (const r of stairs) converting.set(r.index, stairList[r.index] as JsonObject)
  const firstStair = new Map<string, number>()
  if (Array.isArray(stairList)) stairList.forEach((st, i) => { if (isJsonObject(st) && typeof st.id === 'string' && !firstStair.has(st.id)) firstStair.set(st.id, i) })
  const fromOf = (i: number): number | undefined => {
    const f = converting.get(i)?.from
    if (!isJsonObject(f)) return undefined
    const at = typeof f.stair === 'string' ? firstStair.get(f.stair) : undefined
    const other = at === undefined ? undefined : converting.get(at)
    const seg = other !== undefined && Array.isArray(other.segments) && typeof f.segment === 'number' ? other.segments[f.segment] : undefined
    return isJsonObject(seg) && seg.type === 'landing' ? at : -1
  }
  // Whether each staircase's chain of starts ends on one that starts on nothing,
  // worked out once per staircase in a pass, so a long chain costs its length.
  for (let changed = true; changed;) {
    changed = false
    const endsWell = new Map<number, boolean>()
    for (const i of [...converting.keys()]) {
      const path: number[] = []
      const onPath = new Set<number>()
      let at: number | undefined = i
      let ok: boolean
      for (;;) {
        if (at === undefined) { ok = true; break }
        if (at < 0 || onPath.has(at)) { ok = false; break }
        if (endsWell.has(at)) { ok = endsWell.get(at)!; break }
        onPath.add(at)
        path.push(at)
        at = fromOf(at)
      }
      for (const p of path) endsWell.set(p, ok)
      if (ok) continue
      converting.delete(i)
      changed = true
    }
  }
  for (const r of stairs) if (!converting.has(r.index)) out.push(r)
  const first = elementsById(doc)
  for (const l of attached) {
    const a = ((doc as Record<string, Json[]>).labels[l.index] as Record<string, Json>).attachment as Record<string, Json>
    const target = first.named(a.element)
    const follows = a.follows === undefined || a.follows === 'position'
    if (target === undefined || target.list !== 'items' || !items.has(target.index) || !follows) out.push(l)
  }
  return out.sort((a, b) => listRank(doc, a.list) - listRank(doc, b.list) || a.index - b.index)
}

// A list's place among the file's keys, so that what is listed keeps the file's order.
const listRank = (doc: unknown, list: string): number => Object.keys(doc as object).indexOf(list)

// The OFP elements of a file this build converts, by list, in list order.
export function landedOfpElements (doc: unknown, chains?: ReadonlySet<JsonObject>): OfpElementRef[] {
  const not = new Set(unlandedOfpElements(doc, chains).map(r => `${r.list}\u0000${r.index}`))
  return ofpKinds(doc).filter(el => el.list !== 'views' && el.list !== 'levels' && !el.kinds.some(k => k.startsWith('unknown:')) && !not.has(`${el.list}\u0000${el.index}`))
    .map(el => ({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] }))
}
