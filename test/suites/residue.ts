// The residue's mechanics: the diff and its application, point ids, shared
// points, and generated siblings' `drop` (DESIGN-NOTES.md, "The residue").

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ApplyError, applyEntries } from '../../src/util/diff.ts'
import { jsonEqual, type JsonObject } from '../../src/util/json.ts'
import { applyCarriers, asResidue, residueEntries, PointIds, type ById, type Carrier } from '../../src/simpledraw/residue.ts'

const show = (v: unknown): string => JSON.stringify(v)

// A residue the converter wrote that cannot be applied is a wrong result, not a
// check that could not run.
function applying<T> (f: () => T, what: string): T {
  try {
    return f()
  } catch (e) {
    if (e instanceof ApplyError) fail(`${what} could not be applied: ${e.message}`)
    throw e
  }
}

// Diff `rebuilt` against `original`, apply the entries to `rebuilt`, and require
// the original back; return the entries for the case's own assertions.
function roundTrip (rebuilt: ById, original: ById): ReturnType<typeof residueEntries> {
  const before = structuredClone(rebuilt)
  const e = residueEntries(rebuilt, original)
  const back = applying(() => applyEntries(rebuilt, e), `the entries ${show(e)}`)
  if (!jsonEqual(back, original)) fail(`applying ${show(e)} gave ${show(back)}, not ${show(original)}`)
  check(jsonEqual(rebuilt, before), 'applying the entries changed the rebuilt elements in place')
  return e
}

