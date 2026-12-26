// How SimpleDraw draws plain lines, curves, shapes and pictures, worked out from the format
// reference ("FR"), its maker's recorded answers ("answer n") and the sample pictures only.
// Measurements are in notes/outline.md. Whatever those do not settle throws NotDrawn.
import { NotDrawn } from './drawn-outline.ts'
import type { DrawnOutline, Stroke, Vec } from './drawn-outline.ts'

type Rec = Record<string, unknown>
interface Pt { x: number, y: number }

/** Largest gap allowed between a chord and the true curve (the interface allows 0.00002). */
const SAGITTA = 0.00001
/** Two results of the same geometry, computed two ways. */
const SAME = 1e-9

const no = (why: string): never => { throw new NotDrawn(why) }
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

function num (r: Rec, key: string, absent?: number): number {
  const v = r[key]
  if (v === undefined && absent !== undefined) return absent
  if (typeof v !== 'number' || !Number.isFinite(v)) return no(`${key} is ${JSON.stringify(v)}, not a number`)
  return v
}
function atLeast0 (r: Rec, key: string, absent?: number): number {
  const v = num(r, key, absent)
  return v < 0 ? no(`${key} is negative`) : v
}

// ---------------------------------------------------------------- the file, as loaded

interface Loaded {
  version: number
  points: Map<string, Pt>
  lines: Rec[]
  curves: Rec[]
  items: Rec[]
}

function load (file: unknown): Loaded {
  if (!isRec(file) || !isRec(file.data)) return no('the file has no data: the load fails (FR §17.2)')
  for (const key of ['width', 'height']) {
    const v = file[key]
    if (v !== undefined && !((v as number) > 0 && (v as number) <= 5000)) no(`${key} makes the load fail (FR §17.2)`)
  }
  const data = file.data
  const list = (key: string): Rec[] => {
    const v = data[key]
    if (v === undefined) return []
    if (!Array.isArray(v) || !v.every(isRec)) return no(`data.${key} is not a list of elements`)
    return v
  }
  const kept = (r: Rec): boolean => r.draft !== true && r.delete !== true // FR §3, §17.3
  const points = new Map<string, Pt>()
  // A draft point is kept while a kept line uses it (FR §17.3); points are only looked up by use.
  for (const p of list('points')) {
    if (typeof p.id !== 'string') return no('a point has no id: the load fails (FR §17.2)')
    if (points.has(p.id)) return no(`two points have the id ${p.id}`)
    points.set(p.id, { x: num(p, 'x'), y: num(p, 'y') })
  }
  const lines = list('lines').filter(kept)
    .filter(l => points.has(l.start as string) && points.has(l.end as string))
  // Any formatVersion that is not a whole number from 0 up is read as 0 (answer 13).
  const v = file.formatVersion
  const version = typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
  return { version, points, lines, curves: list('curves').filter(kept), items: list('items').filter(kept) }
}

export function drawSdOutline (file: unknown, ids: readonly string[]): DrawnOutline {
  const doc = load(file)
  if (ids.length === 0) return no('no element named')
  const all = [...doc.lines.map(e => ({ kind: 'line', e })), ...doc.curves.map(e => ({ kind: 'curve', e })),
    ...doc.items.map(e => ({ kind: 'item', e }))]
  const found = ids.map(id => {
    const hits = all.filter(a => a.e.id === id)
    if (hits.length !== 1) return no(`${hits.length} drawn elements have the id ${id}`)
    return hits[0]!
  })
  if (found.every(f => f.kind === 'line')) return drawRun(doc, found.map(f => f.e))
  if (found.length !== 1) return no('only plain lines are drawn together')
  return found[0]!.kind === 'curve' ? drawCurve(doc, found[0]!.e) : drawItem(doc, found[0]!.e)
}

// ---------------------------------------------------------------- endings (FR §7.3)

/** True when the end is cut square by its ending (FR §8 rule 4). */
function squaredByEnding (el: Rec, key: 'startEnding' | 'endEnding'): boolean {
  const v = el[key]
  if (v === undefined || v === 'none') return false
  if (v === 'stub' || v === 'radiused') return true
  return no(`${key} ${JSON.stringify(v)}: where the line stops under or behind an arrowhead is not in the sources`)
}

