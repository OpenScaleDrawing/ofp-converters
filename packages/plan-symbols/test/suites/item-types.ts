// The item type table against OpenFloorPlan's list of item types (OFP 18.1):
// every type OFP names is drawn, with a symbol or, for `other` alone, as its
// rectangle; and the table names nothing OFP does not.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Report } from '../../src/guard.ts'
import { ITEM_SYMBOLS, ITEM_TYPES, RECTANGLE_TYPES } from '../../src/ofp/items.ts'
import { OFP_ITEM_TYPES } from '../fixtures/ofp/item-types.ts'

test('the list of OpenFloorPlan item types holds 57 distinct names, other among them', () => {
  assert.equal(OFP_ITEM_TYPES.length, 57)
  assert.equal(new Set(OFP_ITEM_TYPES).size, 57)
  assert.ok(OFP_ITEM_TYPES.includes('other'))
})

test('the type table\'s keys are exactly OpenFloorPlan\'s item types', () => {
  assert.deepEqual([...ITEM_TYPES].sort(), [...OFP_ITEM_TYPES].sort())
  assert.equal(new Set(ITEM_TYPES).size, ITEM_TYPES.length, 'no type is listed twice')
})

test('every type but other has a symbol; other alone is drawn as its rectangle', () => {
  assert.deepEqual(RECTANGLE_TYPES, ['other'])
  assert.deepEqual(Object.keys(ITEM_SYMBOLS).sort(), OFP_ITEM_TYPES.filter(t => t !== 'other').sort())
})

test('every setting a type passes is a parameter its definition declares, at every size', () => {
  let checked = 0
  for (const [type, symbol] of Object.entries(ITEM_SYMBOLS)) {
    if (symbol.settings === undefined) continue
    const declared = new Set(symbol.def.params.map(d => d.name))
    for (const [w, d] of [[0.2, 0.2], [0.6, 0.6], [1, 2], [2, 0.9], [3.2, 0.9], [0.9, 1.8]]) {
      const settings = symbol.settings(w, d, new Report())
      if (settings === null) continue
      for (const key of Object.keys(settings)) {
        checked++
        assert.ok(declared.has(key), `${type} at ${w} × ${d} sets ${key}, which ${symbol.def.type} does not declare`)
      }
    }
  }
  assert.ok(checked > 50, `only ${checked} settings checked`)
})
