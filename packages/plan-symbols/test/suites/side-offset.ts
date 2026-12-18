// Placing a stroke on its side: the format-level offset on every kind against
// hand-worked answers, what it refuses and when it would turn a shape inside
// out, and the package's writer drawing centred whenever it cannot move a shape.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PathSegment as FormatSegment, ShapePrimitive, StrokeSide, Vec } from '../../src/format/format.ts'
import { flattenPath, offsetShape, type OffsetResult } from '../../src/format/geometry.ts'
import { roundedRectAsPath } from '../../src/format/transform.ts'
import { drawOfpItem, offsetForSide, writeSvgFragment } from '../../src/index.ts'
import type { Primitive, StrokePaint, SymbolDrawing } from '../../src/index.ts'
import { assertClose } from '../lib/check.ts'

const WIDTHS = [0.004, 0.01, 0.03, 0.1]
type FormatPath = Parameters<typeof flattenPath>[0]
const SIDES: Array<[StrokeSide, number]> = [['inside', -1], ['outside', 1]]
const stroke = { role: 'outline' as const }

function moved<P> (r: OffsetResult<P>, label: string): P {
  assert.ok('shape' in r, `${label}: ${JSON.stringify(r)}`)
  return r.shape
}

function assertPoint (p: Vec, x: number, y: number, label: string, tol = 1e-9): void {
  assertClose(p.x, x, `${label} x`, tol)
  assertClose(p.y, y, `${label} y`, tol)
}

/** Distance from a point to a polyline's nearest piece. */
function distanceTo (pts: Vec[], q: Vec): number {
  let best = Infinity
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1]
    const dx = b.x - a.x, dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y))
  }
  return best
}

// Circles and arcs

test('a circle moves its radius by half the width, in for inside and out for outside, at each width', () => {
  for (const w of WIDTHS) {
    for (const [side, sign] of SIDES) {
      const c = moved(offsetShape({ kind: 'circle', center: { x: 1, y: 2 }, radius: 0.5, stroke }, side, w), `${side} ${w}`)
      assert.ok(c.kind === 'circle')
      assertClose(c.radius, 0.5 + sign * w / 2, `${side} ${w}`, 1e-12)
      assertPoint(c.center, 1, 2, 'centre')
    }
  }
})

test('an arc keeps its centre, start and sweep; its inside is towards its centre, whichever way it sweeps', () => {
  for (const sweep of [1.2, -1.2]) {
    for (const [side, sign] of SIDES) {
      const a = moved(offsetShape({ kind: 'arc', center: { x: 0, y: 0 }, radius: 1, start: 0.3, sweep, stroke }, side, 0.02), side)
      assert.ok(a.kind === 'arc')
      assertClose(a.radius, 1 + sign * 0.01, `${side} sweep ${sweep}`, 1e-12)
      assert.equal(a.start, 0.3)
      assert.equal(a.sweep, sweep)
    }
  }
})

test('an ellipse or elliptical arc with equal radii moves as a circle; with unequal radii it is unsupported', () => {
  const e = moved(offsetShape({ kind: 'ellipse', center: { x: 0, y: 0 }, rx: 0.4, ry: 0.4, rotation: 0.7, stroke }, 'inside', 0.02), 'ellipse')
  assert.ok(e.kind === 'ellipse')
  assert.deepEqual([e.rx, e.ry, e.rotation], [0.39, 0.39, 0.7])
  const ea = moved(offsetShape({ kind: 'ellipseArc', center: { x: 0, y: 0 }, rx: 0.4, ry: 0.4, rotation: 0, start: 0, sweep: 1, stroke }, 'outside', 0.02), 'ellipseArc')
  assert.ok(ea.kind === 'ellipseArc')
  assertClose(ea.rx, 0.41, 'rx', 1e-12)
  assertClose(ea.ry, 0.41, 'ry', 1e-12)
  assert.ok('unsupported' in offsetShape({ kind: 'ellipse', center: { x: 0, y: 0 }, rx: 0.4, ry: 0.3, rotation: 0, stroke }, 'inside', 0.02))
  assert.ok('unsupported' in offsetShape({ kind: 'ellipseArc', center: { x: 0, y: 0 }, rx: 0.4, ry: 0.3, rotation: 0, start: 0, sweep: 1, stroke }, 'outside', 0.02))
})