// ---------------------------------------------------------------- plain lines (FR §7, §8)

interface Ln { r: Rec, id: string, start: string, end: string, a: Pt, b: Pt, out: number, ins: number, len: number, ux: number, uy: number }

function asLine (doc: Loaded, r: Rec): Ln {
  const start = r.start as string; const end = r.end as string
  const a = doc.points.get(start)!; const b = doc.points.get(end)!
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (!(len > 0)) return no(`line ${String(r.id)} has no length (open question 86)`)
  return { r, id: r.id as string, start, end, a, b, out: atLeast0(r, 'outsideWidth', 0), ins: atLeast0(r, 'insideWidth', 0), len, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len }
}
const isWall = (r: Rec): boolean => r.lineType === 'externalWall' || r.lineType === 'internalWall'

/** The point where the middle of a line's painted body stops at one end, and whether that end is
 *  mitred to its one neighbour. `out` is left of start → end, `ins` right (FR §7.1). */
function endOfBody (doc: Loaded, l: Ln, atEnd: boolean): { middle: Vec, mitredTo?: Ln } {
  const pid = atEnd ? l.end : l.start
  const p = atEnd ? l.b : l.a
  const shift = (l.out - l.ins) / 2
  const square: Vec = [p.x - l.uy * shift, p.y + l.ux * shift]
  const thick = l.out + l.ins > 0
  const ending = squaredByEnding(l.r, atEnd ? 'endEnding' : 'startEnding')
  if (!thick) return { middle: square }

  const others = doc.lines.filter(o => o !== l.r && (o.start === pid || o.end === pid))
  if (others.length === 0) {
    checkLooseEnd(doc, l, p, atEnd, ending)
    return { middle: square }
  }
  if (ending || others.length > 1) return { middle: square } // rules 4 and 2
  for (const c of doc.curves) {
    if (Array.isArray(c.points) && c.points.includes(pid)) no(`a curve also passes through ${pid} (open question 83)`)
  }
  const n = asLine(doc, others[0]!)
  const cross = l.ux * n.uy - l.uy * n.ux
  if (Math.abs(cross) < 1e-9) return { middle: square } // parallel lines get no adjustment (rule 1)

  // Rule 1, faces paired by name (answer 4). Offsets are to the left of each line's own direction.
  const alongs: number[] = []
  for (const [mine, theirs] of [[l.out, n.out], [-l.ins, -n.ins]] as const) {
    if (mine === 0) {
      if (theirs !== 0) no('a side with no width meets a side that has some: rule 5 does not say where its corner is')
      alongs.push(0)
      continue
    }
    // Solve p + mine·N + t·U on the neighbour's face: t is the shift along this line.
    const t = (theirs - mine * (l.ux * n.ux + l.uy * n.uy)) / -cross
    // Answer 14 and 17: the whole offset against 7.5 × the wider width, and for a trim against
    // the line's own length too.
    const trims = atEnd ? t < 0 : t > 0
    const whole = Math.hypot(t, mine)
    const limit = 7.5 * Math.max(Math.abs(mine), Math.abs(theirs))
    if (whole > limit || (trims && whole > l.len)) return { middle: square } // both sides square
    alongs.push(t)
  }
  const along = (alongs[0]! + alongs[1]!) / 2 // the middle of the slanting cut
  return { middle: [square[0] + l.ux * along, square[1] + l.uy * along], mitredTo: n }
}

/** Rule 3, for an end no line shares. Only an end that already lies on the body of a plain line
 *  is settled: sample 28's joists are drawn to their own ends. Elsewhere near a line: open. */