const carrier = (id: string, set: JsonObject = {}, extra: Partial<Carrier> = {}): Carrier =>
  ({ id, residue: { fp: '0000000000000000', set }, matched: true, ...extra })

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'residue/diff-apply/nested-objects',
      run () {
        const rebuilt: ById = { 'li-a': { type: 'door', itemAttributes: { width: 0.9, hinge: 'left', inner: { a: 1, b: 2 } } } }
        const original: ById = { 'li-a': { type: 'door', itemAttributes: { width: 0.9, hinge: 'left', percentOpen: 50, inner: { a: 1, c: 3 } } } }
        const e = roundTrip(rebuilt, original)
        // The diff descends into objects: each entry names the smallest part that differs.
        check(jsonEqual(e.set, { '/li-a/itemAttributes/percentOpen': 50, '/li-a/itemAttributes/inner/c': 3 }), `set was ${show(e.set)}`)
        check(jsonEqual(e.unset, ['/li-a/itemAttributes/inner/b']), `unset was ${show(e.unset)}`)
        // A value whose type differs is set whole.
        const t = roundTrip({ x: { v: { a: 1 } } }, { x: { v: [1] } })
        check(jsonEqual(t.set, { '/x/v': [1] }) && t.unset.length === 0, `a changed type gave ${show(t)}`)
        // `set` applies before `unset`.
        const ordered = applyEntries({ x: { a: 1 } }, { set: { '/x/b': 2 }, unset: ['/x'] })
        check(jsonEqual(ordered, {}), `set then unset of its parent gave ${show(ordered)}`)
      }
    },
    {
      id: 'residue/diff-apply/arrays',
      run () {
        const rebuilt: ById = { 'c-1': { points: [[0, 0], [1, 1], [2, 0]], deps: ['a', 'b'], keep: [1, 2] } }
        const original: ById = { 'c-1': { points: [[0, 0], [1, 1.5], [2, 0]], deps: ['a'], keep: [1, 2] } }
        const e = roundTrip(rebuilt, original)
        // An array that differs is set whole, never entered.
        check(jsonEqual(e.set, { '/c-1/points': [[0, 0], [1, 1.5], [2, 0]], '/c-1/deps': ['a'] }), `set was ${show(e.set)}`)
        check(e.unset.length === 0, `unset was ${show(e.unset)}`)
        // Equal as JSON: 0 and -0 do not differ.
        const z = residueEntries({ a: { v: [0] } }, { a: { v: [-0] } })
        check(Object.keys(z.set).length === 0, `0 and -0 differed: ${show(z)}`)
      }
    },
    {
      id: 'residue/diff-apply/whole-elements',
      run () {
        const rebuilt: ById = { 'l-1': { type: 'line' }, 'l-extra': { type: 'line' }, 'a/b~c': { type: 'x' } }
        const original: ById = { 'l-1': { type: 'line' }, 'l-2': { type: 'line', width: 0.1 }, 'a/b~c': { type: 'y' } }
        const e = roundTrip(rebuilt, original)
        // A whole missing element is one set of the element; a whole extra one, one unset.
        check(jsonEqual(e.set, { '/l-2': { type: 'line', width: 0.1 }, '/a~1b~0c/type': 'y' }), `set was ${show(e.set)}`)
        check(jsonEqual(e.unset, ['/l-extra']), `unset was ${show(e.unset)}`)
      }
    },
    {
      id: 'residue/set-under-missing-parent',
      run () {
        const got = applying(() => applyEntries({ 'i-1': { type: 'bed' } }, { set: { '/i-1/itemAttributes/colors/top': '#ffffff', '/i-2/type': 'chair' } }), 'a set under missing parents')
        const want = { 'i-1': { type: 'bed', itemAttributes: { colors: { top: '#ffffff' } } }, 'i-2': { type: 'chair' } }
        check(jsonEqual(got, want), `got ${show(got)}`)
        // A path through a value that is not an object cannot be created.
        for (const pointer of ['/i-1/type/x', '/i-1/arr/0']) {
          try {
            applyEntries({ 'i-1': { type: 'bed', arr: [1] } }, { set: { [pointer]: 1 } })
            fail(`${pointer} was applied through a value that is not an object`)
          } catch (e) {
            if (!(e instanceof ApplyError)) throw e
          }
        }
      }
    },
    {
      id: 'residue/not-a-residue',
      run () {
        // An extension with no `fp` string is ignored, whatever else it holds.
        for (const ext of [{ set: { '/a/b': 1 } }, { fp: 12, drop: true }, 'x', null]) {
          check(asResidue(ext as never) === undefined, `${show(ext)} was read as a residue`)
        }
        const r = asResidue({ fp: 'abc', drop: true, ids: ['p-1'], set: { '/a/b': 1 }, unset: ['/a/c'], other: 1 })
        check(jsonEqual(r as never, { fp: 'abc', drop: true, ids: ['p-1'], set: { '/a/b': 1 }, unset: ['/a/c'] }), `read as ${show(r)}`)
      }
    },
    {
      id: 'residue/ids/point-distance',
      run () {
        const ids = new PointIds()
        check(ids.claim('p-1', [1, 1]), 'the first claim of an id was refused')
        check(ids.claim('p-1', [1 + 1e-6, 1]), 'an end 1e-6 m from the first was refused')
        check(ids.claim('p-1', [1, 1 - 0.7e-6]), 'an end 0.7e-6 m from the first was refused')
        check(!ids.claim('p-1', [1 + 1.5e-6, 1]), 'an end 1.5e-6 m from the first was accepted')
        // Distances are from the first end, not the latest accepted one.
        check(!ids.claim('p-1', [1 + 1e-6, 1 + 1e-6]), 'an end 1.41e-6 m from the first was accepted')
        check(ids.claim('p-2', [5, 5]), 'a second id was refused')
      }
    },
    {
      id: 'residue/shared-point/agree',
      run () {
        // Two walls' residues both restore a shared point's own keys.
        const rebuilt: ById = { 'p-1': { x: 0, y: 0 }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }
        const shared = { '/p-1/selected': false, '/p-1/highlighted': false }
        const r = applyCarriers(rebuilt, [carrier('l-1', { ...shared, '/l-1/a': 1 }), carrier('l-2', { ...shared, '/l-2/b': 2 })])
        check(r.conflicts.length === 0 && r.failed.length === 0, `conflicts ${show(r.conflicts)}, failed ${show(r.failed)}`)
        check(r.applied.has('l-1') && r.applied.has('l-2'), `applied only ${show([...r.applied])}`)
        const want = { 'p-1': { x: 0, y: 0, selected: false, highlighted: false }, 'l-1': { type: 'line', a: 1 }, 'l-2': { type: 'line', b: 2 } }
        check(jsonEqual(r.elements, want), `got ${show(r.elements)}`)
        // One edited by another tool: the other still restores the point.
        const one = applyCarriers(rebuilt, [carrier('l-1', shared, { matched: false }), carrier('l-2', shared)])
        check(jsonEqual(one.elements['p-1'], want['p-1']), `with one carrier changed, the point was ${show(one.elements['p-1'])}`)
      }
    },
    {
      id: 'residue/shared-point/conflict',
      run () {
        const rebuilt: ById = { 'p-1': { x: 0, y: 0 }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }
        const r = applyCarriers(rebuilt, [
          carrier('l-1', { '/p-1/selected': true }),
          carrier('l-2', { '/p-1/selected': false, '/l-2/b': 2 })
        ])
        // The first in order wins; the other is not applied at all.
        check(show(r.conflicts) === show([{ pointer: '/p-1/selected', first: 'l-1', other: 'l-2' }]), `conflicts ${show(r.conflicts)}`)
        check(r.applied.has('l-1') && !r.applied.has('l-2'), `applied ${show([...r.applied])}`)
        check(jsonEqual(r.elements, { 'p-1': { x: 0, y: 0, selected: true }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }), `got ${show(r.elements)}`)
        // A set and an unset of one pointer disagree too.
        const u = applyCarriers(rebuilt, [carrier('l-1', { '/p-1/x': 0 }), { id: 'l-2', residue: { fp: 'f', unset: ['/p-1/x'] }, matched: true }])
        check(u.conflicts.length === 1 && u.conflicts[0].other === 'l-2', `a set against an unset gave ${show(u.conflicts)}`)
        // A residue whose entry cannot be applied is not applied, and is reported.
        const f = applyCarriers(rebuilt, [carrier('l-1', { '/p-1/x/deeper': 1 }), carrier('l-2', { '/l-2/b': 2 })])
        check(f.failed.length === 1 && f.failed[0].carrier === 'l-1' && f.applied.has('l-2') && !f.applied.has('l-1'), `a failing entry gave ${show(f)}`)
      }
    },
    {
      id: 'residue/drop/parent-applies',
      run () {
        const rebuilt: ById = { 'i-g': { type: 'oblong' }, 'l-g.c1': { type: 'line' } }
        const sibling = (parentMatched: boolean, siblingMatched = true): Carrier[] => [
          carrier('i-g', { '/i-g/type': 'grid' }, { matched: parentMatched }),
          { id: 'i-g.c1', residue: { fp: 'f', drop: true }, matched: siblingMatched, parent: 'i-g' }
        ]
        check(applyCarriers(rebuilt, sibling(true)).dropped.has('i-g.c1'), 'a sibling was not dropped while its parent applied')
        check(!applyCarriers(rebuilt, sibling(false)).dropped.has('i-g.c1'), 'a sibling was dropped though its parent did not apply')
        check(!applyCarriers(rebuilt, sibling(true, false)).dropped.has('i-g.c1'), 'a sibling whose own fingerprint failed was dropped')
      }
    }
  ]
}
