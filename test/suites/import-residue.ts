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

const show = (v: unknown): string => JSON.stringify(v)
const canvas = { id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }

const textsOf = (f: JsonObject): JsonObject[] => ((f.data as JsonObject).texts ?? []) as JsonObject[]

export default function suite (): Case[] {
  return [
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
        check(gone.reportText.includes('  1 SimpleDraw-only element dropped, because another tool removed what it was on\n      li-FoDoor001'), `the report:\n${gone.reportText}`)
        check(loadCheckProblems(gone.simpledraw).length === 0, 'the load check found a problem')
        c.count(2)
      }
    }
  ]
}
