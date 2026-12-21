// Writes the inputs of the import fixtures that are made from the converter's own
// output: a SimpleDraw drawing or sample is exported, and the OFP file is then
// edited as another tool, or a person pasting between files, would edit it. Each
// fixture's oracle is written separately, from the mapping, and never by this
// script. The inputs are checked in and pinned by the import manifest, so running
// this again only matters when one is deliberately rebuilt.
//
//   node tools/make-built-fixtures.ts [<id> …]   write every input, or those named

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toOfp } from '../src/simpledraw/export.ts'
import { ELEMENT_DEFS } from '../src/ofp/checks.ts'
import { fingerprint, type ElementKind } from '../src/simpledraw/fingerprint.ts'
import { clone, type JsonObject } from '../src/util/json.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SAMPLES = path.join(repo, 'test/fixtures/simpledraw/samples')
const IMPORT = path.join(repo, 'test/fixtures/import')

const exported = (file: JsonObject | string): JsonObject => {
  const r = toOfp(file)
  return JSON.parse(new TextDecoder().decode(r.bytes)) as JsonObject
}
const sampleOutput = (n: string): JsonObject => {
  const f = fs.readdirSync(SAMPLES).find(x => x.startsWith(`${n}-`) && x.endsWith('.json'))
  if (f === undefined) throw new Error(`no sample ${n}`)
  return exported(fs.readFileSync(path.join(SAMPLES, f), 'utf8'))
}
const list = (doc: JsonObject, key: string): JsonObject[] => doc[key] as JsonObject[]
const byId = (doc: JsonObject, key: string, id: string): JsonObject => {
  const el = list(doc, key).find(x => x.id === id)
  if (el === undefined) throw new Error(`no ${key} ${id}`)
  return el
}
const fileResidue = (doc: JsonObject): JsonObject => {
  doc.extensions ??= {}
  const ext = doc.extensions as JsonObject
  ext.simpledraw ??= {}
  return ext.simpledraw as JsonObject
}

