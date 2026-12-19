// The reader on hostile and unusual input: the kinds of input it takes, the
// limits, and the reference sites made to dangle one at a time.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beforeFinalCheck, read, residue } from '../../src/read/read.ts'
import {
  MAX_DEPTH, MAX_ELEMENTS_PER_LIST, MAX_FILE_BYTES, MAX_POINTS_PER_RING, MAX_TOTAL_POINTS, MAX_TOTAL_SUB_ENTRIES
} from '../../src/read/limits.ts'
import { exampleText } from '../lib/examples.ts'
import { assertNoRendererFault, deepFreeze, element, ids, pairs } from '../lib/reading.ts'

type Obj = Record<string, unknown>

const wall = (id: string, extra: Obj = {}): Obj => ({ id, start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, ...extra })
const file = (extra: Obj): Obj => ({ openfloorplan: '0.0.1', ...extra })
const square = (n: number): number[][] => {
  // n points on a circle: a ring that does not cross itself.
  const out: number[][] = []
  for (let i = 0; i < n; i++) out.push([Math.cos(2 * Math.PI * i / n) * 10, Math.sin(2 * Math.PI * i / n) * 10])
  return out
}

test('a leading byte order mark is stripped, from text and from bytes', () => {
  const text = '﻿' + JSON.stringify(file({ walls: [wall('w1')] }))
  for (const input of [text, new TextEncoder().encode(text)]) {
    const r = read(input)
    assertNoRendererFault(r)
    assert.equal(r.report.rejected, undefined)
    assert.deepEqual(ids(r, 'walls'), ['w1'])
  }
})

test('bytes are read as UTF-8', () => {
  const r = read(new TextEncoder().encode(JSON.stringify(file({ walls: [wall('w1', { name: 'Façade 北' })] }))))
  assert.equal(element(r, 'walls', 'w1')?.name, 'Façade 北')
})

test('every OFP example reads with nothing repaired, from text and as a frozen object, unchanged', () => {
  for (const name of ['01-single-room.json', '02-open-plan-flat.json', '03-two-level-house.json', '04-basic-shed-base.json']) {
    const text = exampleText(name)
    const parsed = deepFreeze(JSON.parse(text) as Obj)
    for (const r of [read(text), read(parsed)]) {
      assertNoRendererFault(r)
      for (const key of ['repaired', 'dropped', 'limits'] as const) assert.deepEqual(r.report[key], [], `${name} ${key}`)
      assert.deepEqual(r.doc, JSON.parse(text), name)
    }
  }
})

test('a "\\r\\n" in a label or a name is read as "\\n"', () => {
  const r = read(file({ labels: [{ id: 'l1', name: 'a\r\nb', text: 'one\r\ntwo\rthree', size: 0.1, position: [0, 0] }] }))
  assert.equal(element(r, 'labels', 'l1')?.text, 'one\ntwo\rthree')
  assert.equal(element(r, 'labels', 'l1')?.name, 'a\nb')
})

test(`a file over ${MAX_FILE_BYTES} bytes is rejected, as text and as bytes`, () => {
  const text = JSON.stringify(file({})) + ' '.repeat(MAX_FILE_BYTES)
  for (const input of [text, new Uint8Array(MAX_FILE_BYTES + 1)]) {
    const r = read(input)
    assert.equal(r.report.rejected?.row, 'limit')
    assert.equal(r.doc, undefined)
  }
})

test(`a list of 30,000 walls is read to its first ${MAX_ELEMENTS_PER_LIST}, and reported`, () => {
  const walls: Obj[] = []
  for (let i = 0; i < 30_000; i++) walls.push(wall(`w${i}`))
  const r = read(file({ walls }))
  assertNoRendererFault(r)
  const kept = ids(r, 'walls')
  assert.equal(kept.length, MAX_ELEMENTS_PER_LIST)
  assert.equal(kept.at(-1), `w${MAX_ELEMENTS_PER_LIST - 1}`)
  assert.deepEqual(pairs(r.report.limits), [['limit', 'walls']])
})

test(`a ring of ${MAX_POINTS_PER_RING + 1000} points drops its element, and is reported`, () => {
  const r = read(file({ areas: [{ id: 'big', polygon: { outer: square(MAX_POINTS_PER_RING + 1000) } }, { id: 'small', polygon: { outer: square(8) } }] }))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'areas'), ['small'])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'big']])
})

