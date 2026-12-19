// Scale bars: worked answers for the bar and its labels in every unit, the
// label rule's integer rounding and refinement, thinning, the caller's own
// labels, paint, the guards, and the labels' place below the bar.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawOfpScaleBar, formatScaleBarLabels } from '../../src/index.ts'
import type { OfpScaleBarInput, Primitive, SymbolDrawing, SymbolPaint } from '../../src/index.ts'
import { textBox, textEms } from '../../src/bounds.ts'
import { assertClose, assertCorners, noSafetyNet } from '../lib/check.ts'

const draw = (input: OfpScaleBarInput, paint?: SymbolPaint): SymbolDrawing => noSafetyNet(drawOfpScaleBar(input, paint), JSON.stringify(input))

type Text = Extract<Primitive, { kind: 'text' }>
const texts = (d: SymbolDrawing): Text[] => d.primitives.filter((p): p is Text => p.kind === 'text')

/** The labels as written, their x positions, and their common y. */
function assertLabels (d: SymbolDrawing, labels: string[], xs: number[] | undefined, y: number | undefined, label: string): void {
  const t = texts(d)
  assert.deepEqual(t.map(p => p.text), labels, label)
  if (xs !== undefined) xs.forEach((x, i) => assertClose(t[i].at.x, x, `${label}: "${labels[i]}" x`))
  if (y !== undefined) for (const p of t) assertClose(p.at.y, y, `${label}: "${p.text}" y`)
  for (const p of t) {
    assert.equal(p.part, 'label')
    assert.equal(p.anchor, 'middle')
    assert.equal(p.rotation, 0)
    assert.equal(p.role, 'label')
  }
}

test('length 2 in 4 divisions, metres: depth 0.05, filled blocks from the first, labels at every boundary', () => {
  const d = draw({ length: 2, divisions: 4, units: 'm' })
  assert.deepEqual(d.notes, [])
  const blocks = d.primitives.filter(p => p.part === 'block')
  assert.equal(blocks.length, 2)
  assertCorners(blocks[0], [[-1, -0.025], [-0.5, -0.025], [-0.5, 0.025], [-1, 0.025]], 'first block')
  assertCorners(blocks[1], [[0, -0.025], [0.5, -0.025], [0.5, 0.025], [0, 0.025]], 'third block')
  assertLabels(d, ['0', '0.5', '1', '1.5', '2 m'], [-1, -0.5, 0, 0.5, 1], -0.079, 'labels')
  for (const t of texts(d)) assertClose(t.height, 0.06, 'em 1.2 depths')
})

test('the bar runs along x for the whole length and is length / 40 deep, so length and depth cannot be swapped', () => {
  const d = draw({ length: 3, divisions: 3 })
  for (const part of ['background', 'outline'] as const) {
    assertCorners(d.primitives.find(p => p.part === part), [[-1.5, -0.0375], [1.5, -0.0375], [1.5, 0.0375], [-1.5, 0.0375]], part)
  }
  const blocks = d.primitives.filter(p => p.part === 'block')
  assertCorners(blocks[0], [[-1.5, -0.0375], [-0.5, -0.0375], [-0.5, 0.0375], [-1.5, 0.0375]], 'first block')
  assertCorners(blocks[1], [[0.5, -0.0375], [1.5, -0.0375], [1.5, 0.0375], [0.5, 0.0375]], 'last block')
  assertClose(d.bounds?.minX ?? 0, -1.5 - textEms('0') * 0.09 / 2, 'bounds reach the first label', 1e-9)
})

test('length 2 in 3 divisions: thirds rounded to 0.01 m', () => {
  assertLabels(draw({ length: 2, divisions: 3 }), ['0', '0.67', '1.33', '2 m'], [-1, -1 / 3, 1 / 3, 1], undefined, 'thirds')
})

test('length 3.048 in 2, feet and inches and decimal feet', () => {
  assertLabels(draw({ length: 3.048, divisions: 2, units: 'ftIn' }), ['0', "5'", "10'"], [-1.524, 0, 1.524], undefined, 'ftIn')
  assertLabels(draw({ length: 3.048, divisions: 2, units: 'ft' }), ['0', '5', '10 ft'], [-1.524, 0, 1.524], undefined, 'ft')
})