test('a cubic and a closed path with a cubic piece are unsupported; shapes with no inside, and centred strokes, come back unchanged', () => {
  const cubic: ShapePrimitive = { kind: 'cubic', start: { x: 0, y: 0 }, segments: [{ c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }], stroke }
  assert.ok('unsupported' in offsetShape(cubic, 'inside', 0.01))
  const withCubic: ShapePrimitive = { kind: 'path', start: { x: 0, y: 0 }, closed: true, segments: [{ kind: 'line', to: { x: 1, y: 0 } }, { kind: 'cubic', c1: { x: 1, y: 1 }, c2: { x: 0, y: 1 }, to: { x: 0, y: 0 } }], stroke }
  assert.ok('unsupported' in offsetShape(withCubic, 'outside', 0.01))
  const line: ShapePrimitive = { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke }
  const open: ShapePrimitive = { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: false, stroke }
  const openPath: ShapePrimitive = { kind: 'path', start: { x: 0, y: 0 }, closed: false, segments: [{ kind: 'line', to: { x: 1, y: 0 } }], stroke }
  for (const p of [line, open, openPath]) assert.equal(moved(offsetShape(p, 'inside', 0.01), p.kind), p)
  const circle: ShapePrimitive = { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke }
  assert.equal(moved(offsetShape(circle, 'centered', 0.01), 'centred'), circle)
  assert.equal(moved(offsetShape(circle, 'inside', 0), 'zero width'), circle)
  assert.ok('unsupported' in offsetShape(circle, 'inside', Number.NaN))
  assert.ok('unsupported' in offsetShape(circle, 'inside', -0.01))
})

// Rectangles and polygons

test('a rounded rectangle moves its edges and its corner radius; a square corner stays square', () => {
  for (const w of WIDTHS) {
    for (const [side, sign] of SIDES) {
      const d = sign * w / 2
      const r = moved(offsetShape({ kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0.2, stroke }, side, w), `${side} ${w}`)
      assert.ok(r.kind === 'roundedRect')
      for (const [got, want, name] of [[r.x0, -d, 'x0'], [r.y0, -d, 'y0'], [r.x1, 2 + d, 'x1'], [r.y1, 1 + d, 'y1'], [r.radius, 0.2 + d, 'radius']] as const) {
        assertClose(got, want, `${side} ${w} ${name}`, 1e-12)
      }
      const sq = moved(offsetShape({ kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0, stroke }, side, w), 'square')
      assert.ok(sq.kind === 'roundedRect')
      assert.equal(sq.radius, 0)
    }
  }
  // Corners given the other way round, and a radius beyond half the side, are read as drawn.
  const r = moved(offsetShape({ kind: 'roundedRect', x0: 2, y0: 1, x1: 0, y1: 0, radius: 5, stroke }, 'inside', 0.1), 'swapped')
  assert.ok(r.kind === 'roundedRect')
  assert.deepEqual([r.x0, r.y0, r.x1, r.y1], [0.05, 0.05, 1.95, 0.95])
  assertClose(r.radius, 0.45, 'clamped radius', 1e-12)
})

test('a polygon and a closed polyline move each edge and miter the corners, whichever way they wind', () => {
  const sq = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
  for (const w of WIDTHS) {
    for (const [side, sign] of SIDES) {
      const d = sign * w / 2
      const p = moved(offsetShape({ kind: 'polygon', points: sq, stroke }, side, w), `polygon ${side}`)
      assert.ok(p.kind === 'polygon')
      const want = [[-d, -d], [1 + d, -d], [1 + d, 1 + d], [-d, 1 + d]]
      p.points.forEach((q, i) => assertPoint(q, want[i][0], want[i][1], `polygon ${side} ${w} #${i}`))
      const cw = moved(offsetShape({ kind: 'polyline', points: [...sq].reverse(), closed: true, stroke }, side, w), `clockwise ${side}`)
      assert.ok(cw.kind === 'polyline' && cw.closed)
      const wantCw = [...want].reverse()
      cw.points.forEach((q, i) => assertPoint(q, wantCw[i][0], wantCw[i][1], `clockwise ${side} ${w} #${i}`))
    }
  }
})

