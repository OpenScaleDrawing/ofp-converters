// Files made to cost the converter: work that grows with the square of a drawing, and what
// the command line does with a drawing that would take more memory or time than it gives one.
// Every such file is made here, small, never kept.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { check, DidNotRun, type Case, type SuiteContext } from '../lib/case.ts'
import { listFiles } from '../lib/manifest.ts'
import { rawZip, type RawEntry } from '../lib/raw-zip.ts'
import { safeName } from '../../src/cli/download.ts'
import type { Limits } from '../../src/cli/isolated.ts'
import { run } from '../../src/cli/main.ts'
import { nameOf } from '../../src/cli/zip.ts'
import { reportBody } from '../../src/simpledraw/report/format.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { fingerprinted } from '../../src/simpledraw/fingerprint.ts'
import type { JsonObject } from '../../src/util/json.ts'

const DOWNLOAD = 'test/fixtures/packages/bundle/two-drawings/input'
const GARDEN = `${DOWNLOAD}/drawings/Garden (5e6f7a8b)/Garden latest (v1).json`
const PLACED = '529bf518-907a-433e-80b5-3fd88cd43ca1'
const BACKGROUND = '3aa3d408-37a7-48a0-8316-ff98478dd06d'
const show = (v: unknown): string => JSON.stringify(v)