function checkLooseEnd (doc: Loaded, l: Ln, p: Pt, atEnd: boolean, ending: boolean): void {
  for (const r of doc.lines) {
    if (r === l.r) continue
    const h = asLine(doc, r)
    const along = (p.x - h.a.x) * h.ux + (p.y - h.a.y) * h.uy
    const left = (p.y - h.a.y) * h.ux - (p.x - h.a.x) * h.uy
    const side = left >= 0 ? h.out : h.ins
    const off = Math.hypot(left, Math.max(0, -along, along - h.len))
    if (off > 0.01 + Math.max(h.out, h.ins) + SAME) continue // FR §7.2's reach, the wider side to be safe
    const where = `the ${atEnd ? 'end' : 'start'} of ${l.id} lies on or beside ${h.id}`
    if (isWall(r)) no(`${where}, a wall (open question 87)`)
    if (ending) no(`${where} and has an ending (open question 92)`)
    if (h.out + h.ins === 0) no(`${where}, which has no width: not settled`)
    if (along <= 0.01 || along >= h.len - 0.01) no(`${where}, near its end (open questions 78, 84)`)
    if (Math.abs(left) > side + SAME) no(`${where}, short of its face (open question 87)`)
  }
}

function drawRun (doc: Loaded, recs: Rec[]): DrawnOutline {
  const ls = recs.map(r => {
    if (r.lineType !== undefined && r.lineType !== 'line') no(`${String(r.id)} is ${JSON.stringify(r.lineType)}, not a plain line`)
    return asLine(doc, r)
  })
  if (new Set(ls).size !== new Set(ls.map(l => l.id)).size) return no('a line is named twice')
  const width = ls[0]!.out + ls[0]!.ins
  for (const l of ls) if (Math.abs(l.out + l.ins - width) > SAME) no('the lines of the run have different widths, so they are not one stroke')

  // Walk the run: which end of each line comes first.
  const n = ls.length
  const forward: boolean[] = []
  if (n === 1) forward.push(true)
  else {
    const first = ls[0]!; const second = ls[1]!
    const touches = (pid: string): boolean => second.start === pid || second.end === pid
    if (!touches(first.start) && !touches(first.end)) return no(`${first.id} and ${second.id} share no point`)
    forward.push(touches(first.end))
    let at = forward[0] ? first.end : first.start
    for (const l of ls.slice(1)) {
      if (l.start === at) { forward.push(true); at = l.end } else if (l.end === at) { forward.push(false); at = l.start } else return no(`${l.id} does not join the line before it`)
    }
  }
  const from = (i: number): string => forward[i] ? ls[i]!.start : ls[i]!.end
  const to = (i: number): string => forward[i] ? ls[i]!.end : ls[i]!.start
  const degree = (pid: string): number => doc.lines.filter(l => l.start === pid || l.end === pid).length
  const closed = n > 2 && to(n - 1) === from(0) && degree(from(0)) === 2

  const ends = ls.map((l, i) => {
    const s = endOfBody(doc, l, false); const e = endOfBody(doc, l, true)
    return forward[i] ? { first: s, last: e } : { first: e, last: s }
  })
  const joint = (i: number, j: number): Vec => {
    const A = ls[i]!; const B = ls[j]!; const a = ends[i]!.last; const b = ends[j]!.first
    if (width > 0) {
      const what = `${A.id} and ${B.id}`
      const straight = Math.abs(A.ux * B.uy - A.uy * B.ux) < 1e-9
      const onward = (A.ux * B.ux + A.uy * B.uy) * (forward[i] === forward[j] ? 1 : -1) > 0
      if (degree(to(i)) !== 2) no(`${what} meet a third line, so both are cut square and are not one stroke (rule 2)`)
      if (straight && !onward) no(`${what} fold back on each other`)
      if (!straight && forward[i] !== forward[j]) no(`${what} are drawn head to head: the corner is cut on the wrong diagonal, not one band (answer 4)`)
      if (!straight && (a.mitredTo?.id !== B.id || b.mitredTo?.id !== A.id)) no(`${what} are cut square where they meet, so they are not one stroke (§8)`)
    }
    if (Math.hypot(a.middle[0] - b.middle[0], a.middle[1] - b.middle[1]) > 1e-7) no(`the bodies of ${A.id} and ${B.id} do not line up`)
    return a.middle
  }
  const path: Vec[] = []
  path.push(closed ? joint(n - 1, 0) : ends[0]!.first.middle)
  for (let i = 0; i + 1 < n; i++) path.push(joint(i, i + 1))
  if (!closed) path.push(ends[n - 1]!.last.middle)
  return { strokes: [{ path, closed, width }], areas: [] }
}

