// Walls, their points and joins, and plain texts: what the forward fixtures and
// samples whole at this step show beyond a round trip. The corner, the walls of no
// length and the mitre fallback written as the mapping says; P20's threshold both
// ways; the write-time check made to fail by dropping an element's residue entry,
// a shared point's entries, and `order`; and an edit another tool makes winning
// over the residue.

import crypto from 'node:crypto'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { partialExport } from '../../src/simpledraw/partial.ts'
import { toOfp, WriteCheckError } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'

const walls = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.walls) ? doc.walls : []) as JsonObject[]
const wall = (doc: JsonObject, id: string): JsonObject => {
  const w = walls(doc).find(x => x.id === id)
  if (w === undefined) fail(`no wall ${id} in ${show(walls(doc).map(x => x.id))}`)
  return w
}
const connections = (w: JsonObject): JsonObject[] => (Array.isArray(w.connections) ? w.connections : []) as JsonObject[]
const fileElements = (doc: JsonObject): JsonObject[] => {
  const ext = isJsonObject(doc.extensions) && isJsonObject(doc.extensions.simpledraw) ? doc.extensions.simpledraw : {}
  return (Array.isArray(ext.elements) ? ext.elements : []) as JsonObject[]
}
const counted = (r: ReturnType<typeof toOfp>, kind: string): string[] =>
  r.report.sections.flatMap(s => s.lines).filter(l => l.text.includes(kind)).flatMap(l => l.ids ?? [])

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}