test('labels of the wrong length are ignored, with one note, and the labels formatted', () => {
  const d = draw({ length: 2, divisions: 4, units: 'm', labels: ['a', 'b', 'c'] })
  assert.deepEqual(d.notes.map(n => n.code), ['labels-ignored'])
  assertLabels(d, ['0', '0.5', '1', '1.5', '2 m'], undefined, undefined, 'formatted')
})

test('no units: the file\'s displayUnits, feet and inches in eighths', () => {
  const d = draw({ length: 2, divisions: 4, displayUnits: 'ftIn' })
  assert.deepEqual(d.notes, [])
  assertLabels(d, ['0', '1\'-7 5/8"', '3\'-3 3/8"', '4\'-11"', '6\'-6 3/4"'], undefined, undefined, 'ftIn')
})

test('11.999 inches rounds to 12 before it is split into feet and inches', () => {
  assertLabels(draw({ length: 1.2191, divisions: 4, units: 'ftIn' }), ['0', "1'", "2'", "3'", "4'"], undefined, undefined, 'ftIn')
})

test('20 divisions of 2 m: labels that would touch are thinned to every second boundary', () => {
  assertLabels(draw({ length: 2, divisions: 20 }), ['0', '0.2', '0.4', '0.6', '0.8', '1', '1.2', '1.4', '1.6', '1.8', '2 m'], undefined, undefined, 'every second')
})

test('21 divisions of 2 m: every second boundary, the one before the last dropped where it touches the last', () => {
  const d = draw({ length: 2, divisions: 21 })
  assertLabels(d, ['0', '0.19', '0.38', '0.57', '0.76', '0.95', '1.14', '1.33', '1.52', '1.71', '2 m'], undefined, undefined, 'thinned')
  assertClose(texts(d)[9].at.x, -1 + 18 * 2 / 21, '"1.71" at boundary 18')
})

test('decimal ties round up, in whole nanometres: 1.005 m is 1.01, and 1.05 cm is 1.1', () => {
  assertLabels(draw({ length: 2.01, divisions: 2 }), ['0', '1.01', '2.01 m'], undefined, undefined, 'metres')
  assertLabels(draw({ length: 0.021, divisions: 2, units: 'cm' }), ['0', '1.1', '2.1 cm'], undefined, undefined, 'centimetres')
})

test('feet and inches below an inch, and a 0 written before a fraction', () => {
  assertLabels(draw({ length: 0.03175, divisions: 2, units: 'ftIn' }), ['0', '5/8"', '1 1/4"'], undefined, undefined, 'below an inch')
  assertLabels(draw({ length: 0.61595, divisions: 2, units: 'ftIn' }), ['0', '1\'-0 1/8"', '2\'-0 1/4"'], undefined, undefined, '97 and 194 eighths')
})

test('formatScaleBarLabels: every unit, its step, and the unit once after the last label', () => {
  const table: Array<[number, number, string, string[]]> = [
    [2, 4, 'm', ['0', '0.5', '1', '1.5', '2 m']],
    [1, 3, 'cm', ['0', '33.3', '66.7', '100 cm']],
    [0.01, 4, 'mm', ['0', '3', '5', '8', '10 mm']],
    [3.048, 3, 'ft', ['0', '3.33', '6.67', '10 ft']],
    [0.254, 3, 'in', ['0', '3.3', '6.7', '10 in']],
    [0.3048, 1, 'ftIn', ['0', "1'"]],
    [0.0254 * 7, 1, 'ftIn', ['0', '7"']],
    [0.0254 * 25, 1, 'ftIn', ['0', '2\'-1"']]
  ]
  for (const [length, divisions, units, labels] of table) {
    assert.deepEqual(formatScaleBarLabels(length, divisions, units), { labels, notes: [] }, `${length} ${divisions} ${units}`)
  }
})

test('formatScaleBarLabels: the step is made finer while two labels are equal, at most three times', () => {
  assert.deepEqual(formatScaleBarLabels(0.003, 3, 'm').labels, ['0', '0.001', '0.002', '0.003 m'])
  assert.deepEqual(formatScaleBarLabels(0.0015875, 2, 'ftIn').labels, ['0', '1/32"', '1/16"'])
  assert.deepEqual(formatScaleBarLabels(1e-9, 2, 'm').labels, ['0', '0', '0 m'], 'still equal after three: kept')
  assert.deepEqual(formatScaleBarLabels(0.0254 * 0.6 / 64, 1, 'ftIn').labels, ['0', '1/64"'], 'a sixty-fourth, the finest')
})

