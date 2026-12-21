// Random drawings of walls, plain lines, curves and doors that share points, from a
// seed, so that a failure is the same every time; and more with shapes, grids, compasses,
// scale bars, electrical symbols, images, furniture, stairs and texts among them. No arrangement
// may refuse a drawing. Each must convert to valid OFP and come back exactly, with nothing
// noted but the pairs its report lists as drawn in another order; and what comes back, exported again, gives the same file, but for the order of
// the keys in its extensions.

import { check, fail, type Case } from '../lib/case.ts'
import { importing, notesProblems } from '../lib/convert.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import type { Json, JsonObject } from '../../src/util/json.ts'

const DRAWINGS = 400
const MIXED = 200

// A small generator of numbers from 0 up to 1 (mulberry32).
function numbers (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Few points on a coarse grid, so that lines share them, lie over one another and close
// into loops, and few styles, so that many lines join. Every key is one the app writes.
export function drawing (seed: number, withItems = false): JsonObject {
  const next = numbers(seed)
  const below = (n: number): number => Math.floor(next() * n)
  const pick = <T>(xs: readonly T[]): T => xs[below(xs.length)]
  const some = (chance: number, v: JsonObject): JsonObject => (next() < chance ? v : {})
  const id = (prefix: string, k: number): string => `${prefix}-Random${String(k).padStart(4, '0')}`
  const fine = next() < 0.3
  const place = (): number => below(9) - 4 + (fine ? Math.round(next() * 1e6) / 1e6 : 0)
  const points = Array.from({ length: 4 + below(6) }, (_, k): JsonObject => ({ id: id('p', k), type: 'point', x: place(), y: place(), draft: false }))
  const widths = [{}, { outsideWidth: 0.1, insideWidth: 0.1 }, { outsideWidth: 0.3 }, { outsideWidth: 0.3, insideWidth: 0.01 }, { outsideWidth: 0.01, insideWidth: 0.3 }]
  const usual = pick(widths)
  const colours = [{}, {}, { color: '#ff0000' }]
  const lines: JsonObject[] = []
  // In some drawings, one loop all of one style, alone or with one other line at a corner:
  // else few would close, or be kept open.
  const tidy = next() < 0.4
  // A loop or a run first, in most drawings, each line either way round.
  const run = tidy || next() < 0.8 ? points.slice(0, 3 + below(points.length - 2)) : []
  const pairs = run.map((p, k): [JsonObject, JsonObject] => [p, run[(k + 1) % run.length]])
  if (!tidy && next() < 0.3) pairs.pop()
  for (let k = tidy ? 0 : 1 + below(5); k > 0; k--) pairs.push([pick(points), pick(points)])
  if (tidy && next() < 0.6) pairs.push([pick(run), pick(points)])
  for (const [a, b] of pairs) {
    const [start, end] = next() < 0.7 ? [a, b] : [b, a]
    if (tidy && lines.length < run.length) {
      lines.push({ id: id('l', lines.length), type: 'line', start: start.id, end: end.id, draft: false, lineType: 'line', displayLayer: 'front', ...usual } as JsonObject)
      continue
    }
    const wall = next() < 0.2
    lines.push({
      id: id('l', lines.length), type: 'line', start: start.id, end: end.id, draft: false,
      ...(wall ? { lineType: 'internalWall' } : { lineType: 'line', displayLayer: next() < 0.9 ? 'front' : 'back' }),
      ...(next() < 0.8 ? usual : pick(widths)),
      ...pick(colours),
      ...some(0.08, { startEnding: pick(['stub', 'closedArrow', 'none']) }),
      ...some(0.08, { endEnding: 'closedArrow' }),
      ...some(0.1, { strokeStyle: 'dashed', dashScale: pick([3, 5]) }),
      ...some(0.2, { showPrimaryLength: 'always' }),
      ...some(0.1, { showSecondaryLength: 'always', secondaryLengthOffset: 0.4 })
    } as JsonObject)
  }
  const lineItems = lines.filter(() => next() < 0.15).map((l, k): JsonObject => ({
    id: `li-Random${String(k).padStart(4, '0')}`, type: 'lineItem', itemType: pick(['door', 'window']), line: l.id, position: 0.5 + below(3), anchorPoint: pick([l.start, l.end]) as Json, width: 0.8, draft: false, itemAttributes: { width: 0.8 }
  }))
  const curves = Array.from({ length: below(3) }, (_, k): JsonObject => {
    const knots = Array.from({ length: 2 + below(4) }, () => pick(points).id as string)
    return { id: id('c', k), type: 'curve', points: next() < 0.3 ? [...knots, knots[0]] : knots, draft: false, ...pick(widths), displayLayer: 'front', ...some(0.3, { smoothing: pick([0, 1]) }) } as JsonObject
  })
  const { items, texts } = withItems ? itemsAndTexts(seed, place, points) : { items: [], texts: [] }
  if (withItems) measuredAndUnknown(seed, points, lines, lineItems, items)
  return {
    name: `Random ${seed}`, description: '', width: 40, height: 40, units: 'm', mode: 'floorplan', formatVersion: 4,
    data: { points, lines, ...(lineItems.length > 0 ? { lineItems } : {}), ...(curves.length > 0 ? { curves } : {}), ...(items.length > 0 ? { items } : {}), ...(texts.length > 0 ? { texts } : {}) }
  }
}

// Items of every kind that converts, and texts, some attached to an item or showing its
// size, laid over the lines: some at the very points lines share. From numbers of their
// own, so that a drawing has the same lines with them or without.
function itemsAndTexts (seed: number, place: () => number, points: readonly JsonObject[]): { items: JsonObject[], texts: JsonObject[] } {
  const next = numbers(seed + 1_000_003)
  const below = (n: number): number => Math.floor(next() * n)
  const pick = <T>(xs: readonly T[]): T => xs[below(xs.length)]
  const id = (prefix: string, k: number): string => `${prefix}-Random${String(k).padStart(4, '0')}`
  const at = (): JsonObject => (next() < 0.3 ? { x: pick(points).x, y: pick(points).y } : { x: place(), y: place() })
  const outline = (): JsonObject => ({ lineWidth: pick([0.01, 0.03, 0.1]), strokeColor: pick(['#000000', '#ff0000']), strokeStyle: pick(['solid', 'solid', 'dashed']), dashScale: 3, fillColor: pick(['#888888', '#99ccff']), fillOpacity: pick([0, 0.5, 1]) })
  const kinds: (() => JsonObject)[] = [
    () => ({ itemType: 'oblong', width: pick([0.5, 1, 3]), length: pick([1, 2]), itemAttributes: { ...outline(), cornerRadius: pick([0, 0, 0.2]) } }),
    () => ({ itemType: 'ellipse', width: pick([1, 2]), length: pick([1, 1.5]), itemAttributes: { ...outline(), angleStart: 0, angleEnd: pick([360, 360, 90, 200]), outlinePosition: pick(['inside', 'centered', 'outside']) } }),
    () => ({ itemType: 'trapezoid', width: 1, length: 0.433, itemAttributes: { ...outline(), form: 'trapezoid', topWidth: pick([0, 0.5]), topOffset: pick([0, 0.2]), symmetric: false } }),
    () => ({ itemType: 'grid', width: 2, length: 1.5, itemAttributes: { ...outline(), columns: 1 + below(4), rows: 1 + below(3), ...(next() < 0.3 ? { differentInnerLines: true, innerLineWidth: 0.02, innerStrokeColor: '#ff0000', innerStrokeStyle: 'dashed', innerDashScale: 5 } : { differentInnerLines: false }) } }),
    () => ({ itemType: 'compassRose', width: pick([0.5, 0.5, 0.8]), length: 1, itemAttributes: next() < 0.2 ? { northLabel: 'North' } : {} }),
    () => ({ itemType: 'scale', width: pick([1, 2, 2.5]), length: 0.1, itemAttributes: next() < 0.3 ? { scaleSize: 1.5 } : {} }),
    () => ({ itemType: pick(['electricalOutletDuplex', 'electricalSwitch', 'electricalAlarmCo', 'electricalLightCeiling']), width: 0.177, length: 0.24, itemAttributes: next() < 0.5 ? { text: 'a' } : {} }),
    () => ({ itemType: pick(['bed', 'sideTable', 'bath']), width: 0.8, length: 1.8, itemAttributes: {} }),
    () => ({ itemType: 'kitchenCabinet', width: 0.6, length: 0.6, itemAttributes: {} }),
    () => ({ itemType: 'image', width: 3, length: 2.25, itemAttributes: { imageId: pick(['3aa3d408-37a7-48a0-8316-ff98478dd06d', '529bf518-907a-433e-80b5-3fd88cd43ca1']), aspectRatio: pick([1, 1.3333333333333333]), ...(next() < 0.3 ? { background: true, opacity: 0.5 } : { fit: pick(['contain', 'cover']) }) } }),
    () => ({ itemType: 'staircase', width: 1, length: 3, itemAttributes: { height: 2.4, treads: 12 } })
  ]
  const items = Array.from({ length: next() < 0.2 ? 0 : 1 + below(6) }, (_, k): JsonObject => ({
    id: id('i', k), type: 'item', ...at(), angle: pick([0, 0, 0, Math.PI / 2, 0.3, -0.785398]), draft: false, ...pick(kinds)(), ...(next() < 0.1 ? { name: 'Named' } : {})
  }))
  const texts = Array.from({ length: below(3) }, (_, k): JsonObject => {
    const text: JsonObject = { id: id('t', k), type: 'text', ...at(), draft: false, content: 'A text', fontSize: pick([0.1, 0.3]), angle: 0, color: '#000000' }
    if (items.length === 0 || next() < 0.4) return text
    const target = pick(items).id as string
    return { ...text, attachment: { target, kind: 'centerOffset', params: { x: 0.2, y: -0.1 }, deps: [target] }, ...(next() < 0.4 ? { reference: target, content: '{w} x {l}' } : {}) }
  })
  return { items, texts }
}

// Figures OFP has no form for, and kinds SimpleDraw does not know, from numbers of their
// own: intervals and the older fields on lines; items' own sizes and gaps, to a line, an
// item or nothing; a line of an unknown type, from a point of its own, to one of its own or
// to one other lines share, and a line item of an unknown type.
function measuredAndUnknown (seed: number, points: JsonObject[], lines: JsonObject[], lineItems: JsonObject[], items: JsonObject[]): void {
  const next = numbers(seed + 2_000_003)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
  for (const l of lines) {
    if (next() < 0.1) l.showPrimaryIntervals = 'always'
    else if (next() < 0.1) l.showSecondaryMeasurement = pick(['length', 'intervals', 'length + intervals', 'never'])
  }
  if (next() < 0.3) {
    points.push({ id: 'p-RandomFence1', type: 'point', x: Math.floor(next() * 9) - 4, y: Math.floor(next() * 9) - 4.5, draft: false })
    const end = next() < 0.5 && points.length > 1 ? pick(points.slice(0, -1)) : { id: 'p-RandomFence2', type: 'point', x: 4.5, y: 4.5, draft: false }
    if (end.id === 'p-RandomFence2') points.push(end)
    lines.push({ id: 'l-RandomFence', type: 'line', start: 'p-RandomFence1', end: end.id as string, draft: false, lineType: 'fence', outsideWidth: 0.05 })
  }
  for (const it of items) {
    if (next() >= 0.25) continue
    const to = pick([...lines.map(l => l.id as string), ...items.map(i => i.id as string), 'l-Gone000001'])
    it.measurements = pick<JsonObject>([{ length: 'always' }, { width: 'contextual' }, { gaps: { [to]: { visibility: pick(['always', 'contextual']) } } }])
  }
  if (lines.length > 0 && next() < 0.1) lineItems.push({ id: 'li-RandomHatch', type: 'lineItem', itemType: 'hatch', line: pick(lines).id as string, position: 0.5, width: 0.4, draft: false, itemAttributes: {} })
}

export default function suite (): Case[] {
  const tried = (id: string, first: number, count: number, withItems: boolean): Case => (
    {
      id,
      run (c) {
        const problems: string[] = []
        const seen = { walls: 0, polygon: 0, polyline: 0, curve: 0, openings: 0, dimensions: 0, kept: 0, shared: 0 }
        const seenItems = { ellipse: 0, items: 0, symbols: 0, compasses: 0, scaleBars: 0, images: 0, worktops: 0, stairs: 0, labels: 0, attached: 0, figures: 0, unknownKinds: 0 }
        for (let seed = first; seed < first + count; seed++) {
          const file = drawing(seed, withItems)
          try {
            const r = toOfp(file)
            const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
            if (!isClean(issues)) fail(`not valid OFP: ${JSON.stringify(issues).slice(0, 200)}`)
            const back = importing(r.bytes, 'read back')
            const target = loadSimpleDraw(file).target
            if (canonicalJson(back.simpledraw) !== canonicalJson(target)) fail(`differs at ${JSON.stringify(firstDifference(back.simpledraw, target))}`)
            // What the export lists as drawn in another order, the import reports too.
            const order = r.report.sections[1].lines.filter((_, k) => r.report.sections[1].keys![k] === 'drawing order').flatMap(l => [...(l.ids ?? [])])
            const noted = notesProblems(back.notes, { order })
            if (noted.length > 0) fail(noted.join('; ').slice(0, 200))
            if (seed % 10 === 0 && canonicalJson(toOfp(back.simpledraw).ofp) !== canonicalJson(r.ofp)) fail('exported again, it gives another file')
            const shapes = (r.ofp.shapes ?? []) as JsonObject[]
            seen.walls += ((r.ofp.walls ?? []) as Json[]).length
            for (const s of shapes) {
              if (s.kind === 'ellipse') seenItems.ellipse++
              else seen[s.kind as 'polygon' | 'polyline' | 'curve']++
              const ids = ((s.extensions as JsonObject | undefined)?.simpledraw as JsonObject | undefined)?.ids as string[] | undefined ?? []
              if (s.kind === 'polyline' && new Set(ids).size < ids.length) seen.shared++
            }
            for (const k of ['items', 'images', 'compasses', 'scaleBars', 'worktops', 'stairs', 'labels'] as const) seenItems[k] += ((r.ofp[k] ?? []) as Json[]).length
            seenItems.symbols += ((r.ofp.items ?? []) as JsonObject[]).filter(i => String(i.catalogId).startsWith('electrical')).length
            seenItems.attached += ((r.ofp.labels ?? []) as JsonObject[]).filter(l => l.attachment !== undefined).length
            for (const l of r.report.sections[1].lines) {
              const key = r.report.sections[1].keys![r.report.sections[1].lines.indexOf(l)]
              if (key === 'measurement figures') seenItems.figures += (l.ids ?? []).length
            }
            seenItems.unknownKinds += ((file.data as JsonObject).lines as JsonObject[]).filter(l => l.lineType === 'fence').length + (((file.data as JsonObject).lineItems ?? []) as JsonObject[]).filter(li => li.itemType === 'hatch').length
            seen.openings += ((r.ofp.openings ?? []) as Json[]).length
            seen.dimensions += ((r.ofp.dimensions ?? []) as Json[]).length
            seen.kept += (((r.ofp.extensions as JsonObject | undefined)?.simpledraw as JsonObject | undefined)?.elements as Json[] | undefined ?? []).length
          } catch (e) {
            problems.push(`drawing ${seed}: ${(e as Error).message.slice(0, 300)}`)
          }
          c.count(1)
        }
        if (problems.length > 0) fail(`${problems.length} of ${count}: ${problems.slice(0, 5).join(' | ')}`)
        // It means something only if it met each of these many times: a loop something
        // else keeps open (`shared`) among them.
        for (const [what, n] of Object.entries(withItems ? { ...seen, ...seenItems } : seen)) check(n >= 10, `only ${n} of ${what} in ${count} drawings`)
      }
    }
  )
  return [tried('lines/random-drawings', 1, DRAWINGS, false), tried('lines/random-drawings-mixed', 1001, MIXED, true)]
}
