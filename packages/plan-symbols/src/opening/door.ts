// Doors, gates and doorways in the gap frame: origin on the reference line at
// the opening's centre, +x along the wall, +y to its left; the left face at
// y = L (SimpleDraw's outside width), the right face at y = −R (its inside
// width), the jambs at x = ±W.
//
// Ported from SimpleDraw's door layout and extended: leaf groups of any
// count, double-acting, roll-up and revolving doors, glazed and railing
// leaves, the pocket leaf cut at the jambs, the "door above" rule for doors
// that rise, the wall's swing limit, sill lines, and heads placed clear of
// the renderer's face lines.

import { runSymbol } from '../drawing.ts'
import { EPS, polar } from '../geometry.ts'
import {
  isRecord, optionalEnum, optionalNumber, readCount, readJambs, type Jambs, type Report,
  requireEnum, requireNumber, Unusable
} from '../guard.ts'
import { INTERIOR_WIDTH, type Paint, resolvePaint } from '../paint.ts'
import type { DoorKind, DoorParams, Primitive, SymbolDrawing, SymbolPaint, Vec } from '../types.ts'
import { drawLeaf, isFilled, type LeafLook, normalStyle } from './leaf.ts'
import { flagBeyond, regionBoxes } from './region.ts'
import { type Frame, KEEP, resolveSketch, Sketch, type Style } from './sketch.ts'

/** Leaf thickness (SimpleDraw's). */
export const LEAF = 0.03
/** The clear space at each end of a slide arrow. */
export const ARROW_GAP = 0.05
/** Free lines across the gap keep this far from the faces and each other. */
export const CLEARANCE = 0.02
/** Below this a swing draws no arc. */
export const ARC_MIN = 1e-4
export const DEFAULT_WIDTH = 0.01

export const DOOR_KINDS: readonly DoorKind[] = ['hinged', 'opening', 'arch', 'pocket', 'slidingFront',
  'slidingInOpening', 'bifold', 'verticalSliding', 'doubleActing', 'rollUp', 'revolving']

/** A door's settings once guarded. */
export interface DoorSpec {
  width: number
  L: number
  R: number
  top: number
  kind: DoorKind
  n: number
  /** percentOpen / 100. */
  p: number
  offset: number
  /** +1 when the leaf opens or sits to the left (+y). */
  s: 1 | -1
  /** −1 when the hinge or parking jamb is the start jamb (−x). */
  e: 1 | -1
  arrows: boolean
  wallHeight: number
  sillHeight: number
  cutHeight: number
  look: LeafLook
  pocketDashed: boolean
  belowCut: boolean
  overheadTracks: boolean
  swingLimitWall: boolean
  sillLines: boolean
  jambs: Jambs
}

/** The depth across the wall a door's leaves occupy, as drawn. */
export function stackDepth (kind: DoorKind, n: number): number {
  if (kind === 'opening' || kind === 'arch' || kind === 'revolving') return 0
  if ((kind === 'pocket' || kind === 'slidingFront') && n >= 2) return Math.ceil(n / 2) * LEAF
  if (kind === 'slidingInOpening') return n * LEAF
  return LEAF
}

/** The largest percentOpen: a swing leaf may be asked for up to 360°. */
const maxPercent = (kind: DoorKind): number => kind === 'hinged' || kind === 'doubleActing' ? 200 : 100

