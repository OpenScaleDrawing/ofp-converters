// What the import writes for the OFP kinds SimpleDraw has no element for: a
// separator as a dashed hairline, a room as a text with its name, a floor opening
// as a closed chain of plain lines. Expected values are worked out here from the
// mapping, never read from the converter; ids are hashed here as the mapping says.

import crypto from 'node:crypto'
import { check, fail, type Case } from '../lib/case.ts'
import { exporting } from '../lib/convert.ts'
import { stripped } from './import-repairs.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { readsOf, residueNamesOf } from '../../src/simpledraw/import/rebuild.ts'
import { repairOfp } from '../../src/simpledraw/import/repair.ts'
import { fingerprint } from '../../src/simpledraw/fingerprint.ts'
import { wallJoins } from '../../src/simpledraw/sections/joins.ts'
import { itemContext } from '../../src/simpledraw/sections/items.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`

// A file with SimpleDraw's own canvas view centred on (0, 0), so nothing is moved.
const ofpFile = (extra: JsonObject): JsonObject => ({
  openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }], defaultView: 'simpledraw.canvas', ...extra
})

function imported (doc: JsonObject, what: string): { file: JsonObject, byId: Map<string, JsonObject>, lines: Map<string, string[]> } {
  const r = importOfp(doc)
  if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
  const byId = new Map<string, JsonObject>()
  for (const arr of Object.values(r.simpledraw.data as JsonObject)) for (const el of Array.isArray(arr) ? arr : []) if (isJsonObject(el)) byId.set(el.id as string, el)
  const lines = new Map<string, string[]>()
  for (const l of r.notes.lines) lines.set(l.key, [...(lines.get(l.key) ?? []), l.id ?? `${l.list}[${l.index}]`])
  return { file: r.simpledraw, byId, lines }
}

// The report's three sections, each line as written.
function sections (doc: JsonObject | Uint8Array, what: string): string[] {
  const r = importOfp(doc)
  if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
  return r.report.sections.flatMap(x => [x.title, ...x.lines.map(l => `${l.text}${(l.ids ?? []).map(id => ` ${id}`).join('')}`)])
}

// An element's core: the element without its extensions.
function core (el: JsonObject): JsonObject {
  const c = { ...el }
  delete c.extensions
  return c
}

function same (what: string, got: unknown, want: unknown): void {
  check(jsonEqual(got as never, want as never), `${what}: got ${show(got)}, expected ${show(want)}`)
}