test('a right triangle moved inside has its hand-worked mitered corners', () => {
  const d = 0.05
  const t = moved(offsetShape({ kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], stroke }, 'inside', 2 * d), 'triangle')
  assert.ok(t.kind === 'polygon')
  const k = 1 - d * (1 + Math.SQRT2)
  assertPoint(t.points[0], d, d, 'right angle')
  assertPoint(t.points[1], k, d, 'on x')
  assertPoint(t.points[2], d, k, 'on y')
})

test('repeated points and a collinear vertex are read as the shape they draw', () => {
  const p = moved(offsetShape({ kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], stroke }, 'outside', 0.2), 'collinear')
  assert.ok(p.kind === 'polygon')
  assert.equal(p.points.length, 5)
  assertPoint(p.points[1], 0.5, -0.1, 'the collinear vertex moves straight out')
})

// Paths of lines and arcs

test('a rounded rectangle as a path moves exactly as the rounded rectangle does: tangent corners', () => {
  for (const [side] of SIDES) {
    for (const w of WIDTHS) {
      const rr = { kind: 'roundedRect' as const, x0: 0, y0: 0, x1: 2, y1: 1, radius: 0.2, stroke }
      const viaPath = moved(offsetShape(roundedRectAsPath(rr), side, w), `path ${side}`)
      const direct = moved(offsetShape(rr, side, w), `rect ${side}`)
      assert.ok(viaPath.kind === 'path' && direct.kind === 'roundedRect')
      const want = roundedRectAsPath(direct)
      assertPoint(viaPath.start, want.start.x, want.start.y, `${side} ${w} start`)
      assert.equal(viaPath.segments.length, want.segments.length)
      viaPath.segments.forEach((g, i) => {
        const h = want.segments[i]
        assert.equal(g.kind, h.kind)
        if (g.kind === 'line' && h.kind === 'line') assertPoint(g.to, h.to.x, h.to.y, `${side} ${w} #${i}`)
        if (g.kind === 'arc' && h.kind === 'arc') {
          assertPoint(g.center, h.center.x, h.center.y, `${side} ${w} #${i} centre`)
          assertClose(g.sweep, h.sweep, `${side} ${w} #${i} sweep`, 1e-9)
        }
      })
    }
  }
})

test('a sink-like path, a box with a round end left open to close itself, lies half a width from its outline all round', () => {
  // A 0.6 × 0.4 bowl with a semicircular right end; the closing edge is implicit.
  const segments: FormatSegment[] = [{ kind: 'line', to: { x: 0.4, y: 0 } }, { kind: 'arc', center: { x: 0.4, y: 0.2 }, sweep: Math.PI }, { kind: 'line', to: { x: 0, y: 0.4 } }]
  const sink = { kind: 'path' as const, start: { x: 0, y: 0 }, segments, closed: true, stroke }
  const outline = flattenPath({ ...sink, segments: [...segments, { kind: 'line', to: { x: 0, y: 0 } }] }, 2000)
  for (const w of WIDTHS) {
    const p = moved(offsetShape(sink, 'inside', w), `sink ${w}`)
    assert.ok(p.kind === 'path')
    assert.equal(p.segments.length, 3, 'the implicit closing edge stays implicit')
    const pts = flattenPath({ ...p, segments: [...p.segments, { kind: 'line', to: p.start }] }, 2000)
    assertPoint(p.start, w / 2, w / 2, `${w} start`)
    const arc = p.segments[1]
    assert.ok(arc.kind === 'arc')
    assertClose(arc.sweep, Math.PI, 'the round end keeps its sweep', 1e-9)
    // Every point away from the two square corners is exactly half a width in.
    for (const q of pts) {
      if (q.x < w) continue
      assertClose(distanceTo(outline, q), w / 2, `${w} at (${q.x.toFixed(3)}, ${q.y.toFixed(3)})`, 1e-6)
    }
  }
})