export function readDoorParams (r: Report, x: unknown): DoorSpec {
  if (!isRecord(x)) {
    r.note('invalid-value', 'The door settings are not an object, so nothing is drawn.')
    throw new Unusable('params')
  }
  const width = requireNumber(r, x.width, 'width', { positive: true, length: true })
  const R = requireNumber(r, x.insideWidth, 'insideWidth', { min: 0, length: true })
  const L = requireNumber(r, x.outsideWidth, 'outsideWidth', { min: 0, length: true })
  const kind = requireEnum(r, x.kind, 'kind', DOOR_KINDS)
  const n = readCount(r, x.leaves, 'leaves')
  let percent = requireNumber(r, x.percentOpen, 'percentOpen')
  const hi = maxPercent(kind)
  if (percent < 0 || percent > hi) {
    const c = Math.min(hi, Math.max(0, percent))
    r.note('invalid-value', `percentOpen is ${percent}, outside 0 to ${hi}, so ${c} is used.`)
    percent = c
  }
  let offset = requireNumber(r, x.offset, 'offset', { length: true })
  if (offset < 0) {
    r.note('invalid-value', `offset is ${offset} m, below 0, so 0 is used.`)
    offset = 0
  }
  const hinge = requireEnum(r, x.hinge, 'hinge', ['left', 'right'])
  const opening = requireEnum(r, x.opening, 'opening', ['inward', 'outward'])
  const arrows = requireEnum(r, x.arrows, 'arrows', [true, false])
  const s = opening === 'outward' ? 1 : -1
  const e = ((hinge === 'left' ? 1 : -1) * s) as 1 | -1
  const construction = optionalEnum(r, x.leafConstruction, 'leafConstruction', ['solid', 'open'] as const, 'solid')
  return {
    width,
    L,
    R,
    top: optionalNumber(r, x.top, 'top', 2, { positive: true, length: true }),
    kind,
    n,
    p: percent / 100,
    offset,
    s,
    e,
    arrows,
    wallHeight: optionalNumber(r, x.wallHeight, 'wallHeight', 2.4, { positive: true, length: true }),
    sillHeight: optionalNumber(r, x.sillHeight, 'sillHeight', 0, { length: true }),
    cutHeight: optionalNumber(r, x.cutHeight, 'cutHeight', 1.2),
    look: { construction, glazed: optionalEnum(r, x.planGlazing, 'planGlazing', [true, false], false) },
    pocketDashed: optionalEnum(r, x.pocketLeaf, 'pocketLeaf', ['solid', 'dashed'] as const, 'solid') === 'dashed',
    belowCut: optionalEnum(r, x.verticalLeaf, 'verticalLeaf', ['always', 'belowCut'] as const, 'always') === 'belowCut',
    overheadTracks: optionalEnum(r, x.overheadTracks, 'overheadTracks', [true, false], true),
    swingLimitWall: optionalEnum(r, x.swingLimit, 'swingLimit', ['simpledraw', 'wall'] as const, 'simpledraw') === 'wall',
    sillLines: optionalEnum(r, x.sillLines, 'sillLines', [true, false], false),
    jambs: readJambs(r, x.jambs, 'jambs')
  }
}

// ---------------------------------------------------------------------------
// Pieces shared by the kinds

interface Ctx {
  sk: Sketch
  sp: DoorSpec
  paint: Paint
  frame: Frame
  W: number
  T: number
  yFace: number
  yNear: number
  /** The leaf's set-back from its face, after clamping. */
  d: number
  report?: Report
}

const arrowWidth = (p: Paint): number => Math.min(0.75 * p.width, INTERIOR_WIDTH)
const arrowStyle = (p: Paint, color = p.stroke): Style => ({ color, width: arrowWidth(p), dash: p.dash })
const dashedStyle = (p: Paint): Style => ({ color: p.stroke, width: p.width, dash: 'dashed' })

/** A slide arrow's three strokes, shaft then head, along x at height y: from
 *  `edge` towards `target`, ARROW_GAP clear at each end; none when shorter
 *  than a leaf is thick. The head is `head` long and `2·half` wide. */
export function arrowStrokes (edge: number, target: number, y: number, head: number, half: number): Array<[Vec, Vec]> {
  const dir = Math.sign(target - edge)
  if (dir === 0) return []
  const x0 = edge + dir * ARROW_GAP
  const x1 = target - dir * ARROW_GAP
  if ((x1 - x0) * dir < LEAF) return []
  const tip = { x: x1, y }
  const back = x1 - dir * head
  return [[{ x: x0, y }, tip], [tip, { x: back, y: y + half }], [tip, { x: back, y: y - half }]]
}

type Zone = 'gap' | 'wall' | 'beyond'

/** Where a point lies: in the gap; over the wall fill (beside the gap on a
 *  side whose jamb is drawn, between the faces, in a wall of some
 *  thickness); or beyond (past a face, or past a jamb that is not drawn). */
