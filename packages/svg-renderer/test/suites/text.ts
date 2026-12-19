// Text layout: each line's direction by the first strong character, widths
// estimated from character classes, and the block's anchors and baselines.
// Expected positions are worked by hand from the constants: 0.55 em narrow,
// 1 em wide, 0 for marks; 1.2 em between baselines; ascent 0.8, descent 0.2.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BIDI_DATA_PATH, generateBidiData } from '../../tools/gen-bidi.ts'
import { bundleForBrowser, evaluateInBrowserLikeContext } from '../lib/browser.ts'
import { bidiClass, estimateWidthEm, layoutText, lineDirection, splitLines, type TextLayout } from '../../src/text.ts'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const near = (actual: number, expected: number, what: string): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, expected ${expected}`)
}

interface ExpectedLine { text: string, direction: 'ltr' | 'rtl', anchor: 'middle' | 'start', x: number, y: number, width: number }

function assertLayout (layout: TextLayout, lines: ExpectedLine[], box: [number, number, number, number]): void {
  assert.equal(layout.lines.length, lines.length, 'line count')
  lines.forEach((e, i) => {
    const a = layout.lines[i]
    assert.equal(a.text, e.text, `line ${i} text`)
    assert.equal(a.direction, e.direction, `line ${i} direction`)
    assert.equal(a.anchor, e.anchor, `line ${i} anchor`)
    near(a.x, e.x, `line ${i} x`)
    near(a.y, e.y, `line ${i} y`)
    near(a.width, e.width, `line ${i} width`)
  })
  near(layout.box.minX, box[0], 'box minX')
  near(layout.box.minY, box[1], 'box minY')
  near(layout.box.maxX, box[2], 'box maxX')
  near(layout.box.maxY, box[3], 'box maxY')
}

test('the committed bidi data is what node tools/gen-bidi.ts writes from the committed Unicode file', () => {
  const committedPath = path.join(packageDir, BIDI_DATA_PATH)
  assert.ok(fs.existsSync(committedPath), `${BIDI_DATA_PATH} is missing; run node tools/gen-bidi.ts`)
  const committed = fs.readFileSync(committedPath, 'utf8').replace(/\r\n/g, '\n')
  const fresh = generateBidiData()
  if (committed !== fresh) {
    const a = committed.split('\n')
    const b = fresh.split('\n')
    const i = a.findIndex((l, n) => l !== b[n])
    assert.fail(`${BIDI_DATA_PATH} is stale (first difference at line ${i + 1}); run node tools/gen-bidi.ts and review the change`)
  }
})

test('bidi classes from the data, including unassigned code points in right-to-left blocks', () => {
  assert.equal(bidiClass(0x41), 'L')
  assert.equal(bidiClass(0x5D0), 'R') // Hebrew alef
  assert.equal(bidiClass(0x627), 'AL') // Arabic alef
  assert.equal(bidiClass(0x200F), 'R') // RLM
  assert.equal(bidiClass(0x5FF), 'R') // unassigned, Hebrew block default
  assert.equal(bidiClass(0x2067), 'RLI')
  assert.equal(bidiClass(0x2069), 'PDI')
  assert.equal(bidiClass(0x660), undefined) // Arabic-Indic zero: AN, not strong
  assert.equal(bidiClass(0x30), undefined) // digit zero: EN
  assert.equal(bidiClass(0x20), undefined) // space: WS
  assert.equal(bidiClass(0x4E00), 'L') // Han
})

test('Arabic and Hebrew lines are right to left; Chinese is left to right', () => {
  assert.equal(lineDirection('مطبخ'), 'rtl')
  assert.equal(lineDirection('מטבח'), 'rtl')
  assert.equal(lineDirection('厨房'), 'ltr')
})

test('a mixed line takes the direction of its first strong character', () => {
  assert.equal(lineDirection('Kitchen مطبخ'), 'ltr')
  assert.equal(lineDirection('مطبخ Kitchen'), 'rtl')
  assert.equal(lineDirection('(2) מטבח Room'), 'rtl')
})

test('Arabic-Indic digits are not strong: the next strong character decides', () => {
  assert.equal(lineDirection('١٢٣ مطبخ'), 'rtl')
  assert.equal(lineDirection('١٢٣ Room'), 'ltr')
  assert.equal(lineDirection('١٢٣'), 'ltr')
})

test('a line starting with an RLM is right to left', () => {
  assert.equal(lineDirection('‏Room 5'), 'rtl')
  assert.equal(lineDirection('‎مطبخF'), 'ltr') // LRM is L
})

test('characters inside an isolate are skipped, to the end of the line if it is not closed', () => {
  assert.equal(lineDirection('⁧مطبخ⁩ Room'), 'ltr')
  assert.equal(lineDirection('⁦Room⁩ مطبخ'), 'rtl')
  assert.equal(lineDirection('⁧مطبخ'), 'ltr')
  assert.equal(lineDirection('⁨⁦a⁩b⁩ מ'), 'rtl') // nested
})

test('an empty string has no lines and a zero box', () => {
  assert.deepEqual(splitLines(''), [])
  assertLayout(layoutText('', 1), [], [0, 0, 0, 0])
})

test('a string of only spaces is one left-to-right line with its spaces kept', () => {
  assertLayout(layoutText('   ', 1), [{ text: '   ', direction: 'ltr', anchor: 'middle', x: 0, y: 0.3, width: 1.65 }], [-0.825, -0.5, 0.825, 0.5])
  assert.equal(layoutText('a  b', 1).lines[0].text, 'a  b')
})

test('widths: Latin 0.55 em, CJK and full-width 1 em, combining marks 0', () => {
  near(estimateWidthEm('Hall'), 2.2, 'Latin')
  near(estimateWidthEm('厨房'), 2, 'Chinese')
  near(estimateWidthEm('キッチン'), 4, 'Katakana')
  near(estimateWidthEm('ＡＢ'), 2, 'full-width')
  near(estimateWidthEm('é'), 0.55, 'e with combining acute')
  near(estimateWidthEm('שָׁלוֹם'), 2.2, 'Hebrew with points (4 letters, 3 marks)')
  near(estimateWidthEm('‏ab'), 1.1, 'RLM takes no width')
  near(estimateWidthEm('😀'), 1, 'emoji, one code point not two')
})

test('one line is centred on the position, baseline 0.3 em below it', () => {
  // size 2: width 4 × 0.55 × 2 = 4.4; height 2; top −1; baseline −1 + 0.8 × 2.
  assertLayout(layoutText('Hall', 2), [{ text: 'Hall', direction: 'ltr', anchor: 'middle', x: 0, y: 0.6, width: 4.4 }], [-2.2, -1, 2.2, 1])
  assertLayout(layoutText('מטבח', 1), [{ text: 'מטבח', direction: 'rtl', anchor: 'middle', x: 0, y: 0.3, width: 2.2 }], [-1.1, -0.5, 1.1, 0.5])
})

test('CRLF, CR and LF each end a line, and no carriage return is left in a line', () => {
  assert.deepEqual(splitLines('A\r\nB\rC\nD'), ['A', 'B', 'C', 'D'])
  const layout = layoutText('Bed\r\nRoom', 1)
  assert.deepEqual(layout.lines.map(l => l.text), ['Bed', 'Room'])
})

test('left-to-right lines start at the block\'s left edge', () => {
  // widths 1.65 and 3.3; block 3.3 wide, so the left edge is −1.65.
  // height (1.2 + 1) = 2.2; top −1.1; baselines −1.1 + 0.8 and + 1.2.
  assertLayout(layoutText('Bed\nRoom 2', 1), [
    { text: 'Bed', direction: 'ltr', anchor: 'start', x: -1.65, y: -0.3, width: 1.65 },
    { text: 'Room 2', direction: 'ltr', anchor: 'start', x: -1.65, y: 0.9, width: 3.3 }
  ], [-1.65, -1.1, 1.65, 1.1])
})

test('right-to-left lines start at the block\'s right edge', () => {
  // widths 4 × 0.55 = 2.2 and 8 × 0.55 = 4.4; block 4.4 wide, right edge 2.2.
  assertLayout(layoutText('مطبخ\nغرفة نوم', 1), [
    { text: 'مطبخ', direction: 'rtl', anchor: 'start', x: 2.2, y: -0.3, width: 2.2 },
    { text: 'غرفة نوم', direction: 'rtl', anchor: 'start', x: 2.2, y: 0.9, width: 4.4 }
  ], [-2.2, -1.1, 2.2, 1.1])
})

test('a mixed block: each line starts at the edge for its own direction', () => {
  // size 0.5; widths 7 × 0.55 × 0.5 = 1.925, 4 × 0.55 × 0.5 = 1.1, 2 × 0.5 = 1.
  // Block 1.925 wide. Height (2 × 1.2 + 1) × 0.5 = 1.7; top −0.85;
  // baselines −0.85 + 0.4, + 0.6 and + 1.2.
  assertLayout(layoutText('Kitchen\nمطبخ\n厨房', 0.5), [
    { text: 'Kitchen', direction: 'ltr', anchor: 'start', x: -0.9625, y: -0.45, width: 1.925 },
    { text: 'مطبخ', direction: 'rtl', anchor: 'start', x: 0.9625, y: 0.15, width: 1.1 },
    { text: '厨房', direction: 'ltr', anchor: 'start', x: -0.9625, y: 0.75, width: 1 }
  ], [-0.9625, -0.85, 0.9625, 0.85])
})

test('an empty line inside a block keeps its place', () => {
  const layout = layoutText('A\n\nB', 1)
  assert.deepEqual(layout.lines.map(l => l.text), ['A', '', 'B'])
  near(layout.lines[2].y - layout.lines[0].y, 2.4, 'first to last baseline')
})

test('the module bundles for the browser and runs without Node globals', async () => {
  const bundle = await bundleForBrowser({ entry: path.join(packageDir, 'src', 'text.ts') })
  const mod = await evaluateInBrowserLikeContext(bundle)
  const layout = (mod.layoutText as typeof layoutText)('מטבח\nRoom', 1)
  // JSON, because the arrays come from the other context's Array.
  assert.equal(JSON.stringify(layout.lines.map(l => [l.direction, l.anchor])), '[["rtl","start"],["ltr","start"]]')
})
