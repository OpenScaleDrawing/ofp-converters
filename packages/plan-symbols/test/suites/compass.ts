// Compasses: worked answers for the rose and the north arrow turned to north,
// north unknown, the parts each definition part becomes, paint, the fit inside
// the circle of diameter `size` at every north angle, and the guards.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpCompass } from '../../src/index.ts'
import type { OfpCompassInput, Primitive, SymbolDrawing, SymbolPaint, Vec } from '../../src/index.ts'
import { textBox } from '../../src/bounds.ts'
import { assertClose, noSafetyNet, samePoint } from '../lib/check.ts'

const draw = (input: OfpCompassInput, paint?: SymbolPaint): SymbolDrawing => noSafetyNet(drawOfpCompass(input, paint), JSON.stringify(input))

/** The vertex furthest from the centre of the closed polyline of a part: the needle's tip. */
function tip (d: SymbolDrawing): Vec {
  const head = d.primitives.find(p => p.part === 'needle' && p.kind === 'polyline')
  assert.ok(head !== undefined && head.kind === 'polyline' && head.closed, 'an arrowhead')
  return head.points.reduce((a, b) => Math.hypot(b.x, b.y) > Math.hypot(a.x, a.y) ? b : a)
}

function text (d: SymbolDrawing, s: string): Extract<Primitive, { kind: 'text' }> {
  const t = d.primitives.find(p => p.kind === 'text' && p.text === s)
  assert.ok(t !== undefined && t.kind === 'text', `a text ${s}`)
  return t
}

const assertPoint = (p: Vec, x: number, y: number, label: string): void => {
  assert.ok(samePoint(p, { x, y }), `${label}: (${p.x}, ${p.y}) is not (${x}, ${y})`)
}

test('a rose of size 0.8 pointing to north at 30°: needle tip, upright "N", and the first quarter turned clockwise', () => {
  const d = draw({ size: 0.8, northAngle: 30 })
  assert.deepEqual(d.notes, [])
  assertPoint(tip(d), 0.14586, 0.252637, 'needle tip')
  const n = text(d, 'N')
  assertPoint(n.at, 0.17043, 0.295193, '"N"')
  assert.equal(n.rotation, 0)
  assert.equal(n.part, 'label')
  const quarter = d.primitives.find(p => p.part === 'quarter')
  assert.ok(quarter !== undefined && quarter.kind === 'path' && quarter.closed)
  assertPoint(quarter.start, 0, 0, 'quarter starts at the centre')
  const [edge, arc] = quarter.segments
  assert.ok(edge.kind === 'line' && arc.kind === 'arc')
  assertPoint(edge.to, 0.065, 0.112583, 'quarter edge')
  assertPoint(arc.center, 0, 0, 'quarter arc centre')
  assertClose(arc.sweep, Math.PI / 2, 'quarter sweep')
})

test('a north arrow of size 0.8 pointing to north at 30°: tip and "N" along north', () => {
  const d = draw({ size: 0.8, symbol: 'arrow', northAngle: 30 })
  assert.deepEqual(d.notes, [])
  const s = Math.sin(Math.PI / 6)
  const c = Math.cos(Math.PI / 6)
  assertPoint(tip(d), 0.234 * s, 0.234 * c, 'tip')
  assertPoint(tip(d), 0.117, 0.202650, 'tip, as worked')
  assertPoint(text(d, 'N').at, 0.3198 * s, 0.3198 * c, '"N"')
  assert.equal(text(d, 'N').rotation, 0)
})

test('north unknown, null or absent: the rose and the arrow point up with a "?" in the lower-right quarter, and no note', () => {
  for (const symbol of ['rose', 'arrow']) {
    for (const input of [{ size: 0.8, symbol, northAngle: null }, { size: 0.8, symbol } as unknown as OfpCompassInput]) {
      const d = draw(input)
      assert.deepEqual(d.notes, [], symbol)
      const t = tip(d)
      assert.ok(Math.abs(t.x) < 1e-12 && t.y > 0, `${symbol}: tip on +y`)
      const q = text(d, '?')
      assertPoint(q.at, 0.1716, -0.1716, `${symbol}: "?"`)
      assert.equal(q.part, 'unknownMark')
      assert.equal(q.rotation, 0)
      assert.equal(q.mark, d.primitives.length - 1, 'the mark is numbered after the symbol')
    }
  }
  const known = draw({ size: 0.8, northAngle: 0 })
  assert.equal(known.primitives.some(p => p.part === 'unknownMark'), false, 'north 0 is known')
})

