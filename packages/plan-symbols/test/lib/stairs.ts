// Staircase helpers for the tests, written from the stair rules, not from
// the builder: which walks the coincidence check covers (decided from the
// inputs alone), the properties every drawing must have, and the comparison
// of a drawing with its reflection.

import type { LinePrimitive, OfpStairSegment, Primitive, StairDrawing, Vec } from '../../src/index.ts'
import { coincidences, describeCoincidence } from './coincidence.ts'

export interface Walk { width: number, segments: OfpStairSegment[] }

const isTurn = (s: OfpStairSegment): boolean => s.turn === 'left' || s.turn === 'right'

/** A turn's angle after the angle rule: absent 90; (0, 0.01) raised to
 *  0.01; at or below 0, above 90 or not finite, 90. */
export function ruledAngle (a: number | undefined): number {
  if (a === undefined || !Number.isFinite(a) || a <= 0 || a > 90) return 90
  return Math.max(a, 0.01)
}

/** The running total of the turns (left +, right −), the start's 0 first. */
export function headings (segments: readonly OfpStairSegment[]): number[] {
  const out = [0]
  let total = 0
  for (const s of segments) {
    if (!isTurn(s)) continue
    total += (s.turn === 'left' ? 1 : -1) * ruledAngle(s.angle)
    out.push(total)
  }
  return out
}

/** The coincidence check's scope: the heading's spread stays within 180°. */
export function inScope (segments: readonly OfpStairSegment[]): boolean {
  const h = headings(segments)
  return Math.max(...h) - Math.min(...h) <= 180 + 1e-9
}

/** Whether the segment is drawn: a straight segment shorter than 1e-6 m is
 *  not. Every segment these tests generate is otherwise valid. */
export function drawnSegment (s: OfpStairSegment): boolean {
  return isTurn(s) || (s.length ?? 0) >= 1e-6
}

export const mirrorWalk = (w: Walk): Walk => ({
  width: w.width,
  segments: w.segments.map(s => isTurn(s) ? { ...s, turn: s.turn === 'left' ? 'right' : 'left' } : s)
})

const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y)
const cross = (a: Vec, b: Vec, c: Vec): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/** Inside the polygon, or within `tol` of its boundary. */
export function insidePolygon (p: Vec, poly: readonly Vec[], tol: number): boolean {
  let odd = false
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const l = dist(a, b)
    const t = l === 0 ? 0 : ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (l * l)
    const q = { x: a.x + (b.x - a.x) * Math.min(1, Math.max(0, t)), y: a.y + (b.y - a.y) * Math.min(1, Math.max(0, t)) }
    if (dist(p, q) <= tol) return true
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) odd = !odd
  }
  return odd
}

function properlyCross (a: Vec, b: Vec, c: Vec, d: Vec, tol: number): boolean {
  const l1 = dist(a, b)
  const l2 = dist(c, d)
  if (l1 === 0 || l2 === 0) return false
  const d1 = cross(a, b, c) / l1
  const d2 = cross(a, b, d) / l1
  const d3 = cross(c, d, a) / l2
  const d4 = cross(c, d, b) / l2
  return ((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) && ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol))
}

/** Simple: no two edges that are not neighbours cross. */
export function simplePolygon (poly: readonly Vec[], tol: number): boolean {
  const n = poly.length
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (properlyCross(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n], tol)) return false
    }
  }
  return true
}

const lines = (d: StairDrawing): LinePrimitive[] => d.primitives.filter((p): p is LinePrimitive => p.kind === 'line')
const travelParts = (d: StairDrawing): Primitive[] => d.primitives.filter(p => p.part === 'travel')

function scaleOf (d: StairDrawing): number {
  let m = 1
  for (const o of d.outlines) for (const p of o ?? []) m = Math.max(m, Math.abs(p.x), Math.abs(p.y))
  return m
}

/** Every property of a drawn staircase, as messages; [] when it has them
 *  all. `inScope` adds the coincidence check and the per-segment line
 *  counts, which a walk that crosses itself may legitimately break. */
