// Lowering a definition's drawing to this package's primitives, through
// OpenFloorPlan's role mapping: every kind keeps its points, paint follows the
// mapping's table, and parts, marks and the side are carried as stated.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultEnv, defaultParams, type Drawn } from '../../src/format/define.ts'
import type { Primitive as FormatPrimitive, RoleStroke, ShapePrimitive as FormatShape, Vec } from '../../src/format/format.ts'
import { arcPoints, closedShapePoints, flattenPath } from '../../src/format/geometry.ts'
import { denseCubicPoints } from '../../src/format/cubic.ts'
import { runSymbol } from '../../src/drawing.ts'
import { Report } from '../../src/guard.ts'
import { itemPart, lowerDrawn, partByName } from '../../src/ofp/lower.ts'
import { ofpMapping, type SymbolFamily } from '../../src/ofp/mapping.ts'
import type { Primitive, ShapePrimitive, SymbolPaint } from '../../src/index.ts'
import { roleShapes } from '../fixtures/format/role-shapes.ts'
import { assertClose, noSafetyNet } from '../lib/check.ts'

const lower = (primitives: FormatPrimitive[], paint: SymbolPaint = {}, family: SymbolFamily = 'item'): { out: Primitive[], report: Report } => {
  const report = new Report()
  const out = lowerDrawn({ primitives }, ofpMapping(report, paint, family), itemPart)
  return { out, report }
}
const one = (p: FormatPrimitive, paint: SymbolPaint = {}, family: SymbolFamily = 'item'): Primitive => {
  const { out } = lower([p], paint, family)
  assert.equal(out.length, 1, `${p.kind} lowers to one primitive`)
  return out[0]
}
const shape = (p: Primitive): ShapePrimitive => {
  assert.ok(p.kind !== 'text')
  return p
}

/** The points a format shape draws through, densely. */
function formatPoints (p: FormatShape): Vec[] {
  switch (p.kind) {
    case 'line': return [p.from, p.to]
    case 'polyline': return p.closed ? [...p.points, p.points[0]] : p.points
    case 'polygon': return [...p.points, p.points[0]]
    case 'arc': return arcPoints(p.center, p.radius, p.radius, 0, p.start, p.sweep, 4000)
    case 'ellipseArc': return arcPoints(p.center, p.rx, p.ry, p.rotation, p.start, p.sweep, 4000)
    case 'cubic': return denseCubicPoints(p.start, p.segments)
    case 'path': return flattenPath(p, 4000)
    default: {
      const ring = closedShapePoints(p, 4000)
      return [...ring, ring[0]]
    }
  }
}

/** The points a lowered primitive draws through, densely. */
function loweredPoints (p: ShapePrimitive): Vec[] {
  switch (p.kind) {
    case 'line': return [p.from, p.to]
    case 'polyline': return p.closed ? [...p.points, p.points[0]] : p.points
    case 'arc': return arcPoints(p.center, p.radius, p.radius, 0, p.start, p.sweep, 4000)
    case 'circle': return arcPoints(p.center, p.radius, p.radius, 0, 0, 2 * Math.PI, 4000)
    case 'path': {
      const pts = flattenPath({ kind: 'path', start: p.start, segments: p.segments, closed: p.closed }, 4000)
      return p.closed ? [...pts, p.start] : pts
    }
  }
}

function nearest (pts: Vec[], q: Vec): number {
  let best = Infinity
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1]
    const dx = b.x - a.x, dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y))
  }
  if (pts.length === 1) best = Math.hypot(pts[0].x - q.x, pts[0].y - q.y)
  return best
}

/** The two point sets lie on each other, each way, to `tol`, or to the
 *  sampling's own error (a chord's sag at 4000 points a turn) if larger. */
