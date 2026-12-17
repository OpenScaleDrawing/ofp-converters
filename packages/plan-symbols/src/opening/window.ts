// Windows in the gap frame. With no wall widths, SimpleDraw's window: boxes
// for uprights and two glass lines per pane, 0.1 m deep on the reference
// line. With wall widths, a window drawn into its wall: upright lines across
// it, glass kept clear of the faces, casement and pivot panes swung, sliding
// panes on tracks; and in a wall too thin for glass, short frame ticks.

import { runSymbol } from '../drawing.ts'
import { clamp, EPS } from '../geometry.ts'
import {
  clampedNumber, isRecord, optionalEnum, optionalNumber, readCount, readJambs, type Jambs,
  type Report, requireNumber, Unusable
} from '../guard.ts'
import { INTERIOR_WIDTH, type Paint, resolvePaint } from '../paint.ts'
import type { Primitive, SymbolDrawing, SymbolPaint, Vec, WindowOperation, WindowParams } from '../types.ts'
import { ARC_MIN, arrowStrokes, CLEARANCE, DEFAULT_WIDTH, splitAtWall, zoneOf } from './door.ts'
import { interiorStyle, normalStyle } from './leaf.ts'
import { flagBeyond, regionBoxes } from './region.ts'
import { type Frame, KEEP, resolveSketch, Sketch, type Style } from './sketch.ts'

export const WINDOW_OPERATIONS: readonly WindowOperation[] = ['fixed', 'sideHung', 'topHung', 'bottomHung',
  'tiltAndTurn', 'pivot', 'sliding', 'verticalSliding']

/** SimpleDraw's window proportions. */
const UPRIGHT = 0.05
const UPRIGHT_DEPTH = 0.1
/** An upright's edge lines sit this far inside it. */
const UPRIGHT_INSET = 0.005
/** A casement pane band in a deep wall. */
const BAND = 0.05
/** The sliding and casement bands keep this far inside the faces. */
const BAND_MARGIN = 0.015

export interface WindowSpec {
  width: number
  n: number
  /** null: SimpleDraw's window on the line. */
  walls: { L: number, R: number } | null
  c0: number
  op: WindowOperation
  f: number
  s: 1 | -1
  e: 1 | -1
  jambs: Jambs
  sillLines: boolean
}

function readWindowParams (r: Report, x: unknown, sillLines: boolean): WindowSpec {
  if (!isRecord(x)) {
    r.note('invalid-value', 'The window settings are not an object, so nothing is drawn.')
    throw new Unusable('params')
  }
  const width = requireNumber(r, x.width, 'width', { positive: true, length: true })
  const n = readCount(r, x.segments, 'segments', { zeroAllowed: true })
  const given = x.insideWidth !== undefined || x.outsideWidth !== undefined
  const R = optionalNumber(r, x.insideWidth, 'insideWidth', 0, { length: true })
  const L = optionalNumber(r, x.outsideWidth, 'outsideWidth', 0, { length: true })
  let c0 = optionalNumber(r, x.offset, 'offset', 0)
  if (Math.abs(c0) > 1e6) c0 = Math.sign(c0) * 1e6
  const hingeEnd = optionalEnum(r, x.hingeEnd, 'hingeEnd', ['start', 'end'] as const, 'start')
  const swingSide = optionalEnum(r, x.swingSide, 'swingSide', ['left', 'right'] as const, 'left')
  return {
    width,
    n,
    walls: given ? { L, R } : null,
    c0,
    op: optionalEnum(r, x.operation, 'operation', WINDOW_OPERATIONS, 'fixed'),
    f: clampedNumber(r, x.openFraction, 'openFraction', 0, 0, 1),
    s: swingSide === 'left' ? 1 : -1,
    e: hingeEnd === 'start' ? -1 : 1,
    jambs: readJambs(r, x.jambs, 'jambs'),
    sillLines
  }
}

/** SimpleDraw's window: each upright a 0.05 by 0.1 box, drawn inside its
 *  edge (as SimpleDraw strokes it inside), and two glass lines per pane. */
function simpleDrawWindow (sk: Sketch, sp: WindowSpec, paint: Paint): void {
  const W = sp.width / 2
  const pane = (sp.width - (sp.n + 1) * UPRIGHT) / sp.n
  const step = pane + UPRIGHT
  const h = UPRIGHT_DEPTH / 2 - UPRIGHT_INSET
  for (let i = 0; i <= sp.n && !sk.full; i++) {
    const x = -W + i * step
    const x0 = x + UPRIGHT_INSET
    const x1 = x + UPRIGHT - UPRIGHT_INSET
    sk.outline([{ x: x0, y: -h }, { x: x1, y: -h }, { x: x1, y: h }, { x: x0, y: h }], KEEP.upright, 'frame', sk.mark(), normalStyle(paint))
  }
  if (!(pane > EPS)) return
  for (let i = 0; i < sp.n && !sk.full; i++) {
    const x0 = -W + i * step + UPRIGHT
    for (const y of [CLEARANCE, -CLEARANCE]) sk.seg({ x: x0, y }, { x: x0 + pane, y }, KEEP.glass, 'glass', sk.mark(), interiorStyle(paint))
  }
}

