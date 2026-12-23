// The kind classifier: which kinds an element of a SimpleDraw file, or of an OFP
// file, belongs to. The converter, the test registry and the partial export all read
// this one classifier and its lists of the kinds converted, so they cannot disagree
// about a file's kinds.
//
// An element can belong to more than one kind: a wall that shows a dimension is
// both a wall and a wall with a dimension. A kind this classifier does not know is
// returned as `unknown:<detail>`, which no list of converted kinds holds, so anything
// reading them fails on it rather than guessing.

import { isTruthy } from '../util/json.ts'
import { POINT_SHARING } from './constants.ts'

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }

// Every kind the converter converts, each side: every kind the classifiers below
// return but `unknown:…`. test/kind-steps.json lists the same kinds, by the build step
// that converted each.
export const SIMPLEDRAW_KINDS: ReadonlySet<string> = new Set([
  'point', 'wall', 'text', 'opening-on-zero-length-wall', 'door', 'window', 'item', 'text-attached', 'text-reference',
  'staircase', 'wall-dimension', 'line', 'line-dimension', 'opening-on-line', 'curve', 'shape', 'compass', 'scale-bar',
  'electrical', 'image', 'legacy-ellipse', 'wall-intervals', 'line-intervals', 'item-measurements'
])
export const OFP_KINDS: ReadonlySet<string> = new Set([
  'view', 'level', 'wall', 'opening', 'label', 'item', 'worktop', 'label-attached', 'stair', 'dimension-of',
  'dimension-free', 'separator', 'room', 'floor-opening', 'shape-polyline', 'shape-curve', 'shape-polygon',
  'shape-ellipse', 'area', 'compass', 'scale-bar', 'image'
])

// Whether the export converts an element of these kinds: it has a kind of its own,
// and every one is converted.
export const convertsAll = (kinds: readonly string[]): boolean => kinds.length > 0 && kinds.every(k => SIMPLEDRAW_KINDS.has(k))

// A line or line item of a type SimpleDraw does not know is kept whole and listed.
const KEPT_WHOLE = /^unknown:(lineType|lineItem)-/

// The kinds of a SimpleDraw file the export has neither a rule for nor keeps whole,
// each once, in the order first met. The export refuses a file holding one.
export function unconvertedSimpleDrawKinds (file: unknown): string[] {
  const out = new Set<string>()
  for (const el of simpledrawKinds(file)) for (const k of el.kinds) if (!SIMPLEDRAW_KINDS.has(k) && !KEPT_WHOLE.test(k)) out.add(k)
  return [...out]
}

export interface ClassifiedElement {
  list: string
  index: number
  id: string | undefined
  kinds: string[]
}

const SD_ARRAYS = ['points', 'lines', 'curves', 'lineItems', 'items', 'texts', 'ellipses'] as const

const SHAPE_ITEMS = new Set(['oblong', 'ellipse', 'grid', 'trapezoid'])
const TRACKS = ['Primary', 'Secondary', 'Tertiary'] as const

