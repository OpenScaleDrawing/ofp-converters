// The forward rules of every kind this build converts, run over a file as the app
// loads it: the OFP core of each element, with its provenance (the SimpleDraw
// elements it absorbs, and the names its residue's `ids` give back), the
// SimpleDraw elements with no core form, kept whole for the file residue, and
// the elements each Listed kind counts. Joins are worked out over the whole file,
// every line counting, whichever lines are converted.

import { distance, dot, sub, unit, type Vec } from '../util/geometry.ts'
import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { ANGLE_EPSILON, LENGTH_EPSILON } from './constants.ts'
import { ELEMENT_ARRAYS, type LoadView } from './load.ts'
import { simpledrawKinds } from './kinds.ts'
import { wallJoins, type End } from './sections/joins.ts'
import { freePoints } from './sections/points.ts'
import { coreAttachment, forwardText } from './sections/text.ts'
import { referenced, tokenContext } from './sections/tokens.ts'
import { arrowsOff, atNegativePosition, belowLeastHeight, forwardOpening, hasCoreForm, headAboveWall, hostOf, leafClamped, openingContext, overhangs } from './sections/openings.ts'
import { coordsOf, forwardWall, isWallLine, lineIsZeroLength, pointsById } from './sections/walls.ts'
import { UNIT_TYPES, drawnDifferently, forwardItem, hasCoreForm as itemHasCoreForm, itemContext, itemListed } from './sections/items.ts'
import { forwardWorktops } from './sections/worktops.ts'
import { forwardStairs, partOf, stairHasCoreForm, stairListed, type Part } from './sections/stairs.ts'
import { forwardDimensions, measurementContext, trackLengthKeys } from './sections/dimensions.ts'
import { joinedWalls } from './sections/faces.ts'
import { corrections, disagreeing, drawnOf, overlappingPairs, placesOf, type DrawnSource } from './stacking.ts'
import { LOST_UNDRAWN } from './report/kinds-export.ts'
import { BEST_EFFORT_JOIN, BEST_EFFORT_JOIN_DIMENSION } from './report/kinds-best-effort.ts'

export interface Converted {
  list: 'walls' | 'labels' | 'openings' | 'items' | 'worktops' | 'stairs' | 'dimensions'
  core: JsonObject
  // The SimpleDraw ids the element absorbs: the element's own, then the points
  // its rebuild makes, in the order of its residue's `ids`. None for a worktop,
  // which the units it rests on absorb.
  sdIds: string[]
  names?: string[]
  // Which of the residue's entries, by their pointer's tokens, this element
  // carries, where it shares a SimpleDraw element with another: a wall leaves its
  // generated dimensions' track fields to them.
  carries?: (tokens: readonly string[]) => boolean
}

export interface Forward {
  converted: Converted[]
  // SimpleDraw elements with no core form, whole, as the file holds them, in the
  // format's array order.
  held: JsonObject[]
  // Kind → the SimpleDraw ids it counts.
  listed: Map<string, Set<string>>
  // The kitchen units converted with no worktop written over them.
  noWorktop: Set<string>
  // Texts not converted because an element they need is not: the element an
  // attachment moves with, or the one a reference fills tokens from, by text id.
  needs: Map<string, string>
}

// How many entries the export's lookups of a wall's joins have handed over, so a test
// can show that the work grows with the walls rather than with their square.
export const joinLookups = { entries: 0 }

function lookUp<T> (index: ReadonlyMap<string, readonly T[]>, key: string): readonly T[] {
  const found = index.get(key) ?? []
  joinLookups.entries += found.length
  return found
}

const isUnit = (it: JsonObject): boolean => typeof it.itemType === 'string' && UNIT_TYPES.has(it.itemType)

const arr = (file: JsonObject, list: string): JsonObject[] => {
  const data = isJsonObject(file.data) ? file.data : {}
  return (Array.isArray(data[list]) ? data[list] : []).filter(isJsonObject)
}

