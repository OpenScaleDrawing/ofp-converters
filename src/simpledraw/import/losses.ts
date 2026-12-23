// What another tool's element loses on import, or holds in another form, that its
// rebuild leaves out without a word: each is a report line, so nothing is lost
// silently. One function per OFP list, each reading the repaired element; a key
// is a line of the report's table.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { heightNotDrawn, mirrors, sdTypeOf, UNIT_MIN_HEIGHT, UNIT_TYPES, unitHeightBack } from '../sections/items.ts'
import { divisionsOf } from '../sections/annotations.ts'
import { electricalSymbol } from '../sections/electrical.ts'
import { unitsFrom } from '../sections/envelope.ts'
import { drawnElsewhere } from '../sections/curves.ts'
import { wallHeight } from './repair.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

// SimpleDraw's walls are this tall.
const SIMPLEDRAW_WALL_HEIGHT = 2.4

// Types that read no height at all: the hob and the hood stand at their `base`.
const NO_HEIGHT: ReadonlySet<string> = new Set(['stovetop', 'extractorHood'])

// The report keys for what every element may carry and SimpleDraw keeps nowhere. A
// value written out at OFP's default says nothing a reader would lose.
function common (el: JsonObject): string[] {
  const out: string[] = []
  if (Array.isArray(el.tags) && el.tags.length > 0) out.push('tags')
  if (isNumber(el.confidence) && el.confidence !== 0) out.push('confidence')
  if (el.inheritTags === false) out.push('inherit-tags')
  if (isJsonObject(el.extensions) && Object.keys(el.extensions).some(ns => ns !== 'simpledraw')) out.push('other-extensions')
  return out
}

// A name, or a style beyond the properties a kind's rebuild keeps (`kept`), on a
// kind whose rebuild keeps neither. A style says something only in the properties
// OFP defines for it, and a solid dash is its default.
const named = (el: JsonObject): string[] => (typeof el.name === 'string' ? ['element-name'] : [])
const styled = (el: JsonObject, kept: readonly string[] = []): string[] => {
  const st = isJsonObject(el.style) ? el.style : {}
  const says = ['stroke', 'fill', 'width'].some(p => !kept.includes(p) && Object.hasOwn(st, p)) || (!kept.includes('dash') && Object.hasOwn(st, 'dash') && st.dash !== 'solid')
  return says ? ['element-style'] : []
}

function wall (el: JsonObject, doc: JsonObject): string[] {
  const out: string[] = []
  if (Math.abs(wallHeight(el, doc) - SIMPLEDRAW_WALL_HEIGHT) > 0.00005) out.push('wall-height')
  if (['material', 'leftFinish', 'rightFinish'].some(p => Object.hasOwn(el, p))) out.push('wall-material')
  if (el.construction === 'open') out.push('wall-open')
  // SimpleDraw keeps a wall's stroke, as its colour.
  out.push(...styled(el, ['stroke']))
  return out
}

function opening (el: JsonObject): string[] {
  const out: string[] = []
  const door = el.kind === 'door' || el.kind === 'gate'
  if (door && isNumber(el.sillHeight) && el.sillHeight > 0) out.push('door-sill')
  if ((isJsonObject(el.finish) && Object.hasOwn(el.finish, 'material')) || Object.hasOwn(el, 'revealFinish') || el.leafConstruction === 'open') out.push('opening-material')
  if (el.kind === 'window' && typeof el.operation === 'string' && el.operation !== 'fixed') out.push('window-operation')
  out.push(...named(el), ...styled(el))
  return out
}

function item (el: JsonObject): string[] {
  const out: string[] = []
  const t = sdTypeOf(el)?.itemType
  if (el.mirror === true && (t === undefined || !mirrors(t))) out.push('item-mirror')
  // A symbol has no 3D: a height, an elevation off the floor or a finish says what it cannot keep.
  if (t !== undefined && electricalSymbol(t) !== undefined) {
    const raised = isNumber(el.height) || (isNumber(el.elevation) && el.elevation !== 0) || el.finish !== undefined
    return [...out, ...(raised ? ['symbol-3d-dropped'] : []), ...styled(el)]
  }
  if (t !== undefined && isNumber(el.height) && NO_HEIGHT.has(t)) out.push('item-height-dropped')
  else if (t !== undefined && isNumber(el.height) && heightNotDrawn(t, el.height)) out.push('item-fixed-height')
  if (t !== undefined && UNIT_TYPES.has(t)) {
    // A kitchen unit stands on the floor whatever its elevation, and is drawn at
    // least UNIT_MIN_HEIGHT of its type tall, its worktop included.
    if (isNumber(el.elevation) && el.elevation !== 0) out.push('unit-on-floor')
    if (isNumber(el.height) && unitHeightBack(el.height) < UNIT_MIN_HEIGHT[t] - 0.00005) out.push(t === 'kitchenSink' ? 'sink-raised' : 'unit-raised')
  }
  if (isJsonObject(el.finish) && Object.hasOwn(el.finish, 'material')) out.push('opening-material')
  out.push(...styled(el))
  return out
}

