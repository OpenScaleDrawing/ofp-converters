// The canonical form and the fingerprint (DESIGN-NOTES.md, "Fingerprints"):
// each decided detail of the canonical form, the rewrites by another tool it must
// not notice, and the edits it must.

import { CheckFailed, check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { validateElement } from '../../src/ofp/checks.ts'
import { CONTEXT_DEFAULTS } from '../../src/ofp/defaults.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { getAt, parsePointer } from '../../src/util/pointer.ts'
import {
  ALSO_COVERS, CENTRE_FROM, NOT_READ_BY_LABEL, CanonicalError, METADATA_KEY, canonicalElement, canonicalForm, fingerprint,
  type ElementKind, type FingerprintContext, type FingerprintKind, type ReadElement
} from '../../src/simpledraw/fingerprint.ts'
import { CONTEXT_EXPRS, OWN_BAND, holderFor, kindsOf, loadOracle } from './defaults.ts'

const show = (v: unknown): string => JSON.stringify(v)

const DOOR: JsonObject = {
  id: 'o-1', wall: 'w-1', kind: 'door', position: 1.2, width: 0.9, hingeEnd: 'end', swingSide: 'right', insetFace: 'right'
}
const WALL: JsonObject = { id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.3, rightWidth: 0 }
const wallRead = (element: JsonObject | undefined): ReadElement => ({ id: 'w-1', kind: 'wall', element, read: ['leftWidth', 'rightWidth'] })

// The kind is a string here because the defaults suites list kinds as strings;
// fingerprint refuses one it does not know.
const fpOf = (kind: string, core: JsonObject, reads: ReadElement[] = [], ctx: FingerprintContext = {}): string => fingerprint(kind as FingerprintKind, core, reads, ctx)
const doorFp = (core: JsonObject, wall: JsonObject = WALL): string => fpOf('opening', core, [wallRead(wall)])

function same (what: string, a: string, b: string): void {
  if (a !== b) fail(`${what}: the fingerprint changed (${a} → ${b})`)
}
function differs (what: string, a: string, b: string): void {
  if (a === b) fail(`${what}: the fingerprint did not change (${a})`)
}

// A fixture that must be a valid OFP element of its list, so that a default keyed
// on a sibling property sees what a real element holds.
function ofp (list: string, element: JsonObject): JsonObject {
  const errors = validateElement(list, element)
  if (errors.length > 0) fail(`the fixture ${show(element)} is not a valid OFP element: ${errors.map(e => e.message).join('; ')}`)
  return element
}

const edit = (v: JsonObject, f: (x: JsonObject) => void): JsonObject => {
  const x = structuredClone(v)
  f(x)
  return x
}

function setAt (root: JsonObject, pointer: string, value: Json): void {
  const ts = parsePointer(pointer)
  let cur: Json = root
  for (const t of ts.slice(0, -1)) cur = Array.isArray(cur) ? cur[Number(t)] : (cur as JsonObject)[t]
  const last = ts[ts.length - 1]
  if (Array.isArray(cur)) cur[Number(last)] = value
  else (cur as JsonObject)[last] = value
}

// Every key of every object, at any depth, in reverse order.
function reverseKeys (v: Json): Json {
  if (Array.isArray(v)) return v.map(reverseKeys)
  if (!isJsonObject(v)) return v
  const out: JsonObject = {}
  for (const k of Object.keys(v).reverse()) out[k] = reverseKeys(v[k])
  return out
}

// The value an oracle entry's default takes in `element`, after setting up
// whatever its expression reads. Undefined for an expression this test cannot
// write out.
function writtenDefault (kind: string, expr: string | undefined, value: Json | undefined, element: JsonObject, ctx: FingerprintContext): Json | undefined {
  if (expr === undefined) return value
  if (expr === 'half-width') { element.width = 1.6; return 0.8 }
  if (expr === 'display-units') { ctx.displayUnits = 'ftIn'; return 'ftIn' }
  if (expr === 'own-band') {
    if (kind !== 'shape') return OWN_BAND[kind]
    element.kind = 'polyline'
    return 'shapes'
  }
  if (expr.startsWith('same-as:')) {
    const from = expr.slice('same-as:'.length)
    setAt(element, from, 1.1)
    return 1.1
  }
  return undefined
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    // ---- Decided details of the canonical form ----------------------------------
    {
      id: 'fingerprint/canonical/rounding-boundary',
      run () {
        // Four places by Math.round(x * 1e4) / 1e4. Here x * 1e4 is exactly n + 0.5,
        // so the half-way case goes up (towards +infinity); a decimal half-way value
        // whose product is not exact may go either way.
        const at = (p: number): string => doorFp({ ...DOOR, position: p })
        same('0.12345 against 0.1235', at(0.12345), at(0.1235))
        differs('0.12345 against 0.1234', at(0.12345), at(0.1234))
        same('2.00025 against 2.0003', at(2.00025), at(2.0003))
        same('-0.00125 against -0.0012', at(-0.00125), at(-0.0012))
        differs('-0.00125 against -0.0013', at(-0.00125), at(-0.0013))
        // A value that rounds to zero is 0, never -0.
        const c = canonicalElement('opening', { ...DOOR, position: -0.00004 })
        check(Object.is(c.position, 0), `-0.00004 became ${Object.is(c.position, -0) ? '-0' : show(c.position)}`)
      }
    },
    {
      id: 'fingerprint/canonical/stacking-order-zero',
      run () {
        const base = doorFp(DOOR)
        same('stacking: { order: 0 } written out', base, doorFp({ ...DOOR, stacking: { order: 0 } }))
        same('stacking with its own band and order 0', base, doorFp({ ...DOOR, stacking: { band: 'openings', order: 0 } }))
        differs('stacking order 1', base, doorFp({ ...DOOR, stacking: { order: 1 } }))
        check(!('stacking' in canonicalElement('opening', { ...DOOR, stacking: { order: 0 } })), 'an emptied stacking object was kept')
      }
    },
    {
      id: 'fingerprint/canonical/empty-object-written',
      run () {
        // An object property written empty says nothing, as one emptied by removing defaults.
        const base = doorFp(DOOR)
        same('style: {} written out', base, doorFp({ ...DOOR, style: {} }))
        same('style: { dash: "solid" } written out', base, doorFp({ ...DOOR, style: { dash: 'solid' } }))
        differs('style: { dash: "dashed" }', base, doorFp({ ...DOOR, style: { dash: 'dashed' } }))
        // An array keeps its members, empty objects included.
        const s = canonicalElement('stair', { id: 's', segments: [{}, { type: 'flight' }] })
        check(show(s.segments) === '[{},{"type":"flight"}]', `an array lost a member: ${show(s.segments)}`)
      }
    },
    {
      id: 'fingerprint/canonical/rule-without-reads',
      run () {
        const form = canonicalForm('opening', DOOR)
        check(form === canonicalJson({ core: canonicalElement('opening', DOOR) }), `the form without reads was ${form}`)
        check(!form.includes('"reads"'), 'the form names reads though the rule reads nothing')
        same('reads given as an empty list', fpOf('opening', DOOR), fpOf('opening', DOOR, []))
      }
    },
    {
      id: 'fingerprint/canonical/absent-in-reads',
      run () {
        const noRight = edit(WALL, w => { delete w.rightWidth })
        const form = canonicalForm('opening', DOOR, [wallRead(noRight)])
        check(form.includes('"reads":{"w-1":{"leftWidth":0.3,"rightWidth":null}}'), `an absent property did not read as null: ${form}`)
        const gone = canonicalForm('opening', DOOR, [wallRead(undefined)])
        check(gone.includes('"reads":{"w-1":null}'), `an absent element did not read as null: ${gone}`)
        differs('rightWidth 0 against absent', doorFp(DOOR, WALL), doorFp(DOOR, noRight))
        differs('the wall present against absent', doorFp(DOOR, WALL), fpOf('opening', DOOR, [wallRead(undefined)]))
      }
    },
    {
      id: 'fingerprint/canonical/connections-empty',
      run () {
        same('connections: [] on a wall', fpOf('wall', WALL), fpOf('wall', { ...WALL, connections: [] }))
        same('connections: [] on a separator', fpOf('separator', { id: 's', start: [0, 0], end: [1, 0] }), fpOf('separator', { id: 's', start: [0, 0], end: [1, 0], connections: [] }))
      }
    },
    {
      id: 'fingerprint/canonical/connections-reordered',
      run () {
        const conns: Json[] = [
          { at: 'end', to: 'w-3', toEnd: 'start' }, { at: 'start', to: 'w-2' }, { at: 'end', to: 'w-2', toEnd: 'end' }, { at: 'end', to: 'w-2' }
        ]
        for (const kind of ['wall', 'separator']) {
          const a = fpOf(kind, { ...WALL, connections: conns })
          same(`${kind} connections reversed`, a, fpOf(kind, { ...WALL, connections: [...conns].reverse() }))
          same(`${kind} connections rotated`, a, fpOf(kind, { ...WALL, connections: [...conns.slice(2), ...conns.slice(0, 2)] }))
          differs(`${kind} with a connection removed`, a, fpOf(kind, { ...WALL, connections: conns.slice(1) }))
        }
        const sorted = canonicalElement('wall', { ...WALL, connections: conns }).connections
        const want = [{ at: 'end', to: 'w-2' }, { at: 'end', to: 'w-2', toEnd: 'end' }, { at: 'end', to: 'w-3', toEnd: 'start' }, { at: 'start', to: 'w-2' }]
        check(show(sorted) === show(want), `sorted as ${show(sorted)}`)
        // Order matters in every other array.
        differs('a polyline\'s points reversed', fpOf('shape', { id: 'p', kind: 'polyline', points: [[0, 0], [1, 0], [1, 1]] }), fpOf('shape', { id: 'p', kind: 'polyline', points: [[1, 1], [1, 0], [0, 0]] }))
      }
    },
    {
      id: 'fingerprint/canonical/attachment-offset-zero',
      run () {
        const label = ofp('labels', { id: 't', text: 'Kitchen', size: 0.2, attachment: { element: 'i-1' } })
        const a = fpOf('label', label)
        same('attachment.offset [0, 0] written out', a, fpOf('label', edit(label, l => { (l.attachment as JsonObject).offset = [0, 0] })))
        same('attachment.follows "position" written out', a, fpOf('label', edit(label, l => { (l.attachment as JsonObject).follows = 'position' })))
        differs('attachment.offset [0, 0.1]', a, fpOf('label', edit(label, l => { (l.attachment as JsonObject).offset = [0, 0.1] })))
      }
    },
    {
      id: 'fingerprint/canonical/default-in-reads',
      run () {
        // A kitchen unit reads its run's worktop; the worktop's defaults are its own kind's.
        const unit: JsonObject = { id: 'i-1', type: 'kitchenCabinet', position: [0, 0], width: 0.6, depth: 0.6 }
        const worktop: JsonObject = { id: 'i-1.worktop', polygon: { outer: [[0, 0], [1, 0], [1, 1], [0, 1]] } }
        const read = (w: JsonObject): ReadElement => ({ id: 'i-1.worktop', kind: 'worktop', element: w, read: ['polygon', 'elevation', 'thickness', 'finish'] })
        const a = fpOf('item', unit, [read(worktop)])
        same('elevation 0.9 and thickness 0.03 written out', a, fpOf('item', unit, [read({ ...worktop, elevation: 0.9, thickness: 0.03 })]))
        same('polygon holes [] written out', a, fpOf('item', unit, [read({ ...worktop, polygon: { ...(worktop.polygon as JsonObject), holes: [] } })]))
        differs('elevation 0.91', a, fpOf('item', unit, [read({ ...worktop, elevation: 0.91 })]))
        // Read by the item's kind, 0.9 is not a default.
        differs('the same worktop read as an item', a, fpOf('item', unit, [{ ...read({ ...worktop, elevation: 0.9 }), kind: 'item' }]))
      }
    },
    {
      id: 'fingerprint/canonical/scale-bar-units',
      run () {
        // A scale bar's `units` defaults to the file's displayUnits, which the
        // canonical form is given; no other default reads the file.
        const bar: JsonObject = { id: 'sb', position: [0, 0], length: 5 }
        const m = { displayUnits: 'm' }
        same('units equal to displayUnits written out', fpOf('scaleBar', bar, [], m), fpOf('scaleBar', { ...bar, units: 'm' }, [], m))
        differs('units other than displayUnits', fpOf('scaleBar', bar, [], m), fpOf('scaleBar', { ...bar, units: 'ftIn' }, [], m))
        // With no displayUnits there is no default, so an explicit unit is kept.
        differs('units with no displayUnits', fpOf('scaleBar', bar), fpOf('scaleBar', { ...bar, units: 'm' }))
        // A scale bar with no units does not depend on the file's displayUnits.
        same('no units, displayUnits changed', fpOf('scaleBar', bar, [], m), fpOf('scaleBar', bar, [], { displayUnits: 'ftIn' }))
        same('no units, displayUnits absent', fpOf('scaleBar', bar, [], m), fpOf('scaleBar', bar))
        // Nothing else reads displayUnits.
        same('a door, displayUnits changed', fpOf('opening', DOOR, [], m), fpOf('opening', DOOR, [], { displayUnits: 'ftIn' }))
      }
    },
    {
      id: 'fingerprint/canonical/context-defaults-kept',
      run (c) {
        // A default that depends on another element is never removed: a value
        // equal to it changes the fingerprint.
        const written: Record<string, Json> = { 'first-level': 'l-1', 'level-height': 2.4, 'min-2.0-wall-height': 2 }
        const problems: string[] = []
        for (const d of CONTEXT_DEFAULTS) {
          for (const kind of d.kinds) {
            const site = holderFor({ kind, path: d.path, when: (d.when ?? {}) as Record<string, Json> })
            const element: JsonObject = { id: 'x', ...site.element }
            const withValue = structuredClone(element)
            setAt(withValue, site.pointer, written[d.expr])
            if (fpOf(kind, element) === fpOf(kind, withValue)) problems.push(`${kind} ${d.path} = ${show(written[d.expr])} was removed`)
            c.count(1)
          }
        }
        if (problems.length) fail(problems.join(' | '))
        // The same value where it is an element-local default is removed: a door's height 2.0.
        same('a door\'s height 2.0', fpOf('opening', DOOR), fpOf('opening', { ...DOOR, height: 2 }))
      }
    },
    {
      id: 'fingerprint/canonical/not-core-top-level-only',
      run () {
        same('extensions and derived at the top', doorFp(DOOR), doorFp({ ...DOOR, extensions: { x: { a: 1 } }, derived: { a: 1 } }))
        // Deeper, a key of either name is a value like any other.
        const stair = (v: number): JsonObject => ({ id: 's', finish: { material: 'oak', derived: v } })
        differs('finish.derived changed', fpOf('stair', stair(1)), fpOf('stair', stair(2)))
      }
    },

    // ---- Rewrites another tool may make, which must not count as edits -------------
    {
      id: 'fingerprint/invariance/key-order',
      run () {
        const label = ofp('labels', { id: 't', text: 'A', size: 0.2, style: { fill: '#112233' }, attachment: { element: 'i-1', offset: [0, 0.2] } })
        same('a label with every key reversed', fpOf('label', label), fpOf('label', reverseKeys(label) as JsonObject))
        same('a door and its wall with keys reversed', doorFp(DOOR), fpOf('opening', reverseKeys(DOOR) as JsonObject, [wallRead(reverseKeys(WALL) as JsonObject)]))
      }
    },
    {
      id: 'fingerprint/invariance/defaults-written-out',
      run (c) {
        // Every default the independent oracle lists, written out, leaves the
        // fingerprint as it was. Context defaults are the exception (above).
        const oracle = loadOracle(c)
        const problems: string[] = []
        for (const e of oracle) {
          if (e.expr !== undefined && CONTEXT_EXPRS.has(e.expr)) continue
          for (const kind of kindsOf(e.kind)) {
            const site = holderFor({ kind, path: e.path, when: e.when ?? {} })
            const element: JsonObject = { id: 'x', ...site.element }
            const ctx: FingerprintContext = {}
            const value = writtenDefault(kind, e.expr, e.value, element, ctx)
            if (value === undefined) { problems.push(`${kind} ${e.path}: cannot write out expr ${e.expr}`); continue }
            const withValue = structuredClone(element)
            setAt(withValue, site.pointer, value)
            check(getAt(withValue, site.pointer) !== undefined, `${kind} ${e.path} was not written`)
            const a = fpOf(kind, element, [], ctx)
            const b = fpOf(kind, withValue, [], ctx)
            if (a !== b) problems.push(`${kind} ${e.path}${e.when ? ` when ${show(e.when)}` : ''} = ${show(value)} changed the fingerprint`)
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'fingerprint/invariance/angle-270',
      run () {
        const item = (rotation: number): JsonObject => ({ id: 'i', type: 'bed', position: [0, 0], width: 1, depth: 2, rotation })
        const a = fpOf('item', item(270))
        for (const r of [-90, 630, -450, 270.00004, 269.99996]) same(`rotation ${r} against 270`, a, fpOf('item', item(r)))
        // An orientation that rounds to 360 is 0, which is the default.
        same('rotation 359.99996 against none', fpOf('item', { id: 'i', type: 'bed', position: [0, 0], width: 1, depth: 2 }), fpOf('item', item(359.99996)))
        same('rotation 360 against none', fpOf('item', item(0)), fpOf('item', item(360)))
        differs('rotation 270.001', a, fpOf('item', item(270.001)))
        // The other orientations, at any depth and in reads; a sweep is not one.
        const arc = (startAngle: number, sweep: number): JsonObject => ofp('shapes', { id: 'a', kind: 'ellipse', center: [0, 0], radiusX: 1, radiusY: 1, startAngle, sweep })
        same('startAngle -45 against 315', fpOf('shape', arc(315, 90)), fpOf('shape', arc(-45, 90)))
        // Reduced as an orientation, both would be 0.
        differs('sweep 360 against -360', fpOf('shape', arc(0, 360)), fpOf('shape', arc(0, -360)))
        const stair = (direction: number): JsonObject => ({ id: 's', start: [0, 0], direction, width: 1, segments: [{ type: 'flight', risers: 3, length: 1 }] })
        same('direction -180 against 180', fpOf('stair', stair(180)), fpOf('stair', stair(-180)))
        const compass: JsonObject = { id: 'c', position: [0, 0], size: 1 }
        const north = (n: number): ReadElement => ({ id: METADATA_KEY, kind: 'metadata', element: { northAngle: n }, read: ['northAngle'] })
        same('northAngle -90 against 270', fpOf('compass', compass, [north(270)]), fpOf('compass', compass, [north(-90)]))
      }
    },
    {
      id: 'fingerprint/invariance/colour-case',
      run () {
        const shape = (stroke: string, fill: string): JsonObject =>
          ofp('shapes', { id: 's', kind: 'polygon', outer: [[0, 0], [1, 0], [1, 1]], style: { stroke, fill } })
        same('upper-case colours', fpOf('shape', shape('#abcdef', '#0a0b0c')), fpOf('shape', shape('#ABCDEF', '#0A0B0C')))
        differs('another colour', fpOf('shape', shape('#abcdef', '#0a0b0c')), fpOf('shape', shape('#abcdee', '#0a0b0c')))
        const bed = (color: string): JsonObject => ofp('items', { id: 'i', type: 'bed', position: [0, 0], width: 1, depth: 2, finish: { color } })
        same('an upper-case finish colour', fpOf('item', bed('#ffeedd')), fpOf('item', bed('#FfEeDd')))
        // Only colours: other strings keep their case.
        differs('a label\'s text in upper case', fpOf('label', { id: 't', text: 'Hall', position: [0, 0], size: 0.2 }), fpOf('label', { id: 't', text: 'HALL', position: [0, 0], size: 0.2 }))
      }
    },
    {
      id: 'fingerprint/invariance/null-as-absent',
      run () {
        // No OFP property may be null; an optional one that is reads as absent.
        const label = ofp('labels', { id: 't', text: 'Hall', size: 0.2, attachment: { element: 'i-1' } })
        const a = fpOf('label', label)
        same('style: null', a, fpOf('label', { ...label, style: null }))
        same('tags and rotation null', a, fpOf('label', { ...label, tags: null, rotation: null }))
        same('attachment.offset null', a, fpOf('label', edit(label, l => { (l.attachment as JsonObject).offset = null })))
        // In reads too: a wall width written null reads as absent, not as 0.
        const noRight = edit(WALL, w => { delete w.rightWidth })
        same('the wall\'s rightWidth null', doorFp(DOOR, noRight), doorFp(DOOR, { ...WALL, rightWidth: null }))
        // A null is removed before defaults are asked, so it cannot decide one: a
        // shape whose style.fill is null is in the band of an unfilled shape.
        const poly = ofp('shapes', { id: 's', kind: 'polygon', outer: [[0, 0], [1, 0], [1, 1]] })
        same('a fill of null and the shapes band written out', fpOf('shape', poly), fpOf('shape', { ...poly, style: { fill: null }, stacking: { band: 'shapes' } }))
        // Members of arrays are kept.
        differs('a null in an array', fpOf('shape', { id: 'p', kind: 'polyline', points: [[0, 0], [1, 1]] }), fpOf('shape', { id: 'p', kind: 'polyline', points: [[0, 0], [1, 1], null] }))
      }
    },
    {
      id: 'fingerprint/invariance/derived',
      run () {
        same('derived hints added', doorFp(DOOR), doorFp({ ...DOOR, derived: { area: 1.8, from: [0, 0], to: [1, 0] } }))
        same('derived hints added to the wall read', doorFp(DOOR), doorFp(DOOR, { ...WALL, derived: { length: 4 } }))
      }
    },
    {
      id: 'fingerprint/invariance/other-namespace',
      run () {
        same('another tool\'s extension added', doorFp(DOOR), doorFp({ ...DOOR, extensions: { othertool: { note: 'x' } } }))
        same('the residue itself present', doorFp(DOOR), doorFp({ ...DOOR, extensions: { simpledraw: { fp: 'f', set: { '/o-1/a': 1 } } } }))
      }
    },

    // ---- What it reads of other elements, and what it refuses ---------------------------
    {
      id: 'fingerprint/reads/label-target-centre',
      run () {
        // A label's rebuild places its text from its target's centre, which depends
        // on the target's kind; a shape has no `position`.
        const row = ALSO_COVERS.find(r => r.kind === 'label' && r.relation === 'attachment-target')
        if (!row) fail('the also-covers table has no row for a label\'s attachment target')
        const label = ofp('labels', { id: 't-1', text: 'Bed', size: 0.2, attachment: { element: 's-1' } })
        const on = (kind: ElementKind, list: string, target: JsonObject): string =>
          fpOf('label', label, [{ id: 's-1', kind, element: ofp(list, target), read: row.read }])
        const ellipse = (center: Json, extra: JsonObject = {}): JsonObject => ({ id: 's-1', kind: 'ellipse', center, radiusX: 1, radiusY: 0.5, ...extra })
        differs('an ellipse target moved', on('shape', 'shapes', ellipse([0, 0])), on('shape', 'shapes', ellipse([3, 0])))
        differs('an arc target turned', on('shape', 'shapes', ellipse([0, 0], { startAngle: 0, sweep: 90 })), on('shape', 'shapes', ellipse([0, 0], { startAngle: 90, sweep: 90 })))
        const poly = (x: number): JsonObject => ({ id: 's-1', kind: 'polygon', outer: [[x, 0], [x + 1, 0], [x + 1, 1]] })
        differs('a polygon target moved', on('shape', 'shapes', poly(0)), on('shape', 'shapes', poly(2)))
        const bed = (position: Json, width = 1): JsonObject => ({ id: 's-1', type: 'bed', position, width, depth: 2 })
        // An item's centre is its position, which SimpleDraw's load places an attached
        // text from whatever the text stores: neither its position nor its size is read.
        same('an item target moved', on('item', 'items', bed([0, 0])), on('item', 'items', bed([0, 1])))
        same('an item target resized', on('item', 'items', bed([0, 0])), on('item', 'items', bed([0, 0], 1.5)))
        // Nor is an image's.
        const image = (position: Json, width = 2): JsonObject => ({ id: 's-1', src: 'a.png', position, width, height: 1 })
        same('an image target resized', on('image', 'images', image([0, 0])), on('image', 'images', image([0, 0], 3)))
        same('an image target moved', on('image', 'images', image([0, 0])), on('image', 'images', image([1, 0])))
        differs('a room target\'s point moved', on('room', 'rooms', { id: 's-1', point: [0, 0] }), on('room', 'rooms', { id: 's-1', point: [0, 1] }))
        differs('an area target moved', on('area', 'areas', { id: 's-1', polygon: { outer: [[0, 0], [1, 0], [1, 1]] } }), on('area', 'areas', { id: 's-1', polygon: { outer: [[0, 0], [2, 0], [2, 1]] } }))
        // A target replaced by another kind under the same id, at the same place.
        const item = on('item', 'items', bed([1, 2]))
        differs('an item replaced by a compass', item, on('compass', 'compasses', { id: 's-1', position: [1, 2], size: 1 }))
        differs('an item replaced by a scale bar', item, on('scaleBar', 'scaleBars', { id: 's-1', position: [1, 2], length: 1 }))
        differs('an item replaced by an image', item, on('image', 'images', image([1, 2])))
        for (const [kind, read] of Object.entries(CENTRE_FROM)) {
          if (kind !== 'item') check(show(read) !== show(CENTRE_FROM.item), `${kind} reads what an item reads`)
        }
        // Every property a centre is computed from is read: changing it alone, on a
        // target that has it, changes the label's fingerprint. Written out per kind,
        // so a property added to CENTRE_FROM with no case here fails.
        const ring = (x: number): JsonObject => ({ outer: [[x, 0], [x + 1, 0], [x + 1, 1]] })
        const cases: { kind: ElementKind, list: string, element: JsonObject, other: JsonObject }[] = [
          { kind: 'item', list: 'items', element: { id: 's-1', type: 'basin', width: 1, depth: 2, host: { wall: 'w-1', position: 1, face: 'left' } }, other: { host: { wall: 'w-1', position: 2, face: 'left' } } },
          { kind: 'room', list: 'rooms', element: { id: 's-1', point: [1, 2] }, other: { point: [3, 4] } },
          { kind: 'wall', list: 'walls', element: { id: 's-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }, other: { start: [0, 1], end: [4, 1] } },
          { kind: 'separator', list: 'separators', element: { id: 's-1', start: [0, 0], end: [4, 0] }, other: { start: [0, 1], end: [4, 1] } },
          { kind: 'opening', list: 'openings', element: { id: 's-1', wall: 'w-1', kind: 'door', position: 1, width: 0.9, anchor: 'end' }, other: { wall: 'w-2', anchor: 'start', position: 2, width: 1 } },
          { kind: 'shape', list: 'shapes', element: ellipse([0, 0], { rotation: 30, startAngle: 10, sweep: 90 }), other: { center: [1, 1], radiusX: 2, radiusY: 3, rotation: 60, startAngle: 20, sweep: 180, kind: 'curve' } },
          { kind: 'shape', list: 'shapes', element: { id: 's-1', kind: 'polyline', points: [[0, 0], [1, 0]] }, other: { points: [[0, 0], [2, 0]] } },
          { kind: 'shape', list: 'shapes', element: { id: 's-1', kind: 'polygon', ...ring(0) }, other: ring(2) },
          { kind: 'shape', list: 'shapes', element: { id: 's-1', kind: 'curve', points: [{ at: [0, 0] }, { at: [1, 1] }], closed: true }, other: { closed: false } },
          { kind: 'area', list: 'areas', element: { id: 's-1', polygon: ring(0) }, other: { polygon: ring(2) } },
          { kind: 'floorOpening', list: 'floorOpenings', element: { id: 's-1', polygon: ring(0) }, other: { polygon: ring(2) } }
        ]
        // Both ways, so that a property dropped from CENTRE_FROM fails too: each
        // property a case changes must change the fingerprint, and each one the table
        // lists must be changed by some case.
        for (const c of cases) {
          const base = ofp(c.list, c.element)
          for (const [property, value] of Object.entries(c.other)) {
            // The changed target is not validated: only one property differs.
            differs(`a ${c.kind} target's ${property} changed`, on(c.kind, c.list, base), fpOf('label', label, [{ id: 's-1', kind: c.kind, element: { ...base, [property]: value }, read: row.read }]))
          }
        }
        for (const [kind, read] of Object.entries(CENTRE_FROM)) {
          if (read === 'core') continue
          for (const property of read) {
            if (NOT_READ_BY_LABEL[kind as ElementKind]?.includes(property)) continue
            check(cases.some(c => c.kind === kind && Object.hasOwn(c.other, property)), `no case changes a ${kind}'s ${property}`)
          }
        }
        // Left out, by name: changing the position alone of an item, an image, a compass or a scale bar
        // leaves the label's fingerprint as it was.
        check(show(NOT_READ_BY_LABEL) === show({ item: ['position'], image: ['position'], compass: ['position'], scaleBar: ['position'] }), `a label leaves out ${show(NOT_READ_BY_LABEL)} of its target`)
        const placed = ofp('items', { id: 's-1', type: 'bed', width: 1, depth: 2, position: [1, 2] })
        same('an item target\'s position changed', on('item', 'items', placed), fpOf('label', label, [{ id: 's-1', kind: 'item', element: { ...placed, position: [3, 4] }, read: row.read }]))
        for (const [kind, list, element] of [['image', 'images', image([1, 2])], ['compass', 'compasses', { id: 's-1', position: [1, 2], size: 1 }], ['scaleBar', 'scaleBars', { id: 's-1', position: [1, 2], length: 1 }]] as [ElementKind, string, JsonObject][]) {
          same(`a ${kind} target's position changed`, on(kind, list, element), fpOf('label', label, [{ id: 's-1', kind, element: { ...element, position: [3, 4] }, read: row.read }]))
        }
        // The exception is the label's: an element that reads another's centre reads
        // an item's position.
        const centre = (element: JsonObject): string => fpOf('label', label, [{ id: 's-1', kind: 'item', element, read: 'centre' }])
        differs('an item\'s centre read whole, its position changed', centre(placed), centre({ ...placed, position: [3, 4] }))
        // A target that is not an element has no centre; one that is absent reads as null.
        for (const kind of ['level', 'metadata'] as const) {
          try {
            fpOf('label', label, [{ id: 's-1', kind, element: { id: 's-1' }, read: row.read }])
            fail(`a ${kind} target's centre was read`)
          } catch (e) {
            if (e instanceof CheckFailed) throw e
            check(e instanceof CanonicalError, `a ${kind} target threw ${show(String(e))}, not a CanonicalError`)
          }
          check(typeof fpOf('label', label, [{ id: 's-1', kind, element: undefined, read: row.read }]) === 'string', `an absent ${kind} target gave no fingerprint`)
        }
      }
    },
    {
      id: 'fingerprint/canonical/known-kinds',
      run () {
        // A kind the defaults table does not know would remove no defaults at all.
        for (const kind of ['stairs', 'door', 'Opening', 'element', '']) {
          for (const [what, f] of [['canonicalElement', () => canonicalElement(kind as FingerprintKind, { id: 'x' })], ['fingerprint', () => fingerprint(kind as FingerprintKind, { id: 'x' })]] as const) {
            let threw = false
            try { f() } catch { threw = true }
            check(threw, `${what} accepted the kind ${show(kind)}`)
          }
        }
        // Levels and the file's metadata are known, and have defaults or none.
        check(!('height' in canonicalElement('level', { id: 'l', height: 2.4 })), 'a level\'s default height was kept')
        check(canonicalElement('metadata', { northAngle: 0 }).northAngle === 0, 'the metadata\'s northAngle 0 was removed')
      }
    },
    {
      id: 'fingerprint/canonical/uncanonicalisable',
      run () {
        // Values JSON.parse can give that have no canonical form fail with their own
        // error, so a caller can treat one element as changed and read on.
        const cases: [string, JsonObject][] = [
          ['a lone surrogate', JSON.parse('{"id":"t","text":"bad \\ud800 text","position":[0,0],"size":0.2}')],
          ['a number that overflows when rounded', { id: 't', text: 'x', position: [0, 0], size: 1e305 }]
        ]
        for (const [what, label] of cases) {
          try {
            const f = fingerprint('label', label)
            fail(`${what} gave the fingerprint ${f}`)
          } catch (e) {
            if (e instanceof CheckFailed) throw e
            if (!(e instanceof CanonicalError)) {
              fail(`${what} threw ${e instanceof Error ? `${e.constructor.name}: ${e.message}` : show(e)}, not a CanonicalError`)
            }
          }
        }
      }
    },

    // ---- Edits it must notice ---------------------------------------------------------
    {
      id: 'fingerprint/sensitivity/one-mm',
      run (c: CaseContext) {
        const base = doorFp(DOOR)
        differs('position + 0.001', base, doorFp({ ...DOOR, position: 1.201 }))
        differs('width - 0.001', base, doorFp({ ...DOOR, width: 0.899 }))
        differs('the wall\'s leftWidth + 0.001', base, doorFp(DOOR, { ...WALL, leftWidth: 0.301 }))
        differs('the wall\'s rightWidth + 0.001', base, doorFp(DOOR, { ...WALL, rightWidth: 0.001 }))
        const poly = (y: number): JsonObject => ({ id: 'p', kind: 'polyline', points: [[0, 0], [1, y]] })
        differs('a point moved 0.001', fpOf('shape', poly(1)), fpOf('shape', poly(1.001)))
        c.count(1)
      }
    }
  ]
}