test('arcs meeting at an angle join where the moved circles meet: a lens, a convex corner', () => {
  // Two circles of radius R about (±a, 0); the lens they share has corners at (0, ±h).
  const R = 1, a = 0.6
  const h = Math.sqrt(R * R - a * a)
  const lens = {
    kind: 'path' as const, start: { x: 0, y: -h }, closed: true, stroke,
    segments: [{ kind: 'arc' as const, center: { x: -a, y: 0 }, sweep: 2 * Math.atan2(h, a) }, { kind: 'arc' as const, center: { x: a, y: 0 }, sweep: 2 * Math.atan2(h, a) }]
  }
  for (const w of WIDTHS) {
    for (const [side, sign] of SIDES) {
      const r = R + sign * w / 2
      const h2 = Math.sqrt(r * r - a * a)
      const p = moved(offsetShape(lens, side, w), `lens ${side} ${w}`)
      assert.ok(p.kind === 'path')
      assertPoint(p.start, 0, -h2, `lens ${side} ${w} bottom corner`)
      const [g0, g1] = p.segments
      assert.ok(g0.kind === 'arc' && g1.kind === 'arc')
      assertClose(g0.sweep, 2 * Math.atan2(h2, a), `lens ${side} ${w} first sweep`, 1e-9)
      assertClose(g1.sweep, 2 * Math.atan2(h2, a), `lens ${side} ${w} second sweep`, 1e-9)
    }
  }
})

test('arcs meeting at an angle join where the moved circles meet: two overlapping discs, a concave corner', () => {
  // The outline of two overlapping discs: the far arcs, meeting in notches at (0, ±h).
  const R = 1, a = 0.6
  const h = Math.sqrt(R * R - a * a)
  const far = 2 * Math.PI - 2 * Math.atan2(h, a)
  const pair = {
    kind: 'path' as const, start: { x: 0, y: h }, closed: true, stroke,
    segments: [{ kind: 'arc' as const, center: { x: -a, y: 0 }, sweep: far }, { kind: 'arc' as const, center: { x: a, y: 0 }, sweep: far }]
  }
  for (const w of WIDTHS) {
    for (const [side, sign] of SIDES) {
      const r = R + sign * w / 2
      const h2 = Math.sqrt(r * r - a * a)
      const p = moved(offsetShape(pair, side, w), `pair ${side} ${w}`)
      assert.ok(p.kind === 'path')
      assertPoint(p.start, 0, h2, `pair ${side} ${w} top notch`)
      const g0 = p.segments[0]
      assert.ok(g0.kind === 'arc')
      assertClose(g0.sweep, 2 * Math.PI - 2 * Math.atan2(h2, a), `pair ${side} ${w} sweep`, 1e-9)
    }
  }
})

test('a rounded corner whose radius reaches exactly 0 becomes a square corner, as a path and as a rounded rectangle', () => {
  // The radius is half the pen, so the inside offset closes each corner exactly.
  for (const [r, w] of [[0.008, 0.016], [0.05, 0.1], [0.01, 0.02]]) {
    const rr = { kind: 'roundedRect' as const, x0: 0, y0: 0, x1: 0.3, y1: 0.2, radius: r, stroke }
    const direct = moved(offsetShape(rr, 'inside', w), `rect ${r}`)
    assert.ok(direct.kind === 'roundedRect')
    assert.equal(direct.radius, 0)
    const viaPath = moved(offsetShape(roundedRectAsPath(rr), 'inside', w), `path ${r}`)
    assert.ok(viaPath.kind === 'path')
    const pts = [viaPath.start, ...viaPath.segments.map(g => { assert.ok(g.kind === 'line', `${r}: only lines remain`); return g.to })]
    const want = [[w / 2, w / 2], [0.3 - w / 2, w / 2], [0.3 - w / 2, 0.2 - w / 2], [w / 2, 0.2 - w / 2]]
    const corners = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 1e-12)
    for (const [x, y] of want) {
      assert.ok(corners.some(q => Math.hypot(q.x - x, q.y - y) < 1e-9), `${r}: a square corner at (${x}, ${y})`)
    }
  }
})

