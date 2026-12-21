// Oracle O4, OFP half: how an OFP 0.0.1 file draws the named shapes and images.
// Worked from the OFP specification and schema alone; the section behind each rule is given.
// What the specification does not settle throws NotDrawn (see notes/unsettled.md).
import { NotDrawn } from './drawn-outline.ts'
import type { DrawnOutline, Stroke, Vec } from './drawn-outline.ts'

type Obj = Record<string, unknown>

// The furthest a chord may be from the true curve. The brief allows 0.00002 m.
const FLAT = 0.00001
const MAX_POINTS = 200000

// Section 3.2: every list whose entries have an id.
const LISTS = ['views', 'levels', 'shapes', 'labels', 'dimensions', 'images', 'compasses',
  'scaleBars', 'walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings',
  'items', 'worktops']
// Section 5.2.
const DASHES = ['solid', 'dotted', 'dashed', 'longDash', 'dashDot', 'dashDotDot',
  'sparseDotted', 'longDashShortDash']

export function drawOfpOutline (doc: unknown, ids: readonly string[]): DrawnOutline {
  const file = object(doc, 'the document')
  if (file.openfloorplan !== '0.0.1') throw new NotDrawn('not an OFP 0.0.1 file (section 3.2)')
  if (ids.length === 0) throw new NotDrawn('no element was asked for')
  const out: DrawnOutline = { strokes: [], areas: [] }
  for (const id of new Set(ids)) {
    const { list, element } = find(file, id)
    if (list !== 'shapes' && list !== 'images') throw new NotDrawn(`${id}: is in ${list}, not a shape or an image`)
    if (element.level !== undefined) throw new NotDrawn(`${id}: is on a level`)
    if (hidden(file, list, element, id)) throw new NotDrawn(`${id}: the default view hides it (section 6.2)`)
    if (list === 'images') out.areas.push(imageRectangle(element, id))
    else drawShape(element, id, out)
  }
  return out
}

// ---- finding the element -------------------------------------------------------------------

function find (file: Obj, id: string): { list: string, element: Obj } {
  const found: { list: string, element: Obj }[] = []
  for (const list of LISTS) {
    if (file[list] === undefined) continue
    for (const entry of array(file[list], list)) {
      if (isObject(entry) && entry.id === id) found.push({ list, element: entry })
    }
  }
  if (found.length === 0) throw new NotDrawn(`${id}: no element has this id`)
  if (found.length > 1) throw new NotDrawn(`${id}: ${found.length} entries share this id (section 5.1)`)
  return found[0]
}

// Section 6.2: the view shown on opening, its rules in order, the last that states `visible` wins.
function hidden (file: Obj, list: string, element: Obj, id: string): boolean {
  if (file.defaultView === undefined || file.views === undefined) return false
  const view = array(file.views, 'views').filter(v => isObject(v) && v.id === file.defaultView)
  if (view.length === 0) return false // a dangling reference is read as absent, section 20.2
  if (view.length > 1) throw new NotDrawn('several views share the default view\'s id')
  const rules = (view[0] as Obj).rules
  if (rules === undefined) return false
  let visible = true
  for (const entry of array(rules, 'the default view\'s rules')) {
    const rule = object(entry, 'a rule of the default view')
    if (rule.visible === undefined) continue
    if (typeof rule.visible !== 'boolean') throw new NotDrawn('a view rule\'s visible is not true or false')
    if (rule.itemCategory !== undefined) continue // selects items only
    if (rule.elementType !== undefined) {
      if (typeof rule.elementType !== 'string' || !LISTS.slice(2).includes(rule.elementType)) {
        throw new NotDrawn('a view rule names an element type this version does not have')
      }
      if (rule.elementType !== list) continue
    }
    if (rule.tag !== undefined) {
      if (typeof rule.tag !== 'string') throw new NotDrawn('a view rule\'s tag is not a string')
      if (!tagsOf(element, id).includes(rule.tag)) continue
    }
    visible = rule.visible
  }
  return !visible
}

// Section 6.1. Tags that would need the repairs of section 20.2 are refused.
function tagsOf (element: Obj, id: string): string[] {
  if (element.tags === undefined) return []
  const tags = array(element.tags, `${id}: tags`)
  const statuses = ['status:existing', 'status:new', 'status:demolish', 'status:temporary']
  for (const tag of tags) {
    if (typeof tag !== 'string') throw new NotDrawn(`${id}: a tag is not a string`)
    if (tag === 'layer:' || (tag.startsWith('status:') && !statuses.includes(tag))) {
      throw new NotDrawn(`${id}: ${tag} is not a tag this version has`)
    }
  }
  const strings = tags as string[]
  for (const space of ['status:', 'layer:']) {
    if (strings.filter(t => t.startsWith(space)).length > 1) throw new NotDrawn(`${id}: two ${space} tags`)
  }
  return strings
}

