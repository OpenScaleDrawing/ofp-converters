// Which kinds this build converts. The converter is built kind by kind; until
// every kind is converted, an export of a file holding any other kind is refused,
// naming the kinds, and an import lists the OFP elements of other kinds as not
// converted yet, rather than drop them silently. The kind names are those of
// kinds.ts. This file goes once every kind is converted.

import { validateElement } from '../ofp/checks.ts'
import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { ofpKinds, simpledrawKinds } from './kinds.ts'
import { sdTypeOf } from './sections/items.ts'
import { stairParts } from './sections/stairs.ts'
import { trackOf, type Edge } from './sections/dimensions.ts'
import { isZeroLength, widthOf } from './sections/walls.ts'

export const LANDED_SIMPLEDRAW: ReadonlySet<string> = new Set(['point', 'wall', 'text', 'opening-on-zero-length-wall', 'door', 'window', 'item', 'text-attached', 'text-reference', 'staircase', 'wall-dimension'])
export const LANDED_OFP: ReadonlySet<string> = new Set(['view', 'wall', 'opening', 'label', 'item', 'worktop', 'label-attached', 'stair', 'dimension-of', 'separator', 'room', 'floor-opening'])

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
  if (validateElement(list, el).length > 0) return true
  if (list === 'walls' && isJsonObject(el) && isPoint(el.start) && isPoint(el.end)) return isZeroLength(el.start, el.end)
  if (list === 'items' && isJsonObject(el)) return el.host !== undefined || !isPoint(el.position) || (sdTypeOf(el) === undefined && simpledrawOwn(el))
  if (list === 'stairs' && isJsonObject(el)) return !stairConvertsNow(el)
  return false
}

// An item SimpleDraw itself wrote with no furniture type (an electrical symbol, a
// shape, a compass): those kinds convert later in the build. Another item with no
// SimpleDraw type is drawn as a labelled outline.
const simpledrawOwn = (el: JsonObject): boolean => el.vendor === 'simpledraw' && typeof el.catalogId === 'string' && el.catalogId !== ''

// A staircase this build converts: one whose every segment gives back a part that
// draws as the segment does (a flight with the landing one going after it, a
// straight landing, a 90° turn), with a stated rise if it has risers, no levels,
// no structure finish, a tread finish that is only a colour, and, if it starts on
// another staircase's landing, a landing of one this build converts. Another
// staircase loses something the report has no line for yet.
function stairConvertsNow (stair: JsonObject): boolean {
  if (stair.to !== undefined || typeof stair.from === 'string' || stair.finish !== undefined) return false
  if (stair.treadFinish !== undefined && !(isJsonObject(stair.treadFinish) && Object.keys(stair.treadFinish).every(k => k === 'color'))) return false
  const parts = stairParts(stair)
  if (parts === undefined) return false
  const risers = parts.reduce((n, p) => n + p.rises, 0)
  const segments = (stair.segments as Json[]).filter(isJsonObject)
  // A flight with no landing one going after it gives a part that draws one riser
  // fewer.
  if (risers !== segments.reduce((n, s) => n + (s.type === 'flight' ? (s.risers as number) : 0), 0)) return false
  if (risers > 0 && typeof stair.rise !== 'number') return false
  return true
}

// The order OFP's reader takes lists in to find the first of two elements, levels
// or views with one id, which keeps that id and which references resolve to.
// OFP's order does not name `worktops`; they are taken after `items`, where the
// schema lists them.
export const FIRST_ID_ORDER: readonly string[] = [
  'views', 'levels', 'walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings',
  'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars'
]

// The element, level or view an OFP reference names: the first with the id, its
// lists taken in OFP's order, as a reference resolves to the first of two with one
// id.
export function firstElement (doc: unknown, id: string): { list: string, index: number, el: Json } | undefined {
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return undefined
  for (const list of FIRST_ID_ORDER) {
    const arr = (doc as Record<string, Json>)[list]
    if (!Array.isArray(arr)) continue
    const index = arr.findIndex(el => isJsonObject(el) && el.id === id)
    if (index >= 0) return { list, index, el: arr[index] }
  }
  return undefined
}