// ---------------------------------------------------------------- curves (FR §9, answer 2)

function drawCurve (doc: Loaded, c: Rec): DrawnOutline {
  const out = atLeast0(c, 'outsideWidth', 0); const ins = atLeast0(c, 'insideWidth', 0)
  if (out !== ins) return no('a curve with uneven sides')
  if (out === 0) return no('a curve with no width: the reference says there is none')
  if (!Array.isArray(c.points)) return no('the curve has no points')
  // Missing knots are dropped and repeated neighbours collapsed (FR §17.3).
  const ids = (c.points as string[]).filter(id => doc.points.has(id)).filter((id, i, a) => i === 0 || id !== a[i - 1])
  if (ids.length < 2) return no('fewer than 2 knots: the load drops the curve')
  const closed = ids[0] === ids[ids.length - 1]
  const K = (closed ? ids.slice(0, -1) : ids).map(id => doc.points.get(id)!)
  const s1 = squaredByEnding(c, 'startEnding'); const s2 = squaredByEnding(c, 'endEnding')
  if (closed && (s1 || s2)) return no('an ending on a closed curve')
  const width = out + ins
  const raw = c.smoothing
  const s = typeof raw === 'number' && !Number.isNaN(raw) ? Math.min(1, Math.max(0, raw)) : 0.5
  const k = 1 - s
  const n = K.length
  const line = (): DrawnOutline => ({ strokes: [{ path: K.map(p => [p.x, p.y] as Vec), closed, width }], areas: [] })
  if ((!closed && n === 2) || k === 0) return line() // straight pieces
  const spans = closed ? n : n - 1
  const path: Vec[] = [[K[0]!.x, K[0]!.y]]
  for (let i = 0; i < spans; i++) {
    const j = (i + 1) % n
    const P = K[i]!; const Q = K[j]!
    const chord = Math.hypot(Q.x - P.x, Q.y - P.y)
    const m = [i, j].map(knot => {
      const { dir, R } = direction(K, knot, closed)
      if (dir === undefined) return [(Q.x - P.x) * k, (Q.y - P.y) * k] as const // collinear: chord × k along the chord
      const size = 4 * R * Math.tan(2 * Math.asin(Math.min(1, chord / (2 * R))) / 4) * k
      return [dir[0] * size, dir[1] * size] as const
    })
    const [m1, m2] = [m[0]!, m[1]!]
    // Hermite: p(t) = P + m1 t + (3d − 2m1 − m2) t² + (m1 + m2 − 2d) t³
    const co = ([[P.x, Q.x], [P.y, Q.y]] as const).map(([p, q], a) => [p, m1[a as 0]!, 3 * (q - p) - 2 * m1[a as 0]! - m2[a as 0]!, m1[a as 0]! + m2[a as 0]! - 2 * (q - p)])
    // |p''| is greatest at an end of the span; a chord over a step h strays at most h²/8 of it.
    const bend = Math.max(Math.hypot(2 * co[0]![2]!, 2 * co[1]![2]!), Math.hypot(2 * co[0]![2]! + 6 * co[0]![3]!, 2 * co[1]![2]! + 6 * co[1]![3]!))
    const steps = Math.max(1, Math.ceil(Math.sqrt(bend / (8 * SAGITTA))))
    for (let q = 1; q <= steps; q++) {
      if (closed && i === spans - 1 && q === steps) break
      const t = q / steps
      path.push(co.map(([a, b, e, d]) => a! + t * (b! + t * (e! + t * d!))) as unknown as Vec)
    }
  }
  return { strokes: [{ path, closed, width }], areas: [] }
}

