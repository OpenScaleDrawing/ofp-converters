// The forward rules of every kind this build converts, run over a file as the app
// loads it: the OFP core of each element, with its provenance (the SimpleDraw
// elements it absorbs, and the names its residue's `ids` give back), the
// SimpleDraw elements with no core form, kept whole for the file residue, and
// the elements each Listed kind counts. Joins are worked out over the whole file,
// every line counting, whichever lines are converted.

import { distance, type Vec } from '../util/geometry.ts'
import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { LENGTH_EPSILON } from './constants.ts'
import { ELEMENT_ARRAYS, KNOT_REPAIR, type LoadView } from './load.ts'
import { lineTracks, simpledrawKinds } from './kinds.ts'
import { lengthless, wallJoins, type Line } from './sections/joins.ts'

import { freePoints } from './sections/points.ts'
import { coreAttachment, forwardText } from './sections/text.ts'
import { referenced, tokenContext } from './sections/tokens.ts'
import { arrowsOff, atNegativePosition, belowLeastHeight, forwardOpening, hasCoreForm, headAboveWall, hostOf, isOpening, leafClamped, openingContext, overhangs } from './sections/openings.ts'
import { colourStopsDrawing, coordsOf, forwardWall, isPlainLine, isWallLine, lineIsZeroLength, pointsById } from './sections/walls.ts'
import { lineChains, outlineOf, strokeListed } from './sections/lines.ts'
import { forwardCurve, isPointCurve, knotsAt, widthsDiffer } from './sections/curves.ts'
import { compassesDisagree, forwardCompass, forwardScaleBar, hasOwnLabel, hasOwnProportion } from './sections/annotations.ts'
import { forwardImage, imageHasCoreForm, imageIdOf, isCropped, isFaded, type Picture } from './sections/images.ts'
import { centreOff, forwardShape, isShape, sharpOutline, type ShapeForm } from './sections/shapes.ts'
import { UNIT_TYPES, drawnDifferently, forwardItem, hasCoreForm as itemHasCoreForm, itemContext, itemListed } from './sections/items.ts'
import { forwardWorktops } from './sections/worktops.ts'
import { forwardStairs, partOf, stairHasCoreForm, stairListed, type Part } from './sections/stairs.ts'
import { forwardDimensions, forwardLineDimensions, gapTargets, itemFiguresShown, measuredLength, measurementContext, trackLengthKeys, type Edge } from './sections/dimensions.ts'
import { joinedWalls } from './sections/faces.ts'
import { corrections, disagreeing, drawnOf, outlinesOverFills, overlappingPairs, placesOf, type DrawnSource } from './stacking.ts'
import { CATCH_ALL, LOST_KNOTS, LOST_UNDRAWN } from './report/kinds-export.ts'
import { BEST_EFFORT_JOIN, BEST_EFFORT_JOIN_DIMENSION } from './report/kinds-best-effort.ts'

// A partner with no core form whose join with an end is not known: not one of no length,
// which SimpleDraw cuts the end square against.
const isFormlessJoin = (l: Line | undefined): boolean => l !== undefined && l.formless && !lengthless(l)

export interface Converted {
  list: 'walls' | 'labels' | 'openings' | 'items' | 'worktops' | 'stairs' | 'shapes' | 'dimensions' | 'images' | 'compasses' | 'scaleBars'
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
  // The SimpleDraw line a dimension between two points measures. Its rebuild is
  // discarded, and its residue is that line's track fields.
  measures?: string
  // For a shape that is a group: its grid's lines or its arc's fill, by id.
  siblings?: string[]
  // For one of those: its place in the group, back to front, and the shape it is part of.
  part?: { place: number, of: string }
  // For a chain of lines: the points it ends at that three or more lines share.
  crowded?: string[]
  // Carries its fingerprint even with nothing else to: the evidence, read back, that
  // what the import would otherwise report is SimpleDraw's own.
  evidence?: boolean
  // For an image whose picture was given: the picture, which goes in the package.
  picture?: Picture
}