// The OFP elements of a file that this build does not convert: list, index, id
// and kind. A top-level array OFP does not define holds no OFP elements. An
// opening is converted only on a wall that is, the first wall with its id (OFP:
// a reference resolves to the first of two elements with one id): the repair that
// drops one whose wall is missing comes later in the build. Likewise an attached
// label is converted only when the element it is attached to is an item that is,
// and it follows that item's position only: the repairs for a dangling attachment,
// the rules for other elements and for following an item's rotation come later.
export function unlandedOfpElements (doc: unknown): OfpElementRef[] {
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
    const kind = el.kinds.find(k => !LANDED_OFP.has(k))
    let converts = false
    if (kind !== undefined) out.push({ list: el.list, index: el.index, id: el.id, kind })
    else if (el.list !== 'views' && notYet(el.list, (doc as Record<string, Json[]>)[el.list][el.index])) out.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
    else {
      converts = true
      if (el.list === 'stairs') stairs.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.list === 'openings') openings.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.list === 'dimensions') dimensions.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.kinds[0] === 'label-attached') attached.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
      if (el.list === 'items') items.add(el.index)
    }
    if (el.list === 'walls' && el.id !== undefined && !walls.has(el.id)) walls.set(el.id, converts)
  }
  for (const o of openings) {
    const wall = ((doc as Record<string, Json[]>).openings[o.index] as Record<string, Json>).wall
    if (typeof wall !== 'string' || walls.get(wall) !== true) out.push(o)
  }
  // A dimension converts only on a wall that is, the first wall with its id, and
  // only the first of a wall's dimensions on each of its tracks: SimpleDraw shows
  // one length per track. The repairs for a dimension of a missing wall, and the
  // report's line for a second one on a track, come later in the build.
  const tracks = new Set<string>()
  const firstWalls = new Map<string, JsonObject>()
  for (const w of Array.isArray((doc as Record<string, Json>).walls) ? (doc as Record<string, Json[]>).walls : []) {
    if (isJsonObject(w) && typeof w.id === 'string' && !firstWalls.has(w.id)) firstWalls.set(w.id, w)
  }
  for (const d of dimensions) {
    const of = ((doc as Record<string, Json[]>).dimensions[d.index] as JsonObject).of as JsonObject
    const id = of.element as string
    const wall = firstWalls.get(id)
    if (walls.get(id) !== true || wall === undefined) { out.push(d); continue }
    const track = trackOf((of.edge ?? 'reference') as Edge, widthOf(wall.leftWidth), widthOf(wall.rightWidth))
    const key = `${id}\u0000${track}`
    if (tracks.has(key)) { out.push(d); continue }
    tracks.add(key)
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
  for (const l of attached) {
    const a = ((doc as Record<string, Json[]>).labels[l.index] as Record<string, Json>).attachment as Record<string, Json>
    const target = typeof a.element === 'string' ? firstElement(doc, a.element) : undefined
    const follows = a.follows === undefined || a.follows === 'position'
    if (target === undefined || target.list !== 'items' || !items.has(target.index) || !follows) out.push(l)
  }
  return out.sort((a, b) => listRank(doc, a.list) - listRank(doc, b.list) || a.index - b.index)
}

// A list's place among the file's keys, so that what is listed keeps the file's order.
const listRank = (doc: unknown, list: string): number => Object.keys(doc as object).indexOf(list)

// The OFP elements of a file this build converts, by list, in list order.
export function landedOfpElements (doc: unknown): OfpElementRef[] {
  const not = new Set(unlandedOfpElements(doc).map(r => `${r.list}\u0000${r.index}`))
  return ofpKinds(doc).filter(el => el.list !== 'views' && !el.kinds.some(k => k.startsWith('unknown:')) && !not.has(`${el.list}\u0000${el.index}`))
    .map(el => ({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] }))
}