test('where two moved arcs no longer meet at a notch, an arc about the notch joins them, half a width from the outline all round', () => {
  // Two discs whose outline notches are shallow: moved in, the lobes part.
  const R = 1, a = 0.995
  const h = Math.sqrt(R * R - a * a)
  const far = 2 * Math.PI - 2 * Math.atan2(h, a)
  const pair = {
    kind: 'path' as const, start: { x: 0, y: h }, closed: true, stroke,
    segments: [{ kind: 'arc' as const, center: { x: -a, y: 0 }, sweep: far }, { kind: 'arc' as const, center: { x: a, y: 0 }, sweep: far }]
  }
  const outline = flattenPath(pair, 1000)
  for (const w of [0.03, 0.1]) {
    assert.ok(R - w / 2 < a, 'the moved circles do not meet')
    const p = moved(offsetShape(pair, 'inside', w), `pair ${w}`)
    assert.ok(p.kind === 'path')
    assert.equal(p.segments.length, 4, 'two lobes and two joins')
    for (const q of flattenPath(p, 1000)) assertClose(distanceTo(outline, q), w / 2, `${w} at (${q.x.toFixed(3)}, ${q.y.toFixed(3)})`, 1e-5)
  }
})

test('a shrub draws its inside outline moved, at least half a width in and no further than the miter limit, at every size and pen', () => {
  for (const [w, d] of [[0.6, 0.6], [1, 1], [2, 0.9], [0.2, 0.2]]) {
    for (const width of [0.01, 0.02, 0.03]) {
      const label = `shrub ${w} × ${d} at ${width}`
      const drawn = drawOfpItem({ type: 'shrub', width: w, depth: d }, { width })
      const canopy = drawn.primitives.find(q => q.kind === 'path' && q.stroke?.side === 'inside')
      assert.ok(canopy !== undefined && canopy.kind === 'path', label)
      const m = offsetForSide(canopy, canopy.stroke?.width ?? 0)
      assert.notEqual(m, canopy, `${label}: moved, not drawn centred`)
      assert.ok(m.kind === 'path')
      // Half a width in along the lobes; at a mitered cusp, further, up to the limit.
      const outline = flattenPath(canopy as FormatPath, 200)
      for (const q of flattenPath(m as FormatPath, 200)) {
        const gap = distanceTo(outline, q)
        assert.ok(gap > width / 2 - 1e-4 && gap < 4 * width / 2 + 1e-4, `${label}: ${gap}`)
      }
    }
  }
})

test('a corner past the miter limit is closed by a bevel in a polygon and an arc in a path, not a far-off point', () => {
  // A sliver triangle: its sharp corner, moved out, would miter about 100 widths away.
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0.01 }]
  const d = 0.01
  const p = moved(offsetShape({ kind: 'polygon', points: pts, stroke }, 'outside', 2 * d), 'polygon')
  assert.ok(p.kind === 'polygon')
  assert.equal(p.points.length, 4, 'the sharp corner is bevelled')
  for (const q of p.points) assert.ok(q.x < 1 + 4 * d + 1e-9, `(${q.x}, ${q.y}) within the limit`)
  const segments: FormatSegment[] = [{ kind: 'line', to: pts[1] }, { kind: 'line', to: pts[2] }]
  const path = moved(offsetShape({ kind: 'path', start: pts[0], closed: true, stroke, segments }, 'outside', 2 * d), 'path')
  assert.ok(path.kind === 'path')
  const round = path.segments.find(g => g.kind === 'arc')
  assert.ok(round !== undefined && round.kind === 'arc', 'the sharp corner is rounded')
  assertPoint(round.center, 1, 0, 'about the corner')
})

// Never inside out