function assertSameCurve (a: Vec[], b: Vec[], label: string, given: number, open: boolean): void {
  const tol = Math.max(given, 1e-6)
  const step = (n: number): number => Math.max(1, Math.floor(n / 300))
  for (let i = 0; i < a.length; i += step(a.length)) assert.ok(nearest(b, a[i]) <= tol, `${label}: format point ${i} is ${nearest(b, a[i])} away`)
  for (let i = 0; i < b.length; i += step(b.length)) assert.ok(nearest(a, b[i]) <= tol, `${label}: lowered point ${i} is ${nearest(a, b[i])} away`)
  // An open curve also keeps its ends; a closed one may start anywhere.
  if (!open) return
  assert.ok(Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y) <= tol, `${label}: the start moved`)
  assert.ok(Math.hypot(a[a.length - 1].x - b[b.length - 1].x, a[a.length - 1].y - b[b.length - 1].y) <= tol, `${label}: the end moved`)
}

const outline = (side?: RoleStroke['side']): RoleStroke => ({ role: 'outline', ...(side !== undefined ? { side } : {}) })

test('every kind lowers to the kind its table gives, through the same points', () => {
  const cases: Array<[FormatShape, Primitive['kind'], number]> = [
    [{ kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 2 }, stroke: outline() }, 'line', 1e-12],
    [{ kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: false, stroke: outline() }, 'polyline', 1e-12],
    [{ kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true, stroke: outline('inside') }, 'polyline', 1e-12],
    [{ kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }], stroke: outline('inside') }, 'polyline', 1e-12],
    [{ kind: 'arc', center: { x: 1, y: 1 }, radius: 0.5, start: 2, sweep: -2.5, stroke: outline() }, 'arc', 1e-12],
    [{ kind: 'circle', center: { x: 1, y: 1 }, radius: 0.5, stroke: outline('inside') }, 'circle', 1e-12],
    [{ kind: 'ellipse', center: { x: 1, y: 1 }, rx: 0.5, ry: 0.5, rotation: 1, stroke: outline('inside') }, 'circle', 1e-12],
    [{ kind: 'ellipseArc', center: { x: 1, y: 1 }, rx: 0.5, ry: 0.5, rotation: 0.4, start: 0.2, sweep: 2, stroke: outline() }, 'arc', 1e-12],
    [{ kind: 'ellipse', center: { x: 1, y: 1 }, rx: 0.8, ry: 0.3, rotation: 0.6, stroke: outline('centered') }, 'path', 1e-3 * 0.8],
    [{ kind: 'ellipseArc', center: { x: 1, y: 1 }, rx: 0.8, ry: 0.3, rotation: 0.6, start: -0.5, sweep: -4, stroke: outline() }, 'path', 1e-3 * 0.8],
    [{ kind: 'ellipseArc', center: { x: 0, y: 0 }, rx: 0.8, ry: 0.3, rotation: 0, start: 0, sweep: 9, stroke: outline() }, 'path', 1e-3 * 0.8],
    [{ kind: 'cubic', start: { x: 0, y: 0 }, segments: [{ c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }, { c1: { x: 1, y: -1 }, c2: { x: 2, y: -1 }, to: { x: 2, y: 0 } }], stroke: outline() }, 'path', 1e-9],
    [{ kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0.3, stroke: outline('inside') }, 'path', 1e-9],
    [{ kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0, stroke: outline('inside') }, 'path', 1e-9],
    [{ kind: 'path', start: { x: 0, y: 0 }, closed: true, stroke: outline('inside'), segments: [{ kind: 'line', to: { x: 1, y: 0 } }, { kind: 'arc', center: { x: 1, y: 0.5 }, sweep: Math.PI }, { kind: 'cubic', c1: { x: 0.5, y: 1.5 }, c2: { x: 0, y: 1.5 }, to: { x: 0, y: 1 } }] }, 'path', 1e-9]
  ]
  for (const [p, kind, tol] of cases) {
    const q = shape(one(p))
    const label = `${p.kind} (${kind})`
    assert.equal(q.kind, kind, label)
    // A whole turn or more of an elliptical arc draws one whole turn.
    const source = p.kind === 'ellipseArc' && Math.abs(p.sweep) > 2 * Math.PI ? { ...p, sweep: 2 * Math.PI * Math.sign(p.sweep) } : p
    const open = (q.kind === 'polyline' || q.kind === 'path') ? !q.closed : q.kind !== 'circle'
    assertSameCurve(formatPoints(source), loweredPoints(q), label, tol, open)
  }
})

