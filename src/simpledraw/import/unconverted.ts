// The guard on what an import converts: the OFP elements, after the repairs, that no
// rule of the converter takes. Each is left out of the SimpleDraw file and listed in
// the report as "an element this converter cannot convert", so none is lost silently.
// No input in this repo reaches it (`kinds/all-converted`): one that does shows a
// rule or a repair missing.

import { validateElement } from '../../ofp/checks.ts'
import { elementsById } from '../../ofp/elements.ts'
import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { OFP_KINDS, ofpKinds } from '../kinds.ts'
import { isZeroLength } from '../sections/walls.ts'

export interface OfpElementRef { list: string, index: number, id: string | undefined, kind: string }

const isPoint = (v: Json | undefined): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')

// Whether no rule takes an element of a converted kind: OFP's schema refuses it, as
// its walls are arranged; a wall's ends are at one place, unless a level's offset moved
// them there (`collapsed`); or an item has no position.
function noRule (list: string, el: Json, collapsed: ReadonlySet<Json>): boolean {
  if (validateElement(list, arrangedOpening(list, el)).length > 0) return true
  if (list === 'walls' && isJsonObject(el) && isPoint(el.start) && isPoint(el.end)) return !collapsed.has(el) && isZeroLength(el.start, el.end)
  if (list === 'items' && isJsonObject(el)) return !isPoint(el.position)
  return false
}

// An opening as it is validated once the walls are arranged. A join that moves a
// wall's end inward keeps an opening anchored there at its place on the plan, so an
// opening centred in the part the join trims off is left at a negative position. It
// stays in the file, past the wall's end, and is reported as an overhang. (The
// repairs have already dropped an opening the file itself gave a negative position.)
function arrangedOpening (list: string, el: Json): Json {
  if (list !== 'openings' || !isJsonObject(el) || typeof el.position !== 'number' || el.position >= 0) return el
  return { ...el, position: 0 }
}

// The OFP elements of a file that no rule takes: list, index, id and kind. A
// top-level array OFP does not define holds no OFP elements. An opening is taken only
// on a wall that is, the first wall with its id (OFP: a reference resolves to the
// first of two elements with one id). Likewise an attached label is taken only when
// the element it is attached to is an item that is, or a shape, area, image, compass
// or scale bar, and it follows that element's position only: the arrangement has
// placed every other. `collapsed`: the walls a level's offset made of no length.
export function unconvertedOfpElements (doc: unknown, collapsed: ReadonlySet<Json> = new Set()): OfpElementRef[] {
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
    const kind = el.kinds.find(k => !OFP_KINDS.has(k))
    let converts = false
    if (kind !== undefined) out.push({ list: el.list, index: el.index, id: el.id, kind })
    else if (el.list !== 'views' && el.list !== 'levels' && noRule(el.list, (doc as Record<string, Json[]>)[el.list][el.index], collapsed)) out.push({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] })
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
  // A dimension converts only on a wall that is, the first wall with its id, or on a
  // separator, where no wall has its id.
  const separators = new Set(((doc as Record<string, Json[]>).separators ?? []).filter(isJsonObject).map(s => s.id))
  for (const d of dimensions) {
    const of = ((doc as Record<string, Json[]>).dimensions[d.index] as JsonObject).of as JsonObject
    const on = of.element as string
    if (walls.has(on) ? walls.get(on) !== true : !separators.has(on)) out.push(d)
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
    if (target === undefined || !(target.list === 'items' ? items.has(target.index) : ['shapes', 'areas', 'images', 'compasses', 'scaleBars'].includes(target.list)) || !follows) out.push(l)
  }
  return out.sort((a, b) => listRank(doc, a.list) - listRank(doc, b.list) || a.index - b.index)
}

// A list's place among the file's keys, so that what is listed keeps the file's order.
const listRank = (doc: unknown, list: string): number => Object.keys(doc as object).indexOf(list)

// The OFP elements of a file the converter converts, by list, in list order.
export function convertedOfpElements (doc: unknown, collapsed: ReadonlySet<Json> = new Set()): OfpElementRef[] {
  const not = new Set(unconvertedOfpElements(doc, collapsed).map(r => `${r.list}\u0000${r.index}`))
  return ofpKinds(doc).filter(el => el.list !== 'views' && el.list !== 'levels' && !el.kinds.some(k => k.startsWith('unknown:')) && !not.has(`${el.list}\u0000${el.index}`))
    .map(el => ({ list: el.list, index: el.index, id: el.id, kind: el.kinds[0] }))
}