test('a move that would turn a shape inside out is refused as wouldInvert', () => {
  const inv = (p: ShapePrimitive, side: StrokeSide, w: number): boolean => 'wouldInvert' in offsetShape(p, side, w)
  assert.ok(inv({ kind: 'circle', center: { x: 0, y: 0 }, radius: 0.01, stroke }, 'inside', 0.03), 'a radius below 0')
  assert.ok(!inv({ kind: 'circle', center: { x: 0, y: 0 }, radius: 0.01, stroke }, 'inside', 0.02), 'a radius of exactly 0 is allowed')
  assert.ok(inv({ kind: 'arc', center: { x: 0, y: 0 }, radius: 0.01, start: 0, sweep: 1, stroke }, 'inside', 0.03), 'an arc radius below 0')
  assert.ok(inv({ kind: 'roundedRect', x0: 0, y0: 0, x1: 1, y1: 0.02, radius: 0, stroke }, 'inside', 0.05), 'a rectangle crossing')
  assert.ok(inv({ kind: 'roundedRect', x0: 0, y0: 0, x1: 1, y1: 1, radius: 0.01, stroke }, 'inside', 0.03), 'a corner radius below 0')
  assert.ok(inv({ kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 0.05 }], stroke }, 'inside', 0.08), 'a polygon edge reversing')
  const R = 1, a = 0.6, h = Math.sqrt(R * R - a * a)
  const lens: ShapePrimitive = {
    kind: 'path', start: { x: 0, y: -h }, closed: true, stroke,
    segments: [{ kind: 'arc', center: { x: -a, y: 0 }, sweep: 2 * Math.atan2(h, a) }, { kind: 'arc', center: { x: a, y: 0 }, sweep: 2 * Math.atan2(h, a) }]
  }
  assert.ok(inv(lens, 'inside', 1), 'a lens whose moved circles no longer meet')
  assert.ok(inv({ kind: 'path', start: { x: 0, y: 0 }, closed: true, stroke, segments: [{ kind: 'line', to: { x: 1, y: 0 } }, { kind: 'arc', center: { x: 1, y: 0.01 }, sweep: Math.PI }, { kind: 'line', to: { x: 0, y: 0.02 } }] }, 'inside', 0.05), 'a path arc radius below 0')
  assert.ok('unsupported' in offsetShape({ kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], stroke }, 'inside', 0.01), 'a polygon with no area has no inside')
  // Two unit squares joined by a neck 0.02 high: moved in by more, the neck's edges cross.
  const dumbbell = [[0, 0], [1, 0], [1, 0.49], [2, 0.49], [2, 0], [3, 0], [3, 1], [2, 1], [2, 0.51], [1, 0.51], [1, 1], [0, 1]].map(([x, y]) => ({ x, y }))
  assert.ok(inv({ kind: 'polygon', points: dumbbell, stroke }, 'inside', 0.06), 'a neck whose moved edges cross')
  assert.ok(!inv({ kind: 'polygon', points: dumbbell, stroke }, 'inside', 0.01), 'a neck still open')
  assert.ok(inv({ kind: 'path', start: dumbbell[0], closed: true, stroke, segments: dumbbell.slice(1).map(to => ({ kind: 'line' as const, to })) }, 'inside', 0.06), 'the same neck as a path')
})

// The package's helper and writer

const paint = (side?: StrokePaint['side']): StrokePaint => ({ color: '#000000', width: 0.02, dash: 'solid', ...(side !== undefined ? { side } : {}) })
const box = (side?: StrokePaint['side'], fill = false): Primitive => ({
  kind: 'polyline', mark: 0, part: 'body', closed: true, stroke: paint(side),
  points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], ...(fill ? { fill: { color: '#ff0000' } } : {})
})
const drawing = (...primitives: Primitive[]): SymbolDrawing => ({ primitives, notes: [], bounds: null })

