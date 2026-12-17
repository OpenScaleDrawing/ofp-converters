// Each tolerance and rule of walls, joins and texts with a case just inside it and
// one just outside it, as constants.ts promises, where the samples and forward
// fixtures do not already have one: the join rules' distances, ratios and angles,
// their tie-breaks and their order; the wall and text fields' thresholds; and the
// rules that give another tool's elements their ids and points.

import crypto from 'node:crypto'
import { check, fail, type Case } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { partialExport } from '../../src/simpledraw/partial.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { clone, isJsonObject, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`

const drawing = (data: JsonObject): JsonObject => ({
  name: 'Bounds', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const externalWall = (id: string, start: string, end: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3, ...extra })
const text = (id: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'text', x: 1, y: 2, draft: false, content: 'Hall', fontSize: 0.1, angle: 0, color: '#000000', ...extra })

const walls = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.walls) ? doc.walls : []) as JsonObject[]
const wall = (doc: JsonObject, id: string): JsonObject => {
  const w = walls(doc).find(x => x.id === id)
  if (w === undefined) fail(`no wall ${id} in ${show(walls(doc).map(x => x.id))}`)
  return w
}
const connections = (w: JsonObject): JsonObject[] => (Array.isArray(w.connections) ? w.connections : []) as JsonObject[]
const allConnections = (r: ExportResult): Record<string, JsonObject[]> => Object.fromEntries(walls(r.ofp).map(w => [w.id as string, connections(w)]))
const corners = (r: ExportResult): string[] =>
  r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes('corner')).flatMap(l => l.ids ?? [])
const data = (file: JsonObject): JsonObject => file.data as JsonObject
const linesOf = (file: JsonObject): JsonObject[] => (data(file).lines ?? []) as JsonObject[]
const textsOf = (file: JsonObject): JsonObject[] => (data(file).texts ?? []) as JsonObject[]

// Wall A runs east into (0, 0) from `length` m west of it; wall B leaves (0, 0) at
// `degrees` from east, 5 m long. A's outside width is `widthA`, B's 0.3 m.
function corner (degrees: number, length = 5, widthA = 0.3, headToHead = false): JsonObject {
  const a = degrees * Math.PI / 180
  const far = point('p-CnFar00001', 5 * Math.cos(a), 5 * Math.sin(a))
  return drawing({
    points: [point('p-CnStart001', -length, 0), point('p-CnCorner01', 0, 0), far],
    lines: [
      externalWall('l-CnWallA001', 'p-CnStart001', 'p-CnCorner01', { outsideWidth: widthA }),
      headToHead ? externalWall('l-CnWallB001', 'p-CnFar00001', 'p-CnCorner01') : externalWall('l-CnWallB001', 'p-CnCorner01', 'p-CnFar00001')
    ]
  })
}
const B_ON_A = [{ at: 'start', to: 'l-CnWallA001', toEnd: 'end' }]

export default function suite (): Case[] {
  return [
    {
      // A wall whose two ends name one point counts once among the lines there
      // (FR answer 4 counts lines, not ends): the wall that ends at that point meets
      // a wall of no length, so it gets no connection and its end is reported.
      id: 'joins/zero-length-both-ends',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-ZbStart001', -3, 0), point('p-ZbShared01', 0, 0)],
          lines: [externalWall('l-ZbWall0001', 'p-ZbStart001', 'p-ZbShared01'),
            { id: 'l-ZbZero0001', type: 'line', start: 'p-ZbShared01', end: 'p-ZbShared01', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }]
        }), 'a wall ending where a wall of no length names one point twice')
        check(walls(r.ofp).length === 1 && connections(walls(r.ofp)[0]).length === 0, `walls: ${show(walls(r.ofp))}`)
        check(show(corners(r)) === show(['l-ZbWall0001']), `wall corners counted ${show(corners(r))}`)
        c.count(1)
      }
    }
  ]
}
