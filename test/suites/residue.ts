// The residue's mechanics: the diff and its application, point ids, shared
// points, and generated siblings' `drop` (DESIGN-NOTES.md, "The residue").

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ApplyError, applyEntries } from '../../src/util/diff.ts'
import { jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
import {
  applyCarriers, asResidue, isMalformed, residueEntries, PointIds, type Applied, type ById, type Carrier, type Validate
} from '../../src/simpledraw/residue.ts'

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
const unsetting = (id: string, unset: string[], set: JsonObject = {}): Carrier =>
  ({ id, residue: { fp: '0000000000000000', set, unset }, matched: true })

// Validation that keeps every result.
const keep: Validate = () => undefined
const apply = (rebuilt: ById, carriers: Carrier[], validate: Validate = keep): Applied => applyCarriers(rebuilt, carriers, validate)

// Applies `carriers` in the order given and in reverse, and requires the later
// one to be refused as a conflict at `pointer` in both orders, the earlier one's
// entries alone applied.
function mustClash (rebuilt: ById, a: Carrier, b: Carrier, pointer: string): void {
  for (const [first, other] of [[a, b], [b, a]]) {
    const r = apply(rebuilt, [first, other])
    const want = apply(rebuilt, [first])
    check(show(r.conflicts) === show([{ pointer, first: first.id, other: other.id }]),
      `${first.id} then ${other.id}: conflicts ${show(r.conflicts)}, not one at ${pointer}`)
    check(r.applied.has(first.id) && !r.applied.has(other.id), `${first.id} then ${other.id}: applied ${show([...r.applied])}`)
    check(jsonEqual(r.elements, want.elements), `${first.id} then ${other.id}: got ${show(r.elements)}, not ${show(want.elements)}`)
  }
}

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
      id: 'residue/malformed',
      run () {
        // A residue field of the wrong type makes the whole residue malformed: none
        // of it is read, so none of it can be half applied.
        const bad: Json[] = [
          { fp: 'f', set: [['/a', 1]], unset: '/a', ids: [1] },
          { fp: 'f', ids: ['p-1', 2], set: { '/l-1/a': 1 } },
          { fp: 'f', set: 'x' },
          { fp: 'f', unset: ['/a', 1] },
          { fp: 'f', drop: 'true' },
          { fp: 'f', ids: null }
        ]
        for (const ext of bad) {
          const r = asResidue(ext)
          check(r !== undefined && isMalformed(r), `${show(ext)} was read as ${show(r)}`)
        }
        // A matched carrier with a malformed residue is reported as failed and
        // restores nothing; a later carrier is unaffected by it.
        const rebuilt: ById = { 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }
        const m = asResidue({ fp: 'f', ids: ['p-1', 2], set: { '/l-1/a': 1 }, drop: true })!
        const r = apply(rebuilt, [{ id: 'l-1', residue: m, matched: true }, carrier('l-2', { '/l-2/b': 2 })])
        check(r.failed.length === 1 && r.failed[0].carrier === 'l-1' && /malformed/.test(r.failed[0].reason), `failed ${show(r.failed)}`)
        check(!r.applied.has('l-1') && r.applied.has('l-2') && !r.dropped.has('l-1'), `applied ${show([...r.applied])}, dropped ${show([...r.dropped])}`)
        check(jsonEqual(r.elements, { 'l-1': { type: 'line' }, 'l-2': { type: 'line', b: 2 } }), `got ${show(r.elements)}`)
        // One whose fingerprint did not match is not reported here: it is a changed element.
        const u = apply(rebuilt, [{ id: 'l-1', residue: m, matched: false }])
        check(u.failed.length === 0 && u.applied.size === 0, `an unmatched malformed residue gave ${show(u)}`)
      }
    },
    {
      id: 'residue/ids/point-distance',
      run () {
        // Exactly 1e-6 m is inside: Math.hypot(1e-6, 0) is 1e-6 exactly.
        const exact = new PointIds()
        check(exact.claim('p-1', [0, 0]) && exact.claim('p-1', [1e-6, 0]), 'an end exactly 1e-6 m from the first was refused')
        const ids = new PointIds()
        check(ids.claim('p-1', [1, 1]), 'the first claim of an id was refused')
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
        const r = apply(rebuilt, [carrier('l-1', { ...shared, '/l-1/a': 1 }), carrier('l-2', { ...shared, '/l-2/b': 2 })])
        check(r.conflicts.length === 0 && r.failed.length === 0, `conflicts ${show(r.conflicts)}, failed ${show(r.failed)}`)
        check(r.applied.has('l-1') && r.applied.has('l-2'), `applied only ${show([...r.applied])}`)
        const want = { 'p-1': { x: 0, y: 0, selected: false, highlighted: false }, 'l-1': { type: 'line', a: 1 }, 'l-2': { type: 'line', b: 2 } }
        check(jsonEqual(r.elements, want), `got ${show(r.elements)}`)
        // One edited by another tool: the other still restores the point.
        const one = apply(rebuilt, [carrier('l-1', shared, { matched: false }), carrier('l-2', shared)])
        check(jsonEqual(one.elements['p-1'], want['p-1']), `with one carrier changed, the point was ${show(one.elements['p-1'])}`)
        // Agreement across overlapping pointers: a whole point, and one of its keys
        // with the value the whole point has; an unset, and an unset inside it.
        const whole = apply(rebuilt, [carrier('l-1', { '/p-1': { x: 0, y: 0, selected: false } }), carrier('l-2', { '/p-1/selected': false })])
        check(whole.conflicts.length === 0 && whole.applied.size === 2, `a whole point and an agreeing key gave conflicts ${show(whole.conflicts)}`)
        const gone = apply(rebuilt, [unsetting('l-1', ['/p-1/x']), unsetting('l-2', ['/p-1/x/old'])])
        check(gone.conflicts.length === 0 && gone.applied.size === 2, `an unset and an unset inside it gave conflicts ${show(gone.conflicts)}`)
        // What a carrier leaves is its entries together: a whole point with a key
        // set inside it by the same residue agrees with that key.
        const inner = apply(rebuilt, [carrier('l-1', { '/p-1': { x: 0, y: 0 }, '/p-1/selected': false }), carrier('l-2', { '/p-1/selected': false })])
        check(inner.conflicts.length === 0 && inner.applied.size === 2, `a whole point with a key set inside it gave conflicts ${show(inner.conflicts)}`)
      }
    },
    {
      id: 'residue/shared-point/conflict',
      run () {
        const rebuilt: ById = { 'p-1': { x: 0, y: 0 }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }
        const r = apply(rebuilt, [
          carrier('l-1', { '/p-1/selected': true }),
          carrier('l-2', { '/p-1/selected': false, '/l-2/b': 2 })
        ])
        // The first in order wins; the other is not applied at all.
        check(show(r.conflicts) === show([{ pointer: '/p-1/selected', first: 'l-1', other: 'l-2' }]), `conflicts ${show(r.conflicts)}`)
        check(r.applied.has('l-1') && !r.applied.has('l-2'), `applied ${show([...r.applied])}`)
        check(jsonEqual(r.elements, { 'p-1': { x: 0, y: 0, selected: true }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' } }), `got ${show(r.elements)}`)
        // A set and an unset of one pointer disagree too.
        const u = apply(rebuilt, [carrier('l-1', { '/p-1/x': 0 }), { id: 'l-2', residue: { fp: 'f', unset: ['/p-1/x'] }, matched: true }])
        check(u.conflicts.length === 1 && u.conflicts[0].other === 'l-2', `a set against an unset gave ${show(u.conflicts)}`)
        // A carrier that sets a key and then unsets it leaves it absent.
        const undone = apply(rebuilt, [unsetting('l-1', ['/p-1/selected'], { '/p-1/selected': true }), carrier('l-2', { '/p-1/selected': true })])
        check(undone.conflicts.length === 1 && undone.conflicts[0].other === 'l-2', `a set its own residue unsets gave ${show(undone.conflicts)}`)
        // Pointers that overlap, one inside the other, disagree too, in either order.
        mustClash(rebuilt, carrier('l-1', { '/p-1': { x: 0, y: 0, selected: false } }), carrier('l-2', { '/p-1/selected': true }), '/p-1/selected')
        mustClash(rebuilt, carrier('l-1', { '/p-1': { x: 0, y: 0 } }), carrier('l-2', { '/p-1/selected': true }), '/p-1/selected')
        // A removal and a write under it.
        mustClash(rebuilt, unsetting('l-1', ['/p-1']), carrier('l-2', { '/p-1/selected': true }), '/p-1/selected')
        mustClash(rebuilt, carrier('l-1', { '/p-1/meta': { a: 1 } }), carrier('l-2', { '/p-1/meta/a': 2 }), '/p-1/meta/a')
        // A residue whose entry cannot be applied is not applied, and is reported.
        const f = apply(rebuilt, [carrier('l-1', { '/p-1/x/deeper': 1 }), carrier('l-2', { '/l-2/b': 2 })])
        check(f.failed.length === 1 && f.failed[0].carrier === 'l-1' && f.applied.has('l-2') && !f.applied.has('l-1'), `a failing entry gave ${show(f)}`)
      }
    },
    {
      id: 'residue/unset-absent',
      run () {
        // An unset whose path passes through a value that is not an object names
        // something absent, and changes nothing.
        const got = applying(() => applyEntries({ a: { b: 1, arr: [1] } }, { unset: ['/a/b/c', '/a/arr/0', '/a/nope/x'] }), 'an unset of something absent')
        check(jsonEqual(got, { a: { b: 1, arr: [1] } }), `got ${show(got)}`)
        // So the outcome of two carriers does not depend on their order.
        const setX = carrier('l-1', { '/p-1/x': 5 })
        const unsetOld = unsetting('l-2', ['/p-1/x/old'])
        for (const order of [[setX, unsetOld], [unsetOld, setX]]) {
          const r = apply({ 'p-1': { x: { old: 1 } } }, order)
          const names = order.map(o => o.id).join(' then ')
          check(r.failed.length === 0 && r.conflicts.length === 0 && r.applied.size === 2, `${names}: failed ${show(r.failed)}, conflicts ${show(r.conflicts)}`)
          check(jsonEqual(r.elements, { 'p-1': { x: 5 } }), `${names}: got ${show(r.elements)}`)
        }
      }
    },
    {
      id: 'residue/diff-apply/proto-key',
      run () {
        // An original holding a "__proto__" key (JSON.parse makes it an own key)
        // gives an entry no import could apply, so the diff refuses it.
        for (const [rebuilt, original] of [
          [{ a: { type: 'x' } }, JSON.parse('{"a":{"type":"x","__proto__":{"evil":1}}}')],
          [JSON.parse('{"a":{"type":"x","__proto__":1}}'), { a: { type: 'x' } }]
        ] as [ById, ById][]) {
          try {
            const e = residueEntries(rebuilt, original)
            fail(`the diff gave ${show(e)}`)
          } catch (e) {
            if (!(e instanceof ApplyError)) throw e
            check(e.message.includes('/a/__proto__'), `the error does not name the pointer: ${e.message}`)
          }
        }
      }
    },
    {
      id: 'residue/apply/validate',
      run () {
        const rebuilt: ById = { 'p-1': { x: 0, y: 0 }, 'l-1': { type: 'line' }, 'l-2': { type: 'line' }, 'l-3': { type: 'line' } }
        const before = structuredClone(rebuilt)
        // Refuses a point without coordinates, and records what it was shown.
        const seen: string[] = []
        const points: Validate = (els, touched, c) => {
          seen.push(`${c.id}:${touched.join(',')}`)
          for (const id of touched) {
            const p = els[id]
            if (id.startsWith('p-') && p !== undefined && (typeof p.x !== 'number' || typeof p.y !== 'number')) return `${id} has no coordinates`
          }
          return undefined
        }
        const r = apply(rebuilt, [
          carrier('l-1', { '/p-1/x': 'far', '/l-1/a': 1, '/l-9': { type: 'line' } }),
          carrier('l-2', { '/p-1/x': 2, '/l-2/b': 2 }),
          unsetting('l-3', ['/p-1', '/l-3/type'])
        ], points)
        // A conflicting carrier is never validated.
        check(show(seen) === show(['l-1:p-1,l-1,l-9', 'l-2:p-1,l-2']), `the validation was shown ${show(seen)}`)
        // The refused carrier is undone whole: no entry of it stays, and the
        // elements it named are the rebuild's own, in their places.
        check(show(r.failed.map(f => f.carrier)) === show(['l-1']), `failed ${show(r.failed)}`)
        // l-2 disagrees only with the refused l-1, so it applies; l-3's removal of
        // the point then disagrees with l-2's write inside it.
        check(show([...r.applied]) === show(['l-2']), `applied ${show([...r.applied])}`)
        check(show(r.conflicts) === show([{ pointer: '/p-1/x', first: 'l-2', other: 'l-3' }]), `conflicts ${show(r.conflicts)}`)
        const want = { 'p-1': { x: 2, y: 0 }, 'l-1': { type: 'line' }, 'l-2': { type: 'line', b: 2 }, 'l-3': { type: 'line' } }
        check(show(r.elements) === show(want), `got ${show(r.elements)}`)
        check(jsonEqual(rebuilt, before), 'applying changed the rebuilt elements')
        // A refused removal of a whole element puts it back in its place.
        const order = apply(rebuilt, [unsetting('l-3', ['/p-1'])], () => 'refused')
        check(show(order.elements) === show(rebuilt), `undoing a removal gave ${show(order.elements)}`)
        // A sibling whose parent was refused is not dropped.
        const grid = apply({ 'i-g': { type: 'oblong' } }, [
          carrier('i-g', { '/i-g/type': 'grid' }),
          { id: 'i-g.c1', residue: { fp: 'f', drop: true }, matched: true, parent: 'i-g' }
        ], (_e, _t, c) => (c.id === 'i-g' ? 'refused' : undefined))
        check(!grid.dropped.has('i-g.c1') && !grid.applied.has('i-g'), `a refused parent's sibling: dropped ${show([...grid.dropped])}`)
        // The validation is given what the carrier overwrote: an id it names that the
        // rebuild already holds, and one it does not.
        const prior: string[] = []
        apply({ 'l-9': { type: 'line' } }, [carrier('a', { '/l-9': { type: 'line' }, '/l-8': { type: 'line' } })], (_e, _t, _c, was) => {
          prior.push(show(was))
          return undefined
        })
        check(show(prior) === show([show({ 'l-9': { type: 'line' }, 'l-8': undefined })]), `the validation was given ${show(prior)} as what stood before`)
        // With nothing applied, the result is still not the rebuild itself.
        const none = apply(rebuilt, [])
        check(none.elements !== rebuilt && none.elements['p-1'] !== rebuilt['p-1'], 'the result shares objects with the rebuild')
      }
    },
    {
      id: 'residue/apply/linear',
      run () {
        // Each carrier changes the elements it names, not a copy of all of them.
        const n = 2000
        const rebuilt: ById = {}
        for (let i = 0; i < n; i++) rebuilt[`l-${i}`] = { type: 'line', a: { b: [1, 2, 3], c: 'x' }, d: i }
        const carriers = Array.from({ length: n }, (_, i): Carrier => carrier(`o-${i}`, { [`/l-${i}/z`]: 1 }))
        const t = performance.now()
        const r = apply(rebuilt, carriers)
        const ms = performance.now() - t
        check(r.applied.size === n, `applied ${r.applied.size} of ${n}`)
        check(ms < 5000, `${n} carriers over ${n} elements took ${Math.round(ms)} ms`)
        // Removing whole elements, kept or refused, is no slower per carrier.
        const removing = Array.from({ length: n }, (_, i): Carrier => unsetting(`o-${i}`, [`/l-${i}`]))
        for (const [what, validate] of [['kept', keep], ['refused', () => 'refused']] as const) {
          const t2 = performance.now()
          const gone = apply(rebuilt, removing, validate)
          const ms2 = performance.now() - t2
          check(gone.applied.size === (what === 'kept' ? n : 0), `${what}: applied ${gone.applied.size} of ${n}`)
          check(ms2 < 2000, `${n} ${what} removals over ${n} elements took ${Math.round(ms2)} ms`)
        }
      }
    },
    {
      id: 'residue/apply/refused-removal-order',
      run () {
        // A refused removal puts the element back in its place, among the rebuild's
        // and among the ones kept carriers created.
        const rebuilt: ById = { 'l-1': { type: 'line' }, 'l-2': { type: 'line' }, 'l-3': { type: 'line' } }
        const refuseOne: Validate = (_e, _t, c) => (c.id === 'refused' ? 'refused' : undefined)
        const r = apply(rebuilt, [
          carrier('n1', { '/n-1': { type: 'line' } }),
          carrier('n2', { '/n-2': { type: 'line' } }),
          unsetting('refused', ['/l-2']),
          carrier('n3', { '/n-3': { type: 'line' } })
        ], refuseOne)
        check(show(Object.keys(r.elements)) === show(['l-1', 'l-2', 'l-3', 'n-1', 'n-2', 'n-3']), `the order is ${show(Object.keys(r.elements))}`)
        check(show([...r.applied]) === show(['n1', 'n2', 'n3']) && show(r.failed.map(f => f.carrier)) === show(['refused']), `applied ${show([...r.applied])}, failed ${show(r.failed)}`)
        // An element a kept carrier removed stays removed.
        const again = apply(rebuilt, [unsetting('a', ['/l-1']), unsetting('c', ['/l-3']), unsetting('d', ['/l-2'])],
          (_e, _t, c) => (c.id === 'd' ? 'refused' : undefined))
        check(show(Object.keys(again.elements)) === show(['l-2']), `the order is ${show(Object.keys(again.elements))}`)
      }
    },
    {
      id: 'residue/drop/malformed-sibling',
      run () {
        // A group is restored whole or not at all: a parent whose generated
        // sibling's residue is malformed is not applied, and nothing is dropped.
        const rebuilt: ById = { 'i-g': { type: 'oblong' }, 'l-c1': { type: 'line' } }
        const bad = asResidue({ fp: 'f', drop: 'yes' })!
        const group = (siblingMatched: boolean): Carrier[] => [
          carrier('i-g', { '/i-g/type': 'grid' }),
          { id: 'i-g.c1', residue: bad, matched: siblingMatched, parent: 'i-g' }
        ]
        const r = apply(rebuilt, group(true))
        check(show(r.failed.map(f => f.carrier)) === show(['i-g', 'i-g.c1']), `failed ${show(r.failed)}`)
        check(r.applied.size === 0 && r.dropped.size === 0, `applied ${show([...r.applied])}, dropped ${show([...r.dropped])}`)
        check(jsonEqual(r.elements, rebuilt), `the result is ${show(r.elements)}`)
        // A sibling whose fingerprint did not match is a changed element, not a malformed one.
        const u = apply(rebuilt, group(false))
        check(u.applied.has('i-g') && u.failed.length === 0, `applied ${show([...u.applied])}, failed ${show(u.failed)}`)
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
        check(apply(rebuilt, sibling(true)).dropped.has('i-g.c1'), 'a sibling was not dropped while its parent applied')
        check(!apply(rebuilt, sibling(false)).dropped.has('i-g.c1'), 'a sibling was dropped though its parent did not apply')
        check(!apply(rebuilt, sibling(true, false)).dropped.has('i-g.c1'), 'a sibling whose own fingerprint failed was dropped')
        // With no parent, a `drop` applies only when its own residue applied: not
        // when it conflicts with an earlier carrier.
        const own = (id: string, set: JsonObject): Carrier => ({ id, residue: { fp: 'f', set, drop: true }, matched: true })
        const lone = apply({ 'l-1': { type: 'line' } }, [carrier('a', { '/l-1/w': 1 }), own('b', { '/l-1/w': 2 })])
        check(lone.conflicts.length === 1 && !lone.dropped.has('b'), `a conflicting parentless drop: dropped ${show([...lone.dropped])}`)
        check(apply({ 'l-1': { type: 'line' } }, [own('b', { '/l-1/w': 2 })]).dropped.has('b'), 'a parentless drop that applied was not dropped')
      }
    }
  ]
}
