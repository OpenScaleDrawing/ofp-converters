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
import { wallJoins } from '../../src/simpledraw/sections/joins.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
// The report's line for walls, lines and curves whose colour stops SimpleDraw's render pass.
const STOPS_ONE = 'wall, line or curve with a colour that is not text; SimpleDraw stops drawing there, and leaves out this one and much of what comes after it'
const STOPS_MANY = 'walls, lines and curves with a colour that is not text; SimpleDraw stops drawing at the first of them, and leaves out that one and much of what comes after it'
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
// `degrees` from east, 5 m long. A's outside width is `widthA`, B's 0.3 m; both
// have an inside width of `inside` (none when 0).
function corner (degrees: number, length = 5, widthA = 0.3, headToHead = false, inside = 0): JsonObject {
  const a = degrees * Math.PI / 180
  const far = point('p-CnFar00001', 5 * Math.cos(a), 5 * Math.sin(a))
  const both: JsonObject = inside > 0 ? { insideWidth: inside } : {}
  return drawing({
    points: [point('p-CnStart001', -length, 0), point('p-CnCorner01', 0, 0), far],
    lines: [
      externalWall('l-CnWallA001', 'p-CnStart001', 'p-CnCorner01', { outsideWidth: widthA, ...both }),
      headToHead ? externalWall('l-CnWallB001', 'p-CnFar00001', 'p-CnCorner01', both) : externalWall('l-CnWallB001', 'p-CnCorner01', 'p-CnFar00001', both)
    ]
  })
}
const B_ON_A = [{ at: 'start', to: 'l-CnWallA001', toEnd: 'end' }]

