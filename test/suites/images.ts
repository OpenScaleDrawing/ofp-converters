// Images, beyond what the samples and the forward and import fixtures assert whole: which
// pictures a package takes, a label on an image, background images among themselves and
// under everything else, what another tool's edit changes, and drawings that mix images with
// every other kind. Expected values are worked out here from the format's rules, never taken
// from the converter.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths, samplePicture } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { DECLARATIONS } from '../../src/simpledraw/report/declarations.ts'
import { CATCH_ALL } from '../../src/simpledraw/report/kinds-export.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { sha256Hex } from '../../src/util/hash.ts'
import { clone, type Json, type JsonObject } from '../../src/util/json.ts'
import { type AssetSource, type PictureSource } from '../../src/simpledraw/sections/images.ts'

const show = (v: unknown): string => JSON.stringify(v)
const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({ name: 'Images', description: '', width: 60, height: 60, units: 'm', mode: 'basic', data, formatVersion: 4, ...extra })
const item = (id: string, itemType: string, x: number, y: number, width: number, length: number, itemAttributes: JsonObject = {}, extra: JsonObject = {}): JsonObject =>
  ({ id, type: 'item', itemType, x, y, angle: 0, draft: false, width, length, itemAttributes, ...extra })
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const image = (id: string, n: number, x: number, y: number, width: number, length: number, attributes: JsonObject = {}, extra: JsonObject = {}): JsonObject =>
  item(id, 'image', x, y, width, length, { imageId: uuid(n), aspectRatio: width / length, fit: 'contain', ...attributes }, extra)
const text = (id: string, x: number, y: number, content: string, extra: JsonObject = {}): JsonObject => ({ id, type: 'text', x, y, draft: false, content, fontSize: 0.2, angle: 0, color: '#000000', ...extra })
const attached = (target: string, x: number, y: number): JsonObject => ({ attachment: { target, kind: 'centerOffset', params: { x, y }, deps: [target] } })
const listIn = (doc: JsonObject, key: string): JsonObject[] => (doc[key] ?? []) as JsonObject[]
const dataOf = (f: JsonObject, key: string): JsonObject[] => listIn(f.data as JsonObject, key)
const withId = (els: JsonObject[], id: string): JsonObject => els.find(e => e.id === id) ?? fail(`there is no ${id}`)

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50, 6])

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}
function reported (r: ImportResult): Record<string, string[]> {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  const problems = loadCheckProblems(r.simpledraw)
  if (problems.length > 0) fail(`SimpleDraw would not load it: ${problems.join('; ')}`)
  return Object.fromEntries(r.report.sections.flatMap(s => s.lines.map((l, i) => [s.keys![i], [...(l.ids ?? [])].sort()])))
}
const fileOf = (r: ImportResult): JsonObject => (r.ok ? r.simpledraw : fail(`the import failed: ${r.reason}`))
// Exports, imports the result back and requires it exact, with nothing noted; returns the
// OFP file, its pictures and the export's kept lines, by key.
function roundTrip (what: string, file: JsonObject, images?: PictureSource): { ofp: JsonObject, pictures: string[], kept: Record<string, string[]> } {
  const r = exporting(file, what, { images })
  const back = importing(r.bytes, what)
  sameFile(what, back.simpledraw, file)
  const kept = Object.fromEntries(r.report.sections[1].lines.map((l, i) => [r.report.sections[1].keys![i], [...(l.ids ?? [])]]))
  const problems = notesProblems(back.notes, { order: kept['drawing order'] })
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return { ofp: r.ofp, pictures: r.pictures.map(p => p.name), kept }
}

