// Input given as parsed data rather than text: a value JSON cannot hold is refused
// in either direction, as a value the converter cannot carry, wherever it sits.

import vm from 'node:vm'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { ValueRefusedError } from '../../src/simpledraw/load.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'

class Thing { a = 1 }

// Each value, by what it is. None of them is JSON.
function notJson (): [string, unknown][] {
  // eslint-disable-next-line no-sparse-arrays
  const holed = [1, , 3]
  return [
    ['a Date', new Date(0)],
    ['a Map', new Map([['a', 1]])],
    ['a Set', new Set([1])],
    ['a class instance', new Thing()],
    ['a function', () => 1],
    ['undefined in an array', [1, undefined]],
    ['a hole in an array', holed],
    ['undefined as a value', { a: undefined }],
    ['a bigint', 1n],
    ['a symbol', Symbol('s')],
    ['a typed array', new Int8Array(2)]
  ]
}

const drawing = (x: unknown): JsonObject => ({ name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points: [{ id: 'p-a', type: 'point', x: 0, y: 0, draft: false, label: x }] } } as unknown as JsonObject)
const ofp = (x: unknown): JsonObject => ({ openfloorplan: '0.0.1', metadata: { note: x } } as unknown as JsonObject)

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'input/not-json-refused',
      run (c) {
        const problems: string[] = []
        for (const [what, x] of notJson()) {
          try {
            toOfp(drawing(x))
            problems.push(`export, ${what}: converted`)
          } catch (e) {
            if (!(e instanceof ValueRefusedError)) problems.push(`export, ${what}: ${e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e)}`)
            else if (!e.message.includes('/data/points/0/label')) problems.push(`export, ${what}: the refusal does not say where: ${e.message}`)
          }
          try {
            const r = importOfp(ofp(x))
            if (r.ok) problems.push(`import, ${what}: converted`)
            else if (!r.reportText.includes('value the converter cannot carry') || !r.reason.includes('/metadata/note')) problems.push(`import, ${what}: ${r.reason}`)
          } catch (e) {
            problems.push(`import, ${what}: threw ${e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e)}`)
          }
          c.count(1)
        }
        // Said in words: an article that fits, the class's name.
        try { clone({ a: new Date(0) } as unknown as Json); problems.push('a Date was copied') } catch (e) {
          if (!(e instanceof Error) || e.message !== '/a is a Date, which JSON cannot hold') problems.push(`a Date: ${String(e)}`)
        }
        try { clone({ a: new Int8Array(1) } as unknown as Json); problems.push('an Int8Array was copied') } catch (e) {
          if (!(e instanceof Error) || e.message !== '/a is an Int8Array, which JSON cannot hold') problems.push(`an Int8Array: ${String(e)}`)
        }
        // Plain objects and arrays made in another realm are JSON like any other.
        const there = vm.runInNewContext(`({
          drawing: { name: 'Drawing', width: 10, height: 10, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points: [{ id: 'p-a', type: 'point', x: 0, y: 0, draft: false }] } },
          ofp: { openfloorplan: '0.0.1', walls: [{ id: 'w1', start: [0, 0], end: [4, 0] }] },
          bare: Object.create(null)
        })`) as { drawing: JsonObject, ofp: JsonObject, bare: JsonObject }
        check(Object.getPrototypeOf(there.drawing) !== Object.prototype, 'the vm object is of this realm')
        try {
          const r = toOfp(there.drawing)
          const want = toOfp({ ...drawing('x'), data: { points: [{ id: 'p-a', type: 'point', x: 0, y: 0, draft: false }] } })
          if (Buffer.compare(Buffer.from(r.bytes), Buffer.from(want.bytes)) !== 0) problems.push('another realm\'s drawing converted differently')
        } catch (e) { problems.push(`another realm's drawing: ${e instanceof Error ? e.message : String(e)}`) }
        const imported = importOfp(there.ofp)
        if (!imported.ok) problems.push(`another realm's OFP file: ${imported.reason}`)
        try { clone(there.bare) } catch (e) { problems.push(`another realm's object with no prototype: ${String(e)}`) }
        // Plain JSON is copied whole: key order, a key __proto__, -0, nesting.
        const plain = JSON.parse('{"b":1,"a":[-0,{"__proto__":{"x":null}}],"c":"s","d":true}') as Json
        const copy = clone(plain) as JsonObject
        check(JSON.stringify(copy) === JSON.stringify(plain) && Object.is((copy.a as Json[])[0], -0) && Object.hasOwn((copy.a as JsonObject[])[1], '__proto__') && Object.getPrototypeOf((copy.a as JsonObject[])[1]) === Object.prototype, `the copy is ${JSON.stringify(copy)}`)
        if (problems.length) fail(problems.join(' | '))
      }
    }
  ]
}