export function zoneOf (q: Vec, f: Frame): Zone {
  if (Math.abs(q.x) <= f.W + EPS) return 'gap'
  const drawn = q.x < 0 ? f.jambs.start : f.jambs.end
  if (drawn && f.L + f.R > EPS && q.y < f.L - EPS && q.y > -f.R + EPS) return 'wall'
  return 'beyond'
}

/** Splits a segment where it crosses the jambs and the faces. */
export function splitAtWall (a: Vec, b: Vec, f: Frame): Array<[Vec, Vec]> {
  const ts = [0, 1]
  const cross = (va: number, vb: number, c: number): void => {
    if ((va - c) * (vb - c) < 0) ts.push((c - va) / (vb - va))
  }
  for (const x of [-f.W, f.W]) cross(a.x, b.x, x)
  for (const y of [f.L, -f.R]) cross(a.y, b.y, y)
  ts.sort((p, q) => p - q)
  const out: Array<[Vec, Vec]> = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-12) continue
    const at = (t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    out.push([at(ts[i]), at(ts[i + 1])])
  }
  return out
}

/** Draws an arrow whose parts over the wall fill are painted and named as
 *  such; elsewhere it is an ordinary slide arrow. */
function drawArrow (c: Ctx, strokes: Array<[Vec, Vec]>, mark: number, cutInWall: boolean, style = arrowStyle(c.paint)): void {
  const inWall: Style = { color: c.paint.inWall, width: arrowWidth(c.paint), dash: 'solid' }
  for (const [a, b] of strokes) {
    if (!cutInWall) { c.sk.seg(a, b, KEEP.leaf, 'slideArrow', mark, style); continue }
    for (const [p, q] of splitAtWall(a, b, c.frame)) {
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
      if (zoneOf(mid, c.frame) === 'wall') c.sk.seg(p, q, KEEP.leaf, 'slideArrowInWall', mark, inWall)
      else c.sk.seg(p, q, KEEP.leaf, 'slideArrow', mark, style)
    }
  }
}

/** An axis-aligned leaf of a pocket door with the dashed look: the part in
 *  the gap is a normal leaf; the rest is a dashed outline, its parts over
 *  the wall fill painted and named as such. Edges the cut makes are not
 *  drawn. */
function drawPocketLeaf (c: Ctx, xa: number, xb: number, yNear: number, yFar: number, mark: number): void {
  const { W } = c
  const corners: [Vec, Vec, Vec, Vec] = [{ x: xa, y: yNear }, { x: xb, y: yNear }, { x: xb, y: yFar }, { x: xa, y: yFar }]
  const g0 = Math.max(xa, -W)
  const g1 = Math.min(xb, W)
  if (g1 > g0 + EPS) drawLeaf(c.sk, corners, c.sp.look, c.paint, mark, { x0: g0, x1: g1, cut: [false, xb > W + EPS, false, xa < -W - EPS] })
  const width = c.sp.look.construction === 'solid' && !c.sp.look.glazed ? c.paint.width : Math.min(c.paint.width, INTERIOR_WIDTH)
  const own: Style = { color: c.paint.stroke, width, dash: 'dashed' }
  const inWall: Style = { color: c.paint.inWall, width, dash: 'dashed' }
  const ylo = Math.min(yNear, yFar)
  const yhi = Math.max(yNear, yFar)
  for (const [x0, x1] of [[xa, Math.min(xb, -W)], [Math.max(xa, W), xb]]) {
    if (!(x1 > x0 + EPS)) continue
    const edges: Array<[Vec, Vec]> = [[{ x: x0, y: ylo }, { x: x1, y: ylo }], [{ x: x1, y: yhi }, { x: x0, y: yhi }]]
    if (x0 === xa) edges.push([{ x: x0, y: yhi }, { x: x0, y: ylo }])
    if (x1 === xb) edges.push([{ x: x1, y: ylo }, { x: x1, y: yhi }])
    for (const [a, b] of edges) {
      for (const [p, q] of splitAtWall(a, b, c.frame)) {
        const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
        if (zoneOf(mid, c.frame) === 'wall') c.sk.seg(p, q, KEEP.leaf, 'leafInWall', mark, inWall)
        else c.sk.seg(p, q, KEEP.leaf, 'leaf', mark, own)
      }
    }
  }
}

