// Lengths written in OFP's display units, and which unit applies. An inch is
// exactly 0.0254 m (spec section 4.1); imperial lengths go to 1/16 inch.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayUnit, formatLength } from '../../src/units.ts'

test('metres: at least two places, to the millimetre', () => {
  assert.equal(formatLength(3, 'm'), '3.00 m')
  assert.equal(formatLength(2.4, 'm'), '2.40 m')
  assert.equal(formatLength(1.234, 'm'), '1.234 m')
  assert.equal(formatLength(1.2346, 'm'), '1.235 m')
  assert.equal(formatLength(0, 'm'), '0.00 m')
})

test('centimetres to the millimetre, millimetres whole', () => {
  assert.equal(formatLength(3, 'cm'), '300 cm')
  assert.equal(formatLength(0.125, 'cm'), '12.5 cm')
  assert.equal(formatLength(3, 'mm'), '3000 mm')
  assert.equal(formatLength(1.2346, 'mm'), '1235 mm')
})

test('feet as a decimal to two places', () => {
  // 3 m = 3 / 0.3048 = 9.8425 ft.
  assert.equal(formatLength(3, 'ft'), '9.84 ft')
  assert.equal(formatLength(0.3048, 'ft'), '1.00 ft')
})

test('inches, and feet and inches, to the nearest 1/16 inch, fractions reduced', () => {
  // 3 m = 118.110 in = 1889.76 sixteenths, so 1890 = 118 2/16 = 118 1/8.
  assert.equal(formatLength(3, 'in'), '118 1/8 in')
  assert.equal(formatLength(3, 'ftIn'), '9′ 10 1/8″')
  assert.equal(formatLength(0.0254 * 12, 'ftIn'), '1′ 0″')
  assert.equal(formatLength(0.0254 * 0.75, 'ftIn'), '3/4″')
  assert.equal(formatLength(0.0254 * 0.75, 'in'), '3/4 in')
  assert.equal(formatLength(0.0254 * 30.5, 'ftIn'), '2′ 6 1/2″')
  assert.equal(formatLength(0, 'ftIn'), '0″')
})

test('a length is a distance: the sign is dropped; one that is not finite is "?"', () => {
  assert.equal(formatLength(-2.4, 'm'), '2.40 m')
  assert.equal(formatLength(Number.NaN, 'm'), '?')
})

test('the unit: the element\'s own, else the file\'s displayUnits, else metres; anything else is passed over', () => {
  assert.equal(displayUnit('mm', 'ftIn'), 'mm')
  assert.equal(displayUnit(undefined, 'ftIn'), 'ftIn')
  assert.equal(displayUnit(undefined, undefined), 'm')
  assert.equal(displayUnit('yards', 'cm'), 'cm')
  assert.equal(displayUnit(undefined, 'furlongs'), 'm')
})