test('the rose\'s definition parts become this package\'s parts, in paint order', () => {
  const d = draw({ size: 0.8, northAngle: 0 })
  assert.deepEqual(d.primitives.map(p => `${p.part} ${p.kind}`), [
    'background circle', 'quarter path', 'quarter path', 'needle polyline',
    'outline circle', 'outline line', 'outline line', 'outline line', 'needle line', 'label text'
  ])
  assert.deepEqual(d.primitives.map(p => p.mark), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  const arrow = draw({ size: 0.8, symbol: 'arrow', northAngle: 0 })
  assert.deepEqual(arrow.primitives.map(p => `${p.part} ${p.kind}`), ['needle polyline', 'needle line', 'label text'])
})

test('the rose keeps SimpleDraw\'s geometry: circle at r stroked inside by its own pen, stubs to the box, shaft to the head', () => {
  const b = 0.975 * 0.8
  const r = b / 6
  const d = draw({ size: 0.8, northAngle: 0 }, { width: 0.03 })
  const circle = d.primitives.find(p => p.part === 'outline' && p.kind === 'circle')
  assert.ok(circle !== undefined && circle.kind === 'circle' && circle.stroke !== undefined)
  assertClose(circle.radius, r, 'circle radius')
  assert.equal(circle.stroke.side, 'inside')
  assertClose(circle.stroke.width, 0.08 * r, 'the pen is the rose\'s, not the paint\'s width')
  assert.equal(circle.stroke.artwork, true)
  const lines = d.primitives.filter(p => p.kind === 'line')
  const ends = lines.map(p => p.kind === 'line' ? [p.from, p.to] : [])
  assert.equal(lines.length, 4)
  assertPoint(ends[0][1], -b / 2, 0, 'west stub')
  assertPoint(ends[1][1], b / 2, 0, 'east stub')
  assertPoint(ends[2][1], 0, -b / 2, 'south stub')
  assertPoint(ends[3][0], 0, r, 'shaft from the circle')
  assertPoint(ends[3][1], 0, 0.374 * b - r, 'shaft to the head')
  assertPoint(tip(d), 0, 0.374 * b, 'tip')
  assertPoint(text(d, 'N').at, 0, 0.437 * b, '"N"')
  assertClose(text(d, 'N').height, 0.122117 * b, '"N" em', 1e-6)
})

test('paint: the fill colours the quarters and head; with no fill they are stroked; with no background there is no disc', () => {
  const d = draw({ size: 0.8, northAngle: 0 }, { stroke: '#112233', fill: '#445566', background: '#778899' })
  const bg = d.primitives[0]
  assert.ok(bg.kind === 'circle' && bg.fill?.color === '#778899' && bg.fill.role === 'ground')
  for (const p of d.primitives.filter(q => q.part === 'quarter' || q.kind === 'polyline')) {
    assert.ok(p.kind !== 'text' && p.fill?.color === '#445566' && p.fill.role === 'ink' && p.stroke === undefined)
  }
  for (const p of d.primitives.filter(q => q.kind === 'line' || q.part === 'outline')) {
    assert.ok(p.kind !== 'text' && p.stroke?.color === '#112233')
  }
  assert.equal(text(d, 'N').color, '#112233')
  const bare = draw({ size: 0.8, northAngle: 0 }, { fill: null, background: null, width: 0.02 })
  assert.equal(bare.primitives.some(p => p.part === 'background'), false)
  const filled = bare.primitives.filter(p => p.part === 'quarter' || p.kind === 'polyline')
  assert.equal(filled.length, 3)
  for (const p of filled) assert.ok(p.kind !== 'text' && p.fill === undefined && p.stroke?.width === 0.02 && p.stroke.side === undefined)
})

test('the caller\'s side is for items only: a compass keeps its own, silently', () => {
  const d = draw({ size: 0.8, northAngle: 0 }, { side: 'outside' })
  assert.deepEqual(d.notes, [])
  const circle = d.primitives.find(p => p.part === 'outline' && p.kind === 'circle')
  assert.ok(circle !== undefined && circle.kind === 'circle' && circle.stroke?.side === 'inside')
})

test('north is a direction: 390° and -330° draw as 30°', () => {
  const at30 = draw({ size: 0.8, northAngle: 30 })
  for (const northAngle of [390, -330, 30 + 360 * 5]) {
    const d = draw({ size: 0.8, northAngle })
    assert.deepEqual(d.notes, [])
    assertPoint(tip(d), tip(at30).x, tip(at30).y, String(northAngle))
  }
})

/** Points every shape of a lowered compass reaches, and its texts' box corners. */
function reach (p: Primitive): number {
  const r = (q: Vec): number => Math.hypot(q.x, q.y)
  switch (p.kind) {
    case 'line': return Math.max(r(p.from), r(p.to))
    case 'polyline': return Math.max(...p.points.map(r))
    case 'circle': case 'arc': return r(p.center) + p.radius
    case 'path': {
      // Each arc's radius is from the point the path has reached, not its start.
      let cur = p.start, most = r(cur)
      for (const g of p.segments) {
        if (g.kind === 'arc') {
          const radius = Math.hypot(cur.x - g.center.x, cur.y - g.center.y)
          const a = Math.atan2(cur.y - g.center.y, cur.x - g.center.x) + g.sweep
          most = Math.max(most, r(g.center) + radius)
          cur = { x: g.center.x + radius * Math.cos(a), y: g.center.y + radius * Math.sin(a) }
        } else {
          most = Math.max(most, r(g.to))
          cur = g.to
        }
      }
      return most
    }
    case 'text': {
      const b = textBox(p)
      return Math.max(...[[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]].map(([x, y]) => Math.hypot(x, y)))
    }
  }
}

test('everything, the upright "N" and "?" included, lies inside the circle of diameter size at every north angle', () => {
  for (const symbol of ['rose', 'arrow']) {
    for (const size of [0.8, 0.05, 12]) {
      for (let a = 0; a < 360; a += 3) {
        const d = draw({ size, symbol, northAngle: a })
        for (const p of d.primitives) assert.ok(reach(p) <= size / 2 * (1 + 1e-9), `${symbol} ${size} at ${a}°: ${p.part} ${p.kind} reaches ${reach(p)}`)
        if (symbol === 'rose') {
          const quarters = d.primitives.filter(p => p.part === 'quarter' && p.kind === 'path')
          assert.ok(quarters.length > 0 && quarters.every(p => reach(p) > size / 8), `${size} at ${a}°: the quarters' arcs are measured`)
        }
      }
      const unknown = draw({ size, symbol, northAngle: null })
      for (const p of unknown.primitives) assert.ok(reach(p) <= size / 2 * (1 + 1e-9), `${symbol} ${size} unknown: ${p.part} reaches ${reach(p)}`)
    }
  }
})

test('guards: an unusable size draws nothing; an unknown symbol draws the rose; a north that is not a finite number is unknown', () => {
  for (const size of [0, -1, Number.NaN, Infinity, '1', undefined]) {
    const d = draw({ size, northAngle: 0 } as unknown as OfpCompassInput)
    assert.deepEqual([d.primitives.length, d.notes.map(n => n.code)], [0, ['invalid-value']], String(size))
  }
  assert.deepEqual(draw(null as unknown as OfpCompassInput).notes.map(n => n.code), ['invalid-value'])
  const star = draw({ size: 0.8, symbol: 'star', northAngle: 0 })
  assert.deepEqual(star.notes.map(n => n.code), ['unknown-value'])
  assert.ok(star.primitives.some(p => p.part === 'quarter'), 'the rose')
  for (const northAngle of [Number.NaN, Infinity, '30', {}]) {
    const d = draw({ size: 0.8, northAngle } as unknown as OfpCompassInput)
    assert.deepEqual(d.notes.map(n => n.code), ['invalid-value'], String(northAngle))
    assert.ok(d.primitives.some(p => p.part === 'unknownMark'), `${String(northAngle)}: drawn as unknown`)
  }
})
