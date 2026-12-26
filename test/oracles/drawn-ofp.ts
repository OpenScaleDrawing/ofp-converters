// An OFP label as drawn, worked out from the OpenFloorPlan 0.0.1 text alone: the
// block centred on `position` (§8), or on its element's centre plus `offset` when
// attached (§8.1), in drawing coordinates once a level's `offset` is added
// (§13.2, §13.3); `size` as the em height; `rotation` clockwise from 12 o'clock
// (§4.3), so lines that read along +x at 0; `text` shown exactly as written, one
// line per `\n` (§8, §8.2). It shares no code with the converter or the renderer.
//
// Element centres are drawn for the kinds a SimpleDraw text can be attached to and
// for those whose centre needs no shape geometry: items (placed, or hosted on a
// wall, §18.3), walls and separators, rooms, areas and floor openings, compasses
// and scale bars. Any other target is NotDrawn.

import { NotDrawn, turn, type DrawnText } from './drawn-text.ts'

type Obj = Record<string, unknown>
type Vec = readonly [number, number]

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: unknown): v is Vec => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])
const list = (doc: Obj, key: string): Obj[] => (Array.isArray(doc[key]) ? (doc[key] as unknown[]).filter(isObj) : [])
const rad = (deg: number): number => deg * Math.PI / 180

// The lists §20.2 names, which an attachment's `element` may point into.
const LISTS = ['walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings', 'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']
const FLOOR_PLAN = new Set(['walls', 'separators', 'rooms', 'areas', 'floorOpenings', 'items', 'worktops'])

interface Found { list: string, el: Obj }

function find (doc: Obj, id: string): Found {
  for (const l of LISTS) {
    const el = list(doc, l).find(e => e.id === id)
    if (el !== undefined) return { list: l, el }
  }
  throw new NotDrawn(`no element ${JSON.stringify(id)}`)
}

// A level's offset by id: §13.3, a floor plan element with no `level` is on the
// first level; a drawing-layer element with none is on the sheet.
function levelOffset (doc: Obj, f: Found): Vec {
  const levels = list(doc, 'levels')
  if (levels.length === 0) return [0, 0]
  let level: Obj | undefined
  if (typeof f.el.level === 'string') level = levels.find(l => l.id === f.el.level)
  else if (FLOOR_PLAN.has(f.list)) level = levels[0]
  if (level === undefined) return [0, 0]
  return isPoint(level.offset) ? level.offset : [0, 0]
}

// The point `along` metres from `from` towards `to`, and the left normal there.
function onLine (from: Vec, to: Vec, along: number): { at: Vec, left: Vec, length: number } {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const length = Math.hypot(dx, dy)
  if (!(length > 0)) throw new NotDrawn('a wall of no length')
  const u: Vec = [dx / length, dy / length]
  return { at: [from[0] + u[0] * along, from[1] + u[1] * along], left: [-u[1], u[0]], length }
}

function boxCentre (points: readonly Vec[]): Vec {
  if (points.length === 0) throw new NotDrawn('a polygon with no points')
  const xs = points.map(p => p[0])
  const ys = points.map(p => p[1])
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}

// An ellipse or its arc (§7.1), as points a hundredth of a degree or less apart: its box is
// theirs to a few millionths of a millimetre.
function ellipsePoints (el: Obj): Vec[] {
  const { center, radiusX, radiusY } = el
  if (!isPoint(center) || !isNum(radiusX) || !isNum(radiusY)) return []
  const rotation = (isNum(el.rotation) ? el.rotation : 0) * Math.PI / 180
  const [start, sweep] = isNum(el.startAngle) && isNum(el.sweep) ? [el.startAngle, el.sweep] : [0, 360]
  return Array.from({ length: 36001 }, (_, k): Vec => {
    const at = (start + sweep * k / 36000) * Math.PI / 180
    const [x, y] = [radiusX * Math.sin(at), radiusY * Math.cos(at)]
    // Clockwise by the rotation.
    return [center[0] + x * Math.cos(rotation) + y * Math.sin(rotation), center[1] - x * Math.sin(rotation) + y * Math.cos(rotation)]
  })
}

