import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index.ts'
import { exampleText } from '../lib/examples.ts'

test('example 01 renders to an svg element', () => {
  const result = render(exampleText('01-single-room.json'))
  assert.match(result.svg ?? '', /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[ />]/)
  assert.equal(result.report.version, JSON.parse(exampleText('01-single-room.json')).openfloorplan)
})

test('an already parsed file renders', () => {
  const result = render(JSON.parse(exampleText('01-single-room.json')) as object)
  assert.equal(typeof result.svg, 'string')
})

for (const [what, text] of [['text that is not JSON', '{'], ['a JSON array', '[]'], ['a JSON number', '3'], ['null', 'null']]) {
  test(`${what} is rejected with no svg`, () => {
    const result = render(text)
    assert.equal(result.svg, undefined)
    assert.equal(result.report.entries.length, 1)
  })
}

test('a file with no version is rejected with no svg', () => {
  const result = render('{"levels": []}')
  assert.equal(result.svg, undefined)
  assert.equal(result.report.version, null)
  assert.equal(result.report.entries.length, 1)
})