test('formatScaleBarLabels: guarded, never throws, at most 1001 labels', () => {
  const codes = (x: { notes: Array<{ code: string }> }): string[] => x.notes.map(n => n.code)
  for (const length of [0, -1, Number.NaN, Infinity]) {
    const out = formatScaleBarLabels(length, 4, 'm')
    assert.deepEqual([out.labels, codes(out)], [[], ['invalid-value']], String(length))
  }
  for (const divisions of [0, 0.3, Number.NaN]) {
    const out = formatScaleBarLabels(2, divisions, 'm')
    assert.deepEqual([out.labels, codes(out)], [[], ['invalid-value']], String(divisions))
  }
  const rounded = formatScaleBarLabels(2, 2.4, 'm')
  assert.deepEqual([rounded.labels, codes(rounded)], [['0', '1', '2 m'], ['invalid-value']])
  const yards = formatScaleBarLabels(2, 2, 'yd')
  assert.deepEqual([yards.labels, codes(yards)], [['0', '1', '2 m'], ['unknown-value']])
  const many = formatScaleBarLabels(2, 1e9, 'm')
  assert.equal(many.labels.length, 1001)
  assert.deepEqual(codes(many), ['count-capped'])
  const huge = formatScaleBarLabels(1e9, 2, 'm')
  assert.deepEqual([huge.labels, codes(huge)], [['0', '500000', '1000000 m'], ['invalid-value']])
  assert.deepEqual(codes(formatScaleBarLabels(undefined as unknown as number, 'x' as unknown as number, 3 as unknown as string)), ['invalid-value'])
})

test('the caller\'s labels: used when there is one string per boundary; otherwise formatted, noted', () => {
  const own = draw({ length: 2, divisions: 2, labels: ['start', 'middle', 'end'] })
  assert.deepEqual(own.notes, [])
  assertLabels(own, ['start', 'middle', 'end'], [-1, 0, 1], undefined, 'own')
  for (const labels of [['a', 3, 'c'], 'abc', [...Array(1002)].map(() => 'x')]) {
    const d = draw({ length: 2, divisions: 2, labels } as unknown as OfpScaleBarInput)
    assert.ok(d.notes.some(n => n.code === 'labels-ignored'), JSON.stringify(labels).slice(0, 40))
    assertLabels(d, ['0', '1', '2 m'], undefined, undefined, 'formatted')
  }
  const tooMany = draw({ length: 2, divisions: 2, labels: [...Array(1002)].map(() => 'x') })
  assert.deepEqual(tooMany.notes.map(n => n.code), ['labels-ignored', 'count-capped'])
})

test('units: units, then displayUnits, then metres, an unknown value of either skipped with a note', () => {
  const pick = (units: unknown, displayUnits: unknown): [string, string[]] => {
    const d = draw({ length: 2, divisions: 2, units, displayUnits } as unknown as OfpScaleBarInput)
    return [texts(d).at(-1)?.text ?? '', d.notes.map(n => n.code)]
  }
  assert.deepEqual(pick('cm', 'mm'), ['200 cm', []])
  assert.deepEqual(pick(undefined, 'mm'), ['2000 mm', []])
  assert.deepEqual(pick(undefined, undefined), ['2 m', []])
  assert.deepEqual(pick('yd', 'cm'), ['200 cm', ['unknown-value']])
  assert.deepEqual(pick('yd', 'furlong'), ['2 m', ['unknown-value', 'unknown-value']])
  assert.deepEqual(pick(3, null), ['2 m', ['unknown-value', 'unknown-value']])
})

test('divisions: absent 4; unusable 4, noted; rounded, noted; over 1000 capped', () => {
  const blocks = (d: SymbolDrawing): number => d.primitives.filter(p => p.part === 'block').length
  const absent = draw({ length: 2 })
  assert.deepEqual([blocks(absent), absent.notes], [2, []])
  for (const divisions of [0.3, -2, Number.NaN, '3']) {
    const d = draw({ length: 2, divisions } as unknown as OfpScaleBarInput)
    assert.deepEqual([blocks(d), d.notes.map(n => n.code)], [2, ['invalid-value']], String(divisions))
  }
  const rounded = draw({ length: 2, divisions: 2.6 })
  assert.deepEqual([blocks(rounded), rounded.notes.map(n => n.code)], [2, ['invalid-value']])
  assert.equal(texts(rounded).length, 4)
  const capped = draw({ length: 2, divisions: 5000 })
  assert.deepEqual([blocks(capped), capped.notes.map(n => n.code)], [500, ['count-capped']])
})