// A drawing as the app saves one, with the elements given.
const drawing = (data: JsonObject): JsonObject => ({
  name: 'Walls', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const externalWall = (id: string, start: string, end: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3, ...extra })

// Two 5 m external walls meeting head to tail at (0, 0), the second turned by
// `degrees` from the first's direction.
function bend (degrees: number): JsonObject {
  const a = degrees * Math.PI / 180
  return drawing({
    points: [point('p-BendStart1', -5, 0), point('p-BendCorner', 0, 0), point('p-BendEnd001', 5 * Math.cos(a), 5 * Math.sin(a))],
    lines: [externalWall('l-BendWallA1', 'p-BendStart1', 'p-BendCorner'), externalWall('l-BendWallB1', 'p-BendCorner', 'p-BendEnd001')]
  })
}

export default function suite (s: SuiteContext): Case[] {
  const fixture = (c: Parameters<Case['run']>[0], id: string): JsonObject => c.parseJson(c.readText(`${FORWARD}/${id}.json`), id) as JsonObject
  const sample = (c: Parameters<Case['run']>[0], n: string): JsonObject => {
    const rel = samplePaths(s.root).get(n)
    if (rel === undefined) fail(`there is no sample ${n}`)
    return c.parseJson(c.readText(rel), rel) as JsonObject
  }

  // Exports `input` with `fault` applied to the finished document, and requires the
  // write-time check to stop it at a pointer into the element named.
  const stopped = (input: JsonObject, what: string, fault: (doc: JsonObject) => void, within: RegExp): void => {
    try {
      toOfp(input, { fault })
    } catch (e) {
      if (!(e instanceof WriteCheckError)) throw e
      check(e.pointer !== undefined && within.test(e.pointer), `${what}: stopped at ${show(e.pointer)}, not inside ${within}: ${e.message}`)
      return
    }
    fail(`${what}: the export wrote the file`)
  }

  return [
    {
      // The join rules no fixture covers on its own: two unshared ends meeting at
      // a right angle (a corner, nothing reported, unless they run head to head or tail
      // to tail, when both are reported exactly as two ends sharing a point are) and at
      // 60 degrees (a corner, both reported); three unshared ends at one place (the first
      // two in the file each other's first, a corner; the third mitred with the first,
      // which OFP cannot state, so reported); and, through the partial export, since
      // plain lines are converted later, a wall meeting a plain line (reported only where
      // the cut is not square at the point) and a wall's end on a plain line with width
      // at a right angle (square at its point in both, so not reported).
      id: 'joins/rules',
      run (c) {
        const two = (degrees: number, third = false): JsonObject => {
          const a = degrees * Math.PI / 180
          const pts = [point('p-TwoStartA1', -4, 0), point('p-TwoEndA001', 0, 0), point('p-TwoStartB1', 0, 0), point('p-TwoEndB001', 4 * Math.cos(a), 4 * Math.sin(a))]
          const ls = [externalWall('l-TwoWallA01', 'p-TwoStartA1', 'p-TwoEndA001'), externalWall('l-TwoWallB01', 'p-TwoStartB1', 'p-TwoEndB001')]
          if (third) { pts.push(point('p-TwoStartC1', -3, -3), point('p-TwoEndC001', 0, 0)); ls.push(externalWall('l-TwoWallC01', 'p-TwoStartC1', 'p-TwoEndC001')) }
          return drawing({ points: pts, lines: ls })
        }
        const right = exporting(two(90), 'two unshared ends at a right angle')
        check(show(connections(wall(right.ofp, 'l-TwoWallB01'))) === show([{ at: 'start', to: 'l-TwoWallA01', toEnd: 'end' }]) && counted(right, 'corner').length === 0,
          `at a right angle: ${show(walls(right.ofp).map(w => w.connections))}, corners ${show(counted(right, 'corner'))}`)
        for (const [what, aEnds, bEnds, at] of [
          ['head to head', ['p-TwistFarA1', 'p-TwistNearA'], ['p-TwistFarB1', 'p-TwistNearB'], 'end'],
          ['tail to tail', ['p-TwistNearA', 'p-TwistFarA1'], ['p-TwistNearB', 'p-TwistFarB1'], 'start']
        ] as [string, [string, string], [string, string], string][]) {
          const meeting = (sharing: boolean): JsonObject => {
            const on = (id: string): string => (sharing && id === 'p-TwistNearB' ? 'p-TwistNearA' : id)
            return drawing({
              points: [point('p-TwistFarA1', -4, 0), point('p-TwistNearA', 0, 0), ...(sharing ? [] : [point('p-TwistNearB', 0, 0)]), point('p-TwistFarB1', 0, 4)],
              lines: [externalWall('l-TwistWallA', aEnds[0], aEnds[1]), externalWall('l-TwistWallB', on(bEnds[0]), on(bEnds[1]))]
            })
          }
          const [apart, shared] = [exporting(meeting(false), `${what}, two points`), exporting(meeting(true), `${what}, one point`)]
          for (const [points, r] of [['two points', apart], ['one point', shared]] as const) {
            check(show(connections(wall(r.ofp, 'l-TwistWallB'))) === show([{ at, to: 'l-TwistWallA', toEnd: at }]), `${what}, ${points}: ${show(walls(r.ofp).map(w => w.connections))}`)
            check(show(counted(r, 'corner')) === show(['l-TwistWallA', 'l-TwistWallB']), `${what}, ${points}: corners ${show(counted(r, 'corner'))}`)
          }
          check(show(apart.report.sections) === show(shared.report.sections), `${what}: the reports differ: ${show(apart.report.sections)}, ${show(shared.report.sections)}`)
        }
        const sixty = exporting(two(60), 'two unshared ends at 60 degrees')
        check(connections(wall(sixty.ofp, 'l-TwoWallB01')).length === 1 && show(counted(sixty, 'corner')) === show(['l-TwoWallA01', 'l-TwoWallB01']),
          `at 60 degrees: ${show(walls(sixty.ofp).map(w => w.connections))}, corners ${show(counted(sixty, 'corner'))}`)
        const three = exporting(two(90, true), 'three unshared ends at one place')
        check(show(walls(three.ofp).map(w => w.connections ?? null)) === show([null, [{ at: 'start', to: 'l-TwoWallA01', toEnd: 'end' }], null]) && show(counted(three, 'corner')) === show(['l-TwoWallC01']),
          `three ends: ${show(walls(three.ofp).map(w => w.connections ?? null))}, corners ${show(counted(three, 'corner'))}`)

        const withLine = (x: number, y: number, extra: JsonObject = {}, at = 'p-WlCorner01'): JsonObject => drawing({
          points: [point('p-WlStart001', -4, 0), point('p-WlCorner01', 0, 0), point('p-WlLineEnd1', x, y), point('p-WlLineSt01', -1, 2)],
          lines: [externalWall('l-WlWall0001', 'p-WlStart001', 'p-WlCorner01'), { id: 'l-WlLine0001', type: 'line', start: at, end: 'p-WlLineEnd1', draft: false, lineType: 'line', ...extra }]
        })
        const corners = (f: JsonObject): string[] => [...(partialExport(f).listed.get('wall corners') ?? [])]
        check(corners(withLine(0, 3)).length === 0, `a square plain line: ${show(corners(withLine(0, 3)))}`)
        check(show(corners(withLine(2, 3))) === show(['l-WlWall0001']), `a skew plain line: ${show(corners(withLine(2, 3)))}`)
        // The wall's end 0.05 m short of a plain line 0.1 m wide on that side.
        const t = drawing({
          points: [point('p-WtStart001', -4, 0), point('p-WtEnd00001', -0.05, 0), point('p-WtLineA001', 0, -2), point('p-WtLineB001', 0, 2)],
          lines: [externalWall('l-WtWall0001', 'p-WtStart001', 'p-WtEnd00001'), { id: 'l-WtLine0001', type: 'line', start: 'p-WtLineA001', end: 'p-WtLineB001', draft: false, lineType: 'line', outsideWidth: 0.1 }]
        })
        const tr = partialExport(t)
        check(show(corners(t)) === show([]) && ((tr.doc.walls ?? []) as JsonObject[]).every(w => connections(w).length === 0),
          `a T on a plain line with width: corners ${show(corners(t))}, ${show(tr.doc.walls)}`)
        c.count(7)
      }
    },
    {
      // A text with no angle and no colour is drawn at 0 and in black, which is
      // what the rebuild writes: nothing to report.
      id: 'report/export/text-defaults',
      run (c) {
        const f = drawing({ texts: [{ id: 't-PlainText1', type: 'text', x: 1, y: 2, content: 'Hall', fontSize: 0.1 }] })
        const r = exporting(f, 'a text with no angle or colour')
        const res = residueOf(((r.ofp.labels ?? []) as JsonObject[])[0])
        check(res !== undefined && show(res.unset) === show(['/t-PlainText1/draft', '/t-PlainText1/angle', '/t-PlainText1/color']), `the residue: ${show(res)}`)
        check(r.report.sections.every(x => x.lines.length === 0), `the report: ${r.reportText}`)
        const back = importing(r.bytes, 'a text with no angle or colour')
        sameFile('a text with no angle or colour', back.simpledraw, f)
        c.count(1)
      }
    },
    {
      // Another tool's walls, with no residue, get SimpleDraw ids by the mapping's
      // rule, computed here: a wall's OFP id kept when it has SimpleDraw's form,
      // else `l-` and the first 10 characters of the base64url SHA-256 of it; a
      // point named by the smallest `<wall id>:<end>` among the ends it joins, so
      // the corner's two ends share one point whichever wall comes first.
      id: 'rebuild/point-ids',
      run (c) {
        const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`
        const doc = {
          openfloorplan: '0.0.1',
          walls: [
            { id: 'w-b', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'w-a', toEnd: 'end' }] },
            { id: 'l-KeepsItsId', start: [0, 4], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 }
          ]
        }
        ;(doc.walls[0].connections as JsonObject[])[0].to = 'l-KeepsItsId'
        const back = importing(JSON.stringify(doc), 'two walls from another tool')
        const data = back.simpledraw.data as JsonObject
        const corner = hash('p', 'l-KeepsItsId:end')
        const lines = (data.lines as JsonObject[]).map(l => [l.id, l.start, l.end])
        // The lines are written in OFP's drawing order (mapping §3): one band, no
        // order and no area, so by OFP id, `l-KeepsItsId` before `w-b`.
        check(show(lines) === show([['l-KeepsItsId', hash('p', 'l-KeepsItsId:start'), corner], [hash('l', 'w-b'), corner, hash('p', 'w-b:end')]]), `lines ${show(lines)}`)
        // With no canvas view the drawing is centred: the walls' bodies span x −0.1 to
        // 4.1 and y −0.1 to 4, whose centre, rounded to 0.1 m, is (2, 2).
        const points = (data.points as JsonObject[]).map(p => [p.id, p.x, p.y])
        check(show(points) === show([[corner, -2, -2], [hash('p', 'w-b:end'), 2, -2], [hash('p', 'l-KeepsItsId:start'), -2, 2]]), `points ${show(points)}`)
        c.count(1)
      }
    },
    {
      id: 'forward/head-to-head-corner/corner-written',
      run (c) {
        const r = exporting(fixture(c, 'head-to-head-corner'), 'head-to-head-corner')
        const a = connections(wall(r.ofp, 'l-HhWallA001'))
        const b = connections(wall(r.ofp, 'l-HhWallB001'))
        check(a.length === 0, `l-HhWallA001 states ${show(a)}`)
        check(show(b) === show([{ at: 'end', to: 'l-HhWallA001', toEnd: 'end' }]), `l-HhWallB001 states ${show(b)}, not the corner at both walls' ends`)
        c.count(1)
      }
    },
    {
      id: 'forward/zero-length-wall-fresh-points-door/kept-in-elements',
      run (c) {
        const input = fixture(c, 'zero-length-wall-fresh-points-door')
        const r = exporting(input, 'zero-length-wall-fresh-points-door')
        check(walls(r.ofp).length === 0 && !Object.hasOwn(r.ofp, 'openings'), `the wall of no length has a core form: ${show({ walls: r.ofp.walls, openings: r.ofp.openings })}`)
        const kept = fileElements(r.ofp)
        const data = input.data as JsonObject
        const want = [...(data.points as JsonObject[]), ...(data.lines as JsonObject[]), ...(data.lineItems as JsonObject[])]
        check(jsonEqual(kept, want), `the file residue's elements are ${show(kept.map(e => e.id))}, not the wall, its two points and its door as written`)
        const back = importing(r.bytes, 'zero-length-wall-fresh-points-door')
        const problems = notesProblems(back.notes)
        check(problems.length === 0, `the import noted ${problems.join('; ')}`)
        check(show(counted(r, 'door or window')) === show(['li-ZfDoor0001']), `openings counted ${show(counted(r, 'door or window'))}`)
        c.count(kept.length)
      }
    },
    {
      id: 'forward/zero-length-wall-shared-end/end-unconnected',
      run (c) {
        const r = exporting(fixture(c, 'zero-length-wall-shared-end'), 'zero-length-wall-shared-end')
        check(walls(r.ofp).length === 1, `walls: ${show(walls(r.ofp).map(w => w.id))}`)
        check(connections(wall(r.ofp, 'l-ZsWall0001')).length === 0, `l-ZsWall0001 states ${show(connections(wall(r.ofp, 'l-ZsWall0001')))}`)
        const kept = fileElements(r.ofp).map(e => e.id)
        check(show(kept) === show(['p-ZsZeroEnd1', 'l-ZsZero0001', 'li-ZsDoor0001']), `the file residue's elements are ${show(kept)}: the shared point comes back with the wall that uses it`)
        // SimpleDraw cuts the wall's end square against a wall of no length, as OFP draws it.
        check(show(counted(r, 'corner')) === show([]), `wall corners counted ${show(counted(r, 'corner'))}`)
        c.count(1)
      }
    },
    {
      // Two walls whose corner offset is longer than 7.5 times their width at both
      // ends: SimpleDraw cuts both square, as OFP draws free ends, so no connection.
      // Built either side of the ratio too, on the whole offset (the trim t along the
      // wall and the 0.3 m width across it): a bend of 164.6 degrees mitres (t =
      // 0.3 / tan 7.7° = 2.2188 m, whole offset 2.2390 m, under 2.25), one of 164.7
      // does not (t = 0.3 / tan 7.65° = 2.2335 m, under 2.25 alone, whole 2.2536 m).
      id: 'tolerance/mitre-fallback/both-square',
      run (c) {
        const r = exporting(fixture(c, 'mitre-fallback-both-square'), 'mitre-fallback-both-square')
        check(walls(r.ofp).every(w => connections(w).length === 0), `connections: ${show(walls(r.ofp).map(w => w.connections))}`)
        check(counted(r, 'corner').length === 0, `wall corners counted ${show(counted(r, 'corner'))}`)
        const inside = exporting(bend(164.6), 'a bend of 164.6 degrees')
        check(connections(wall(inside.ofp, 'l-BendWallB1')).length === 1 && counted(inside, 'corner').length === 0, `164.6 degrees: ${show(walls(inside.ofp).map(w => w.connections))}, corners ${show(counted(inside, 'corner'))}`)
        const outside = exporting(bend(164.7), 'a bend of 164.7 degrees')
        check(walls(outside.ofp).every(w => connections(w).length === 0) && counted(outside, 'corner').length === 0, `164.7 degrees: ${show(walls(outside.ofp).map(w => w.connections))}, corners ${show(counted(outside, 'corner'))}`)
        c.count(3)
      }
    },
    {
      // One end cut square (its corner offset is longer than the wall), the other
      // mitred: a corner, and both walls drawn differently.
      id: 'tolerance/mitre-fallback/one-square',
      run (c) {
        const r = exporting(fixture(c, 'mitre-fallback-one-square'), 'mitre-fallback-one-square')
        const b = connections(wall(r.ofp, 'l-MoWallB001'))
        check(show(b) === show([{ at: 'start', to: 'l-MoWallA001', toEnd: 'end' }]), `l-MoWallB001 states ${show(b)}`)
        check(show(counted(r, 'corner')) === show(['l-MoWallA001', 'l-MoWallB001']), `wall corners counted ${show(counted(r, 'corner'))}`)
        c.count(1)
      }
    },
    ...([['inside', 'p20-internal-015', 'internalWall'], ['outside', 'p20-external-016', 'externalWall']] as const).map(([side, id, lineType]): Case => ({
      // A wall 0.15 m thick in total is internal, 0.16 m external: the rebuild
      // gives each its stored type, so neither residue holds one; and another
      // tool's wall of each thickness comes in as that type.
      id: `tolerance/p20/${side}`,
      run (c) {
        const r = exporting(fixture(c, id), id)
        const w = walls(r.ofp)[0]
        const res = residueOf(w)
        const pointers = res === undefined ? [] : [...Object.keys(res.set ?? {}), ...(res.unset ?? [])]
        check(!pointers.some(p => p.endsWith('/lineType') || p.endsWith('/fixedDirection')), `${id}: the residue holds ${show(pointers)}`)
        const bare = clone(r.ofp)
        for (const x of walls(bare)) delete x.extensions
        const back = importing(JSON.stringify(bare), `${id} with no residue`)
        const lines = (back.simpledraw.data as JsonObject).lines as JsonObject[]
        check(lines.length === 1 && lines[0].lineType === lineType && (lines[0].fixedDirection === true) === (lineType === 'externalWall'),
          `another tool's wall of ${(w.leftWidth as number) + (w.rightWidth as number)} m came in as ${show(lines)}`)
        c.count(1)
      }
    })),
    {
      // Dropping one entry of a wall's residue, in every sample with a wall that has
      // one: a residue entry where the wall has one, else its `ids`, where they name a
      // point no other wall's `ids` name (a shared point's id comes back from the other
      // wall). Samples 01 to 04 are walls alone, so each must have one.
      id: 'fault/element/residue-entry-dropped',
      run (c) {
        for (const n of samplePaths(s.root).keys()) {
          const input = sample(c, n)
          const r = exporting(input, `sample ${n}`)
          const named = (w: JsonObject): string[] => (residueOf(w)?.ids ?? []) as string[]
          const own = (w: JsonObject): boolean => named(w).some(p => !walls(r.ofp).some(o => o !== w && named(o).includes(p)))
          const carrier = walls(r.ofp).find(w => { const x = residueOf(w); return x !== undefined && (x.unset !== undefined || x.set !== undefined) }) ?? walls(r.ofp).find(own)
          if (carrier === undefined) {
            if (['01', '02', '03', '04'].includes(n)) fail(`sample ${n} has no wall with a residue`)
            continue
          }
          const id = carrier.id as string
          const lines = (input.data as JsonObject).lines as JsonObject[]
          const at = lines.findIndex(l => l.id === id)
          const drop = (doc: JsonObject): void => {
            const res = residueOf(wall(doc, id))!
            if (res.unset !== undefined) { res.unset = res.unset.slice(1); if (res.unset.length === 0) delete res.unset } else if (res.set !== undefined) { delete res.set[Object.keys(res.set)[0]] } else delete res.ids
          }
          const within = residueOf(carrier)!.unset !== undefined || residueOf(carrier)!.set !== undefined ? new RegExp(`^/data/lines/${at}(/|$)`) : /^\/data\/(lines|points|lineItems\/\d+\/anchorPoint)(\/|$)/
          stopped(input, `sample ${n}, ${id}'s residue less one entry`, drop, within)
          c.count(1)
        }
      }
    },
    {
      // A point two walls share restores its own entries from both: dropping them
      // from one still gives the original back; dropping them from both does not.
      id: 'fault/shared-point/entry-dropped',
      run (c) {
        const input = sample(c, '02')
        const lines = (input.data as JsonObject).lines as JsonObject[]
        const shared = lines[0].end as string
        const points = (input.data as JsonObject).points as JsonObject[]
        const at = points.findIndex(p => p.id === shared)
        delete points[at].draft
        const r = exporting(input, `sample 02 with ${shared} stored without draft`)
        const holders = walls(r.ofp).filter(w => (residueOf(w)?.unset ?? []).includes(`/${shared}/draft`))
        check(holders.length === 2, `${holders.length} walls hold ${shared}'s entry, not the 2 that share it: ${show(walls(r.ofp).map(w => residueOf(w)))}`)
        const without = (doc: JsonObject, id: string): void => {
          const res = residueOf(wall(doc, id))!
          res.unset = res.unset!.filter(p => p !== `/${shared}/draft`)
          if (res.unset.length === 0) delete res.unset
        }
        exporting(input, 'one carrier without the shared point\'s entry', { fault: d => without(d, holders[0].id as string) })
        stopped(input, 'both carriers without the shared point\'s entry', d => { for (const h of holders) without(d, h.id as string) }, new RegExp(`^/data/points/${at}(/|$)`))
        c.count(2)
      }
    },
    {
      id: 'fault/order/entry-dropped',
      run (c) {
        const input = fixture(c, 'order-injection-points')
        const r = exporting(input, 'order-injection-points')
        const order = isJsonObject(r.ofp.extensions) && isJsonObject(r.ofp.extensions.simpledraw) ? r.ofp.extensions.simpledraw.order : undefined
        check(isJsonObject(order) && Array.isArray(order.points), `the file residue holds no order for points: ${show(order)}`)
        stopped(input, 'the file residue without its order', d => { delete ((d.extensions as JsonObject).simpledraw as JsonObject).order }, /^\/data\/points(\/|$)/)
        c.count(1)
      }
    },
    {
      // Retyping a label: the text is taken, and nothing else changes but its
      // `fontSize`, which follows the new text's longest line so that it draws at the
      // label's size (the format's text size rule, computed here). Sample 03's
      // labels come back from core exactly, so they carry no residue to drop, and
      // nothing is listed as changed.
      id: 'sample/03/edit-wins',
      run (c) {
        const input = sample(c, '03')
        const r = exporting(input, 'sample 03')
        const doc = clone(r.ofp)
        const label = ((doc.labels ?? []) as JsonObject[]).find(l => l.id === 't-TymojF6vBp')
        if (label === undefined) fail('sample 03 has no label t-TymojF6vBp')
        check(residueOf(label) === undefined, `t-TymojF6vBp has a residue: ${show(label.extensions)}`)
        label.text = 'T junction, retyped'
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const want = clone(input)
        const text = ((want.data as JsonObject).texts as JsonObject[]).find(t => t.id === 't-TymojF6vBp')!
        text.content = 'T junction, retyped'
        const got = ((back.simpledraw.data as JsonObject).texts as JsonObject[]).find(t => t.id === 't-TymojF6vBp')!
        const longest = 'T junction, retyped'.length
        const em = (got.fontSize as number) * (42 / 23.583984375) * 1.6 * longest / (1.6 * longest + 0.5)
        check(Math.abs(em - (label.size as number)) <= 1e-12, `the retyped text draws at ${em}, not the label's ${label.size as number}`)
        text.fontSize = got.fontSize
        sameFile('sample 03 with a label retyped', back.simpledraw, want)
        const problems = notesProblems(back.notes)
        check(problems.length === 0, `the import noted ${problems.join('; ')}`)
        c.count(1)
      }
    },
    {
      // Another tool thinning a wall: the width is taken, the wall's residue is
      // not applied (it comes back as the wall tools write an external wall, with
      // a fixed direction), it is listed as changed, and every other element comes
      // back exactly, the corners it shares included.
      id: 'sample/02/edit-wins',
      run (c) {
        const input = sample(c, '02')
        const r = exporting(input, 'sample 02')
        const doc = clone(r.ofp)
        const w = wall(doc, 'l-QIqASRaNze')
        check(residueOf(w) !== undefined, 'l-QIqASRaNze has no residue to drop')
        w.leftWidth = 0.25
        const back = importOfp(JSON.stringify(doc))
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        const want = clone(input)
        const line = ((want.data as JsonObject).lines as JsonObject[]).find(l => l.id === 'l-QIqASRaNze')!
        line.outsideWidth = 0.25
        line.fixedDirection = true
        sameFile('sample 02 with a wall thinned', back.simpledraw, want)
        check(show(back.notes.changed) === show(['l-QIqASRaNze']), `changed: ${show(back.notes.changed)}`)
        const listed = back.report.sections.flatMap(x => x.lines).filter(l => l.text.includes('changed by another tool'))
        check(listed.length === 1 && show(listed[0].ids) === show(['l-QIqASRaNze']), `the report lists ${show(listed)}`)
        c.count(1)
      }
    }
  ]
}