/** Lines across the gap at both faces where the wall below the opening is
 *  cut by the plan. None in a wall under 0.015 m. */
function sillsDrawn (sp: DoorSpec, T: number): boolean {
  return sp.sillLines && T >= 0.015 - EPS
}

function drawSills (c: Ctx): void {
  if (!sillsDrawn(c.sp, c.T)) return
  for (const y of [c.sp.L, -c.sp.R]) c.sk.seg({ x: -c.W, y }, { x: c.W, y }, KEEP.sill, 'sill', c.sk.mark(), normalStyle(c.paint))
}

// ---------------------------------------------------------------------------
// The kinds

function swing (c: Ctx): void {
  const { sk, sp, paint, W, yNear } = c
  const { s, e, n } = sp
  const requested = Math.PI * sp.p
  const limit = sp.swingLimitWall ? (c.d > EPS ? Math.PI / 2 : Math.PI) : (c.d > 0 ? Math.PI / 2 : Infinity)
  let phi = requested
  if (requested > limit + 1e-12) {
    phi = limit
    c.report?.note('swing-clamped', `The leaf is held at ${Math.round(limit * 180 / Math.PI)}° by its wall, short of the ${+(requested * 180 / Math.PI).toFixed(4)}° asked for.`)
  }
  const ell = sp.width / n
  const groups = n === 1 ? [{ pe: e, k: 1 }] : [{ pe: e, k: Math.ceil(n / 2) }, { pe: -e, k: Math.floor(n / 2) }]
  const filled = isFilled(sp.look, paint)
  for (const { pe, k } of groups) {
    const mark = sk.mark()
    const Lg = k * ell
    const P = { x: pe * W, y: yNear }
    const u = { x: -pe * Math.cos(phi), y: s * Math.sin(phi) }
    const nrm = { x: -pe * Math.sin(phi), y: -s * Math.cos(phi) }
    const tip = { x: P.x + Lg * u.x, y: P.y + Lg * u.y }
    const corners: [Vec, Vec, Vec, Vec] = [P, tip, { x: tip.x + LEAF * nrm.x, y: tip.y + LEAF * nrm.y }, { x: P.x + LEAF * nrm.x, y: P.y + LEAF * nrm.y }]
    drawLeaf(sk, corners, sp.look, paint, mark)
    if (k > 1 && (!filled || paint.background !== null)) {
      const seam: Style = { color: filled ? paint.background as string : paint.stroke, width: Math.min(paint.width, INTERIOR_WIDTH), dash: paint.dash }
      for (let i = 1; i < k; i++) {
        const f = i / k
        sk.seg({ x: corners[0].x + (corners[1].x - corners[0].x) * f, y: corners[0].y + (corners[1].y - corners[0].y) * f },
          { x: corners[3].x + (corners[2].x - corners[3].x) * f, y: corners[3].y + (corners[2].y - corners[3].y) * f },
          KEEP.leaf, 'seam', mark, seam)
      }
    }
    const closedAngle = pe === 1 ? Math.PI : 0
    const turn = -pe * s
    if (phi > ARC_MIN) sk.arc(P, Lg, closedAngle, turn * phi, 'swing', mark, normalStyle(paint))
    if (sp.kind === 'doubleActing' && phi > 0) {
      // The other way: a short dashed arc, from where the arc about the
      // leaf's other surface leaves the wall band (within 30°), or about the
      // hinge jamb's point on the far face.
      const yOther = yNear - s * LEAF
      const yFar = s > 0 ? -sp.R : sp.L
      const ratio = (yOther - yFar) * s / Lg
      let centre: Vec
      let a0: number
      if (ratio <= 0) {
        centre = { x: P.x, y: yOther }
        a0 = 0
      } else if (ratio <= 1 && Math.asin(ratio) <= Math.PI / 6 + EPS) {
        centre = { x: P.x, y: yOther }
        a0 = Math.asin(ratio)
      } else {
        centre = { x: P.x, y: yFar }
        a0 = 0
      }
      const end = Math.min(Math.PI / 2, Math.max(Math.min(Math.PI / 6, phi), a0 + 0.1 / Lg))
      sk.arc(centre, Lg, closedAngle - turn * a0, -turn * (end - a0), 'swingOther', mark, { color: paint.stroke, width: paint.width, dash: 'dashed' })
    }
  }
}