test('paint: blocks take the fill, or are stroked with none; the ground is the background, or absent; the pen is the bar\'s', () => {
  const d = draw({ length: 2, divisions: 4 }, { stroke: '#112233', fill: '#445566', background: '#778899', width: 0.03 })
  const bg = d.primitives.find(p => p.part === 'background')
  assert.ok(bg !== undefined && bg.kind !== 'text' && bg.fill?.color === '#778899' && bg.fill.role === 'ground')
  for (const b of d.primitives.filter(p => p.part === 'block')) assert.ok(b.kind !== 'text' && b.fill?.color === '#445566' && b.stroke === undefined)
  const outline = d.primitives.find(p => p.part === 'outline')
  assert.ok(outline !== undefined && outline.kind !== 'text' && outline.stroke !== undefined)
  assert.deepEqual(outline.stroke, { color: '#112233', width: 0.05 * 0.05, dash: 'solid', side: 'inside', role: 'outline', weight: 'nominal', artwork: true })
  for (const t of texts(d)) assert.equal(t.color, '#112233')
  const bare = draw({ length: 2, divisions: 4 }, { fill: null, background: null, width: 0.004, side: 'outside' })
  assert.deepEqual(bare.notes, [])
  assert.equal(bare.primitives.some(p => p.part === 'background'), false)
  for (const b of bare.primitives.filter(p => p.part === 'block')) assert.ok(b.kind !== 'text' && b.fill === undefined && b.stroke?.width === 0.004)
  const outlineBare = bare.primitives.find(p => p.part === 'outline')
  assert.ok(outlineBare !== undefined && outlineBare.kind !== 'text' && outlineBare.stroke?.side === 'inside', 'the caller\'s side is for items only')
})

test('guards: a length that is not a positive finite number draws nothing; one over 1e6 m is clamped', () => {
  for (const length of [0, -2, Number.NaN, Infinity, '2', undefined]) {
    const d = draw({ length } as unknown as OfpScaleBarInput)
    assert.deepEqual([d.primitives.length, d.notes.map(n => n.code)], [0, ['invalid-value']], String(length))
  }
  assert.deepEqual(draw(null as unknown as OfpScaleBarInput).notes.map(n => n.code), ['invalid-value'])
  const huge = draw({ length: 5e6 })
  assert.deepEqual(huge.notes.map(n => n.code), ['invalid-value'])
  assertClose(huge.bounds?.maxX ?? 0, 5e5 + textEms('1000000 m') * 1.2 * 25_000 / 2, 'clamped to 1e6 m', 1e-3)
})

test('labels lie below the bar, within half the widest label of its ends, and no two kept labels touch', () => {
  for (const units of ['m', 'cm', 'mm', 'ft', 'in', 'ftIn']) {
    for (const length of [0.05, 0.3, 1, 2, 3.7, 10, 25]) {
      for (const divisions of [1, 2, 3, 4, 5, 7, 10, 12, 20, 33, 100]) {
        const d = draw({ length, divisions, units })
        const label = `${length} ${divisions} ${units}`
        const depth = length / 40
        const em = 1.2 * depth
        const t = texts(d)
        assert.ok(t.length >= 2, `${label}: at least the two ends`)
        assertClose(t[0].at.x, -length / 2, `${label}: first`)
        assertClose(t.at(-1)?.at.x ?? 0, length / 2, `${label}: last`)
        const widest = Math.max(...t.map(p => textEms(p.text) * em))
        for (const p of t) {
          const b = textBox(p)
          assert.ok(b.maxY <= -depth / 2 + 1e-12, `${label}: "${p.text}" reaches the bar`)
          assert.ok(b.minX >= -length / 2 - widest / 2 - 1e-12 && b.maxX <= length / 2 + widest / 2 + 1e-12, `${label}: "${p.text}" beyond the ends`)
        }
        if (t.length > 2) {
          for (let i = 0; i + 1 < t.length; i++) {
            const need = (textEms(t[i].text) + textEms(t[i + 1].text)) * em / 2 + 0.8 * em
            assert.ok(t[i + 1].at.x - t[i].at.x >= need - 1e-12, `${label}: "${t[i].text}" and "${t[i + 1].text}" touch`)
          }
        }
      }
    }
  }
})
