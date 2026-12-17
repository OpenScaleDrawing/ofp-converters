// Input the app loads, or another tool may write, that the converter must still
// handle in its own terms: ids without SimpleDraw's form, residue names that are
// not points, rotations too large to reduce, and values the arithmetic cannot
// carry. Each either converts, or is refused or reported in the converter's words.

import crypto from 'node:crypto'
import { check, fail, type Case } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { isJsonObject, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`

const drawing = (data: JsonObject): JsonObject => ({
  name: 'Odd', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const text = (id: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'text', x: 1, y: 2, draft: false, content: 'Hall', fontSize: 0.1, angle: 0, color: '#000000', ...extra })
const labels = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.labels) ? doc.labels : []) as JsonObject[]
const texts = (file: JsonObject): JsonObject[] => ((file.data as JsonObject).texts ?? []) as JsonObject[]
const extensionOf = (el: JsonObject): JsonObject | undefined => (isJsonObject(el.extensions) && isJsonObject(el.extensions.simpledraw) ? el.extensions.simpledraw : undefined)

export default function suite (): Case[] {
  return [
    {
      // FR §5 checks only a text id's `t-` prefix, so `t-abc` loads. The import keeps
      // an id without SimpleDraw's form only from a residue that applies, so such a
      // text carries its fingerprint alone, and comes back under its own id; one with
      // the form carries nothing. Another tool's label with such an id gets a new one,
      // by M§20.1's rule (computed here); and once another tool edits the label, its
      // fingerprint-only extension is not counted as a residue another tool changed.
      id: 'ids/text-without-form',
      run (c) {
        for (const id of ['t-abc', 't-ABCDEFGHIJK']) {
          const r = exporting(drawing({ texts: [text(id)] }), `a text ${id}`)
          const ext = extensionOf(labels(r.ofp)[0])
          check(ext !== undefined && show(Object.keys(ext)) === show(['fp']), `${id}'s label carries ${show(ext)}, not its fingerprint alone`)
          c.count(1)
        }
        const formed = exporting(drawing({ texts: [text('t-HasTheForm')] }), 'a text with the form')
        check(extensionOf(labels(formed.ofp)[0]) === undefined, `t-HasTheForm's label carries ${show(labels(formed.ofp)[0].extensions)}`)

        const other = importing(JSON.stringify({ openfloorplan: '0.0.1', labels: [{ id: 't-abc', text: 'Hall', size: 0.2, position: [1, 2] }] }), 'another tool\'s label t-abc')
        check(show(texts(other.simpledraw).map(t => t.id)) === show([hash('t', 't-abc')]), `another tool's t-abc came in as ${show(texts(other.simpledraw).map(t => t.id))}`)

        const edited = exporting(drawing({ texts: [text('t-abc')] }), 'a text t-abc').ofp
        labels(edited)[0].text = 'Hall, retyped'
        const back = importOfp(JSON.stringify(edited))
        if (!back.ok) fail(`the edited file did not import: ${back.reason}`)
        check(back.notes.changed.length === 0 && !back.reportText.includes('changed by another tool'), `an extension holding only fp was counted as changed: ${show(back.notes.changed)}\n${back.reportText}`)
        c.count(3)
      }
    }
  ]
}