export default function suite (): Case[] {
  return [
    {
      id: 'import-kinds/separators',
      run (c) {
        const r = imported(ofpFile({ separators: [{ id: 's1', start: [0, 0], end: [2, 0] }] }), 'a separator')
        const [a, b] = [hash('p', 's1:end'), hash('p', 's1:start')].sort()
        const start = hash('p', 's1:start')
        const end = hash('p', 's1:end')
        same('the separator', r.byId.get(hash('l', 's1')), { id: hash('l', 's1'), type: 'line', start, end, draft: false, lineType: 'line', strokeStyle: 'dashed', displayLayer: 'back' })
        same('its ends', [r.byId.get(a), r.byId.get(b)].map(p => p && [p.x, p.y]).sort(), [[0, 0], [2, 0]])
        same('its line', r.lines.get('separator'), ['s1'])
        // Two separators joined end to start share the point named by the smaller end.
        const j = imported(ofpFile({
          separators: [
            { id: 's1', start: [0, 0], end: [2, 0], connections: [{ at: 'end', to: 's2', toEnd: 'start' }] },
            { id: 's2', start: [2, 0], end: [2, 2], connections: [{ at: 'start', to: 's1', toEnd: 'end' }] }
          ]
        }), 'two joined separators')
        const shared = hash('p', 's1:end')
        check(j.byId.get(hash('l', 's1'))?.end === shared && j.byId.get(hash('l', 's2'))?.start === shared, `joined separators: ${show([...j.byId.values()])}`)
        c.count(2)
      }
    },
    {
      id: 'import-kinds/rooms',
      run (c) {
        const r = imported(ofpFile({
          rooms: [
            { id: 'r1', point: [1, 2], name: 'Kitchen', use: 'kitchen', floorFinish: { material: 'tile' } },
            { id: 'r2', point: [3, 4], use: 'study' },
            { id: 'r3', point: [5, 6] }
          ]
        }), 'three rooms')
        // Drawn at an em of 0.2 m: 0.2 × (1.6L + 0.5) / (42 / 23.583984375 × 1.6L), for
        // 7 letters and for 5.
        const text = (content: string, fontSize: number, x: number, y: number, id: string): JsonObject => ({ id, type: 'text', x, y, draft: false, content, fontSize, angle: 0, color: '#000000' })
        same('a named room', r.byId.get(hash('t', 'r1')), text('Kitchen', 0.11731828962053571, 1, 2, hash('t', 'r1')))
        same('a room with a use only', r.byId.get(hash('t', 'r2')), text('study', 0.11932373046875001, 3, 4, hash('t', 'r2')))
        check(!r.byId.has(hash('t', 'r3')), 'a room with neither a name nor a use wrote a text')
        same('rooms written as texts', r.lines.get('room-text'), ['r1', 'r2'])
        same('room uses', r.lines.get('room-use'), ['r1', 'r2'])
        same('room finishes', r.lines.get('room-finish'), ['r1'])
        same('rooms not written', r.lines.get('room-unnamed'), ['r3'])
        c.count(3)
      }
    },
    {
      id: 'import-kinds/floor-openings',
      run (c) {
        const ring = [[1, 1], [2, 1], [2, 2], [1, 2]]
        const r = imported(ofpFile({ floorOpenings: [{ id: 'fo1', polygon: { outer: ring }, stair: 'st' }], stairs: [{ id: 'st', start: [5, 5], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }] }] }), 'a floor opening')
        const points = ring.map((_, k) => hash('p', `fo1:p${k + 1}`))
        ring.forEach((at, k) => same(`point ${k + 1}`, r.byId.get(points[k]), { id: points[k], type: 'point', x: at[0], y: at[1], draft: false }))
        ring.forEach((_, k) => {
          const id = hash('l', `fo1:${k + 1}`)
          same(`line ${k + 1}`, r.byId.get(id), { id, type: 'line', start: points[k], end: points[(k + 1) % 4], draft: false, lineType: 'line', displayLayer: 'back' })
        })
        same('outlines', r.lines.get('floor-opening-outline'), ['fo1'])
        same('staircase links', r.lines.get('floor-opening-stair'), ['fo1'])
        // Line 1 keeps an OFP id that has SimpleDraw's form.
        const own = imported(ofpFile({ floorOpenings: [{ id: 'l-FloorOpen1', polygon: { outer: ring } }] }), 'a floor opening with a SimpleDraw id')
        check(own.byId.get('l-FloorOpen1')?.type === 'line' && own.byId.has(hash('l', 'l-FloorOpen1:2')), `line 1 of l-FloorOpen1: ${show([...own.byId.keys()])}`)
        c.count(2)
      }
    },
    {
      // An item of a type SimpleDraw has none for: an unfilled rectangle (an ellipse
      // for a plant) of its footprint, with a text 0.1 m tall naming it, attached at
      // its centre, turned as OFP's clockwise degrees turn into SimpleDraw's
      // anticlockwise radians. The name is the item's own, else its type as the file wrote it,
      // before any repair.
      id: 'import-kinds/labelled-outlines',
      run (c) {
        const r = imported(ofpFile({
          items: [
            { id: 'rug-1', type: 'rug', position: [1, 2], width: 2, depth: 1.5, rotation: 90 },
            { id: 'tree-1', type: 'tree', position: [-3, 4], width: 1, depth: 1, name: 'Oak' },
            { id: 'bag-1', type: 'beanBag', position: [5, 5], width: 0.8, depth: 0.8 }
          ]
        }), 'three items with no SimpleDraw type')
        const outline = (id: string, itemType: string, x: number, y: number, angle: number, width: number, length: number): JsonObject =>
          ({ id, type: 'item', itemType, x, y, angle, draft: false, width, length, itemAttributes: { lineWidth: 0.01, strokeColor: '#000000', fillOpacity: 0 } })
        const label = (id: string, target: string, content: string, x: number, y: number): JsonObject =>
          ({ id, type: 'text', x, y, draft: false, content, fontSize: 0.1, angle: 0, color: '#000000', attachment: { target, kind: 'centerOffset', params: { x: 0, y: 0 }, deps: [target] } })
        same('the rug', r.byId.get(hash('i', 'rug-1')), outline(hash('i', 'rug-1'), 'oblong', 1, 2, -Math.PI / 2, 2, 1.5))
        same('its label', r.byId.get(hash('t', 'rug-1.label')), label(hash('t', 'rug-1.label'), hash('i', 'rug-1'), 'rug', 1, 2))
        same('the tree', r.byId.get(hash('i', 'tree-1'))?.itemType, 'ellipse')
        same('its label', r.byId.get(hash('t', 'tree-1.label'))?.content, 'Oak')
        same('an unknown type\'s label', r.byId.get(hash('t', 'bag-1.label'))?.content, 'beanBag')
        same('items drawn as outlines', r.lines.get('item-no-type'), ['rug-1', 'tree-1', 'bag-1'])
        c.count(3)
      }
    },
    {
      // Unknown values, read as OFP's table says: a door with an operation OFP does
      // not define is drawn with its leaf closed (a hinged door, percentOpen 0, M§20.1);
      // an opening of an unknown kind is a doorway, its leaf properties ignored, so it
      // is kept, not dropped for having them.
      id: 'import-kinds/unknown-values',
      run (c) {
        const doc = ofpFile({
          walls: [{ id: 'w-1', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          openings: [
            { id: 'o-op', wall: 'w-1', kind: 'door', position: 1, width: 0.8, operation: 'telescopic', openAngle: 45 },
            { id: 'o-kind', wall: 'w-1', kind: 'hatch', position: 3, width: 0.8, operation: 'swing', leaves: 2, hingeEnd: 'end' }
          ]
        })
        const r = importOfp(doc)
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const items = ((r.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
        const byId = (id: string): JsonObject | undefined => items.find(x => x.id === hash('li', id))
        const op = byId('o-op')
        same('the door with an unknown operation', op && { doorKind: (op.itemAttributes as JsonObject).doorKind ?? 'hinged', percentOpen: (op.itemAttributes as JsonObject).percentOpen }, { doorKind: 'hinged', percentOpen: 0 })
        const kind = byId('o-kind')
        same('the opening of an unknown kind', kind && { doorKind: (kind.itemAttributes as JsonObject).doorKind, leaves: (kind.itemAttributes as JsonObject).leaves ?? null }, { doorKind: 'opening', leaves: null })
        same('nothing dropped', r.notes.droppedElements, [])
        c.count(2)
      }
    },
    {
      // Repairs that keep the element: an optional property of the wrong type read as
      // absent; an invalid connection dropped on its own; a hosted item whose wall is
      // missing placed at its derived position, turned by its derived rotation. And a
      // separator joined to a wall's end keeps its own point.
      id: 'import-kinds/repairs-keep-the-element',
      run (c) {
        const doc = ofpFile({
          walls: [
            { id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, name: 5 },
            { id: 'w-2', start: [0, 2], end: [4, 2], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'middle', to: 'w-1' }] }
          ],
          separators: [{ id: 's-1', start: [4, 0], end: [4, 2], connections: [{ at: 'start', to: 'w-1', toEnd: 'end' }] }],
          items: [{ id: 'rad-1', type: 'bed', width: 1, depth: 2, host: { wall: 'w-gone', position: 1, face: 'left' }, derived: { position: [2, 5], rotation: 90 } }]
        })
        const r = importOfp(doc)
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const keys = r.notes.repairs.map(x => `${x.key} ${x.refs.map(y => y.id).join(',')}${x.detail !== undefined ? ` (${x.detail})` : ''}`)
        check(keys.includes('property-wrong-type w-1') && keys.includes('invalid-part w-2 (connection)') && keys.includes('hosted-item-placed rad-1'), `the repairs: ${show(keys)}`)
        same('nothing dropped', r.notes.droppedElements, [])
        const lines = ((r.simpledraw.data as JsonObject).lines ?? []) as JsonObject[]
        check(lines.some(l => l.id === hash('l', 'w-1')) && lines.some(l => l.id === hash('l', 'w-2')), `the walls: ${show(lines)}`)
        const sep = lines.find(l => l.id === hash('l', 's-1'))
        const w1 = lines.find(l => l.id === hash('l', 'w-1'))
        check(sep !== undefined && w1 !== undefined && sep.start === hash('p', 's-1:start') && w1.end === hash('p', 'w-1:end'), `the separator's start and the wall's end: ${show([sep, w1])}`)
        const items = ((r.simpledraw.data as JsonObject).items ?? []) as JsonObject[]
        const bed = items.find(x => x.id === hash('i', 'rad-1'))
        same('the hosted bed', bed && [bed.x, bed.y, bed.angle], [2, 5, -Math.PI / 2])
        c.count(4)
      }
    },
    {
      // The repairs' two tolerances, each just inside and just outside: a wall whose
      // ends are within 1e-6 m is of no length and dropped; an opening's head more
      // than 1e-9 m above the wall's top is lowered to it.
      id: 'import-kinds/repair-tolerances',
      run (c) {
        const repairsOf = (doc: JsonObject): string[] => {
          const r = importOfp(doc)
          if (!r.ok) fail(`the import failed: ${r.reason}`)
          return r.notes.repairs.map(x => `${x.key} ${x.refs.map(y => y.id).join(',')}`)
        }
        const wall = (id: string, len: number): JsonObject => ({ id, start: [0, 0], end: [len, 0], leftWidth: 0.1, rightWidth: 0.1 })
        same('ends 1e-6 m apart', repairsOf(ofpFile({ walls: [wall('w-a', 1e-6)] })), ['zero-length w-a'])
        same('ends 1.1e-6 m apart', repairsOf(ofpFile({ walls: [wall('w-a', 1.1e-6)] })), [])
        const win = (height: number): JsonObject => ofpFile({ walls: [wall('w-1', 4)], openings: [{ id: 'o-1', wall: 'w-1', kind: 'window', position: 1, width: 1, sillHeight: 1, height }] })
        same('a head 5e-10 m above the top', repairsOf(win(1.4 + 5e-10)), [])
        same('a head 2e-9 m above the top', repairsOf(win(1.4 + 2e-9)), ['head-lowered o-1'])
        same('a sill at the top', repairsOf(ofpFile({ walls: [wall('w-1', 4)], openings: [{ id: 'o-1', wall: 'w-1', kind: 'window', position: 1, width: 1, sillHeight: 2.4, height: 0.5 }] })), ['head-dropped o-1'])
        c.count(5)
      }
    },
    {
      // A head lowered where the top less the sill has more than four decimals: the
      // height is cut to 0.0001 m below that difference, never rounded up past the
      // top, and the import ends. Each expected height is the difference worked out
      // by hand, its fifth decimal and beyond dropped.
      id: 'import-kinds/heads-off-grid',
      run (c) {
        const lowered = (doc: JsonObject): Json | undefined => {
          const d = structuredClone(doc)
          const r = repairOfp(d, doc)
          check(r.found.some(f => f.key === 'head-lowered'), `no head lowered: ${show(r.found)}`)
          return ((d.openings as JsonObject[])[0]).height
        }
        const wall = (extra: JsonObject = {}): JsonObject => ({ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, ...extra })
        const opening = (extra: JsonObject): JsonObject => ({ id: 'o-1', wall: 'w-1', position: 1, width: 0.8, ...extra })
        // 2.4 - 0.33333 = 2.06667
        same('a sill of 0.33333 m', lowered(ofpFile({ walls: [wall()], openings: [opening({ kind: 'window', sillHeight: 0.33333, height: 2.5 })] })), 2.0666)
        // 2.44447 - 0 = 2.44447
        same('a wall 2.44447 m tall', lowered(ofpFile({ walls: [wall({ height: 2.44447 })], openings: [opening({ kind: 'door', height: 3 })] })), 2.4444)
        // 2.40006 - 0.3 = 2.10006
        same('a wall 2.40006 m tall', lowered(ofpFile({ walls: [wall({ height: 2.40006 })], openings: [opening({ kind: 'window', sillHeight: 0.3, height: 2.5 })] })), 2.1)
        // 8 ft 0 1/8 in = 96.125 x 0.0254 = 2.441575
        same('a wall 8 ft 0 1/8 in tall', lowered(ofpFile({ walls: [wall({ height: 2.441575 })], openings: [opening({ kind: 'door', height: 2.5 })] })), 2.4415)
        // A level 2.70006 m tall, the wall naming it with no height of its own.
        same('a level 2.70006 m tall', lowered(ofpFile({ levels: [{ id: 'g', elevation: 0, height: 2.70006 }], walls: [wall({ level: 'g' })], openings: [opening({ kind: 'door', height: 2.9 })] })), 2.7)
        // A difference already on the grid is not lowered a further step.
        same('a sill of 0.3 m on a 2.4 m wall', lowered(ofpFile({ walls: [wall()], openings: [opening({ kind: 'window', sillHeight: 0.3, height: 2.5 })] })), 2.1)
        // A sill less than 0.0001 m below the top leaves no height: dropped. One
        // 0.0001 m below keeps that much.
        const near = (sill: number): JsonObject => ofpFile({ walls: [wall()], openings: [opening({ kind: 'window', sillHeight: sill, height: 1 })] })
        same('a sill 0.00009 m below the top', repairOfp(structuredClone(near(2.39991)), near(2.39991)).found.map(f => f.key), ['head-dropped'])
        same('a sill 0.0001 m below the top', lowered(near(2.3999)), 0.0001)
        const dropped = importOfp(near(2.39991))
        same('the dropped line', dropped.report.sections.find(x => x.title === 'Repaired')?.lines.map(l => l.text), ['1 opening whose sill is at or within 0.1 mm of its wall\'s top, dropped'])
        for (const h of [2.44447, 2.40006, 2.441575]) {
          const r = importOfp(ofpFile({ walls: [wall({ height: h })], openings: [opening({ kind: 'door', height: 3 })] }))
          check(r.ok, `a wall ${h} m tall: the import failed: ${r.ok ? '' : r.reason}`)
        }
        // A top of 1e12 m, where a step of 0.0001 m is lost in the rounding, cannot be
        // lowered to: refused as a value the converter cannot carry, not as a
        // converter bug. A door, with no sill, on the same wall needs no lowering.
        const tall = importOfp(ofpFile({ walls: [wall({ height: 1e12 })], openings: [opening({ kind: 'window', sillHeight: 0.0127, height: 1e12 })] }))
        check(!tall.ok && tall.reportText.includes('The file holds a value the converter cannot carry (wall w-1\'s top, too high to lower an opening\'s head to); no SimpleDraw file was written'), `a wall 1e12 m tall: ${tall.reportText}`)
        check(importOfp(ofpFile({ walls: [wall({ height: 1e12 })], openings: [opening({ kind: 'door', height: 3 })] })).ok, 'a door on a wall 1e12 m tall was refused')
        c.count(14)
      }
    },
    {
      // An id with no character OFP allows is renamed as OFP says, each character
      // becoming `_`, never dropped. Where renames clash, the later element is the
      // duplicate and references resolve to the first.
      id: 'import-kinds/ids-no-allowed-character',
      run (c) {
        const wall = (id: string, y: number): JsonObject => ({ id, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1 })
        const r = importOfp(ofpFile({
          walls: [wall('北壁', 0), wall('東壁', 2), wall('стена', 4)],
          openings: [{ id: '玄関', wall: '北壁', kind: 'door', position: 1, width: 0.8 }]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        same('nothing dropped', r.notes.droppedElements, [])
        const named = (key: string): string[] => r.notes.repairs.filter(x => x.key === key).flatMap(x => x.refs.map(y => y.id ?? ''))
        same('renamed', named('id-characters'), ['北壁', '東壁', 'стена', '玄関'])
        // 北壁 and 東壁 both become __, and 玄関 too.
        same('given a new id', named('duplicate-id'), ['東壁', '玄関'])
        const data = r.simpledraw.data as JsonObject
        same('walls written', ((data.lines ?? []) as JsonObject[]).filter(l => l.lineType !== 'line').length, 3)
        same('doors written', ((data.lineItems ?? []) as JsonObject[]).length, 1)
        c.count(5)
      }
    },
    {
      // A repair line counts what its noun names: an element found twice for one
      // line is counted and listed once; a line about references counts each. A
      // staircase arriving at a level that does not exist has no stated rise, or
      // rises by its own `rise`; it is not on the first level. A label naming a level
      // that does not exist is on none, as OFP reads one with no level.
      id: 'import-kinds/repairs-counted-once',
      run (c) {
        const segments = [{ type: 'flight', risers: 10, length: 2.5 }]
        const r = importOfp(ofpFile({
          walls: [
            { id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, material: { material: 5 }, leftFinish: { color: 7 } },
            { id: 'w-2', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'o-1' }, { at: 'end', to: 'o-1' }] },
            // Two connections to walls that do not exist: two references. A derived
            // list of levels naming none the file has is a stale hint, read as
            // absent with no line and no problem.
            { id: 'w-3', start: [0, 6], end: [4, 6], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'gone' }, { at: 'end', to: 'gone-too' }], derived: { levels: ['nowhere'] } }
          ],
          openings: [{ id: 'o-1', wall: 'w-1', kind: 'door', position: 1, width: 0.8 }],
          labels: [{ id: 'l-1', text: 'Hall', size: 0.2, position: [1, 1], level: 'nowhere' }],
          stairs: [
            { id: 's-1', from: 'nowhere', to: 'nowhere', start: [0, 5], direction: 0, width: 1, segments },
            { id: 's-2', to: 'nowhere', rise: 2.6, start: [3, 5], direction: 0, width: 1, segments },
            { id: 's-3', rise: 2.6, start: [6, 5], direction: 0, width: 1, segments, treadFinish: { color: 8 }, from: { stair: 7 } }
          ]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const block = r.report.sections.find(x => x.title === 'Repaired')?.lines.map(l => `${l.text}: ${(l.ids ?? []).join(' ')}`) ?? []
        for (const want of [
          '1 wall with an invalid finish, the finish dropped: w-1',
          '2 references to an element of the wrong type, treated as missing: w-2 w-2',
          '1 element names a level that does not exist, read as on the first level: s-1',
          '1 element names a level that does not exist, read as on no level: l-1',
          '1 staircase arriving at a level that does not exist, read as having no stated rise: s-1',
          '1 staircase arriving at a level that does not exist, read as rising by its own rise: s-2',
          // One element with two invalid parts: a line for each part.
          '1 staircase with an invalid finish, the finish dropped: s-3',
          '1 staircase with an invalid start, the start dropped: s-3',
          '2 references to an element that does not exist, read as absent: w-3 w-3'
        ]) check(block.includes(want), `no line ${show(want)} in ${show(block)}`)
        same('problems', r.notes.problems, [])
        c.count(10)
      }
    },
    {
      // Another tool's extension that is not an object is read as absent, a repair
      // of the file, not a problem the converter should have repaired.
      id: 'import-kinds/extension-not-an-object',
      run (c) {
        const r = importOfp(ofpFile({ walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }], extensions: { other: 5, kept: { a: 1 } } }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        same('problems', r.notes.problems, [])
        same('repaired', r.report.sections.find(x => x.title === 'Repaired')?.lines.map(l => l.text), ['The file\'s extensions.other is not a value OFP 0.0.1 allows there; read as absent'])
        same('lost', r.report.sections.find(x => x.title === 'Lost')?.lines.map(l => l.text), ['The file\'s extensions from other tools (kept)'])
        // A namespace with a dot is quoted, so it is not read as two keys.
        const dotted = importOfp(ofpFile({ walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }], extensions: { 'x.y': 5 } }))
        same('a dotted namespace', dotted.report.sections.find(x => x.title === 'Repaired')?.lines.map(l => l.text), ['The file\'s extensions["x.y"] is not a value OFP 0.0.1 allows there; read as absent'])
        c.count(4)
      }
    },
    {
      // A file nesting values more deeply than the converter reads is refused in its
      // own words, never by running out of stack. The version, metadata and `x` take
      // three levels; each bracket one more.
      id: 'import-kinds/nested-too-deeply',
      run (c) {
        const nested = (brackets: number): string => `{"openfloorplan":"0.0.1","metadata":{"x":${'['.repeat(brackets)}${']'.repeat(brackets)}}}`
        same('256 deep', importOfp(nested(254)).ok, true)
        for (const n of [255, 100000]) {
          const r = importOfp(nested(n))
          check(!r.ok, `${n + 2} deep was imported`)
          same(`${n + 2} deep`, r.report.sections.map(x => [x.title, x.lines.map(l => l.text)]), [['Refused', ['The file holds a value the converter cannot carry (values nested more than 256 deep); no SimpleDraw file was written']]])
        }
        // The same, handed over as an object rather than text.
        let deep: Json = []
        for (let k = 1; k < 100000; k++) deep = [deep]
        const asObject = importOfp({ openfloorplan: '0.0.1', metadata: { x: deep } })
        same('100002 deep, as an object', asObject.report.sections.map(x => [x.title, x.lines.map(l => l.text)]), [['Refused', ['The file holds a value the converter cannot carry (values nested more than 256 deep); no SimpleDraw file was written']]])
        c.count(4)
      }
    },
    {
      // Outlines that repeat their first point at the end: the repeat dropped each
      // time it is repeated, so a triangle written with four points, an outline
      // closed twice, and an outline and its hole both closed are each kept. The
      // line names the elements repaired.
      id: 'import-kinds/rings-closed',
      run (c) {
        const square = [[0, 0], [4, 0], [4, 4], [0, 4]]
        const r = importOfp(ofpFile({
          areas: [
            { id: 'a-open', polygon: { outer: square } },
            { id: 'a-twice', polygon: { outer: [[0, 0], [2, 0], [2, 2], [0, 0], [0, 0]] } },
            { id: 'a-triangle', polygon: { outer: [[0, 0], [2, 0], [2, 2], [0, 0]] } },
            { id: 'a-hole', polygon: { outer: [...square, [0, 0]], holes: [[[1, 1], [2, 1], [2, 2], [1, 1]]] } }
          ]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        same('nothing dropped', r.notes.droppedElements, [])
        const line = r.report.sections.find(x => x.title === 'Repaired')?.lines.find(l => l.text.includes('repeat their first point'))
        same('the line', line && [line.text, line.ids], ['3 outlines that repeat their first point at the end, the repeated point dropped', ['a-twice', 'a-triangle', 'a-hole']])
        c.count(2)
      }
    },
    {
      // An item SimpleDraw wrote whose type another tool changed: the type wins over
      // the catalogue id, and the item is listed as changed. A type the catalogue
      // id's SimpleDraw type is drawn from (a bed made a double bed) agrees with it.
      id: 'import-kinds/item-retyped',
      run (c) {
        const doc = exporting(c.readJson('test/fixtures/simpledraw/forward/overlap-1mm.json') as Json, 'a coffee table').ofp as JsonObject
        const item = (doc.items as JsonObject[])[0]
        same('as exported', [item.type, item.vendor, item.catalogId], ['coffeeTable', 'simpledraw', 'coffeeTable'])
        const run = (type: string, catalogId: string): [Json | undefined, string[]] => {
          const d = structuredClone(doc)
          Object.assign((d.items as JsonObject[])[0], { type, catalogId })
          const r = importOfp(d)
          if (!r.ok) fail(`${type}: the import failed: ${r.reason}`)
          const it = ((r.simpledraw.data as JsonObject).items as JsonObject[]).find(x => x.id === item.id)
          return [it?.itemType, r.notes.changed]
        }
        same('unchanged', run('coffeeTable', 'coffeeTable'), ['coffeeTable', []])
        same('made a bed', run('bed', 'coffeeTable'), ['bed', [item.id]])
        same('made a double bed from a bed', run('doubleBed', 'bed'), ['bed', []])
        same('made a double bed from a coffee table', run('doubleBed', 'coffeeTable'), ['bed', [item.id]])
        // A type SimpleDraw has none for: drawn as a labelled outline, like any other
        // tool's item of that type, not held back as SimpleDraw's own.
        same('made other', run('other', 'coffeeTable'), ['oblong', [item.id]])
        // An item of a SimpleDraw type OFP has none for, written as `other`, that
        // another tool made a bed, with no residue: the type wins, and it is listed.
        const symbol = importOfp(ofpFile({ items: [{ id: 'i-1', type: 'bed', vendor: 'simpledraw', catalogId: 'electricalSocket', position: [1, 1], width: 1, depth: 2 }] }))
        if (!symbol.ok) fail(`the retyped symbol: the import failed: ${symbol.reason}`)
        same('a SimpleDraw-only type made a bed', [((symbol.simpledraw.data as JsonObject).items as JsonObject[]).map(x => x.itemType), symbol.notes.changed], [['bed'], ['i-1']])
        c.count(7)
      }
    },
    {
      // An id with a space is renamed, and every kind of reference to it follows the
      // rename: an item hosted on a wall, a label attached to an item, a dimension of
      // a wall and a floor opening's staircase each still find their element, so the
      // rename is the only repair.
      id: 'import-kinds/renamed-references',
      run (c) {
        const r = importOfp(ofpFile({
          walls: [{ id: 'w 1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          stairs: [{ id: 's 1', rise: 2.6, start: [6, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 10, length: 2.5 }] }],
          floorOpenings: [{ id: 'f-1', stair: 's 1', polygon: { outer: [[5, 0], [7, 0], [7, 3], [5, 3]] } }],
          items: [
            { id: 'i 1', type: 'bed', position: [2, 5], width: 1, depth: 2 },
            { id: 'i-2', type: 'wardrobe', width: 1, depth: 0.6, host: { wall: 'w 1', position: 2, face: 'left' } }
          ],
          labels: [{ id: 'la-1', text: 'Bed', size: 0.3, attachment: { element: 'i 1' } }],
          dimensions: [{ id: 'd-1', of: { element: 'w 1' } }]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        same('the repairs', r.notes.repairs.map(x => `${x.key} ${x.refs.map(y => y.id).join(',')}`), ['id-characters w 1', 'id-characters s 1', 'id-characters i 1'])
        same('nothing dropped', r.notes.droppedElements, [])
        c.count(2)
      }
    },
    {
      // The defaults a head is judged by: a window's sill 0.9 m; a gate's height the
      // lower of 2 m and its wall's top. And an empty layer tag is ignored.
      id: 'import-kinds/repair-defaults',
      run (c) {
        const wall = (height: number): JsonObject => ({ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, height })
        const repaired = (doc: JsonObject): [string[], Json | undefined] => {
          const d = structuredClone(doc)
          const r = repairOfp(d, doc)
          return [r.found.map(f => f.key), ((d.openings ?? []) as JsonObject[])[0]?.height]
        }
        // 0.9 + 1.6 = 2.5, above 2.4: lowered to 2.4 - 0.9 = 1.5.
        same('a window with no sill', repaired(ofpFile({ walls: [wall(2.4)], openings: [{ id: 'o-1', wall: 'w-1', kind: 'window', position: 1, width: 1, height: 1.6 }] })), [['head-lowered'], 1.5])
        // min(2, 1.5) = 1.5: at the top, not above it.
        same('a gate with no height', repaired(ofpFile({ walls: [wall(1.5)], openings: [{ id: 'o-1', wall: 'w-1', kind: 'gate', position: 1, width: 1 }] })), [[], undefined])
        same('an empty layer tag', repaired(ofpFile({ walls: [{ ...wall(2.4), tags: ['layer:', 'kept'] }] }))[0], ['tag-unknown-value'])
        c.count(3)
      }
    },
    {
      // The file-level repairs leave nothing for OFP's checks to find: a display unit
      // and metadata of the wrong type are read as absent. And what OFP's checks
      // would find after the repairs is reported, as the converter's own fault.
      id: 'import-kinds/file-level-repairs',
      run (c) {
        const wall = { id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }
        const wrong: [string, JsonObject][] = [['displayUnits', { displayUnits: 'furlongs' }], ['metadata', { metadata: 5 }], ['extensions', { extensions: [1] }]]
        for (const [what, extra] of wrong) {
          const r = importOfp(ofpFile({ walls: [wall], ...extra }))
          if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
          same(`${what}: problems`, r.notes.problems, [])
        }
        const broken = importOfp(ofpFile({ walls: [wall] }), { repairs: { extraPass: d => { (d.walls as JsonObject[])[0].start = 'nowhere'; return false } } })
        if (!broken.ok) fail(`the import failed: ${broken.reason}`)
        check(broken.notes.problems.length > 0 && broken.reportText.includes('The converter found a problem it should have repaired'), `what the checks found was not reported:\n${broken.reportText}`)
        c.count(4)
      }
    },
    {
      // A later opening with an id already used has no residue that applies, so its
      // head is lowered like any other tool's; and a wall it names resolves to the
      // first wall with that id, never to a later one standing in for it.
      id: 'import-kinds/later-duplicate-head',
      run (c) {
        const sd = c.readJson('test/fixtures/simpledraw/forward/window-head-2-6.json') as Json
        const doc = exporting(sd, 'a window above its wall').ofp as JsonObject
        const openings = doc.openings as JsonObject[]
        openings.push(structuredClone(openings[0]))
        const r = importOfp(doc)
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const lowered = r.notes.repairs.filter(x => x.key === 'head-lowered').flatMap(x => x.refs.map(y => `${y.list}[${y.index}]`))
        same('the copy lowered', lowered, ['openings[1]'])
        const fallen = importOfp(ofpFile({
          walls: [
            { id: 'w-1', start: [0, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 },
            { id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, height: 1 }
          ],
          openings: [{ id: 'o-1', wall: 'w-1', kind: 'door', position: 1, width: 0.8 }]
        }))
        if (!fallen.ok) fail(`the import failed: ${fallen.reason}`)
        same('the repairs when the first wall is dropped', fallen.notes.repairs.map(x => x.key).sort(), ['duplicate-id', 'opening-no-wall', 'zero-length'])
        c.count(2)
      }
    },
    {
      // Repairs that do not settle are the converter's own fault: the file is
      // refused, in the converter's words, never repaired for ever.
      id: 'import-kinds/repairs-unsettled',
      run (c) {
        const doc = ofpFile({
          walls: [{ id: 'w-1', start: [0, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          openings: [{ id: 'o-1', wall: 'w-1', kind: 'door', position: 0, width: 0.8 }]
        })
        // Dropping the wall of no length takes one pass, its opening a second, and a
        // third finds nothing left to repair.
        const refused = (r: ReturnType<typeof importOfp>): string => {
          check(!r.ok, 'the import was not refused')
          return r.report.sections.find(x => x.title === 'Refused')?.lines.map(l => l.text).join(' | ') ?? ''
        }
        same('three passes allowed', importOfp(doc, { repairs: { passLimit: 3 } }).ok, true)
        same('two passes allowed', refused(importOfp(doc, { repairs: { passLimit: 2 } })),
          'The converter could not finish repairing the file (its repairs were still finding something after 2 passes); no SimpleDraw file was written')
        same('a pass that changes nothing', refused(importOfp(doc, { repairs: { extraPass: () => true } })),
          'The converter could not finish repairing the file (a pass of its repairs found the same thing to repair again); no SimpleDraw file was written')
        // A cascade far longer than three passes is a file, not a bug: 40 labels, each
        // attached to the one before and the first to an element that does not exist,
        // drop one a pass, and the file imports.
        const chain = ofpFile({ labels: Array.from({ length: 40 }, (_, i) => ({ id: `la-${i}`, text: 'x', size: 0.3, attachment: { element: i === 0 ? 'gone' : `la-${i - 1}` } })) })
        const cascade = importOfp(chain)
        same('a chain of 40 labels', cascade.ok ? cascade.notes.droppedElements.length : cascade.reportText, 40)
        c.count(4)
      }
    },
    {
      // What another tool's element loses that its rebuild does not show: each a
      // line of the report. A value written at OFP's default loses nothing; heights
      // are compared at OFP's precision, 0.0001 m.
      id: 'import-kinds/losses',
      run (c) {
        const wall = (id: string, y: number, extra: JsonObject = {}): JsonObject => ({ id, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1, ...extra })
        const r = imported(ofpFile({
          walls: [
            wall('w-tall', 0, { height: 3 }), wall('w-near', 1, { height: 2.40004 }), wall('w-off', 2, { height: 2.40006 }),
            wall('w-mat', 3, { material: { material: 'brick' } }), wall('w-open', 4, { construction: 'open' }),
            wall('w-solid', 5, { construction: 'solid', confidence: 0, inheritTags: true }),
            wall('w-misc', 6, { tags: ['ext'], confidence: 0.5, extensions: { othertool: { a: 1 } } })
          ],
          openings: [
            { id: 'o-sill', wall: 'w-tall', kind: 'door', position: 1, width: 0.8, sillHeight: 0.1 },
            { id: 'o-mat', wall: 'w-near', kind: 'door', position: 1, width: 0.8, finish: { material: 'wood' }, inheritTags: false },
            { id: 'o-open', wall: 'w-off', kind: 'window', position: 1, width: 0.8, operation: 'sideHung' },
            { id: 'o-fixed', wall: 'w-mat', kind: 'window', position: 1, width: 0.8, operation: 'fixed' },
            { id: 'o-leaf', wall: 'w-solid', kind: 'door', position: 1, width: 0.8, leafConstruction: 'open' }
          ],
          items: [
            { id: 'bed-m', type: 'bed', position: [1, -3], width: 1.4, depth: 2, mirror: true },
            { id: 'cab-m', type: 'kitchenCabinet', position: [3, -3], width: 0.6, depth: 0.6, mirror: true },
            { id: 'tab-a', type: 'diningTable', position: [5, -3], width: 1, depth: 1, height: 0.80004 },
            { id: 'tab-b', type: 'diningTable', position: [7, -3], width: 1, depth: 1, height: 0.80006 },
            { id: 'sofa-h', type: 'sofa', position: [9, -3], width: 2, depth: 1, height: 0.8 }
          ]
        }), 'elements that lose something')
        same('wall heights', r.lines.get('wall-height'), ['w-tall', 'w-off'])
        same('wall materials', r.lines.get('wall-material'), ['w-mat'])
        // An open wall nothing hangs on is drawn as a plain line rather than solid.
        same('open walls', r.lines.get('wall-open-line'), ['w-open'])
        check(r.lines.get('wall-open') === undefined, `open walls drawn solid: ${JSON.stringify(r.lines.get('wall-open'))}`)
        same('door sills', r.lines.get('door-sill'), ['o-sill'])
        same('opening materials', r.lines.get('opening-material'), ['o-mat', 'o-leaf'])
        same('windows that open', r.lines.get('window-operation'), ['o-open'])
        same('mirrored items', r.lines.get('item-mirror'), ['bed-m'])
        same('fixed heights', r.lines.get('item-fixed-height'), ['tab-b', 'sofa-h'])
        same('tags', r.lines.get('tags'), ['w-misc'])
        same('confidence', r.lines.get('confidence'), ['w-misc'])
        same('inheritTags', r.lines.get('inherit-tags'), ['o-mat'])
        same('other extensions', r.lines.get('other-extensions'), ['w-misc'])
        c.count(12)
      }
    },
    {
      // A name or style SimpleDraw does not keep: on a separator, a floor opening and
      // an opening, both; on an item, a room and a staircase, its style (their names
      // are kept, a staircase's on its first part only); on a wall, its style beyond
      // its stroke; on a label, beyond its fill. A separator's dash is not listed, as it is drawn dashed whatever its
      // dash and its own line says so. A style that is empty, holds only OFP's
      // default dash, or only properties OFP does not define says nothing.
      id: 'import-kinds/name-and-style',
      run (c) {
        const style = { stroke: '#ff0000', dash: 'dotted' }
        const r = imported(ofpFile({
          walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, name: 'North', style }],
          separators: [{ id: 's-n', start: [0, 3], end: [4, 3], name: 'Edge' }, { id: 's-s', start: [0, 4], end: [4, 4], style }, { id: 's-e', start: [0, 5], end: [4, 5], style: {} }, { id: 's-d', start: [0, 6], end: [4, 6], style: { dash: 'solid', hatch: 'x' } }, { id: 's-w', start: [0, 7], end: [4, 7], style: { width: 0.01 } }],
          openings: [{ id: 'o-n', wall: 'w-1', kind: 'door', position: 1, width: 0.8, name: 'Front' }, { id: 'o-s', wall: 'w-1', kind: 'window', position: 3, width: 0.8, style }],
          floorOpenings: [{ id: 'f-ns', polygon: { outer: [[5, 5], [6, 5], [6, 6], [5, 6]] }, name: 'Void', style }],
          items: [{ id: 'i-ns', type: 'bed', position: [8, 8], width: 1, depth: 2, name: 'Bed', style }],
          stairs: [{ id: 'st-ns', rise: 2.6, start: [10, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers: 5, length: 1.25 }, { type: 'landing', length: 1 }, { type: 'flight', risers: 5, length: 1.25 }], name: 'Main', style }],
          rooms: [{ id: 'r-s', point: [2, 2], name: 'Hall', style: { fill: '#00ff00' } }],
          labels: [{ id: 'la-f', text: 'A', size: 0.3, position: [1, 9], style: { fill: '#0000ff' } }, { id: 'la-s', text: 'B', size: 0.3, position: [2, 9], style: { stroke: '#0000ff' } }]
        }), 'names and styles')
        const dotted = imported(ofpFile({
          walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, style: { stroke: '#ff0000' } }],
          separators: [{ id: 's-dot', start: [0, 3], end: [4, 3], style: { dash: 'dotted' } }]
        }), 'a dotted separator')
        same('names', [...(r.lines.get('element-name') ?? [])].sort(), ['f-ns', 'o-n', 's-n'])
        const stairNames = Object.values(r.file.data as JsonObject).flatMap(a => Array.isArray(a) ? a : []).filter(e => isJsonObject(e) && e.itemType === 'staircase').map(e => (e as JsonObject).name ?? null)
        same('the staircase\'s name on its first part only', stairNames, ['Main', null, null])
        same('styles', [...(r.lines.get('element-style') ?? [])].sort(), ['f-ns', 'i-ns', 'la-s', 'o-s', 'r-s', 's-s', 's-w', 'st-ns', 'w-1'])
        same('a dotted separator, and a wall with a stroke', dotted.lines.get('element-style'), undefined)
        c.count(4)
      }
    },
    {
      // A staircase that starts on another's landing: SimpleDraw has no such link;
      // its export finds one where the parts lie so. The link is lost where the
      // parts as rebuilt would not give it again. SimpleDraw's own export, read
      // back, loses nothing, with its residue or without.
      id: 'import-kinds/stair-from-landing',
      run (c) {
        const flight = (id: string, extra: JsonObject = {}): JsonObject => ({
          id, start: [0, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }], ...extra
        })
        // B starts 5 m away from the landing it names.
        const r = imported(ofpFile({ stairs: [flight('st-a'), flight('st-b', { start: [5, 5], from: { stair: 'st-a', segment: 1 } })] }), 'one staircase on another\'s landing')
        same('the link lost', r.lines.get('stair-from-landing'), ['st-b'])
        // A start the repairs read as absent is a repair, not a lost link.
        const bad = imported(ofpFile({ stairs: [flight('st-b', { from: { stair: 'st-gone', segment: 1 } })] }), 'a start on no staircase')
        same('no link to lose', bad.lines.get('stair-from-landing'), undefined)

        // SimpleDraw's L of two parts: A north, B west from A's top landing.
        const part = (id: string, x: number, y: number, angle: number, width: number, attrs: JsonObject): JsonObject => ({
          id, type: 'item', itemType: 'staircase', x, y, angle, draft: false, width, length: 1.8, itemAttributes: attrs
        })
        const sd = {
          name: 'Stairs', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { items: [part('i-FlStairA01', 0, 0, 0, 1, { height: 1.2, treads: 6 }), part('i-FlStairB01', -0.9, 0.75, Math.PI / 2, 0.2, { height: 1.2, treads: 6, base: 1.2 })] }
        }
        const out = exporting(sd, 'an L of two parts')
        const b = ((out.ofp.stairs ?? []) as JsonObject[]).find(x => x.id === 'i-FlStairB01')
        check(isJsonObject(b?.from), `the export wrote no start for B: ${show(b)}`)
        same('SimpleDraw\'s own file read back', sections(out.bytes, 'read back'), ['Repaired', 'Lost', 'Changed to fit SimpleDraw'])
        const other = imported(stripped(out.ofp as Json) as JsonObject, 'its residue stripped')
        same('the link found again with no residue', other.lines.get('stair-from-landing'), undefined)
        // The same file with B moved 0.2 m north by another tool: its bottom edge
        // now overhangs the landing's far side by 0.15 m, and the link is lost.
        const moved = stripped(out.ofp as Json) as JsonObject
        const mb = (moved.stairs as JsonObject[]).find(x => x.id === 'i-FlStairB01')!
        mb.start = [(mb.start as number[])[0], (mb.start as number[])[1] + 0.2]
        same('the link lost once B moves', imported(moved, 'B moved').lines.get('stair-from-landing'), ['i-FlStairB01'])
        c.count(5)
      }
    },
    {
      // What SimpleDraw draws otherwise than another tool's opening or item says:
      // each is a line of the report. Every case beside one on its threshold.
      id: 'import-kinds/drawn-otherwise',
      run (c) {
        const wall = (id: string, y: number, height = 3): JsonObject => ({ id, start: [0, y], end: [4, y], leftWidth: 0.1, rightWidth: 0.1, height })
        const walls = Array.from({ length: 20 }, (_, i) => wall(`w${i}`, i))
        const at = (id: string, w: number, extra: JsonObject): JsonObject => ({ id, wall: `w${w}`, kind: 'door', position: 2, width: 0.9, ...extra })
        const r = imported(ofpFile({
          walls,
          openings: [
            at('o-tall', 0, { height: 2.6 }), at('o-top', 1, { height: 2.4 }), at('o-low', 2, { height: 0.05 }), at('o-least', 3, { height: 0.1 }),
            at('o-win-low', 4, { kind: 'window', height: 0.05 }),
            at('o-over', 5, { position: 0.2 }), at('o-flush', 6, { position: 0.45 }),
            at('o-arch-door', 7, { shape: 'arched' }), at('o-arch-win', 8, { kind: 'window', shape: 'arched' }),
            at('o-arch-sill', 9, { kind: 'doorway', shape: 'arched', sillHeight: 0.3, height: 1.5 }),
            at('o-arch-full', 10, { kind: 'doorway', shape: 'arched', height: 2.4 }),
            at('o-arch-semi', 11, { kind: 'doorway', shape: 'arched', height: 2.2, archRise: 0.45 }),
            at('o-arch-rise', 12, { kind: 'doorway', shape: 'arched', height: 2.2, archRise: 0.5 }),
            at('o-arch-wide', 13, { kind: 'doorway', shape: 'arched', height: 1, width: 3, archRise: 0.5 }),
            at('o-180', 14, { openAngle: 180 }), at('o-181', 15, { openAngle: 181 }),
            at('o-bifold-1', 16, { operation: 'folding', leaves: 1 }), at('o-bifold-8', 17, { operation: 'folding', leaves: 8 }),
            at('o-gate', 18, { kind: 'gate' }), at('o-double', 19, { operation: 'doubleActing' })
          ],
          items: [
            { id: 'u-up', type: 'kitchenCabinet', position: [1, -3], width: 0.6, depth: 0.6, elevation: 0.5 },
            { id: 'u-low', type: 'kitchenCabinet', position: [2, -3], width: 0.6, depth: 0.6, height: 0.2 },
            { id: 'u-least', type: 'kitchenCabinet', position: [3, -3], width: 0.6, depth: 0.6, height: 0.302 },
            { id: 's-low', type: 'kitchenSink', position: [4, -3], width: 0.8, depth: 0.6, height: 0.3 },
            { id: 's-under', type: 'kitchenSink', position: [4, -4], width: 0.8, depth: 0.6, height: 0.549 },
            { id: 's-least', type: 'kitchenSink', position: [4, -5], width: 0.8, depth: 0.6, height: 0.55 },
            { id: 'hob', type: 'stovetop', position: [5, -3], width: 0.6, depth: 0.5, height: 0.3 },
            { id: 'hood', type: 'extractorHood', position: [7, -3], width: 0.6, depth: 0.5, height: 0.5 }
          ]
        }), 'what SimpleDraw draws otherwise')
        same('heights clamped', r.lines.get('opening-height-clamped'), ['o-tall', 'o-low', 'o-win-low'])
        same('overhanging', r.lines.get('opening-overhang'), ['o-over'])
        same('arches not drawn', r.lines.get('arch-dropped'), ['o-arch-door', 'o-arch-win', 'o-arch-sill', 'o-arch-full'])
        same('arch rises', r.lines.get('arch-rise'), ['o-arch-rise'])
        same('open angles', r.lines.get('open-angle-capped'), ['o-181'])
        same('leaves', r.lines.get('leaves-clamped'), ['o-bifold-1'])
        same('door kinds', r.lines.get('door-kind'), ['o-gate', 'o-double'])
        same('units on the floor', r.lines.get('unit-on-floor'), ['u-up'])
        // Each type has its own least height: a cabinet's top at 0.332 m (a height of
        // 0.302 m), a sink's at 0.58 m (0.55 m).
        same('cabinets raised', r.lines.get('unit-raised'), ['u-low'])
        same('sinks raised', r.lines.get('sink-raised'), ['s-low', 's-under'])
        const raised = sections(ofpFile({ items: [
          { id: 'u-low', type: 'kitchenCabinet', position: [2, -3], width: 0.6, depth: 0.6, height: 0.2 },
          { id: 's-low', type: 'kitchenSink', position: [4, -3], width: 0.8, depth: 0.6, height: 0.3 }
        ] }), 'a raised cabinet and sink').filter(l => l.includes('lower than SimpleDraw draws one'))
        same('the raised lines, the cabinet first', raised, [
          '1 kitchen cabinet lower than SimpleDraw draws one, drawn with its top at 0.332 m u-low',
          '1 kitchen sink lower than SimpleDraw draws one, drawn with its top at 0.58 m s-low'
        ])
        same('heights dropped', r.lines.get('item-height-dropped'), ['hob', 'hood'])
        same('no fixed height for a hob or hood', r.lines.get('item-fixed-height'), undefined)
        // A kitchen unit's elevation is not written as a base SimpleDraw would ignore.
        const unit = [...r.byId.values()].find(el => el.itemType === 'kitchenCabinet' && el.x === 1)
        check(unit !== undefined && !Object.hasOwn(unit.itemAttributes as JsonObject, 'base'), `a unit's base: ${show(unit)}`)
        c.count(13)
      }
    },
    {
      // Worktops: one that is a run of kitchen units is absorbed, losing its
      // material and its own thickness; one that is not is lost; a unit under none
      // is given SimpleDraw's own, worded by whether the file has any worktop.
      id: 'import-kinds/worktops',
      run (c) {
        const units = [0, 0.6].map((x, i) => ({ id: `u${i + 1}`, type: 'kitchenCabinet', position: [x, 0], width: 0.6, depth: 0.6, height: 0.87 }))
        const over = (extra: JsonObject): JsonObject => ({ polygon: { outer: [[-0.3, -0.3], [0.9, -0.3], [0.9, 0.3], [-0.3, 0.3]] }, ...extra })
        const lines = (worktops: JsonObject[] | undefined, what: string): Record<string, string[]> =>
          Object.fromEntries(imported(ofpFile({ items: units, ...(worktops === undefined ? {} : { worktops }) }), what).lines)
        same('a stone worktop', lines([over({ id: 'w-mat', finish: { color: '#123456', material: 'stone' } })], 'a stone worktop'), { 'worktop-absorbed': ['w-mat'] })
        same('a 0.04 m worktop', lines([over({ id: 'w-thick', thickness: 0.04, elevation: 0.91 })], 'a 0.04 m worktop'), { 'worktop-absorbed': ['w-thick'] })
        same('a 0.0301 m worktop', lines([over({ id: 'w-near', thickness: 0.0301, elevation: 0.9001 })], 'a 0.0301 m worktop'), { 'worktop-absorbed': ['w-near'] })
        same('a plain worktop', lines([over({ id: 'w-plain', thickness: 0.03 })], 'a plain worktop'), {})
        same('no worktop in the file', lines(undefined, 'no worktop'), { 'units-no-worktop-in-file': ['u1', 'u2'] })
        same('a worktop elsewhere', lines([{ id: 'w-far', polygon: { outer: [[5, 5], [6, 5], [6, 6], [5, 6]] } }], 'a worktop elsewhere'), { 'worktop-unmatched': ['w-far'], 'units-no-worktop': ['u1', 'u2'] })
        c.count(6)
      }
    },
    {
      // A reference resolves to the first element with the id, its lists taken in
      // OFP's order: a view comes before every element, and a worktop after items.
      // A label attached to an id a bed and a view share names the view, which has
      // no centre, so the label is dropped; one a bed and a worktop share names the
      // bed, and is attached to it.
      id: 'import-kinds/first-id-order',
      run (c) {
        const doc = (extra: JsonObject): JsonObject => ofpFile({
          items: [{ id: 'dup', type: 'bed', position: [1, 1], width: 1, depth: 2 }],
          labels: [{ id: 'lab', text: 'Bed', size: 0.2, attachment: { element: 'dup' } }],
          ...extra
        })
        const canvas = { id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }
        const view = imported(doc({ views: [canvas, { id: 'dup' }] }), 'a view with the bed\'s id')
        same('the label on a view', view.lines.size === 0 && [...view.byId.values()].filter(el => el.type === 'text'), [])
        const worktop = imported(doc({ worktops: [{ id: 'dup', polygon: { outer: [[5, 5], [6, 5], [6, 6], [5, 6]] } }] }), 'a worktop with the bed\'s id')
        const bed = hash('i', 'dup')
        const texts = [...worktop.byId.values()].filter(el => el.type === 'text')
        same('the label on the bed', texts.map(t => [t.x, t.y, (t.attachment as JsonObject | undefined)?.target]), [[1, 1, bed]])
        c.count(2)
      }
    },
    {
      // A long chain of staircases, each starting on the last one's landing, imports
      // in time that grows with its length, not its square: four times as many take
      // well under sixteen times as long (a quadratic walk would take sixteen). Each
      // starts at its host's landing's height, 2.4 m per staircase.
      id: 'import-kinds/long-stair-chain',
      run (c) {
        const chain = (n: number): JsonObject => ofpFile({
          stairs: Array.from({ length: n }, (_, i): JsonObject => ({
            id: `s${i}`, start: [0, 3 * i], direction: 0, width: 1, rise: 2.4,
            segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }],
            ...(i > 0 ? { from: { stair: `s${i - 1}`, segment: 1 } } : {})
          }))
        })
        const timed = (n: number): { ms: number, r: ReturnType<typeof importOfp> } => {
          const t = performance.now()
          const r = importOfp(chain(n))
          return { ms: performance.now() - t, r }
        }
        timed(200)
        const small = timed(750)
        const large = timed(3000)
        if (!large.r.ok) fail(`the long chain did not import: ${large.r.reason}`)
        check(large.ms < 8 * Math.max(small.ms, 50), `750 staircases took ${small.ms.toFixed(0)} ms, 3000 took ${large.ms.toFixed(0)} ms`)
        const last = ((large.r.simpledraw.data as JsonObject).items as JsonObject[]).find(it => it.id === hash('i', 's2999'))
        const base = (last?.itemAttributes as JsonObject | undefined)?.base
        check(typeof base === 'number' && Math.abs(base - 2999 * 2.4) < 1e-6, `the last staircase starts at ${show(base)}, expected ${2999 * 2.4}`)
        c.count(1)
      }
    },
    {
      // A text a label's residue attaches to a staircase part that two staircases'
      // residues name: it goes on the one with the smallest id, reported. Named by
      // one staircase, nothing is reported. The fingerprints do not match (another
      // tool copied the staircase), so only the label's residue applies.
      id: 'import-kinds/label-stair-ambiguous',
      run (c) {
        const st = (id: string, x: number): JsonObject => ({ id, start: [x, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }], extensions: { simpledraw: { fp: '0', ids: ['i-TieStair02'] } } })
        const label = (fp: string): JsonObject => ({ id: 't-TieLabel01', text: 'Up', size: 0.2, position: [0, 1], extensions: { simpledraw: { fp, set: { '/t-TieLabel01/attachment': { target: 'i-TieStair02', kind: 'centerOffset', params: { x: 0, y: 0 }, deps: ['i-TieStair02'] } } } } })
        // The label's fingerprint reads the staircase it is attached to, so it is
        // worked out for each file before the label is added.
        const withLabel = (stairs: JsonObject[]): JsonObject => {
          const doc = ofpFile({ stairs, labels: [label('0')] })
          const reads = readsOf('labels', (doc.labels as JsonObject[])[0], doc, itemContext({}), { target: 'i-TieStair02', namesOf: residueNamesOf })
          ;((doc.labels as JsonObject[])[0].extensions as JsonObject).simpledraw = { ...(((doc.labels as JsonObject[])[0].extensions as JsonObject).simpledraw as JsonObject), fp: fingerprint('label', core((doc.labels as JsonObject[])[0]), reads) }
          return doc
        }
        same('two staircases name the part', imported(withLabel([st('stair-b', 0), st('stair-a', 3)]), 'two staircases').lines.get('label-stair-ambiguous'), ['t-TieLabel01'])
        same('one staircase names the part', imported(withLabel([st('stair-b', 0)]), 'one staircase').lines.get('label-stair-ambiguous'), undefined)
        c.count(2)
      }
    },
    {
      // Each connection the rebuild does not draw as OFP joins it is a line: a corner
      // whose ends are 0.3 m apart, a T whose end is 0.8 m short of its wall (beyond
      // SimpleDraw's 0.01 m plus the wall's 0.1 m on that side), three walls at a
      // corner (each wall once), three ends at one place left apart (each place
      // once, each wall once). A corner whose ends meet, a T whose end lies 0.1 m from
      // the wall's line, and a corner both walls state, are drawn as OFP joins them
      // or counted once. A connection to the wall itself is ignored, under Repaired.
      id: 'import-kinds/connection-lines',
      run (c) {
        const w = (id: string, start: number[], end: number[], connections?: JsonObject[]): JsonObject => ({ id, start, end, leftWidth: 0.1, rightWidth: 0.1, ...(connections ? { connections } : {}) })
        const lines = (walls: JsonObject[], what: string): JsonObject => Object.fromEntries(imported(ofpFile({ walls }), what).lines)
        same('a corner whose ends meet', lines([w('a', [0, 0], [4, 0]), w('b', [4, 0], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'a corner'), {})
        // One connection makes SimpleDraw's joins worth finding, over every wall. The
        // join finder alone, on SimpleDraw's own walls, none sharing a point, costs
        // what is near each end: four times the walls take well under sixteen times
        // as long (a search of every wall from every end would). Timed alone, since
        // the rest of an import adds costs of its own.
        const finder = (n: number): number => {
          const points: JsonObject[] = []
          const walls: JsonObject[] = []
          for (let i = 0; i < n; i++) {
            const [x, y] = [(i % 100) * 3, Math.floor(i / 100) * 3]
            points.push({ id: `p-a${i}`, type: 'point', x, y }, { id: `p-b${i}`, type: 'point', x: x + 2, y })
            walls.push({ id: `l-${i}`, type: 'line', start: `p-a${i}`, end: `p-b${i}`, lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1 })
          }
          const t = performance.now()
          wallJoins({ data: { points, lines: walls } })
          return performance.now() - t
        }
        const small = finder(2000)
        const large = finder(8000)
        check(large < 8 * Math.max(small, 20), `the join finder took ${small.toFixed(0)} ms for 2000 walls, ${large.toFixed(0)} ms for 8000`)
        // Within the join limit the ends move to where the walls' lines cross; beyond
        // it they stay apart.
        same('a corner 0.3 m apart', lines([w('a', [0, 0], [4, 0]), w('b', [4, 0.3], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'a corner apart'), { 'corner-joined': ['b'] })
        same('a corner both walls state', lines([w('a', [0, 0], [4, 0], [{ at: 'end', to: 'b', toEnd: 'start' }]), w('b', [4, 0.3], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'a corner stated twice'), { 'corner-joined': ['a'] })
        same('a corner 0.6 m apart', lines([w('a', [0, 0], [4, 0]), w('b', [4, 0.6], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'a corner too far apart'), { 'corner-too-far': ['b'] })
        same('a corner both walls state, 0.6 m apart', lines([w('a', [0, 0], [4, 0], [{ at: 'end', to: 'b', toEnd: 'start' }]), w('b', [4, 0.6], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'a corner stated twice, too far'), { 'corner-too-far': ['a'] })
        // Collinear walls meet at the midpoint of their two ends: joined, on one point.
        same('collinear walls 0.2 m apart', lines([w('a', [0, 0], [4, 0]), w('b', [4.2, 0], [8, 0], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'collinear walls apart'), { 'corner-joined': ['b'] })
        // An end a corner also names is mitred with its partner, never moved onto the
        // T's wall, however far short of it: SimpleDraw draws that T unjoined.
        same('a corner end 0.3 m short of a T', lines([w('a', [0, 0], [4, 0]), w('b', [2, 0.4], [2, 3], [{ at: 'start', to: 'a' }]), w('c', [2, 0.4], [-1, 0.4], [{ at: 'start', to: 'b', toEnd: 'start' }])], 'a corner end short of a T'), { 't-unjoined': ['b'] })
        same('a T 0.1 m from the wall\'s line', lines([w('a', [0, 0], [4, 0]), w('b', [2, 0.1], [2, 3], [{ at: 'start', to: 'a' }])], 'a T'), {})
        same('a T 0.8 m short', lines([w('a', [0, 0], [4, 0]), w('b', [2, 0.8], [2, 3], [{ at: 'start', to: 'a' }])], 'a short T'), { 't-unjoined': ['b'] })
        // A T at a corner SimpleDraw mitres: not reported where the mitred end lies
        // within the T's wall, so the outline is OFP's. Host h is x -0.1 to 0.1. With
        // b at 45°, a's mitred corners are (∓0.0207, ±0.05), inside h. With b turning
        // sharply back, (−3, 1) from the corner, they are (∓0.308, ±0.05): the tip
        // pokes 0.208 m out of h's far face, which OFP's T trims away, so it is
        // reported. Cut square, a's end would lie inside h either way.
        const host = w('h', [0, -3], [0, 3])
        const tee = (bEnd: number[]): JsonObject[] => [host, { ...w('a', [-4, 0], [0, 0], [{ at: 'end', to: 'h' }]), leftWidth: 0.05, rightWidth: 0.05 }, { ...w('b', [0, 0], bEnd, [{ at: 'start', to: 'a', toEnd: 'end' }]), leftWidth: 0.05, rightWidth: 0.05 }]
        same('a T at a 45° corner inside its wall', lines(tee([3, 3]), 'a T at a mitred corner'), {})
        same('a T at a sharp corner poking through its wall', lines(tee([-3, 1]), 'a T at a sharp corner'), { 't-unjoined': ['a'] })
        same('three walls at a corner', lines([w('a', [0, 0], [4, 0]), w('b', [4, 0], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }]), w('c', [4, 0], [8, 2], [{ at: 'start', to: 'a', toEnd: 'end' }])], 'three walls'), { 'three-walls': ['a', 'b', 'c'] })
        // Corners linking three or more ends that do not already share a point: none
        // is moved, so the place is left unjoined, though its ends lie well within the
        // join limit. Counted once a place, each wall listed once, however many
        // corners it states or places it has an end at.
        const apart = (what: string, walls: JsonObject[]): string[] => sections(ofpFile({ walls }), what).slice(3)
        same('three ends 0.14 m apart', apart('three ends apart', [
          w('a', [0, 0], [4, 0], [{ at: 'end', to: 'b', toEnd: 'start' }, { at: 'end', to: 'c', toEnd: 'start' }]),
          w('b', [4.1, 0.1], [4, 3], [{ at: 'start', to: 'c', toEnd: 'start' }]),
          w('c', [4.1, -0.1], [8, 0])
        ]), ['1 place where three or more wall ends meet, left unjoined a b c'])
        same('two such places sharing a wall', apart('two places', [
          w('a', [0, 0], [4, 0]),
          w('b', [-0.1, 0.1], [-2, 3], [{ at: 'start', to: 'a', toEnd: 'start' }]),
          w('c', [-0.1, -0.1], [-2, -3], [{ at: 'start', to: 'a', toEnd: 'start' }]),
          w('d', [4.1, 0.1], [6, 3], [{ at: 'start', to: 'a', toEnd: 'end' }]),
          w('e', [4.1, -0.1], [6, -3], [{ at: 'start', to: 'a', toEnd: 'end' }])
        ]), ['2 places where three or more wall ends meet, left unjoined a b c d e'])
        // Another tool's walls that meet end to end or start to start are flipped, so
        // SimpleDraw draws no notch and nothing is reported.
        same('walls meeting end to end', lines([w('a', [0, 0], [4, 0]), w('b', [4, 3], [4, 0], [{ at: 'end', to: 'a', toEnd: 'end' }])], 'a twist'), {})
        same('walls meeting start to start', lines([w('a', [4, 0], [0, 0]), w('b', [4, 0], [4, 3], [{ at: 'start', to: 'a', toEnd: 'start' }])], 'a twist at the starts'), {})
        same('a connection to the wall itself', sections(ofpFile({ walls: [w('a', [0, 0], [4, 0], [{ at: 'end', to: 'a', toEnd: 'start' }])] }), 'a wall connected to itself'),
          ['Repaired', '1 wall connected to itself, the connection ignored a', 'Lost', 'Changed to fit SimpleDraw'])
        // SimpleDraw's own twist, read back with its residue, is its own drawing; with
        // the residue stripped it is another tool's, whose wall is flipped: no line.
        const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
        const line = (id: string, start: string, end: string): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', outsideWidth: 0.1, insideWidth: 0.1 })
        const sd = {
          name: 'Twist', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { points: [point('p-TwA0000001', 0, 0), point('p-TwCorner01', 4, 0), point('p-TwB0000001', 4, 3)], lines: [line('l-TwWallA001', 'p-TwA0000001', 'p-TwCorner01'), line('l-TwWallB001', 'p-TwB0000001', 'p-TwCorner01')] }
        }
        const out = exporting(sd, 'SimpleDraw\'s twist')
        same('SimpleDraw\'s own twist read back', Object.fromEntries(imported(out.ofp as JsonObject, 'its own twist').lines), {})
        same('the twist with no residue', [...imported(stripped(out.ofp as Json) as JsonObject, 'its twist stripped').lines.keys()], [])
        c.count(15)
      }
    },
    {
      // A later wall with an id already used is given a new id (OFP's repair), and its
      // residue, written for the first wall with that id, is not applied: reported
      // against it, not as the first wall changed. An exact copy of a residue-carrying
      // wall is drawn twice, the copy under a new id; a copy of a wall with corners at
      // both ends makes each a corner of three walls.
      id: 'import-kinds/duplicate-walls',
      run (c) {
        const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
        const line = (id: string, start: string, end: string): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', outsideWidth: 0.1, insideWidth: 0.1 })
        const sd = {
          name: 'Room', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: {
            points: [point('p-DuA0000001', 0, 0), point('p-DuB0000001', 4, 0), point('p-DuC0000001', 4, 3)],
            lines: [line('l-DuWallA001', 'p-DuA0000001', 'p-DuB0000001'), line('l-DuWallB001', 'p-DuB0000001', 'p-DuC0000001')]
          }
        }
        const ofp = exporting(sd, 'two walls').ofp as JsonObject
        const walls = ofp.walls as JsonObject[]
        const a = walls.find(x => x.id === 'l-DuWallA001')!
        const b = walls.find(x => x.id === 'l-DuWallB001')!
        check(isJsonObject(a.extensions) && isJsonObject(b.extensions) && Array.isArray(b.connections ?? a.connections), `the export: ${show(walls)}`)
        const lineIds = (r: ReturnType<typeof imported>): string[] => [...r.byId.values()].filter(el => el.type === 'line').map(el => el.id as string).sort()
        // An exact copy of the wall that states no connection.
        const free = a.connections === undefined ? a : b
        const copied = imported({ ...ofp, walls: [...walls, structuredClone(free)] }, 'an exact copy')
        same('an exact copy: the walls', lineIds(copied), ['l-DuWallA001', 'l-DuWallB001', hash('l', free.id as string)].sort())
        same('an exact copy: its lines', Object.fromEntries(copied.lines), { 'duplicate-residue': [free.id] })
        same('an exact copy: the report', sections({ ...ofp, walls: [...walls, structuredClone(free)] }, 'an exact copy'),
          ['Repaired', `1 element whose id was already used, given a new id ${free.id as string}`, 'Lost',
            `1 element whose id was already used: its SimpleDraw-only detail, written for the first element with that id, was not restored ${free.id as string}`, 'Changed to fit SimpleDraw'])
        // An exact copy of the wall that states the corner: both ends of the corner
        // are now ends of three walls (the copy's end too).
        const stating = a.connections === undefined ? b : a
        same('a copy of the wall stating the corner', imported({ ...ofp, walls: [...walls, structuredClone(stating)] }, 'a copy of the corner').lines.get('three-walls'), ['l-DuWallA001', 'l-DuWallB001', stating.id])
        // Another wall given the first wall's id, with a residue copied from it.
        const reused = { ...structuredClone(free), start: [10, 10], end: [12, 10] }
        const r = importOfp({ ...ofp, walls: [...walls, reused] })
        if (!r.ok) fail(`a reused id: ${r.reason}`)
        same('a reused id: nothing changed by another tool', r.notes.changed, [])
        same('a reused id: its line', r.notes.lines.filter(l => l.key === 'duplicate-residue').map(l => [l.list, l.index]), [['walls', 2]])
        // A copy whose extension holds only an `fp` has no detail to lose.
        const fpOnly = { ...structuredClone(free), extensions: { simpledraw: { fp: '0' } } }
        same('a copy with only an fp', imported({ ...ofp, walls: [...walls, fpOnly] }, 'a copy with only an fp').lines.get('duplicate-residue'), undefined)
        // A later wall's connection naming its own id names the first wall with it,
        // and joins there: it is not a connection to itself.
        const w = (start: number[], end: number[], connections?: JsonObject[]): JsonObject => ({ id: 'a', start, end, leftWidth: 0.1, rightWidth: 0.1, ...(connections ? { connections } : {}) })
        same('a later wall joined to the first with its id', sections(ofpFile({ walls: [w([0, 0], [4, 0]), w([4, 0], [4, 3], [{ at: 'start', to: 'a', toEnd: 'end' }])] }), 'two walls a'),
          ['Repaired', '1 element whose id was already used, given a new id a', 'Lost', 'Changed to fit SimpleDraw'])
        c.count(8)
      }
    },
    {
      // A text attached to a bed with the sofa as a second dependency, stored at a
      // stale (9, 9). Another tool deletes the sofa: SimpleDraw's load drops the
      // attachment, and the text stays where it was stored, not at the bed plus its
      // offset (2.5, 3.5) where the file draws the label. The report says so, on the
      // label's own line. Stored where the label is drawn, the text does not move,
      // and the label is one whose detail could not be restored, as before.
      id: 'import-kinds/attachment-dropped-moved',
      run (c) {
        const file = (x: number, y: number): JsonObject => ({
          name: 'Bed', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: {
            items: [
              { id: 'i-MvBed00001', type: 'item', itemType: 'bed', x: 1, y: 1, angle: 0, draft: false, width: 1.4, length: 2 },
              { id: 'i-MvSofa0001', type: 'item', itemType: 'sofa', x: 5, y: 1, angle: 0, draft: false, width: 2, length: 0.9 }
            ],
            texts: [{
              id: 't-MvLabel001', type: 'text', x, y, draft: false, content: 'Bed', fontSize: 0.2, angle: 0, color: '#000000',
              attachment: { target: 'i-MvBed00001', kind: 'centerOffset', params: { x: 1.5, y: 2.5 }, deps: ['i-MvBed00001', 'i-MvSofa0001'] }
            }]
          }
        })
        const sofaDeleted = (x: number, y: number): JsonObject => {
          const ofp = structuredClone(exporting(file(x, y), 'a bed, a sofa and a text').ofp as JsonObject)
          ofp.items = (ofp.items as JsonObject[]).filter(it => it.id !== 'i-MvSofa0001')
          return ofp
        }
        const stale = importOfp(sofaDeleted(9, 9))
        if (!stale.ok) fail(`stored at (9, 9): ${stale.reason}`)
        const t = ((stale.simpledraw.data as JsonObject).texts as JsonObject[]).find(x => x.id === 't-MvLabel001')
        same('the text', t && [t.x, t.y, t.attachment], [9, 9, undefined])
        same('the labels moved', stale.notes.textsMoved, ['t-MvLabel001'])
        check(!stale.notes.failed.some(f => f.carrier === 't-MvLabel001'), `also counted as not restored: ${show(stale.notes.failed)}`)
        check(stale.reportText.includes('  1 label whose text attachment SimpleDraw drops on load, its text drawn where SimpleDraw last stored it, not where the file places the label\n      t-MvLabel001'), `the report:\n${stale.reportText}`)
        const kept = importOfp(sofaDeleted(2.5, 3.5))
        if (!kept.ok) fail(`stored at (2.5, 3.5): ${kept.reason}`)
        same('stored where drawn: no label moved', kept.notes.textsMoved, [])
        check(kept.notes.failed.some(f => f.carrier === 't-MvLabel001'), `stored where drawn: not counted as not restored: ${show(kept.notes.failed)}`)
        // Each side of half OFP's 0.0001 m precision: 0.00004 m off is where the label
        // is drawn; 0.00006 m off is moved.
        for (const [dx, want] of [[0.00004, []], [0.00006, ['t-MvLabel001']]] as const) {
          const r = importOfp(sofaDeleted(2.5 + dx, 3.5))
          if (!r.ok) fail(`stored ${dx} m off: ${r.reason}`)
          same(`stored ${dx} m off`, r.notes.textsMoved, want)
        }
        c.count(4)
      }
    },
    {
      // A staircase part whose flight's landing is not one going, with the pattern's
      // tolerance at 0: 2.5 m of 12 treads gives a flight of 2.2917 m (11 goings of
      // 0.208336 m) and a landing of 0.2083 m, so the flight loses its top riser.
      // Read back with its residue, it is SimpleDraw's own, and nothing is reported;
      // with the residue stripped, it is another tool's, and the top riser is.
      id: 'import-kinds/stair-top-riser',
      run (c) {
        const sd = {
          name: 'Stair', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { items: [{ id: 'i-RiserSt001', type: 'item', itemType: 'staircase', x: 0, y: 0, angle: 0, draft: false, width: 1, length: 2.5, itemAttributes: { height: 2.4, treads: 12 } }] }
        }
        const zero = exporting(sd, 'a staircase at zero tolerance', { stairPattern: 0 })
        const own = importOfp(zero.bytes, { stairPattern: 0 })
        if (!own.ok) fail(`read back: ${own.reason}`)
        same('its own, read back', own.notes.lines.filter(l => l.key === 'stair-top-riser'), [])
        const other = importOfp(stripped(zero.ofp as Json) as JsonObject, { stairPattern: 0 })
        if (!other.ok) fail(`stripped: ${other.reason}`)
        same('another tool\'s', other.notes.lines.filter(l => l.key === 'stair-top-riser').map(l => l.id), ['i-RiserSt001'])
        c.count(2)
      }
    }
  ]
}
