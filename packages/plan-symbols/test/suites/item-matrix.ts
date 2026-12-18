// Every item type at its typical size and at four awkward ones (small, tiny,
// long and deep), each at four line widths and with every side the caller may
// ask for: the drawing stays inside the rectangle, nothing is flagged beyond
// the outline, a type is never boxed at its typical size, a box carries the
// type's own outline role and side, and hob rings never crowd each other.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RING_RADIUS } from '../../src/format/definitions/hob-rings.ts'
import { ITEM_SYMBOLS, ITEM_TYPES, RING_GAP } from '../../src/ofp/items.ts'
import type { Primitive, SymbolDrawing } from '../../src/index.ts'
import { TYPICAL, assertRectangle, codes, drawItem } from '../lib/items.ts'

const WIDTHS = [0.005, 0.01, 0.02, 0.03] as const
const SIDES = [undefined, 'inside', 'centered', 'outside'] as const
const AWKWARD: ReadonlyArray<readonly [string, number, number]> = [
  ['small', 0.2, 0.2],
  ['tiny', 0.02, 0.02],
  ['long', 3, 0.3],
  ['deep', 0.3, 3]
]
/** The types with hob rings. */
const HOBS = ['stovetop', 'rangeCooker']
/** `other` draws its rectangle stroked so. */
const OTHER_BOX = { role: 'outline', side: 'inside' } as const

const within = (d: SymbolDrawing, w: number, depth: number): boolean => {
  const b = d.bounds
  const tol = 1e-9 * Math.max(1, w, depth)
  return b !== null && b.minX >= -w / 2 - tol && b.maxX <= w / 2 + tol && b.minY >= -depth / 2 - tol && b.maxY <= depth / 2 + tol
}

/** A hob's rings: filled circles of the ring's radius among the details. */
const rings = (d: SymbolDrawing): Array<Extract<Primitive, { kind: 'circle' }>> =>
  d.primitives.filter((p): p is Extract<Primitive, { kind: 'circle' }> =>
    p.kind === 'circle' && p.part === 'detail' && p.fill !== undefined && Math.abs(p.radius - RING_RADIUS) <= 1e-12)

function check (type: string, w: number, depth: number, typical: boolean): void {
  const box = Object.hasOwn(ITEM_SYMBOLS, type) ? ITEM_SYMBOLS[type].box : OTHER_BOX
  for (const width of WIDTHS) {
    for (const side of SIDES) {
      const label = `${type} ${w} × ${depth} at ${width}${side !== undefined ? `, ${side}` : ''}`
      const d = drawItem(type, w, depth, { width, ...(side !== undefined ? { side } : {}) })
      const noted = codes(d)
      assert.ok(d.primitives.length > 0, `${label}: nothing drawn`)
      assert.ok(noted.every(c => c === 'drawn-as-box'), `${label}: noted ${noted.join(', ')}`)
      if (typical) assert.deepEqual(noted, [], `${label}: boxed at its typical size`)
      assert.ok(within(d, w, depth), `${label}: outside its rectangle`)
      assert.ok(d.primitives.every(p => p.kind !== 'text' && p.beyondOutline !== true), `${label}: text, or beyond the outline`)
      if (noted.includes('drawn-as-box') || type === 'other') {
        const p = assertRectangle(d, w, depth, label)
        assert.ok(p.kind === 'polyline' && p.stroke !== undefined, `${label}: the box is not stroked`)
        assert.equal(p.stroke.role, box.role, `${label}: the box's role`)
        const expected = box.role === 'outline' && side !== undefined ? side : box.side ?? 'centered'
        assert.equal(p.stroke.side ?? 'centered', expected, `${label}: the box's side`)
        assert.equal(p.part, box.role === 'outline' ? 'body' : 'detail', `${label}: the box's part`)
        if (box.role === 'hidden') assert.equal(p.stroke.dash, 'dashed', `${label}: a hidden box is dashed`)
      }
      const r = rings(d)
      if (typical && HOBS.includes(type)) assert.ok(r.length > 0, `${label}: no rings to check`)
      for (let i = 0; i < r.length; i++) {
        for (let j = i + 1; j < r.length; j++) {
          const gap = Math.hypot(r[i].center.x - r[j].center.x, r[i].center.y - r[j].center.y) - r[i].radius - r[j].radius
          assert.ok(gap >= RING_GAP - 1e-9, `${label}: rings ${gap} m apart`)
        }
      }
    }
  }
}

test('the matrix covers every type, each with a typical size but other', () => {
  assert.equal(ITEM_TYPES.length, 57)
  assert.deepEqual(Object.keys(TYPICAL).sort(), ITEM_TYPES.filter(t => t !== 'other').sort())
})

for (const type of ITEM_TYPES) {
  test(`${type}: typical, small, tiny, long and deep, at every width and side`, () => {
    const [w, depth] = TYPICAL[type] ?? [1, 0.5]
    check(type, w, depth, type !== 'other')
    for (const [, aw, ad] of AWKWARD) check(type, aw, ad, false)
  })
}