// `include` says whether an element (by its array and the element as loaded) is
// one to convert; the whole-file export converts every element, the partial and the
// best-effort exports only those of landed kinds. Under `bestEffort` a wall's joins
// to walls not converted are not written, and where that changes how its end is
// drawn, or a face it measures, the wall or the dimension is listed.
export function forward (lv: LoadView, include: (list: string, el: JsonObject) => boolean = () => true, options: { bestEffort?: boolean } = {}): Forward {
  const view = lv.view
  const points = pointsById(view)
  const joins = wallJoins(view)
  const converted: Converted[] = []
  const listed = new Map<string, Set<string>>()
  const count = (kind: string, id: string): void => {
    const ids = listed.get(kind)
    if (ids === undefined) listed.set(kind, new Set([id]))
    else ids.add(id)
  }

  // Walls of no length, and the points only they use, are kept whole with their
  // doors and windows.
  const zeroLength = new Set<string>()
  const usedElsewhere = new Set<string>()
  for (const l of arr(view, 'lines')) {
    const zero = isWallLine(l) && lineIsZeroLength(l, points)
    if (zero && include('lines', l)) zeroLength.add(l.id as string)
    else for (const k of ['start', 'end']) if (typeof l[k] === 'string') usedElsewhere.add(l[k] as string)
  }
  for (const c of arr(view, 'curves')) for (const k of Array.isArray(c.points) ? c.points : []) if (typeof k === 'string') usedElsewhere.add(k)

  // The walls that convert, known before any is converted: a T is stated on the
  // wall that ends there, and its host can come later in the file.
  const converting = new Set(arr(view, 'lines').filter(l => isWallLine(l) && !zeroLength.has(l.id as string) && include('lines', l)).map(l => l.id as string))
  const wallsConverted = new Map<string, JsonObject>()
  for (const l of arr(view, 'lines')) {
    const id = l.id as string
    if (!converting.has(id)) continue
    wallsConverted.set(id, l)
    const start = coordsOf(points.get(l.start as string))!
    const end = coordsOf(points.get(l.end as string))!
    const core = forwardWall(l, start, end)
    const all = joins.connections.get(id) ?? []
    const connections = options.bestEffort === true ? all.filter(c => converting.has(c.to)) : all
    if (connections.length > 0) core.connections = connections.map(c => ({ ...c }))
    const names = [l.start as string, l.end as string]
    converted.push({ list: 'walls', core, sdIds: [id, ...names], names })
    if (joins.corners.has(id)) count('wall corners', id)
    // A number is no colour the app reads; it may not draw the wall at all.
    if (typeof l.color === 'number') count('wall colours', id)
  }
  // The dimensions of the walls converted: one per track that shows its length.
  // Each carries its track's length fields, which its wall then does not.
  const joined = joinedWalls(converted.filter(c => c.list === 'walls').map(c => c.core))
  // Under best effort: the ends of converted walls that SimpleDraw joins to a wall
  // that does not convert, where SimpleDraw's outline and OFP's differ.
  const moved = options.bestEffort === true ? endsMovedAtHeld(converted, converting, joins, joined, view) : new Map<string, { outline: boolean, faces: Set<string> }>()
  for (const [id, m] of moved) {
    if (!m.outline) continue
    count(BEST_EFFORT_JOIN.key, id)
    listed.get('wall corners')?.delete(id)
  }
  const mctx = measurementContext(view)
  const linesById = new Map(arr(view, 'lines').map(l => [l.id as string, l]))
  const pointIdOf = (id: string, end: string): Json | undefined => linesById.get(id)?.[end]
  // The corners other walls state onto each wall end (`<wall id>:<end>`), each as
  // the stating wall and its own end there, built once: looking them up per end,
  // rather than scanning every wall's joins, keeps the export linear in the walls.
  const cornersOnto = new Map<string, { other: string, at: string }[]>()
  for (const [other, list] of joins.connections) {
    for (const x of list) {
      if (x.toEnd === undefined) continue
      const key = `${x.to}:${x.toEnd}`
      const at = cornersOnto.get(key)
      if (at === undefined) cornersOnto.set(key, [{ other, at: x.at }])
      else at.push({ other, at: x.at })
    }
  }
  for (const c of [...converted]) {
    if (c.list !== 'walls') continue
    const id = c.core.id as string
    const line = wallsConverted.get(id)!
    const unsure = (['start', 'end'] as const).some(e => {
      const own = lookUp(joins.connections, id)
      if (own.some(x => x.at === e && x.toEnd === undefined) || joins.unlike.has(`${id}:${e}`)) return true
      const corners = [
        ...own.filter(x => x.at === e && x.toEnd !== undefined).map(x => pointIdOf(x.to, x.toEnd!)),
        ...lookUp(cornersOnto, `${id}:${e}`).map(x => pointIdOf(x.other, x.at))
      ]
      return corners.some(p => p !== line[e])
    })
    const all = forwardDimensions(line, c.core, joined.get(id), mctx, unsure)
    // A dimension on a face with no extent is not written; the track's fields stay
    // with the wall, and the dimension is listed.
    for (const d of all) if (!d.written) count('dimensions', d.core.id as string)
    const dims = all.filter(d => d.written)
    if (dims.length === 0) continue
    const keys = new Set(dims.flatMap(d => trackLengthKeys(d.track)))
    c.carries = tokens => !(tokens[0] === id && tokens.length > 1 && keys.has(tokens[1]))
    for (const d of dims) {
      const mine = new Set(trackLengthKeys(d.track))
      converted.push({ list: 'dimensions', core: d.core, sdIds: [], carries: tokens => tokens[0] === id && tokens.length > 1 && mine.has(tokens[1]) })
      const edge = (d.core.of as JsonObject).edge as string
      if (moved.get(id)?.faces.has(edge) === true) count(BEST_EFFORT_JOIN_DIMENSION.key, d.core.id as string)
      else if (d.listed) count('dimensions', d.core.id as string)
    }
  }

  // Doors and windows on the walls converted. One whose values OFP cannot hold (a
  // width of 0 or less, a negative position, a height of 0 or less, a negative
  // sill) has no core form: it is kept whole.
  const ctx = openingContext(view)
  const noForm = new Set<string>()
  for (const li of arr(view, 'lineItems')) {
    const id = li.id as string
    const line = typeof li.line === 'string' ? wallsConverted.get(li.line) : undefined
    if (line === undefined || !include('lineItems', li)) continue
    if (!hasCoreForm(li, ctx)) {
      noForm.add(id)
      continue
    }
    const host = hostOf(line, coordsOf(points.get(line.start as string))!, coordsOf(points.get(line.end as string))!)
    converted.push({ list: 'openings', core: forwardOpening(li, line, host, ctx), sdIds: [id] })
    // One that runs past an end of its wall the app does not draw at all.
    if (overhangs(li, host)) count(LOST_UNDRAWN.key, id)
    else if (leafClamped(li, host) || headAboveWall(li, ctx) || belowLeastHeight(li, ctx)) count('openings', id)
    if (arrowsOff(li)) count('slide arrows', id)
  }

  // A text whose `fontSize` is 0 or less has no core form (OFP's label size is
  // above 0): it is kept whole. A text attached to an item converted with a core
  // form is a label attached to it; one attached to anything else is placed where
  // it is drawn, its attachment left to the residue. A text is not converted when
  // an element it needs is not: the item it moves with, or the element whose sizes
  // fill its tokens when that is an item (a shape's tokens are read from its
  // outline).
  const noSize = new Set<string>()
  const needs = new Map<string, string>()
  const tctx = tokenContext(view)
  const itemKinds = new Map(simpledrawKinds(view).filter(k => k.list === 'items').map(k => [k.index, k.kinds]))
  const withCore = new Map<string, JsonObject>()
  arr(view, 'items').forEach((it, i) => {
    if ((itemKinds.get(i) ?? []).includes('item') && include('items', it) && itemHasCoreForm(it)) withCore.set(it.id as string, it)
  })
  const kinds = new Map(simpledrawKinds(view).filter(k => k.list === 'texts').map(k => [k.index, k.kinds]))
  const listOf = (el: JsonObject): string | undefined => ELEMENT_ARRAYS.find(list => arr(view, list).includes(el))
  const notIncluded = (el: JsonObject | undefined): boolean => {
    const list = el === undefined ? undefined : listOf(el)
    return el !== undefined && list !== undefined && !include(list, el)
  }
  arr(view, 'texts').forEach((t, i) => {
    const k = kinds.get(i) ?? []
    if (!['text', 'text-attached', 'text-reference'].some(x => k.includes(x)) || !include('texts', t)) return
    const id = t.id as string
    const target = isJsonObject(t.attachment) && typeof t.attachment.target === 'string' ? tctx.elements.get(t.attachment.target) : undefined
    const ref = referenced(t, tctx)
    if (notIncluded(target)) { needs.set(id, target!.id as string); return }
    if (ref?.type === 'item' && notIncluded(ref)) { needs.set(id, ref.id as string); return }
    if ((t.fontSize as number) <= 0) {
      noSize.add(id)
      count('texts of no size', id)
      return
    }
    const attach = coreAttachment(t, target !== undefined ? withCore.get(target.id as string) : undefined)
    converted.push({ list: 'labels', core: forwardText(t, tctx, attach), sdIds: [id] })
  })

  // Furniture, and the worktops of its kitchen units. An item with no type to name
  // it by, no centre, or a width or length of 0 or less, has no core form: it is
  // kept whole. A kitchen unit no worktop is written over is counted under 3D
  // detail: SimpleDraw draws a worktop slab on it, and core has none.
  const ictx = itemContext(view)
  const noItemForm = new Set<string>()
  const itemCores = new Map<string, JsonObject>()
  const items: JsonObject[] = []
  arr(view, 'items').forEach((it, i) => {
    if (!(itemKinds.get(i) ?? []).includes('item') || !include('items', it)) return
    const id = it.id as string
    if (!itemHasCoreForm(it)) {
      noItemForm.add(id)
      if (drawnDifferently(it)) count('items', id)
      return
    }
    const core = forwardItem(it, ictx)
    converted.push({ list: 'items', core, sdIds: [id] })
    itemCores.set(id, core)
    items.push(it)
    for (const k of itemListed(it)) count(k, id)
  })
  const { worktops, covered } = forwardWorktops(items, ictx, itemCores)
  for (const w of worktops) converted.push({ list: 'worktops', core: w, sdIds: [] })
  const noWorktop = new Set<string>()
  for (const it of items) {
    const id = it.id as string
    if (!isUnit(it) || covered.has(id)) continue
    noWorktop.add(id)
    count('3D detail', id)
  }

  // Staircases: each run of parts that chain is one staircase. One with no core
  // form (no numeric centre, no size, a negative height, a tread count or angle
  // that is not a number) is kept whole.
  const parts: Part[] = []
  arr(view, 'items').forEach((it, i) => {
    if (!(itemKinds.get(i) ?? []).includes('staircase') || !include('items', it)) return
    const id = it.id as string
    if (!stairHasCoreForm(it, ictx.imperial)) {
      noItemForm.add(id)
      return
    }
    parts.push(partOf(it, i, ictx.imperial))
    for (const k of stairListed(it, ictx.imperial)) count(k, id)
  })
  for (const s of forwardStairs(parts)) converted.push({ list: 'stairs', core: s.core, sdIds: s.sdIds, ...(s.names !== undefined ? { names: s.names } : {}) })

  for (const id of stack(converted, view)) count('drawing order', id)

  // Held whole: points no line or curve uses, walls of no length, the points only
  // they use, the doors and windows on them, doors and windows with no core form,
  // texts of no size, and items with no core form; as the file holds them.
  const freeIds = new Set(freePoints(lv.target).map(p => p.id))
  const held: JsonObject[] = []
  for (const list of ELEMENT_ARRAYS) {
    for (const el of arr(lv.target, list)) {
      const id = el.id as string
      const keep = (list === 'points' && ((freeIds.has(id) && include('points', el)) || (!usedElsewhere.has(id) && arr(view, 'lines').some(l => zeroLength.has(l.id as string) && (l.start === id || l.end === id))))) ||
        (list === 'lines' && zeroLength.has(id)) ||
        (list === 'lineItems' && ((typeof el.line === 'string' && zeroLength.has(el.line)) || noForm.has(id))) ||
        (list === 'texts' && noSize.has(id)) ||
        (list === 'items' && noItemForm.has(id))
      if (!keep) continue
      held.push(el)
      if (list === 'lineItems') count(atNegativePosition(el) ? LOST_UNDRAWN.key : 'openings', id)
    }
  }
  return { converted, held, listed, noWorktop, needs }
}