test("the washing machine's rings, at side 0.4, lower to circles stroked along their middles, as wide as each ring, solid whatever the dash", () => {
  // Its pictogram: a 512-unit grid on the unit square, rings of 128/112 and 91/75 units about the door.
  const size = 0.4
  const len = (u: number): number => u / 512 * size
  const door = { x: 0, y: (0.5 - 283 / 512) * size }
  const ring = (outer: number, inner: number): FormatPrimitive => ({
    kind: 'circle', center: door, radius: len(outer), part: 'icon',
    fill: { role: 'ink', holes: [{ kind: 'circle', center: door, radius: len(inner) }] }
  })
  const { out } = lower([ring(128, 112), ring(91, 75)], { stroke: '#123456', dash: 'dashed', width: 0.02 })
  assert.equal(out.length, 2)
  for (const [i, [outer, inner]] of [[128, 112], [91, 75]].entries()) {
    const q = shape(out[i])
    assert.ok(q.kind === 'circle')
    assertClose(q.radius, len((outer + inner) / 2), `ring ${i} radius`, 1e-15)
    assert.deepEqual(q.center, door)
    assert.equal(q.fill, undefined)
    assert.deepEqual(q.stroke, { color: '#123456', width: q.stroke?.width, dash: 'solid', artwork: true, fillRole: 'ink' })
    assertClose(q.stroke?.width as number, 16 / 512 * size, `ring ${i} width`, 1e-15)
    assert.equal(q.part, 'icon')
  }
})

test('role strokes take the paint by role: colour and dash from the paint, hidden always dashed, width by weight, an artwork pen as given', () => {
  const line = (s: RoleStroke): FormatPrimitive => ({ kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: s, drawingOnly: true })
  const paint: SymbolPaint = { stroke: '#aa0000', width: 0.02, dash: 'dotted' }
  const cases: Array<[RoleStroke, number, string]> = [
    [{ role: 'outline' }, 0.02, 'dotted'],
    [{ role: 'detail', weight: 'fine' }, 0.004, 'dotted'],
    [{ role: 'mark', weight: 'ultraFine' }, 0.004, 'dotted'],
    [{ role: 'hidden' }, 0.02, 'dashed'],
    [{ role: 'mark', width: 0.0123 }, 0.0123, 'dotted']
  ]
  for (const [s, width, dash] of cases) {
    const q = shape(one(line(s), paint))
    assert.equal(q.stroke?.color, '#aa0000')
    assertClose(q.stroke?.width as number, width, `${s.role} ${s.weight ?? ''} width`, 1e-15)
    assert.equal(q.stroke?.dash, dash, `${s.role} dash`)
    assert.equal(q.stroke?.role, s.role)
    assert.equal(q.stroke?.weight, s.weight ?? 'nominal')
    assert.equal(q.stroke?.artwork, s.width !== undefined ? true : undefined)
  }
  // Below the cap, fine follows the nominal width and ultraFine three quarters of it.
  assert.equal(shape(one(line({ role: 'detail', weight: 'fine' }), { width: 0.003 })).stroke?.width, 0.003)
  assertClose(shape(one(line({ role: 'detail', weight: 'ultraFine' }), { width: 0.004 })).stroke?.width as number, 0.003, 'ultraFine', 1e-15)
  // No paint: nominal 0.01, solid, black.
  assert.deepEqual(shape(one(line({ role: 'outline' }))).stroke, { color: '#000000', width: 0.01, dash: 'solid', role: 'outline', weight: 'nominal' })
  assert.equal(shape(one(line({ role: 'hidden' }))).stroke?.dash, 'dashed')
})