type Look = 'closed' | 'casement' | 'sliding' | 'slidingOne'

/** Draws a window with its wall into a new sketch. */
function walledWindow (sk: Sketch, sp: WindowSpec, paint: Paint, frame: Frame): void {
  const { n, s, e, f } = sp
  const { L, R } = sp.walls as { L: number, R: number }
  const W = sp.width / 2
  const T = L + R
  const mid = (L - R) / 2
  const u = Math.min(UPRIGHT, sp.width / (2 * n + 1))
  const pane = (sp.width - (n + 1) * u) / n
  const xs = Array.from({ length: n + 1 }, (_, i) => -W + i * (u + pane))
  const twoLines = u >= 0.03 - EPS
  const linesOf = (i: number): number[] => twoLines ? [xs[i] + UPRIGHT_INSET, xs[i] + u - UPRIGHT_INSET] : [xs[i] + u / 2]
  const innerLine = (i: number): number => i === 0 ? linesOf(0)[linesOf(0).length - 1] : linesOf(n)[0]
  const sills = sp.sillLines && T >= 0.015 - EPS
  const thin = T < 0.024 - EPS
  const middles = u >= 0.01 - EPS
  const nearJamb = (x: number): boolean => (frame.jambs.start && x + W < CLEARANCE - EPS) || (frame.jambs.end && W - x < CLEARANCE - EPS)
  const c = clamp(sp.c0, -R + 2 * CLEARANCE, L - 2 * CLEARANCE)

  // Which look the operation and the wall allow.
  const casementBand: [number, number] = T >= 0.08 - EPS ? [c - BAND / 2, c + BAND / 2] : [-R + BAND_MARGIN, L - BAND_MARGIN]
  const B = Math.min(T - 0.03, Math.max(0.05, 0.02 * n))
  const track = B / n
  let look: Look = 'closed'
  if ((sp.op === 'sideHung' || sp.op === 'tiltAndTurn' || sp.op === 'pivot') && f > EPS && casementBand[1] - casementBand[0] >= 0.01 - EPS) look = 'casement'
  if (sp.op === 'sliding' && track >= 0.02 - EPS) {
    if (n >= 2) look = 'sliding'
    else if (f > EPS) look = 'slidingOne'
  }

  if (sills) for (const y of [L, -R]) sk.seg({ x: -W, y }, { x: W, y }, KEEP.sill, 'sill', sk.mark(), normalStyle(paint))

  // Uprights: their edge lines across the wall, or one line when narrow; a
  // line within 0.02 of a drawn jamb is left to the jamb; in a wall too thin
  // for glass the outer uprights are short ticks.
  const drawn: Array<{ x: number, upright: number }> = []
  for (let i = 0; i <= n && !sk.full; i++) {
    const outer = i === 0 || i === n
    if (!outer && (!middles || look === 'sliding' || look === 'slidingOne')) continue
    const mark = sk.mark()
    if (thin && outer) {
      const x = innerLine(i)
      sk.seg({ x, y: mid - CLEARANCE }, { x, y: mid + CLEARANCE }, KEEP.upright, 'frame', mark, normalStyle(paint))
      continue
    }
    if (!(T > EPS)) continue
    for (const x of linesOf(i)) {
      if (nearJamb(x)) continue
      sk.seg({ x, y: -R }, { x, y: L }, KEEP.upright, 'frame', mark, normalStyle(paint))
      drawn.push({ x, upright: i })
    }
  }

  if (look === 'closed') {
    const ys: number[] = []
    if (T >= 0.08 - EPS) ys.push(c + CLEARANCE, c - CLEARANCE)
    else if (T >= 0.024 - EPS && !(sills && T < 2 * CLEARANCE - EPS)) ys.push(mid)
    // Glass runs from one upright's drawn line to the next upright's; from
    // the jamb where an outer upright's line is left to it.
    const bounds = [...drawn]
    if (!drawn.some(d => d.upright === 0)) bounds.unshift({ x: -W, upright: 0 })
    if (!drawn.some(d => d.upright === n)) bounds.push({ x: W, upright: n })
    for (const y of ys) {
      for (let i = 0; i + 1 < bounds.length && !sk.full; i++) {
        if (bounds[i].upright === bounds[i + 1].upright) continue
        sk.seg({ x: bounds[i].x, y }, { x: bounds[i + 1].x, y }, KEEP.glass, 'glass', sk.mark(), interiorStyle(paint))
      }
    }
    return
  }

  if (look === 'casement') {
    const [b0, b1] = casementBand
    const g = b1 - b0
    const phi = f * Math.PI / 2
    for (let i = 0; i < n && !sk.full; i++) {
      const mark = sk.mark()
      const xa = i === 0 ? innerLine(0) : linesOf(i)[linesOf(i).length - 1]
      const xb = i + 1 === n ? innerLine(n) : linesOf(i + 1)[0]
      const length = xb - xa
      if (sp.op === 'pivot') {
        const cx = (xa + xb) / 2
        const cy = (b0 + b1) / 2
        const turn = s * phi
        const rot = (x: number, y: number): Vec => ({
          x: cx + (x - cx) * Math.cos(turn) - (y - cy) * Math.sin(turn),
          y: cy + (x - cx) * Math.sin(turn) + (y - cy) * Math.cos(turn)
        })
        sk.outline([rot(xa, b0), rot(xb, b0), rot(xb, b1), rot(xa, b1)], KEEP.leaf, 'pane', mark, normalStyle(paint))
        if (phi > ARC_MIN) {
          sk.arc({ x: cx, y: cy }, length / 2, 0, turn, 'swing', mark, normalStyle(paint))
          sk.arc({ x: cx, y: cy }, length / 2, Math.PI, turn, 'swing', mark, normalStyle(paint))
        }
        continue
      }
      const centre = (xa + xb) / 2
      const hingeLow = n === 1 ? e < 0 : Math.abs(centre) < 1e-9 ? e < 0 : centre < 0
      const pe = hingeLow ? -1 : 1
      const P = { x: hingeLow ? xa : xb, y: s > 0 ? b1 : b0 }
      const uu = { x: -pe * Math.cos(phi), y: s * Math.sin(phi) }
      const nrm = { x: -pe * Math.sin(phi), y: -s * Math.cos(phi) }
      const tip = { x: P.x + length * uu.x, y: P.y + length * uu.y }
      sk.outline([P, tip, { x: tip.x + g * nrm.x, y: tip.y + g * nrm.y }, { x: P.x + g * nrm.x, y: P.y + g * nrm.y }], KEEP.leaf, 'pane', mark, normalStyle(paint))
      if (phi > ARC_MIN) sk.arc(P, length, pe === 1 ? Math.PI : 0, -pe * s * phi, 'swing', mark, normalStyle(paint))
    }
    return
  }

  // Sliding: panes on their own tracks in a band between the outer uprights'
  // inner lines, the moving ones nearer the swing side; single lines on
  // shallow tracks, with the arrow beside the pane. One pane's arrow can run
  // past the jamb; its parts over the wall fill are painted for it.
  const Wp = innerLine(n)
  const cB = clamp(sp.c0, -R + BAND_MARGIN + B / 2, L - BAND_MARGIN - B / 2)
  const yS = s > 0 ? cB + B / 2 : cB - B / 2
  const lines = track < 0.025 - EPS
  const arrowWidth = Math.min(0.75 * paint.width, INTERIOR_WIDTH)
  const arrowSt: Style = { color: paint.stroke, width: arrowWidth, dash: paint.dash }
  const arrowInWall: Style = { color: paint.inWall, width: arrowWidth, dash: 'solid' }
  const arrow = (from: number, to: number, yc: number, mark: number): void => {
    const y = lines ? yc + s * track / 4 : yc
    const head = lines ? track / 2 : track
    for (const [a, b] of arrowStrokes(from, to, y, head, head / 2)) {
      for (const [p, q] of splitAtWall(a, b, frame)) {
        if (zoneOf({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, frame) === 'wall') sk.seg(p, q, KEEP.leaf, 'slideArrowInWall', mark, arrowInWall)
        else sk.seg(p, q, KEEP.leaf, 'slideArrow', mark, arrowSt)
      }
    }
  }
  if (look === 'slidingOne') {
    const mark = sk.mark()
    const ell = 2 * Wp
    const cx = e * f * ell
    const xa = cx - ell / 2
    const xb = cx + ell / 2
    const y0 = yS - s * track
    const yc = (yS + y0) / 2
    const ylo = Math.min(yS, y0)
    const yhi = Math.max(yS, y0)
    const edges: Array<[Vec, Vec]> = lines
      ? [[{ x: xa, y: yc }, { x: xb, y: yc }]]
      : [[{ x: xa, y: ylo }, { x: xb, y: ylo }], [{ x: xb, y: ylo }, { x: xb, y: yhi }], [{ x: xb, y: yhi }, { x: xa, y: yhi }], [{ x: xa, y: yhi }, { x: xa, y: ylo }]]
    const behind: Style = { color: paint.stroke, width: paint.width, dash: 'dashed' }
    const inWall: Style = { color: paint.inWall, width: paint.width, dash: 'dashed' }
    for (const [a, b] of edges) {
      for (const [p, q] of splitAt(a, b, [-Wp, Wp]).flatMap(([p0, q0]) => splitAtWall(p0, q0, frame))) {
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
        if (Math.abs(m.x) <= Wp + EPS) sk.seg(p, q, KEEP.leaf, 'pane', mark, normalStyle(paint))
        else if (zoneOf(m, frame) === 'wall') sk.seg(p, q, KEEP.leaf, 'paneInWall', mark, inWall)
        else sk.seg(p, q, KEEP.leaf, 'pane', mark, behind)
      }
    }
    if (f >= 0.5 - EPS) arrow(cx - e * ell / 2, -e * Wp, yc, mark)
    else arrow(cx + e * ell / 2, e * Wp + e * ell, yc, mark)
    return
  }
  const ell = 2 * Wp / n
  for (let j = n - 1; j >= 0 && !sk.full; j--) {
    const mark = sk.mark()
    const k = n - 1 - j
    const cx = e * (Wp - ell / 2 - (1 - f) * j * ell)
    const y0 = yS - s * k * track
    const y1 = yS - s * (k + 1) * track
    const yc = (y0 + y1) / 2
    const xa = cx - ell / 2
    const xb = cx + ell / 2
    if (lines) sk.seg({ x: xa, y: yc }, { x: xb, y: yc }, KEEP.leaf, 'pane', mark, normalStyle(paint))
    else sk.outline([{ x: xa, y: y0 }, { x: xb, y: y0 }, { x: xb, y: y1 }, { x: xa, y: y1 }], KEEP.leaf, 'pane', mark, normalStyle(paint))
    if (j === 0) continue
    if (f >= 0.5 - EPS) arrow(cx - e * ell / 2, e * (Wp - (j + 1) * ell), yc, mark)
    else arrow(cx + e * ell / 2, e * Wp, yc, mark)
  }
}

/** Splits a segment where it crosses the given x values. */
function splitAt (a: Vec, b: Vec, xs: readonly number[]): Array<[Vec, Vec]> {
  const ts = [0, 1]
  for (const x of xs) if ((a.x - x) * (b.x - x) < 0) ts.push((x - a.x) / (b.x - a.x))
  ts.sort((p, q) => p - q)
  const out: Array<[Vec, Vec]> = []
  const at = (t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  for (let i = 0; i + 1 < ts.length; i++) if (ts[i + 1] - ts[i] > 1e-12) out.push([at(ts[i]), at(ts[i + 1])])
  return out
}

function sketchWindow (sp: WindowSpec, paint: Paint): { sketch: Sketch, frame: Frame } {
  const sk = new Sketch()
  const W = sp.width / 2
  if (sp.walls === null) {
    simpleDrawWindow(sk, sp, paint)
    return { sketch: sk, frame: { W, L: 0, R: 0, jambs: { start: false, end: false } } }
  }
  const frame: Frame = { W, L: sp.walls.L, R: sp.walls.R, jambs: sp.jambs }
  walledWindow(sk, sp, paint, frame)
  return { sketch: sk, frame }
}

/** A window's primitives, flagged against its region: the gap and the same
 *  window closed. */
export function windowPrimitives (sp: WindowSpec, paint: Paint, report: Report): Primitive[] {
  if (sp.n === 0) {
    report.note('not-drawn', 'A window of no panes draws nothing.')
    return []
  }
  const { sketch, frame } = sketchWindow(sp, paint)
  const primitives = resolveSketch(sketch, frame, report)
  const closed = sketchWindow({ ...sp, f: 0 }, paint)
  const gap = { minX: -frame.W, minY: -frame.R, maxX: frame.W, maxY: frame.L }
  return flagBeyond(primitives, regionBoxes(gap, resolveSketch(closed.sketch, closed.frame)))
}

/** Draws a window from SimpleDraw's settings, in its gap frame. */
export function drawWindow (params: WindowParams, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const sp = readWindowParams(report, params, false)
    return windowPrimitives(sp, resolvePaint(report, paint, DEFAULT_WIDTH), report)
  })
}