/** Pocket and face-sliding doors: leaves in two groups parting towards
 *  their jambs, a group's leaves on tracks going away from the opening side
 *  (pocket) or out from the face (face-sliding). */
function pocketOrFace (c: Ctx): void {
  const { sk, sp, paint, W, yNear, yFace } = c
  const { s, e, n, p } = sp
  const face = sp.kind === 'slidingFront'
  const cut = !face && sp.pocketDashed
  const ell = n === 1 ? sp.width : sp.width / n
  const groups = n === 1 ? [{ g: e, k: 1 }] : [{ g: e, k: Math.ceil(n / 2) }, { g: -e, k: Math.floor(n / 2) }]
  const filled = isFilled(sp.look, paint)
  for (const { g, k } of groups) {
    for (let j = 0; j < k && !sk.full; j++) {
      const mark = sk.mark()
      const y0 = face ? yFace + s * (1 + j) * LEAF : yNear - s * j * LEAF
      const y1 = face ? yFace + s * (2 + j) * LEAF : yNear - s * (j + 1) * LEAF
      const closed = g * (W - ell / 2 - j * ell)
      const cx = closed + g * p * (j + 1) * ell
      const xa = cx - ell / 2
      const xb = cx + ell / 2
      if (cut) drawPocketLeaf(c, xa, xb, y0, y1, mark)
      else drawLeaf(sk, [{ x: xa, y: y0 }, { x: xb, y: y0 }, { x: xb, y: y1 }, { x: xa, y: y1 }], sp.look, paint, mark)
      if (!sp.arrows) continue
      const yc = (y0 + y1) / 2
      const closedSideEdge = cx - g * ell / 2
      const openSideEdge = cx + g * ell / 2
      if (face && p < EPS) {
        // Closed: the arrow runs over its own leaf, from the far edge to the
        // parking edge, painted to show on it.
        if (sp.look.glazed && sp.look.construction !== 'open') {
          drawArrow(c, arrowStrokes(closedSideEdge, openSideEdge, yc + s * LEAF / 4, LEAF / 2, LEAF / 4), mark, false)
        } else if (!filled) {
          drawArrow(c, arrowStrokes(closedSideEdge, openSideEdge, yc, LEAF, LEAF / 2), mark, false)
        } else if (paint.background !== null) {
          drawArrow(c, arrowStrokes(closedSideEdge, openSideEdge, yc, LEAF, LEAF / 2), mark, false, arrowStyle(paint, paint.background))
        }
      } else if (p >= 0.5 - EPS) {
        drawArrow(c, arrowStrokes(closedSideEdge, closed - g * ell / 2, yc, LEAF, LEAF / 2), mark, cut)
      } else {
        drawArrow(c, arrowStrokes(openSideEdge, closed + g * (j + 1) * ell + g * ell / 2, yc, LEAF, LEAF / 2), mark, cut)
      }
    }
  }
}

/** Sliding panels within the opening: panel 0 at the parking jamb fixed,
 *  the others over it, nearer the opening side. */
function slidingInOpening (c: Ctx): void {
  const { sk, sp, paint, W, yNear } = c
  const { s, e, n, p } = sp
  const ell = sp.width / n
  for (let j = n - 1; j >= 0 && !sk.full; j--) {
    const mark = sk.mark()
    const k = n - 1 - j
    const cx = e * (W - ell / 2 - (1 - p) * j * ell)
    const y0 = yNear - s * k * LEAF
    const y1 = yNear - s * (k + 1) * LEAF
    drawLeaf(sk, [{ x: cx - ell / 2, y: y0 }, { x: cx + ell / 2, y: y0 }, { x: cx + ell / 2, y: y1 }, { x: cx - ell / 2, y: y1 }], sp.look, paint, mark)
    if (!sp.arrows || j === 0) continue
    const yc = (y0 + y1) / 2
    if (p >= 0.5 - EPS) drawArrow(c, arrowStrokes(cx - e * ell / 2, e * (W - (j + 1) * ell), yc, LEAF, LEAF / 2), mark, false)
    else drawArrow(c, arrowStrokes(cx + e * ell / 2, e * W, yc, LEAF, LEAF / 2), mark, false)
  }
}