// The SimpleDraw elements a converted element stands for, besides the points it uses:
// every part of a staircase, every line of a chain.
export const standsFor = (c: Converted): string[] =>
  c.list === 'stairs' ? c.sdIds : c.list === 'shapes' && c.names !== undefined && c.core.kind !== 'curve' ? c.sdIds.slice(0, outlineOf(c.core, c.names).lines) : c.sdIds.slice(0, 1)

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

const isUnit = (it: JsonObject): boolean => typeof it.itemType === 'string' && UNIT_TYPES.has(it.itemType)

const arr = (file: JsonObject, list: string): JsonObject[] => {
  const data = isJsonObject(file.data) ? file.data : {}
  return (Array.isArray(data[list]) ? data[list] : []).filter(isJsonObject)
}

// `include` says whether an element (by its array and the element as loaded) is
// one to convert; the whole-file export converts every element, the partial and the
// best-effort exports only those of converted kinds. Under `bestEffort` a wall's joins
// to walls not converted are not written, and where that changes how its end is
// drawn, or a face it measures, the wall or the dimension is listed. `pictures` are the
// pictures that go in the package, by their ids.
export function forward (lv: LoadView, include: (list: string, el: JsonObject) => boolean = () => true, options: { bestEffort?: boolean, pictures?: ReadonlyMap<string, Picture> } = {}): Forward {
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

  // Lines of no length, and lines of a type SimpleDraw does not know, and the points only
  // they use, are kept whole with their doors and windows.
  const zeroLength = new Set<string>()
  const unknownType = new Set<string>()
  const usedElsewhere = new Set<string>()
  for (const l of arr(view, 'lines')) {
    const known = isWallLine(l) || isPlainLine(l)
    if (!known && include('lines', l)) unknownType.add(l.id as string)
    else if (known && lineIsZeroLength(l, points) && include('lines', l)) zeroLength.add(l.id as string)
    else for (const k of ['start', 'end']) if (typeof l[k] === 'string') usedElsewhere.add(l[k] as string)
  }
  const keptWhole = (id: Json | undefined): boolean => typeof id === 'string' && (zeroLength.has(id) || unknownType.has(id))
  // So are curves of no length.
  const pointCurves = new Map<string, readonly string[]>()
  for (const r of lv.repairs) if (r.what === KNOT_REPAIR) count(LOST_KNOTS.key, r.id)
  for (const c of arr(view, 'curves')) {
    const knots = knotsAt(c, id => coordsOf(points.get(id)))
    if (knots !== undefined && isPointCurve(knots) && include('curves', c)) pointCurves.set(c.id as string, knots.ids)
    else for (const k of Array.isArray(c.points) ? c.points : []) if (typeof k === 'string') usedElsewhere.add(k)
  }
  const inPointCurves = new Set([...pointCurves.values()].flat())
  // A colour that is not text stops the app's render pass at any line, of whatever type
  // or length, and at any curve, converted or held whole: whichever the export converts,
  // the drawing it comes from is the one SimpleDraw draws.
  for (const list of ['lines', 'curves']) {
    for (const el of arr(view, list)) if (colourStopsDrawing(el)) count('line colours', el.id as string)
  }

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
  }
  // The dimensions of the walls converted: one per track that shows its length.
  // Each carries its track's length fields, which its wall then does not.
  const joined = joinedWalls(converted.filter(c => c.list === 'walls').map(c => c.core))
  // Under best effort: the ends of converted walls joined to a wall that does not
  // convert, where SimpleDraw's outline as the converter models it (`joins.body`, `apart`)
  // and OFP's differ.
  const moved = options.bestEffort === true ? endsMovedAtHeld(converted, converting, joins, joined) : new Map<string, { outline: boolean, faces: Set<string> }>()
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
      const own = joins.connections.get(id) ?? []
      if (own.some(x => x.at === e && x.toEnd === undefined) || joins.unlike.has(`${id}:${e}`)) return true
      const corners = [
        ...own.filter(x => x.at === e && x.toEnd !== undefined).map(x => pointIdOf(x.to, x.toEnd!)),
        ...(cornersOnto.get(`${id}:${e}`) ?? []).map(x => pointIdOf(x.other, x.at))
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
      const edge = (d.core.of as JsonObject).edge as Edge
      const body = joins.body(id, { apart: true })
      const evidence = body !== undefined && measuredLength(edge, body) <= mctx.minDisplay
      converted.push({ list: 'dimensions', core: d.core, sdIds: [], evidence, carries: tokens => tokens[0] === id && tokens.length > 1 && mine.has(tokens[1]) })
      if (moved.get(id)?.faces.has(edge) === true) count(BEST_EFFORT_JOIN_DIMENSION.key, d.core.id as string)
      else if (d.listed) count('dimensions', d.core.id as string)
    }
  }

  // Plain lines, joined into chains, each a shape; and the dimensions of their tracks,
  // whose length fields go with them as a wall's do.
  const plain = new Set<string>()
  const metEnds = new Set(joins.met.map(m => `${m.line.id}:${m.end}`))
  const chains = lineChains(joins.table, linesById, l => include('lines', linesById.get(l.id)!))
  for (const chain of chains.chains) {
    const names = [...chain.members.map(m => m.line.id), ...chain.pointIds]
    const crowded = chain.closed ? [] : [...new Set(chain.members.flatMap(m => (['start', 'end'] as const).filter(e => joins.table.crowded(m.line, e)).map(e => m.line.pointId[e])))]
    const shape: Converted = { list: 'shapes', core: chain.core, sdIds: names, names, ...(crowded.length > 0 ? { crowded } : {}) }
    converted.push(shape)
    const onDimensions = new Map<string, Set<string>>()
    for (const { line } of chain.members) {
      const { id } = line
      const l = linesById.get(id)!
      plain.add(id)
      for (const k of strokeListed(l)) count(k, id)
      if (view.mode === 'floorplan' && (line.left > 0 || line.right > 0)) count('thick lines in 3D', id)
      if (joins.corners.has(id) || chains.corners.has(id)) count('wall corners', id)
      const unsure = (['start', 'end'] as const).some(e => metEnds.has(`${id}:${e}`) || chains.notched.has(`${id}:${e}`) || isFormlessJoin(joins.table.partner(line, e)?.line))
      for (const d of forwardLineDimensions(l, joins.body(id)!, mctx, unsure)) {
        if (d.listed || !d.written) count('dimensions', d.core.id as string)
        if (!d.written) continue
        const mine = new Set(trackLengthKeys(d.track))
        onDimensions.set(id, new Set([...(onDimensions.get(id) ?? []), ...mine]))
        converted.push({ list: 'dimensions', core: d.core, sdIds: [], measures: id, carries: tokens => tokens[0] === id && tokens.length > 1 && mine.has(tokens[1]) })
      }
    }
    if (onDimensions.size > 0) shape.carries = tokens => !(tokens.length > 1 && onDimensions.get(tokens[0])?.has(tokens[1]) === true)
  }

  for (const curve of arr(view, 'curves')) {
    const id = curve.id as string
    const knots = knotsAt(curve, p => coordsOf(points.get(p)))
    if (knots === undefined || pointCurves.has(id) || !include('curves', curve)) continue
    converted.push({ list: 'shapes', core: forwardCurve(curve, knots), sdIds: [id, ...knots.ids], names: knots.ids })
    for (const k of strokeListed(curve)) count(k, id)
    if (widthsDiffer(curve)) count('centred curves', id)
  }

  // Doors and windows on the walls converted. One whose values OFP cannot hold (a
  // width of 0 or less, a negative position, a height of 0 or less, a negative
  // sill) has no core form: it is kept whole.
  const ctx = openingContext(view)
  const noForm = new Set<string>()
  for (const li of arr(view, 'lineItems')) {
    const id = li.id as string
    const line = typeof li.line === 'string' ? wallsConverted.get(li.line) : undefined
    if (line === undefined || !isOpening(li) || !include('lineItems', li)) continue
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
  // an element it needs is not: the item it moves with, or the item whose sizes fill
  // its tokens. A text that shows a figure nobody has said how SimpleDraw works out is
  // listed as other detail.
  const noSize = new Set<string>()
  const needs = new Map<string, string>()
  const tctx = tokenContext(view)
  const itemKinds = new Map(simpledrawKinds(view).filter(k => k.list === 'items').map(k => [k.index, k.kinds]))
  const withCore = new Map<string, JsonObject>()
  const shapes = new Map<string, ShapeForm>()
  arr(view, 'items').forEach((it, i) => {
    const kinds = itemKinds.get(i) ?? []
    if (!include('items', it) || !itemHasCoreForm(it)) return
    if (kinds.includes('image') && imageHasCoreForm(it)) withCore.set(it.id as string, it)
    if (['item', 'electrical', 'compass', 'scale-bar'].some(k => kinds.includes(k))) withCore.set(it.id as string, it)
    const shape = kinds.includes('shape') ? forwardShape(it) : undefined
    if (shape === undefined) return
    shapes.set(it.id as string, shape)
    withCore.set(it.id as string, it)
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
    const item = target !== undefined ? withCore.get(target.id as string) : undefined
    const shape = item !== undefined ? shapes.get(item.id as string) : undefined
    const attach = coreAttachment(t, item, shape !== undefined ? centreOff(item!, shape.core) : undefined)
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
    if (!['item', 'electrical'].some(k => (itemKinds.get(i) ?? []).includes(k)) || !include('items', it)) return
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
  // Read back, SimpleDraw's own slab on one of those is no news.
  for (const c of converted) if (c.list === 'items' && noWorktop.has(c.core.id as string)) c.evidence = true

  // Shapes, each with its grid's lines or its arc's fill after it. One OFP cannot hold is
  // kept whole.
  arr(view, 'items').forEach((it, i) => {
    if (!(itemKinds.get(i) ?? []).includes('shape') || !include('items', it)) return
    const id = it.id as string
    const form = shapes.get(id)
    if (form === undefined) {
      noItemForm.add(id)
      if (drawnDifferently(it)) count('items', id)
      return
    }
    const siblings = form.siblings.map(s => s.core.id as string)
    // Read back, a corner this sharp is listed on a shape another tool wrote, not on SimpleDraw's own.
    const sharp = form.core.kind === 'polygon' && sharpOutline(form.core.outer, form.core.style)
    converted.push({ list: 'shapes', core: form.core, sdIds: [id], ...(siblings.length > 0 ? { siblings } : {}), ...(sharp ? { evidence: true } : {}) })
    form.siblings.forEach((s, k) => converted.push({ list: 'shapes', core: s.core, sdIds: [], part: { place: s.behind ? -1 : k + 1, of: id } }))
    for (const k of form.listed) count(k, id)
    if (form.undeclared) count(CATCH_ALL, id)
  })

  // Compasses and scale bars. A compass's own label and proportions, and a scale bar's look,
  // have no place in core; nor has a compass that points another way than the first.
  const turned = compassesDisagree(view)
  arr(view, 'items').forEach((it, i) => {
    const kinds = itemKinds.get(i) ?? []
    const compass = kinds.includes('compass')
    if ((!compass && !kinds.includes('scale-bar')) || !include('items', it)) return
    const id = it.id as string
    if (!itemHasCoreForm(it)) {
      noItemForm.add(id)
      if (drawnDifferently(it)) count('items', id)
      return
    }
    converted.push(compass ? { list: 'compasses', core: forwardCompass(it), sdIds: [id] } : { list: 'scaleBars', core: forwardScaleBar(it, view.units), sdIds: [id] })
    if (!compass) count('scale bars', id)
    else if (hasOwnLabel(it) || hasOwnProportion(it)) count('compass details', id)
    if (compass && turned) count('compass directions', id)
  })

  // Images. One that names no picture is drawn as an empty frame, and one with no size not
  // at all: each is kept whole.
  arr(view, 'items').forEach((it, i) => {
    if (!(itemKinds.get(i) ?? []).includes('image') || !include('items', it)) return
    const id = it.id as string
    if (!imageHasCoreForm(it)) {
      noItemForm.add(id)
      if (imageIdOf(it) === undefined) count('image placeholders', id)
      if (drawnDifferently(it)) count('items', id)
      return
    }
    const picture = options.pictures?.get(imageIdOf(it)!)
    const core = forwardImage(it, picture)
    converted.push({ list: 'images', core, sdIds: [id], ...(picture !== undefined ? { picture, evidence: true } : {}) })
    if (picture === undefined) count('linked images', id)
    if (isFaded(it)) count('faded images', id)
    if (isCropped(it)) count('cropped images', id)
  })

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

  // Figures OFP has no form for: intervals a line shows, and an item's own sizes and gaps.
  const convertedIds = new Set(converted.flatMap(c => c.sdIds))
  const targets = gapTargets(view)
  for (const l of arr(view, 'lines')) if (convertedIds.has(l.id as string) && lineTracks(l).intervals) count('measurement figures', l.id as string)
  for (const it of arr(view, 'items')) if (convertedIds.has(it.id as string) && itemFiguresShown(it, targets)) count('measurement figures', it.id as string)

  const { split, through } = stack(converted, view)
  for (const id of split) count('drawing order', id)
  for (const [behind, front] of through) {
    count('outlines over fills', behind)
    // Read back, the file as written draws both as SimpleDraw does.
    for (const c of converted) if (c.list === 'shapes' && (c.core.id === behind || c.core.id === front)) c.evidence = true
  }

  // Held whole: points no line or curve uses, lines and curves of no length, lines of an
  // unknown type, the points only they use, the doors and windows on them and on plain
  // lines (an OFP opening is in a wall), doors and windows with no core form, line items of
  // an unknown type, texts of no size, and items with no core form; as the file holds them.
  // So are legacy ellipses, which the app stores and does not draw.
  const onPlain = new Set(arr(view, 'lineItems').filter(li => typeof li.line === 'string' && plain.has(li.line) && include('lineItems', li)).map(li => li.id as string))
  const freeIds = new Set(freePoints(lv.target).map(p => p.id))
  const held: JsonObject[] = []
  for (const list of ELEMENT_ARRAYS) {
    for (const el of arr(lv.target, list)) {
      const id = el.id as string
      const keep = (list === 'points' && ((freeIds.has(id) && include('points', el)) || (!usedElsewhere.has(id) && include('points', el) && inPointCurves.has(id)) || (!usedElsewhere.has(id) && arr(view, 'lines').some(l => keptWhole(l.id) && (l.start === id || l.end === id))))) ||
        (list === 'lines' && keptWhole(id)) ||
        (list === 'curves' && pointCurves.has(id)) ||
        (list === 'lineItems' && (keptWhole(el.line) || onPlain.has(id) || noForm.has(id) || (!isOpening(el) && include('lineItems', el)))) ||
        (list === 'texts' && noSize.has(id)) ||
        (list === 'ellipses' && include('ellipses', el)) ||
        (list === 'items' && noItemForm.has(id))
      if (!keep) continue
      held.push(el)
      if (list === 'lines' && unknownType.has(id)) count(CATCH_ALL, id)
      if (list === 'lineItems') count(!isOpening(el) ? CATCH_ALL : atNegativePosition(el) ? LOST_UNDRAWN.key : 'openings', id)
    }
  }
  return { converted, held, listed, noWorktop, needs }
}

// The converted walls joined to a wall that does not convert (a corner or a T,
// stated on either wall) at an end where SimpleDraw's outline of the whole file as
// the converter models it (`joins.body`, `apart`) and OFP's of the walls converted differ by
// more than LENGTH_EPSILON:
// by wall id, whether the outline's corners there differ, and which faces ('left',
// 'right') a dimension measures to a different end. The centre line never moves.
function endsMovedAtHeld (converted: readonly Converted[], converting: ReadonlySet<string>, joins: ReturnType<typeof wallJoins>, joined: ReturnType<typeof joinedWalls>): Map<string, { outline: boolean, faces: Set<string> }> {
  const out = new Map<string, { outline: boolean, faces: Set<string> }>()
  const heldAt = new Set<string>()
  for (const [id, list] of joins.connections) {
    for (const c of list) {
      if (converting.has(id) && !converting.has(c.to)) heldAt.add(`${id}:${c.at}`)
      if (!converting.has(id) && converting.has(c.to) && c.toEnd !== undefined) heldAt.add(`${c.to}:${c.toEnd}`)
    }
  }
  const differs = (a: Vec, b: Vec): boolean => distance(a, b) > LENGTH_EPSILON
  for (const c of converted) {
    if (c.list !== 'walls') continue
    const id = c.core.id as string
    const sd = joins.body(id, { apart: true })
    const ofp = joined.get(id)
    if (sd === undefined || ofp === undefined) continue
    let outline = false
    const faces = new Set<string>()
    // The body's corners run start left, end left, end right, start right.
    for (const [e, i, left, right] of [['start', 0, 0, 3], ['end', 1, 1, 2]] as const) {
      if (!heldAt.has(`${id}:${e}`)) continue
      if (differs(sd.corners[left], ofp.body[left]) || differs(sd.corners[right], ofp.body[right])) outline = true
      if (differs(sd.corners[left], ofp.left[i])) faces.add('left')
      if (differs(sd.corners[right], ofp.right[i])) faces.add('right')
    }
    if (outline || faces.size > 0) out.set(id, { outline, faces })
  }
  return out
}

// Writes the drawing order SimpleDraw draws, as `stacking`, on every element of a
// group of overlapping elements whose two orders disagree. Returns the ids of the
// elements OFP still draws in another order with that written: a staircase whose
// parts SimpleDraw draws on both sides of an element, and that element (`split`); and the
// pairs of shapes where the outline of the one behind, named first, shows through the fill
// of the one in front.
function stack (converted: Converted[], view: JsonObject): { split: string[], through: [string, string][] } {
  const places = placesOf(view)
  const sources: DrawnSource[] = []
  converted.forEach((c, index) => {
    if (!['walls', 'openings', 'items', 'stairs', 'labels', 'shapes', 'images', 'compasses', 'scaleBars'].includes(c.list)) return
    const sd = c.sdIds.filter(id => places.has(id)).map(id => places.get(id)!)
    // A grid's line or an arc's fill has its shape's place, and a chain of lines that of
    // whichever of its members comes first.
    const own = c.part !== undefined ? places.get(c.part.of) : c.list === 'shapes' ? sd.filter(p => p.el.type !== 'point').reduce((a, b) => (b.place < a.place ? b : a)) : places.get(c.core.id as string) ?? sd[0]
    if (own === undefined) return
    const parts = c.list === 'stairs' ? sd.filter(p => p.el.type === 'item') : [own]
    sources.push({ list: c.list, index, core: c.core, sd: parts.map(p => p.el), place: own.place, places: parts.map(p => p.place), ...(c.part !== undefined ? { part: c.part.place } : {}) })
  })
  const drawn = drawnOf(sources, converted.filter(c => c.list === 'walls').map(c => c.core))
  const pairs = overlappingPairs(drawn)
  for (const [i, st] of corrections(drawn, pairs)) converted[drawn[i].index].core.stacking = st
  const shapeOf = (i: number): string => converted[drawn[i].index].part?.of ?? drawn[i].core.id as string
  const through = outlinesOverFills(drawn, pairs).map(([behind, front]): [string, string] => [shapeOf(behind), shapeOf(front)])
  return { split: disagreeing(drawn, pairs).map(i => drawn[i].core.id as string), through }
}