// ---- shapes --------------------------------------------------------------------------------

interface Outline { rings: Vec[][], closed: boolean }

function drawShape (shape: Obj, id: string, out: DrawnOutline): void {
  const outline = outlineOf(shape, id)
  const style = styleOf(shape, id)
  // Section 7: a closed shape is filled if it has a fill; an open one never is.
  const filled = outline.closed && style.fill !== undefined
  // Ruled, spec feedback F19, not in the specification: a shape that is not filled and has no
  // style.stroke is drawn, in black. For a filled one that is still open.
  if (filled && style.stroke === undefined) {
    throw new NotDrawn(`${id}: filled, with no style.stroke; the specification does not say whether an outline is then drawn (sections 5.2, 7)`)
  }
  if (filled) {
    if (shape.kind === 'curve') checkFillableCurve(outline.rings[0], id)
    out.areas.push(...outline.rings)
  }
  // The brief: a hairline in the fill's own colour can not be told from the fill.
  if (filled && style.width === undefined && style.stroke === style.fill) return
  for (const path of outline.rings) {
    const stroke: Stroke = { path, closed: outline.closed, width: style.width ?? 0 }
    out.strokes.push(stroke)
  }
}

function styleOf (shape: Obj, id: string): { stroke?: string, fill?: string, width?: number } {
  if (shape.style === undefined) return {}
  const style = object(shape.style, `${id}: style`)
  const colour = (key: string): string | undefined => {
    const value = style[key]
    if (value === undefined) return undefined
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new NotDrawn(`${id}: style.${key} is not a colour (section 5.2)`)
    return value.toLowerCase()
  }
  if (style.dash !== undefined && !DASHES.includes(style.dash as string)) {
    throw new NotDrawn(`${id}: style.dash is not a pattern this version has (section 5.2)`)
  }
  const width = style.width === undefined ? undefined : positive(style.width, `${id}: style.width`)
  return { stroke: colour('stroke'), fill: colour('fill'), width }
}

function outlineOf (shape: Obj, id: string): Outline {
  switch (shape.kind) {
    case 'polyline': return { rings: [polyline(shape, id)], closed: false }
    case 'polygon': return { rings: polygon(shape, id), closed: true }
    case 'ellipse': return ellipse(shape, id)
    case 'curve': return curve(shape, id)
    default: throw new NotDrawn(`${id}: not a kind of shape this version has (section 7)`)
  }
}

// Section 7: an open line through the points in order. A point given twice running adds nothing.
function polyline (shape: Obj, id: string): Vec[] {
  const points = array(shape.points, `${id}: points`).map((p, i) => vec(p, `${id}: points[${i}]`))
  if (points.length < 2) throw new NotDrawn(`${id}: a polyline needs 2 points`)
  const path = withoutRepeats(points)
  if (path.length < 2) throw new NotDrawn(`${id}: a polyline of no length`)
  return path
}

// Section 4.4: an outer ring and its holes, each a closed ring of straight edges.
function polygon (shape: Obj, id: string): Vec[][] {
  const outer = ring(shape.outer, `${id}: outer`)
  const holes = shape.holes === undefined
    ? []
    : array(shape.holes, `${id}: holes`).map((h, i) => ring(h, `${id}: holes[${i}]`))
  for (const hole of holes) {
    if (crossing(hole, outer) || probes(hole).some(p => where(p, outer) === 'out')) {
      throw new NotDrawn(`${id}: a hole is not inside the outer ring (section 4.4)`)
    }
  }
  for (let i = 0; i < holes.length; i++) {
    for (let j = i + 1; j < holes.length; j++) {
      if (crossing(holes[i], holes[j]) || probes(holes[i]).some(p => where(p, holes[j]) === 'in') ||
        probes(holes[j]).some(p => where(p, holes[i]) === 'in')) {
        throw new NotDrawn(`${id}: two holes overlap (section 4.4)`)
      }
    }
  }
  return [outer, ...holes]
}

function ring (value: unknown, what: string): Vec[] {
  const points = array(value, what).map((p, i) => vec(p, `${what}[${i}]`))
  if (points.length < 3) throw new NotDrawn(`${what}: a ring needs 3 points (section 4.4)`)
  const n = points.length
  for (let i = 0; i < n; i++) {
    if (same(points[i], points[(i + 1) % n])) throw new NotDrawn(`${what}: a point is repeated (section 4.4)`)
  }
  for (let i = 0; i < n; i++) {
    const a = points[i]; const b = points[(i + 1) % n]; const c = points[(i + 2) % n]
    if (turn(a, b, c) === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) {
      throw new NotDrawn(`${what}: the ring doubles back on itself (section 4.4)`)
    }
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (meet(a, b, points[j], points[(j + 1) % n])) throw new NotDrawn(`${what}: the ring crosses or touches itself (section 4.4)`)
    }
  }
  return points
}

