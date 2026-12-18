// What the import writes for the OFP kinds SimpleDraw has no element for: a
// separator as a dashed hairline, a room as a text with its name, a floor opening
// as a closed chain of plain lines. Expected values are worked out here from the
// mapping, never read from the converter; ids are hashed here as the mapping says.

import crypto from 'node:crypto'
import { check, fail, type Case } from '../lib/case.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { isJsonObject, jsonEqual, type JsonObject } from '../../src/util/json.ts'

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
        const text = (content: string, x: number, y: number, id: string): JsonObject => ({ id, type: 'text', x, y, draft: false, content, fontSize: 0.3, angle: 0, color: '#000000' })
        same('a named room', r.byId.get(hash('t', 'r1')), text('Kitchen', 1, 2, hash('t', 'r1')))
        same('a room with a use only', r.byId.get(hash('t', 'r2')), text('study', 3, 4, hash('t', 'r2')))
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
    }
  ]
}
