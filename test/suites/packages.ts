// OFP packages and SimpleDraw's data downloads, through the command line's own entry: each
// case's files and what they must give were written by someone who had not seen the
// converter (`test/fixtures/packages`). Beyond them, archives made to do harm: names that
// climb out of a folder, entries that share bytes or are not what they say, links, and
// archives cut short at every length.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { unzipSync, zipSync } from 'fflate'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths, samplePicture } from '../lib/convert.ts'
import { listFiles } from '../lib/manifest.ts'
import { rawZip, type RawEntry } from '../lib/raw-zip.ts'
import { DRAWINGS, MAX_WRITTEN_BYTES, drawingsIn, safeName } from '../../src/cli/download.ts'
import { CONVERSION_LIMITS, type Limits } from '../../src/cli/isolated.ts'
import { run } from '../../src/cli/main.ts'
import { DOWNLOAD_LIMITS, MIB, ZipFile, ZipRefused } from '../../src/cli/zip.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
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
  return await limited(undefined, dir, input, ...args)
}
// The same, within limits lowered for a test.
async function limited (limits: Limits | undefined, dir: string, input: string, ...args: string[]): Promise<Ran> {
  const stdout: string[] = []
  const stderr: string[] = []
  const status = await run([path.join(dir, input), ...args], { stdout: l => { stdout.push(l) }, stderr: l => { stderr.push(l) } }, limits)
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
function zipFolder (abs: string, change: (name: string, data: Uint8Array) => Uint8Array = (_, d) => d): Uint8Array {
  return zipSync(Object.fromEntries(listFiles(abs).map(f => [f, change(f, fs.readFileSync(path.join(abs, f)))])), { mtime: new Date(1980, 0, 1) })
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
// The refusal of a drawing past the limit on what one run writes, of `mib` MiB.
const WRITTEN_LIMIT = (mib: number): string => `The drawing was not converted: the files written from this download would come to over ${mib} MiB, the most this converter writes from one download. Convert each part of the download on its own (SimpleDraw splits a large download into parts of about 250 MB), or save a drawing from SimpleDraw as a .json file and convert it on its own, without --images to leave its pictures out`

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

  // A download: its files zipped and converted, against its expected listing and summary.
  const download = (id: string, exit: number, options: { make?: () => Uint8Array, more?: (c: CaseContext, dir: string, r: Ran) => void, convert?: typeof cli } = {}): Case => ({
    id: `bundle/${id}`,
    async run (c) {
      const make = options.make ?? (() => zipFolder(fixture(`bundle/${id}/input`)))
      await inTemp(async dir => {
        fs.writeFileSync(path.join(dir, `${id}.zip`), make())
        const r = await (options.convert ?? cli)(dir, `${id}.zip`)
        check(r.status === exit, `${id}: ${show(r)}`)
        const got = listing(dir, [`${id}.zip`])
        sameListing(id, got, expected(c, `bundle/${id}`))
        c.count(got.length)
        const unrevised = (t: string): string => t.replace(/^Mapping revision \d+$/m, 'Mapping revision')
        const [summary, want] = [read(dir, `${id}-ofp/summary.txt`), c.readText(`${DIR}/bundle/${id}/expected-summary.txt`)]
        check(unrevised(summary) === unrevised(want), `${id}: the summary is\n${summary}\nnot\n${want}`)
        for (const f of got.filter(f => /\.ofp\.(json|zip)$/.test(f))) {
          const file = path.join(dir, f)
          const doc = JSON.parse(f.endsWith('.zip') ? Buffer.from(entriesOf(file)['plan.json']).toString() : fs.readFileSync(file, 'utf8')) as Json
          check(isClean(checkOfp(doc)), `${id}: ${f} is not valid OFP`)
        }
        options.more?.(c, dir, r)
      })
    }
  })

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
      // them, is read as if they were `/`: a download made so converts, with its picture,
      // and a package made so has a picture put in the place of its own named, and its own
      // unchanged picture not. Every check on a name then holds as it does for `/`: a
      // package's plan.json one folder down, written with `\`, is not at its root.
      id: 'zip/backslash-names',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        const png = fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`))
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'dl.zip'), rawZip([{ name: 'drawings\\K (1)\\', data: '' }, { name: 'drawings\\K (1)\\K latest (v1).json', data: drawing }, { name: `images\\${id}.png`, data: png }]))
          const r = await cli(dir, 'dl.zip')
          const out = path.join(dir, 'dl-ofp', 'K (1).ofp.zip')
          check(r.status === 0 && fs.existsSync(out), `a download: ${show(r)}`)
          check(Buffer.from(entriesOf(out)[`assets/${id}.png`] ?? []).equals(png), 'a download: its picture is not packed')
          c.count(1)

          const entries = entriesOf(await packaged(dir))
          for (const [what, replaced, want] of [
            ['its own picture', false, NOTHING],
            ['a picture in the place of its own', true, `${BACK}${NOT_OURS}\n      i-dNFfGprivm\n`]
          ] as const) {
            const apart = fs.mkdtempSync(path.join(dir, 'p-'))
            const raw = Object.entries(entries).map(([name, data]): RawEntry => ({
              name: name.replaceAll('/', '\\'),
              data: replaced && name === `assets/${PLACED}.png` ? c.readFixture(`${DIR}/package/picture-replaced/input/assets/${PLACED}.png`) : Buffer.from(data)
            }))
            fs.writeFileSync(path.join(apart, 'p.zip'), rawZip(raw))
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
            check(q.status === 1 && /neither an OFP package/.test(q.stderr), `a plan named ${show(name)}: ${show(q)}`)
            c.count(1)
          }

          // A download updated by a tool that writes \, beside the / names it had: refused
          // whole, saying the two names differ only so.
          const updated = path.join(dir, 'u')
          fs.mkdirSync(updated)
          fs.writeFileSync(path.join(updated, 'u.zip'), rawZip([
            { name: 'drawings/K (1)/K latest (v1).json', data: drawing }, { name: `images/${id}.png`, data: png },
            { name: 'drawings\\K (1)\\K latest (v1).json', data: drawing }
          ]))
          const u = await cli(updated, 'u.zip')
          check(u.status === 1 && BOTH_SLASHES.test(u.stderr) && !fs.existsSync(path.join(updated, 'u-ofp')), `a download updated with \\ names: ${show(u)}`)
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

          const why: Record<string, RegExp> = { archive: /over 256 MiB/, entries: /over 1000 entries/, plan: /plan\.json is over 50 MiB/, total: /come to over 200 MiB/ }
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
      // or clash are only names, and nothing is written under them.
      id: 'package/hostile',
      async run (c) {
        const plan = JSON.stringify({ openfloorplan: '0.0.1' })
        const good: RawEntry = { name: 'plan.json', data: plan }
        const elsewhere = ['x/plan.json', 'PLAN.JSON', '../plan.json', '/plan.json', 'C:\\plan.json'].map((name): RawEntry => ({ name, data: plan }))
        const refused: [string, Buffer, RegExp][] = [
          ['two of one name', rawZip([good, { name: 'plan.json', data: '{}' }]), /two entries of one name/],
          ['two of one name, one written with a backslash', rawZip([good, { name: 'C:\\drive.txt', data: 'x' }, { name: 'C:/drive.txt', data: 'y' }]), BOTH_SLASHES],
          ['two of one name, the second written with a backslash', rawZip([good, { name: 'C:/drive.txt', data: 'y' }, { name: 'C:\\drive.txt', data: 'x' }]), BOTH_SLASHES],
          ['a plan reached by a traversal written with backslashes', rawZip([{ name: 'x\\..\\plan.json', data: plan }]), /neither an OFP package/],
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
          ['a plan anywhere but at the root', rawZip(elsewhere), /neither an OFP package/],
          ['nothing in it', rawZip([]), /neither an OFP package/]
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
            rawZip([good, ...names.map((name): RawEntry => ({ name, data: 'x' }))]),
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
              zip = new ZipFile(file, DOWNLOAD_LIMITS)
              for (const n of zip.names) {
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
          const zip = new ZipFile(file, DOWNLOAD_LIMITS)
          try {
            check(zip.bytes < 400_000 && zip.entry('bomb', MIB) === 'too large' && zip.read < 20 * MIB, `a bomb of ${zip.bytes} bytes was read to ${zip.read}`)
          } finally { zip.close() }
          c.count(1)
        })
      }
    },
    download('two-drawings', 0, {
      more (c, dir) {
        const zip = entriesOf(path.join(dir, 'two-drawings-ofp/Kitchen plan (1a2b3c4d).ofp.zip'))
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        check(Buffer.from(zip[`assets/${id}.png`]).equals(c.readFixture(`${DIR}/bundle/two-drawings/input/images/${id}.png`)), 'the picture is not the one in the download')
      }
    }),
    download('no-images-folder', 0, {
      more (_c, dir) {
        check(/1 image linked from SimpleDraw's image store: [^\n]*\n {6}i-photo00001\n/.test(read(dir, 'no-images-folder-ofp/Hallway (0badcafe).ofp.loss-report.txt')), 'the image is not listed as linked')
      }
    }),
    download('hostile-names', 1, {
      make () {
        const entries = JSON.parse(fs.readFileSync(fixture('bundle/hostile-names/input/entries.json'), 'utf8')) as { entry: string, file: string }[]
        return rawZip(entries.map(e => ({ name: e.entry, data: fs.readFileSync(fixture(`bundle/hostile-names/input/${e.file}`)) })))
      }
    }),
    download('one-fails', 1, {
      more (_c, dir) {
        const why = refusedAs(dir, 'one-fails-ofp/Broken (99999999).ofp.loss-report.txt')
        check(/JSON/.test(why), why)
      }
    }),
    download('too-large', 1, {
      make: () => zipFolder(fixture('bundle/too-large/input'), (name, d) => (name.includes('Mansion') ? padded(d, 50 * MIB + 1, 0x20) : d)),
      more (_c, dir) {
        const why = refusedAs(dir, 'too-large-ofp/Mansion (77777777).ofp.loss-report.txt')
        check(why === '  The drawing is over 50 MiB, the most this converter reads; no OFP file was written', why)
      }
    }),
    // Parts of a download SimpleDraw split into parts: each says so, and words what is
    // missing as probably in another part. A drawing whose latest version is in another part
    // is no failure of this one, so the run succeeds.
    download('part-first', 0, {
      more (_c, _dir, r) {
        check(/drawings\/Garden \(5e6f7a8b\)\/ has no latest version in this part; it is probably in another part of this download/.test(r.stderr), `printed ${show(r.stderr)}`)
      }
    }),
    download('part-pictures-only', 0),
    download('part-no-account', 0),
    {
      // The last part of a split download has the account's files and pictures, and may have
      // no drawings: it is a download with nothing to convert, not a zip of another kind, and the
      // run succeeds, saying the zip holds no drawings, as a part with no drawings does too. The
      // account's files alone, with no pictures, drawings or part file, are a zip of neither kind,
      // refused, since contents.txt is a common name. A part file beside the account's files is
      // in no part SimpleDraw writes, so that zip is a whole download: no part line, and a folder
      // with no latest version is a failure, worded as a whole download's is. In a part, the same
      // folder is no failure. A part's number is printed only from one part file whose number is
      // a whole one.
      id: 'bundle/part-edges',
      async run (c) {
        const png = fs.readFileSync(fixture('bundle/two-drawings/input/images/c0ffee00-1234-4abc-9def-0123456789ab.png'))
        const older = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        const sections = 'Converted\n  Nothing.\n\nNot converted\n  Nothing.\n\nOlder versions, skipped\n  Nothing.\n'
        const unrevised = (t: string): string => t.replace(/^Mapping revision \d+$/m, 'Mapping revision')
        const LOOKS = 'This looks like a part of a download SimpleDraw split into parts (it has neither account.json nor contents.txt): a drawing\'s versions and pictures can be in another part, so convert each part.'
        const NONE = '; it holds no drawings'
        await inTemp(async dir => {
          for (const [name, entries, exit, summary, stdoutEnd] of [
            ['last-part', [{ name: 'account.json', data: '{}' }, { name: 'contents.txt', data: 'x' }, { name: 'images/c0ffee00-1234-4abc-9def-0123456789ab.png', data: png }], 0,
              `Data download: last-part.zip -> last-part-ofp\nMapping revision\nThis zip holds no drawings. If it is the last part of a download SimpleDraw split into parts, that is expected: convert each part.\n\n${sections}`, NONE],
            ['account-only', [{ name: 'account.json', data: '{}' }], 1, '(none)', ''],
            ['contents-only', [{ name: 'contents.txt', data: 'x' }], 1, '(none)', ''],
            ['both-account-files', [{ name: 'account.json', data: '{}' }, { name: 'contents.txt', data: 'x' }, { name: 'images/', data: '' }], 1, '(none)', ''],
            ['part-only', [{ name: 'part-3.txt', data: 'x' }], 0,
              `Data download: part-only.zip -> part-only-ofp\nMapping revision\nPart 3 of a download SimpleDraw split into parts (part-3.txt): a drawing's versions and pictures can be in another part, so convert each part.\nThis zip holds no drawings.\n\n${sections}`, NONE],
            ['part-huge-number', [{ name: 'part-99999999999999999999999.txt', data: 'x' }], 0, `Data download: part-huge-number.zip -> part-huge-number-ofp\nMapping revision\n${LOOKS}\nThis zip holds no drawings.\n\n${sections}`, NONE],
            ['two-part-files', [{ name: 'part-2.txt', data: 'x' }, { name: 'part-1.txt', data: 'x' }], 0, `Data download: two-part-files.zip -> two-part-files-ofp\nMapping revision\n${LOOKS}\nThis zip holds no drawings.\n\n${sections}`, NONE],
            ['forged-part', [{ name: 'account.json', data: '{}' }, { name: 'contents.txt', data: 'x' }, { name: 'part-3.txt', data: 'x' }, { name: 'drawings/A (12345678)/A v1 2026-01-01.json', data: older }], 1,
              'Data download: forged-part.zip -> forged-part-ofp\nMapping revision\n\nConverted\n  Nothing.\n\nNot converted\n  drawings/A (12345678)/: it has no latest version\n\nOlder versions, skipped\n  drawings/A (12345678)/A v1 2026-01-01.json\n', 'Not converted 1'],
            ['part-no-latest', [{ name: 'part-2.txt', data: 'x' }, { name: 'drawings/A (12345678)/A v1 2026-01-01.json', data: older }], 0,
              'Data download: part-no-latest.zip -> part-no-latest-ofp\nMapping revision\nPart 2 of a download SimpleDraw split into parts (part-2.txt): a drawing\'s versions and pictures can be in another part, so convert each part.\n\nConverted\n  Nothing.\n\nNot converted\n  drawings/A (12345678)/: its latest version is probably in another part of this download; convert that part too\n\nOlder versions, skipped\n  drawings/A (12345678)/A v1 2026-01-01.json\n', 'Not converted 1']
          ] as [string, RawEntry[], number, string, string][]) {
            fs.writeFileSync(path.join(dir, `${name}.zip`), rawZip(entries))
            const r = await cli(dir, `${name}.zip`)
            const got = fs.existsSync(path.join(dir, `${name}-ofp/summary.txt`)) ? unrevised(read(dir, `${name}-ofp/summary.txt`)) : '(none)'
            check(r.status === exit && got === summary && r.stdout.trimEnd().endsWith(stdoutEnd), `${name}: exit ${r.status}, summary\n${got}\n${show(r.stdout)}\n${show(r.stderr)}`)
            if (exit === 1 && summary === '(none)') check(/neither an OFP package/.test(r.stderr), `${name}: ${show(r.stderr)}`)
            c.count(1)
          }
        })
      }
    },
    {
      // An --out whose name ends in a dot or a space, which Windows drops from a name, is
      // refused and nothing is written: a download's folder, or a single drawing's output.
      // "." and ".." still name folders.
      id: 'bundle/out-trailing-dot-or-space',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'z.zip'), zipFolder(fixture('bundle/two-drawings/input')))
          fs.copyFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'), path.join(dir, 'k.json'))
          for (const [input, out] of [['z.zip', 'y.json.'], ['z.zip', 'z.zip '], ['z.zip', 'folder.'], ['z.zip', 'folder. /'], ['z.zip', `folder.${path.sep}.`], ['k.json', 'k.ofp.json.'], ['k.json', 'k.ofp.json ']]) {
            const given = `${dir}${path.sep}${out}`
            const r = await cli(dir, input, '--out', given)
            const want = `ofp-convert: "${given}" ends in a dot or a space, which Windows drops from a name; nothing was written. Give --out a name without it`
            check(r.status === 1 && r.stderr === want && show(fs.readdirSync(dir).sort()) === show(['k.json', 'z.zip']), `${input} --out ${show(out)}: ${show(r)}, ${show(fs.readdirSync(dir))}`)
            c.count(1)
          }
          fs.mkdirSync(path.join(dir, 'in'))
          fs.copyFileSync(path.join(dir, 'z.zip'), path.join(dir, 'in', 'z.zip'))
          const here = await limited(undefined, path.join(dir, 'in'), 'z.zip', '--out', `${path.join(dir, 'in')}${path.sep}.`)
          check(here.status === 0 && fs.existsSync(path.join(dir, 'in', 'z-ofp', 'summary.txt')), `--out <folder>/.: ${show(here)}`)
          c.count(1)
        })
      }
    },
    download('account-never-read', 0, {
      // Through the command itself, so that both its streams are seen whole.
      async convert (dir, input) {
        const p = spawnSync(process.execPath, ['--no-warnings', path.join(s.root, 'src/cli/main.ts'), path.join(dir, input)], { encoding: 'utf8' })
        return { status: p.status ?? -1, stdout: p.stdout, stderr: p.stderr }
      },
      more (c, dir, r) {
        const MARKER = 'marker-never-read-7q2x'
        const holds = (b: Uint8Array | string): boolean => Buffer.from(b).toString('latin1').toLowerCase().includes(MARKER)
        for (const f of ['account.json', 'contents.txt']) check(holds(c.readFixture(`${DIR}/bundle/account-never-read/input/${f}`)), `the search does not find the text that is in ${f}`)
        const out = path.join(dir, 'account-never-read-ofp')
        for (const f of listFiles(out)) {
          const bytes = fs.readFileSync(path.join(out, f))
          const inside = f.endsWith('.zip') ? Object.entries(entriesOf(path.join(out, f))) : []
          check(!holds(f) && !holds(bytes) && !inside.some(([n, d]) => holds(n) || holds(d)), `${f} holds the text`)
        }
        for (const stream of [r.stdout, r.stderr]) {
          check(!holds(stream) && !/account|contents/.test(stream.replaceAll('account-never-read', '')), `printed ${show(stream)}`)
          c.count(1)
        }
      }
    }),
    {
      // The account's files are not read even to find that they are damaged: it stops nothing,
      // and is not mentioned.
      id: 'bundle/account-damaged',
      async run (c) {
        const drawing = fs.readFileSync(fixture('bundle/account-never-read/input/drawings/Studio (ccccdddd)/Studio latest (v1).json'))
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'a.zip'), rawZip([{ name: 'account.json', data: 'x', crc: 5, method: 99 }, { name: 'contents.txt', data: 'y', localName: 'contents.tx!' }, { name: 'drawings/S (1)/S latest (v1).json', data: drawing }]))
          const r = await cli(dir, 'a.zip')
          check(r.status === 0 && r.stderr === '' && !/account|contents/.test(r.stdout + read(dir, 'a-ofp/summary.txt')), show(r))
        })
        c.count(1)
      }
    },
    {
      // How a download's files are told apart: the highest version is the latest, a folder
      // without one is named, and so is a drawing in no folder of its own. And the names made
      // from a folder's, which Windows must take.
      id: 'bundle/which-drawings',
      async run (c) {
        const d = DRAWINGS
        const got = drawingsIn([d, `${d}A (1)/`, `${d}A (1)/A latest (v9).json`, `${d}A (1)/A latest (v10).json`, `${d}A (1)/A v2 2026-01-01.json`, `${d}A (1)/note.txt`, `${d}B/B v1.json`, `${d}C/`, `${d}loose latest (v1).json`, `${d}D/deep/D latest (v1).json`, 'account.json', 'images/x.png', `other/${d}E/E latest (v1).json`])
        const want = {
          latest: [{ entry: `${d}A (1)/A latest (v10).json`, name: 'A (1)' }],
          older: [`${d}A (1)/A latest (v9).json`, `${d}A (1)/A v2 2026-01-01.json`, `${d}B/B v1.json`],
          noLatest: [`${d}B/`, `${d}C/`],
          misplaced: [`${d}D/deep/D latest (v1).json`, `${d}loose latest (v1).json`]
        }
        check(show(got) === show(want), show(got))
        c.count(1)
        // A drawing one folder too deep is named once, as not in a folder of its own; the
        // folder it is in holds no drawing, and is not named as having no latest version.
        for (const deep of [`${d}../evil (12345678)/x latest (v1).json`, `${d}A/B/x.json`]) {
          const one = drawingsIn([deep])
          check(show(one) === show({ latest: [], older: [], noLatest: [], misplaced: [deep] }), `${deep}: ${show(one)}`)
          c.count(1)
        }
        // So also where the zip lists its folders as entries of their own, as Info-ZIP's
        // `zip -r` does, before or after what is in them; an empty folder is still named.
        for (const names of [[`${d}A/`, `${d}A/B/`, `${d}A/B/x.json`, `${d}C/`], [`${d}A/B/x.json`, `${d}A/B/`, `${d}A/`, `${d}C/`]]) {
          const listed = drawingsIn(names)
          check(show(listed) === show({ latest: [], older: [], noLatest: [`${d}C/`], misplaced: [`${d}A/B/x.json`] }), `${show(names)}: ${show(listed)}`)
          c.count(1)
        }
        // A latest version whose ending is in capitals is the latest, as its ending makes it
        // a drawing.
        const upper = drawingsIn([`${d}C (3)/C latest (v2).JSON`, `${d}C (3)/C latest (v1).json`])
        check(show(upper) === show({ latest: [{ entry: `${d}C (3)/C latest (v2).JSON`, name: 'C (3)' }], older: [`${d}C (3)/C latest (v1).json`], noLatest: [], misplaced: [] }), show(upper))
        c.count(1)
        const names: [string, string][] = [
          ['con', 'con_'], ['CON.', 'CON_'], ['nul.tar.gz', 'nul_.tar.gz'], ['COM1 .x', 'COM1 _.x'], ['COM10', 'COM10'], ['console', 'console'],
          ['', '_'], ['. .', '_'], ['..', '_'], ['a/b\\c:d', 'a_b_c_d'], ['x\u0000\n\u0085y', 'x___y'], ['ends. . ', 'ends']
        ]
        for (const [from, to] of names) {
          check(safeName(from) === to, `${show(from)} became ${show(safeName(from))}, not ${show(to)}`)
          c.count(1)
        }
        const clash = drawingsIn(['P', 'p', 'P (2)', 'P.'].map((f, i) => `${d}${f}/x latest (v${i}).json`)).latest.map(l => l.name.toLowerCase())
        check(clash.length === 4 && new Set(clash).size === 4, `names that clash: ${show(clash)}`)
        c.count(1)
      }
    },
    {
      // A small archive cannot unpack without end: drawings that each show a picture of their
      // own are converted until the archive has unpacked to 100 times its size, and the rest
      // are named.
      id: 'bundle/growth',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'), 'utf8')
        const picture = padded(fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`)), 10 * MIB)
        const N = 24
        // The picture's id with its last two digits the drawing's number.
        const idOf = (i: number): string => id.slice(0, -2) + String(i).padStart(2, '0')
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'g.zip'), rawZip(Array.from({ length: N }, (_, i): RawEntry[] => [
            { name: `images/${idOf(i)}.png`, data: picture },
            { name: `drawings/K (${String(i).padStart(2, '0')})/K latest (v1).json`, data: drawing.replaceAll(id, idOf(i)) }
          ]).flat()))
          const r = await cli(dir, 'g.zip')
          // 200 MiB is read whatever the archive's size: 20 pictures of 10 MiB, with a drawing each.
          const packages = listFiles(path.join(dir, 'g-ofp')).filter(f => f.endsWith('.zip')).length
          check(r.status === 1 && packages === 20, `${packages} converted: ${r.stderr.slice(0, 300)}`)
          const why = refusedAs(dir, 'g-ofp/K (23).ofp.loss-report.txt')
          check(why === '  The drawing was not read: the zip unpacks to over 100 times its size; no OFP file was written', why)
          check(read(dir, 'g-ofp/summary.txt').includes('  drawings/K (23)/K latest (v1).json: see K (23).ofp.loss-report.txt\n'), 'the summary does not name the last drawing')
        })
        c.count(1)
      }
    },
    {
      // Of two files for one picture's id, in a download's images or in the folder --images
      // names, the first by name whose bytes are a picture is taken: a .jpg that is not one
      // does not hide the .png beside it. Where none is a picture, the image links to
      // SimpleDraw's store, as before.
      id: 'bundle/picture-by-its-bytes',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        const png = fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`))
        const notAPicture = Buffer.from('notajpg')
        await inTemp(async dir => {
          for (const [what, files, packed] of [
            ['a .jpg that is not a picture before a .png', { [`${id}.jpg`]: notAPicture, [`${id}.png`]: png }, png],
            ['a .png before a .webp that is not a picture', { [`${id}.png`]: png, [`${id}.webp`]: notAPicture }, png],
            ['neither a picture', { [`${id}.jpg`]: notAPicture, [`${id}.png`]: notAPicture }, undefined]
          ] as const) {
            const zipped = `${dir}/dl.zip`
            fs.writeFileSync(zipped, rawZip([...Object.entries(files).map(([name, data]): RawEntry => ({ name: `images/${name}`, data })), { name: 'drawings/K (1)/K latest (v1).json', data: drawing }]))
            const r = await cli(dir, 'dl.zip', '--force')
            const out = path.join(dir, 'dl-ofp', `K (1).ofp.${packed === undefined ? 'json' : 'zip'}`)
            check(r.status === 0 && fs.existsSync(out), `${what}, in a download: ${show(r)}`)
            if (packed !== undefined) check(Buffer.from(entriesOf(out)[`assets/${id}.png`] ?? []).equals(packed), `${what}, in a download: the picture packed is not the .png`)
            fs.rmSync(path.join(dir, 'dl-ofp'), { recursive: true })
            fs.mkdirSync(path.join(dir, 'images'))
            for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'images', name), data)
            fs.writeFileSync(path.join(dir, 'k.json'), drawing)
            const f = await cli(dir, 'k.json', '--images', path.join(dir, 'images'))
            const file = path.join(dir, `k.ofp.${packed === undefined ? 'json' : 'zip'}`)
            check(f.status === 0 && fs.existsSync(file), `${what}, with --images: ${show(f)}`)
            if (packed !== undefined) check(Buffer.from(entriesOf(file)[`assets/${id}.png`] ?? []).equals(packed), `${what}, with --images: the picture packed is not the .png`)
            for (const x of fs.readdirSync(dir)) fs.rmSync(path.join(dir, x), { recursive: true })
            c.count(2)
          }
        })
      }
    },
    {
      // A picture many drawings show is counted once towards what the archive unpacks to,
      // whichever drawings read it: 24 drawings showing one picture of 10 MiB unpack to
      // about 10 MiB, not 240, and all of them convert, each a package holding the picture.
      id: 'bundle/shared-picture-counted-once',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        const picture = padded(fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`)), 10 * MIB)
        const N = 24
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'g.zip'), rawZip([{ name: `images/${id}.png`, data: picture }, ...Array.from({ length: N }, (_, i): RawEntry => ({ name: `drawings/K (${String(i).padStart(2, '0')})/K latest (v1).json`, data: drawing }))]))
          const r = await cli(dir, 'g.zip')
          const packages = listFiles(path.join(dir, 'g-ofp')).filter(f => f.endsWith('.zip'))
          check(r.status === 0 && packages.length === N, `${packages.length} converted: ${r.stderr.slice(0, 300)}`)
          for (const f of packages) {
            check(Buffer.from(entriesOf(path.join(dir, 'g-ofp', f))[`assets/${id}.png`] ?? []).equals(picture), `${f} does not hold the picture`)
            c.count(1)
          }
        })
      }
    },
    {
      // What one run writes from a download is limited, as what it reads is: a small zip
      // whose 40 drawings all show one picture would otherwise write the picture 40 times.
      // With the limit lowered to 50 MiB, the drawings whose packages fit are converted; the
      // rest are not, even one small enough to fit, and each one's report says which limit it
      // met and what to do.
      id: 'bundle/written-limit',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        const picture = padded(fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`)), 10 * MIB)
        const N = 40
        await inTemp(async dir => {
          // Last, a drawing whose picture is not in the zip, so small that it would fit.
          const small: RawEntry = { name: 'drawings/Z/Z latest (v1).json', data: drawing.toString().replaceAll(id, 'c0ffee00-0000-4abc-9def-0123456789ab') }
          fs.writeFileSync(path.join(dir, 'w.zip'), rawZip([{ name: `images/${id}.png`, data: picture }, ...Array.from({ length: N }, (_, i): RawEntry => ({ name: `drawings/K (${String(i).padStart(2, '0')})/K latest (v1).json`, data: drawing })), small]))
          check(fs.statSync(path.join(dir, 'w.zip')).size < 100_000, 'the zip is not small')
          const r = await limited({ ...CONVERSION_LIMITS, downloadWrittenBytes: 50 * MIB }, dir, 'w.zip')
          const out = path.join(dir, 'w-ofp')
          const packages = listFiles(out).filter(f => f.endsWith('.zip'))
          const bytes = listFiles(out).reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0)
          check(r.status === 1 && packages.length === 4, `${packages.length} converted: ${r.stderr.slice(0, 300)}`)
          check(bytes <= 50 * MIB + 64 * 1024, `${bytes} bytes written`)
          const why = refusedAs(dir, 'w-ofp/K (39).ofp.loss-report.txt')
          check(why === `  ${WRITTEN_LIMIT(50)}; no OFP file was written`, why)
          check(refusedAs(dir, 'w-ofp/K (04).ofp.loss-report.txt') === why, 'the first drawing past the limit says otherwise')
          check(refusedAs(dir, 'w-ofp/Z.ofp.loss-report.txt') === why, 'a small drawing after the limit was met says otherwise')
          check(/Converted 4; Not converted 37$/.test(r.stdout), r.stdout.slice(-200))
          c.count(1)
        })
        // The limit is the read limit's figure, 2 GiB.
        check(MAX_WRITTEN_BYTES === DOWNLOAD_LIMITS.bytes && MAX_WRITTEN_BYTES === 2048 * MIB, `the limit is ${MAX_WRITTEN_BYTES}`)
        c.count(1)
      }
    },
    {
      // Every report a run writes counts towards what it may write, a refusal's as much as a
      // converted drawing's, and a refusal names at most 20 problems, each cut short. Ten
      // drawings, each with 2,000 points SimpleDraw would not load, give ten refusals of
      // about 1.5 KB each, not 150 KB; with the limit lowered to 6,000 bytes the first
      // four reports are written and the rest are not, the summary saying why. Every line
      // on stderr stays short.
      id: 'bundle/written-limit-refusals',
      async run (c) {
        const N = 2000
        const bad = JSON.stringify({
          name: 'Bad', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { points: Array.from({ length: N }, (_, i) => ({ id: `x${i}`, type: 'point', x: i / 100, y: 0, draft: false })) }
        })
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'r.zip'), rawZip([{ name: 'account.json', data: '{}' }, ...Array.from({ length: 10 }, (_, i): RawEntry => ({ name: `drawings/D${i} (0000000${i})/D${i} latest (v1).json`, data: bad }))]))
          const all = await cli(dir, 'r.zip')
          const out = path.join(dir, 'r-ofp')
          const reports = listFiles(out).filter(f => f.endsWith('.loss-report.txt'))
          check(all.status === 1 && reports.length === 10, `without a lower limit: ${reports.length} reports, ${all.stdout.slice(-200)}`)
          for (const f of reports) {
            const why = refusedAs(out, f)
            check(why.length < 2000 && why.includes(`; and ${N - 20} more; no OFP file was written`), `${f}: ${why.length} characters: ${why.slice(0, 200)}...${why.slice(-200)}`)
            c.count(1)
          }
          fs.rmSync(out, { recursive: true })
          const r = await limited({ ...CONVERSION_LIMITS, downloadWrittenBytes: 6000 }, dir, 'r.zip')
          const written = listFiles(out).filter(f => f !== 'summary.txt')
          const bytes = written.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0)
          check(r.status === 1 && written.length === 4 && bytes <= 6000, `with a limit of 6000 bytes: wrote ${show(written)}, ${bytes} bytes`)
          const notWritten = lines(read(dir, 'r-ofp/summary.txt')).filter(l => l.endsWith(': its report was not written: the files written from this download came to the most this converter writes from one download'))
          check(notWritten.length === 6, `the summary names ${notWritten.length} drawings whose report was not written: ${read(dir, 'r-ofp/summary.txt')}`)
          check(r.stderr.split('\n').every(l => l.length < 2500) && r.stderr.split('\n').length === 10, `stderr: ${r.stderr.split('\n').map(l => l.length).join(', ')} characters a line`)
          c.count(1)
          // One problem naming an id of 50,000 characters, in a drawing on its own: cut short.
          fs.writeFileSync(path.join(dir, 'long.json'), JSON.stringify({ ...JSON.parse(bad), data: { points: [{ id: 'x'.repeat(50000), type: 'point', x: 0, y: 0, draft: false }] } }))
          const long = await cli(dir, 'long.json')
          const why = refusedAs(dir, 'long.ofp.loss-report.txt')
          check(long.status === 1 && why.length < 1000 && /\.\.\. \(\d+ more characters\)/.test(why) && long.stderr.length < 1500, `one long id: ${why.length} characters in the report, ${long.stderr.length} on stderr`)
          c.count(1)
        })
      }
    },
    {
      // An honest download whose 110 drawings all show one picture of 8 MiB writes about
      // 880 MiB, under the limit on what one run writes, and every drawing converts.
      id: 'bundle/written-limit-honest',
      async run (c) {
        const id = 'c0ffee00-1234-4abc-9def-0123456789ab'
        const drawing = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Kitchen plan (1a2b3c4d)/Kitchen plan latest (v3).json'))
        // Bytes that do not pack, after the picture's own.
        const png = fs.readFileSync(fixture(`bundle/two-drawings/input/images/${id}.png`))
        const picture = padded(png, 8 * MIB)
        let x = 0x2545f491
        for (let i = png.length; i < picture.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; picture[i] = x & 0xff }
        const N = 110
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'h.zip'), rawZip([{ name: `images/${id}.png`, data: picture, stored: true }, ...Array.from({ length: N }, (_, i): RawEntry => ({ name: `drawings/K (${String(i).padStart(3, '0')})/K latest (v1).json`, data: drawing }))]))
          const r = await cli(dir, 'h.zip')
          const packages = listFiles(path.join(dir, 'h-ofp')).filter(f => f.endsWith('.zip'))
          check(r.status === 0 && packages.length === N, `${packages.length} converted: ${r.stderr.slice(0, 300)}`)
          c.count(packages.length)
        })
      }
    },
    {
      // A download's output is a folder, and a name says what it holds: an --out ending .zip
      // or .json, in any case, is refused and nothing is written, as is one that names such a
      // folder with a trailing "." segment. A folder already there of such a name takes the
      // output inside it, as for a single file.
      id: 'bundle/out-names-a-folder',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'z.zip'), zipFolder(fixture('bundle/two-drawings/input')))
          for (const [out, ending] of [['dl.zip', '.zip'], ['DL.Zip', '.Zip'], ['dl.json', '.json'], ['dl.ofp.JSON', '.JSON'], [`dl.json${path.sep}.`, '.json'], ['dl.zip/.', '.zip']]) {
            const given = `${dir}${path.sep}${out}`
            const r = await cli(dir, 'z.zip', '--out', given)
            const want = `the output is a folder, and "${given}" ends ${ending}, as a file's name does; nothing was written. Give --out a name without that ending`
            check(r.status === 1 && r.stderr === `ofp-convert: ${want}` && show(fs.readdirSync(dir)) === show(['z.zip']), `--out ${out}: ${show(r)}`)
            c.count(1)
          }
          fs.mkdirSync(path.join(dir, 'there.zip'))
          const inside = await cli(dir, 'z.zip', '--out', path.join(dir, 'there.zip'))
          check(inside.status === 0 && fs.existsSync(path.join(dir, 'there.zip', 'z-ofp', 'summary.txt')), `--out a folder named there.zip: ${show(inside)}`)
          c.count(1)
        })
      }
    },
    {
      // An output folder that is there is left alone without `--force`; a link of its name is
      // never written through; and a drawing whose output cannot be written is named and the
      // rest go on.
      id: 'bundle/output-folder',
      async run (c) {
        await inTemp(async dir => {
          const zip = zipFolder(fixture('bundle/two-drawings/input'))
          const at = (f: string): string => path.join(dir, f)
          fs.writeFileSync(at('z.zip'), zip)
          fs.mkdirSync(at('z-ofp'))
          fs.writeFileSync(at('z-ofp/mine.txt'), 'mine')
          const kept = await cli(dir, 'z.zip')
          check(kept.status === 1 && /already exists/.test(kept.stderr) && show(listFiles(at('z-ofp'))) === show(['mine.txt']), show(kept))
          const forced = await cli(dir, 'z.zip', '--force')
          check(forced.status === 0 && read(dir, 'z-ofp/mine.txt') === 'mine' && fs.existsSync(at('z-ofp/summary.txt')), show(forced))
          c.count(2)
          fs.mkdirSync(at('elsewhere'))
          fs.symlinkSync(at('elsewhere'), at('y-ofp'), 'junction')
          fs.writeFileSync(at('y.zip'), zip)
          const through = await cli(dir, 'y.zip', '--force')
          check(through.status === 1 && /is not a folder/.test(through.stderr) && fs.readdirSync(at('elsewhere')).length === 0, show(through))
          c.count(1)
          const garden = fs.readFileSync(fixture('bundle/two-drawings/input/drawings/Garden (5e6f7a8b)/Garden latest (v1).json'))
          fs.writeFileSync(at('w.zip'), rawZip([{ name: 'drawings/blocked/a latest (v1).json', data: garden }, { name: 'drawings/ok/a latest (v1).json', data: garden }]))
          fs.mkdirSync(at('w-ofp/blocked.ofp.json'), { recursive: true })
          const blocked = await cli(dir, 'w.zip', '--force')
          check(blocked.status === 1 && show(listFiles(at('w-ofp'))) === show(['ok.ofp.json', 'ok.ofp.loss-report.txt', 'summary.txt']) && read(dir, 'w-ofp/summary.txt').includes('  drawings/blocked/a latest (v1).json: its output could not be written\n'), show(blocked))
          c.count(1)
          // A name too long for Windows is cut, keeping the drawing's id.
          fs.writeFileSync(at('v.zip'), rawZip([{ name: `drawings/${'n'.repeat(400)} (0badcafe)/a latest (v1).json`, data: garden }]))
          const long = await cli(dir, 'v.zip')
          const cut = `${'n'.repeat(189)} (0badcafe)`
          check(long.status === 0 && show(listFiles(at('v-ofp'))) === show([`${cut}.ofp.json`, `${cut}.ofp.loss-report.txt`, 'summary.txt']), show(long))
          c.count(1)
        })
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
