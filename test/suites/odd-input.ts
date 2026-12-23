// Input the app loads, or another tool may write, that the converter must still
// handle in its own terms: ids without SimpleDraw's form, residue names that are
// not points, rotations too large to reduce, and values the arithmetic cannot
// carry. Each either converts, or is refused or reported in the converter's words.

import crypto from 'node:crypto'
import { check, fail, type Case } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { ConversionRefused, simpledraw } from '../../src/index.ts'
import { isJsonObject, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)
const dataList = (f: JsonObject, key: string): JsonObject[] => (isJsonObject(f.data) && Array.isArray(f.data[key]) ? f.data[key] : []).filter(isJsonObject)
const hash = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`

const drawing = (data: JsonObject): JsonObject => ({
  name: 'Odd', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4
})
const point = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
const externalWall = (id: string, start: string, end: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3, ...extra })
const text = (id: string, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'text', x: 1, y: 2, draft: false, content: 'Hall', fontSize: 0.1, angle: 0, color: '#000000', ...extra })
const walls = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.walls) ? doc.walls : []) as JsonObject[]
const lines = (file: JsonObject): JsonObject[] => ((file.data as JsonObject).lines ?? []) as JsonObject[]
const labels = (doc: JsonObject): JsonObject[] => (Array.isArray(doc.labels) ? doc.labels : []) as JsonObject[]
const texts = (file: JsonObject): JsonObject[] => ((file.data as JsonObject).texts ?? []) as JsonObject[]
const extensionOf = (el: JsonObject): JsonObject | undefined => (isJsonObject(el.extensions) && isJsonObject(el.extensions.simpledraw) ? el.extensions.simpledraw : undefined)

export default function suite (): Case[] {
  return [
    {
      // SimpleDraw checks only a text id's `t-` prefix, so `t-abc` loads. The import
      // keeps an id without SimpleDraw's form only from a residue that applies, so
      // such a text carries its fingerprint alone, and comes back under its own id;
      // one with the form carries nothing. Another tool's label with such an id gets
      // a new one, by the import's id rule (computed here); and once another tool
      // edits the label, its fingerprint-only extension is not counted as a residue
      // another tool changed.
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
    },
    {
      // A label's rotation is reduced to one turn in degrees, into an angle in
      // (-π, π]: half a turn either way is π. Up to MAX_ROTATION (1e12°) it is used
      // (1e12° is 280° past a whole number of turns);
      // beyond it, it is read as 0 and reported, at once rather than after a loop
      // that never ends (1e20°).
      id: 'text/rotation-reduced',
      run (c) {
        const angleFrom = (rotation: number): { angle: unknown, report: string } => {
          const doc = { openfloorplan: '0.0.1', labels: [{ id: 'other', text: 'Hall', size: 0.2, position: [1, 2], rotation }] }
          const back = importOfp(JSON.stringify(doc))
          if (!back.ok) fail(`rotation ${rotation}: the import failed: ${back.reason}`)
          return { angle: texts(back.simpledraw)[0].angle, report: back.reportText }
        }
        const LINE = 'label with a rotation too large to use, drawn unrotated'
        const want: [number, number][] = [[180, Math.PI], [-180, Math.PI], [540, Math.PI], [-540, Math.PI], [720.5, -0.5 * Math.PI / 180], [90, -Math.PI / 2], [1e12, -280 * Math.PI / 180 + 2 * Math.PI]]
        for (const [rotation, angle] of want) {
          const got = angleFrom(rotation)
          check(got.angle === angle && !got.report.includes(LINE), `rotation ${rotation}: angle ${show(got.angle)}, not ${angle}; ${got.report}`)
          c.count(1)
        }
        for (const rotation of [1000000000000.001, -1e20, 1e20]) {
          const got = angleFrom(rotation)
          check(got.angle === 0 && got.report.includes(`${LINE}\n      other`), `rotation ${rotation}: angle ${show(got.angle)}; ${got.report}`)
          c.count(1)
        }
      }
    },
    {
      // Every element drawn turned by its rotation is read as a label is: past
      // MAX_ROTATION, drawn as with no rotation, and listed, each under its own noun.
      // At it, turned and not listed.
      id: 'values/rotation-too-large-listed',
      run (c) {
        const turnable: [string, string, JsonObject][] = [
          ['items', 'item', { type: 'bed', position: [2, 2], width: 1, depth: 2 }],
          ['items', 'item', { type: 'bath', position: [2, 2], width: 0.7, depth: 1.7 }],
          ['items', 'item', { type: 'other', position: [2, 2], width: 1, depth: 2 }],
          ['shapes', 'shape', { kind: 'ellipse', center: [2, 2], radiusX: 1, radiusY: 0.5 }],
          ['shapes', 'shape', { kind: 'ellipse', center: [2, 2], radiusX: 1, radiusY: 0.5, startAngle: 0, sweep: 90 }],
          ['labels', 'label', { text: 'Hall', size: 0.2, position: [2, 2] }]
        ]
        for (const [list, noun, el] of turnable) {
          const angles = (rotation: number | undefined): { angles: unknown[], report: string } => {
            const back = importOfp(JSON.stringify({ openfloorplan: '0.0.1', [list]: [{ id: 'x', ...el, ...(rotation === undefined ? {} : { rotation }) }] }))
            if (!back.ok) fail(`${show(el)} at ${rotation}: the import failed: ${back.reason}`)
            const data = back.simpledraw.data as Record<string, JsonObject[]>
            return { angles: [...(data.items ?? []), ...(data.texts ?? [])].map(x => x.angle), report: back.reportText }
          }
          const unturned = angles(undefined)
          const far = angles(1e20)
          check(show(far.angles) === show(unturned.angles), `${show(el)}: rotation 1e20 drawn at ${show(far.angles)}, with none at ${show(unturned.angles)}`)
          check(far.report.includes(`1 ${noun} with a rotation too large to use, drawn unrotated\n      x\n`), `${show(el)}: rotation 1e20 not listed: ${far.report}`)
          const near = angles(1e12)
          check(show(near.angles) !== show(unturned.angles) && !near.report.includes('too large to use'), `${show(el)}: rotation 1e12 drawn at ${show(near.angles)}; ${near.report}`)
          c.count(1)
        }
      }
    },
    {
      // Another tool edits a wall's residue `ids` and leaves its core alone, so the
      // fingerprint still matches. A name SimpleDraw would not load a point under,
      // or that is an id another element is rebuilt under, makes the residue
      // unusable: the wall comes back as the rebuild makes it, its points given new
      // ids, and is listed as detail not restored. The file is never refused, and
      // the name never written. A name that is a point id applies, including one
      // equal to another tool's id that is rebuilt under a new one.
      id: 'residue/ids-not-points',
      run (c) {
        const sd = drawing({
          points: [point('p-NpStart001', 0, 0), point('p-NpCorner01', 4, 0), point('p-NpEnd00001', 4, 4)],
          lines: [externalWall('l-NpWallA001', 'p-NpStart001', 'p-NpCorner01'), externalWall('l-NpWallB001', 'p-NpCorner01', 'p-NpEnd00001')],
          texts: [text('t-NpText0001')]
        })
        const r = exporting(sd, 'two walls and a text')
        const withName = (name: string): ReturnType<typeof importOfp> => {
          const doc = JSON.parse(JSON.stringify(r.ofp)) as JsonObject
          const res = extensionOf(walls(doc).find(w => w.id === 'l-NpWallA001')!)!
          ;(res.ids as string[])[0] = name
          return importOfp(JSON.stringify(doc))
        }
        for (const name of ['l-NpWallB001', 'l-NpWallA001', 't-NpText0001', 'x-1', 'p-a b', 'point-x.y']) {
          const back = withName(name)
          if (!back.ok) fail(`ids[0] ${show(name)}: the import was refused: ${back.reason}`)
          const a = lines(back.simpledraw).find(l => l.id === 'l-NpWallA001')
          check(a !== undefined && a.start !== name && !((back.simpledraw.data as JsonObject).points as JsonObject[]).some(p => p.id === name), `ids[0] ${show(name)}: wall A came back as ${show(a)}`)
          check(back.notes.failed.length === 1 && back.notes.failed[0].carrier === 'l-NpWallA001' && /not a point id/.test(back.notes.failed[0].reason), `ids[0] ${show(name)}: failed ${show(back.notes.failed)}`)
          check(back.reportText.includes('element whose SimpleDraw-only detail could not be restored\n      l-NpWallA001'), `ids[0] ${show(name)}: ${back.reportText}`)
          c.count(1)
        }
        // A line's id is not checked for a prefix, so a wall may have one in a
        // point's form; a name equal to it names that wall, not a point.
        const pointFormed = exporting(drawing({
          points: [point('p-NpStart001', 0, 0), point('p-NpCorner01', 4, 0), point('p-NpOther001', 0, 4), point('p-NpOther002', 4, 4)],
          lines: [externalWall('l-NpWallA001', 'p-NpStart001', 'p-NpCorner01'), externalWall('p-NpWallC001', 'p-NpOther001', 'p-NpOther002')]
        }), 'a wall whose id has a point\'s form')
        const doc = JSON.parse(JSON.stringify(pointFormed.ofp)) as JsonObject
        ;(extensionOf(walls(doc).find(w => w.id === 'l-NpWallA001')!)!.ids as string[])[0] = 'p-NpWallC001'
        const named = importOfp(JSON.stringify(doc))
        if (!named.ok) fail(`ids[0] naming a wall in a point's form: the import was refused: ${named.reason}`)
        check(named.notes.failed.length === 1 && named.notes.failed[0].carrier === 'l-NpWallA001' && lines(named.simpledraw).find(l => l.id === 'l-NpWallA001')?.start !== 'p-NpWallC001',
          `ids[0] naming a wall in a point's form: failed ${show(named.notes.failed)}, lines ${show(lines(named.simpledraw))}`)
        c.count(1)

        // The same for an element held whole in the file residue: a wall of no
        // length, whose id has a point's form. The residue naming it is set aside,
        // and the held wall comes back.
        const heldFormed = exporting(drawing({
          points: [point('p-NpStart001', 0, 0), point('p-NpCorner01', 4, 0), point('p-NpZero0001', 8, 8)],
          lines: [externalWall('l-NpWallA001', 'p-NpStart001', 'p-NpCorner01'), externalWall('p-NpZeroW001', 'p-NpZero0001', 'p-NpZero0001')]
        }), 'a wall of no length whose id has a point\'s form')
        const heldDoc = JSON.parse(JSON.stringify(heldFormed.ofp)) as JsonObject
        ;(extensionOf(walls(heldDoc).find(w => w.id === 'l-NpWallA001')!)!.ids as string[])[0] = 'p-NpZeroW001'
        const held = importOfp(JSON.stringify(heldDoc))
        if (!held.ok) fail(`ids[0] naming a held element: the import was refused: ${held.reason}`)
        check(held.notes.failed.length === 1 && held.notes.failed[0].carrier === 'l-NpWallA001' && held.notes.dropped.length === 0 &&
          lines(held.simpledraw).some(l => l.id === 'p-NpZeroW001' && l.start === 'p-NpZero0001'),
        `ids[0] naming a held element: failed ${show(held.notes.failed)}, dropped ${show(held.notes.dropped)}, lines ${show(lines(held.simpledraw))}`)
        c.count(1)

        // Another tool's wall and label whose OFP ids are names in our wall's `ids`:
        // neither id has its kind's form, so both are rebuilt under new ids, and the
        // names still apply.
        const clashFree = JSON.parse(JSON.stringify(r.ofp)) as JsonObject
        walls(clashFree).push({ id: 'p-NpCorner01', start: [10, 10], end: [14, 10], leftWidth: 0.1, rightWidth: 0.1 })
        labels(clashFree).push({ id: 'p-NpStart001', text: 'Other', size: 0.2, position: [10, 12] })
        const other = importOfp(JSON.stringify(clashFree))
        if (!other.ok) fail(`another tool's elements with our point names: the import was refused: ${other.reason}`)
        const wallA = lines(other.simpledraw).find(l => l.id === 'l-NpWallA001')
        check(other.notes.failed.length === 0 && wallA?.start === 'p-NpStart001' && wallA?.end === 'p-NpCorner01' &&
          lines(other.simpledraw).some(l => l.id === hash('l', 'p-NpCorner01')) && texts(other.simpledraw).some(t => t.id === hash('t', 'p-NpStart001')),
        `another tool's elements with our point names: failed ${show(other.notes.failed)}, lines ${show(lines(other.simpledraw))}, texts ${show(texts(other.simpledraw).map(t => t.id))}`)
        c.count(1)

        const fine = withName('p-NpRenamed1')
        if (!fine.ok) fail(`a point name: the import was refused: ${fine.reason}`)
        check(lines(fine.simpledraw).find(l => l.id === 'l-NpWallA001')?.start === 'p-NpRenamed1' && fine.notes.failed.length === 0, `a point name: ${show(lines(fine.simpledraw))}, failed ${show(fine.notes.failed)}`)
        c.count(1)
      }
    },
    {
      // SimpleDraw loads a text whose fontSize is 0 or less, and OFP's label size
      // must be above 0: such a text has no label, and is kept whole in the file
      // residue, listed as kept but not shown by other tools. It comes back
      // exactly (the export's write-time check), and the import notes nothing.
      id: 'text/no-size',
      run (c) {
        for (const fontSize of [0, -0, -0.3]) {
          const sd = drawing({ texts: [text('t-NsText0001', { fontSize }), text('t-NsText0002')] })
          const r = exporting(sd, `a text with fontSize ${fontSize}`)
          check(show(labels(r.ofp).map(l => l.id)) === show(['t-NsText0002']), `fontSize ${fontSize}: labels ${show(labels(r.ofp).map(l => l.id))}`)
          const ext = extensionOf(r.ofp)
          check(show(ext?.elements) === show([text('t-NsText0001', { fontSize })]), `fontSize ${fontSize}: the file residue's elements are ${show(ext?.elements)}`)
          const line = r.report.sections.flatMap(s => s.lines).find(l => l.text.includes('size of 0 or less'))
          check(line?.text === '1 text with a size of 0 or less' && show(line.ids) === show(['t-NsText0001']), `fontSize ${fontSize}: ${r.reportText}`)
          check(!r.reportText.includes('other SimpleDraw-only detail'), `fontSize ${fontSize}: ${r.reportText}`)
          const back = importing(r.bytes, `the export of a text with fontSize ${fontSize}`)
          check(show(texts(back.simpledraw).map(t => [t.id, t.fontSize])) === show([['t-NsText0001', fontSize], ['t-NsText0002', 0.1]]), `fontSize ${fontSize}: texts ${show(texts(back.simpledraw))}`)
          c.count(5)
        }
      }
    },
    {
      // Values SimpleDraw loads that the arithmetic cannot carry: each export is
      // refused with a report in the converter's own words, never a raw error. An
      // import whose label size makes a fontSize too large to write is refused the
      // same way, not as a converter bug. A value over 1e150 m is refused either way,
      // and one of 1e150 m converts.
      id: 'refusal/values',
      run (c) {
        const twoPoints = (a: number, b: number, extra: JsonObject = {}): JsonObject => drawing({
          points: [point('p-RvStart001', a, 0), point('p-RvEnd00001', b, 0)],
          lines: [externalWall('l-RvWall0001', 'p-RvStart001', 'p-RvEnd00001', extra)]
        })
        const cases: [string, JsonObject, string][] = [
          ['a text angle of 1e307', drawing({ texts: [text('t-RvText0001', { angle: 1e307 })] }), "t-RvText0001's angle is too large to convert"],
          ['a text angle of -1e307', drawing({ texts: [text('t-RvText0001', { angle: -1e307 })] }), "t-RvText0001's angle is too large to convert"],
          ['a text angle of 1e306', drawing({ texts: [text('t-RvText0001', { angle: 1e306 })] }), "t-RvText0001's angle is too large to convert"],
          ['a fontSize of 1e308', drawing({ texts: [text('t-RvText0001', { fontSize: 1e308 })] }), "t-RvText0001's fontSize is too large to convert"],
          ['an outsideWidth of 1e308', twoPoints(0, 4, { outsideWidth: 1e308 }), 'l-RvWall0001 holds a value too large to convert'],
          ['coordinates of 1e308', twoPoints(-1e308, 1e308), 'l-RvWall0001 holds a value too large to convert']
        ]
        for (const [what, sd, reason] of cases) {
          try {
            simpledraw.toOfp(sd)
            fail(`${what}: the export wrote a file`)
          } catch (e) {
            if (!(e instanceof ConversionRefused)) fail(`${what}: threw ${(e as Error)?.constructor?.name}: ${(e as Error)?.message}`)
            check(e.reportText.includes('The file holds values the converter cannot carry: ') && e.reportText.includes(reason), `${what}: ${e.reportText}`)
          }
          c.count(1)
        }
        // A plain line not on an axis, so wide that offsetting it by its width rounds its
        // two ends together: a value too large, not a line the import would drop.
        const wide = drawing({
          points: [point('p-RvStart001', 0, 0), point('p-RvEnd00001', 4, 1)],
          lines: [{ ...externalWall('l-RvWide0001', 'p-RvStart001', 'p-RvEnd00001'), lineType: 'line', insideWidth: 1e20, outsideWidth: 0 }]
        })
        try {
          simpledraw.toOfp(wide)
          fail('a plain line 1e20 m wide: the export wrote a file')
        } catch (e) {
          if (!(e instanceof ConversionRefused)) throw e
          check(e.kind === 'refused' && e.reportText.includes("l-RvWide0001's width is too large to convert"), `a plain line 1e20 m wide: ${e.reportText}`)
        }
        // Curves whose points are all near 1e149 m: each holds several numbers too large
        // to write, and each is named once.
        const curves = JSON.parse(c.readText('test/fixtures/simpledraw/samples/20-curves.json')) as JsonObject
        const points = (curves.data as JsonObject).points as JsonObject[]
        const most = Math.max(...points.flatMap(p => [Math.abs(p.x as number), Math.abs(p.y as number)]))
        for (const p of points) { p.x = (p.x as number) / most * 1e149; p.y = (p.y as number) / most * 1e149 }
        try {
          simpledraw.toOfp(curves)
          fail('curves near 1e149 m: the export wrote a file')
        } catch (e) {
          if (!(e instanceof ConversionRefused)) throw e
          const reasons = e.reportText.split('cannot carry: ')[1]?.split('; no OFP file')[0]?.split('; ') ?? []
          check(e.kind === 'refused' && reasons.length > 1 && new Set(reasons).size === reasons.length, `curves near 1e149 m: ${e.reportText}`)
        }
        c.count(2)
        exporting(drawing({ texts: [text('t-RvText0001', { x: 1e150 })] }), 'a text at 1e150 m')
        try {
          simpledraw.toOfp(drawing({ texts: [text('t-RvText0001', { x: 1e300 })] }))
          fail('a text at 1e300 m: the export wrote a file')
        } catch (e) {
          if (!(e instanceof ConversionRefused)) throw e
          check(e.kind === 'refused' && e.reportText.includes('t-RvText0001 holds a value too large to convert'), `a text at 1e300 m: ${e.reportText}`)
        }
        c.count(2)

        // On import, by the OFP element and property: a label size whose fontSize is
        // too large. A canvas centred at -1e308, whose move would take positions past the
        // largest number, is refused for its own bounds, with whatever else is too large.
        // None points into the SimpleDraw file.
        const far = -1e308
        const view = { id: 'simpledraw.canvas', bounds: [[far - 1e293, -5], [far + 1e293, -5], [far + 1e293, 5], [far - 1e293, 5]] }
        const own = exporting(twoPoints(0, 4), 'a wall').ofp
        const added = JSON.parse(JSON.stringify(own)) as JsonObject
        const res = extensionOf(walls(added)[0])!
        res.set = { ...(isJsonObject(res.set) ? res.set : {}), '/t-RvAdded001': text('t-RvAdded001', { x: 1.7e308 }) }
        added.views = [view]
        const imports: [string, JsonObject, string][] = [
          ['a label size of 1e308', { openfloorplan: '0.0.1', labels: [{ id: 'huge', text: 'Hall', size: 1e308, position: [0, 0] }] }, "label huge's size is too large to convert"],
          ['a label moved past the largest number', { openfloorplan: '0.0.1', views: [view], labels: [{ id: 'far', text: 'Hall', size: 0.2, position: [1.7e308, 0] }] }, "label far's position is too large to convert; view simpledraw.canvas's bounds is too large to convert"],
          ['a wall moved past the largest number', { openfloorplan: '0.0.1', views: [view], walls: [{ id: 'w-far', start: [1.7e308, 0], end: [0, 0], leftWidth: 0.1, rightWidth: 0.1 }] }, "wall w-far's start is too large to convert; view simpledraw.canvas's bounds is too large to convert"],
          ['a text a residue adds, under a canvas centred past the limit', added, "view simpledraw.canvas's bounds is too large to convert"],
          // So thick that the joins' arithmetic would overflow.
          ['a wall 1e300 m thick', { openfloorplan: '0.0.1', walls: [{ id: 'w-thick', start: [0, 0], end: [4, 0], leftWidth: 1e300, rightWidth: 0.1 }, { id: 'w-other', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 }] }, "wall w-thick's leftWidth is too large to convert"],
          ['a wall 1.8e308 m thick, joined at both ends', { openfloorplan: '0.0.1', walls: [
            { id: 'w1', start: [0, 0], end: [4, 1], leftWidth: 0, rightWidth: 0.2, connections: [{ at: 'end', to: 'w2', toEnd: 'start' }] },
            { id: 'w2', start: [4, 0], end: [4, 3], leftWidth: 0, rightWidth: 0.2, connections: [{ at: 'end', to: 'w3', toEnd: 'start' }] },
            { id: 'w3', start: [4, 3], end: [0, 3], leftWidth: 1.7976931348623157e308, rightWidth: 0.2, connections: [{ at: 'end', to: 'w1', toEnd: 'start' }] }
          ] }, "wall w3's leftWidth is too large to convert"],
          ['a label 1e200 m away', { openfloorplan: '0.0.1', labels: [{ id: 'far', text: 'Hall', size: 0.2, position: [1e200, 0] }] }, "label far's position is too large to convert"],
          // A level's offset and the canvas view's bounds move every element on them.
          ['a level offset by 1e200 m', { openfloorplan: '0.0.1', levels: [{ id: 'a' }, { id: 'b', offset: [1e200, 0] }], walls: [{ id: 'w1', level: 'b', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2 }] }, "level b's offset is too large to convert"],
          ['a level offset by 1e307 m, beside one at 0', { openfloorplan: '0.0.1', levels: [{ id: 'a' }, { id: 'b', offset: [1e307, 1e307] }], walls: [{ id: 'w1', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2 }, { id: 'w2', level: 'b', start: [4, 0], end: [4, 3], leftWidth: 0, rightWidth: 0.2 }] }, "level b's offset is too large to convert"],
          ['a canvas view 1e200 m across', { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[0, 0], [1e200, 0], [1e200, 1e200], [0, 1e200]] }], walls: [{ id: 'w1', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2 }] }, "view simpledraw.canvas's bounds is too large to convert"]
        ]
        for (const [what, doc, reason] of imports) {
          const back = simpledraw.fromOfp(JSON.stringify(doc))
          check(!back.ok && back.reportText.includes(`The file holds a value the converter cannot carry (${reason})`) && !back.reportText.includes('converter bug') && !back.reportText.includes('/data/'),
            `${what}: ${back.reportText}`)
          c.count(1)
        }
        const edge = simpledraw.fromOfp(JSON.stringify({ openfloorplan: '0.0.1', labels: [{ id: 'far', text: 'Hall', size: 0.2, position: [1e150, 0] }] }))
        check(edge.ok, `a label 1e150 m away: ${edge.reportText}`)
        c.count(1)
      }
    },
    {
      // A reader must ignore a property OFP does not define and not refuse a file for it
      // (OFP §5.5), so a large number there is not a value too large. Nor is one in a view
      // other than the canvas's, which the import does not read.
      id: 'values/unknown-property-ignored',
      run (c) {
        const wall = { id: 'w1', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.2 }
        const files: [string, JsonObject][] = [
          ['a property OFP does not define', { openfloorplan: '0.0.1', walls: [{ ...wall, futureProp: 1e200 }] }],
          ['an object OFP does not define', { openfloorplan: '0.0.1', walls: [{ ...wall, vendorData: { serial: 1e229 } }] }],
          ['a view other than the canvas\'s', { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[0, 0], [10, 0], [10, 10], [0, 10]] }, { id: 'far', bounds: [[0, 0], [1e200, 0], [1e200, 1e200], [0, 1e200]] }], walls: [wall] }]
        ]
        for (const [what, doc] of files) {
          const r = simpledraw.fromOfp(JSON.stringify(doc))
          check(r.ok && lines(r.simpledraw).length === 1, `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // A flight whose going is under 0.1 mm is drawn 0.1 mm a tread, so longer than the
      // file draws it, and listed; one of an ordinary going is not.
      id: 'values/stair-going-lengthened',
      run (c) {
        const flight = (length: number, risers: number): string => JSON.stringify({ openfloorplan: '0.0.1', stairs: [{ id: 'st', start: [0, 0], direction: 0, width: 1, segments: [{ type: 'flight', risers, length }] }] })
        const cases: [string, string, boolean][] = [
          ['3 m of a million risers', flight(3, 1e6), true],
          ['1 cm of 200 risers', flight(0.01, 200), true],
          ['3 m of 12 risers', flight(3, 12), false],
          ['1.2 mm of 12 risers', flight(0.0012, 12), false]
        ]
        for (const [what, doc, listed] of cases) {
          const r = simpledraw.fromOfp(doc)
          if (!r.ok) fail(`${what}: ${r.reportText}`)
          const line = r.report.sections.flatMap(x => x.lines).find(l => l.text.includes('drawn longer'))
          check(listed ? line?.text === '1 staircase drawn longer: a flight whose going is under 0.1 mm, drawn 0.1 mm a tread' && show(line.ids) === show(['st']) : line === undefined, `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // A wall 0.03 mm long between two others, which the move onto the canvas rounds to
      // 0.0001 m: written with its ends at one point, and listed as that, not silently.
      id: 'values/rounded-to-no-length',
      run (c) {
        const doc = { openfloorplan: '0.0.1', walls: [
          { id: 'w1', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'w2', toEnd: 'start' }] },
          { id: 'w2', start: [4, 0], end: [4, 0.00003], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'w3', toEnd: 'start' }] },
          { id: 'w3', start: [4, 0.00003], end: [4, 4], leftWidth: 0.1, rightWidth: 0.1 }
        ] }
        const r = simpledraw.fromOfp(JSON.stringify(doc))
        if (!r.ok) fail(`a wall 0.03 mm long: ${r.reportText}`)
        const line = r.report.sections.flatMap(x => x.lines).find(l => l.text.includes('drawn with no length'))
        check(line?.text === '1 wall drawn with no length, its ends rounded to one point when moved' && show(line.ids) === show(['w2']), r.reportText)
        c.count(1)
      }
    },
    {
      // A level's offset or the move onto the canvas that rounds two points of a shape
      // together: a curve whose points are all one draws nothing, and a polygon written 0
      // wide, or a polyline written without one of its lines, has lost a part. Each is
      // listed, not silently: on its own line for a part, as a wall is for the whole.
      id: 'values/shapes-moved-to-no-length',
      run (c) {
        const level: JsonObject = { levels: [{ id: 'a' }, { id: 'b', offset: [5e16, 0] }], walls: [{ id: 'w2', start: [4, 0], end: [4, 3], leftWidth: 0.05, rightWidth: 0.05, level: 'b' }] }
        const cases: [string, JsonObject, Record<string, string[]>][] = [
          ['a polygon, a curve and a polyline on a level offset by 5e16 m', { openfloorplan: '0.0.1', ...level, shapes: [
            { id: 'pg', level: 'b', kind: 'polygon', outer: [[0, 0], [4, 0], [4, 3], [0, 3]] },
            { id: 'cv', level: 'b', kind: 'curve', points: [{ at: [0, 0] }, { at: [4, 0] }] },
            { id: 'p2', level: 'b', kind: 'polyline', points: [[0, 0], [4, 0], [4, 3]] }
          ] }, { 'drawn with no length': ['cv'], 'drawn with a side or part of no length': ['pg', 'p2'] }],
          ['a polyline under a canvas view 1e20 m across', { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[0, 0], [1e20, 0], [1e20, 1e20], [0, 1e20]] }], shapes: [{ id: 'p', kind: 'polyline', points: [[0, 0], [4, 0]] }] }, { 'drawn with no length': ['p'] }],
          ['a curve under a canvas view 1e20 m across', { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[0, 0], [1e20, 0], [1e20, 1e20], [0, 1e20]] }], shapes: [{ id: 'cv', kind: 'curve', points: [{ at: [0, 0] }, { at: [4, 0] }, { at: [4, 3] }] }] }, { 'drawn with no length': ['cv'] }],
          ['a polyline a little apart, on a level offset by 1 m', { openfloorplan: '0.0.1', levels: [{ id: 'a' }, { id: 'b', offset: [1, 0] }], shapes: [{ id: 'p', level: 'b', kind: 'polyline', points: [[0, 0], [4, 0], [4, 3]] }] }, {}],
          // Two of a curve's points at one place in the file are not the move's doing.
          ['a curve with two points at one place, not moved', { openfloorplan: '0.0.1', shapes: [{ id: 'cv', kind: 'curve', points: [{ at: [0, 0] }, { at: [4, 0] }, { at: [4, 0] }, { at: [4, 3] }] }] }, {}]
        ]
        for (const [what, doc, want] of cases) {
          const r = simpledraw.fromOfp(JSON.stringify(doc))
          if (!r.ok) fail(`${what}: ${r.reportText}`)
          const got: Record<string, string[]> = {}
          for (const l of r.report.sections.flatMap(x => x.lines)) {
            const k = /drawn with no length|drawn with a side or part of no length/.exec(l.text)?.[0]
            if (k !== undefined) got[k] = [...(l.ids ?? [])]
          }
          check(show(got) === show(want), `${what}: ${r.reportText}`)
          c.count(1)
        }
        // A side under 0.1 mm is not rounded away where nothing is moved: it is written
        // apart, and not listed. Moved onto a canvas centred on the content, it is.
        const polyline = { id: 'p', kind: 'polyline', points: [[0, 1], [0.00004, 1], [4, 1]] }
        for (const [what, doc, listed] of [
          ['under a canvas view centred where it is', { openfloorplan: '0.0.1', views: [{ id: 'simpledraw.canvas', bounds: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }], shapes: [polyline] }, false],
          ['moved onto a canvas centred on it', { openfloorplan: '0.0.1', shapes: [polyline] }, true]
        ] as const) {
          const r = simpledraw.fromOfp(JSON.stringify(doc))
          if (!r.ok) fail(`a polyline with a side of 0.04 mm, ${what}: ${r.reportText}`)
          const line = r.report.sections.flatMap(x => x.lines).find(l => l.text.includes('no length'))
          const at = new Map(dataList(r.simpledraw, 'points').map(p => [p.id, `${String(p.x)},${String(p.y)}`]))
          const apart = dataList(r.simpledraw, 'lines').every(l => at.get(l.start) !== at.get(l.end))
          check(listed ? !apart && line?.text === '1 shape drawn with a side or part of no length, two of its points rounded to one when moved' && show(line.ids) === show(['p']) : apart && line === undefined, `a polyline with a side of 0.04 mm, ${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // An element beyond SimpleDraw's largest canvas is listed whether the canvas comes
      // from the drawing's content or from SimpleDraw's canvas view, which every export
      // carries; one within it is not, even off the view's own canvas.
      id: 'values/beyond-canvas-under-a-view',
      run (c) {
        const view = { id: 'simpledraw.canvas', bounds: [[-12.5, -7.5], [12.5, -7.5], [12.5, 7.5], [-12.5, 7.5]] }
        const walls = (x: number): JsonObject[] => [{ id: 'w1', start: [0, 0], end: [4, 0], leftWidth: 0.05, rightWidth: 0.05 }, { id: 'far', start: [x, 0], end: [x + 4, 0], leftWidth: 0.05, rightWidth: 0.05 }]
        // With no view the drawing is centred between the two walls, so both lie beyond.
        const cases: [string, JsonObject, string[]][] = [
          ['a wall 1e7 m off, under the view', { openfloorplan: '0.0.1', views: [view], walls: walls(1e7) }, ['far']],
          ['a wall 1e5 m off, under the view', { openfloorplan: '0.0.1', views: [view], walls: walls(1e5) }, ['far']],
          ['a wall 1e7 m off, with no view', { openfloorplan: '0.0.1', walls: walls(1e7) }, ['w1', 'far']],
          ['a wall 100 m off, under the view', { openfloorplan: '0.0.1', views: [view], walls: walls(100) }, []]
        ]
        for (const [what, doc, ids] of cases) {
          const r = simpledraw.fromOfp(JSON.stringify(doc))
          if (!r.ok) fail(`${what}: ${r.reportText}`)
          const line = r.report.sections.flatMap(x => x.lines).find(l => l.text.includes('beyond SimpleDraw\'s largest canvas'))
          check(ids.length > 0 ? show(line?.ids) === show(ids) : line === undefined, `${what}: ${r.reportText}`)
          c.count(1)
        }
        // A SimpleDraw drawing with an item 100 km off its canvas converts, and its file
        // read back says the item lies beyond the canvas, as it did in the drawing.
        const far = { name: 'x', description: '', width: 25, height: 15, units: 'm', mode: 'floorplan', formatVersion: 4, data: { items: [{ id: 'i-FarSofa001', type: 'item', itemType: 'sofa', x: 100000, y: 0, angle: 0, draft: false, width: 2, length: 1, itemAttributes: {} }] } }
        const back = simpledraw.fromOfp(simpledraw.toOfp(JSON.stringify(far)).bytes)
        if (!back.ok) fail(`a SimpleDraw item 100 km off, read back: ${back.reportText}`)
        const line = back.report.sections.flatMap(x => x.lines).find(l => l.text.includes('beyond SimpleDraw\'s largest canvas'))
        check(show(line?.ids) === show(['i-FarSofa001']), `a SimpleDraw item 100 km off, read back: ${back.reportText}`)
        c.count(1)
      }
    },
    {
      // A shape drawn as one of SimpleDraw's whose corner is sharper than a canvas's mitre
      // limit allows, about 11.5°, has its box far out past that corner; whether
      // SimpleDraw's outline reaches it is not known, so it is listed. A blunter one, one
      // with no outline, and an area as sharp are each as they say.
      id: 'values/shape-sharp-corner',
      run (c) {
        const triangle = (deg: number): number[][] => { const half = 2 * Math.tan(deg / 2 * Math.PI / 180); return [[-half, 0], [half, 0], [0, 2]] }
        const cases: [string, JsonObject, string[]][] = [
          ['a triangle of 1°', { openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: triangle(1), style: { width: 0.06 } }] }, ['s']],
          ['a triangle of 11°', { openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: triangle(11), style: { width: 0.06 } }] }, ['s']],
          ['a triangle of 12°', { openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: triangle(12), style: { width: 0.06 } }] }, []],
          ['a triangle of 1° with no outline', { openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: triangle(1) }] }, []],
          ['a sliver', { openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: [[-11.5, 6.5], [11.5, 6.5], [11.5, -6.5], [-11500000, -6.5]], style: { width: 0.06 } }] }, ['s']],
          ['an area of 1°', { openfloorplan: '0.0.1', areas: [{ id: 'a', polygon: { outer: triangle(1) }, style: { width: 0.06 } }] }, ['a']]
        ]
        for (const [what, doc, ids] of cases) {
          const r = simpledraw.fromOfp(JSON.stringify(doc))
          if (!r.ok) fail(`${what}: ${r.reportText}`)
          const line = r.report.sections.flatMap(x => x.lines).find(l => l.text.includes('sharper than'))
          const noun = Object.hasOwn(doc, 'areas') ? 'area' : 'shape'
          check(ids.length > 0 ? line?.text === `1 ${noun} with a corner sharper than about 11.5°, whose outline SimpleDraw may draw out past that corner` && show(line.ids) === show(ids) : line === undefined, `${what}: ${r.reportText}`)
          c.count(1)
        }
        // SimpleDraw's own shapes never are, however sharp, with or without best effort:
        // its file converts and reads back with no such line. The same shape moved by
        // another tool is another tool's, and is.
        const look = { lineWidth: 0.01, strokeColor: '#000000', strokeStyle: 'solid', fillColor: '#888888', fillOpacity: 0 }
        const drawn = (width: number, length: number, form: JsonObject): JsonObject => ({ name: 'x', description: '', width: 10, height: 10, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points: [], texts: [], items: [{ id: 'i-SharpTri01', type: 'item', itemType: 'trapezoid', x: 0, y: 0, angle: 0, draft: false, width, length, itemAttributes: { ...form, ...look } }] } })
        const wedge = (w: number, l: number, symmetric: boolean): JsonObject => drawn(w, l, { form: 'triangle', topWidth: 0, topOffset: symmetric ? 0 : w / 2, symmetric })
        const leaning = (w: number, l: number, form: string, topOffset: number): JsonObject => drawn(w, l, { form, topWidth: form === 'parallelogram' ? w : 0.5, topOffset, symmetric: false })
        const own: [string, JsonObject][] = []
        for (const symmetric of [true, false]) {
          for (let i = 1; i <= 40; i++) {
            for (const l of [0.2, 0.3, 0.5, 1, 2, 3]) own.push([`${symmetric ? 'symmetric' : 'right'} triangle ${i / 10} × ${l}`, wedge(i / 10, l, symmetric)])
          }
        }
        for (const form of ['parallelogram', 'trapezoid']) {
          for (const w of [1, 2, 3, 4]) {
            for (const l of [0.2, 0.3, 0.5]) {
              for (const off of [2, 3, 4]) own.push([`${form} ${w} × ${l}, its top ${off} across`, leaning(w, l, form, off)])
            }
          }
        }
        for (const [name, doc] of own) {
          for (const bestEffort of [false, true]) {
            const what = `SimpleDraw's ${name}${bestEffort ? ', best effort' : ''}`
            let bytes: Uint8Array
            try {
              bytes = simpledraw.toOfp(JSON.stringify(doc), { bestEffort }).bytes
            } catch (e) {
              fail(`${what}: the export refused it: ${e instanceof Error ? e.message : String(e)}`)
            }
            const back = simpledraw.fromOfp(bytes)
            if (!back.ok) fail(`${what}, read back: ${back.reportText}`)
            check(!back.reportText.includes('sharper than'), `${what}, read back: ${back.reportText}`)
            c.count(1)
          }
        }
        // One with no sharp corner, whose rebuild is exact, carries no extension.
        const blunt = (simpledraw.toOfp(JSON.stringify(leaning(2, 2, 'parallelogram', 1))).ofp.shapes as JsonObject[])[0]
        check(blunt.extensions === undefined, `SimpleDraw's blunt parallelogram: ${show(blunt.extensions)}`)
        c.count(1)
        const ofp = simpledraw.toOfp(JSON.stringify(wedge(3, 0.5, false))).ofp
        const moved = (ofp.shapes as JsonObject[]).map(sh => ({ ...sh, outer: (sh.outer as number[][]).map(([x, y]) => [x + 1, y]) }))
        const edited = simpledraw.fromOfp(JSON.stringify({ ...ofp, shapes: moved }))
        if (!edited.ok) fail(`SimpleDraw's right triangle 3 × 0.5, moved: ${edited.reportText}`)
        const line = edited.report.sections.flatMap(x => x.lines).find(l => l.text.includes('sharper than'))
        check(show(line?.ids) === show(['i-SharpTri01']), `SimpleDraw's right triangle 3 × 0.5, moved by another tool: ${edited.reportText}`)
        c.count(1)
      }
    }
  ]
}