test("fills by role: an item's ink is the stroke colour, others' the fill colour or, with none, the outline stroked; ground is the background or nothing", () => {
  const disc = (role: 'ink' | 'ground'): FormatPrimitive => ({ kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { role } })
  const paint: SymbolPaint = { stroke: '#111111', fill: '#222222', background: '#333333', width: 0.02 }
  assert.deepEqual(shape(one(disc('ink'), paint)).fill, { color: '#111111', role: 'ink' })
  assert.deepEqual(shape(one(disc('ink'), paint, 'compass')).fill, { color: '#222222', role: 'ink' })
  assert.deepEqual(shape(one(disc('ink'), paint, 'scaleBar')).fill, { color: '#222222', role: 'ink' })
  const noFill = shape(one(disc('ink'), { ...paint, fill: null }, 'compass'))
  assert.equal(noFill.fill, undefined)
  assert.deepEqual(noFill.stroke, { color: '#111111', width: 0.02, dash: 'solid', fillRole: 'ink' })
  assert.deepEqual(shape(one(disc('ground'), paint, 'compass')).fill, { color: '#333333', role: 'ground' })
  assert.equal(lower([disc('ground')], { ...paint, background: null }, 'compass').out.length, 0, 'ground with no background draws nothing')
  // A ground fill under a stroke keeps the stroke.
  const both: FormatPrimitive = { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { role: 'ground' }, stroke: outline('inside') }
  const kept = shape(one(both, { ...paint, background: null }, 'compass'))
  assert.equal(kept.fill, undefined)
  assert.equal(kept.stroke?.side, 'inside')
})

test('text by role takes the stroke colour, is anchored by its alignment, unturned, at its height whatever its fit width', () => {
  for (const [align, anchor] of [['left', 'start'], ['center', 'middle'], ['right', 'end']] as const) {
    const t = one({ kind: 'text', text: 'N', at: { x: 1, y: 2 }, height: 0.1, align, role: 'label', fitWidth: 5, upright: true }, { stroke: '#445566' })
    assert.deepEqual(t, { kind: 'text', mark: 0, part: 'detail', text: 'N', at: { x: 1, y: 2 }, height: 0.1, anchor, rotation: 0, color: '#445566', role: 'label' })
  }
})

test("the caller's side replaces an item's on its closed outlines only, and is checked", () => {
  const closed: FormatPrimitive = { kind: 'roundedRect', x0: 0, y0: 0, x1: 1, y1: 1, radius: 0, stroke: outline('inside') }
  const open: FormatPrimitive = { kind: 'arc', center: { x: 0, y: 0 }, radius: 1, start: 0, sweep: 1, stroke: outline('inside') }
  const detail: FormatPrimitive = { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { role: 'detail', side: 'inside' } }
  const { out, report } = lower([closed, open, detail], { side: 'outside' })
  assert.deepEqual(out.map(p => shape(p).stroke?.side), ['outside', 'inside', 'inside'])
  assert.deepEqual(report.finish(), [])
  // Centred: the side is dropped from the stroke.
  assert.equal(shape(one(closed, { side: 'centered' })).stroke?.side, undefined)
  // Other symbols ignore it, silently.
  for (const family of ['compass', 'scaleBar'] as const) {
    const r = lower([closed], { side: 'outside' }, family)
    assert.equal(shape(r.out[0]).stroke?.side, 'inside', family)
    const bad = lower([closed], { side: 'sideways' as 'inside' }, family)
    assert.deepEqual(bad.report.finish(), [], `${family}: no note`)
  }
  // An unknown value is ignored with a note, as an unknown dash is.
  const bad = lower([closed], { side: 'sideways' as 'inside' })
  assert.equal(shape(bad.out[0]).stroke?.side, 'inside')
  assert.deepEqual(bad.report.finish().map(n => n.code), ['unknown-value'])
})