// Section 7.1. The point at angle t is center + [radiusX sin t, radiusY cos t], then turned
// clockwise by `rotation` about the centre (section 4.3).
function ellipse (shape: Obj, id: string): Outline {
  const center = vec(shape.center, `${id}: center`)
  const rx = positive(shape.radiusX, `${id}: radiusX`)
  const ry = positive(shape.radiusY, `${id}: radiusY`)
  const rotation = shape.rotation === undefined ? 0 : number(shape.rotation, `${id}: rotation`)
  const arc = shape.startAngle !== undefined || shape.sweep !== undefined
  if (arc && (shape.startAngle === undefined || shape.sweep === undefined)) {
    throw new NotDrawn(`${id}: startAngle and sweep must appear together (section 7.1)`)
  }
  const start = arc ? number(shape.startAngle, `${id}: startAngle`) : 0
  const sweep = arc ? number(shape.sweep, `${id}: sweep`) : 360
  if (sweep === 0 || Math.abs(sweep) > 360) throw new NotDrawn(`${id}: sweep is 0 or beyond 360 (section 7.1, schema)`)

  // The ellipse is a circle of the larger radius squeezed one way, so no chord is further from it
  // than the circle's chord of the same step is from the circle.
  const r = Math.max(rx, ry)
  const step = Math.min(Math.PI / 8, 2 * Math.acos(Math.max(-1, 1 - FLAT / r)))
  const pieces = Math.ceil(radians(Math.abs(sweep)) / step)
  if (pieces > MAX_POINTS) throw new NotDrawn(`${id}: too large to flatten`)
  const path: Vec[] = []
  for (let i = 0; i < (arc ? pieces + 1 : pieces); i++) {
    const [s, c] = sinCos(start + sweep * i / pieces)
    path.push(plus(center, turned([rx * s, ry * c], rotation)))
  }
  return { rings: [path], closed: !arc }
}

// Section 7.2: cubic Bezier segments with control points A, A + A.out, B + B.in, B.
function curve (shape: Obj, id: string): Outline {
  const points = array(shape.points, `${id}: points`).map((entry, i) => {
    const what = `${id}: points[${i}]`
    const p = object(entry, what)
    const at = vec(p.at, `${what}.at`)
    const handle = (key: string): Vec => p[key] === undefined ? at : plus(at, vec(p[key], `${what}.${key}`))
    return { at, in: handle('in'), out: handle('out') }
  })
  if (points.length < 2) throw new NotDrawn(`${id}: a curve needs 2 points`)
  if (shape.closed !== undefined && typeof shape.closed !== 'boolean') throw new NotDrawn(`${id}: closed is not true or false`)
  const closed = shape.closed === true
  const path: Vec[] = [points[0].at]
  for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
    const a = points[i]; const b = points[(i + 1) % points.length]
    flatten(a.at, a.out, b.in, b.at, path, 0, id)
  }
  const kept = withoutRepeats(path)
  if (closed && kept.length > 1 && same(kept[0], kept[kept.length - 1])) kept.pop()
  if (kept.length < 2) throw new NotDrawn(`${id}: a curve of no length`)
  return { rings: [kept], closed }
}

// Halves the segment until both handles are within FLAT of the chord. The curve lies in the hull
// of its control points, so it is then within FLAT of the chord too.
function flatten (a: Vec, b: Vec, c: Vec, d: Vec, path: Vec[], depth: number, id: string): void {
  if (toSegment(b, a, d) <= FLAT && toSegment(c, a, d) <= FLAT) {
    path.push(d)
    return
  }
  if (depth > 40 || path.length > MAX_POINTS) throw new NotDrawn(`${id}: too large to flatten`)
  const ab = middle(a, b); const bc = middle(b, c); const cd = middle(c, d)
  const abc = middle(ab, bc); const bcd = middle(bc, cd)
  const m = middle(abc, bcd)
  flatten(a, ab, abc, m, path, depth + 1, id)
  flatten(m, bcd, cd, d, path, depth + 1, id)
}

// The specification lets a closed curve cross itself and gives no rule for what is then filled.
function checkFillableCurve (points: Vec[], id: string): void {
  if (points.length < 3) throw new NotDrawn(`${id}: a filled curve that encloses nothing`)
  const n = points.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (cross(points[i], points[i + 1], points[j], points[(j + 1) % n])) {
        throw new NotDrawn(`${id}: a filled curve that crosses itself; no fill rule is given (section 7.2)`)
      }
    }
  }
}