// An element's centre (§8.1), in its own level's coordinates, and the level whose
// offset turns it into drawing coordinates.
function centreOf (doc: Obj, f: Found): { centre: Vec, level: Found } {
  const el = f.el
  switch (f.list) {
    case 'items': {
      if (isPoint(el.position)) return { centre: el.position, level: f }
      if (!isObj(el.host)) throw new NotDrawn(`item ${JSON.stringify(el.id)} has neither position nor host`)
      const host = el.host
      const wall = find(doc, String(host.wall))
      if (wall.list !== 'walls' || !isPoint(wall.el.start) || !isPoint(wall.el.end)) throw new NotDrawn(`item ${JSON.stringify(el.id)}'s host is not a wall`)
      const fromEnd = host.anchor === 'end'
      const a = fromEnd ? wall.el.end : wall.el.start
      const b = fromEnd ? wall.el.start : wall.el.end
      const along = isNum(host.position) ? host.position : 0
      const p = onLine(a, b, along)
      // The left face is to the left walking from the wall's start to its end.
      const startToEnd = onLine(wall.el.start, wall.el.end, 0).left
      const side = host.face === 'left' ? 1 : -1
      const width = host.face === 'left' ? wall.el.leftWidth : wall.el.rightWidth
      const out = (isNum(width) ? width : 0) + (isNum(host.distance) ? host.distance : 0) + (isNum(el.depth) ? el.depth : 0) / 2
      return { centre: [p.at[0] + side * startToEnd[0] * out, p.at[1] + side * startToEnd[1] * out], level: wall }
    }
    case 'walls': case 'separators': {
      if (!isPoint(el.start) || !isPoint(el.end)) throw new NotDrawn(`${JSON.stringify(el.id)} has no start and end`)
      return { centre: [(el.start[0] + el.end[0]) / 2, (el.start[1] + el.end[1]) / 2], level: f }
    }
    case 'rooms':
      if (!isPoint(el.point)) throw new NotDrawn(`room ${JSON.stringify(el.id)} has no point`)
      return { centre: el.point, level: f }
    case 'areas': case 'floorOpenings':
      if (!Array.isArray(el.polygon) || !el.polygon.every(isPoint)) throw new NotDrawn(`${JSON.stringify(el.id)} has no polygon`)
      return { centre: boxCentre(el.polygon as Vec[]), level: f }
    case 'shapes': {
      const points = el.kind === 'polygon' ? el.outer : el.kind === 'polyline' ? el.points : el.kind === 'ellipse' ? ellipsePoints(el) : undefined
      if (!Array.isArray(points) || !points.every(isPoint)) throw new NotDrawn(`shape ${JSON.stringify(el.id)} has no outline this oracle draws`)
      return { centre: boxCentre(points as Vec[]), level: f }
    }
    case 'compasses': case 'scaleBars':
      if (!isPoint(el.position)) throw new NotDrawn(`${JSON.stringify(el.id)} has no position`)
      return { centre: el.position, level: f }
    default:
      throw new NotDrawn(`a label attached to an element of ${f.list}, whose centre this oracle does not draw`)
  }
}

// An element's rotation for "positionAndRotation" (§8.1), in degrees clockwise;
// undefined where it has none.
function rotationOf (doc: Obj, f: Found): number | undefined {
  const el = f.el
  if (f.list === 'items') {
    if (!isObj(el.host)) return isNum(el.rotation) ? el.rotation : 0
    throw new NotDrawn('a label turning with a hosted item')
  }
  if (f.list === 'walls' || f.list === 'separators') {
    if (!isPoint(el.start) || !isPoint(el.end)) return undefined
    // Clockwise from +y: the direction [sin θ, cos θ] (§4.3).
    return turn(Math.atan2(el.end[0] - el.start[0], el.end[1] - el.start[1]) * 180 / Math.PI)
  }
  return undefined
}

/** The label `id` of an OFP document, as drawn. */
export function drawOfpLabel (doc: unknown, id: string): DrawnText {
  if (!isObj(doc)) throw new NotDrawn('not an OFP document')
  const label = list(doc, 'labels').find(l => l.id === id)
  if (label === undefined) throw new NotDrawn(`no label ${JSON.stringify(id)}`)
  if (typeof label.text !== 'string' || !isNum(label.size)) throw new NotDrawn(`label ${JSON.stringify(id)} has no text or size`)
  let rotation = isNum(label.rotation) ? label.rotation : 0
  let centre: Vec
  if (isObj(label.attachment)) {
    const a = label.attachment
    const target = find(doc, String(a.element))
    const { centre: c, level } = centreOf(doc, target)
    let offset: Vec = isPoint(a.offset) ? a.offset : [0, 0]
    if (a.follows === 'positionAndRotation') {
      const r = rotationOf(doc, target)
      if (r !== undefined) {
        // Clockwise by r, about the element's centre.
        const t = rad(r)
        offset = [offset[0] * Math.cos(t) + offset[1] * Math.sin(t), -offset[0] * Math.sin(t) + offset[1] * Math.cos(t)]
        rotation += r
      }
    }
    const lo = levelOffset(doc, level)
    centre = [c[0] + offset[0] + lo[0], c[1] + offset[1] + lo[1]]
  } else if (isPoint(label.position)) {
    const lo = levelOffset(doc, { list: 'labels', el: label })
    centre = [label.position[0] + lo[0], label.position[1] + lo[1]]
  } else {
    throw new NotDrawn(`label ${JSON.stringify(id)} has neither position nor attachment`)
  }
  return { centre, em: label.size, direction: turn(-rotation), lines: label.text.split('\n') }
}
