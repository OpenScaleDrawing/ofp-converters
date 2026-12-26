// OFP packages, and drawings with their pictures, through the command line's own entry: each
// case's files and what they must give were written by someone who had not seen the
// converter (`test/fixtures/packages`). Beyond them, archives made to do harm: names that
// climb out of a folder, entries that share bytes or are not what they say, links, and
// archives cut short at every length.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { unzipSync, zipSync } from 'fflate'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths, samplePicture } from '../lib/convert.ts'
import { listFiles } from '../lib/manifest.ts'
import { rawZip, type RawEntry } from '../lib/raw-zip.ts'
import { run } from '../../src/cli/main.ts'
import { MIB, ZipFile, ZipRefused } from '../../src/cli/zip.ts'
import { reportBody } from '../../src/simpledraw/report/format.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import type { Json, JsonObject } from '../../src/util/json.ts'

const DIR = 'test/fixtures/packages'
const PLACED = '529bf518-907a-433e-80b5-3fd88cd43ca1'
const BACKGROUND = '3aa3d408-37a7-48a0-8316-ff98478dd06d'
const NOT_OURS = '  1 image from the file\'s assets, which SimpleDraw shows only if its own image store holds it'
const show = (v: unknown): string => JSON.stringify(v)

async function inTemp<T> (use: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-packages-'))
  try { return await use(dir) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

interface Ran { status: number, stdout: string, stderr: string }
async function cli (dir: string, input: string, ...args: string[]): Promise<Ran> {
  const stdout: string[] = []
  const stderr: string[] = []
  const status = await run([path.join(dir, input), ...args], { stdout: l => { stdout.push(l) }, stderr: l => { stderr.push(l) } })
  return { status, stdout: stdout.join('\n'), stderr: stderr.join('\n') }
}

const read = (dir: string, f: string): string => fs.readFileSync(path.join(dir, f), 'utf8')
const entriesOf = (file: string): Record<string, Uint8Array> => unzipSync(fs.readFileSync(file))
const lines = (text: string): string[] => text.split('\n').filter(l => l !== '')

// Every file under a folder but the inputs, each zip followed by its entries in their
// order, indented: the form the expected listings have.
function listing (dir: string, inputs: readonly string[]): string[] {
  return listFiles(dir).filter(f => !inputs.includes(f)).flatMap(f => (f.endsWith('.zip') ? [f, ...Object.keys(entriesOf(path.join(dir, f))).map(e => `  ${e}`)] : [f]))
}
// Whether two listings name the same files, in any order, with the same entries in each zip
// in the same order.
function sameListing (what: string, got: readonly string[], want: readonly string[]): void {
  const blocks = (ls: readonly string[]): string[] => ls.reduce<string[]>((b, l) => { if (l.startsWith('  ')) b[b.length - 1] += `\n${l}`; else b.push(l); return b }, []).sort()
  check(show(blocks(got)) === show(blocks(want)), `${what}: wrote ${show(got)}, not ${show(want)}`)
}

// A folder's files zipped under their names, at a fixed date.
function zipFolder (abs: string): Uint8Array {
  return zipSync(Object.fromEntries(listFiles(abs).map(f => [f, fs.readFileSync(path.join(abs, f))])), { mtime: new Date(1980, 0, 1) })
}
const padded = (data: Uint8Array, length: number, fill = 0): Uint8Array => { const out = new Uint8Array(length).fill(fill); out.set(data); return out }

// The report's lines, less the names and the revision it opens with.
const body = (dir: string, f: string): string => reportBody(read(dir, f))
// The one line of a refusal's report.
function refusedAs (dir: string, f: string): string {
  const ls = lines(body(dir, f))
  check(ls[0] === 'Refused' && ls.length === 2, `${f} is not a refusal's report: ${show(ls)}`)
  return ls[1]
}
const BACK = 'Canvas taken from the file\'s simpledraw.canvas view\n\nRepaired\n  Nothing.\n\nLost\n  Nothing.\n\nChanged to fit SimpleDraw\n'
const NOTHING = `${BACK}  Nothing.\n`
// Two entries whose names differ only in / and \, which are read as one name.
const BOTH_SLASHES = /: it holds two entries whose names differ only in slashes and backslashes, which are read as one name/
const NOT_A_PACKAGE = /: it is not an OFP package, which has plan\.json at its root; to convert a SimpleDraw drawing, give its \.json file[;.]/

export default function suite (s: SuiteContext): Case[] {
  const fixture = (rel: string): string => path.join(s.root, DIR, rel)
  const expected = (c: CaseContext, id: string): string[] => lines(c.readText(`${DIR}/${id}/expected-listing.txt`))
  const INPUTS_24 = ['24-images.json', `images/${BACKGROUND}.png`, `images/${PLACED}.png`]
  // Sample 24 with its pictures, made a package in `dir`.
  async function packaged (dir: string): Promise<string> {
    fs.cpSync(fixture('package/round-trip/input'), dir, { recursive: true })
    const r = await cli(dir, '24-images.json', '--images', path.join(dir, 'images'))
    check(r.status === 0 && r.stderr === '', `to a package: ${show(r)}`)
    return path.join(dir, '24-images.ofp.zip')
  }

  return [
    {
      // Sample 24 with its pictures becomes a package holding them as they were, and comes
      // back exactly with nothing to report; the same input gives the same bytes.
      id: 'package/round-trip',
      async run (c) {
        await inTemp(async dir => {
          const zip = await packaged(dir)
          sameListing('round-trip', listing(dir, INPUTS_24), expected(c, 'package/round-trip'))
          const entries = entriesOf(zip)
          for (const id of [BACKGROUND, PLACED]) {
            check(Buffer.from(entries[`assets/${id}.png`]).equals(fs.readFileSync(path.join(dir, 'images', `${id}.png`))), `${id} is not the picture given`)
            c.count(1)
          }
          check(body(dir, '24-images.ofp.loss-report.txt') === c.readText('test/expected/reports/24-images.txt'), 'the report is not that of a drawing with its pictures')
          const bytes = fs.readFileSync(zip)
          const back = await cli(dir, '24-images.ofp.zip', '--out', path.join(dir, 'back.json'))
          check(back.status === 0, `back: ${show(back)}`)
          check(canonicalJson(JSON.parse(read(dir, 'back.json')) as Json) === canonicalJson(JSON.parse(read(dir, '24-images.json')) as Json), 'the drawing did not come back as it was')
          check(body(dir, 'back.loss-report.txt') === NOTHING, `back: ${body(dir, 'back.loss-report.txt')}`)
          const again = await cli(dir, '24-images.json', '--images', path.join(dir, 'images'), '--force')
          check(again.status === 0 && fs.readFileSync(zip).equals(bytes), 'the same drawing gave other bytes')
        })
      }
    },
    {
      // An output's name says what it holds: a package's ends .zip, and an OFP or SimpleDraw
      // file's does not. An --out that names a file of the other ending is refused, saying
      // which ending is expected, and nothing is written, not even the report. With --images,
      // what is written is known only once the drawing is converted, so it is refused then.
      id: 'cli/out-ending-matches-output',
      async run (c) {
        await inTemp(async dir => {
          fs.cpSync(fixture('package/round-trip/input'), dir, { recursive: true })
          fs.mkdirSync(path.join(dir, 'none'))
          const plain = (await cli(dir, '24-images.json', '--out', path.join(dir, 'plain.ofp.json'))).status
          check(plain === 0, 'the drawing did not convert to an OFP file')
          const before = listFiles(dir)
          const PACKAGE = 'the output is an OFP package, whose name ends .zip'
          const JSON_FILE = 'the output is a JSON file'
          for (const [what, args, says] of [
            ['a package named .json', ['24-images.json', '--images', path.join(dir, 'images'), '--out', path.join(dir, 'named.ofp.json')], PACKAGE],
            ['a package named with no ending', ['24-images.json', '--images', path.join(dir, 'images'), '--out', path.join(dir, 'named')], PACKAGE],
            ['an OFP file named .zip, no picture used', ['24-images.json', '--images', path.join(dir, 'none'), '--out', path.join(dir, 'r2.ofp.zip')], JSON_FILE],
            ['an OFP file named .zip', ['24-images.json', '--out', path.join(dir, 'r3.ofp.ZIP')], JSON_FILE],
            ['a SimpleDraw file named .zip', ['plain.ofp.json', '--out', path.join(dir, 'back.zip')], JSON_FILE]
          ] as const) {
            const [input, ...rest] = args
            const r = await cli(dir, input, ...rest, '--force')
            check(r.status === 1 && r.stdout === '' && r.stderr.includes(says) && r.stderr.includes('nothing was written'), `${what}: ${show(r)}`)
            check(show(listFiles(dir)) === show(before), `${what}: wrote ${show(listFiles(dir).filter(f => !before.includes(f)))}`)
            c.count(1)
          }
          // The ending the output has is taken.
          const zipped = await cli(dir, '24-images.json', '--images', path.join(dir, 'images'), '--out', path.join(dir, 'named.zip'))
          check(zipped.status === 0 && Object.keys(entriesOf(path.join(dir, 'named.zip'))).includes('plan.json') && fs.existsSync(path.join(dir, 'named.loss-report.txt')), `a package named .zip: ${show(zipped)}`)
          c.count(1)
        })
      }
    },
    {
      // A package and an OFP file of one drawing have different names, so neither stops the
      // other being written: an OFP file there already does not stop the package, nor a
      // package the OFP file. Neither is removed, and the report beside them is the last
      // run's. --force is needed only for a file the run would write.
      id: 'cli/package-and-file-apart',
      async run (c) {
        await inTemp(async dir => {
          fs.cpSync(fixture('package/round-trip/input'), dir, { recursive: true })
          const json = path.join(dir, '24-images.ofp.json')
          const zip = path.join(dir, '24-images.ofp.zip')
          const report = path.join(dir, '24-images.ofp.loss-report.txt')
          fs.writeFileSync(json, 'an earlier conversion')
          fs.writeFileSync(report, 'an earlier report')
          const refused = await cli(dir, '24-images.json', '--images', path.join(dir, 'images'))
          check(refused.status === 1 && refused.stderr.includes(`"${report}" already exists`) && !fs.existsSync(zip), `the report there: ${show(refused)}`)
          fs.rmSync(report)
          const packaged = await cli(dir, '24-images.json', '--images', path.join(dir, 'images'))
          check(packaged.status === 0 && fs.existsSync(zip) && read(dir, '24-images.ofp.json') === 'an earlier conversion', `an OFP file there: ${show(packaged)}`)
          c.count(1)
          fs.rmSync(json)
          fs.rmSync(report)
          const plain = await cli(dir, '24-images.json')
          check(plain.status === 0 && fs.existsSync(json) && Object.keys(entriesOf(zip)).includes('plan.json'), `a package there: ${show(plain)}`)
          c.count(1)
        })
      }
    },
    {
      id: 'package/damaged',
      async run (c) {
        await inTemp(async dir => {
          const zip = zipFolder(fixture('package/damaged/input'))
          fs.writeFileSync(path.join(dir, 'damaged.zip'), zip.subarray(0, Math.floor(zip.length / 2)))
          const r = await cli(dir, 'damaged.zip')
          check(r.status === 1 && r.stdout === '', show(r))
          const got = listing(dir, ['damaged.zip'])
          sameListing('damaged', got, expected(c, 'package/damaged'))
          c.count(got.length)
          const why = refusedAs(dir, 'damaged.loss-report.txt')
          check(why === '  The zip cannot be converted: it is damaged, or not a zip at all; no SimpleDraw file was written', why)
        })
      }
    },
    {
      // A picture put in the place of the one the export wrote is named, alone, and its
      // image comes back with its id and its frame.
      id: 'package/picture-replaced',
      async run (c) {
        await inTemp(async dir => {
          const entries = entriesOf(await packaged(dir))
          entries[`assets/${PLACED}.png`] = c.readFixture(`${DIR}/package/picture-replaced/input/assets/${PLACED}.png`)
          const apart = path.join(dir, 'apart')
          fs.mkdirSync(apart)
          fs.writeFileSync(path.join(apart, '24-images.ofp.zip'), zipSync(entries))
          const r = await cli(apart, '24-images.ofp.zip')
          check(r.status === 0, show(r))
          sameListing('picture-replaced', listing(apart, ['24-images.ofp.zip']), expected(c, 'package/picture-replaced'))
          const report = body(apart, '24-images.loss-report.txt')
          check(report === `${BACK}${NOT_OURS}\n      i-dNFfGprivm\n`, report)
          check(canonicalJson(JSON.parse(read(apart, '24-images.json')) as Json) === canonicalJson(JSON.parse(read(dir, '24-images.json')) as Json), 'the drawing did not come back as it was')
          c.count(2)
        })
      }
    },
    {
      // A zip whose names use `\` where the format says `/`, as Windows' own zip tools write
      // them, is read as if they were `/`: a package made so, with or without entries for its
      // folders, has a picture put in the place of its own named, and its own unchanged
      // picture not. Every check on a name then holds as it does for `/`: a package's
      // plan.json one folder down, written with `\`, is not at its root.
      id: 'zip/backslash-names',
      async run (c) {
        await inTemp(async dir => {
          const entries = entriesOf(await packaged(dir))
          for (const [what, replaced, folder, want] of [
            ['its own picture', false, false, NOTHING],
            ['its own picture and its folder listed', false, true, NOTHING],
            ['a picture in the place of its own', true, false, `${BACK}${NOT_OURS}\n      i-dNFfGprivm\n`]
          ] as const) {
            const apart = fs.mkdtempSync(path.join(dir, 'p-'))
            const raw = Object.entries(entries).map(([name, data]): RawEntry => ({
              name: name.replaceAll('/', '\\'),
              data: replaced && name === `assets/${PLACED}.png` ? c.readFixture(`${DIR}/package/picture-replaced/input/assets/${PLACED}.png`) : Buffer.from(data)
            }))
            fs.writeFileSync(path.join(apart, 'p.zip'), rawZip(folder ? [{ name: 'assets\\', data: '' }, ...raw] : raw))
            const back = await cli(apart, 'p.zip')
            check(back.status === 0, `a package with ${what}: ${show(back)}`)
            const report = body(apart, 'p.loss-report.txt')
            check(report === want, `a package with ${what}: ${report}`)
            c.count(1)
          }

          const plan = JSON.stringify({ openfloorplan: '0.0.1' })
          for (const name of ['x\\plan.json', '..\\plan.json', '\\plan.json']) {
            const apart = fs.mkdtempSync(path.join(dir, 'q-'))
            fs.writeFileSync(path.join(apart, 'q.zip'), rawZip([{ name, data: plan }]))
            const q = await cli(apart, 'q.zip')
            check(q.status === 1 && NOT_A_PACKAGE.test(q.stderr), `a plan named ${show(name)}: ${show(q)}`)
            c.count(1)
          }

          // A package updated by a tool that writes \, beside the / names it had: refused
          // whole, saying the two names differ only so.
          const updated = path.join(dir, 'u')
          fs.mkdirSync(updated)
          const again = `assets/${PLACED}.png`
          fs.writeFileSync(path.join(updated, 'u.zip'), rawZip([...Object.entries(entries).map(([name, data]): RawEntry => ({ name, data })), { name: again.replaceAll('/', '\\'), data: entries[again] }]))
          const u = await cli(updated, 'u.zip')
          check(u.status === 1 && BOTH_SLASHES.test(u.stderr) && show(listFiles(updated)) === show(['u.loss-report.txt', 'u.zip']), `a package updated with \\ names: ${show(u)}`)
          c.count(1)
        })
      }
    },
    {
      // Each limit, by one byte or one entry where it can be: four refuse the package, and a
      // picture over its own is only named.
      id: 'package/too-large',
      async run (c) {
        await inTemp(async dir => {
          const input = fixture('package/too-large/input')
          const plan = fs.readFileSync(path.join(input, 'plan.json'))
          const photo = fs.readFileSync(path.join(input, 'assets/photo.png'))
          const put = (name: string, entries: RawEntry[]): void => { fs.writeFileSync(path.join(dir, name), rawZip(entries)) }
          const grown = (zip: string, change: (name: string, data: Uint8Array) => Uint8Array): RawEntry[] => Object.entries(entriesOf(zip)).map(([name, data]) => ({ name, data: change(name, data) }))
          put('archive.zip', [{ name: 'plan.json', data: plan }, { name: 'assets/photo.png', data: photo }, { name: 'filler.bin', data: new Uint8Array(256 * MIB), stored: true }])
          put('entries.zip', [{ name: 'plan.json', data: plan }, ...Array.from({ length: 1000 }, (_, i): RawEntry => ({ name: `assets/x${String(i + 1).padStart(4, '0')}.png`, data: photo }))])
          put('plan.zip', [{ name: 'plan.json', data: padded(plan, 50 * MIB + 1, 0x20) }, { name: 'assets/photo.png', data: photo }])
          await inTemp(async sources => {
            const pictures = path.join(sources, 'images')
            fs.mkdirSync(pictures)
            fs.copyFileSync(path.join(input, 'many/21-pictures.json'), path.join(sources, 'many.json'))
            const drawing = JSON.parse(read(sources, 'many.json')) as { data: { items: { itemAttributes: { imageId: string } }[] } }
            for (const it of drawing.data.items) fs.copyFileSync(path.join(input, 'many/picture.png'), path.join(pictures, `${it.itemAttributes.imageId}.png`))
            check((await cli(sources, 'many.json', '--images', pictures)).status === 0, 'the drawing of 21 pictures did not convert')
            const many = grown(path.join(sources, 'many.ofp.zip'), (name, d) => (name === 'plan.json' ? d : padded(d, 10_000_000)))
            check(many.length === 22, `${many.length - 1} pictures, not 21`)
            put('total.zip', many)
          })
          await inTemp(async sources => {
            put('image.zip', grown(await packaged(sources), (name, d) => (name === `assets/${PLACED}.png` ? padded(d, 10 * MIB + 1) : d)))
          })

          const why: Record<string, RegExp> = { archive: /over 256 MiB, .*; to convert a SimpleDraw drawing, give its \.json file;/, entries: /over 1000 entries, .*; to convert a SimpleDraw drawing, give its \.json file;/, plan: /plan\.json is over 50 MiB/, total: /come to over 200 MiB/ }
          const inputs = [...Object.keys(why), 'image']
          for (const f of inputs) {
            const r = await cli(dir, `${f}.zip`)
            check(r.status === (f === 'image' ? 0 : 1), `${f}: ${show(r)}`)
            if (f !== 'image') check(why[f].test(refusedAs(dir, `${f}.loss-report.txt`)), `${f}: ${refusedAs(dir, `${f}.loss-report.txt`)}`)
            c.count(1)
          }
          sameListing('too-large', listFiles(dir).filter(f => !f.endsWith('.zip')), expected(c, 'package/too-large'))
          const report = body(dir, 'image.loss-report.txt')
          check(report === `${BACK}${NOT_OURS}\n      i-dNFfGprivm\n`, report)
        })
      }
    },
    {
      // Archives that lie: each is refused in the converter's own words, and nothing is
      // written but the report beside the input. Names that climb, name a drive or a device,
      // or clash are only names, and nothing is written under them. An entry nobody asks for is
      // not read, so one that is damaged stops nothing.
      id: 'package/hostile',
      async run (c) {
        const plan = JSON.stringify({ openfloorplan: '0.0.1' })
        const good: RawEntry = { name: 'plan.json', data: plan }
        const elsewhere = ['x/plan.json', 'PLAN.JSON', '../plan.json', '/plan.json', 'C:\\plan.json'].map((name): RawEntry => ({ name, data: plan }))
        const refused: [string, Buffer, RegExp][] = [
          ['two of one name', rawZip([good, { name: 'plan.json', data: '{}' }]), /two entries of one name/],
          ['two of one name, one written with a backslash', rawZip([good, { name: 'C:\\drive.txt', data: 'x' }, { name: 'C:/drive.txt', data: 'y' }]), BOTH_SLASHES],
          ['two of one name, the second written with a backslash', rawZip([good, { name: 'C:/drive.txt', data: 'y' }, { name: 'C:\\drive.txt', data: 'x' }]), BOTH_SLASHES],
          ['a plan reached by a traversal written with backslashes', rawZip([{ name: 'x\\..\\plan.json', data: plan }]), NOT_A_PACKAGE],
          ['entries that share bytes', rawZip([good, { name: 'assets/a.png', data: plan, sameAs: 0 }]), /: it is damaged, or not a zip/],
          ['a plan over what it says', rawZip([{ ...good, size: 3 }]), /plan\.json is damaged/],
          ['a wrong checksum', rawZip([{ ...good, crc: 1 }]), /plan\.json is damaged/],
          ['another name beside the data', rawZip([{ ...good, localName: 'plan.jsoN' }]), /plan\.json is damaged/],
          ['a link', rawZip([{ name: 'plan.json', data: 'C:/Windows/win.ini', mode: 0o120777 }]), /plan\.json is damaged/],
          ['encrypted', rawZip([{ ...good, flags: 0x801 }]), /plan\.json is damaged/],
          ['another packing', rawZip([{ ...good, method: 14 }]), /plan\.json is damaged/],
          ['data not packed as it says', rawZip([{ ...good, stored: true, method: 8 }]), /plan\.json is damaged/],
          ['more entries than it says', rawZip([good, { name: 'x', data: '' }], { count: 1 }), /: it is damaged, or not a zip/],
          ['fewer entries than it says', rawZip([good], { count: 2 }), /: it is damaged, or not a zip/],
          ['zip64', rawZip([good], { count: 0xffff }), /zip64/],
          ['a part of several', rawZip([good], { disk: 1 }), /one part/],
          ['a directory that is not there', rawZip([good], { start: 5 }), /: it is damaged, or not a zip/],
          ['a plan anywhere but at the root', rawZip(elsewhere), NOT_A_PACKAGE],
          ['nothing in it', rawZip([]), NOT_A_PACKAGE],
          ['drawings, and no plan', rawZip([{ name: 'account.json', data: '{}' }, { name: 'drawings/K (1)/K latest (v1).json', data: fs.readFileSync(fixture('package/round-trip/input/24-images.json')) }]), NOT_A_PACKAGE],
          ['more entries said than are read', rawZip([good], { count: 1001 }), /: it holds over 1000 entries, the most this converter reads in one zip; to convert a SimpleDraw drawing, give its \.json file[;.]/]
        ]
        await inTemp(async outer => {
          const dir = path.join(outer, 'a/b')
          fs.mkdirSync(dir, { recursive: true })
          const convert = async (zip: Uint8Array): Promise<{ r: Ran, wrote: string[] }> => {
            fs.writeFileSync(path.join(dir, 'x.zip'), zip)
            const r = await cli(dir, 'x.zip', '--force')
            return { r, wrote: listFiles(outer).filter(f => f !== 'a/b/x.zip') }
          }
          for (const [what, zip, why] of refused) {
            const { r, wrote } = await convert(zip)
            check(r.status === 1 && show(wrote) === show(['a/b/x.loss-report.txt']), `${what}: ${show(r)}, wrote ${show(wrote)}`)
            check(why.test(refusedAs(dir, 'x.loss-report.txt')) && why.test(r.stderr), `${what}: ${refusedAs(dir, 'x.loss-report.txt')}`)
            c.count(1)
          }
          // A backslash is read as /, so C:\drive.txt is C:/drive.txt, and the two are one name.
          const names = ['../../up.txt', '/root.txt', 'C:\\drive.txt', '..\\..\\up2.txt', 'CON', 'assets/a.png', 'ASSETS/A.PNG', 'a\u0000b', 'dir/']
          for (const zip of [
            rawZip([good, ...names.map((name): RawEntry => ({ name, data: 'x' })), { name: 'unread.txt', data: 'x', crc: 5, method: 99 }]),
            // A comment that looks like an end record is a comment.
            rawZip([good], { comment: 'PK\u0005\u0006 and more, longer than an end record is' })
          ]) {
            const { r, wrote } = await convert(zip)
            check(r.status === 0 && show(wrote) === show(['a/b/x.json', 'a/b/x.loss-report.txt']), `${show(r)}, wrote ${show(wrote)}`)
            c.count(1)
          }
        })
      }
    },
    {
      // An archive cut short at every length, and with every byte changed: what is read out
      // of it is what was put in, or it is refused, and nothing else is thrown. And however
      // much an entry unpacks to, reading stops soon after the limit.
      id: 'package/cut-and-changed',
      async run (c) {
        const plan = JSON.stringify({ openfloorplan: '0.0.1' })
        await inTemp(async dir => {
          const file = path.join(dir, 'x.zip')
          const attempt = (bytes: Uint8Array): void => {
            fs.writeFileSync(file, bytes)
            let zip: ZipFile | undefined
            try {
              zip = new ZipFile(file)
              for (const n of ['plan.json', 'assets/a.png']) {
                const got = zip.entry(n, 1000)
                if (typeof got !== 'string' && !['x', plan].includes(Buffer.from(got).toString())) fail(`read ${show(Buffer.from(got).toString())} as ${show(n)}`)
              }
            } catch (e) {
              if (!(e instanceof ZipRefused)) throw e
            } finally { zip?.close() }
            c.count(1)
          }
          const whole = rawZip([{ name: 'plan.json', data: plan }, { name: 'assets/a.png', data: 'x' }])
          for (let n = 0; n < whole.length; n++) {
            attempt(whole.subarray(0, n))
            for (const v of [0, 0xff, whole[n] ^ 1]) {
              const b = Buffer.from(whole)
              b[n] = v
              attempt(b)
            }
          }
          fs.writeFileSync(file, rawZip([{ name: 'bomb', data: new Uint8Array(300 * MIB), size: 10 }]))
          const zip = new ZipFile(file)
          try {
            check(zip.bytes < 400_000 && zip.entry('bomb', MIB) === 'too large' && zip.read < 20 * MIB, `a bomb of ${zip.bytes} bytes was read to ${zip.read}`)
          } finally { zip.close() }
          c.count(1)
        })
      }
    },
    {
      // An --out whose name ends in a dot or a space, which Windows drops from a name, is
      // refused and nothing is written, for a package's drawing or a drawing's OFP file. "."
      // and ".." still name folders.
      id: 'cli/out-trailing-dot-or-space',
      async run (c) {
        await inTemp(async dir => {
          fs.copyFileSync(fixture('package/round-trip/input/24-images.json'), path.join(dir, 'k.json'))
          fs.writeFileSync(path.join(dir, 'z.zip'), zipFolder(fixture('package/damaged/input')))
          for (const [input, out] of [['z.zip', 'y.json.'], ['z.zip', 'z.zip '], ['z.zip', 'folder.'], ['z.zip', 'folder. /'], ['z.zip', `folder.${path.sep}.`], ['k.json', 'k.ofp.json.'], ['k.json', 'k.ofp.json ']]) {
            const given = `${dir}${path.sep}${out}`
            const r = await cli(dir, input, '--out', given)
            const want = `ofp-convert: "${given}" ends in a dot or a space, which Windows drops from a name; nothing was written. Give --out a name without it`
            check(r.status === 1 && r.stderr === want && show(fs.readdirSync(dir).sort()) === show(['k.json', 'z.zip']), `${input} --out ${show(out)}: ${show(r)}, ${show(fs.readdirSync(dir))}`)
            c.count(1)
          }
          fs.mkdirSync(path.join(dir, 'in'))
          const here = await cli(dir, 'z.zip', '--out', `${path.join(dir, 'in')}${path.sep}.`)
          check(here.status === 0 && fs.existsSync(path.join(dir, 'in', 'z.json')), `--out <folder>/.: ${show(here)}`)
          c.count(1)
        })
      }
    },
    {
      // A package is not a SimpleDraw drawing, whatever --from says, and what it converts to
      // is not a package, so an --out ending .zip is refused. Nothing is written for either.
      id: 'cli/package-options-refused',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'p.zip'), zipFolder(fixture('package/damaged/input')))
          for (const [args, says] of [
            [['--from', 'simpledraw'], 'is an OFP package, not a SimpleDraw drawing; nothing was converted'],
            [['--out', path.join(dir, 'q.zip')], 'the output is a JSON file']
          ] as const) {
            const r = await cli(dir, 'p.zip', ...args)
            check(r.status === 1 && r.stdout === '' && r.stderr.includes(says) && show(listFiles(dir)) === show(['p.zip']), `${args[0]}: ${show(r)}, ${show(listFiles(dir))}`)
            c.count(1)
          }
        })
      }
    },
    {
      // Of two files for one picture's id in the folder --images names, the first by name
      // whose bytes are a picture is taken: a .jpg that is not one does not hide the .png
      // beside it. Where none is a picture, the image links to SimpleDraw's store.
      id: 'cli/picture-by-its-bytes',
      async run (c) {
        const png = fs.readFileSync(fixture(`package/round-trip/input/images/${PLACED}.png`))
        const notAPicture = Buffer.from('notajpg')
        for (const [what, files, packed] of [
          ['a .jpg that is not a picture before a .png', { [`${PLACED}.jpg`]: notAPicture, [`${PLACED}.png`]: png }, true],
          ['a .png before a .webp that is not a picture', { [`${PLACED}.png`]: png, [`${PLACED}.webp`]: notAPicture }, true],
          ['neither a picture', { [`${PLACED}.jpg`]: notAPicture, [`${PLACED}.png`]: notAPicture }, false]
        ] as const) {
          await inTemp(async dir => {
            fs.copyFileSync(fixture('package/round-trip/input/24-images.json'), path.join(dir, 'k.json'))
            fs.mkdirSync(path.join(dir, 'images'))
            for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'images', name), data)
            const r = await cli(dir, 'k.json', '--images', path.join(dir, 'images'))
            const out = path.join(dir, `k.ofp.${packed ? 'zip' : 'json'}`)
            check(r.status === 0 && fs.existsSync(out), `${what}: ${show(r)}`)
            if (packed) check(Buffer.from(entriesOf(out)[`assets/${PLACED}.png`] ?? []).equals(png), `${what}: the picture packed is not the .png`)
          })
          c.count(1)
        }
      }
    },
    {
      // The API as a browser gets it holds neither the zip library nor any of the command
      // line; the command line, built the same way, is found to hold both.
      id: 'browser/no-zip-code',
      async run (c) {
        const holds = async (entry: string, platform: 'browser' | 'node'): Promise<string[]> => {
          const r = await build({ entryPoints: [path.join(s.root, entry)], bundle: true, platform, format: 'esm', write: false, metafile: true, logLevel: 'silent' })
          const inputs = Object.keys(r.metafile.inputs)
          return ['fflate', 'src/cli/'].filter(x => inputs.some(f => f.includes(x)))
        }
        check(show(await holds('src/index.ts', 'browser')) === show([]), `the browser build holds ${show(await holds('src/index.ts', 'browser'))}`)
        check(show(await holds('src/cli/main.ts', 'node')) === show(['fflate', 'src/cli/']), 'the search does not find what the command line holds')
        c.count(1)
      }
    },
    {
      // Example 4: sample 24's two images as the example gives them, with their pictures and
      // without, and back.
      id: 'we/4',
      async run (c) {
        const rel = samplePaths(s.root).get('24') ?? fail('there is no sample 24')
        const text = c.readText(rel)
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'a.json'), text)
          for (const id of [BACKGROUND, PLACED]) fs.writeFileSync(path.join(dir, `${id}.png`), samplePicture(s.root)(id) ?? fail(`no picture ${id}`))
          const want = (src: (id: string) => string): JsonObject[] => [
            { id: 'i-ziKkTGw_Zr', src: src(BACKGROUND), position: [0, 0], width: 12, height: 9, stacking: { band: 'back' } },
            { id: 'i-dNFfGprivm', src: src(PLACED), position: [-3.5, 0.2], width: 2.25, height: 2.25 }
          ]
          const same = (what: string, doc: string, w: JsonObject[]): void => {
            const got = ((JSON.parse(doc) as JsonObject).images as JsonObject[]).map(({ extensions: _, ...el }) => el)
            check(canonicalJson(got) === canonicalJson(w), `${what}: ${show(got)}, not ${show(w)}`)
          }
          check((await cli(dir, 'a.json', '--images', dir)).status === 0, 'sample 24 did not convert with its pictures')
          same('with its pictures', Buffer.from(entriesOf(path.join(dir, 'a.ofp.zip'))['plan.json']).toString(), want(id => `assets/${id}.png`))
          check((await cli(dir, 'a.json', '--force')).status === 0, 'sample 24 did not convert without its pictures')
          same('without them', read(dir, 'a.ofp.json'), want(id => `https://services.simpledraw.app/images/${id}`))
          for (const f of ['a.ofp.zip', 'a.ofp.json']) {
            const r = await cli(dir, f, '--out', path.join(dir, 'back.json'), '--force')
            check(r.status === 0 && canonicalJson(JSON.parse(read(dir, 'back.json')) as Json) === canonicalJson(JSON.parse(text) as Json) && body(dir, 'back.loss-report.txt') === NOTHING, `${f} back: ${show(r)}`)
            c.count(1)
          }
        })
      }
    }
  ]
}