test(`elements past ${MAX_TOTAL_POINTS} points in all are left out`, () => {
  const per = 100
  const areas: Obj[] = []
  for (let i = 0; i < MAX_TOTAL_POINTS / per + 2; i++) areas.push({ id: `a${i}`, polygon: { outer: square(per) } })
  const r = read(file({ areas }))
  assertNoRendererFault(r)
  assert.equal(ids(r, 'areas').length, MAX_TOTAL_POINTS / per)
  assert.equal(r.report.limits.length, 2)
})

function nested (depth: number): Obj {
  let v: Obj = { leaf: true }
  for (let i = 0; i < depth; i++) v = { v }
  return v
}

test('an element nested too deeply is dropped; a file-level property nested too deeply is read as absent', () => {
  const r = read(JSON.stringify(file({
    extensions: { deep: nested(MAX_DEPTH + 10) },
    walls: [wall('w1', { extensions: { deep: nested(MAX_DEPTH + 10) } }), wall('w2', { extensions: { shallow: nested(5) } })]
  })))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), ['w2'])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'extensions'], ['limit', 'w1']])
  assert.equal(r.doc?.extensions, undefined)
})

test('a 100,000-deep array in the text is bounded without recursion', () => {
  const text = `{"openfloorplan":"0.0.1","walls":[{"id":"w1","start":[0,0],"end":[1,0],"leftWidth":0,"rightWidth":0,"extensions":{"x":{"a":${'['.repeat(100_000)}${']'.repeat(100_000)}}}}]}`
  const r = read(text)
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), [])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'w1']])
})

test('a parsed object that contains itself is read, the element holding the cycle dropped', () => {
  const cyclic: Obj = { a: 1 }
  cyclic.self = cyclic
  const meta: Obj = { name: 'x' }
  meta.loop = meta
  const shared = { n: 1 }
  const r = read(file({
    metadata: meta,
    walls: [wall('w1', { extensions: { x: cyclic } }), wall('w2', { extensions: { x: { a: shared, b: shared } } })]
  }))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), ['w2'], 'a shared sub-object is not a cycle')
  assert.deepEqual(pairs(r.report.limits), [['limit', 'metadata'], ['limit', 'w1']])
})

test('a coordinate of 1e300 drops its element; one that is not finite in a parsed object reads as its JSON text, null', () => {
  const r = read(file({
    walls: [wall('far', { end: [1e300, 0] }), wall('nan', { start: [Number.NaN, 0] }), wall('ok')],
    labels: [{ id: 'l1', text: 'x', size: 0.1, attachment: { element: 'ok' }, derived: { position: [0, -1e7] } }]
  }))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), ['ok'])
  assert.deepEqual(ids(r, 'labels'), [])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'far'], ['limit', 'l1']])
  const asText = read(JSON.stringify(file({ walls: [wall('nan', { start: [null, 0] })] })))
  assert.deepEqual(pairs(r.report.dropped), pairs(asText.report.dropped))
  assert.deepEqual(pairs(r.report.dropped), [['missing-required', 'nan']])
})

test('NaN or Infinity in an optional length of a parsed object is read as absent, as null in JSON text is; the element is kept', () => {
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    const r = read(file({ walls: [wall('w', { height: bad })] }))
    assertNoRendererFault(r)
    assert.deepEqual(ids(r, 'walls'), ['w'])
    assert.deepEqual(r.report.limits, [])
    const asText = read(JSON.stringify(file({ walls: [wall('w', { height: null })] })))
    assert.deepEqual(r.report.repaired, asText.report.repaired)
    assert.deepEqual(pairs(r.report.repaired), [['optional-invalid', 'w']])
  }
})

test('large numbers in properties OFP does not define are ignored: the element is kept, nothing reported', () => {
  const r = read(file({
    walls: [wall('w1', { sourceId: 4294967295 }), wall('w2', { modified: 1734300000000, extra: { at: [1e300, 0] } })],
    items: [{ id: 'i', type: 'sofa', width: 1, depth: 1, position: [0, 0], price: 2500000 }]
  }))
  assertNoRendererFault(r)
  assert.deepEqual([ids(r, 'walls'), ids(r, 'items')], [['w1', 'w2'], ['i']])
  assert.deepEqual([r.report.limits, r.report.dropped, r.report.repaired], [[], [], []])
})

