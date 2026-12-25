// Files made to cost the converter: work that grows with the square of a drawing, and what
// the command line does with a drawing that would take more memory or time than it gives one.
// Every such file is made here, small, never kept.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { check, DidNotRun, type Case, type SuiteContext } from '../lib/case.ts'
import { listFiles } from '../lib/manifest.ts'
import { rawZip } from '../lib/raw-zip.ts'
import type { Limits } from '../../src/cli/isolated.ts'
import { run } from '../../src/cli/main.ts'
import { nameOf } from '../../src/cli/zip.ts'
import { reportBody } from '../../src/simpledraw/report/format.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { fingerprinted } from '../../src/simpledraw/fingerprint.ts'
import type { JsonObject } from '../../src/util/json.ts'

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

// `mib` MiB of empty objects in a list: little packed, and far more unpacked into objects.
const manyObjects = (mib: number): string => '[' + '{},'.repeat(Math.floor(mib * 1024 * 1024 / 3)) + '{}]'

// A drawing with that many outside every list, in a key of its own.
const emptyObjects = (mib: number): string =>
  `{"name":"x","width":10,"height":10,"units":"m","mode":"floorplan","formatVersion":4,"data":{"points":[]},"drawingVR":{"junk":${manyObjects(mib)}}}`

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
      // A package of a few KB whose plan.json unpacks to millions of objects fails, with a
      // report saying it needs more memory than a conversion is given. So does a drawing whose
      // objects lie outside every list. Nothing the runtime says is printed.
      id: 'cli/drawing-over-memory',
      async run (c) {
        const limits = { memoryMiB: 64, seconds: 300 }
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'plan.json', data: `{"openfloorplan":"0.0.1","walls":${manyObjects(16)}}` }]))
          check(fs.statSync(path.join(dir, 'd.zip')).size < 64 * 1024, 'the package is not small')
          const r = await cli(limits, path.join(dir, 'd.zip'))
          check(r.status === 1 && r.stdout.length === 0 && show(listFiles(dir)) === show(['d.loss-report.txt', 'd.zip']), show(r))
          const why = refusedAs(path.join(dir, 'd.loss-report.txt'))
          check(why === '  The file needs more memory than this converter gives one conversion (64 MiB); no SimpleDraw file was written', why)
          plain(r.stderr)
          c.count(1)

          fs.writeFileSync(path.join(dir, 'j.json'), emptyObjects(1))
          const single = await cli(limits, path.join(dir, 'j.json'))
          check(single.status === 1 && single.stdout.length === 0 && show(listFiles(dir).filter(f => f.startsWith('j.'))) === show(['j.json', 'j.ofp.loss-report.txt']), show(single))
          const one = refusedAs(path.join(dir, 'j.ofp.loss-report.txt'))
          check(one === '  The file needs more memory than this converter gives one conversion (64 MiB); no OFP file was written', one)
          check(single.stderr.length === 1, show(single.stderr))
          plain(single.stderr)
          c.count(1)

          // One too large even to tell what it is: no report, since there is no telling which
          // output it would have had, as for any file that is neither kind.
          fs.writeFileSync(path.join(dir, 'k.json'), emptyObjects(8))
          const unread = await cli(limits, path.join(dir, 'k.json'))
          check(unread.status === 1 && show(listFiles(dir).filter(f => f.startsWith('k.'))) === show(['k.json']), show(unread))
          check(show(unread.stderr) === show([`ofp-convert: "${path.join(dir, 'k.json')}" was not converted: it needs more memory than this converter gives one conversion (64 MiB)`]), show(unread.stderr))
          c.count(1)
        })
      }
    },
    {
      // A drawing whose walls all meet at one point, too many to convert in the time a
      // conversion is given, fails, with a report saying so. So does a package of one.
      id: 'cli/drawing-over-time',
      async run (c) {
        const limits = { memoryMiB: 2048, seconds: 10 }
        await inTemp(async dir => {
          const walls = Array.from({ length: 6000 }, (_, i) => {
            const a = (2 * Math.PI * i) / 6000
            return { id: `w-${i}`, start: [0, 0], end: [5 * Math.cos(a), 5 * Math.sin(a)], leftWidth: 0.1, rightWidth: 0.1 }
          })
          fs.writeFileSync(path.join(dir, 'd.zip'), rawZip([{ name: 'plan.json', data: JSON.stringify({ openfloorplan: '0.0.1', walls }) }]))
          const r = await cli(limits, path.join(dir, 'd.zip'))
          check(r.status === 1 && show(listFiles(dir)) === show(['d.loss-report.txt', 'd.zip']), show(r))
          const why = refusedAs(path.join(dir, 'd.loss-report.txt'))
          check(why === '  The file takes longer than this converter gives one conversion (10 seconds); no SimpleDraw file was written', why)
          plain(r.stderr)
          c.count(1)

          fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify(star(4000)))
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
      // A drawing whose pictures come to more than a package holds converts: those that fit are
      // packed, and the rest link to SimpleDraw's store.
      id: 'cli/pictures-over-package-limit',
      async run (c) {
        const input = 'test/fixtures/packages/package/too-large/input/many'
        const drawing = JSON.parse(fixture(`${input}/21-pictures.json`).toString()) as { data: { items: { itemAttributes: { imageId: string } }[] } }
        const picture = fixture(`${input}/picture.png`)
        const big = new Uint8Array(10_000_000)
        big.set(picture)
        const ids = drawing.data.items.map(it => it.itemAttributes.imageId)
        check(ids.length === 21, `${ids.length} pictures, not 21`)
        await inTemp(async dir => {
          fs.writeFileSync(path.join(dir, 'd.json'), JSON.stringify(drawing))
          fs.mkdirSync(path.join(dir, 'images'))
          for (const id of ids) fs.writeFileSync(path.join(dir, `images/${id}.png`), big)
          const r = await cli(undefined, path.join(dir, 'd.json'), '--images', path.join(dir, 'images'))
          check(r.status === 0, show(r))
          const packed = Object.keys(unzipSync(fs.readFileSync(path.join(dir, 'd.ofp.zip')))).filter(n => n.startsWith('assets/'))
          check(packed.length === 15, `${packed.length} pictures packed`)
        })
        c.count(1)
      }
    },
    {
      // A refusal names at most 20 problems, each cut short, in its report and on stderr: a
      // drawing of 2,000 points SimpleDraw would not load is refused in about 1.5 KB, not 150
      // KB, and one whose id has 50,000 characters in less.
      id: 'cli/refusal-names-bounded',
      async run (c) {
        const N = 2000
        const bad = (ids: string[]): string => JSON.stringify({
          name: 'Bad', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { points: ids.map((id, i) => ({ id, type: 'point', x: i / 100, y: 0, draft: false })) }
        })
        await inTemp(async dir => {
          for (const [name, ids, most, says] of [
            ['many', Array.from({ length: N }, (_, i) => `x${i}`), 2000, new RegExp(`; and ${N - 20} more; no OFP file was written$`)],
            ['long', ['x'.repeat(50000)], 1000, /\.\.\. \(\d+ more characters\)/]
          ] as [string, string[], number, RegExp][]) {
            fs.writeFileSync(path.join(dir, `${name}.json`), bad(ids))
            const r = await cli(undefined, path.join(dir, `${name}.json`))
            const why = refusedAs(path.join(dir, `${name}.ofp.loss-report.txt`))
            check(r.status === 1 && why.length < most && says.test(why), `${name}: ${why.length} characters: ${why.slice(0, 200)}...${why.slice(-200)}`)
            check(r.stderr.length === 1 && r.stderr[0].length < most + 500, `${name}: ${show(r.stderr.map(l => l.length))} characters a line on stderr`)
            c.count(1)
          }
        })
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
      id: 'zip/names-in-code-page-437',
      run (c) {
        const got = nameOf(Buffer.from([0x43, 0x61, 0x66, 0x82, 0x20, 0xe1, 0x9c]))
        check(got === 'Caf\u00e9 \u00df\u00a3', show(got))
        check(nameOf(Buffer.from('Caf\u00e9', 'utf8')) === 'Caf\u00e9', 'a UTF-8 name is not read as UTF-8')
        c.count(1)
      }
    }
  ]
}
