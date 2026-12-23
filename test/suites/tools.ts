// The development tools' own behaviour, where a mistake would pass silently: the
// freeze tool's exit codes, the preview reading an input as the command line does,
// and the test PNG reader refusing a file cut short rather than reading it as black.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { check, DidNotRun, makeCaseContext, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { readPng } from '../lib/png.ts'
import { reportBody } from './arrange.ts'
import { fixtureDocument, fixtureInput, fixtureNames } from './import-repairs.ts'
import { freeze, judge, type Verdict } from '../../tools/freeze.ts'
import { overlay, previewInput } from '../../tools/preview.ts'
import { validateAgainst } from '../../tools/validate-against.ts'
import { ofpPackageRoot } from '../lib/ofp-package.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { jsonEqual, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)

function inTemp<T> (f: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-tools-'))
  try {
    return f(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function sample01 (c: CaseContext): { json: Buffer, png: Buffer } {
  const rel = samplePaths(c.root).get('01')
  if (rel === undefined) throw new DidNotRun('there is no sample 01')
  return { json: c.readFixture(rel), png: c.readFixture(rel.replace(/\.json$/, '.png')) }
}

// A PNG chunk. The reader does not check the CRC, so it is left 0.
const chunk = (type: string, body: Buffer): Buffer => {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, body, Buffer.alloc(4)])
}

// A 2 × 2 RGB PNG whose image data holds `rows` rows, each filter 0 and grey 200,
// and then the first `part` bytes of another.
function smallPng (rows: number, part = 0): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(2, 0)
  ihdr.writeUInt32BE(2, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.from([0, 200, 200, 200, 200, 200, 200])
  const raw = Buffer.concat([...Array.from({ length: rows }, () => row), row.subarray(0, part)])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const throws = (f: () => unknown): string | undefined => {
  try {
    f()
  } catch (e) {
    return (e as Error).message
  }
  return undefined
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      // The freeze tool's exit codes, as its header gives them: with fixtures named,
      // 0 only when each could be frozen, 1 when one disagrees or is skipped; with
      // none named, 0 whatever it found; 2 when a fixture could not be judged. And
      // from the command line, a refused fixture named is skipped: exit 1.
      id: 'tools/freeze/exit-codes',
      run (c) {
        const verdicts: Record<string, Verdict> = {
          good: { id: 'good', outcome: 'freeze', file: '{}\n', report: '' },
          skipped: { id: 'skipped', outcome: 'skip', reason: 'not in scope' },
          wrong: { id: 'wrong', outcome: 'disagrees', reason: 'a value differs' }
        }
        const judge = (_root: string, id: string): Verdict => {
          if (id === 'broken') throw new Error('cannot read its oracle')
          return verdicts[id]
        }
        const cases: [string, string[], boolean, number][] = [
          ['named, each could be frozen', ['good'], true, 0],
          ['named, one skipped', ['good', 'skipped'], true, 1],
          ['named, one disagrees', ['wrong', 'good'], true, 1],
          ['named, one cannot be judged', ['wrong', 'broken'], true, 2],
          ['none named, one skipped and one disagrees', ['good', 'skipped', 'wrong'], false, 0],
          ['none named, one cannot be judged', ['good', 'broken'], false, 2]
        ]
        for (const [what, ids, named, want] of cases) {
          const lines: string[] = []
          const code = freeze({ root: s.root, ids, named, write: false, force: false, log: l => lines.push(l), judge })
          check(code === want, `${what}: exit ${code}, not ${want}; ${show(lines)}`)
        }
        const r = spawnSync(process.execPath, [path.join(s.root, 'tools/freeze.ts'), 'reject-not-json'], { cwd: s.root, encoding: 'utf8', timeout: 60_000 })
        if (r.error || r.status === null) throw new DidNotRun(`tools/freeze.ts did not finish: ${r.error?.message ?? `signal ${String(r.signal)}`}`)
        check(r.status === 1 && r.stdout.startsWith('SKIP   reject-not-json:'), `freeze reject-not-json: exit ${r.status}; ${show(r.stdout)}`)
        c.count(cases.length + 1)
      }
    },
    {
      // A fixture whose input is a package: the import and the freeze tool are given
      // the zip's own bytes, under its name, and what reads the file in it gets its
      // plan.json. Two inputs, or a zip with no plan.json, do not run.
      id: 'tools/freeze/zipped-input',
      run (c) {
        const doc: JsonObject = { openfloorplan: '0.0.1', walls: [{ id: 'l-ZipWall001', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }] }
        const plan = strToU8(JSON.stringify(doc))
        const id = 'images-foreign'
        inTemp(root => {
          const dir = `test/fixtures/import/${id}`
          const put = (rel: string, content: string | Uint8Array): void => {
            fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
            fs.writeFileSync(path.join(root, rel), content)
          }
          const zip = zipSync({ 'plan.json': plan, 'assets/a.png': new Uint8Array([1, 2, 3]) })
          put(`${dir}/input.ofp.zip`, zip)
          const ctx = makeCaseContext(root)
          check(Buffer.from(fixtureInput(ctx, root, id)).equals(Buffer.from(zip)), 'the import is not given the zip itself')
          check(show(fixtureNames(root, id)) === show({ input: `${id}.ofp.zip`, output: `${id}.json` }), `named ${show(fixtureNames(root, id))}`)
          check(jsonEqual(fixtureDocument(ctx, root, id), doc), 'its document is not plan.json')

          // The freeze tool, with an importer that reads the package.
          put('test/build-step.json', '{ "step": 20 }')
          put('test/scope.json', show({ [`import/${id}/compare`]: { from: 20 } }))
          const unzipped = importOfp(plan)
          let given: string | undefined
          const judged = (): Verdict => judge(root, id, (input, options) => {
            given = options?.names?.input
            return importOfp(unzipSync(input as Uint8Array)['plan.json'], options)
          })
          // An oracle with the right report and no values would freeze the converter's
          // own output unseen.
          put(`${dir}/oracle.json`, show({ report: reportBody(unzipped.reportText) }))
          const bare = judged()
          check(bare.outcome === 'disagrees' && /states no values/.test(bare.reason), `an oracle with no values: ${show(bare)}`)
          put(`${dir}/oracle.json`, show({ report: reportBody(unzipped.reportText), values: { 'l-ZipWall001': { '/type': 'line' } } }))
          const v = judged()
          check(v.outcome === 'freeze' && given === `${id}.ofp.zip`, `the freeze tool: ${show(v)}, given ${show(given)}`)

          put(`${dir}/input.ofp.zip`, zipSync({ 'other.json': plan }))
          check(/has no plan\.json/.test(throws(() => fixtureDocument(ctx, root, id)) ?? ''), 'a zip with no plan.json was read')
          put(`${dir}/input.ofp.zip`, 'not a zip')
          check(/is not a zip/.test(throws(() => fixtureDocument(ctx, root, id)) ?? ''), 'a file that is no zip was read')
          put(`${dir}/input.ofp.json`, plan)
          check(/has two inputs/.test(throws(() => fixtureInput(ctx, root, id)) ?? ''), 'a fixture with two inputs was read')
        })
        c.count(1)
      }
    },
    {
      // The preview reads an input as the command line does, a leading byte order
      // mark dropped, and finds the PNG beside an input whose `.json` is upper case.
      id: 'tools/preview/input-forms',
      run (c) {
        const { json, png } = sample01(c)
        inTemp(dir => {
          const input = path.join(dir, 'UP.JSON')
          fs.writeFileSync(input, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), json]))
          fs.writeFileSync(path.join(dir, 'UP.png'), png)
          const got = previewInput(input)
          check(got.name === 'UP' && got.pngPath === path.join(dir, 'UP.png') && got.png.equals(png), `the name ${show(got.name)} and the PNG ${show(got.pngPath)}`)
          check(!got.text.startsWith('﻿'), 'the byte order mark was kept')
          const { svg } = overlay(got.text, got.png, got.name)
          check(svg.includes('data-ofp-id='), 'the overlay holds no drawing')
        })
        c.count(1)
      }
    },
    {
      // The test PNG reader refuses a file cut short, rather than leaving the rows it
      // lacks black: cut inside its last chunk, cut before its IEND chunk, or with
      // image data for fewer rows than its header gives. The whole file, and a small
      // one with every row, read.
      id: 'tools/png/cut-short',
      run (c) {
        const { png } = sample01(c)
        check(throws(() => readPng(png)) === undefined, `sample 01's PNG: ${String(throws(() => readPng(png)))}`)
        check(throws(() => readPng(smallPng(2))) === undefined, `a whole 2 × 2 PNG: ${String(throws(() => readPng(smallPng(2))))}`)
        const cuts: [string, Buffer][] = [
          ['one byte short', png.subarray(0, png.length - 1)],
          ['without its IEND chunk', png.subarray(0, png.length - 12)],
          ['with image data for one row of two', smallPng(1)],
          ['with image data for one and a half rows of two', smallPng(1, 4)]
        ]
        for (const [what, bytes] of cuts) check(throws(() => readPng(bytes)) !== undefined, `a PNG ${what} was read`)
        c.count(cuts.length + 2)
      }
    },
    {
      // The check against another OFP did not run, exit 2, when that OFP is not there or
      // its checks will not load: a module that throws as it loads, or whose
      // `createChecks` throws. Never 1, which says a file failed.
      id: 'tools/validate-against/did-not-run',
      async run (c) {
        const schema = fs.readFileSync(path.join(ofpPackageRoot(), 'schema', 'openfloorplan-0.0.1.schema.json'))
        const cores: [string, string | undefined][] = [
          ['no OFP there', undefined],
          ['checks that throw as they load', "throw new Error('broken')\n"],
          ['checks whose createChecks throws', "export function createChecks () { throw new Error('broken') }\nexport const referenceIssues = () => []\nexport const ringIssues = () => []\n"]
        ]
        for (const [what, core] of cores) {
          const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-validate-'))
          try {
            if (core !== undefined) {
              fs.mkdirSync(path.join(dir, 'schema'))
              fs.mkdirSync(path.join(dir, 'scripts'))
              fs.writeFileSync(path.join(dir, 'schema', 'openfloorplan-0.0.1.schema.json'), schema)
              fs.writeFileSync(path.join(dir, 'scripts', 'checks-core.mjs'), core)
            }
            const lines: string[] = []
            let code: number | string
            try { code = await validateAgainst(s.root, dir, l => lines.push(l)) } catch (e) { code = `a throw: ${(e as Error).message}` }
            check(code === 2 && lines.length === 1 && lines[0].startsWith('DID NOT RUN'), `${what}: ${String(code)}, ${show(lines)}`)
          } finally {
            fs.rmSync(dir, { recursive: true, force: true })
          }
          c.count(1)
        }
      }
    }
  ]
}