test('offsetForSide moves a package primitive by half the width given, keeping every other field but the side it has used', () => {
  const p = offsetForSide(box('inside'), 0.02)
  assert.ok(p.kind === 'polyline')
  const want = [[0.01, 0.01], [0.99, 0.01], [0.99, 0.99], [0.01, 0.99]]
  assert.equal(p.points.length, 4)
  p.points.forEach((q, i) => assertPoint(q, want[i][0], want[i][1], `#${i}`, 1e-12))
  assert.deepEqual({ ...p, points: [] }, { ...box(), points: [] })
  assert.equal(offsetForSide(p, 0.02), p, 'moved once only')
  const arc: Primitive = { kind: 'arc', mark: 3, part: 'detail', center: { x: 0, y: 0 }, radius: 1, start: 0, sweep: 1, stroke: paint('outside') }
  const a = offsetForSide(arc, 0.1)
  assert.ok(a.kind === 'arc')
  assertClose(a.radius, 1.05, 'arc', 1e-12)
})

test('offsetForSide draws centred, returning the primitive itself, when it cannot move it exactly or would turn it inside out', () => {
  const unequal: Primitive = { kind: 'path', mark: 0, part: 'body', closed: true, stroke: paint('inside'), start: { x: 0, y: 0 }, segments: [{ kind: 'line', to: { x: 1, y: 0 } }, { kind: 'cubic', c1: { x: 1, y: 1 }, c2: { x: 0, y: 1 }, to: { x: 0, y: 0 } }] }
  assert.equal(offsetForSide(unequal, 0.02), unequal, 'unsupported')
  const tiny: Primitive = { kind: 'circle', mark: 0, part: 'body', center: { x: 0, y: 0 }, radius: 0.005, stroke: paint('inside') }
  assert.equal(offsetForSide(tiny, 0.02), tiny, 'wouldInvert')
  for (const p of [box(), box('centered')]) assert.equal(offsetForSide(p, 0.02), p, 'no side')
  const inside = box('inside')
  for (const w of [Number.NaN, -1, Infinity]) assert.equal(offsetForSide(inside, w), inside, String(w))
  const text: Primitive = { kind: 'text', mark: 0, part: 'label', text: 'N', at: { x: 0, y: 0 }, height: 0.1, anchor: 'middle', rotation: 0, color: '#000' }
  assert.equal(offsetForSide(text, 0.02), text)
  const broken = { kind: 'polyline', mark: 0, part: 'body', closed: true, stroke: paint('inside') } as unknown as Primitive
  assert.equal(offsetForSide(broken, 0.02), broken, 'a malformed primitive does not throw')
})

test('the writer draws a sided stroke moved by half its width, its fill on the measured shape, and centred when it cannot move it', () => {
  assert.match(writeSvgFragment(drawing(box('inside'))), /<path d="M 0.01 0.01 L 0.99 0.01 L 0.99 0.99 L 0.01 0.99 Z" stroke="#000000" stroke-width="0.02"/)
  assert.match(writeSvgFragment(drawing(box('outside'))), /<path d="M -0.01 -0.01 L 1.01 -0.01 L 1.01 1.01 L -0.01 1.01 Z"/)
  const filled = writeSvgFragment(drawing(box('inside', true)))
  assert.match(filled, /<path d="M 0 0 L 1 0 L 1 1 L 0 1 Z" stroke="none" fill="#ff0000" fill-rule="evenodd"\/>\n<path d="M 0.01 0.01 L 0.99 0.01 L 0.99 0.99 L 0.01 0.99 Z" stroke="#000000"[^>]* fill="none"\/>/)
  const tiny: Primitive = { kind: 'circle', mark: 0, part: 'body', center: { x: 0, y: 0 }, radius: 0.005, stroke: paint('inside') }
  assert.match(writeSvgFragment(drawing(tiny)), /<circle cx="0" cy="0" r="0.005" stroke="#000000" stroke-width="0.02"/)
})

test('in non-scaling hairline mode the writer draws a sided stroke centred: a one-pixel line shows no side', () => {
  const out = writeSvgFragment(drawing(box('inside')), { nonScalingStroke: { pixels: 1 } })
  assert.match(out, /<path d="M 0 0 L 1 0 L 1 1 L 0 1 Z" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke"/)
})