// Numbers that are the same on every run.
function random (seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A drawing of a few of every kind, thrown together so that many overlap.
function mixture (seed: number): JsonObject {
  const next = random(seed)
  const between = (a: number, b: number): number => Math.round((a + next() * (b - a)) * 100) / 100
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]
  const id = (prefix: string, n: number): string => `${prefix}-Mix${String(n).padStart(7, '0')}`
  const some = <T>(most: number, make: (n: number) => T): T[] => Array.from({ length: Math.floor(next() * (most + 1)) }, (_, n) => make(n))
  const points: JsonObject[] = []
  const point = (): string => {
    points.push({ id: id('p', points.length), type: 'point', x: between(-5, 5), y: between(-5, 5), draft: false })
    return points[points.length - 1].id as string
  }
  const layer = (): JsonObject => (next() < 0.3 ? { displayLayer: 'front' } : {})
  const lines = [
    ...some(4, n => ({ id: id('l', n), type: 'line', start: point(), end: point(), draft: false, lineType: one(['externalWall', 'internalWall']), outsideWidth: one([0, 0.1]), insideWidth: one([0.1, 0.2]), ...layer() })),
    ...some(3, n => ({ id: id('l', 100 + n), type: 'line', start: point(), end: point(), draft: false, lineType: 'line', outsideWidth: 0.05, insideWidth: 0.05, color: one(['#000000', '#ff0000']), ...layer() }))
  ]
  const turned = (it: JsonObject): JsonObject => ({ ...it, angle: one([0, 0, Math.PI / 2, 0.3]) })
  const items = [
    ...some(4, n => {
      const [w, l] = [between(0.5, 6), between(0.5, 6)]
      return turned(image(id('i', n), Math.floor(next() * 3), between(-4, 4), between(-4, 4), w, l, {
        aspectRatio: one([1, 1.5, w / l]), fit: one(['contain', 'stretch', 'cover', 'scaled']), ...(next() < 0.4 ? { background: true } : {}), ...(next() < 0.3 ? { opacity: 0.5 } : {}), ...(next() < 0.3 ? { scaleFactor: 0.5 } : {})
      }))
    }),
    ...some(3, n => turned(item(id('i', 100 + n), one(['bed', 'table', 'sofa']), between(-4, 4), between(-4, 4), between(0.5, 2), between(0.5, 2)))),
    ...some(3, n => turned(item(id('i', 200 + n), one(['oblong', 'ellipse']), between(-4, 4), between(-4, 4), between(0.5, 3), between(0.5, 3), { lineWidth: 0.02, strokeColor: '#000000', ...(next() < 0.6 ? { fillColor: '#ccddee', fillOpacity: 1 } : {}) }))),
    ...some(1, n => item(id('i', 300 + n), 'compassRose', between(-4, 4), between(-4, 4), 0.5, 1)),
    ...some(1, n => item(id('i', 400 + n), 'electricalSwitch', between(-4, 4), between(-4, 4), 0.2, 0.2))
  ].sort(() => next() - 0.5)
  const texts = [
    ...some(2, n => text(id('t', n), between(-4, 4), between(-4, 4), one(['Hall', 'A longer text']))),
    ...items.filter(() => next() < 0.3).map((it, n) => text(id('t', 100 + n), (it.x as number) + 0.25, (it.y as number) - 0.5, 'On it', attached(it.id as string, 0.25, -0.5)))
  ]
  return drawing({ points, lines, items, texts })
}