test('read reports what the final check finds: a repaired file broken just before it is caught', () => {
  beforeFinalCheck.change = doc => { ((doc.walls as Obj[])[0]).start = 'nowhere' }
  try {
    const r = read(file({ walls: [wall('w1')] }))
    assert.ok(r.report.rendererFaults.length > 0, 'the final check did not run, or its findings were not reported')
    assert.ok(r.report.rendererFaults.some(e => /w1|start/.test(`${e.id ?? ''} ${e.at ?? ''} ${e.message}`)), JSON.stringify(r.report.rendererFaults))
  } finally {
    delete beforeFinalCheck.change
  }
  assertNoRendererFault(read(file({ walls: [wall('w1')] })))
})

test('a chain of 20,000 labels, each attached to the next and the last to nothing, is dropped label by label in time', () => {
  const n = 20_000
  const labels: Obj[] = []
  for (let i = 0; i < n; i++) labels.push({ id: `l${i}`, text: 'x', size: 0.1, attachment: { element: i + 1 < n ? `l${i + 1}` : 'gone' } })
  const t = performance.now()
  const r = read(file({ labels }))
  const ms = performance.now() - t
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'labels'), [])
  assert.equal(r.report.dropped.length, n)
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`)
})

// Every reference site spec section 20.2 names, made to dangle one at a time
// in an otherwise valid file. For each: what happens to the element holding
// it, and that the final check then finds nothing.
const BASE = (): Obj => file({
  views: [{ id: 'v1' }],
  defaultView: 'v1',
  levels: [{ id: 'ground' }, { id: 'first', elevation: 2.7 }],
  walls: [
    wall('w1', { level: 'ground', derived: { levels: ['ground', 'first'] }, connections: [{ at: 'end', to: 'w2' }, { at: 'start', to: 'w3' }] }),
    wall('w2', { start: [4, 0], end: [4, 3] }),
    wall('w3', { start: [0, 3], end: [0, 0] })
  ],
  openings: [{ id: 'door-1', wall: 'w1', kind: 'door', position: 1, width: 0.8 }],
  items: [{ id: 'rad-1', type: 'radiator', width: 1, depth: 0.1, host: { wall: 'w1', position: 2, face: 'left' } }],
  stairs: [
    { id: 's1', from: 'ground', to: 'first', start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 1 }] },
    { id: 's2', from: { stair: 's1', segment: 1 }, start: [1, 4], direction: 90, width: 1, segments: [{ type: 'flight', risers: 6, length: 1.5 }] }
  ],
  floorOpenings: [{ id: 'fo-1', stair: 's1', polygon: { outer: [[0, 0], [1, 0], [1, 1]] } }],
  labels: [{ id: 'l1', text: 'Door', size: 0.1, attachment: { element: 'door-1' } }],
  dimensions: [{ id: 'd1', of: { element: 'w2' } }]
})

interface Site {
  name: string
  mutate: (doc: Obj) => void
  /** The element's id and list, and whether it is kept; for a kept element, what must be true of it. */
  holder: [list: string, id: string]
  kept: boolean
  after?: (el: Obj) => void
}

const list = (doc: Obj, name: string): Obj[] => doc[name] as Obj[]
const SITES: Site[] = [
  { name: 'defaultView', mutate: d => { d.defaultView = 'gone' }, holder: ['views', 'v1'], kept: true },
  { name: 'level', mutate: d => { list(d, 'walls')[0].level = 'gone' }, holder: ['walls', 'w1'], kept: true, after: el => assert.equal(el.level, undefined) },
  {
    name: 'derived.levels[]',
    mutate: d => { (list(d, 'walls')[0].derived as Obj).levels = ['gone', 'first'] },
    holder: ['walls', 'w1'],
    kept: true,
    after: el => assert.deepEqual((el.derived as Obj).levels, ['first'])
  },
  {
    name: 'connections[].to',
    mutate: d => { ((list(d, 'walls')[0].connections as Obj[])[1]).to = 'gone' },
    holder: ['walls', 'w1'],
    kept: true,
    after: el => assert.deepEqual(el.connections, [{ at: 'end', to: 'w2' }])
  },
  { name: 'wall', mutate: d => { list(d, 'openings')[0].wall = 'gone' }, holder: ['openings', 'door-1'], kept: false },
  { name: 'host.wall', mutate: d => { (list(d, 'items')[0].host as Obj).wall = 'gone' }, holder: ['items', 'rad-1'], kept: false },
  { name: 'stair from (a level)', mutate: d => { list(d, 'stairs')[0].from = 'gone' }, holder: ['stairs', 's1'], kept: true, after: el => assert.equal(el.from, undefined) },
  { name: 'stair from (a staircase)', mutate: d => { (list(d, 'stairs')[1].from as Obj).stair = 'gone' }, holder: ['stairs', 's2'], kept: true, after: el => assert.equal(el.from, undefined) },
  { name: 'stair to', mutate: d => { list(d, 'stairs')[0].to = 'gone' }, holder: ['stairs', 's1'], kept: true, after: el => assert.equal(el.to, undefined) },
  { name: 'floorOpening.stair', mutate: d => { list(d, 'floorOpenings')[0].stair = 'gone' }, holder: ['floorOpenings', 'fo-1'], kept: true, after: el => assert.equal(el.stair, undefined) },
  { name: 'attachment.element', mutate: d => { (list(d, 'labels')[0].attachment as Obj).element = 'gone' }, holder: ['labels', 'l1'], kept: false },
  { name: 'of.element', mutate: d => { (list(d, 'dimensions')[0].of as Obj).element = 'gone' }, holder: ['dimensions', 'd1'], kept: false },
  { name: 'wrong kind: an opening on a separator', mutate: d => { d.separators = [{ id: 'sep', start: [0, 0], end: [1, 0] }]; list(d, 'openings')[0].wall = 'sep' }, holder: ['openings', 'door-1'], kept: false },
  { name: 'level in a file with no levels', mutate: d => { delete d.levels; list(d, 'stairs')[0].from = 'x'; list(d, 'stairs')[0].to = 'y' }, holder: ['walls', 'w1'], kept: true, after: el => assert.equal(el.level, undefined) }
]

test('the unchanged base file for the reference-site tests reads with nothing to repair', () => {
  const r = read(BASE())
  assertNoRendererFault(r)
  assert.deepEqual([r.report.repaired, r.report.dropped], [[], []])
})

for (const site of SITES) {
  test(`a dangling ${site.name} is repaired as spec section 20.2 says, leaving nothing for the final check`, () => {
    const doc = BASE()
    site.mutate(doc)
    const r = read(doc)
    assertNoRendererFault(r)
    const [listName, id] = site.holder
    const el = element(r, listName, id)
    if (!site.kept) {
      assert.equal(el, undefined, `${listName}/${id} is dropped`)
      assert.ok(r.report.dropped.some(e => e.id === id))
      return
    }
    assert.ok(el, `${listName}/${id} is kept`)
    assert.ok(r.report.repaired.length > 0, 'the repair is reported')
    site.after?.(el)
    if (site.name === 'defaultView') assert.equal(r.doc?.defaultView, undefined)
  })
}

// The final check every other test relies on finding nothing: it must find
// each kind of problem when there is one.
test('the final check reports a schema problem, a dangling reference and a bad ring, each as a renderer fault', () => {
  const kinds = {
    schema: file({ walls: [{ id: 'w1', start: [0, 0], leftWidth: 0, rightWidth: 0 }] }),
    'dangling-reference': file({ walls: [wall('w1')], openings: [{ id: 'o1', wall: 'gone', kind: 'door', position: 1, width: 0.8 }] }),
    'ring-closed': file({ areas: [{ id: 'a1', polygon: { outer: [[0, 0], [1, 0], [1, 1], [0, 0]] } }] })
  }
  for (const [kind, doc] of Object.entries(kinds)) {
    const found = residue(doc)
    assert.equal(found.length, 1, `${kind}: ${JSON.stringify(found)}`)
    assert.equal(found[0].row, 'renderer-bug')
    assert.ok(found[0].message.includes(kind), found[0].message)
    // And the assertion every reader test makes fails on it.
    assert.throws(() => assertNoRendererFault({ report: { rendererFaults: found } } as unknown as Parameters<typeof assertNoRendererFault>[0]))
  }
  assert.deepEqual(residue(file({ walls: [wall('w1')] })), [])
})

test('a property holding undefined in a parsed object reads as absent, as in JSON text', () => {
  const input = { openfloorplan: '0.0.1', defaultView: undefined, rooms: undefined, walls: [wall('w1', { level: undefined, height: undefined, tags: ['a', undefined] })] }
  const r = read(input)
  assertNoRendererFault(r)
  const fromText = read(JSON.stringify(input))
  assert.deepEqual(r.report, fromText.report)
  assert.deepEqual(r.doc, fromText.doc)
  // In text the undefined tag is null, which makes the tags invalid; nothing else is repaired.
  assert.deepEqual(pairs(r.report.repaired), [['optional-invalid', 'w1']])
  const w = element(r, 'walls', 'w1') as Obj
  assert.ok(!('level' in w) && !('height' in w))
  assert.ok(!('defaultView' in (r.doc as Obj)) && !('rooms' in (r.doc as Obj)))
})

test('one leading byte order mark is stripped, from bytes and from strings alike; a second is not', () => {
  const text = '\uFEFF\uFEFF' + JSON.stringify(file({}))
  for (const input of [text, new TextEncoder().encode(text)]) assert.equal(read(input).report.rejected?.row, 'not-an-object')
})

test('a length or size further than the coordinate limit from zero drops its element; angles and counts do not', () => {
  const r = read(file({
    walls: [wall('thick', { leftWidth: 1e308 }), wall('high', { height: 2e6 }), wall('ok')],
    labels: [{ id: 'big', text: 'x', size: 1e300, position: [0, 0] }, { id: 'turned', text: 'x', size: 0.1, position: [0, 0], rotation: 7e6 }],
    items: [{ id: 'wide', type: 'sofa', width: 1e9, depth: 1, position: [0, 0] }]
  }))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), ['ok'])
  assert.deepEqual(ids(r, 'labels'), ['turned'])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'big'], ['limit', 'high'], ['limit', 'thick'], ['limit', 'wide']])
})

test('derived.levels entries count towards the cap on entries in all', () => {
  const levels: string[] = new Array(MAX_TOTAL_SUB_ENTRIES + 1).fill('ground')
  const r = read(file({ walls: [wall('w1', { derived: { levels } }), wall('w2')] }))
  assertNoRendererFault(r)
  assert.deepEqual(ids(r, 'walls'), ['w2'])
  assert.deepEqual(pairs(r.report.limits), [['limit', 'w1']])
})

// Inputs that were quadratic: each must now be read in about linear time.
const timed = <T>(f: () => T): [T, number] => {
  const t = performance.now()
  const v = f()
  return [v, performance.now() - t]
}
const stairChain = (n: number): Obj[] => {
  const stairs: Obj[] = []
  for (let i = 0; i < n; i++) {
    const s: Obj = { id: `s${i}`, start: [0, 0], direction: 0, width: 1, segments: [{ type: 'landing', length: 1 }] }
    if (i + 1 < n) s.from = { stair: `s${i + 1}`, segment: 0 }
    stairs.push(s)
  }
  return stairs
}

test('a chain of 20,000 staircases, each starting on the next one\'s landing, is read in time, final check included', () => {
  const [r, ms] = timed(() => read(file({ stairs: stairChain(20_000) })))
  assertNoRendererFault(r)
  assert.deepEqual([r.report.repaired, r.report.dropped], [[], []])
  assert.equal(ids(r, 'stairs').length, 20_000)
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`)
})