/** The tangent's direction at a knot and the radius it is measured on; no direction = collinear. */
function direction (K: Pt[], i: number, closed: boolean): { dir?: Vec, R: number } {
  const n = K.length
  const pivot = closed ? i : Math.min(Math.max(i, 1), n - 2)
  const a = K[(pivot - 1 + n) % n]!; const b = K[pivot]!; const c = K[(pivot + 1) % n]!
  const at = K[i]!
  let C: Pt
  if (a.x === c.x && a.y === c.y) {
    if (a.x === b.x && a.y === b.y) return { R: Infinity }
    C = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  } else {
    const bx = b.x - a.x; const by = b.y - a.y; const cx = c.x - a.x; const cy = c.y - a.y
    const d = 2 * (bx * cy - by * cx)
    const longest = Math.max(Math.hypot(bx, by), Math.hypot(cx, cy), Math.hypot(c.x - b.x, c.y - b.y))
    if (Math.abs(d) < 1e-12 * longest * longest) return { R: Infinity }
    const B2 = bx * bx + by * by; const C2 = cx * cx + cy * cy
    C = { x: a.x + (cy * B2 - by * C2) / d, y: a.y + (bx * C2 - cx * B2) / d }
  }
  const R = Math.hypot(at.x - C.x, at.y - C.y)
  const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 0 ? -1 : 1
  return { dir: [-(at.y - C.y) / R * turn, (at.x - C.x) / R * turn], R }
}

// ---------------------------------------------------------------- items (FR §11.1, §11.5, §11.8)

function drawItem (doc: Loaded, it: Rec): DrawnOutline {
  const kinds: Record<string, (w: number, l: number, at: Rec) => DrawnOutline> = {
    oblong: drawOblong,
    grid: drawGrid,
    trapezoid: drawTrapezoid,
    ellipse: (w, l, at) => drawEllipse(w, l, at, doc.version),
    image: drawImage
  }
  const type = it.itemType
  if (typeof type !== 'string' || !Object.hasOwn(kinds, type)) return no(`${JSON.stringify(type)} is not a kind drawn here`)
  const w = num(it, 'width'); const l = num(it, 'length')
  if (w <= 0 || l <= 0) return no('a width or length of 0 or less (answer 35)')
  const attrs = it.itemAttributes === undefined ? {} : it.itemAttributes
  if (!isRec(attrs)) return no('itemAttributes is not an object')
  const own = kinds[type]!(w, l, attrs)
  const x = num(it, 'x'); const y = num(it, 'y'); const angle = num(it, 'angle')
  const c = Math.cos(angle); const s = Math.sin(angle)
  const put = (p: Vec): Vec => [x + p[0] * c - p[1] * s, y + p[0] * s + p[1] * c]
  return { strokes: own.strokes.map(k => ({ ...k, path: k.path.map(put) })), areas: own.areas.map(r => r.map(put)) }
}

/** `fillOpacity` is a switch: 0 is no fill, anything above it is (FR §11.5). */
const filled = (at: Rec): boolean => atLeast0(at, 'fillOpacity') > 0

function shape (ring: Vec[], lineWidth: number, fill: boolean): DrawnOutline {
  return { strokes: lineWidth > 0 ? [{ path: ring, closed: true, width: lineWidth }] : [], areas: fill ? [ring] : [] }
}
function noRoom (lineWidth: number, size: number): void {
  if (lineWidth >= size) no('an outline as wide as the shape, or wider (open question 85)')
}
const box = (hw: number, hl: number): Vec[] => [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]]

/** Steps for an arc: how many equal pieces keep every chord within SAGITTA. */
const pieces = (r: number, sweep: number): number => Math.max(1, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(0, 1 - SAGITTA / r)))))