// The converted walls joined, in SimpleDraw, to a wall that does not convert (a
// corner or a T, stated on either wall) at an end where SimpleDraw's drawing of the
// whole file and OFP's of the walls converted differ by more than LENGTH_EPSILON:
// by wall id, whether the outline's corners there differ, and which faces ('left',
// 'right') a dimension measures to a different end. SimpleDraw's end is its corner
// with the wall kept whole: mitred, at a shared point or at two ends within its
// corner reach; square at a T at right angles. Where it cannot be worked out with
// confidence (an angled T, which SimpleDraw slants along its host; ends near more
// than one other line) every face with width is taken to differ. A face of no
// width never moves, nor does the centre line.
function endsMovedAtHeld (converted: readonly Converted[], converting: ReadonlySet<string>, joins: ReturnType<typeof wallJoins>, joined: ReturnType<typeof joinedWalls>, view: JsonObject): Map<string, { outline: boolean, faces: Set<string> }> {
  const out = new Map<string, { outline: boolean, faces: Set<string> }>()
  // Each converted wall end's joins to walls kept whole.
  const heldAt = new Map<string, { other: string, otherEnd?: End }[]>()
  const note = (key: string, j: { other: string, otherEnd?: End }): void => { const list = heldAt.get(key); if (list === undefined) heldAt.set(key, [j]); else list.push(j) }
  for (const [id, list] of joins.connections) {
    for (const c of list) {
      if (converting.has(id) && !converting.has(c.to)) note(`${id}:${c.at}`, { other: c.to, ...(c.toEnd !== undefined ? { otherEnd: c.toEnd } : {}) })
      if (!converting.has(id) && converting.has(c.to) && c.toEnd !== undefined) note(`${c.to}:${c.toEnd}`, { other: id, otherEnd: c.at })
    }
  }
  if (heldAt.size === 0) return out
  const points = pointsById(view)
  const lines = new Map(arr(view, 'lines').map(l => [l.id as string, l]))
  const coords = (id: string, e: End): Vec | undefined => {
    const l = lines.get(id)
    return l === undefined ? undefined : coordsOf(points.get(l[e] as string))
  }
  const direction = (id: string): Vec | undefined => {
    const a = coords(id, 'start')
    const b = coords(id, 'end')
    return a === undefined || b === undefined ? undefined : unit(sub(b, a))
  }
  const differs = (a: Vec, b: Vec): boolean => distance(a, b) > LENGTH_EPSILON
  for (const c of converted) {
    if (c.list !== 'walls') continue
    const id = c.core.id as string
    const sd = joins.body(id)
    const ofp = joined.get(id)
    if (sd === undefined || ofp === undefined) continue
    const widths = { left: sd.left, right: sd.right }
    let outline = false
    const faces = new Set<string>()
    // The body's corners run start left, end left, end right, start right.
    for (const [e, i, li, ri] of [['start', 0, 0, 3], ['end', 1, 1, 2]] as const) {
      const held = heldAt.get(`${id}:${e}`)
      if (held === undefined) continue
      // SimpleDraw's end: its two corners, or undefined where it is not known.
      let end: { left: Vec, right: Vec } | undefined = { left: sd.corners[li], right: sd.corners[ri] }
      for (const j of held) {
        if (j.otherEnd === undefined) {
          // A T: square at right angles, else slanted along the host.
          const dw = direction(id)
          const dh = direction(j.other)
          if (dw === undefined || dh === undefined || Math.abs(dot(dw, dh)) > ANGLE_EPSILON) end = undefined
        } else if (lines.get(id)?.[e] !== lines.get(j.other)?.[j.otherEnd]) {
          // A corner of two ends that share no point: mitred as if they did, when
          // the wall kept whole is the one line SimpleDraw finds there.
          const near = joins.endsNear(id, e)
          end = near.length === 1 && near[0] === j.other ? joins.mitred(id, e, j.other, j.otherEnd) : undefined
        }
      }
      if (end === undefined) {
        for (const s of ['left', 'right'] as const) {
          if (widths[s] <= 0) continue
          faces.add(s)
          outline = true
        }
        continue
      }
      if (differs(end.left, ofp.body[li]) || differs(end.right, ofp.body[ri])) outline = true
      if (differs(end.left, ofp.left[i])) faces.add('left')
      if (differs(end.right, ofp.right[i])) faces.add('right')
    }
    if (outline || faces.size > 0) out.set(id, { outline, faces })
  }
  return out
}