test('a chain of 1,000 staircases reads with the final check finding nothing', () => {
  const r = read(file({ stairs: stairChain(1_000) }))
  assertNoRendererFault(r)
  assert.deepEqual([r.report.repaired, r.report.dropped], [[], []])
})

test('20,000 entries with the same id are renamed in time', () => {
  const walls: Obj[] = []
  for (let i = 0; i < 20_000; i++) walls.push(wall('w'))
  const [r, ms] = timed(() => read(file({ walls })))
  assertNoRendererFault(r)
  const kept = ids(r, 'walls')
  assert.equal(new Set(kept).size, 20_000)
  assert.deepEqual(kept.slice(0, 3), ['w', 'w_2', 'w_3'])
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`)
})

test('a wall with 180,000 connections, half of them dangling, is read in time, with one report line', () => {
  const connections: Obj[] = []
  for (let i = 0; i < 180_000; i++) connections.push({ at: 'start', to: i % 2 === 0 ? 'w2' : 'gone' })
  const [r, ms] = timed(() => read(file({ walls: [wall('w1', { connections }), wall('w2')] })))
  assertNoRendererFault(r)
  assert.equal((element(r, 'walls', 'w1')?.connections as unknown[]).length, 90_000)
  assert.deepEqual(pairs(r.report.repaired), [['dangling-reference', 'w1']])
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`)
})