function isObj (v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str (v: Json | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined
}

// Whether a line's measurement tracks show a length or intervals in an export,
// by the format's rule for which fields decide a track: the current fields when
// either is present, else a truthy `showDimension` (primary only), else the older field.
// The tertiary track, the centre line, has a length but no intervals.
export function lineTracks (line: Obj): { length: boolean, intervals: boolean } {
  let length = false
  let intervals = false
  for (const t of TRACKS) {
    const lengthKey = `show${t}Length`
    const intervalsKey = `show${t}Intervals`
    if (line[lengthKey] !== undefined || line[intervalsKey] !== undefined) {
      if (line[lengthKey] === 'always') length = true
      if (line[intervalsKey] === 'always' && t !== 'Tertiary') intervals = true
      continue
    }
    if (t === 'Primary' && isTruthy(line.showDimension)) {
      length = true
      continue
    }
    const older = line[`show${t}Measurement`]
    if (older === 'length' || older === 'length + intervals') length = true
    if ((older === 'intervals' || older === 'length + intervals') && t !== 'Tertiary') intervals = true
  }
  return { length, intervals }
}

export function simpledrawKinds (file: unknown): ClassifiedElement[] {
  const out: ClassifiedElement[] = []
  const data = isObj(file) && isObj(file.data) ? file.data : {}
  const arr = (k: string): Json[] => (Array.isArray(data[k]) ? data[k] as Json[] : [])

  const lineType = new Map<string, string>()
  const usedPoints = new Set<string>()
  const at = new Map<string, [number, number]>()
  for (const p of arr('points')) {
    if (isObj(p) && typeof p.id === 'string' && typeof p.x === 'number' && typeof p.y === 'number' && !at.has(p.id)) at.set(p.id, [p.x, p.y])
  }
  const zeroLength = new Set<string>()
  for (const l of arr('lines')) {
    if (!isObj(l)) continue
    if (typeof l.id === 'string') lineType.set(l.id, str(l.lineType) ?? 'line')
    for (const k of ['start', 'end']) if (typeof l[k] === 'string') usedPoints.add(l[k] as string)
    const a = typeof l.start === 'string' ? at.get(l.start) : undefined
    const b = typeof l.end === 'string' ? at.get(l.end) : undefined
    if (typeof l.id === 'string' && a !== undefined && b !== undefined && Math.hypot(a[0] - b[0], a[1] - b[1]) <= POINT_SHARING) zeroLength.add(l.id)
  }
  for (const c of arr('curves')) {
    if (isObj(c) && Array.isArray(c.points)) for (const p of c.points) if (typeof p === 'string') usedPoints.add(p)
  }

  for (const list of SD_ARRAYS) {
    arr(list).forEach((el, index) => {
      const id = isObj(el) && typeof el.id === 'string' ? el.id : undefined
      out.push({ list, index, id, kinds: isObj(el) ? elementKinds(list, el, lineType, usedPoints, zeroLength) : [`unknown:${list}-not-an-object`] })
    })
  }
  return out
}

function elementKinds (list: string, el: Obj, lineType: Map<string, string>, usedPoints: Set<string>, zeroLength: Set<string>): string[] {
  switch (list) {
    case 'points':
      // A point named by a line or curve belongs to that element, not a kind of its own.
      return typeof el.id === 'string' && usedPoints.has(el.id) ? [] : ['point']
    case 'lines': {
      const lt = str(el.lineType) ?? 'line'
      const base = lt === 'externalWall' || lt === 'internalWall' ? 'wall' : lt === 'line' ? 'line' : undefined
      if (!base) return [`unknown:lineType-${lt}`]
      const kinds = [base]
      const { length, intervals } = lineTracks(el)
      if (length) kinds.push(`${base}-dimension`)
      if (intervals) kinds.push(`${base}-intervals`)
      return kinds
    }
    case 'curves':
      return ['curve']
    case 'lineItems': {
      const t = str(el.itemType)
      if (t !== 'door' && t !== 'window') return [`unknown:lineItem-${t ?? 'no-itemType'}`]
      const host = typeof el.line === 'string' ? lineType.get(el.line) : undefined
      if (host === 'line') return [t, 'opening-on-line']
      // A door or window on a wall of no length has no core form: it is kept whole,
      // with its wall, and is not converted as a door or window.
      if ((host === 'externalWall' || host === 'internalWall') && zeroLength.has(el.line as string)) return ['opening-on-zero-length-wall']
      return [t]
    }
    case 'items': {
      const t = str(el.itemType)
      let kind: string
      if (t === 'staircase') kind = 'staircase'
      else if (t !== undefined && SHAPE_ITEMS.has(t)) kind = 'shape'
      else if (t === 'compassRose') kind = 'compass'
      else if (t === 'scale') kind = 'scale-bar'
      else if (t !== undefined && t.startsWith('electrical')) kind = 'electrical'
      else if (t === 'image') kind = 'image'
      else kind = 'item'
      return el.measurements !== undefined ? [kind, 'item-measurements'] : [kind]
    }
    case 'texts':
      if (el.attachment !== undefined) return ['text-attached']
      if (el.reference !== undefined) return ['text-reference']
      return ['text']
    case 'ellipses':
      return ['legacy-ellipse']
    default:
      return [`unknown:${list}`]
  }
}

// OFP lists the classifier knows, by property name.
const OFP_LISTS: Record<string, (el: Obj) => string> = {
  walls: () => 'wall',
  separators: () => 'separator',
  openings: () => 'opening',
  rooms: () => 'room',
  areas: () => 'area',
  stairs: () => 'stair',
  floorOpenings: () => 'floor-opening',
  items: () => 'item',
  worktops: () => 'worktop',
  shapes: el => `shape-${str(el.kind) ?? 'no-kind'}`,
  labels: el => (el.attachment !== undefined ? 'label-attached' : 'label'),
  dimensions: el => (el.of !== undefined ? 'dimension-of' : 'dimension-free'),
  images: () => 'image',
  compasses: () => 'compass',
  scaleBars: () => 'scale-bar',
  levels: () => 'level',
  views: () => 'view'
}

export function ofpKinds (doc: unknown): ClassifiedElement[] {
  const out: ClassifiedElement[] = []
  if (!isObj(doc)) return out
  for (const [key, value] of Object.entries(doc)) {
    if (!Array.isArray(value)) continue
    const kindOf = OFP_LISTS[key]
    value.forEach((el, index) => {
      const id = isObj(el) && typeof el.id === 'string' ? el.id : undefined
      let kinds: string[]
      if (!kindOf) kinds = [`unknown:list-${key}`]
      else if (!isObj(el)) kinds = [`unknown:${key}-not-an-object`]
      else kinds = [kindOf(el)]
      out.push({ list: key, index, id, kinds })
    })
  }
  return out
}
