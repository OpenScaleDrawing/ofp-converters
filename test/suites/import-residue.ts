// Residues and the file residue on import, where what they name is gone: an
// attachment a label's residue restores to an item that is not placed, and a
// SimpleDraw-only opening in the file residue whose line another tool removed.
// Inputs are built here; expected values come from the mapping's rules.

import { check, fail, type Case } from '../lib/case.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { readsOf, residueNamesOf } from '../../src/simpledraw/import/rebuild.ts'
import { fingerprint } from '../../src/simpledraw/fingerprint.ts'
import { itemContext } from '../../src/simpledraw/sections/items.ts'
import { isJsonObject, type JsonObject } from '../../src/util/json.ts'
import { toOfp } from '../../src/simpledraw/export.ts'

const show = (v: unknown): string => JSON.stringify(v)
const canvas = { id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }

const textsOf = (f: JsonObject): JsonObject[] => ((f.data as JsonObject).texts ?? []) as JsonObject[]

const pointAt = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const lineOn = (id: string, start: string, end: string, lineType: string): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType, outsideWidth: 0.05, insideWidth: 0.05 })
const doorOn = (id: string, line: string, anchorPoint: string, itemType: string, width: number): JsonObject => ({ id, type: 'lineItem', itemType, line, position: 1.5, anchorPoint, width, draft: false, itemAttributes: { width } })
const sdFile = (points: JsonObject[], lines: JsonObject[], lineItems: JsonObject[]): JsonObject => ({ name: 'Kept whole', description: '', width: 30, height: 30, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points, lines, lineItems } })
const listedAs = (text: string, line: string, ids: string[]): boolean => text.includes(`  ${line}\n${ids.map(id => `      ${id}`).join('\n')}\n`)