function drawOblong (w: number, l: number, at: Rec): DrawnOutline {
  const lw = atLeast0(at, 'lineWidth')
  noRoom(lw, Math.min(w, l))
  const r = Math.min(atLeast0(at, 'cornerRadius', 0), Math.min(w, l) / 2)
  const hw = (w - lw) / 2; const hl = (l - lw) / 2 // the outline lies inside the box
  if (r === 0) return shape(box(hw, hl), lw, filled(at))
  if (r < lw) return no('a corner radius smaller than the outline: how its inner corner is drawn is not settled')
  const m = r - lw / 2 // measured: the outer edge has the stored radius, the inner edge r − lineWidth
  const ring: Vec[] = []
  const n = pieces(m, Math.PI / 2)
  for (const [cx, cy, from] of [[hw - m, -hl + m, -1], [hw - m, hl - m, 0], [-hw + m, hl - m, 1], [-hw + m, -hl + m, 2]] as const) {
    for (let i = 0; i <= n; i++) {
      const a = (from + i / n) * Math.PI / 2
      ring.push([cx + m * Math.cos(a), cy + m * Math.sin(a)])
    }
  }
  // Two corners of a fully rounded side meet in one point.
  const clean = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-12 })
  return shape(clean, lw, filled(at))
}

function drawGrid (w: number, l: number, at: Rec): DrawnOutline {
  const lw = atLeast0(at, 'lineWidth')
  noRoom(lw, Math.min(w, l))
  const count = (key: string): number => {
    const v = num(at, key, 3)
    return Number.isInteger(v) && v >= 1 && v <= 100 ? v : no(`${key} is not a whole number from 1 to 100`)
  }
  const cols = count('columns'); const rows = count('rows')
  const own = at.differentInnerLines
  if (own !== undefined && typeof own !== 'boolean') return no('differentInnerLines is not true or false')
  const iw = own === true ? atLeast0(at, 'innerLineWidth') : lw
  const result = shape(box((w - lw) / 2, (l - lw) / 2), lw, filled(at))
  if (cols * rows === 1) return result
  if (iw === 0) return no('inner lines of no width (open question 85)')
  // Measured: inner lines run between the outline's inner edges. Their spacing fits both an even
  // division of the outline's middle and equal clear cells; those differ when the widths do.
  const places = (size: number, n: number): number[] => Array.from({ length: n - 1 }, (_, k) => {
    const i = k + 1
    const even = (size - lw) * (i / n - 0.5)
    const clear = -size / 2 + lw - iw / 2 + i * (size - 2 * lw + iw) / n
    if (Math.abs(even - clear) > SAME) no('inner lines of another width than the outline: which of two spacings the app uses is not settled')
    return even
  })
  const hw = w / 2 - lw; const hl = l / 2 - lw
  if (hw <= 0 || hl <= 0) return no('the outline leaves no room for inner lines')
  const inner: Stroke[] = [
    ...places(w, cols).map(x => ({ path: [[x, -hl], [x, hl]] as Vec[], closed: false, width: iw })),
    ...places(l, rows).map(y => ({ path: [[-hw, y], [hw, y]] as Vec[], closed: false, width: iw }))]
  return { strokes: [...result.strokes, ...inner], areas: result.areas }
}

function drawTrapezoid (w: number, l: number, at: Rec): DrawnOutline {
  const lw = atLeast0(at, 'lineWidth')
  const form = at.form
  if (form !== 'trapezoid' && form !== 'triangle' && form !== 'parallelogram') return no(`form ${JSON.stringify(form)}`)
  const top = form === 'triangle' ? 0 : form === 'parallelogram' ? w : atLeast0(at, 'topWidth')
  const off = at.symmetric === true ? 0 : num(at, 'topOffset')
  // x, y is the centre of the bounding box (FR §11.1), so the base moves when the top overhangs.
  const lo = Math.min(-w / 2, off - top / 2); const hi = Math.max(w / 2, off + top / 2); const mid = (lo + hi) / 2
  const edge: Vec[] = [[-w / 2 - mid, -l / 2], [w / 2 - mid, -l / 2], [off + top / 2 - mid, l / 2]]
  if (top > 0) edge.push([off - top / 2 - mid, l / 2])
  inset(edge, lw) // the inner edge must exist
  return shape(inset(edge, lw / 2), lw, filled(at)) // measured: the outline lies inside
}