// A staircase's structure finish, and its treads' material: SimpleDraw keeps only
// the treads' colour. Its name is kept, on its first part.
function stair (el: JsonObject): string[] {
  const out = el.finish !== undefined || (isJsonObject(el.treadFinish) && Object.hasOwn(el.treadFinish, 'material')) ? ['stair-finish'] : []
  return [...out, ...styled(el)]
}

// A polygon written as lines keeps its outline only, one written as a shape its fill too,
// and a curve its points. A fill on any other outline draws nothing in OFP.
function shape (el: JsonObject, asShape: boolean): string[] {
  if (el.kind === 'curve') return [...(drawnElsewhere(el) ? ['curve-handles'] : []), ...(el.closed === true && isJsonObject(el.style) && Object.hasOwn(el.style, 'fill') ? ['curve-fill'] : [])]
  if (el.kind !== 'polygon') return []
  const out = !asShape && isJsonObject(el.style) && Object.hasOwn(el.style, 'fill') ? ['shape-fill'] : []
  if (asShape && sharpOutline(el.outer, el.style)) out.push('shape-sharp-corner')
  return Array.isArray(el.holes) && el.holes.length > 0 ? [...out, 'shape-holes'] : out
}

// What an area comes back as says that it has no fill, where it has none.
function area (el: JsonObject, asShape: boolean): string[] {
  const holes = isJsonObject(el.polygon) && Array.isArray(el.polygon.holes) && el.polygon.holes.length > 0
  const sharp = asShape && isJsonObject(el.polygon) && sharpOutline(el.polygon.outer, el.style)
  return [...(isJsonObject(el.floorFinish) ? ['area-finish'] : []), ...(sharp ? ['shape-sharp-corner'] : []), ...(holes ? ['shape-holes'] : [])]
}

// Whether a ring that comes back as one of SimpleDraw's shapes, with an outline, has a
// corner sharper than a canvas's mitre limit allows a stroke's corner to be drawn out to:
// the shape's box lies half the outline's width out from each side, which puts its corner
// there more than five widths past the ring's own. Whether SimpleDraw's outline reaches
// that far is not known.
const MITRE_LIMIT = 10
function sharpOutline (outer: Json | undefined, style: Json | undefined): boolean {
  if (!isJsonObject(style) || !isNumber(style.width) || style.width <= 0 || !Array.isArray(outer)) return false
  const ring = outer.filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every(isNumber))
  return ring.some((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length]
    const b = ring[(i + 1) % ring.length]
    const u: [number, number] = [a[0] - p[0], a[1] - p[1]]
    const v: [number, number] = [b[0] - p[0], b[1] - p[1]]
    if (Math.hypot(...u) === 0 || Math.hypot(...v) === 0) return false
    return Math.sin(Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) / 2) * MITRE_LIMIT < 1
  })
}

// A compass is drawn as SimpleDraw's, whatever its symbol; a scale bar with the divisions
// SimpleDraw works out, in the drawing's units.
const compass = (el: JsonObject): string[] => [...(el.symbol !== undefined && el.symbol !== 'rose' ? ['compass-symbol'] : []), ...styled(el)]
// Whether a bar states other divisions than SimpleDraw works out in the drawing's units.
export const dividedOtherwise = (el: JsonObject, units: Json | undefined): boolean => el.divisions !== undefined && el.divisions !== divisionsOf(el.length as number, units)
function scaleBar (el: JsonObject, units: Json | undefined): string[] {
  const own = el.units !== undefined && unitsFrom(el.units) !== units
  return [...(dividedOtherwise(el, units) ? ['scale-divisions'] : []), ...(own ? ['scale-units'] : []), ...styled(el)]
}

// The keys of the lines an element of a list converted by the rebuild is
// reported on, for what it loses beyond what its rebuild names itself. `asShape` says that
// a shape or area comes back as one of SimpleDraw's; `units` are the drawing's in
// SimpleDraw.
export function lossesOf (list: string, el: JsonObject, doc: JsonObject, asShape = false, units?: Json): string[] {
  const own = list === 'walls'
    ? wall(el, doc)
    : list === 'openings'
      ? opening(el)
      : list === 'items'
        ? item(el)
        : list === 'stairs'
          ? stair(el)
          // A separator is drawn dashed whatever its dash, which its own line says;
          // a label keeps its fill, as its text's colour; a room keeps its name.
          : list === 'separators'
            ? [...named(el), ...styled(el, ['dash'])]
            : list === 'floorOpenings'
              ? [...named(el), ...styled(el)]
              : list === 'labels'
                ? styled(el, ['fill'])
                : list === 'shapes'
                  ? shape(el, asShape)
                  // A dimension's name and style go whether it sets a track or is a line.
                  : list === 'dimensions' ? [...named(el), ...styled(el)] : list === 'rooms' ? styled(el) : list === 'areas' ? area(el, asShape) : list === 'compasses' ? compass(el) : list === 'scaleBars' ? scaleBar(el, units) : list === 'images' ? styled(el) : []
  return [...own, ...common(el)]
}
