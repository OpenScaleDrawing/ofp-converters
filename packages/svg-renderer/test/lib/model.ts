// Helpers for tests of the model: build one from a file, and compare numbers.

import assert from 'node:assert/strict'
import { read } from '../../src/read/read.ts'
import { Model, type ModelOptions, type ModelElement } from '../../src/model/model.ts'

/** A model of a file given as an object, asserting the reader found nothing it should have repaired and dropped nothing. */
export function modelOf (file: object, options: ModelOptions = {}): Model {
  const result = read(JSON.stringify(file))
  assert.deepEqual(result.report.rendererFaults, [])
  assert.equal(result.report.rejected, undefined)
  assert.deepEqual(result.report.dropped, [], 'the reader dropped something from the test file')
  return new Model(result, options)
}

/** A model of an OFP example's text. */
export function modelOfText (text: string, options: ModelOptions = {}): Model {
  const result = read(text)
  assert.deepEqual(result.report.rendererFaults, [])
  return new Model(result, options)
}

export function get (model: Model, id: string): ModelElement {
  const me = model.element(id)
  assert.ok(me, `${id} is not in the model`)
  return me
}

/** Asserts two points (or numbers) are equal within 1e-9. */
export function near (actual: readonly number[] | number | undefined, expected: readonly number[] | number, what = ''): void {
  assert.ok(actual !== undefined, `${what}: no value`)
  const a = typeof actual === 'number' ? [actual] : actual
  const e = typeof expected === 'number' ? [expected] : expected
  assert.equal(a.length, e.length, what)
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i] - e[i]) < 1e-9, `${what}: got [${a.join(', ')}], expected [${e.join(', ')}]`)
  }
}

/** The ids, among those given, that the model's view hides. */
export function hidden (model: Model): string[] {
  return model.elements.filter(me => !model.visible(me.id)).map(me => me.id).sort()
}