test("the definition's line-width inputs are the mapping's own widths, so geometry and strokes agree", () => {
  for (const width of [0.002, 0.005, 0.01, 0.03]) {
    const m = ofpMapping(new Report(), { width }, 'item')
    assert.deepEqual(m.env, { nominalLineWidth: width, fineLineWidth: Math.min(width, 0.004) })
    assert.deepEqual(m.widths, { nominal: width, fine: Math.min(width, 0.004), ultraFine: Math.min(0.75 * width, 0.004) })
  }
  assert.deepEqual(ofpMapping(new Report(), undefined, 'item').env, { nominalLineWidth: 0.01, fineLineWidth: 0.004 })
})

test('the side is carried on the stroke, only where the lowered shape has an inside, and never moves the geometry', () => {
  const sq: FormatPrimitive = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], stroke: outline('inside') }
  const q = shape(one(sq))
  assert.ok(q.kind === 'polyline' && q.closed)
  assert.equal(q.stroke?.side, 'inside')
  assert.deepEqual(q.points, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }])
  const line: FormatPrimitive = { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: outline('inside') }
  assert.equal(shape(one(line)).stroke?.side, undefined)
  const arc: FormatPrimitive = { kind: 'arc', center: { x: 0, y: 0 }, radius: 1, start: 0, sweep: 1, stroke: outline('outside') }
  assert.equal(shape(one(arc)).stroke?.side, 'outside')
})

test("parts: an item's pictogram is icon, its outline body (open or closed), anything else detail; others by their part names", () => {
  const prims: FormatPrimitive[] = [
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: outline('inside') },
    { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: false, stroke: outline() },
    { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { role: 'hidden' } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 0.1, fill: { role: 'ink' } },
    { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: outline(), part: 'icon' },
    { kind: 'text', text: 'N', at: { x: 0, y: 0 }, height: 0.1, align: 'center', role: 'label', part: 'labels' }
  ]
  const { out } = lower(prims)
  assert.deepEqual(out.map(p => p.part), ['body', 'body', 'detail', 'detail', 'icon', 'detail'])
  assert.deepEqual(out.map(p => p.mark), [0, 1, 2, 3, 4, 5], 'one mark per definition primitive, in order')
  const byName = lowerDrawn({ primitives: prims }, ofpMapping(new Report(), {}, 'compass'), partByName({ labels: 'label', icon: 'needle' }, 'outline'))
  assert.deepEqual(byName.map(p => p.part), ['outline', 'outline', 'outline', 'outline', 'needle', 'label'])
  // A part string that is an inherited property name is not a table entry.
  assert.equal(partByName({}, 'outline')({ kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, part: 'constructor' }, { primitive: { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } } }), 'outline')
  // A primitive with nothing to draw is left out, and the marks keep their numbers.
  const gap = lowerDrawn({ primitives: [prims[0], { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { role: 'ground' } }, prims[2]] }, ofpMapping(new Report(), { background: null }, 'item'), itemPart)
  assert.deepEqual(gap.map(p => p.mark), [0, 2])
})

test('a whole definition lowers inside the drawing guard: finite, bounded by its measured geometry, no safety net', () => {
  const def = roleShapes
  const d = noSafetyNet(runSymbol(r => {
    const m = ofpMapping(r, { width: 0.03 }, 'item')
    const drawn: Drawn = def.draw(defaultParams(def), { ...defaultEnv(def), ...m.env })
    return lowerDrawn(drawn, m, itemPart)
  }), 'roleShapes')
  assert.equal(d.primitives.length, 16)
  assert.deepEqual(d.notes, [])
  assert.ok(d.bounds !== null)
  assertClose(d.bounds.minX, 0, 'minX', 1e-9)
  assertClose(d.bounds.maxX, 2, 'maxX', 1e-9)
  assertClose(d.bounds.minY, 0, 'minY', 1e-9)
  assertClose(d.bounds.maxY, 1, 'maxY', 1e-9)
  // The mark line sits at the nominal width given through the inputs.
  const mark = d.primitives[12]
  assert.ok(mark.kind === 'line')
  assert.equal(mark.from.y, 0.03)
})