// Writes the drawing order SimpleDraw draws, as `stacking`, on every element of a
// group of overlapping elements whose two orders disagree. Returns the ids of the
// elements OFP still draws in another order with that written: a staircase whose
// parts SimpleDraw draws on both sides of an element, and that element.
function stack (converted: Converted[], view: JsonObject): string[] {
  const places = placesOf(view)
  const sources: DrawnSource[] = []
  converted.forEach((c, index) => {
    if (!['walls', 'openings', 'items', 'stairs', 'labels'].includes(c.list)) return
    const sd = c.sdIds.filter(id => places.has(id)).map(id => places.get(id)!)
    const own = places.get(c.core.id as string) ?? sd[0]
    if (own === undefined) return
    const parts = c.list === 'stairs' ? sd.filter(p => p.el.type === 'item') : [own]
    sources.push({ list: c.list, index, core: c.core, sd: parts.map(p => p.el), place: own.place, places: parts.map(p => p.place) })
  })
  const drawn = drawnOf(sources, converted.filter(c => c.list === 'walls').map(c => c.core))
  const pairs = overlappingPairs(drawn)
  for (const [i, st] of corrections(drawn, pairs)) converted[drawn[i].index].core.stacking = st
  return disagreeing(drawn, pairs).map(i => drawn[i].core.id as string)
}