export function stairProblems (walk: Walk, d: StairDrawing, options: { coincidence: boolean, perSegment: boolean }): string[] {
  const out: string[] = []
  const segs = walk.segments
  const drawn = segs.map(drawnSegment)
  if (!drawn.some(x => x)) {
    if (d.primitives.length !== 0 || d.outlines.length !== 0 || d.travel.length !== 0) out.push('nothing drawn, but the drawing is not empty')
    if (d.notes.filter(n => n.code === 'not-drawn').length !== 1) out.push('nothing drawn, but no single not-drawn note')
    return out
  }
  const tol = 1e-8 * scaleOf(d)
  if (d.primitives.length === 0) out.push('empty drawing')
  if (d.notes.some(n => n.code === 'not-drawn')) out.push('a not-drawn note on a drawn staircase')
  if (d.outlines.length !== segs.length) out.push(`${d.outlines.length} outlines for ${segs.length} segments`)
  d.outlines.forEach((o, i) => {
    if (!drawn[i] && o !== null) out.push(`segment ${i} is not drawn but has an outline`)
    if (o === null) return
    if (o.length < 3) out.push(`segment ${i}: outline of ${o.length} points`)
    for (let k = 0; k < o.length; k++) if (dist(o[k], o[(k + 1) % o.length]) === 0) out.push(`segment ${i}: repeated vertex`)
    if (!simplePolygon(o, tol)) out.push(`segment ${i}: outline crosses itself`)
  })
  // Each segment's entry edge lies on the previous exit or top edge, centred
  // on it. A segment drawn with no outline (degenerate in width) breaks the
  // chain, so the next one is not compared.
  let previous: { a: Vec, b: Vec } | null = null
  segs.forEach((s, i) => {
    if (!drawn[i]) return
    const o = d.outlines[i]
    if (o === null) { previous = null; return }
    const entry = { a: o[0], b: o[1] }
    if (previous !== null) {
      const p: { a: Vec, b: Vec } = previous
      const l = dist(p.a, p.b)
      const off = (q: Vec): number => Math.abs(cross(p.a, p.b, q)) / l
      if (l > 0 && (off(entry.a) > tol || off(entry.b) > tol)) out.push(`segment ${i}: entry edge not on the previous edge`)
      const m1 = { x: (entry.a.x + entry.b.x) / 2, y: (entry.a.y + entry.b.y) / 2 }
      const m0 = { x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 }
      if (dist(m0, m1) > tol) out.push(`segment ${i}: entry edge not centred on the previous edge (${dist(m0, m1)})`)
    }
    previous = isTurn(s) ? { a: o[o.length - 1], b: o[0] } : { a: o[2], b: o[3] }
  })
  // The direction of travel.
  const t = d.travel
  if (t.length < 2) out.push('no travel line')
  else {
    if (t[0].x !== 0 || t[0].y !== 0) out.push('travel does not start at (0, 0)')
    for (let k = 1; k < t.length; k++) if (dist(t[k], t[k - 1]) === 0) out.push('travel repeats a vertex')
  }
  const tp = travelParts(d)
  if (tp.length > 2) out.push(`${tp.length} travel primitives`)
  const union = d.outlines.filter((o): o is Vec[] => o !== null)
  if (tp.length === 2 && tp[1].kind === 'polyline') {
    for (const q of tp[1].points) if (!union.some(o => insidePolygon(q, o, tol))) out.push(`arrowhead point (${q.x}, ${q.y}) outside the outlines`)
  }
  // Tread lines: inside their own segment, and as many as the segment has.
  const treads = lines(d).filter(l => l.part === 'tread')
  for (const l of treads) {
    if (l.segment === undefined) { out.push('a tread with no segment'); continue }
    const o = d.outlines[l.segment]
    if (o === null || o === undefined) { out.push(`a tread of segment ${l.segment}, which has no outline`); continue }
    if (!insidePolygon(l.from, o, tol) || !insidePolygon(l.to, o, tol)) out.push(`a tread of segment ${l.segment} outside its outline`)
  }
  for (const l of lines(d)) if (l.part === 'outline' && l.join === true) out.push('an outline line marked join')
  if (options.perSegment) {
    segs.forEach((s, i) => {
      const n = treads.filter(l => l.segment === i).length
      const o = d.outlines[i]
      const risers = Math.round(s.risers ?? 0)
      const want = !drawn[i] || o === null ? 0 : s.type === 'flight' ? risers - 1 : s.type === 'winder' ? risers - 1 : 0
      if (n !== want) out.push(`segment ${i} (${s.type}): ${n} tread lines, not ${want}`)
    })
  }
  if (options.coincidence) for (const c of coincidences(d.primitives)) out.push(`coincide: ${describeCoincidence(c)}`)
  return out
}

const mirror = (p: Vec): Vec => ({ x: -p.x, y: p.y })
const near = (a: Vec, b: Vec, tol: number): boolean => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol

/** Equal as cyclic sequences, up to rotation and reversal. */
export function sameCycle (a: readonly Vec[], b: readonly Vec[], tol: number): boolean {
  if (a.length !== b.length) return false
  const n = a.length
  for (const dir of [1, -1]) {
    for (let s = 0; s < n; s++) {
      let ok = true
      for (let k = 0; k < n && ok; k++) ok = near(a[k], b[((s + dir * k) % n + n) % n], tol)
      if (ok) return true
    }
  }
  return false
}

/** Differences between `a` reflected in x = 0 and `b`: outlines as cycles,
 *  lines as multisets of undirected segments per part, the travel line in
 *  order, the arrowhead as a set of points; [] when equal. */