export default function suite (): Case[] {
  return [
    {
      // Doors, windows and other line items kept whole on a wall that converts (one of an
      // unknown kind, and a door of no width) hang on the wall's points. When another tool
      // changes the wall, it is rebuilt from what that tool wrote, and they may lie
      // elsewhere along it, or past its end: each is kept, and listed. When the wall is
      // unchanged, nothing is listed; when it is gone, they are dropped, as before.
      id: 'residue/kept-whole-on-a-changed-line',
      run (c) {
        const sd = sdFile([pointAt('p-pt00000005', 2, 3), pointAt('p-pt00000006', 7, 3)], [lineOn('l-wallHost01', 'p-pt00000005', 'p-pt00000006', 'internalWall')], [doorOn('li-hatchInWal', 'l-wallHost01', 'p-pt00000005', 'hatch', 0.8), doorOn('li-zeroWidth1', 'l-wallHost01', 'p-pt00000005', 'door', 0)])
        const ofp = toOfp(JSON.stringify(sd)).ofp as JsonObject
        const KEPT = '2 SimpleDraw-only elements kept on lines another tool changed, where they may now lie elsewhere'
        for (const [what, edit, kept, listed] of [
          ['unchanged', (_w: JsonObject[]) => {}, true, false],
          ['the wall shortened to 1 m', (w: JsonObject[]) => { w[0].end = [3, 3] }, true, true],
          ['the wall moved along', (w: JsonObject[]) => { w[0].start = [1, 3]; w[0].end = [6, 3] }, true, true]
        ] as const) {
          const doc = JSON.parse(JSON.stringify(ofp)) as JsonObject
          edit(doc.walls as JsonObject[])
          const r = importOfp(doc)
          if (!r.ok) fail(`${what}: the import stopped: ${r.reason}`)
          const items = ((r.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
          check(kept === (items.length === 2), `${what}: ${items.length} line items written`)
          check(listed === listedAs(r.reportText, KEPT, ['li-hatchInWal', 'li-zeroWidth1']) && (listed || !r.reportText.includes('kept on line')), `${what}: the report:\n${r.reportText}`)
          c.count(1)
        }
        // Another tool moves a wall that shares a point with a line of an unknown kind kept
        // whole: the line, and the door on it, are dropped with the point they were on, and
        // the report does not say the wall was removed.
        const fence = sdFile(
          [pointAt('p-1', -5, 0), pointAt('p-2', 0, 0), pointAt('p-3', 5, 0), pointAt('p-4', 5, 5)],
          [lineOn('l-1', 'p-1', 'p-2', 'internalWall'), lineOn('l-3', 'p-3', 'p-4', 'internalWall'), lineOn('l-u', 'p-2', 'p-3', 'fence')],
          [doorOn('li-1', 'l-u', 'p-2', 'door', 0.8)])
        const moved = JSON.parse(JSON.stringify(toOfp(JSON.stringify(fence)).ofp)) as JsonObject
        const wall = (moved.walls as JsonObject[]).find(w => w.id === 'l-1')!
        wall.start = [-6, 0]
        wall.end = [0.5, 0]
        delete wall.extensions
        const r = importOfp(moved)
        if (!r.ok) fail(`a neighbour moved: the import stopped: ${r.reason}`)
        check(listedAs(r.reportText, '2 SimpleDraw-only elements dropped, because another tool changed or removed what they were on', ['l-u', 'li-1']), `a neighbour moved: the report:\n${r.reportText}`)
        check(!r.reportText.includes('another tool removed what'), `a neighbour moved: the report says it was removed:\n${r.reportText}`)
        c.count(1)
      }
    },
    {
      // A label whose residue attaches its text to a staircase part. Its
      // fingerprint matches the file as read, so the residue applies; but no
      // element is placed under the part's id. The attachment is removed, the text
      // stays at the label's position, and the label is counted on "could not be
      // restored". The import does not stop.
      id: 'residue/attachment-unresolved',
      run (c) {
        const target = 'i-AuGone0001'
        const label: JsonObject = { id: 't-AuLabel001', text: 'Up', size: 0.15, position: [1, 2] }
        const doc: JsonObject = { openfloorplan: '0.0.1', views: [canvas], defaultView: 'simpledraw.canvas', labels: [label] }
        const attachment = { target, kind: 'centerOffset', params: { x: 0, y: 0 }, deps: [target] }
        const fp = fingerprint('label', label, readsOf('labels', label, doc, itemContext({}), { target, namesOf: residueNamesOf }))
        label.extensions = { simpledraw: { fp, set: { '/t-AuLabel001/attachment': attachment } } }
        const r = importOfp(doc)
        if (!r.ok) fail(`the import stopped: ${r.reason}`)
        check(!r.notes.changed.includes('t-AuLabel001'), `the label's residue did not apply: ${show(r.notes.changed)}`)
        const t = textsOf(r.simpledraw).find(x => x.id === 't-AuLabel001')
        check(t !== undefined && t.attachment === undefined && t.x === 1 && t.y === 2, `the text: ${show(t)}`)
        check(r.notes.failed.some(f => f.carrier === 't-AuLabel001') && !r.notes.attachmentsRemoved.includes('t-AuLabel001'), `not counted as not restored: ${show({ failed: r.notes.failed, attachmentsRemoved: r.notes.attachmentsRemoved })}`)
        check(r.reportText.includes('  1 element whose SimpleDraw-only detail could not be restored\n      t-AuLabel001'), `the report:\n${r.reportText}`)
        check(loadCheckProblems(r.simpledraw).length === 0, 'the load check found a problem')
        // The same residue with its target placed: the attachment is restored.
        const placed = structuredClone(doc)
        placed.items = [{ id: target, type: 'bed', position: [1, 2], width: 1, depth: 2 }]
        const fp2 = fingerprint('label', label, readsOf('labels', label, placed, itemContext({}), { target, namesOf: residueNamesOf }))
        ;((placed.labels as JsonObject[])[0].extensions as JsonObject).simpledraw = { fp: fp2, set: { '/t-AuLabel001/attachment': attachment } }
        const p = importOfp(placed)
        if (!p.ok) fail(`with the target placed, the import stopped: ${p.reason}`)
        const pt = textsOf(p.simpledraw).find(x => x.id === 't-AuLabel001')
        check(pt !== undefined && isJsonObject(pt.attachment) && pt.attachment.target === target && p.notes.failed.length === 0, `with the target placed: ${show({ text: pt, failed: p.notes.failed })}`)
        c.count(2)
      }
    },
    {
      // The file residue's door on a plain line: once another tool removes the
      // line, SimpleDraw would drop the door on loading, so it is dropped and
      // reported as an element whose line another tool removed. With its line, it
      // stays.
      id: 'residue/file-opening-plain-line',
      run (c) {
        const points = [{ id: 'p-FoPoint001', type: 'point', x: 0, y: 0, draft: false }, { id: 'p-FoPoint002', type: 'point', x: 2, y: 0, draft: false }]
        const line = { id: 'l-FoPlain001', type: 'line', start: 'p-FoPoint001', end: 'p-FoPoint002', draft: false, lineType: 'line' }
        const door = { id: 'li-FoDoor001', type: 'lineItem', itemType: 'door', line: 'l-FoPlain001', position: 1, anchorPoint: 'p-FoPoint001', width: 0.8, draft: false, itemAttributes: { width: 0.8 } }
        const file = (elements: JsonObject[]): JsonObject => ({ openfloorplan: '0.0.1', views: [canvas], defaultView: 'simpledraw.canvas', extensions: { simpledraw: { elements } } })
        const kept = importOfp(file([...points, line, door]))
        if (!kept.ok) fail(`with its line: ${kept.reason}`)
        const items = ((kept.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]
        check(items.some(x => x.id === 'li-FoDoor001') && kept.notes.dropped.length === 0, `with its line: ${show({ items, dropped: kept.notes.dropped })}`)
        const gone = importOfp(file([...points, door]))
        if (!gone.ok) fail(`without its line: ${gone.reason}`)
        check(!(((gone.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]).some(x => x.id === 'li-FoDoor001'), 'without its line, the door was written')
        check(show(gone.notes.dropped.map(d => [d.id, d.byLoad])) === show([['li-FoDoor001', true]]), `without its line: ${show(gone.notes.dropped)}`)
        check(gone.reportText.includes('  1 SimpleDraw-only element dropped, because another tool changed or removed what it was on\n      li-FoDoor001'), `the report:\n${gone.reportText}`)
        check(loadCheckProblems(gone.simpledraw).length === 0, 'the load check found a problem')
        c.count(2)
      }
    }
  ]
}