function bifold (c: Ctx): void {
  const { sk, sp, paint, W, yNear } = c
  const { s, e, n, p } = sp
  const ell = sp.width / n
  const alpha = p * Math.PI / 2
  const co = Math.cos(alpha)
  const sn = Math.sin(alpha)
  const a = ell * co + LEAF * sn
  // Local X runs from the parking jamb across the opening, Y from the track
  // towards the opening side.
  const toFrame = (X: number, Y: number): Vec => ({ x: e * W - e * X, y: yNear + s * Y })
  for (let i = 1; i <= n && !sk.full; i++) {
    const X0 = (i - 1) * a
    const local: Array<[number, number]> = i % 2 === 1
      ? [[X0, 0], [X0 + ell * co, ell * sn], [X0 + ell * co + LEAF * sn, ell * sn - LEAF * co], [X0 + LEAF * sn, -LEAF * co]]
      : [[X0 + a, 0], [X0 + a - ell * co, ell * sn], [X0 + a - ell * co - LEAF * sn, ell * sn - LEAF * co], [X0 + a - LEAF * sn, -LEAF * co]]
    const corners = local.map(([X, Y]) => toFrame(X, Y)) as [Vec, Vec, Vec, Vec]
    drawLeaf(sk, corners, sp.look, paint, sk.mark())
  }
}

/** The "door above" line: across the gap at its track's centre, kept 0.02
 *  inside the faces; in a wall under 0.04 m, on the wall's middle, unless
 *  sill lines are drawn there (they keep first). */
function doorAboveY (c: Ctx, trackCentre: number): number | null {
  const { sp, T } = c
  if (T >= 2 * CLEARANCE - EPS) return Math.min(Math.max(trackCentre, -sp.R + CLEARANCE), sp.L - CLEARANCE)
  return sillsDrawn(sp, T) ? null : (sp.L - sp.R) / 2
}

function vertical (c: Ctx): void {
  const { sk, sp, paint, W, yNear } = c
  const { s, p } = sp
  const yFar = yNear - s * LEAF
  const leaf: [Vec, Vec, Vec, Vec] = [{ x: -W, y: yNear }, { x: W, y: yNear }, { x: W, y: yFar }, { x: -W, y: yFar }]
  const mark = sk.mark()
  if (sp.kind === 'rollUp' || sp.belowCut) {
    const bottom = sp.sillHeight + p * (sp.top - sp.sillHeight)
    const above = bottom >= sp.top - EPS || bottom > sp.cutHeight + 1e-4
    if (above) {
      const y = doorAboveY(c, (yNear + yFar) / 2)
      if (y !== null) sk.seg({ x: -W, y }, { x: W, y }, KEEP.above, 'doorAbove', mark, dashedStyle(paint))
    } else {
      drawLeaf(sk, leaf, sp.look, paint, mark)
    }
  } else {
    drawLeaf(sk, leaf, sp.look, paint, mark)
  }
  if (sp.kind === 'verticalSliding' && sp.overheadTracks) {
    // SimpleDraw's overhead tracks, and the leaf's raised edge between them.
    const xTrack = W - DEFAULT_WIDTH / 2
    for (const x of [-xTrack, xTrack]) sk.seg({ x, y: yNear }, { x, y: yNear + s * sp.top }, KEEP.leaf, 'track', mark, dashedStyle(paint))
    if (p > 0 && !sp.belowCut) {
      const y = yNear + s * p * sp.top
      sk.seg({ x: -W, y }, { x: W, y }, KEEP.leaf, 'track', mark, dashedStyle(paint))
    }
  }
}