export function reflectionProblems (a: StairDrawing, b: StairDrawing, tol = 1e-9): string[] {
  const out: string[] = []
  if (a.outlines.length !== b.outlines.length) out.push('outline counts differ')
  a.outlines.forEach((o, i) => {
    const q = b.outlines[i]
    if ((o === null) !== (q === null || q === undefined)) out.push(`outline ${i}: drawn in one only`)
    else if (o !== null && q !== null && q !== undefined && !sameCycle(o.map(mirror), q, tol)) out.push(`outline ${i} differs`)
  })
  const left = lines(b).map(l => l)
  for (const l of lines(a)) {
    const f = mirror(l.from)
    const t = mirror(l.to)
    const k = left.findIndex(m => m.part === l.part && ((near(f, m.from, tol) && near(t, m.to, tol)) || (near(f, m.to, tol) && near(t, m.from, tol))))
    if (k < 0) out.push(`${l.part} (${l.from.x}, ${l.from.y})–(${l.to.x}, ${l.to.y}) has no reflection`)
    else left.splice(k, 1)
  }
  for (const m of left) out.push(`${m.part} (${m.from.x}, ${m.from.y})–(${m.to.x}, ${m.to.y}) is not a reflection`)
  if (a.travel.length !== b.travel.length || !a.travel.every((p, i) => near(mirror(p), b.travel[i], tol))) out.push('travel differs')
  const ha = travelParts(a)[1]
  const hb = travelParts(b)[1]
  if ((ha === undefined) !== (hb === undefined)) out.push('arrowhead in one only')
  else if (ha !== undefined && hb !== undefined && ha.kind === 'polyline' && hb.kind === 'polyline') {
    if (!ha.points.every(p => hb.points.some(q => near(mirror(p), q, tol)))) out.push('arrowhead differs')
  }
  return out
}

/** The in-range generator: 1–6 segments; flights of 1–200 risers; lengths
 *  0.01–3 m; widths 0.01–5 m; turns left and right at 1–2°, 1°, 30°, 45°,
 *  60°, 90° and random 1–90°; winders of 1–200 risers; exit widths at,
 *  inside, beyond and below their limits. */
export function inRangeWalk (random: () => number): Walk {
  const R = (a: number, b: number): number => a + (b - a) * random()
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]
  const width = R(0.01, 5)
  const n = 1 + Math.floor(random() * 6)
  const segments: OfpStairSegment[] = []
  let entry: number | null = null
  for (let i = 0; i < n; i++) {
    const kind = pick(['flight', 'flight', 'landing', 'turn', 'winder'])
    const own = random() < 0.5 ? undefined : R(0.01, 5)
    if (kind === 'flight') {
      segments.push({ type: 'flight', risers: 1 + Math.floor(random() * 200), length: R(0.01, 3), ...(own !== undefined ? { width: own } : {}) })
      entry = own ?? width
    } else if (kind === 'landing') {
      segments.push({ type: 'landing', turn: 'none', length: R(0.01, 3), ...(own !== undefined ? { width: own } : {}) })
      entry = own ?? width
    } else {
      const angle = pick([R(1, 2), 1, 30, 45, 60, 90, R(1, 90)])
      const enter: number = entry ?? own ?? width
      const c = Math.cos(angle * Math.PI / 180)
      let w = own
      const u = random()
      if (c > 1e-12) {
        if (u < 0.15) w = enter / c
        else if (u < 0.3) w = enter * c
        else if (u < 0.4) w = enter / c * R(1, 2)
        else if (u < 0.5) w = enter * c * R(0.3, 1)
        else if (u < 0.6) w = enter / c - R(0, 1e-4)
        else if (u < 0.7) w = enter * c + R(0, 1e-4)
      }
      if (w !== undefined && w < 0.01) w = 0.01
      segments.push({
        type: kind === 'turn' ? 'landing' : 'winder',
        turn: pick(['left', 'right']),
        angle,
        ...(kind === 'winder' ? { risers: 1 + Math.floor(random() * 200) } : {}),
        ...(w !== undefined ? { width: w } : {})
      })
      let exit: number = w ?? width
      if (c > 1e-12) exit = Math.min(Math.max(exit, enter * c), enter / c)
      entry = exit
    }
  }
  return { width, segments }
}

/** The below-range generator: lengths 1e-7–0.01 m (a tenth under 1e-6),
 *  widths 1e-6–0.01 m, turns 0.001–1°. */
export function belowRangeWalk (random: () => number): Walk {
  const R = (a: number, b: number): number => a + (b - a) * random()
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]
  const length = (): number => random() < 0.1 ? R(1e-7, 1e-6) : R(1e-6, 0.01)
  const width = R(1e-6, 0.01)
  const n = 1 + Math.floor(random() * 6)
  const segments: OfpStairSegment[] = []
  for (let i = 0; i < n; i++) {
    const kind = pick(['flight', 'flight', 'landing', 'turn', 'winder'])
    const own = random() < 0.5 ? undefined : R(1e-6, 0.01)
    const w = own !== undefined ? { width: own } : {}
    if (kind === 'flight') segments.push({ type: 'flight', risers: 1 + Math.floor(random() * 200), length: length(), ...w })
    else if (kind === 'landing') segments.push({ type: 'landing', turn: 'none', length: length(), ...w })
    else segments.push({ type: kind === 'turn' ? 'landing' : 'winder', turn: pick(['left', 'right']), angle: R(0.001, 1), ...(kind === 'winder' ? { risers: 1 + Math.floor(random() * 200) } : {}), ...w })
  }
  return { width, segments }
}