async function inTemp<T> (use: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-hostile-'))
  try { return await use(dir) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

interface Ran { status: number, stdout: string[], stderr: string[] }
async function cli (limits: Limits | undefined, ...argv: string[]): Promise<Ran> {
  const stdout: string[] = []
  const stderr: string[] = []
  const status = await run(argv, { stdout: l => { stdout.push(l) }, stderr: l => { stderr.push(l) } }, limits)
  return { status, stdout, stderr }
}

// A drawing whose list of items is `mib` MiB of empty objects: little packed, and far more
// unpacked into objects. `where` puts them outside every list instead, in a key of its own.
function emptyObjects (mib: number, where: 'items' | 'elsewhere' = 'items'): string {
  const many = '[' + '{},'.repeat(Math.floor(mib * 1024 * 1024 / 3)) + '{}]'
  const data = where === 'items' ? `{"items":${many}}` : `{"points":[]},"drawingVR":{"junk":${many}}`
  return `{"name":"x","width":10,"height":10,"units":"m","mode":"floorplan","formatVersion":4,"data":${data}}`
}

// The refusal's line of a report: what follows "Refused".
function refusedAs (file: string): string {
  const lines = reportBody(fs.readFileSync(file, 'utf8')).split('\n').filter(l => l !== '')
  check(lines[0] === 'Refused' && lines.length === 2, `${file} is not a refusal's report: ${show(lines)}`)
  return lines[1]
}

// Nothing the runtime says: no stack, no message of the engine's.
function plain (lines: readonly string[]): void {
  for (const l of lines) check(l.startsWith('ofp-convert: ') && !/FATAL|heap|stack|\n\s+at /i.test(l), `printed ${show(l)}`)
}

// `n` walls, every one with an end at one point.
export function star (n: number): JsonObject {
  const points = [{ id: 'p-centre', type: 'point', x: 0, y: 0, draft: false }]
  const lines: JsonObject[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    points.push({ id: `p-${i}`, type: 'point', x: Math.round(5e4 * Math.cos(a)) / 1e4, y: Math.round(5e4 * Math.sin(a)) / 1e4, draft: false })
    lines.push({ id: `l-${i}`, type: 'line', start: 'p-centre', end: `p-${i}`, draft: false, lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1 })
  }
  return { name: 'Star', width: 40, height: 40, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points, lines } }
}

export default function suite (s: SuiteContext): Case[] {
  const fixture = (rel: string): Buffer => fs.readFileSync(path.join(s.root, rel))
  return [
    {
      // Walls that all meet at one point: for four times the walls, the text fingerprints are
      // taken of is under six times as much. Asking again, for each wall end there, whether
      // each other end's residue applies would give sixteen.
      id: 'export/walls-at-one-point-scaling',
      run (c) {
        const measure = (n: number): number => {
          fingerprinted.characters = 0
          const r = toOfp(star(n))
          check((r.ofp.walls as JsonObject[]).length === n, `${n} walls: ${(r.ofp.walls as JsonObject[]).length} converted`)
          check(fingerprinted.characters > 0, `${n} walls: nothing was counted`)
          return fingerprinted.characters
        }
        const [small, large] = [measure(30), measure(120)]
        check(large < 6 * small, `30 walls: ${small} characters; 120 walls: ${large}`)
        c.count(1)
      }
    },
    {
      // A download of a few KB whose one drawing unpacks to millions of objects: that drawing
      // fails, with a report saying it needs more memory than a conversion is given; the one
      // after it converts; and the summary says so. So does a single drawing whose objects lie
      // outside every list. Nothing the runtime says is printed.
      id: 'cli/drawing-over-memory',
      async run (c) {
        const limits = { memoryMiB: 64, seconds: 300 }
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/x/x latest (v1).json', data: emptyObjects(16) }, { name: 'drawings/y/y latest (v1).json', data: fixture(GARDEN) }]))
          check(fs.statSync(path.join(dir, 'd.zip')).size < 64 * 1024, 'the download is not small')
          const r = await cli(limits, path.join(dir, 'd.zip'))
          check(r.status === 1 && show(listFiles(path.join(dir, 'd-ofp'))) === show(['summary.txt', 'x.ofp.loss-report.txt', 'y.ofp.json', 'y.ofp.loss-report.txt']), show(r))
          const why = refusedAs(path.join(dir, 'd-ofp/x.ofp.loss-report.txt'))
          check(why === '  The drawing needs more memory than this converter gives one conversion (64 MiB); no OFP file was written', why)
          check(fs.readFileSync(path.join(dir, 'd-ofp/summary.txt'), 'utf8').includes('\nNot converted\n  drawings/x/x latest (v1).json: see x.ofp.loss-report.txt\n'), 'the summary does not name the drawing')
          plain(r.stderr)
          c.count(1)

          fs.writeFileSync(path.join(dir, 'j.json'), emptyObjects(1, 'elsewhere'))
          const single = await cli(limits, path.join(dir, 'j.json'))
          check(single.status === 1 && single.stdout.length === 0 && show(listFiles(dir).filter(f => f.startsWith('j.'))) === show(['j.json', 'j.ofp.loss-report.txt']), show(single))
          const one = refusedAs(path.join(dir, 'j.ofp.loss-report.txt'))
          check(one === '  The file needs more memory than this converter gives one conversion (64 MiB); no OFP file was written', one)
          check(single.stderr.length === 1, show(single.stderr))
          plain(single.stderr)
          c.count(1)

          // One too large even to tell what it is: no report, since there is no telling which
          // output it would have had, as for any file that is neither kind.
          fs.writeFileSync(path.join(dir, 'k.json'), emptyObjects(8, 'elsewhere'))
          const unread = await cli(limits, path.join(dir, 'k.json'))
          check(unread.status === 1 && show(listFiles(dir).filter(f => f.startsWith('k.'))) === show(['k.json']), show(unread))
          check(show(unread.stderr) === show([`ofp-convert: "${path.join(dir, 'k.json')}" was not converted: it needs more memory than this converter gives one conversion (64 MiB)`]), show(unread.stderr))
          c.count(1)
        })
      }
    },
    {
      // A drawing whose walls all meet at one point, too many to convert in the time a
      // conversion is given: it fails, with a report saying so, and the drawing after it
      // converts. A single drawing the same.
      id: 'cli/drawing-over-time',
      async run (c) {
        const limits = { memoryMiB: 2048, seconds: 10 }
        await inTemp(async dir => {
          const slow = JSON.stringify(star(4000))
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/x/x latest (v1).json', data: slow }, { name: 'drawings/y/y latest (v1).json', data: fixture(GARDEN) }]))
          const r = await cli(limits, path.join(dir, 'd.zip'))
          check(r.status === 1 && show(listFiles(path.join(dir, 'd-ofp'))) === show(['summary.txt', 'x.ofp.loss-report.txt', 'y.ofp.json', 'y.ofp.loss-report.txt']), show(r))
          const why = refusedAs(path.join(dir, 'd-ofp/x.ofp.loss-report.txt'))
          check(why === '  The drawing takes longer than this converter gives one conversion (10 seconds); no OFP file was written', why)
          plain(r.stderr)
          c.count(1)

          fs.writeFileSync(path.join(dir, 's.json'), slow)
          const single = await cli(limits, path.join(dir, 's.json'))
          check(single.status === 1 && !fs.existsSync(path.join(dir, 's.ofp.json')), show(single))
          const one = refusedAs(path.join(dir, 's.ofp.loss-report.txt'))
          check(one === '  The file takes longer than this converter gives one conversion (10 seconds); no OFP file was written', one)
          plain(single.stderr)
          c.count(1)
        })
      }
    },
    {
      // A run stopped before it wrote anything leaves its output folder empty: the next run
      // writes in it without `--force`.
      id: 'bundle/empty-output-folder',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/y/y latest (v1).json', data: fixture(GARDEN) }]))
          fs.mkdirSync(path.join(dir, 'd-ofp'))
          const r = await cli(undefined, path.join(dir, 'd.zip'))
          check(r.status === 0 && show(listFiles(path.join(dir, 'd-ofp'))) === show(['summary.txt', 'y.ofp.json', 'y.ofp.loss-report.txt']), show(r))
        })
        c.count(1)
      }
    },
    {
      // Every name Windows keeps for a device, in any case and with any ending, and characters
      // that would show a name otherwise than it is: none reaches a file name.
      id: 'bundle/device-and-hidden-names',
      async run (c) {
        const names: [string, string][] = [
          ['COM\u00b9', 'COM\u00b9_'], ['lpt\u00b2.json', 'lpt\u00b2_.json'], ['Com\u00b3 .x', 'Com\u00b3 _.x'], ['LPT\u00b9', 'LPT\u00b9_'],
          ['CONIN$', 'CONIN$_'], ['conout$.txt', 'conout$_.txt'], ['CONIN$ (12345678)', 'CONIN$ (12345678)'], ['com\u00b9\u00b2', 'com\u00b9\u00b2'],
          ['x\u202eslm.exe', 'x_slm.exe'], ['a\u200bb', 'a_b'], ['a\u2066b\u2069', 'a_b_'], ['a\u200e\u200fb', 'a__b'], ['a\u2028b\u2029', 'a_b_'], ['\ufeffa', '_a']
        ]
        for (const [from, to] of names) {
          check(safeName(from) === to, `${show(from)} became ${show(safeName(from))}, not ${show(to)}`)
          c.count(1)
        }
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/x\u202eslm.exe/a latest (v1).json', data: fixture(GARDEN) }]))
          const r = await cli(undefined, path.join(dir, 'd.zip'))
          check(r.status === 0 && show(listFiles(path.join(dir, 'd-ofp'))) === show(['summary.txt', 'x_slm.exe.ofp.json', 'x_slm.exe.ofp.loss-report.txt']), show(r))
        })
        c.count(1)
      }
    },
    {
      // Names in a download made long by characters printed escaped: each is printed cut short,
      // and stderr names only the first of many.
      id: 'bundle/names-printed-short',
      async run (c) {
        const N = 30
        await inTemp(async dir => {
          const entries: RawEntry[] = Array.from({ length: N }, (_, i) => ({ name: `drawings/${String(i).padStart(2, '0')}${'\u0001'.repeat(3000)}.json`, data: '{}' }))
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([...entries, { name: 'drawings/y/y latest (v1).json', data: fixture(GARDEN) }]))
          const r = await cli(undefined, path.join(dir, 'd.zip'))
          const summary = fs.readFileSync(path.join(dir, 'd-ofp/summary.txt'), 'utf8').split('\n')
          const longest = Math.max(...summary.map(l => l.length), ...r.stderr.map(l => l.length))
          check(r.status === 1 && longest < 600, `a line of ${longest} characters`)
          check(summary.filter(l => l.includes('is not in a folder of its own') || l.includes('it is not in a folder of its own')).length === N, 'the summary does not name each')
          check(summary.some(l => l.startsWith('  drawings/00\\u0001') && l.endsWith('more characters): it is not in a folder of its own')), show(summary.slice(0, 8)))
          const named = r.stderr.filter(l => l.includes('is not in a folder of its own'))
          check(named.length === 20 && r.stderr.some(l => l.endsWith(`: and ${N - 20} more, named in ${path.join(dir, 'd-ofp', 'summary.txt')}`)), show(r.stderr.map(l => l.slice(-120))))
        })
        c.count(1)
      }
    },
    {
      // A picture in --images that is a link to a file elsewhere is not followed: the image
      // links to SimpleDraw's store, and the rest are packed.
      id: 'cli/images-links-not-followed',
      async run (c) {
        await inTemp(async dir => {
          const input = path.join(s.root, 'test/fixtures/packages/package/round-trip/input')
          fs.copyFileSync(path.join(input, '24-images.json'), path.join(dir, 'a.json'))
          fs.mkdirSync(path.join(dir, 'pictures'))
          fs.mkdirSync(path.join(dir, 'elsewhere'))
          fs.copyFileSync(path.join(input, `images/${BACKGROUND}.png`), path.join(dir, `pictures/${BACKGROUND}.png`))
          fs.copyFileSync(path.join(input, `images/${PLACED}.png`), path.join(dir, `elsewhere/private.png`))
          try {
            fs.symlinkSync(path.join(dir, 'elsewhere/private.png'), path.join(dir, `pictures/${PLACED}.png`), 'file')
          } catch (e) {
            throw new DidNotRun(`this machine cannot make a link to a file: ${(e as Error).message}`)
          }
          const r = await cli(undefined, path.join(dir, 'a.json'), '--images', path.join(dir, 'pictures'))
          check(r.status === 0, show(r))
          const names = Object.keys(unzipSync(fs.readFileSync(path.join(dir, 'a.ofp.zip'))))
          check(show(names) === show(['plan.json', `assets/${BACKGROUND}.png`]), show(names))
        })
        c.count(1)
      }
    },
    {
      // A drawing in a download whose pictures come to more than its package holds: those it
      // will not pack are not counted against what is read for it, so it converts, as it does
      // with --images, and they link to SimpleDraw's store.
      id: 'bundle/pictures-not-packed-not-counted',
      async run (c) {
        const input = 'test/fixtures/packages/package/too-large/input/many'
        const drawing = JSON.parse(fixture(`${input}/21-pictures.json`).toString()) as { data: { items: { itemAttributes: { imageId: string } }[] } }
        const picture = fixture(`${input}/picture.png`)
        const big = new Uint8Array(10_000_000)
        big.set(picture)
        const ids = drawing.data.items.map(it => it.itemAttributes.imageId)
        check(ids.length === 21 && 21 * big.length > 200 * 1024 * 1024, 'the pictures are not over what is read for one drawing')
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/Many (12345678)/Many latest (v1).json', data: JSON.stringify(drawing) }, ...ids.map((id): RawEntry => ({ name: `images/${id}.png`, data: big }))]))
          const r = await cli(undefined, path.join(dir, 'd.zip'))
          check(r.status === 0, show(r))
          const packed = Object.keys(unzipSync(fs.readFileSync(path.join(dir, 'd-ofp/Many (12345678).ofp.zip')))).filter(n => n.startsWith('assets/'))
          check(packed.length === 15, `${packed.length} pictures packed`)
        })
        c.count(1)
      }
    },
    {
      // A zip with more entries than are read says which limit it is over, and what can be
      // done with a SimpleDraw data download, which takes no choice of drawings: convert each
      // of its parts, or a drawing saved on its own.
      id: 'bundle/over-limit-says-which',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'drawings/y/y latest (v1).json', data: fixture(GARDEN) }], { count: 20_001 }))
          const r = await cli(undefined, path.join(dir, 'd.zip'))
          check(r.status === 1 && r.stderr.length === 1 && r.stderr[0].includes('it holds over 20000 entries, the most this converter reads in one zip. If it is a SimpleDraw data download, convert each part of it on its own (SimpleDraw splits a large download into parts of about 250 MB), or save a drawing from SimpleDraw as a .json file and convert it on its own, without --images to leave its pictures out.'), show(r))
        })
        c.count(1)
      }
    },
    {
      // A package whose plan.json is empty is refused in the converter's words, not a parser's.
      id: 'package/empty-plan',
      async run (c) {
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'p.zip'), rawZip([{ name: 'plan.json', data: '' }]))
          const r = await cli(undefined, path.join(dir, 'p.zip'))
          check(r.status === 1 && show(r.stderr) === show([`ofp-convert: "${path.join(dir, 'p.zip')}" was not converted: the data is not JSON. Report: ${path.join(dir, 'p.loss-report.txt')}`]), show(r))
        })
        c.count(1)
      }
    },
    {
      // A name not marked as UTF-8, and not UTF-8, is read in code page 437, as zip's format
      // says, and not a byte a character.
      id: 'bundle/names-in-code-page-437',
      run (c) {
        const got = nameOf(Buffer.from([0x43, 0x61, 0x66, 0x82, 0x20, 0xe1, 0x9c]))
        check(got === 'Caf\u00e9 \u00df\u00a3', show(got))
        check(nameOf(Buffer.from('Caf\u00e9', 'utf8')) === 'Caf\u00e9', 'a UTF-8 name is not read as UTF-8')
        c.count(1)
      }
    }
  ]
}