/** A convex ring, anticlockwise, with every side moved in by d. */
function inset (ring: Vec[], d: number): Vec[] {
  if (d === 0) return ring
  const n = ring.length
  const sides = ring.map((p, i) => {
    const q = ring[(i + 1) % n]!; const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    const ux = (q[0] - p[0]) / len; const uy = (q[1] - p[1]) / len
    return { px: p[0] - uy * d, py: p[1] + ux * d, ux, uy }
  })
  const out = sides.map((s, i): Vec => {
    const r = sides[(i - 1 + n) % n]!
    const t = ((s.px - r.px) * s.uy - (s.py - r.py) * s.ux) / (r.ux * s.uy - r.uy * s.ux)
    return [r.px + r.ux * t, r.py + r.uy * t]
  })
  out.forEach((p, i) => {
    const q = out[(i + 1) % n]!; const s = sides[i]!
    if (!((q[0] - p[0]) * s.ux + (q[1] - p[1]) * s.uy > 0)) no('the outline leaves no room inside the shape (open question 85)')
  })
  return out
}

function drawEllipse (w: number, l: number, at: Rec, version: number): DrawnOutline {
  const lw = atLeast0(at, 'lineWidth')
  // Version 2's step writes "centered" where the key is absent; after it, absent is "inside".
  const place = at.outlinePosition ?? (Object.hasOwn(at, 'outlinePosition') ? null : version < 2 ? 'centered' : 'inside')
  const out = place === 'inside' ? -lw / 2 : place === 'centered' ? 0 : place === 'outside' ? lw / 2 : no(`outlinePosition ${JSON.stringify(place)}`)
  const from = num(at, 'angleStart'); const to = num(at, 'angleEnd')
  const sweep = Math.min(360, Math.max(-360, to - from))
  const a = w / 2; const b = l / 2
  if (lw > 0 && place !== 'outside') noRoom(place === 'inside' ? lw : lw / 2, Math.min(a, b))
  const round = Math.abs(a - b) <= SAME
  if (sweep === 0 || Math.abs(sweep) === 360) {
    // Measured: the outline is a band of even width along the ellipse, so its middle is the curve
    // at a constant distance from the ellipse, not a smaller ellipse.
    const tightest = Math.min(a, b) ** 2 / Math.max(a, b)
    if (!round && (place === 'inside' ? lw : place === 'centered' ? lw / 2 : 0) >= tightest) return no('the outline is wider than the ellipse\'s tightest bend')
    const n = pieces(Math.max(a, b) + Math.max(0, out), 2 * Math.PI)
    const ring = Array.from({ length: n }, (_, i): Vec => {
      const t = i / n * 2 * Math.PI; const c = Math.cos(t); const s = Math.sin(t)
      const len = Math.hypot(b * c, a * s)
      return [a * c + out * b * c / len, b * s + out * a * s / len]
    })
    return shape(ring, lw, filled(at))
  }
  if (!round) return no('part of an ellipse that is not a circle (open question 91)')
  const r = a + out
  const n = pieces(r, sweep * Math.PI / 180)
  const arc = Array.from({ length: n + 1 }, (_, i): Vec => {
    const t = (from + sweep * i / n) * Math.PI / 180
    return [r * Math.cos(t), r * Math.sin(t)]
  })
  // The outline is the arc alone; a fill is closed by the chord, which has no outline (measured).
  return { strokes: lw > 0 ? [{ path: arc, closed: false, width: lw }] : [], areas: filled(at) ? [arc] : [] }
}

function drawImage (w: number, l: number, at: Rec): DrawnOutline {
  if (typeof at.imageId !== 'string' || at.imageId === '') return no('no imageId: a placeholder is drawn')
  const fit = at.fit === undefined ? 'contain' : at.fit
  const positive = (key: string): number => { const v = num(at, key, 1); return v > 0 ? v : no(`${key} is not above 0 (open question 88)`) }
  let size: Vec
  if (fit === 'stretch') size = [w, l]
  else if (fit === 'contain') {
    const ratio = positive('aspectRatio')
    size = ratio > w / l ? [w, w / ratio] : [l * ratio, l]
  } else if (fit === 'scaled') {
    const across = w * positive('scaleFactor')
    size = [across, across / positive('aspectRatio')]
  } else return no(`fit ${JSON.stringify(fit)}`)
  return { strokes: [], areas: [box(size[0] / 2, size[1] / 2)] }
}