// A SimpleDraw drawing of these points and lines (and line items).
const drawing = (name: string, data: JsonObject): JsonObject => ({
  name, description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const externalWall = (id: string, start: string, end: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.2, ...extra })

const build: Record<string, () => JsonObject> = {
  // The `we7` fixture with sample 29's file residue and sample 01's canvas view pasted in.
  'r25-we7-copied-header-and-view': () => {
    const we7 = JSON.parse(fs.readFileSync(path.join(IMPORT, 'we7/input.ofp.json'), 'utf8')) as JsonObject
    const doc: JsonObject = {}
    for (const [k, v] of Object.entries(we7)) {
      doc[k] = v
      if (k === 'metadata') doc.views = clone(sampleOutput('01').views)
    }
    doc.extensions = { simpledraw: clone((sampleOutput('29').extensions as JsonObject).simpledraw) }
    return doc
  },
  // Sample 29's output, renamed by another tool.
  'r25-sample-29-renamed': () => {
    const doc = sampleOutput('29')
    ;(doc.metadata as JsonObject).name = 'Renamed elsewhere'
    return doc
  },
  // Sample 29's output with its canvas view, and the default view naming it, deleted.
  'r25-sample-29-no-canvas-view': () => {
    const doc = sampleOutput('29')
    delete doc.views
    delete doc.defaultView
    return doc
  },
  // An LLM-style file: two walls of its own, sample 01's wall copied in whole with
  // its extension, and a window of its own on that wall, its head at 2.6 m; no
  // canvas view.
  'copied-element': () => {
    const copied = clone(list(sampleOutput('01'), 'walls')[0])
    return {
      openfloorplan: '0.0.1',
      metadata: { name: 'Copied wall' },
      walls: [
        { id: 'w1', start: [-3, 4], end: [3, 4], leftWidth: 0, rightWidth: 0.2 },
        copied,
        { id: 'w2', start: [3, 6], end: [-3, 6], leftWidth: 0.1, rightWidth: 0.1 }
      ],
      openings: [{ id: 'win1', wall: copied.id as string, kind: 'window', position: 3, width: 1, sillHeight: 1.4, height: 1.2 }]
    }
  },
  // Sample 02's output with one wall residue's point name lacking the point prefix.
  'residue-bad-point-id': () => {
    const doc = sampleOutput('02')
    const w = list(doc, 'walls')[0]
    const r = (w.extensions as JsonObject).simpledraw as JsonObject
    ;(r.ids as string[])[0] = 'BadPoint001'
    return doc
  },
  // Sample 03's output with a residue on its first label that removes its fontSize.
  'residue-unset-font-size': () => {
    const doc = sampleOutput('03')
    const label = list(doc, 'labels')[0]
    const core = clone(label)
    delete core.extensions
    label.extensions = { simpledraw: { fp: fingerprint(ELEMENT_DEFS.labels as ElementKind, core, []), unset: [`/${label.id as string}/fontSize`] } }
    return doc
  },
  // Sample 01's output with a text in the file residue whose id has no text prefix.
  'elements-bad-text-id': () => {
    const doc = sampleOutput('01')
    fileResidue(doc).elements = [{ id: 'q-BadTextId1', type: 'text', x: 0, y: 2, draft: false, content: 'Note', fontSize: 0.2, angle: 0, color: '#000000' }]
    return doc
  },
  // Sample 01's output with a point in the file residue that has no x.
  'elements-point-no-x': () => {
    const doc = sampleOutput('01')
    fileResidue(doc).elements = [{ id: 'p-NoXPoint01', type: 'point', y: 2, draft: false }]
    return doc
  },
  // Sample 01's output with a point in the file residue under an id its wall's
  // residue gives back.
  'elements-id-clash': () => {
    const doc = sampleOutput('01')
    const ids = ((list(doc, 'walls')[0].extensions as JsonObject).simpledraw as JsonObject).ids as string[]
    fileResidue(doc).elements = [{ id: ids[0], type: 'point', x: 4, y: 4, draft: false }]
    return doc
  },
  // Sample 29's output with an `order` key that is no element array, and an id
  // from another array in its `items` order.
  'order-bad-key': () => {
    const doc = sampleOutput('29')
    const order = fileResidue(doc).order as JsonObject
    order.saved = ['i-97M1AKtuvd']
    ;(order.items as string[]).push('l-zGSw2PT_qV')
    return doc
  },
  'twist-fixed-free-a': () => twistFixedFree(['A', 'X1', 'X2', 'B']),
  'twist-fixed-free-b': () => twistFixedFree(['B', 'X2', 'X1', 'A']),
  // A SimpleDraw head-to-head pair, a door and a shown length on the second wall,
  // that wall then moved 0.2 m along its own reference line, away from the corner.
  'twist-residue-reads-wall': () => {
    const doc = exported(drawing('Twist reads wall', {
      points: [point('p-TrStartA01', -4, 0), point('p-TrCorner01', 0, 0), point('p-TrStartB01', 0, -4)],
      lines: [
        externalWall('l-TrWallA001', 'p-TrStartA01', 'p-TrCorner01'),
        externalWall('l-TrWallB001', 'p-TrStartB01', 'p-TrCorner01', { showPrimaryLength: 'always' })
      ],
      lineItems: [{
        id: 'li-TrDoor001', type: 'lineItem', itemType: 'door', line: 'l-TrWallB001', position: 1, anchorPoint: 'p-TrStartB01',
        width: 0.8, draft: false, itemAttributes: { width: 0.8, hinge: 'left', opening: 'inward' }
      }]
    }))
    // B runs from (0, -4) to the corner at (0, 0): away from the corner is -y.
    const b = byId(doc, 'walls', 'l-TrWallB001')
    b.start = [0, -4.2]
    b.end = [0, -0.2]
    return doc
  },
  // Sample 02's output with one corner connection moved from the wall that states
  // it to the other wall of the corner.
  'connection-moved': () => {
    const doc = sampleOutput('02')
    const from = list(doc, 'walls').find(w => Array.isArray(w.connections) && (w.connections as JsonObject[]).some(c => c.toEnd !== undefined))
    if (from === undefined) throw new Error('sample 02 states no corner')
    const cs = from.connections as JsonObject[]
    const c = cs.find(x => x.toEnd !== undefined)!
    from.connections = cs.filter(x => x !== c)
    if ((from.connections as JsonObject[]).length === 0) delete from.connections
    const to = byId(doc, 'walls', c.to as string)
    to.connections = [...((to.connections ?? []) as JsonObject[]), { at: c.toEnd as string, to: from.id as string, toEnd: c.at as string }]
    return doc
  }
}

// A chain A – X1 – X2 – B: A and B are SimpleDraw walls exported with their
// residues; X1 and X2 are another tool's. A runs along y = 0 to the corner at (2, 0);
// X1 runs up from there to (2, 2); X2 runs from (4, 2) to (2, 2), so X1 and X2 meet
// head to head; B runs down from (4, 4) to (4, 2), where X2 starts: X2 agrees with B.
function twistFixedFree (order: string[]): JsonObject {
  const doc = exported(drawing('Twist across free walls', {
    points: [point('p-TfAStart01', 0, 0), point('p-TfAEnd0001', 2, 0), point('p-TfBStart01', 4, 4), point('p-TfBEnd0001', 4, 2)],
    lines: [externalWall('l-TfWallA001', 'p-TfAStart01', 'p-TfAEnd0001'), externalWall('l-TfWallB001', 'p-TfBStart01', 'p-TfBEnd0001')]
  }))
  const walls: Record<string, JsonObject> = {
    A: byId(doc, 'walls', 'l-TfWallA001'),
    B: byId(doc, 'walls', 'l-TfWallB001'),
    X1: {
      id: 'x1', start: [2, 0], end: [2, 2], leftWidth: 0.2, rightWidth: 0,
      connections: [{ at: 'start', to: 'l-TfWallA001', toEnd: 'end' }, { at: 'end', to: 'x2', toEnd: 'end' }]
    },
    X2: { id: 'x2', start: [4, 2], end: [2, 2], leftWidth: 0.2, rightWidth: 0, connections: [{ at: 'start', to: 'l-TfWallB001', toEnd: 'end' }] }
  }
  doc.walls = order.map(k => walls[k])
  return doc
}

const ids = process.argv.slice(2)
for (const id of ids.length > 0 ? ids : Object.keys(build)) {
  if (!Object.hasOwn(build, id)) throw new Error(`no fixture ${id}`)
  const dir = path.join(IMPORT, id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'input.ofp.json'), JSON.stringify(build[id](), null, 2) + '\n')
  console.log(`wrote ${path.relative(repo, path.join(dir, 'input.ofp.json'))}`)
}