export default function suite (s: SuiteContext): Case[] {
  const sample24 = (): string => samplePaths(s.root).get('24') ?? fail('there is no sample 24')
  return [
    {
      // Sample 24's catch-all is empty because the frame's entry is declared: without that
      // row, it names the image whose frame is not the rectangle drawn, and no other.
      id: 'control-a/sample-24',
      run (c) {
        const file = c.readText(sample24())
        const catchAll = (declarations = DECLARATIONS): string[] => {
          const kept = exporting(file, 'sample 24', { declarations }).report.sections[1]
          return kept.lines.filter((_, i) => kept.keys![i] === CATCH_ALL).flatMap(l => l.ids ?? [])
        }
        check(catchAll().length === 0, `the catch-all names ${show(catchAll())} before any row is withdrawn`)
        const without = DECLARATIONS.filter(d => d.id !== 'image/frame')
        check(without.length === DECLARATIONS.length - 1, 'there is no row image/frame to withdraw')
        // The background image stores no `fit`, which that row declares too.
        const named = catchAll(without)
        check(show([...named].sort()) === show(['i-dNFfGprivm', 'i-ziKkTGw_Zr']), `the catch-all names ${show(named)}`)
        c.count(1)
      }
    },
    {
      // Which pictures go in the package: those given for an id of the store's form, asked
      // for once each, named by their first bytes and none too large; any other image links.
      id: 'images/pictures-taken',
      run (c) {
        const given: Record<string, Uint8Array> = { [uuid(1)]: PNG, [uuid(2)]: JPEG, [uuid(3)]: WEBP, [uuid(4)]: new TextEncoder().encode('<svg/>'), [uuid(5)]: new Uint8Array(10 * 1024 * 1024 + 1).fill(0) }
        given[uuid(5)].set(PNG)
        const asked: string[] = []
        const items = [
          image('i-Taken00001', 1, 0, 0, 1, 1), image('i-Taken00002', 2, 2, 0, 1, 1), image('i-Taken00003', 3, 4, 0, 1, 1), image('i-NotPicture', 4, 6, 0, 1, 1), image('i-TooLarge01', 5, 8, 0, 1, 1), image('i-NotGiven01', 6, 10, 0, 1, 1),
          image('i-SameAsOne1', 1, 0, 3, 1, 1), image('i-UpperCase1', 0, 2, 3, 1, 1, { imageId: uuid(1).replace('8000', 'A000') }), image('i-NotUuid001', 0, 4, 3, 1, 1, { imageId: 'constructor' }), image('i-Climbs0001', 0, 6, 3, 1, 1, { imageId: '../../secret' }), image('i-NoSize0001', 6, 8, 3, 0.00001, 1)
        ]
        const r = roundTrip('pictures', drawing({ items }), id => { asked.push(id); return given[id] })
        check(show(asked.sort()) === show([1, 2, 3, 4, 5, 6].map(uuid)), `asked for ${show(asked)}`)
        check(show(r.pictures) === show([`${uuid(1)}.png`, `${uuid(2)}.jpg`, `${uuid(3)}.webp`]), `took ${show(r.pictures)}`)
        const src = (id: string): Json | undefined => withId(listIn(r.ofp, 'images'), id).src
        check(src('i-Taken00002') === `assets/${uuid(2)}.jpg` && src('i-SameAsOne1') === src('i-Taken00001'), `the sources are ${show(listIn(r.ofp, 'images').map(i => i.src))}`)
        check(residueOf(withId(listIn(r.ofp, 'images'), 'i-Taken00001'))?.picture === sha256Hex(PNG), 'the picture\'s hash is not on its image')
        check(show(r.kept['linked images']) === show(['i-NotPicture', 'i-TooLarge01', 'i-NotGiven01', 'i-UpperCase1', 'i-NotUuid001']), `linked: ${show(r.kept['linked images'])}`)
        check(show(r.kept['image placeholders']) === show(['i-Climbs0001']) && show(r.kept[CATCH_ALL]) === show(['i-NoSize0001']), show(r.kept))
        c.count(items.length)
      }
    },
    {
      // A package holds 1,000 entries at most, one of them the file: of 1,001 pictures, the
      // first 999 are packed and the last two images link to SimpleDraw's store.
      id: 'images/most-pictures-packed',
      run (c) {
        const items = Array.from({ length: 1001 }, (_, k) => image(`i-Many${String(k).padStart(6, '0')}`, k, k % 40 - 20, Math.floor(k / 40) - 13, 0.5, 0.5))
        const r = roundTrip('1,001 pictures', drawing({ items }), () => PNG)
        check(r.pictures.length === 999, `${r.pictures.length} pictures packed`)
        check(show(r.kept['linked images']) === show(['i-Many000999', 'i-Many001000']), `linked: ${show(r.kept['linked images'])}`)
        c.count(1)
      }
    },
    {
      // What is drawn of a picture in its frame, turned and named, both ways.
      id: 'images/drawn-size',
      run (c) {
        const cases: [string, number, number, JsonObject, number, number][] = [
          ['wider than its frame', 3, 2, { aspectRatio: 3 }, 3, 1], ['taller', 3, 2, { aspectRatio: 0.5 }, 1, 2], ['of its frame\'s shape', 3, 2, { aspectRatio: 1.5 }, 3, 2],
          ['to within rounding', 3, 2, { aspectRatio: 1.50001 }, 3, 2], ['stretched', 3, 2, { aspectRatio: 3, fit: 'stretch' }, 3, 2], ['cropped', 3, 2, { aspectRatio: 3, fit: 'cover' }, 3, 2],
          ['scaled past its frame', 3, 2, { aspectRatio: 2, fit: 'scaled', scaleFactor: 2 }, 6, 3], ['with no ratio', 3, 2, { aspectRatio: null }, 2, 2]
        ]
        const items = cases.map(([, w, l, a], k): JsonObject => {
          const it = image(`i-Size${String(k).padStart(6, '0')}`, k, 8 * k - 28, 0, w, l, a, { angle: Math.PI / 6, name: `Picture ${k}` })
          if (a.aspectRatio === null) delete (it.itemAttributes as JsonObject).aspectRatio
          return it
        })
        const r = roundTrip('sizes', drawing({ items }))
        cases.forEach(([what, , , , w, h], k) => {
          const el = withId(listIn(r.ofp, 'images'), items[k].id as string)
          check(el.width === w && el.height === h && el.rotation === 330 && el.name === `Picture ${k}`, `${what}: ${show(el)}`)
          c.count(1)
        })
        check(r.kept[CATCH_ALL] === undefined, `other detail: ${show(r.kept[CATCH_ALL])}`)
      }
    },
    {
      // Below 1 an image is faded, which other tools do not draw; 1 says what no value says;
      // and what SimpleDraw makes of any other value nobody has said.
      id: 'images/opacity',
      run (c) {
        const cases: [Json, 'faded images' | typeof CATCH_ALL | undefined][] = [[0.5, 'faded images'], [0, 'faded images'], [1, undefined], [2, CATCH_ALL], ['0.5', CATCH_ALL]]
        const items = cases.map(([opacity], k) => image(`i-Opacity${String(k).padStart(3, '0')}`, k, 3 * k, 0, 1, 1, { opacity }))
        const r = roundTrip('opacity', drawing({ items }))
        cases.forEach(([opacity, key], k) => {
          const under = ['faded images', CATCH_ALL].filter(x => r.kept[x]?.includes(items[k].id as string))
          check(show(under) === show(key === undefined ? [] : [key]), `an opacity of ${show(opacity)} is under ${show(under)}`)
          c.count(1)
        })
      }
    },
    {
      // A drawing with no view is centred on what is drawn of it: an image SimpleDraw can
      // show, and not one that is lost.
      id: 'images/bounds',
      run (c) {
        for (const [src, x] of [[`assets/${uuid(1)}.png`, -8], ['assets/plan.png', 0]] as const) {
          const r = importOfp({ openfloorplan: '0.0.1', shapes: [{ id: 'line', kind: 'polyline', points: [[-2, -1], [2, 1]] }], images: [{ id: 'far', src, position: [17, 0], width: 2, height: 2 }] })
          if (!r.ok) fail(`the import failed: ${r.reason}`)
          check(r.notes.canvas.move[0] === x, `with ${src} it is moved by ${show(r.notes.canvas.move)}`)
          c.count(1)
        }
      }
    },
    {
      // A background image is behind everything, and joins nothing drawn on it into one
      // group; two of them are drawn the smaller frame in front, whatever OFP would do.
      id: 'images/background',
      run (c) {
        // By frame the first is in front; by the rectangle drawn, and so in OFP, behind.
        const front = image('i-BackFront1', 1, 0, 0, 6, 6)
        const behind = image('i-BackBehind', 2, 1, 0, 12, 4, { aspectRatio: 1 })
        const back = { background: true }
        for (const it of [front, behind]) Object.assign(it.itemAttributes as JsonObject, back)
        const bed = item('i-BackBed001', 'bed', 0, 0, 1.4, 2)
        const table = item('i-BackTable1', 'table', 3, 2.6, 1, 1)
        const r = roundTrip('backgrounds', drawing({ items: [front, bed, behind, table] }))
        const stacking = (list: string, id: string): string => show(withId(listIn(r.ofp, list), id).stacking)
        check(stacking('images', 'i-BackBehind') === show({ band: 'back' }) && stacking('images', 'i-BackFront1') === show({ band: 'back', order: 1 }), `the backgrounds: ${stacking('images', 'i-BackBehind')} and ${stacking('images', 'i-BackFront1')}`)
        for (const id of ['i-BackBed001', 'i-BackTable1']) check(stacking('items', id) === show(undefined), `${id} has ${stacking('items', id)}`)
        c.count(2)
        // One not in the background, over a wall and under a smaller item, is ranked with
        // the items; read back with that taken off, it is drawn in another order.
        const points = [['p-BackPoint1', -3], ['p-BackPoint2', 3]].map(([id, x]) => ({ id, type: 'point', x, y: 0, draft: false }))
        const lines = [{ id: 'l-BackWall01', type: 'line', start: 'p-BackPoint1', end: 'p-BackPoint2', draft: false, lineType: 'externalWall', outsideWidth: 0.1, insideWidth: 0.1 }]
        const over = roundTrip('over a wall', drawing({ points, lines, items: [image('i-OverWall01', 1, 0, 0, 2, 2)] }))
        check(show(withId(listIn(over.ofp, 'images'), 'i-OverWall01').stacking) === show({ band: 'items' }), `over a wall: ${show(listIn(over.ofp, 'images'))}`)
        const doc = clone(over.ofp)
        delete listIn(doc, 'images')[0].stacking
        check(show(reported(importOfp(doc)).order) === show(['i-OverWall01', 'l-BackWall01']), `with its stacking gone: ${show(reported(importOfp(doc)))}`)
        c.count(2)
      }
    },
    {
      // A label on an image is attached to it, moves with it, and keeps its tokens.
      id: 'images/labels',
      run (c) {
        const file = drawing({ items: [image('i-Labelled01', 1, 2, 1, 3, 2, { aspectRatio: 1 })], texts: [text('t-OnImage001', 2.5, -0.5, 'Site plan {w}', { ...attached('i-Labelled01', 0.5, -1.5), highlighted: true })] })
        const r = roundTrip('a label on an image', file)
        check(show(withId(listIn(r.ofp, 'labels'), 't-OnImage001').attachment) === show({ element: 'i-Labelled01', offset: [0.5, -1.5] }), show(listIn(r.ofp, 'labels')))
        c.count(1)
        const doc = clone(r.ofp)
        listIn(doc, 'images')[0].position = [5, 5]
        const moved = importOfp(doc)
        const t = withId(dataOf(fileOf(moved), 'texts'), 't-OnImage001')
        check(t.x === 5.5 && t.y === 3.5 && t.content === 'Site plan {w}' && t.highlighted === true && show(reported(moved)['changed-by-another-tool']) === show(['i-Labelled01']), `moved: ${show(t)}, ${show(reported(moved))}`)
        c.count(1)
        const gone = clone(r.ofp)
        listIn(gone, 'images')[0].src = 'https://example.org/a.png'
        const lost = importOfp(gone)
        const left = withId(dataOf(fileOf(lost), 'texts'), 't-OnImage001')
        check(left.x === 2.5 && left.y === -0.5 && left.attachment === undefined && show(reported(lost)['image-outside']) === show(['i-Labelled01']) && show(reported(lost)['label-attachment']) === show(['t-OnImage001']), `its image lost: ${show(left)}, ${show(reported(lost))}`)
        c.count(1)
      }
    },
    {
      // What each form of `src` gives back, and the lines for it.
      id: 'images/sources',
      run (c) {
        const id = uuid(7)
        const STORE = 'https://services.simpledraw.app/images/'
        const cases: [string, string | undefined, string | undefined][] = [
          [`${STORE}${id}`, id, undefined], [`${STORE}any-Id_9`, 'any-Id_9', undefined], [`assets/${id}.png`, id, 'image-assets'], [`assets/${id}.gif`, id, 'image-assets'],
          // Other tools name files by UUID too, but the store's are of version 4.
          ...[`assets/${id.replace('-4000-', '-1000-')}.png`, `assets/${id.replace('-8000-', '-c000-')}.png`, `${STORE}${id}/thumbnail`, `${STORE}${id}?x=1`, STORE, `${STORE}${id}\n`, `http://services.simpledraw.app/images/${id}`, `assets/${id.toUpperCase().replace('8', 'A')}.png`, `assets/${id}`, `assets/../assets/${id}.png`, `assets/sub/${id}.png`,
            `./assets/${id}.png`, `ASSETS/${id}.png`, 'assets/plan.png', 'data:image/png;base64,AAAA', `images/${id}.png`, `C:\\${id}.png`].map((src): [string, undefined, string] => [src, undefined, 'image-outside'])
        ]
        for (const [src, want, key] of cases) {
          const r = importOfp({ openfloorplan: '0.0.1', images: [{ id: 'g', src, position: [0, 0], width: 2, height: 1, tags: ['x:y'] }] })
          const [it] = dataOf(fileOf(r), 'items')
          check((it?.itemAttributes as JsonObject | undefined)?.imageId === want, `${show(src)} gives ${show(it)}`)
          const keys = Object.keys(reported(r)).filter(k => k.startsWith('image-'))
          check(show(keys) === show(key === undefined ? [] : [key]), `${show(src)} is reported under ${show(keys)}`)
          c.count(1)
        }
      }
    },
    {
      // Our own package: a picture as it was says nothing, also with no file to compare; one
      // with other bytes, or that could not be read, is named, and its residue still applies.
      // An edited image is another tool's, and one that held evidence alone lost nothing.
      id: 'images/evidence',
      run (c) {
        const items = [image('i-Evidence01', 1, 0, 0, 3, 2, { aspectRatio: 1 }), image('i-Evidence02', 2, 5, 0, 1, 1), image('i-Evidence03', 1, 9, 0, 1, 1)]
        const file = drawing({ items })
        const r = exporting(file, 'evidence', { images: id => (id === uuid(1) ? PNG : JPEG) })
        const assets: [string, AssetSource | undefined, string[]][] = [
          ['no package', undefined, []], ['no such file', () => undefined, []], ['as they were', n => (n.endsWith('png') ? PNG : JPEG), []],
          ['one replaced', () => PNG, ['i-Evidence02']], ['one not read', n => (n.endsWith('png') ? 'unread' : JPEG), ['i-Evidence01', 'i-Evidence03']]
        ]
        for (const [what, from, named] of assets) {
          let asked = 0
          const back = importOfp(r.bytes, { assets: from === undefined ? undefined : n => { asked++; return from(n) } })
          sameFile(what, fileOf(back), file)
          const got = reported(back)
          check(show(got) === show(named.length > 0 ? { 'image-assets': named } : {}), `${what}: ${show(got)}`)
          check(asked <= 2, `${what}: each file is read once, and ${asked} were asked for`)
          c.count(1)
        }
        const doc = clone(r.ofp)
        for (const el of listIn(doc, 'images')) el.width = (el.width as number) + 1
        const edited = reported(importOfp(doc, { assets: () => PNG }))
        check(show(edited['image-assets']) === show(['i-Evidence01', 'i-Evidence02', 'i-Evidence03']) && show(edited['changed-by-another-tool']) === show(['i-Evidence01']), `edited: ${show(edited)}`)
        c.count(1)
        for (const picture of [5, null, ['x']]) {
          const odd = clone(r.ofp)
          ;((listIn(odd, 'images')[1].extensions as JsonObject).simpledraw as JsonObject).picture = picture
          check(show(reported(importOfp(odd))['image-assets']) === show(['i-Evidence02']), `a hash of ${show(picture)}: ${show(reported(importOfp(odd)))}`)
          c.count(1)
        }
      }
    },
    {
      // SimpleDraw's own form kept in the file an LLM wrote beside an image called
      // `assets/plan.png`: the image is another tool's, and lost.
      id: 'import/r25-sample-09-unstripped/assets-name',
      run (c) {
        const input = clone(c.readJson('test/fixtures/import/r25-sample-09-unstripped/input.ofp.json') as JsonObject)
        input.images = [{ id: 'traced', src: 'assets/plan.png', position: [0, 0], width: 4, height: 3 }]
        const got = reported(importOfp(input))
        check(show(got['image-outside']) === show(['traced']) && got['image-assets'] === undefined, show(got))
        c.count(1)
      }
    },
    {
      // Images among walls, lines, shapes, furniture and texts, overlapping every way: each
      // drawing comes back exactly, with and without pictures, is valid OFP and is drawn in
      // the order SimpleDraw draws it, but for elements the export lists.
      id: 'images/mixed-drawings',
      run (c) {
        for (let seed = 1; seed <= 150; seed++) {
          const file = mixture(seed)
          const r = roundTrip(`mixture ${seed}`, file, seed % 2 === 0 ? id => (id === uuid(1) ? PNG : undefined) : undefined)
          check(isClean(checkOfp(r.ofp)), `mixture ${seed} is not valid OFP`)
          const images = dataOf(file, 'items').filter(i => i.itemType === 'image').length
          check(listIn(r.ofp, 'images').length === images, `mixture ${seed} has ${images} images, and its OFP ${listIn(r.ofp, 'images').length}`)
          c.count(1)
        }
      }
    },
    {
      // Sample 24's pictures, by the ids its file holds.
      id: 'images/sample-pictures',
      run (c) {
        const r = exporting(c.readText(sample24()), 'sample 24', { images: samplePicture(s.root) })
        for (const p of r.pictures) {
          check(p.sha256 === sha256Hex(p.data) && p.data.length > 100, `${p.name} is ${p.data.length} bytes`)
          c.count(1)
        }
      }
    }
  ]
}