export default function suite (): Case[] {
  return [
    {
      // A wall whose two ends name one point counts once among the lines there
      // (FR answer 4 counts lines, not ends): the wall that ends at that point meets
      // a wall of no length, so it gets no connection. SimpleDraw cuts its end square,
      // a line of no length running in no direction, as OFP draws it: nothing listed.
      id: 'joins/zero-length-both-ends',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-ZbStart001', -3, 0), point('p-ZbShared01', 0, 0)],
          lines: [externalWall('l-ZbWall0001', 'p-ZbStart001', 'p-ZbShared01'),
            { id: 'l-ZbZero0001', type: 'line', start: 'p-ZbShared01', end: 'p-ZbShared01', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }]
        }), 'a wall ending where a wall of no length names one point twice')
        check(walls(r.ofp).length === 1 && connections(walls(r.ofp)[0]).length === 0, `walls: ${show(walls(r.ofp))}`)
        check(show(corners(r)) === show([]), `wall corners counted ${show(corners(r))}`)
        // The same wall of no length, with the wall's end unshared at the same place:
        // the wall's end is mitred with the first end there, of no length, so it is
        // square, and nothing is listed either.
        const apart = exporting(drawing({
          points: [point('p-ZbStart001', -3, 0), point('p-ZbEnd00001', 0, 0), point('p-ZbShared01', 0, 0)],
          lines: [externalWall('l-ZbWall0001', 'p-ZbStart001', 'p-ZbEnd00001'),
            { id: 'l-ZbZero0001', type: 'line', start: 'p-ZbShared01', end: 'p-ZbShared01', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }]
        }), 'an unshared wall end where a wall of no length names one point twice')
        check(walls(apart.ofp).length === 1 && connections(walls(apart.ofp)[0]).length === 0, `unshared: walls ${show(walls(apart.ofp))}`)
        check(show(corners(apart)) === show([]), `unshared: wall corners counted ${show(corners(apart))}`)
        c.count(2)
      }
    },
    {
      // The fallback's own-length test, on a trimmed face: the whole corner offset
      // (the trim along the wall and the face's width across it) longer than the
      // wall, 1e-9 m allowed. At a right angle A's face is trimmed 0.3 m, so the
      // whole offset is √(0.3² + 0.3²) = 0.42426 m. A wall that much less 5e-10 is
      // within the allowance (a corner, nothing reported); less 2e-9 is not (A cut
      // square, so a corner with both walls reported). The trim alone, 0.3 m, is
      // shorter than both walls.
      id: 'tolerance/mitre-fallback/own-length',
      run (c) {
        const whole = Math.hypot(0.3, 0.3)
        const inside = exporting(corner(90, whole - 5e-10), 'a wall as long as its corner offset, less 5e-10')
        check(show(connections(wall(inside.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(inside).length === 0, `within the allowance: ${show(allConnections(inside))}, corners ${show(corners(inside))}`)
        const outside = exporting(corner(90, whole - 2e-9), 'a wall as long as its corner offset, less 2e-9')
        check(show(connections(wall(outside.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(outside)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `past the allowance: ${show(allConnections(outside))}, corners ${show(corners(outside))}`)
        c.count(2)
      }
    },
    {
      // An extended face is not limited by the wall's own length: wall A is 1 m
      // long and bends by 150°, so its outside face extends 0.3·tan 75° = 1.120 m
      // (whole offset 1.159 m), past its length but under 7.5 widths (2.25 m). B's
      // face extends as far, B being 5 m. Both mitre: the corner is written and
      // nothing is reported.
      id: 'tolerance/mitre-fallback/extends',
      run (c) {
        const r = exporting(corner(-150, 1), 'a 1 m wall bent by 150 degrees')
        check(show(connections(wall(r.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(r).length === 0,
          `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // A trim and an extension of the same size get different limits. Walls 0.3 m
      // outside and 0.05 m inside, A 1 m long and B 5 m. Bent by 150° one way, A's
      // outside face extends 1.120 m (whole offset 1.159 m), under 7.5 × 0.3, and its
      // inside face is trimmed 0.187 m (whole 0.193 m), under 7.5 × 0.05 and A's
      // length: A mitres, and so does B; a corner, nothing reported. Bent the other
      // way, A's outside face is trimmed by as much, past A's 1 m (min(2.25, 1)), so A
      // is cut square while B mitres: a corner, both walls reported. The same with
      // the widths swapped, 0.05 m outside and 0.3 m inside, bent the first way: now
      // the inside face is the one trimmed past A's length, and squares A alone.
      id: 'tolerance/mitre-fallback/trim-or-extension',
      run (c) {
        const extended = exporting(corner(-150, 1, 0.3, false, 0.05), 'a 1 m wall bent by 150 degrees, its outside face extended')
        check(show(connections(wall(extended.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(extended).length === 0,
          `extended: ${show(allConnections(extended))}, corners ${show(corners(extended))}`)
        const trimmed = exporting(corner(150, 1, 0.3, false, 0.05), 'a 1 m wall bent by 150 degrees, its outside face trimmed')
        check(show(connections(wall(trimmed.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(trimmed)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `trimmed: ${show(allConnections(trimmed))}, corners ${show(corners(trimmed))}`)
        const swapped = drawing({
          points: [point('p-CnStart001', -1, 0), point('p-CnCorner01', 0, 0), point('p-CnFar00001', 5 * Math.cos(-150 * Math.PI / 180), 5 * Math.sin(-150 * Math.PI / 180))],
          lines: [
            externalWall('l-CnWallA001', 'p-CnStart001', 'p-CnCorner01', { outsideWidth: 0.05, insideWidth: 0.3 }),
            externalWall('l-CnWallB001', 'p-CnCorner01', 'p-CnFar00001', { outsideWidth: 0.05, insideWidth: 0.3 })
          ]
        })
        const inside = exporting(swapped, 'a 1 m wall bent by 150 degrees, its inside face trimmed')
        check(show(connections(wall(inside.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(inside)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `inside face trimmed: ${show(allConnections(inside))}, corners ${show(corners(inside))}`)
        c.count(3)
      }
    },
    {
      // Each wall decides its own end: at a 150° bend both outside faces are trimmed
      // 1.120 m (whole offset 1.159 m). That is past the 1 m wall A, which is cut
      // square, and under 7.5 widths for the 5 m wall B, which mitres. A corner, and
      // both walls reported.
      id: 'tolerance/mitre-fallback/one-line-squares',
      run (c) {
        const r = exporting(corner(150, 1), 'a 1 m wall and a 5 m wall at 150 degrees')
        check(show(connections(wall(r.ofp, 'l-CnWallB001'))) === show(B_ON_A) && show(corners(r)) === show(['l-CnWallA001', 'l-CnWallB001']),
          `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // Two 10 m walls, 0.1 m each side, meeting at 10°: on each wall one face is
      // trimmed and the other extended by 0.1 / tan 5° = 1.143 m (whole offset
      // 1.147 m), past 7.5 × 0.1 = 0.75 m. Both ends are cut square: no connection,
      // and nothing reported.
      id: 'tolerance/mitre-fallback/ten-degrees',
      run (c) {
        const far = 10 * Math.cos(170 * Math.PI / 180)
        const r = exporting(drawing({
          points: [point('p-TdStart001', -10, 0), point('p-TdCorner01', 0, 0), point('p-TdFar00001', far, 10 * Math.sin(170 * Math.PI / 180))],
          lines: [
            externalWall('l-TdWallA001', 'p-TdStart001', 'p-TdCorner01', { outsideWidth: 0.1, insideWidth: 0.1 }),
            externalWall('l-TdWallB001', 'p-TdCorner01', 'p-TdFar00001', { outsideWidth: 0.1, insideWidth: 0.1 })
          ]
        }), 'two 10 m walls at 10 degrees')
        check(walls(r.ofp).every(w => connections(w).length === 0) && corners(r).length === 0, `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // The ratio is taken on the wider of the two walls' same-name widths: a
      // 0.05 m wall meeting a 0.3 m one at 150° has a whole offset of about 0.69 m,
      // past 7.5 × 0.05 but within 7.5 × 0.3, so the corner mitres.
      id: 'tolerance/mitre-fallback/unequal-widths',
      run (c) {
        const r = exporting(corner(150, 5, 0.05), 'a 0.05 m wall meeting a 0.3 m one at 150 degrees')
        check(show(connections(wall(r.ofp, 'l-CnWallB001'))) === show(B_ON_A) && corners(r).length === 0, `${show(allConnections(r))}, corners ${show(corners(r))}`)
        c.count(1)
      }
    },
    {
      // Three readings of the fallback that SimpleDraw has not confirmed, each pinned
      // here so that an answer changing one fails a check. Wall A runs east into a
      // right angle with wall B, 5 m north; at a right angle A's outside face is
      // trimmed and its inside face extended, each by B's same-name width.
      // - The offset uses the face's own width, not the wider wall's: A 0.35 m long,
      //   0.05 m outside, B 0.3 m outside. √(0.3² + 0.05²) = 0.304 m, under A's
      //   0.35 m, so a corner, nothing reported (with the wider width, 0.424 m would
      //   cut A square).
      // - A shift of exactly 0 is not a trim: A 0.2 m long, 0.3 m outside, B 0 m
      //   outside and 0.1 m inside. A's outside face moves 0, whole offset 0.3 m,
      //   limited only by 7.5 × 0.3 m: a corner, nothing reported (as a trim it would
      //   be limited by A's 0.2 m and cut A square).
      // - A side with no width is not measured (SimpleDraw adjusts "each side that has
      //   width"): A 0.2 m long, 0 m outside and 0.1 m inside, B 0.3 m outside and
      //   0.1 m inside. Only A's inside face counts, extended 0.1 m: a corner,
      //   nothing reported (measured, A's outside would be trimmed 0.3 m, past 0.2 m).
      id: 'tolerance/mitre-fallback/readings',
      run (c) {
        const rightAngle = (length: number, a: JsonObject, b: JsonObject): JsonObject => drawing({
          points: [point('p-RdStart001', -length, 0), point('p-RdCorner01', 0, 0), point('p-RdFar00001', 0, 5)],
          lines: [externalWall('l-RdWallA001', 'p-RdStart001', 'p-RdCorner01', a), externalWall('l-RdWallB001', 'p-RdCorner01', 'p-RdFar00001', b)]
        })
        const cases: [string, JsonObject][] = [
          ['the face\'s own width', rightAngle(0.35, { outsideWidth: 0.05 }, { outsideWidth: 0.3 })],
          ['a shift of 0 not a trim', rightAngle(0.2, { outsideWidth: 0.3 }, { outsideWidth: 0, insideWidth: 0.1 })],
          ['a side with no width not measured', rightAngle(0.2, { outsideWidth: 0, insideWidth: 0.1 }, { outsideWidth: 0.3, insideWidth: 0.1 })]
        ]
        for (const [what, f] of cases) {
          const r = exporting(f, what)
          check(show(connections(wall(r.ofp, 'l-RdWallB001'))) === show([{ at: 'start', to: 'l-RdWallA001', toEnd: 'end' }]) && corners(r).length === 0,
            `${what}: ${show(allConnections(r))}, corners ${show(corners(r))}`)
          c.count(1)
        }
      }
    },
    {
      // Head to head with both ends cut square (two 5 m walls 0.3 m thick, B coming
      // back in at 10°: each outside face moves 0.3 / tan 5° = 3.429 m, past 7.5
      // widths): no connection, and nothing reported (OFP's free ends match). Two
      // 0.2 m walls at a right angle are not both square: A's face extends 0.3 m
      // (whole offset 0.424 m, under 2.25 m), and B's is trimmed as much, past B's
      // 0.2 m. So a corner, and both walls reported.
      id: 'joins/head-to-head-both-square',
      run (c) {
        const r = exporting(corner(10, 5, 0.3, true), 'two walls head to head at 10 degrees')
        check(walls(r.ofp).every(w => connections(w).length === 0) && corners(r).length === 0, `${show(allConnections(r))}, corners ${show(corners(r))}`)
        const short = exporting(drawing({
          points: [point('p-HsStartA01', -0.2, 0), point('p-HsCorner01', 0, 0), point('p-HsStartB01', 0, 0.2)],
          lines: [externalWall('l-HsWallA001', 'p-HsStartA01', 'p-HsCorner01'), externalWall('l-HsWallB001', 'p-HsStartB01', 'p-HsCorner01')]
        }), 'two short walls head to head')
        check(show(connections(wall(short.ofp, 'l-HsWallB001'))) === show([{ at: 'end', to: 'l-HsWallA001', toEnd: 'end' }]) && show(corners(short)) === show(['l-HsWallA001', 'l-HsWallB001']),
          `short walls: ${show(allConnections(short))}, corners ${show(corners(short))}`)
        c.count(2)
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
      // The T tolerance is T_TOLERANCE (0.01 m) plus the host's width on the end's
      // side. The end is at (0, 0); the host runs north at x = `x`. With 0.3 m on
      // the end's side the limit is 0.31 m, and with nothing on that side 0.01 m:
      // 1e-4 m inside each is a T, 1e-4 m outside is not.
      id: 'tolerance/t',
      run (c) {
        const host = (x: number, widths: JsonObject): ExportResult => exporting(drawing({
          points: [point('p-TtStart001', -4, 0), point('p-TtEnd00001', 0, 0), point('p-TtSouth001', x, -2), point('p-TtNorth001', x, 2)],
          lines: [externalWall('l-TtHost0001', 'p-TtSouth001', 'p-TtNorth001', widths), externalWall('l-TtWall0001', 'p-TtStart001', 'p-TtEnd00001')]
        }), `a host ${x} m away with ${show(widths)}`)
        const wide = { outsideWidth: 0.3 }
        const bare = { outsideWidth: 0, insideWidth: 0.3 }
        const T = [{ at: 'end', to: 'l-TtHost0001' }]
        for (const [x, widths, want] of [[0.31 - 1e-4, wide, T], [0.31 + 1e-4, wide, []], [0.01 - 1e-4, bare, T], [0.01 + 1e-4, bare, []]] as const) {
          const r = host(x, widths)
          check(show(connections(wall(r.ofp, 'l-TtWall0001'))) === show(want), `${x} m, ${show(widths)}: ${show(allConnections(r))}`)
          c.count(1)
        }
      }
    },
    {
      // A T needs the end's projection more than 1e-6 m (POINT_SHARING) inside the
      // host's segment, at either end of it: 2e-6 m inside is a T, 5e-7 m is not.
      // The end is at (0, 0); the host runs north at x = 0.2 m, from y = `south` to
      // y = `north`.
      id: 'tolerance/t-margin',
      run (c) {
        const host = (south: number, north: number): ExportResult => exporting(drawing({
          points: [point('p-TmStart001', -4, 0), point('p-TmEnd00001', 0, 0), point('p-TmSouth001', 0.2, south), point('p-TmNorth001', 0.2, north)],
          lines: [externalWall('l-TmHost0001', 'p-TmSouth001', 'p-TmNorth001'), externalWall('l-TmWall0001', 'p-TmStart001', 'p-TmEnd00001')]
        }), `a host from ${south} to ${north}`)
        const T = [{ at: 'end', to: 'l-TmHost0001' }]
        for (const [south, north, want] of [[-2e-6, 4, T], [-5e-7, 4, []], [-4, 2e-6, T], [-4, 5e-7, []]] as const) {
          const r = host(south, north)
          check(show(connections(wall(r.ofp, 'l-TmWall0001'))) === show(want), `host from ${south} to ${north}: ${show(allConnections(r))}`)
          c.count(1)
        }
      }
    },
    {
      // Two unshared wall ends join when they are strictly within 0.01 m (NEAR_END),
      // as SimpleDraw mitres them: 1e-6 m and 0.0099 m apart, a corner; 0.01 m and
      // 0.0101 m apart, no connection. The corner at a right angle, head to tail, lists
      // nothing at 1e-6 m, where the ends are one place, nor at 2e-6 m or 0.00005 m, where
      // their two mitres are closer than OFP's 0.0001 m; from 0.0001 m to 0.0099 m each wall
      // mitres from its own point, two mitres apart where OFP draws one, so both walls are listed.
      id: 'tolerance/ends-meet',
      run (c) {
        const apart = (gap: number): ExportResult => exporting(drawing({
          points: [point('p-EmStartA01', -4, 0), point('p-EmEndA0001', 0, 0), point('p-EmStartB01', gap, 0), point('p-EmEndB0001', gap, 4)],
          lines: [externalWall('l-EmWallA001', 'p-EmStartA01', 'p-EmEndA0001'), externalWall('l-EmWallB001', 'p-EmStartB01', 'p-EmEndB0001')]
        }), `two ends ${gap} m apart`)
        for (const [gap, listed] of [[1e-6, []], [2e-6, []], [0.00005, []], [0.0001, ['l-EmWallA001', 'l-EmWallB001']], [0.01 - 1e-4, ['l-EmWallA001', 'l-EmWallB001']]] as const) {
          const near = apart(gap)
          check(show(connections(wall(near.ofp, 'l-EmWallB001'))) === show([{ at: 'start', to: 'l-EmWallA001', toEnd: 'end' }]) && show(corners(near)) === show(listed), `${gap} m: ${show(allConnections(near))}, corners ${show(corners(near))}`)
          c.count(1)
        }
        for (const gap of [0.01, 0.01 + 1e-4]) {
          const far = apart(gap)
          check(walls(far.ofp).every(w => connections(w).length === 0), `${gap} m: ${show(allConnections(far))}`)
          c.count(1)
        }
      }
    },
    {
      // An unshared end is mitred with the first end of another line, in the file's
      // order (a line's start before its end), strictly within 0.01 m, of any type,
      // shared or not, and that wins over a T. OFP has a corner only for two walls'
      // ends that are each other's first, neither shared; any other match is listed
      // where SimpleDraw's cut is not square. Each layout is listed with the
      // connections every wall states, and the lines under wall corners.
      id: 'joins/end-within-reach',
      run (c) {
        const inner = (id: string, start: string, end: string, extra: JsonObject = {}): JsonObject =>
          ({ id, type: 'line', start, end, draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05, ...extra })
        const W = inner('l-NrWall0001', 'p-NrWStart01', 'p-NrWEnd0001')
        const wPoints = [point('p-NrWStart01', -4, 0), point('p-NrWEnd0001', 0, 0)]
        const north = (id: string, x: number, y: number, extra: JsonObject = {}): [JsonObject[], JsonObject] =>
          [[point(`p-${id.slice(4)}S`, x, y), point(`p-${id.slice(4)}N`, x, y + 3)], inner(id, `p-${id.slice(4)}S`, `p-${id.slice(4)}N`, extra)]
        const [xPoints, X] = north('l-NrNorthX01', 0.005, 0)
        const [yPoints, Y] = north('l-NrNorthY01', 0, -0.005)
        const layouts: [string, JsonObject, Record<string, JsonObject[]>, string[]][] = [
          ['a right-angle T on a wall whose end is 0.005 m from a third wall\'s start: a corner, no T, its two mitres 0.005 m apart listed',
            drawing({ points: [...wPoints, ...xPoints, point('p-NrHostS001', 0, -2), point('p-NrHostN001', 0, 2)], lines: [W, inner('l-NrHost0001', 'p-NrHostS001', 'p-NrHostN001'), X] }),
            { 'l-NrWall0001': [], 'l-NrHost0001': [], 'l-NrNorthX01': [{ at: 'start', to: 'l-NrWall0001', toEnd: 'end' }] }, ['l-NrWall0001', 'l-NrNorthX01']],
          ['an end at a shared corner\'s point, on a point of its own: mitred with the first line there, which OFP cannot state',
            drawing({ points: [...wPoints, point('p-NrPNorth01', 0, 3), point('p-NrQWest001', 3, 0), point('p-NrOwn00001', 0, 0)],
              lines: [inner('l-NrPWall001', 'p-NrPNorth01', 'p-NrOwn00001'), inner('l-NrQWall001', 'p-NrOwn00001', 'p-NrQWest001'), W] }),
            { 'l-NrPWall001': [], 'l-NrQWall001': [{ at: 'start', to: 'l-NrPWall001', toEnd: 'end' }], 'l-NrWall0001': [] }, ['l-NrWall0001']],
          ['two ends within reach, the earlier in the file first: W with X, its mitres apart listed, and Y listed',
            drawing({ points: [...wPoints, ...xPoints, ...yPoints], lines: [W, X, Y] }),
            { 'l-NrWall0001': [], 'l-NrNorthX01': [{ at: 'start', to: 'l-NrWall0001', toEnd: 'end' }], 'l-NrNorthY01': [] }, ['l-NrWall0001', 'l-NrNorthX01', 'l-NrNorthY01']],
          ['the same in the other order: W with Y, its mitres apart listed, and X listed',
            drawing({ points: [...wPoints, ...xPoints, ...yPoints], lines: [W, Y, X] }),
            { 'l-NrWall0001': [], 'l-NrNorthY01': [{ at: 'start', to: 'l-NrWall0001', toEnd: 'end' }], 'l-NrNorthX01': [] }, ['l-NrWall0001', 'l-NrNorthY01', 'l-NrNorthX01']],
          ['the other end has an ending: both square, nothing',
            drawing({ points: [...wPoints, ...xPoints], lines: [W, { ...X, startEnding: 'stub' }] }),
            { 'l-NrWall0001': [], 'l-NrNorthX01': [] }, []],
          ['collinear, 0.005 m apart end to end: square, nothing',
            drawing({ points: [...wPoints, point('p-NrEast0001', 0.005, 0), point('p-NrEast0002', 4, 0)], lines: [W, inner('l-NrEast0001', 'p-NrEast0001', 'p-NrEast0002')] }),
            { 'l-NrWall0001': [], 'l-NrEast0001': [] }, []],
          ['a plain line with width 0.005 m away: no connection, both listed',
            drawing({ points: [...wPoints, ...xPoints], lines: [W, { ...X, lineType: 'line', outsideWidth: 0.1, insideWidth: 0 }] }),
            { 'l-NrWall0001': [] }, ['l-NrWall0001', 'l-NrNorthX01']],
          ['a perpendicular hairline 0.005 m away: square against it, nothing',
            drawing({ points: [...wPoints, ...xPoints], lines: [W, { ...X, lineType: 'line', outsideWidth: 0, insideWidth: 0 }] }),
            { 'l-NrWall0001': [] }, []],
          ['a skew hairline 0.005 m away: the wall listed, the hairline not',
            drawing({ points: [...wPoints, point('p-NrSkew0001', 0.005, 0), point('p-NrSkew0002', 3, 3)], lines: [W, { id: 'l-NrSkew0001', type: 'line', start: 'p-NrSkew0001', end: 'p-NrSkew0002', draft: false, lineType: 'line' }] }),
            { 'l-NrWall0001': [] }, ['l-NrWall0001']],
          ['a wall of no length 0.005 m away: square, nothing',
            drawing({ points: [...wPoints, point('p-NrZero0001', 0.005, 0)], lines: [W, inner('l-NrZero0001', 'p-NrZero0001', 'p-NrZero0001')] }),
            { 'l-NrWall0001': [] }, []]
        ]
        for (const [what, f, want, listed] of layouts) {
          const r = exporting(f, what)
          check(show(allConnections(r)) === show(want), `${what}: connections ${show(allConnections(r))}`)
          check(show(corners(r)) === show(listed), `${what}: wall corners ${show(corners(r))}`)
          c.count(1)
        }
        // A corner whose ends are 0.005 m apart comes back with each end where it was,
        // on a point of its own, and nothing joined or listed.
        const f = layouts[0][1]
        const back = importOfp(exporting(f, 'a corner 0.005 m apart').bytes)
        if (!back.ok) fail(`a corner 0.005 m apart, back: the import failed: ${back.reason}`)
        const byId = new Map(((data(back.simpledraw).points ?? []) as JsonObject[]).map(p => [p.id, [p.x, p.y]]))
        check(show(byId.get('p-NrWEnd0001')) === show([0, 0]) && show(byId.get('p-NorthX01S')) === show([0.005, 0]), `back: points ${show([...byId])}`)
        check(!back.reportText.includes('joined'), `back: the report says ${back.reportText}`)
        c.count(1)
      }
    },
    {
      // Of the first line with an end within 0.01 m, SimpleDraw reads the ending at the nearer
      // of its two ends, and its start on an exact tie. Only a line under 0.02 m long can have
      // both within reach: here P, 0.0072 m long, its start 0.009 m from W's end and its end
      // 0.005 m. A cap on P's nearer end squares W's end there, so no corner; a cap on its
      // farther end leaves the nearer free, and the two make a corner. With P's ends 0.006 m
      // from W's end each, its start is the one read.
      id: 'joins/partner-nearer-end',
      run (c) {
        const W = externalWall('l-PnWall0001', 'p-PnWStart01', 'p-PnWEnd0001', { outsideWidth: 0.1 })
        const P = (extra: JsonObject): JsonObject => externalWall('l-PnShort001', 'p-PnPStart01', 'p-PnPEnd0001', { outsideWidth: 0.1, ...extra })
        const f = (p: JsonObject, tie: boolean): JsonObject => drawing({
          points: [point('p-PnWStart01', -4, 0), point('p-PnWEnd0001', 0, 0), point('p-PnPStart01', tie ? 0.006 : 0.009, 0), point('p-PnPEnd0001', tie ? 0 : 0.003, tie ? 0.006 : 0.004)],
          lines: [W, p]
        })
        const corner = (at: string): JsonObject => ({ 'l-PnWall0001': [], 'l-PnShort001': [{ at, to: 'l-PnWall0001', toEnd: 'end' }] })
        const none = { 'l-PnWall0001': [], 'l-PnShort001': [] }
        for (const [what, extra, tie, want] of [
          ['a cap on the nearer end', { endEnding: 'stub' }, false, none], ['a cap on the farther end', { startEnding: 'stub' }, false, corner('end')],
          ['a tie, a cap on the start', { startEnding: 'stub' }, true, none], ['a tie, a cap on the end', { endEnding: 'stub' }, true, corner('start')]
        ] as const) {
          const r = exporting(f(P(extra), tie), what)
          check(show(allConnections(r)) === show(want), `${what}: ${show(allConnections(r))}`)
          c.count(1)
        }
      }
    },
    {
      // An unshared end on or beside a line's body, none within 0.01 m: SimpleDraw only
      // turns its cut parallel to that line, about its own point, so at a right angle it
      // is square where OFP's free end is, and is not listed; at 60° it is, except a
      // plain line's end inside a plain line's body, which hides the cut. A wall on a
      // wall is a T at any angle.
      id: 'joins/end-on-a-body',
      run (c) {
        const at = (degrees: number): [number, number] => [-4 * Math.cos(degrees * Math.PI / 180), -4 * Math.sin(degrees * Math.PI / 180)]
        const meeting = (host: JsonObject, end: JsonObject, degrees: number): JsonObject => drawing({
          points: [point('p-ObHostS001', 0, -3), point('p-ObHostN001', 0, 3), point('p-ObFar00001', ...at(degrees)), point('p-ObEnd00001', 0, 0)],
          lines: [{ id: 'l-ObHost0001', type: 'line', start: 'p-ObHostS001', end: 'p-ObHostN001', draft: false, ...host }, { id: 'l-ObEnd00001', type: 'line', start: 'p-ObFar00001', end: 'p-ObEnd00001', draft: false, ...end }]
        })
        const wallFields = { lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1 }
        const lineFields = { lineType: 'line', outsideWidth: 0.1, insideWidth: 0.1 }
        for (const [what, host, end, degrees, listed] of [
          ['a wall at a right angle on a plain line', lineFields, wallFields, 0, []],
          ['a wall at 60° on a plain line', lineFields, wallFields, 60, ['l-ObEnd00001']],
          ['a plain line at a right angle on a wall', wallFields, lineFields, 0, []],
          ['a plain line at 60° on a wall', wallFields, lineFields, 60, ['l-ObEnd00001']],
          ['a plain line at 60° inside a plain line', lineFields, lineFields, 60, []]
        ] as [string, JsonObject, JsonObject, number, string[]][]) {
          const r = exporting(meeting(host, end, degrees), what)
          check(show(corners(r)) === show(listed), `${what}: wall corners ${show(corners(r))}`)
          c.count(1)
        }
      }
    },
    {
      // A wall end with an ending is square at its own end, on another wall's body or a
      // plain line's as anywhere, which is what OFP draws with no connection: neither the
      // wall nor its dimension is listed. A wall draws no marker for any of the five
      // endings and reads no size or aspect for one, so none of them is listed either.
      // (A plain line with width is listed as raised in 3D, which is not about the end.)
      id: 'joins/ending-on-a-body',
      run (c) {
        const listed = (f: JsonObject): Record<string, string[]> => Object.fromEntries([...partialExport(f).listed].filter(([k]) => k !== 'thick lines in 3D').map(([k, ids]) => [k, [...ids]]))
        const onBody = (host: JsonObject, ending: string): JsonObject => drawing({
          points: [point('p-EbHostS001', 0, -3), point('p-EbHostN001', 0, 3), point('p-EbFar00001', -4, 0), point('p-EbEnd00001', 0, 0)],
          lines: [{ id: 'l-EbHost0001', type: 'line', start: 'p-EbHostS001', end: 'p-EbHostN001', draft: false, ...host },
            { id: 'l-EbWall0001', type: 'line', start: 'p-EbFar00001', end: 'p-EbEnd00001', draft: false, lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1, endEnding: ending, endingSize: 2, endingAspect: 0.5, showPrimaryLength: 'always' }]
        })
        for (const ending of ['stub', 'closedArrow', 'hollowArrow', 'openArrow', 'radiused']) {
          for (const [what, host] of [['a wall', { lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1 }], ['a plain line', { lineType: 'line', outsideWidth: 0.1, insideWidth: 0.1 }]] as [string, JsonObject][]) {
            const got = listed(onBody(host, ending))
            check(show(got) === show({}), `${ending} on ${what}'s body: listed ${show(got)}`)
            const other = exporting(onBody(host, ending), `${ending} on ${what}'s body`).report.sections[1].lines.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? [])
            check(!other.includes('l-EbWall0001'), `${ending} on ${what}'s body: listed as other detail`)
            c.count(1)
          }
        }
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
      // Which lines "wall corners" lists, as the partial export counts them: a wall
      // meeting a plain line is reported where SimpleDraw's cut is not square. A
      // perpendicular plain line with width moves the wall's faces (one trimmed,
      // one extended), so it is reported, as a perpendicular hairline is not; a
      // skew plain line is reported unless its end there has an ending, which cuts
      // the wall square. The wall's own end decides which of its faces is trimmed: a
      // 0.2 m wall meeting a plain line 0.3 m wide at a right angle has its 0.3 m face
      // trimmed by 0.3 m when the line runs north (whole offset √(0.3² + 0.3²) =
      // 0.424 m, past the wall's 0.2 m, so cut square and not reported), and extended
      // by as much when it runs south (under 7.5 × 0.3 m, so mitred and reported).
      id: 'joins/plain-line-ends',
      run (c) {
        const withLine = (x: number, y: number, extra: JsonObject = {}, length = 4): JsonObject => drawing({
          points: [point('p-PlStart001', -length, 0), point('p-PlCorner01', 0, 0), point('p-PlLineEnd1', x, y)],
          lines: [externalWall('l-PlWall0001', 'p-PlStart001', 'p-PlCorner01'), { id: 'l-PlLine0001', type: 'line', start: 'p-PlCorner01', end: 'p-PlLineEnd1', draft: false, lineType: 'line', ...extra }]
        })
        const listed = (f: JsonObject): string[] => [...(partialExport(f).listed.get('wall corners') ?? [])]
        const cases: [string, JsonObject, string[]][] = [
          ['a perpendicular plain line 0.1 m wide', withLine(0, 3, { outsideWidth: 0.1 }), ['l-PlWall0001', 'l-PlLine0001']],
          ['a perpendicular plain line 0.1 m wide each side', withLine(0, 3, { outsideWidth: 0.1, insideWidth: 0.1 }), ['l-PlWall0001', 'l-PlLine0001']],
          ['a skew plain line', withLine(2, 3), ['l-PlWall0001']],
          ['a skew plain line with an ending at the wall', withLine(2, 3, { startEnding: 'closedArrow' }), []],
          ['a skew plain line with an ending at its far end', withLine(2, 3, { endEnding: 'closedArrow' }), ['l-PlWall0001']],
          ['a 0.2 m wall, the plain line running north', withLine(0, 3, { outsideWidth: 0.3 }, 0.2), ['l-PlLine0001']],
          ['a 0.2 m wall, the plain line running south', withLine(0, -3, { outsideWidth: 0.3 }, 0.2), ['l-PlWall0001', 'l-PlLine0001']]
        ]
        for (const [what, f, want] of cases) {
          check(show(listed(f)) === show(want), `${what}: ${show(listed(f))}`)
          c.count(1)
        }
      }
    },
    {
      // P20 in floating point: 0.1 + 0.05 is 0.15000000000000002, and is internal,
      // both when another tool writes such a wall and when SimpleDraw stores one;
      // 0.1 + 0.0500001 is external.
      id: 'tolerance/p20/sum-inexact',
      run (c) {
        const other = (right: number): JsonObject => importing(JSON.stringify({ openfloorplan: '0.0.1', walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: right }] }), `another tool's 0.1 + ${right} m wall`).simpledraw
        check(linesOf(other(0.05))[0]?.lineType === 'internalWall', `0.1 + 0.05: ${show(linesOf(other(0.05)))}`)
        check(linesOf(other(0.0500001))[0]?.lineType === 'externalWall', `0.1 + 0.0500001: ${show(linesOf(other(0.0500001)))}`)
        const r = exporting(drawing({
          points: [point('p-PsStart001', 0, 0), point('p-PsEnd00001', 4, 0)],
          lines: [{ id: 'l-PsWall0001', type: 'line', start: 'p-PsStart001', end: 'p-PsEnd00001', draft: false, lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.05 }]
        }), 'an internal wall 0.1 + 0.05 m')
        const res = residueOf(walls(r.ofp)[0])
        check(!Object.keys(res?.set ?? {}).some(k => k.endsWith('/lineType')), `the residue restores the type: ${show(res)}`)
        c.count(3)
      }
    },
    {
      // A wall is of no length when its ends are within 1e-6 m: exactly 1e-6 m
      // apart, it has no core form and is held; 2e-6 m apart, it is a wall.
      id: 'tolerance/zero-length',
      run (c) {
        const short = (x: number): ExportResult => exporting(drawing({
          points: [point('p-ZlStart001', 0, 0), point('p-ZlEnd00001', x, 0)],
          lines: [externalWall('l-ZlWall0001', 'p-ZlStart001', 'p-ZlEnd00001')]
        }), `a wall ${x} m long`)
        check(walls(short(1e-6).ofp).length === 0, `1e-6 m: ${show(walls(short(1e-6).ofp))}`)
        check(show(walls(short(2e-6).ofp).map(w => w.id)) === show(['l-ZlWall0001']), `2e-6 m: ${show(walls(short(2e-6).ofp))}`)
        c.count(2)
      }
    },
    {
      // A width that is not a number of 0 or more is read as 0 in core, and the
      // stored value comes back through the residue.
      id: 'walls/negative-width',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-NwStart001', 0, 0), point('p-NwEnd00001', 4, 0)],
          lines: [externalWall('l-NwWall0001', 'p-NwStart001', 'p-NwEnd00001', { outsideWidth: -0.3, insideWidth: 0.2 })]
        }), 'a wall with a negative width')
        const w = walls(r.ofp)[0]
        check(w.leftWidth === 0 && w.rightWidth === 0.2, `core widths ${show([w.leftWidth, w.rightWidth])}`)
        c.count(1)
      }
    },
    {
      // Another tool's wall drawn in front of items (a band above `items`) is
      // rebuilt with `displayLayer: front`; one in the `items` band itself is not.
      id: 'walls/front-band',
      run (c) {
        const layer = (band: string): unknown => linesOf(importing(JSON.stringify({
          openfloorplan: '0.0.1', walls: [{ id: 'w-1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, stacking: { band } }]
        }), `a wall in band ${band}`).simpledraw)[0]?.displayLayer
        check(layer('items') === undefined, `items: ${show(layer('items'))}`)
        check(layer('worktops') === 'front', `worktops: ${show(layer('worktops'))}`)
        check(layer('walls') === undefined, `walls: ${show(layer('walls'))}`)
        c.count(3)
      }
    },
    {
      // Colours: another tool's label with no fill is rebuilt black as the text tool
      // writes it, `#000000`; a wall colour with an alpha byte is one the app draws
      // white, so its core stroke is white.
      id: 'colour/defaults-and-alpha',
      run (c) {
        const back = importing(JSON.stringify({ openfloorplan: '0.0.1', labels: [{ id: 'l', text: 'Hall', size: 0.2, position: [1, 2] }] }), 'a label with no fill')
        check(textsOf(back.simpledraw)[0]?.color === '#000000', `the text's colour: ${show(textsOf(back.simpledraw)[0])}`)
        const r = exporting(drawing({
          points: [point('p-CaStart001', 0, 0), point('p-CaEnd00001', 4, 0)],
          lines: [externalWall('l-CaWall0001', 'p-CaStart001', 'p-CaEnd00001', { color: '#FF000080' })]
        }), 'a wall colour with an alpha byte')
        const style = walls(r.ofp)[0].style
        check(isJsonObject(style) && style.stroke === '#ffffff', `the wall's style: ${show(style)}`)
        c.count(2)
      }
    },
    {
      // A hex colour with an alpha is drawn white wherever a 2D colour is: a plain line
      // with width and a hairline, a text, a shape's outline and fill. A 3D colour drops
      // the alpha. A plain line with width draws its colour as a wall does, so an
      // `rgb()` there is its colour; on a hairline, which another shader draws, it is
      // not read, as before.
      id: 'colour/alpha-drawn-white',
      run (c) {
        const line = (id: string, y: number, color: string, width: number): JsonObject =>
          ({ id, type: 'line', start: `p-${id.slice(2)}S`, end: `p-${id.slice(2)}E`, draft: false, lineType: 'line', color, ...(width > 0 ? { outsideWidth: width } : {}) })
        const lines: [string, string, number, string | undefined][] = [
          ['l-AwWide0001', '#ff000080', 0.1, '#ffffff'],
          ['l-AwHair0001', '#ff000080', 0, '#ffffff'],
          ['l-AwWide0002', '#f008', 0.1, '#ffffff'],
          ['l-AwWide0003', 'rgb(255,0,0)', 0.1, '#ff0000'],
          ['l-AwHair0003', 'rgb(255,0,0)', 0, undefined],
          ['l-AwWide0004', '#ff0000', 0.1, '#ff0000']
        ]
        const r = exporting(drawing({
          points: lines.flatMap(([id], i) => [point(`p-${id.slice(2)}S`, 0, i), point(`p-${id.slice(2)}E`, 3, i)]),
          lines: lines.map(([id, color, width], i) => line(id, i, color, width)),
          texts: [text('t-AwText0001', { color: '#ff000080' })],
          items: [{ id: 'i-AwShape001', type: 'item', itemType: 'oblong', x: 6, y: 6, angle: 0, width: 2, length: 1, draft: false, itemAttributes: { lineWidth: 0.02, strokeColor: '#00ff0080', fillColor: '#0000ff80', fillOpacity: 1 } },
            { id: 'i-AwUnit0001', type: 'item', itemType: 'kitchenCabinet', x: -6, y: -6, angle: 0, width: 0.6, length: 0.6, draft: false, itemAttributes: { doors: 1, colors3d: { door: '#ff000080' } } }]
        }), 'colours with an alpha')
        const shapes = (r.ofp.shapes ?? []) as JsonObject[]
        for (const [id, , , want] of lines) {
          // Each line is a chain of one, whose shape has the line's id.
          const style = shapes.find(x => x.id === id)?.style as JsonObject | undefined
          check(style?.stroke === want, `${id}: the stroke is ${show(style?.stroke)}, not ${show(want)}`)
          c.count(1)
        }
        const label = ((r.ofp.labels ?? []) as JsonObject[])[0]
        check((label?.style as JsonObject | undefined)?.fill === '#ffffff', `the text: ${show(label)}`)
        const box = shapes.find(x => x.id === 'i-AwShape001')
        const boxStyle = box?.style as JsonObject | undefined
        check(boxStyle?.stroke === '#ffffff' && boxStyle.fill === '#ffffff', `the shape: ${show(box)}`)
        const unit = ((r.ofp.items ?? []) as JsonObject[]).find(x => x.id === 'i-AwUnit0001')
        check((unit?.finish as JsonObject | undefined)?.color === '#ff0000', `the unit's 3D colour: ${show(unit)}`)
        c.count(3)
      }
    },
    {
      // A wall's colour as the app draws its body: a hex colour of three or six digits,
      // a name, a comma-separated `rgb()` or `rgba()` of integers or integer
      // percentages, and `hsl()` or `hsla()` give that colour (alpha dropped, each
      // channel rounded to the nearest, halves up, a component above its range
      // limited to it); a space-separated or decimal form, mixed units, a hex colour
      // with an alpha, and a number draw white; null is no colour, drawn black as an
      // absent one is. The value is read as the app's style string reads it: the text
      // before the first `;`, trimmed, and of a functional form what runs to its first
      // `)`. Text after a `;` was not traced: holding a `:`, it is white, and without one
      // the text before is read; either way it is listed.
      // A colour that is truthy and not a string stops SimpleDraw's render pass, and is
      // listed under line colours, unless the wall is in front, where the drawing order
      // does not read it; 0 and false do not stop it, and are other detail. A form
      // core carries exactly (a hex, a name, `rgb()` and `hsl()` with no alpha, null,
      // with spaces round them) is not listed as other SimpleDraw-only detail; one with
      // an alpha, or drawn white because the app cannot read it, is. A half is a real
      // half: three of the HSL forms have a channel that floating point puts just below
      // it.
      id: 'colour/wall-forms',
      run (c) {
        const forms: [string, Json, string | undefined, 'none' | 'other' | 'colours', JsonObject?][] = [
          ['a six-digit hex', '#1A2B3C', '#1a2b3c', 'none'],
          ['a three-digit hex', '#F00', '#ff0000', 'none'],
          ['a name, in any case', 'Red', '#ff0000', 'none'],
          ['rgb of integers', 'rgb(255,0,0)', '#ff0000', 'none'],
          ['rgb with spaces round the commas', 'rgb( 0 , 128 , 255 )', '#0080ff', 'none'],
          ['rgba, alpha dropped', 'rgba(0,128,255,0.5)', '#0080ff', 'other'],
          ['rgb above 255', 'rgb(300,0,0)', '#ff0000', 'none'],
          ['rgb of percentages', 'rgb(10%,20%,30%)', '#1a334d', 'none'],
          ['rgb of percentages, a half rounded up', 'rgb(100%,0%,50%)', '#ff0080', 'none'],
          ['rgb above 100%', 'rgb(150%,0%,0%)', '#ff0000', 'none'],
          ['rgb split by spaces', 'rgb(255 0 0)', '#ffffff', 'other'],
          ['rgb of decimals', 'rgb(1.5,0,0)', '#ffffff', 'other'],
          ['rgb mixing units', 'rgb(10%,20,30)', '#ffffff', 'other'],
          ['rgb of two components', 'rgb(1,2)', '#ffffff', 'other'],
          ['hsl red', 'hsl(0,100%,50%)', '#ff0000', 'none'],
          ['hsl blue', 'hsl(240,100%,50%)', '#0000ff', 'none'],
          ['hsl dark green, a half rounded up', 'hsl(120,100%,25%)', '#008000', 'none'],
          ['hsl grey, a half rounded up', 'hsl(0,0%,50%)', '#808080', 'none'],
          ['hsl with a hue past 360', 'hsl(480,100%,50%)', '#00ff00', 'none'],
          ['hsl with a hue of three turns', 'hsl(1080,100%,50%)', '#ff0000', 'none'],
          ['hsl lighter than half, fully saturated', 'hsl(0,100%,70%)', '#ff6666', 'none'],
          ['hsl lighter than half, a channel rounded down', 'hsl(0,50%,75%)', '#df9f9f', 'none'],
          ['hsl darker than half, a channel rounded up', 'hsl(0,50%,25%)', '#602020', 'none'],
          ['hsl with a channel exactly a half, rounded up', 'hsl(30,100%,50%)', '#ff8000', 'none'],
          ['hsl darker than half, each channel exactly a half', 'hsl(0,50%,20%)', '#4d1a1a', 'none'],
          ['hsl lighter than half, two channels exactly a half', 'hsl(0,100%,95%)', '#ffe6e6', 'none'],
          ['hsla, alpha dropped', 'hsla(0,100%,50%,0.3)', '#ff0000', 'other'],
          ['hsl split by spaces', 'hsl(0 100% 50%)', '#ffffff', 'other'],
          ['hsl without percentages', 'hsl(0,100,50)', '#ffffff', 'other'],
          ['hex with an alpha', '#ff000080', '#ffffff', 'other'],
          ['short hex with an alpha', '#f008', '#ffffff', 'other'],
          ['a name that is no colour', 'notacolour', '#ffffff', 'other'],
          ['null', null, undefined, 'none'],
          ['a number', 255, '#ffffff', 'colours'],
          ['rgb with a space after it', 'rgb(255,0,0) ', '#ff0000', 'none'],
          ['rgb with a semicolon after it', 'rgb(255,0,0);', '#ff0000', 'none'],
          ['rgb with spaces before it', '  rgb(255,0,0)', '#ff0000', 'none'],
          ['rgb with a word after it', 'rgb(255,0,0) foo', '#ff0000', 'none'],
          ['a name with a space before it', ' red', '#ff0000', 'none'],
          ['a hex with a space after it', '#ff0000 ', '#ff0000', 'none'],
          ['a name, then a semicolon and more with no colon', 'red; x', '#ff0000', 'other'],
          ['a name, then a semicolon and a property', 'red; opacity: 0.5', '#ffffff', 'other'],
          ['true', true, '#ffffff', 'colours'],
          ['an empty list', [], '#ffffff', 'colours'],
          ['an object', {}, '#ffffff', 'colours'],
          ['a list of a name', ['red'], '#ffffff', 'colours'],
          ['the number 0', 0, '#ffffff', 'other'],
          ['false', false, '#ffffff', 'other'],
          ['a number on a wall in front', 255, '#ffffff', 'other', { displayLayer: 'front' }],
          ['true on a wall in front', true, '#ffffff', 'other', { displayLayer: 'front' }]
        ]
        const lines = forms.map(([, color, , , extra], i) => externalWall(`l-WfWall${String(i).padStart(4, '0')}`, `p-WfS${String(i).padStart(5, '0')}`, `p-WfE${String(i).padStart(5, '0')}`, { color, ...extra }))
        const r = exporting(drawing({
          points: forms.flatMap((_, i) => [point(`p-WfS${String(i).padStart(5, '0')}`, 0, i * 2), point(`p-WfE${String(i).padStart(5, '0')}`, 3, i * 2)]),
          lines
        }), 'a wall in each colour form')
        const back = importing(r.ofp, 'the walls in each colour form')
        forms.forEach(([what, stored, want], i) => {
          const w = wall(r.ofp, `l-WfWall${String(i).padStart(4, '0')}`)
          const stroke = isJsonObject(w.style) ? w.style.stroke : undefined
          check(stroke === want, `${what}: the stroke is ${show(stroke)}, not ${show(want)}`)
          const line = linesOf(back.simpledraw).find(l => l.id === `l-WfWall${String(i).padStart(4, '0')}`)
          check(line !== undefined && show(line.color ?? null) === show(stored), `${what}: comes back as ${show(line?.color)}, not ${show(stored)}`)
        })
        const listed = r.report.sections[1].lines.filter(l => l.text.includes('with a colour that is not text')).flatMap(l => l.ids ?? [])
        const other = r.report.sections[1].lines.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? [])
        const n = forms.filter(f => f[3] === 'colours').length
        check(r.report.sections[1].lines.some(l => l.text === `${n} ${STOPS_MANY}`), `the line: ${show(r.report.sections[1].lines.map(l => l.text))}`)
        forms.forEach(([what, , , where], i) => {
          const id = `l-WfWall${String(i).padStart(4, '0')}`
          check(other.includes(id) === (where === 'other'), `${what}: ${where === 'other' ? 'not ' : ''}listed as other SimpleDraw-only detail`)
          check(listed.includes(id) === (where === 'colours'), `${what}: ${where === 'colours' ? 'not ' : ''}listed under line colours`)
        })
        const one = exporting(drawing({ points: [point('p-WfOneS0001', 0, 0), point('p-WfOneE0001', 3, 0)], lines: [externalWall('l-WfOne00001', 'p-WfOneS0001', 'p-WfOneE0001', { color: true })] }), 'one wall whose colour is true')
        check(one.report.sections[1].lines.some(l => l.text === `1 ${STOPS_ONE}`), `one: the line: ${show(one.report.sections[1].lines.map(l => l.text))}`)
        c.count(forms.length + 1)
      }
    },
    {
      // The drawing order's key is worked out for every line before it is drawn, whatever
      // its type, and for every curve (inferred by SimpleDraw's maker, listed as the safe
      // side): a colour that is truthy and not text stops the render pass at a plain line
      // with width, a hairline, a line of no length or of a type SimpleDraw does not know,
      // and a curve, as at a wall, and each is listed on the same line, unless in front.
      // 0 and false do not stop it.
      id: 'colour/lines-stop-drawing',
      run (c) {
        const plain = (extra: JsonObject): JsonObject => ({ lineType: 'line', ...extra })
        const thick = (extra: JsonObject): JsonObject => plain({ outsideWidth: 0.1, insideWidth: 0.1, ...extra })
        const forms: [string, 'line' | 'curve', JsonObject, boolean, number?][] = [
          ['a wall, a number', 'line', { lineType: 'externalWall', outsideWidth: 0.3, color: 255 }, true],
          ['a plain line with width, true', 'line', thick({ color: true }), true],
          ['a plain line with width, a number', 'line', thick({ color: 7 }), true],
          ['a plain line with width, a list', 'line', thick({ color: [] }), true],
          ['a plain line with width, an object', 'line', thick({ color: {} }), true],
          ['a plain line with width, at the back', 'line', thick({ color: true, displayLayer: 'back' }), true],
          ['a plain line with width, in front', 'line', thick({ color: true, displayLayer: 'front' }), false],
          ['a hairline, true', 'line', plain({ color: true }), true],
          ['a hairline, a number', 'line', plain({ color: 255 }), true],
          ['a hairline, 0', 'line', plain({ color: 0 }), false],
          ['a hairline, false', 'line', plain({ color: false }), false],
          ['a hairline, text', 'line', plain({ color: '#ff0000' }), false],
          ['a hairline, in front', 'line', plain({ color: 255, displayLayer: 'front' }), false],
          ['a plain line of no length', 'line', thick({ color: true }), true, 0],
          ['a line of a type SimpleDraw does not know', 'line', { lineType: 'fence', color: true }, true],
          ['a curve, a number', 'curve', { color: 255 }, true],
          ['a curve, a list', 'curve', { color: ['red'], displayLayer: 'back' }, true],
          ['a curve, text', 'curve', { color: '#00ff00' }, false],
          ['a curve, in front', 'curve', { color: true, displayLayer: 'front' }, false]
        ]
        const pad = (i: number): string => String(i).padStart(4, '0')
        const points = forms.flatMap(([, , , , len], i) => [point(`p-LsS${pad(i)}00`, 0, i * 2), point(`p-LsE${pad(i)}00`, len ?? 3, i * 2)])
        const id = (kind: string, i: number): string => `${kind === 'curve' ? 'c' : 'l'}-Ls${pad(i)}000`
        const lines = forms.flatMap(([, kind, extra], i) => (kind === 'line' ? [{ id: id(kind, i), type: 'line', start: `p-LsS${pad(i)}00`, end: `p-LsE${pad(i)}00`, draft: false, ...extra }] : []))
        const curves = forms.flatMap(([, kind, extra], i) => (kind === 'curve' ? [{ id: id(kind, i), type: 'curve', points: [`p-LsS${pad(i)}00`, `p-LsE${pad(i)}00`], draft: false, ...extra }] : []))
        const r = exporting(drawing({ points, lines, curves }), 'a line or curve in each colour')
        const kept = r.report.sections[1].lines
        const listed = kept.filter(l => l.text.includes('with a colour that is not text')).flatMap(l => l.ids ?? [])
        const other = kept.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? [])
        const n = forms.filter(f => f[3]).length
        check(kept.some(l => l.text === `${n} ${STOPS_MANY}`), `the line: ${show(kept.map(l => l.text))}`)
        forms.forEach(([what, kind, , stops], i) => {
          check(listed.includes(id(kind, i)) === stops, `${what}: ${stops ? 'not ' : ''}listed as stopping SimpleDraw's drawing`)
          // Listed there, a converted line is not other detail as well; one held whole is.
          if (stops && !what.includes('does not know') && !what.includes('no length')) check(!other.includes(id(kind, i)), `${what}: also listed as other SimpleDraw-only detail`)
        })
        // A best-effort export lists the same, though it holds whole, without converting, a
        // line of a type this converter does not convert.
        const best = exporting(drawing({ points, lines, curves }), 'the same, best effort', { bestEffort: true })
        const bestListed = best.report.sections.flatMap(s => s.lines).filter(l => l.text.includes('with a colour that is not text')).flatMap(l => l.ids ?? [])
        check(show([...bestListed].sort()) === show([...listed].sort()), `best effort lists ${show(bestListed)}, the whole-file export ${show(listed)}`)
        for (const [what, el] of [
          ['one hairline', { id: 'l-LsOne00001', type: 'line', start: 'p-LsOneS0001', end: 'p-LsOneE0001', draft: false, lineType: 'line', color: true }],
          ['one curve', { id: 'c-LsOne00001', type: 'curve', points: ['p-LsOneS0001', 'p-LsOneE0001'], draft: false, color: 3 }]
        ] as [string, JsonObject][]) {
          const one = exporting(drawing({ points: [point('p-LsOneS0001', 0, 0), point('p-LsOneE0001', 3, 0)], ...(el.type === 'curve' ? { curves: [el] } : { lines: [el] }) }), what)
          check(one.report.sections[1].lines.some(l => l.text === `1 ${STOPS_ONE}` && show(l.ids) === show([el.id])), `${what}: the line: ${show(one.report.sections[1].lines)}`)
        }
        c.count(forms.length + 3)
      }
    },
    {
      // Text fields: a rotation is rounded to 0.001° (0.1 rad is 354.270422…° the
      // other way, so 354.27), and a label's size follows the longest line counted
      // in UTF-16 code units (one emoji is two), by the format's text size rule,
      // computed here.
      id: 'text/rotation-and-size',
      run (c) {
        const r = exporting(drawing({ texts: [text('t-TrAngle001', { angle: 0.1 }), text('t-TrEmoji001', { content: '\u{1F600}', fontSize: 0.1 })] }), 'two texts')
        const label = (id: string): JsonObject => ((r.ofp.labels ?? []) as JsonObject[]).find(l => l.id === id)!
        check(label('t-TrAngle001').rotation === 354.27, `rotation ${show(label('t-TrAngle001').rotation)}`)
        const size = 0.1 * (42 / 23.583984375) * (1.6 * 2) / (1.6 * 2 + 0.5)
        check(label('t-TrEmoji001').size === size, `size ${show(label('t-TrEmoji001').size)}, not ${size}`)
        c.count(2)
      }
    },
    {
      // Another tool's corner: ends within 1e-6 m share a point unmoved; ends further
      // apart are joined, each moving along its own wall to where the walls' lines
      // cross, when neither moves more than the 0.5 m join limit (0.3 m, 2e-6 m), so
      // they too come back on three points; ends 0.6 m apart stay apart, on four.
      // Ends closer than 0.01 m are joined too, since no residue of SimpleDraw's says
      // they were its own corner.
      id: 'rebuild/corner-apart',
      run (c) {
        for (const [gap, want] of [[0.6, 4], [0.3, 3], [0.01 - 1e-4, 3], [2e-6, 3], [5e-7, 3]] as const) {
          const back = importing(JSON.stringify({
            openfloorplan: '0.0.1',
            walls: [
              { id: 'w-a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 },
              { id: 'w-b', start: [4 + gap, 0], end: [4 + gap, 4], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'w-a', toEnd: 'end' }] }
            ]
          }), `a corner whose ends are ${gap} m apart`)
          const points = (data(back.simpledraw).points ?? []) as JsonObject[]
          check(points.length === want && new Set(linesOf(back.simpledraw).flatMap(l => [l.start, l.end])).size === want, `${gap} m apart: points ${show(points)}`)
          c.count(1)
        }
      }
    },
    {
      // Another tool's walls whose ends lie within 0.01 m with no connection, or with a T
      // beside a third wall's end: SimpleDraw mitres each end with the first end within
      // 0.01 m, before any T, so it draws a corner the file does not state, and drops the
      // T. Nothing moves; the corner is listed on the later wall, and the T as one
      // SimpleDraw draws unjoined where the end, cut as SimpleDraw cuts it, leaves the
      // host's outline. Ends 0.0101 m apart are free in both.
      id: 'rebuild/ends-within-reach-unstated',
      run (c) {
        const ofpWall = (id: string, start: [number, number], end: [number, number], extra: JsonObject = {}): JsonObject => ({ id, start, end, leftWidth: 0.1, rightWidth: 0.1, ...extra })
        const lines = (r: { notes: { lines: { key: string, id?: string }[] } }, key: string): string[] => r.notes.lines.filter(l => l.key === key).map(l => l.id ?? '?')
        const cases: [string, JsonObject[], Record<string, string[]>][] = [
          ['two ends 0.006 m apart at a right angle', [ofpWall('wd', [0, 5], [4, 5]), ofpWall('we', [4.006, 5], [4.006, 8])], { 'corner-unstated': ['we'] }],
          ['two ends 0.005 m apart at a slant', [ofpWall('wa', [0, 0], [4, 0]), ofpWall('wb', [4.005, 0.002], [6, 3])], { 'corner-unstated': ['wb'] }],
          ['two ends 0.0101 m apart', [ofpWall('wd', [0, 5], [4, 5]), ofpWall('we', [4.0101, 5], [4.0101, 8])], {}],
          ['a T beside a third wall\'s end, 0.005 m away', [ofpWall('h', [0, 0], [4, 0]), ofpWall('t', [2, 0], [2, 3], { connections: [{ at: 'start', to: 'h' }] }), ofpWall('x', [2.005, 0], [5, -3])],
            { 'corner-unstated': ['x'], 't-unjoined': ['t'], 'twist-kept': ['x'] }]
        ]
        for (const [what, walls, want] of cases) {
          const r = importing(JSON.stringify({ openfloorplan: '0.0.1', walls }), what)
          const got = Object.fromEntries(['corner-unstated', 't-unjoined', 'twist-kept', 'corner-joined', 'corner-too-far'].map(k => [k, lines(r, k)]).filter(([, ids]) => ids.length > 0))
          check(show(got) === show(want), `${what}: ${show(got)}`)
          const points = (data(r.simpledraw).points ?? []) as JsonObject[]
          check(points.length === walls.length * 2, `${what}: ${points.length} points, so an end moved`)
          c.count(1)
        }
      }
    },
    {
      // SimpleDraw tests 0.01 m on the coordinates the file holds, which the canvas move has
      // rounded to 0.0001 m, so ends about 0.01 m apart are judged as written: a pair under it
      // in OFP and at it once moved is not joined, and the reverse is. Each report's corners
      // agree with the joins worked out on the file written.
      id: 'rebuild/ends-judged-as-written',
      run (c) {
        const ofpWall = (id: string, start: [number, number], end: [number, number]): JsonObject => ({ id, start, end, leftWidth: 0.1, rightWidth: 0.1 })
        const cases: [string, JsonObject[], string[]][] = [
          ['0.01 m apart in OFP, under it once moved', [ofpWall('w0', [-2.3, 6.51], [0.7, 6.51]), ofpWall('w1', [0.71, 6.51], [0.71, 9.51]), ofpWall('w2', [9.7, 13.51], [10.2, 13.51])], ['w1']],
          ['under 0.01 m in OFP, 0.01 m once moved', [ofpWall('wa', [5.41, 3.42], [8.41, 3.42]), ofpWall('wb', [8.42, 3.42], [8.42, 6.42])], []],
          ['under 0.01 m by 2e-6 m in OFP, 0.01 m once rounded', [ofpWall('A', [0, 0.01], [3, 0.01]), ofpWall('B', [0, 3], [0, 0.000002])], []]
        ]
        for (const [what, ws, want] of cases) {
          const r = importing(JSON.stringify({ openfloorplan: '0.0.1', walls: ws }), what)
          const got = r.notes.lines.filter(l => l.key === 'corner-unstated').map(l => l.id ?? '?')
          const joins = wallJoins(r.simpledraw)
          const drawn = [...joins.connections].flatMap(([id, cs]) => cs.filter(x => x.toEnd !== undefined).map(x => [`${id}:${x.at}`, `${x.to}:${x.toEnd}`].sort().join('|')))
          check(show(got) === show(want) && new Set(drawn).size === want.length, `${what}: listed ${show(got)}, the file written joins ${show([...new Set(drawn)])}`)
          c.count(1)
        }
      }
    },
    {
      // SimpleDraw takes the first end within 0.01 m in the order the lines are written,
      // so the import works its joins out in that order: SimpleDraw's own drawing of three
      // ends within reach comes back in its own order, whatever order another tool put the
      // walls in, and nothing is listed for joins that are as the export wrote them.
      id: 'rebuild/joins-as-written',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-JwA0', -3, 0), point('p-JwA1', 0, 0), point('p-JwB0', 0.006, 0), point('p-JwB1', 0.006, -3), point('p-JwC0', 0.003, 0.004), point('p-JwC1', 0.003, 3)],
          lines: [externalWall('l-JwWallA01', 'p-JwA0', 'p-JwA1', { outsideWidth: 0.2 }), externalWall('l-JwWallB01', 'p-JwB0', 'p-JwB1', { outsideWidth: 0.2 }),
            { id: 'l-JwWallC01', type: 'line', start: 'p-JwC0', end: 'p-JwC1', draft: false, lineType: 'internalWall', outsideWidth: 0.05, insideWidth: 0.05 }]
        }), 'three ends within reach')
        for (const [what, order] of [['as exported', [0, 1, 2]], ['the walls reordered', [2, 0, 1]], ['the walls reversed', [2, 1, 0]]] as const) {
          const doc = clone(r.ofp)
          doc.walls = order.map(i => walls(r.ofp)[i])
          const back = importing(JSON.stringify(doc), what)
          check(show(linesOf(back.simpledraw).map(l => l.id)) === show(['l-JwWallA01', 'l-JwWallB01', 'l-JwWallC01']), `${what}: lines ${show(linesOf(back.simpledraw).map(l => l.id))}`)
          const joins = back.notes.lines.filter(l => /corner|wall-end|t-/.test(l.key))
          check(joins.length === 0, `${what}: ${show(joins)}`)
          c.count(1)
        }
      }
    },
    {
      // Claims on ids (the import's id rule): an id a residue that applies gives
      // back is that residue's, so another tool's label with that id gets a new
      // one; and a new id is clear of every claim, so a hashed id that another
      // element holds as its own takes the clash suffix (computed here).
      id: 'rebuild/id-claims',
      run (c) {
        const r = exporting(drawing({
          points: [point('p-IcStart001', 0, 0), point('p-IcEnd00001', 4, 0)],
          lines: [externalWall('l-IcWall0001', 'p-IcStart001', 'p-IcEnd00001')]
        }), 'one wall')
        const doc = clone(r.ofp)
        const res = (walls(doc)[0].extensions as JsonObject).simpledraw as JsonObject
        const fromResidue = text('t-IcClaimed1', { content: 'From the residue' })
        res.set = { ...(isJsonObject(res.set) ? res.set : {}), '/t-IcClaimed1': fromResidue }
        doc.labels = [{ id: 't-IcClaimed1', text: 'Another tool', size: 0.2, position: [3, 3] }]
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const got = textsOf(back.simpledraw).map(t => [t.id, t.content])
        check(show(got.slice().sort()) === show([[hash('t', 't-IcClaimed1'), 'Another tool'], ['t-IcClaimed1', 'From the residue']].sort()) && back.notes.failed.length === 0,
          `texts ${show(got)}, failed ${show(back.notes.failed)}`)

        const held = hash('t', 't-abc')
        const clash = importing(JSON.stringify({
          openfloorplan: '0.0.1',
          labels: [{ id: 't-abc', text: 'First', size: 0.2, position: [1, 1] }, { id: held, text: 'Second', size: 0.2, position: [2, 2] }]
        }), 'a label whose hashed id another label holds')
        const ids = textsOf(clash.simpledraw).map(t => [t.id, t.content])
        check(show(ids.slice().sort()) === show([[hash('t', 't-abc#2'), 'First'], [held, 'Second']].sort()), `texts ${show(ids)}`)
        c.count(2)
      }
    },
    {
      // A wall's stored value that SimpleDraw draws the same as the rebuilt one is
      // not reported: a width of 0 written out (the app stores 0 by leaving the key
      // out), and a colour naming the rebuilt colour in another case or form. A
      // colour with an alpha byte, and a negative width, still reach the catch-all.
      id: 'report/export/wall-same-value',
      run (c) {
        const other = (extra: JsonObject): string[] => {
          const r = exporting(drawing({
            points: [point('p-SvStart001', 0, 0), point('p-SvEnd00001', 4, 0)],
            lines: [externalWall('l-SvWall0001', 'p-SvStart001', 'p-SvEnd00001', extra)]
          }), `a wall with ${show(extra)}`)
          return r.report.sections.flatMap(x => x.lines).filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? [])
        }
        for (const extra of [{ color: '#F00' }, { color: '#FF0000' }, { color: 'Red' }, { insideWidth: 0 }, { outsideWidth: 0, insideWidth: 0.2 }] as JsonObject[]) {
          check(other(extra).length === 0, `${show(extra)}: listed ${show(other(extra))}`)
          c.count(1)
        }
        for (const extra of [{ color: '#FF000080' }, { insideWidth: -0.1 }] as JsonObject[]) {
          check(show(other(extra)) === show(['l-SvWall0001']), `${show(extra)}: listed ${show(other(extra))}`)
          c.count(1)
        }
      }
    }
  ]
}