// ---- images --------------------------------------------------------------------------------

// Section 10: width by height exactly, centred on position, turned clockwise by rotation.
function imageRectangle (image: Obj, id: string): Vec[] {
  if (typeof image.src !== 'string' || image.src === '') throw new NotDrawn(`${id}: no src`)
  const position = vec(image.position, `${id}: position`)
  const w = positive(image.width, `${id}: width`) / 2
  const h = positive(image.height, `${id}: height`) / 2
  const rotation = image.rotation === undefined ? 0 : number(image.rotation, `${id}: rotation`)
  const corners: Vec[] = [[-w, -h], [w, -h], [w, h], [-w, h]]
  return corners.map(c => plus(position, turned(c, rotation)))
}

// ---- geometry ------------------------------------------------------------------------------

const radians = (degrees: number): number => degrees * Math.PI / 180

// Exact at the quarter turns.
function sinCos (degrees: number): [number, number] {
  const d = ((degrees % 360) + 360) % 360
  if (d % 90 === 0) return ([[0, 1], [1, 0], [0, -1], [-1, 0]] as [number, number][])[d / 90]
  return [Math.sin(radians(d)), Math.cos(radians(d))]
}

// Clockwise with y up (section 4.3): 90 degrees takes [0, 1] to [1, 0].
function turned (v: Vec, degrees: number): Vec {
  const [s, c] = sinCos(degrees)
  return [v[0] * c + v[1] * s, v[1] * c - v[0] * s]
}

const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]]
const middle = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const same = (a: Vec, b: Vec): boolean => a[0] === b[0] && a[1] === b[1]
const withoutRepeats = (points: Vec[]): Vec[] => points.filter((p, i) => i === 0 || !same(p, points[i - 1]))
const turn = (a: Vec, b: Vec, c: Vec): number =>
  Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))

function toSegment (p: Vec, a: Vec, b: Vec): number {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]
  const length2 = dx * dx + dy * dy
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}

// Two segments that pass through each other, not only touch.
const cross = (a: Vec, b: Vec, c: Vec, d: Vec): boolean =>
  turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0

function meet (a: Vec, b: Vec, c: Vec, d: Vec): boolean {
  const on = (p: Vec, q: Vec, r: Vec): boolean => turn(p, q, r) === 0 &&
    r[0] >= Math.min(p[0], q[0]) && r[0] <= Math.max(p[0], q[0]) &&
    r[1] >= Math.min(p[1], q[1]) && r[1] <= Math.max(p[1], q[1])
  return cross(a, b, c, d) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)
}

const crossing = (p: Vec[], q: Vec[]): boolean => p.some((a, i) =>
  q.some((c, j) => cross(a, p[(i + 1) % p.length], c, q[(j + 1) % q.length])))

function where (p: Vec, points: Vec[]): 'in' | 'on' | 'out' {
  let inside = false
  for (let i = 0; i < points.length; i++) {
    const a = points[i]; const b = points[(i + 1) % points.length]
    if (toSegment(p, a, b) < 1e-9) return 'on'
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) inside = !inside
  }
  return inside ? 'in' : 'out'
}

// A ring's corners, the middles of its edges, and one point within it.
function probes (points: Vec[]): Vec[] {
  const ys = [...new Set(points.map(p => p[1]))].sort((a, b) => a - b)
  if (ys.length < 2) throw new NotDrawn('a ring that encloses nothing')
  const y = (ys[0] + ys[1]) / 2
  const xs: number[] = []
  const middles: Vec[] = []
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    middles.push(middle(a, b))
    if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]))
  })
  xs.sort((a, b) => a - b)
  return [...points, ...middles, [(xs[0] + xs[1]) / 2, y]]
}

// ---- reading values ------------------------------------------------------------------------
// A value of the wrong type is refused, not repaired: section 20.2 only says a reader SHOULD repair.

const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)

function object (value: unknown, what: string): Obj {
  if (!isObject(value)) throw new NotDrawn(`${what}: not an object`)
  return value
}

function array (value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new NotDrawn(`${what}: not a list`)
  return value
}

function number (value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new NotDrawn(`${what}: not a number`)
  return value
}

function positive (value: unknown, what: string): number {
  if (number(value, what) <= 0) throw new NotDrawn(`${what}: not above 0`)
  return value as number
}

function vec (value: unknown, what: string): Vec {
  const pair = array(value, what)
  if (pair.length !== 2) throw new NotDrawn(`${what}: not a pair of numbers`)
  return [number(pair[0], what), number(pair[1], what)]
}