function revolving (c: Ctx): void {
  const { sk, sp, paint, W } = c
  const r = Math.max(W - CLEARANCE, W / 2)
  const centre = { x: 0, y: (sp.L - sp.R) / 2 }
  const mark = sk.mark()
  const st = normalStyle(paint)
  sk.arc(centre, r, -Math.PI / 4, Math.PI / 2, 'drum', mark, st)
  sk.arc(centre, r, 3 * Math.PI / 4, Math.PI / 2, 'drum', mark, st)
  for (let k = 0; k < sp.n && !sk.full; k++) {
    sk.seg(centre, polar(centre, r, Math.PI / sp.n + k * 2 * Math.PI / sp.n), KEEP.leaf, 'wing', mark, st)
  }
}

/** Dashed head lines where the wall continues above a doorway: 0.02 inside
 *  each face; one on the wall's middle in a wall under 0.06 m, none there
 *  beside sill lines in a wall under 0.04 m. */
function doorway (c: Ctx): void {
  const { sk, sp, paint, W, T } = c
  if (!(sp.top < sp.wallHeight - EPS)) return
  const ys: number[] = []
  if (T >= 3 * CLEARANCE - EPS) ys.push(sp.L - CLEARANCE, -sp.R + CLEARANCE)
  else if (!(sillsDrawn(sp, T) && T < 2 * CLEARANCE - EPS)) ys.push((sp.L - sp.R) / 2)
  for (const y of ys) sk.seg({ x: -W, y }, { x: W, y }, KEEP.head, 'head', sk.mark(), dashedStyle(paint))
}

/** Draws a door into a new sketch. */
export function sketchDoor (sp: DoorSpec, paint: Paint, report?: Report): { sketch: Sketch, frame: Frame } {
  const W = sp.width / 2
  const T = sp.L + sp.R
  const D = stackDepth(sp.kind, sp.n)
  const yFace = sp.s > 0 ? sp.L : -sp.R
  const d = Math.min(Math.max(sp.offset, 0), Math.max(0, T - D))
  const centred = sp.kind !== 'hinged' && sp.kind !== 'doubleActing' && sp.kind !== 'revolving' && T < D - EPS
  const yNear = centred ? (sp.L - sp.R) / 2 + sp.s * D / 2 : yFace - sp.s * d
  const frame: Frame = { W, L: sp.L, R: sp.R, jambs: sp.jambs }
  const c: Ctx = { sk: new Sketch(), sp, paint, frame, W, T, yFace, yNear, d, report }
  drawSills(c)
  switch (sp.kind) {
    case 'hinged':
    case 'doubleActing': swing(c); break
    case 'pocket':
    case 'slidingFront': pocketOrFace(c); break
    case 'slidingInOpening': slidingInOpening(c); break
    case 'bifold': bifold(c); break
    case 'verticalSliding':
    case 'rollUp': vertical(c); break
    case 'revolving': revolving(c); break
    case 'opening':
    case 'arch': doorway(c); break
  }
  return { sketch: c.sk, frame }
}

/** A door's primitives, flagged against its region: the gap and its closed
 *  drawing (the same door at percentOpen 0), or the gap alone for a
 *  revolving door, which has no closed state. */
export function doorPrimitives (sp: DoorSpec, paint: Paint, report: Report): Primitive[] {
  const { sketch, frame } = sketchDoor(sp, paint, report)
  const primitives = resolveSketch(sketch, frame, report)
  const gap = { minX: -frame.W, minY: -sp.R, maxX: frame.W, maxY: sp.L }
  let closed: Primitive[] = []
  if (sp.kind !== 'revolving') {
    const c = sketchDoor({ ...sp, p: 0 }, paint)
    closed = resolveSketch(c.sketch, c.frame)
  }
  return flagBeyond(primitives, regionBoxes(gap, closed))
}

/** Draws a door, gate or doorway from SimpleDraw's settings, in its gap frame. */
export function drawDoor (params: DoorParams, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const sp = readDoorParams(report, params)
    return doorPrimitives(sp, resolvePaint(report, paint, DEFAULT_WIDTH), report)
  })
}
