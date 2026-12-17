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
    },
    {
      // The fallback's own-length test (|t| longer than the wall, 1e-9 m allowed):
      // at a right angle, A's face moves 0.3 m. A wall 0.3 m less 5e-10 is within
      // the allowance (a corner, nothing reported); 0.3 m less 2e-9 is not (A cut
      // square, so a corner with both walls reported).
      id: 'tolerance/mitre-fallback/own-length',
      run (c) {
        const inside = exporting(corner(90, 0.3 - 5e-10), 'a 0.3 m wall less 5e-10')
        check(show(connections(wall(inside.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(inside).length === 0, `within the allowance: ${show(allConnections(inside))}, corners ${show(corners(inside))}`)
        const outside = exporting(corner(90, 0.3 - 2e-9), 'a 0.3 m wall less 2e-9')
        check(show(connections(wall(outside.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(outside)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `past the allowance: ${show(allConnections(outside))}, corners ${show(corners(outside))}`)
        c.count(2)
      }
    },
    {
      // The fallback squares an end whose face would be extended by more than the
      // wall's own length, not only one trimmed by more: wall A is 1 m long and
      // bends by 150°, so its outside face would extend 0.3·tan 75° = 1.12 m, under
      // 7.5 widths (2.25 m). A is cut square, the corner is written, and both walls
      // are reported.
      id: 'tolerance/mitre-fallback/extends',
      run (c) {
        const r = exporting(corner(-150, 1), 'a 1 m wall bent by 150 degrees')
        check(show(connections(wall(r.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(r)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // The ratio is taken on the wider of the two walls' same-name widths: a
      // 0.05 m wall meeting a 0.3 m one at 150° has an offset of about 0.69 m,
      // past 7.5 × 0.05 but within 7.5 × 0.3, so the corner mitres.
      id: 'tolerance/mitre-fallback/unequal-widths',
      run (c) {
        const r = exporting(corner(150, 5, 0.05), 'a 0.05 m wall meeting a 0.3 m one at 150 degrees')
        check(show(connections(wall(r.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(r).length === 0, `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // Head to head with both ends cut square (two 0.2 m walls 0.3 m thick at a
      // right angle): no connection, and nothing reported (OFP's free ends match).
      id: 'joins/head-to-head-both-square',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-HsStartA01', -0.2, 0), point('p-HsCorner01', 0, 0), point('p-HsStartB01', 0, 0.2)],
          lines: [externalWall('l-HsWallA001', 'p-HsStartA01', 'p-HsCorner01'), externalWall('l-HsWallB001', 'p-HsStartB01', 'p-HsCorner01')]
        }), 'two short walls head to head')
        check(walls(r.ofp).every(w => connections(w).length === 0) && corners(r).length === 0, `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // An unshared end within the T tolerance of two walls' segments is a T on the
      // nearer, whichever comes first in the file; at equal distances, on the
      // earlier. The end is at (0, 0); the hosts run north at x = 0.2 and x = 0.1
      // (or x = -0.2), each 0.3 m wide on the end's side.
      id: 'tolerance/t-host',
      run (c) {
        const hosts = (x2: number): JsonObject => drawing({
          points: [point('p-ThEnd00001', 0, 0), point('p-ThStart001', -4, 0), point('p-ThH1South1', 0.2, -2), point('p-ThH1North1', 0.2, 2), point('p-ThH2South1', x2, -2), point('p-ThH2North1', x2, 2)],
          lines: [
            externalWall('l-ThHost1001', 'p-ThH1South1', 'p-ThH1North1'),
            externalWall('l-ThHost2001', 'p-ThH2South1', 'p-ThH2North1', x2 < 0 ? { outsideWidth: 0, insideWidth: 0.3 } : {}),
            externalWall('l-ThWall0001', 'p-ThStart001', 'p-ThEnd00001')
          ]
        })
        const nearer = exporting(hosts(0.1), 'two hosts, the later nearer')
        check(show(connections(wall(nearer.ofp, 'l-ThWall0001'))) === show([{ at: 'end', to: 'l-ThHost2001' }]), `nearer: ${show(allConnections(nearer))}`)
        const tie = exporting(hosts(-0.2), 'two hosts at the same distance')
        check(show(connections(wall(tie.ofp, 'l-ThWall0001'))) === show([{ at: 'end', to: 'l-ThHost1001' }]), `tie: ${show(allConnections(tie))}`)
        c.count(2)
      }
    },
    {
      // Two unshared wall ends join when they are within 1e-6 m (POINT_SHARING):
      // 1e-6 m apart, a corner; 2e-6 m apart, no connection.
      id: 'tolerance/ends-meet',
      run (c) {
        const apart = (gap: number): ExportResult => exporting(drawing({
          points: [point('p-EmStartA01', -4, 0), point('p-EmEndA0001', 0, 0), point('p-EmStartB01', gap, 0), point('p-EmEndB0001', gap, 4)],
          lines: [externalWall('l-EmWallA001', 'p-EmStartA01', 'p-EmEndA0001'), externalWall('l-EmWallB001', 'p-EmStartB01', 'p-EmEndB0001')]
        }), `two ends ${gap} m apart`)
        const near = apart(1e-6)
        check(show(connections(wall(near.ofp, 'l-EmWallB001'))) === show([{ at: 'start', to: 'l-EmWallA001', toEnd: 'end' }]), `1e-6 m: ${show(allConnections(near))}`)
        const far = apart(2e-6)
        check(walls(far.ofp).every(w => connections(w).length === 0), `2e-6 m: ${show(allConnections(far))}`)
        c.count(2)
      }
    },
    {
      // Two unshared ends meeting at right angles are not reported; "right angles"
      // is |dot| ≤ 1e-9 (ANGLE_EPSILON). Directions whose dot is 5e-10: a corner,
      // nothing reported; 2e-9, and 89°: a corner, both reported.
      id: 'tolerance/right-angle',
      run (c) {
        const meeting = (cos: number): ExportResult => exporting(drawing({
          points: [point('p-RaStartA01', -4, 0), point('p-RaEndA0001', 0, 0), point('p-RaStartB01', 0, 0), point('p-RaEndB0001', 4 * cos, 4 * Math.sqrt(1 - cos * cos))],
          lines: [externalWall('l-RaWallA001', 'p-RaStartA01', 'p-RaEndA0001'), externalWall('l-RaWallB001', 'p-RaStartB01', 'p-RaEndB0001')]
        }), `two ends meeting with dot ${cos}`)
        for (const [cos, reported] of [[5e-10, false], [2e-9, true], [Math.cos(89 * Math.PI / 180), true]] as const) {
          const r = meeting(cos)
          check(connections(wall(r.ofp, 'l-RaWallB001')).length === 1 && show(corners(r)) === show(reported ? ['l-RaWallA001', 'l-RaWallB001'] : []),
            `dot ${cos}: ${show(allConnections(r))}, corners ${show(corners(r))}`)
          c.count(1)
        }
      }
    },
    {
      // A wall's connections are sorted by `at`, start first: W's end corner is
      // found before its start corner here (the wall sharing W's end comes first in
      // the file), and is still written second.
      id: 'joins/connections-sorted',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-CsPoint001', 0, 0), point('p-CsPoint002', 4, 0), point('p-CsPoint003', 4, 4), point('p-CsPoint004', 0, 4)],
          lines: [externalWall('l-CsEnd00001', 'p-CsPoint003', 'p-CsPoint004'), externalWall('l-CsStart001', 'p-CsPoint001', 'p-CsPoint002'), externalWall('l-CsWall0001', 'p-CsPoint002', 'p-CsPoint003')]
        }), 'a wall with a corner at each end')
        check(show(connections(wall(r.ofp, 'l-CsWall0001'))) === show([{ at: 'start', to: 'l-CsStart001', toEnd: 'end' }, { at: 'end', to: 'l-CsEnd00001', toEnd: 'start' }]),
          `l-CsWall0001 states ${show(connections(wall(r.ofp, 'l-CsWall0001')))}`)
        c.count(1)
      }
    },
    {
      // Through the partial export, since plain lines are converted later: a wall
      // meeting a plain line is reported where SimpleDraw's cut is not square. A
      // perpendicular plain line with width moves the wall's faces (one trimmed,
      // one extended), so it is reported, as a perpendicular hairline is not; a
      // skew plain line is reported unless its end there has an ending, which cuts
      // the wall square.
      id: 'joins/plain-line-ends',
      run (c) {
        const withLine = (x: number, y: number, extra: JsonObject = {}): JsonObject => drawing({
          points: [point('p-PlStart001', -4, 0), point('p-PlCorner01', 0, 0), point('p-PlLineEnd1', x, y)],
          lines: [externalWall('l-PlWall0001', 'p-PlStart001', 'p-PlCorner01'), { id: 'l-PlLine0001', type: 'line', start: 'p-PlCorner01', end: 'p-PlLineEnd1', draft: false, lineType: 'line', ...extra }]
        })
        const listed = (f: JsonObject): string[] => [...(partialExport(f).listed.get('wall corners') ?? [])]
        const cases: [string, JsonObject, string[]][] = [
          ['a perpendicular plain line 0.1 m wide', withLine(0, 3, { outsideWidth: 0.1 }), ['l-PlWall0001']],
          ['a perpendicular plain line 0.1 m wide each side', withLine(0, 3, { outsideWidth: 0.1, insideWidth: 0.1 }), ['l-PlWall0001']],
          ['a skew plain line', withLine(2, 3), ['l-PlWall0001']],
          ['a skew plain line with an ending at the wall', withLine(2, 3, { startEnding: 'closedArrow' }), []],
          ['a skew plain line with an ending at its far end', withLine(2, 3, { endEnding: 'closedArrow' }), ['l-PlWall0001']]
        ]
        for (const [what, f, want] of cases) {
          check(show(listed(f)) === show(want), `${what}: ${show(listed(f))}`)
          c.count(1)
        }
      }
    }
  ]
}
