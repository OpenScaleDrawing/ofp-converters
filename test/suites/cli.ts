// The command line, run as a process on real files in a temporary folder: round
// trips of sample 29 and of WE7, reports beside their outputs, no file replaced
// without --force, nor lost or the input overwritten with it, the exit codes,
// refusals that write a report and no output, and the inputs this version does not
// read yet. Plus `npm run write-outputs`.
// Expected values are the original files, the import oracles, the frozen export
// reports, and names and wordings written out here; never the converter's own
// output, except where a check is that the command writes what the API returns.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { sharedOut } from '../lib/shared-out.ts'
import { loadBuildStep, loadRegistry } from '../lib/registry.ts'
import { keyed } from './arrange.ts'
import { simpledraw } from '../../src/index.ts'
import { samePath, writeFiles, type Fault, type NameHook } from '../../src/cli/outputs.ts'
import { unlandedSimpleDrawKinds } from '../../src/simpledraw/landed.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import type { JsonObject } from '../../src/util/json.ts'

const MAIN = 'src/cli/main.ts'
const WRITE_OUTPUTS = 'tools/write-outputs.ts'
const WE7 = 'test/fixtures/import/we7'
const NOT_JSON = 'test/fixtures/import/reject-not-json'
const S29 = '29-gallery-small-ground-floor-plan'
const USAGE_LINE = 'usage: ofp-convert <input> [--out <path>] [--images <dir>] [--from simpledraw|ofp] [--force] [--help]'
// test/expected/reports/29-gallery-small-ground-floor-plan.txt: "Lost" says
// "Nothing."; "Kept in the file, but other tools won't show" has six lines.
const S29_COUNTS = 'Lost 0; Kept in the file, but other tools won\'t show 6'
// An empty zip archive: the end of its central directory, and nothing else.
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)])

interface Ran { status: number, stdout: string, stderr: string }

function runIn (root: string, script: string, cwd: string, args: string[]): Ran {
  const r = spawnSync(process.execPath, [path.join(root, script), ...args], { cwd, encoding: 'utf8', timeout: 60_000 })
  if (r.error || r.status === null) throw new DidNotRun(`${script} ${JSON.stringify(args)} did not finish: ${r.error?.message ?? `signal ${String(r.signal)}`}`)
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

const show = (r: Ran): string => `exit ${r.status}; stdout ${JSON.stringify(r.stdout)}; stderr ${JSON.stringify(r.stderr)}`

async function inTemp (f: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-cli-'))
  try {
    await f(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const listing = (dir: string): string[] => fs.readdirSync(dir).sort()
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), 'utf8')
const firstLine = (text: string): string => text.split('\n')[0]

// The report from the line after "Mapping revision": what the import oracles hold.
function reportBody (text: string): string {
  const lines = text.split('\n')
  const at = lines.findIndex(l => /^Mapping revision \d+$/.test(l))
  if (at < 0) fail(`the report has no mapping revision line: ${JSON.stringify(text.slice(0, 200))}`)
  return lines.slice(at + 1).join('\n')
}

// The lines of one section of a report, up to the next blank line.
function section (text: string, title: string): string[] {
  const lines = text.split('\n')
  const at = lines.indexOf(title)
  if (at < 0) fail(`the report has no "${title}" section`)
  const end = lines.indexOf('', at)
  return lines.slice(at + 1, end < 0 ? undefined : end)
}

function sample29 (c: CaseContext, root: string): string {
  const rel = samplePaths(root).get('29')
  if (rel === undefined) throw new DidNotRun('there is no sample 29')
  return c.readText(rel)
}

function oracleReport (c: CaseContext, dir: string): string {
  const o = c.readJson(`${dir}/oracle.json`) as { report?: unknown }
  if (typeof o.report !== 'string') throw new DidNotRun(`${dir}/oracle.json has no report`)
  return o.report
}

// A drawing SimpleDraw would refuse to load: two points with one id.
const DUPLICATE_IDS = JSON.stringify({
  formatVersion: 4,
  data: { points: [{ id: 'p-a', type: 'point', x: 0, y: 0 }, { id: 'p-a', type: 'point', x: 1, y: 1 }] }
})

export default function suite (s: SuiteContext): Case[] {
  const cli = (cwd: string, ...args: string[]): Ran => runIn(s.root, MAIN, cwd, args)

  // Each starts the command line, some many times over, in a folder of its own.
  return sharedOut(import.meta.url, [
    {
      // Sample 29 to OFP and back, through files: the drawing comes back as it was,
      // and the OFP file written is the one the API gives.
      id: 'cli/round-trip/sample-29',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, `${S29}.json`), original)
          const to = cli(dir, `${S29}.json`)
          check(to.status === 0, `to OFP: ${show(to)}`)
          check(JSON.stringify(listing(dir)) === JSON.stringify([`${S29}.json`, `${S29}.ofp.json`, `${S29}.ofp.loss-report.txt`]), `to OFP wrote ${JSON.stringify(listing(dir))}`)
          const ofp = fs.readFileSync(path.join(dir, `${S29}.ofp.json`))
          check(ofp.equals(Buffer.from(simpledraw.toOfp(original).bytes)), 'the OFP file written is not the one the API gives')
          const back = cli(dir, `${S29}.ofp.json`, '--out', 'back.json')
          check(back.status === 0, `back from OFP: ${show(back)}`)
          check(canonicalJson(JSON.parse(read(dir, 'back.json'))) === canonicalJson(JSON.parse(original)), 'sample 29 read back through the command is not the original')
          check(fs.existsSync(path.join(dir, 'back.loss-report.txt')), 'the import wrote no report')
        })
        c.count(1)
      }
    },
    {
      // WE7, OFP to SimpleDraw with the oracle's report, then the drawing written
      // to OFP and back: what comes back is the drawing, and that import reports
      // nothing, since the export's file holds only what SimpleDraw holds. Until
      // the build converts every kind the drawing holds (WE7's item with no
      // SimpleDraw type comes back as a shape), the way back is refused, naming
      // only kinds the build has yet to reach, with a report and no output.
      id: 'cli/round-trip/we7',
      async run (c) {
        const input = c.readFixture(`${WE7}/input.ofp.json`)
        const want = oracleReport(c, WE7)
        const kindSteps = (c.readJson('test/kind-steps.json') as { simpledraw: Record<string, number> }).simpledraw
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'we7.ofp.json'), input)
          const imp = cli(dir, 'we7.ofp.json')
          check(imp.status === 0, `WE7 to SimpleDraw: ${show(imp)}`)
          check(reportBody(read(dir, 'we7.loss-report.txt')) === want, 'WE7\'s report differs from its oracle\'s')
          const drawing = JSON.parse(read(dir, 'we7.json')) as JsonObject
          const later = unlandedSimpleDrawKinds(drawing)
          const exp = cli(dir, 'we7.json', '--out', 'again.ofp.json')
          if (later.length > 0) {
            const early = later.filter(k => !(kindSteps[k] > s.buildStep))
            check(early.length === 0, `the way back is refused for kinds due by now: ${early.join(', ')}`)
            check(exp.status === 1 && exp.stderr.includes(`not yet converted: ${later.join(', ')}`), `WE7's drawing to OFP, holding ${later.join(', ')}: ${show(exp)}`)
            check(!fs.existsSync(path.join(dir, 'again.ofp.json')) && section(read(dir, 'again.ofp.loss-report.txt'), 'Refused').length === 1, 'the refused way back wrote an output, or no report')
            c.count(1)
            return
          }
          check(exp.status === 0, `WE7's drawing to OFP: ${show(exp)}`)
          const back = cli(dir, 'again.ofp.json')
          check(back.status === 0, `back to SimpleDraw: ${show(back)}`)
          check(keyed(JSON.parse(read(dir, 'again.json')) as JsonObject, true) === keyed(drawing, true), 'WE7\'s drawing, written to OFP and read back, is not the drawing')
          const report = read(dir, 'again.loss-report.txt')
          for (const title of ['Repaired', 'Lost', 'Changed to fit SimpleDraw']) {
            check(JSON.stringify(section(report, title)) === JSON.stringify(['  Nothing.']), `reading back the export, "${title}" says ${JSON.stringify(section(report, title))}`)
          }
          c.count(1)
        })
      }
    },
    {
      // Each report beside its output, its header naming both by base name only,
      // whatever folders they are in; and the line printed for each conversion,
      // its values escaped.
      id: 'cli/reports-beside-outputs',
      async run (c) {
        const original = sample29(c, s.root)
        const we7 = c.readFixture(`${WE7}/input.ofp.json`)
        await inTemp(dir => {
          fs.mkdirSync(path.join(dir, 'in'))
          fs.mkdirSync(path.join(dir, 'out'))
          fs.writeFileSync(path.join(dir, 'in', `${S29}.json`), original)

          // Into a folder, under the default name.
          const a = cli(dir, `in/${S29}.json`, '--out', 'out/')
          check(a.status === 0, `into a folder: ${show(a)}`)
          check(JSON.stringify(listing(path.join(dir, 'out'))) === JSON.stringify([`${S29}.ofp.json`, `${S29}.ofp.loss-report.txt`]), `the folder holds ${JSON.stringify(listing(path.join(dir, 'out')))}`)
          check(firstLine(read(path.join(dir, 'out'), `${S29}.ofp.loss-report.txt`)) === `Loss report: ${S29}.json -> ${S29}.ofp.json`, 'the header does not name both files by base name')
          // Paths print as typed, a Windows path with its backslashes as they are.
          const outFile = path.join('out', `${S29}.ofp.json`)
          const outReport = path.join('out', `${S29}.ofp.loss-report.txt`)
          check(a.stdout === `in/${S29}.json -> ${outFile}, report ${outReport}: ${S29_COUNTS}\n`, `the line printed: ${JSON.stringify(a.stdout)}`)

          // Into an existing folder named without a separator at its end.
          fs.mkdirSync(path.join(dir, 'bare'))
          const d = cli(dir, `in/${S29}.json`, '--out', 'bare')
          check(d.status === 0 && JSON.stringify(listing(path.join(dir, 'bare'))) === JSON.stringify([`${S29}.ofp.json`, `${S29}.ofp.loss-report.txt`]), `into a folder named without a separator: ${show(d)}, the folder holds ${JSON.stringify(listing(path.join(dir, 'bare')))}`)

          // Under a name of its own: the report is named after it, and so is its header.
          const b = cli(dir, `in/${S29}.json`, '--out', 'out/named.ofp.json')
          check(b.status === 0, `under another name: ${show(b)}`)
          check(firstLine(read(path.join(dir, 'out'), 'named.ofp.loss-report.txt')) === `Loss report: ${S29}.json -> named.ofp.json`, 'the header does not name the output given')

          // An import, beside its input.
          fs.writeFileSync(path.join(dir, 'in', 'we7.ofp.json'), we7)
          const i = cli(dir, 'in/we7.ofp.json')
          check(i.status === 0, `the import: ${show(i)}`)
          check(firstLine(read(path.join(dir, 'in'), 'we7.loss-report.txt')) === 'Loss report: we7.ofp.json -> we7.json', 'the import\'s header does not name both files by base name')
          check(i.stdout === `in/we7.ofp.json -> ${path.join('in', 'we7.json')}, report ${path.join('in', 'we7.loss-report.txt')}: Repaired 3; Lost 1; Changed to fit SimpleDraw 5\n`, `the import's line: ${JSON.stringify(i.stdout)}`)

          // A name with a character that reverses the text after it: escaped, in the
          // line printed and in the report.
          fs.writeFileSync(path.join(dir, 'plan‮on.json'), original)
          const e = cli(dir, 'plan‮on.json')
          check(e.status === 0, `the odd name: ${show(e)}`)
          check(!e.stdout.includes('‮') && e.stdout.startsWith('plan\\u202eon.json -> '), `the odd name printed: ${JSON.stringify(e.stdout)}`)
          check(firstLine(read(dir, 'plan‮on.ofp.loss-report.txt')) === 'Loss report: plan\\u202eon.json -> plan\\u202eon.ofp.json', 'the odd name in the report is not escaped')
        })
        c.count(1)
      }
    },
    {
      // No output or report is replaced without --force, nor the input with it.
      id: 'cli/no-overwrite',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          const out = path.join(dir, `${S29}.ofp.json`)
          const report = path.join(dir, `${S29}.ofp.loss-report.txt`)
          fs.writeFileSync(path.join(dir, `${S29}.json`), original)
          check(cli(dir, `${S29}.json`).status === 0, 'the first export failed')

          fs.writeFileSync(out, 'kept')
          const again = cli(dir, `${S29}.json`)
          check(again.status === 1 && again.stderr.includes('--force'), `an existing output: ${show(again)}`)
          check(fs.readFileSync(out, 'utf8') === 'kept', 'an existing output was replaced')

          fs.rmSync(out)
          fs.writeFileSync(report, 'kept')
          const onlyReport = cli(dir, `${S29}.json`)
          check(onlyReport.status === 1 && !fs.existsSync(out) && fs.readFileSync(report, 'utf8') === 'kept', `an existing report: ${show(onlyReport)}`)

          const forced = cli(dir, `${S29}.json`, '--force')
          check(forced.status === 0, `with --force: ${show(forced)}`)
          check(fs.readFileSync(report, 'utf8').startsWith('Loss report: ') && fs.readFileSync(out, 'utf8').startsWith('{'), 'with --force, the files were not replaced')

          // The import's default name here is the original drawing's own.
          const onto = cli(dir, `${S29}.ofp.json`, '--force', '--out', `${S29}.ofp.json`)
          check(onto.status === 1 && fs.readFileSync(out, 'utf8').startsWith('{'), `--out naming the input: ${show(onto)}`)
          const home = cli(dir, `${S29}.ofp.json`)
          check(home.status === 1 && read(dir, `${S29}.json`) === original, `the import onto the original drawing: ${show(home)}`)
        })
        c.count(1)
      }
    },
    {
      // 0 converted, 1 refused or failed, 2 a usage error; a usage error writes
      // nothing and shows the usage, and an option's name is printed escaped.
      id: 'cli/exit-codes',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'a.json'), original)
          fs.writeFileSync(path.join(dir, 'bad.json'), DUPLICATE_IDS)
          fs.writeFileSync(path.join(dir, 'other.json'), '{"x": 1}')
          const before = listing(dir)
          const usage: [string, string[], string][] = [
            ['no input', [], 'no input file given'],
            ['an unknown option', ['a.json', '--fast'], 'unknown option "--fast"'],
            ['a bad --from', ['a.json', '--from', 'xml'], '--from must be "simpledraw" or "ofp", not "xml"'],
            ['two inputs', ['a.json', 'bad.json'], 'one input file at a time; 2 were given'],
            ['--out with no value', ['a.json', '--out'], '--out needs a value'],
            ['--out= with an empty value', ['a.json', '--out='], '--out needs a value'],
            ['--from given twice', ['a.json', '--from', 'ofp', '--from', 'ofp'], '--from is given more than once'],
            ['--out followed by an option', ['--out', '--force', 'a.json'], '--out needs a value; to give one that starts with "-", write --out=<value>'],
            ['--force with a value', ['a.json', '--force=yes'], '--force takes no value'],
            ['an option name to escape', ['a.json', '--fo‮o'], 'unknown option "--fo\\u202eo"'],
            ['a short option with more after it', ['a.json', '-h=1'], 'unknown option "-h=1"']
          ]
          for (const [what, args, message] of usage) {
            const r = cli(dir, ...args)
            check(r.status === 2, `${what}: ${show(r)}`)
            check(r.stderr === `ofp-convert: ${message}\n${USAGE_LINE}\n` && r.stdout === '', `${what}: ${show(r)}`)
            check(JSON.stringify(listing(dir)) === JSON.stringify(before), `${what} wrote ${JSON.stringify(listing(dir))}`)
          }
          const help = cli(dir, '--help')
          check(help.status === 0 && help.stdout === `${USAGE_LINE}\n`, `--help: ${show(help)}`)

          const failed: [string, string[], string][] = [
            ['a missing input', ['missing.json'], 'ofp-convert: the input "missing.json" does not exist\n'],
            ['a folder as input', ['.'], 'ofp-convert: the input "." is a folder, not a file\n'],
            ['an input neither format', ['other.json'], 'ofp-convert: "other.json" is neither a SimpleDraw drawing nor an OFP file; nothing was converted. If it is one of them, say which with --from simpledraw or --from ofp\n']
          ]
          for (const [what, args, stderr] of failed) {
            const r = cli(dir, ...args)
            check(r.status === 1 && r.stderr === stderr && r.stdout === '', `${what}: ${show(r)}`)
          }
          check(JSON.stringify(listing(dir)) === JSON.stringify(before), `a failure wrote ${JSON.stringify(listing(dir))}`)
          const refused = cli(dir, 'bad.json')
          check(refused.status === 1, `a refused drawing: ${show(refused)}`)
          const ok = cli(dir, 'a.json')
          check(ok.status === 0, `a drawing converted: ${show(ok)}`)
        })
        c.count(1)
      }
    },
    {
      // A refused input gets its report, saying why, and no output: a drawing
      // SimpleDraw would refuse, and, read as OFP, a file that is not JSON. An
      // input neither format gets neither, since there is no conversion to report.
      id: 'cli/refused-input-report-only',
      async run (c) {
        const notJson = c.readFixture(`${NOT_JSON}/input.ofp.json`)
        const want = oracleReport(c, NOT_JSON)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'bad.json'), DUPLICATE_IDS)
          const r = cli(dir, 'bad.json')
          check(r.status === 1 && r.stdout === '', `the refused drawing: ${show(r)}`)
          check(r.stderr.startsWith('ofp-convert: "bad.json" was not converted: ') && r.stderr.endsWith('. Report: bad.ofp.loss-report.txt\n'), `the refused drawing's message: ${JSON.stringify(r.stderr)}`)
          check(JSON.stringify(listing(dir)) === JSON.stringify(['bad.json', 'bad.ofp.loss-report.txt']), `the refused drawing wrote ${JSON.stringify(listing(dir))}`)
          const report = read(dir, 'bad.ofp.loss-report.txt')
          check(firstLine(report) === 'Loss report: bad.json -> bad.ofp.json', `its report's header: ${firstLine(report)}`)
          const refusedLines = section(report, 'Refused')
          check(refusedLines.length === 1 && refusedLines[0].includes('p-a') && refusedLines[0].endsWith('no OFP file was written'), `its report says ${JSON.stringify(refusedLines)}`)

          fs.writeFileSync(path.join(dir, 'nj.ofp.json'), notJson)
          const unread = cli(dir, 'nj.ofp.json')
          check(unread.status === 1 && unread.stderr.includes('--from'), `not JSON, with no --from: ${show(unread)}`)
          check(!fs.existsSync(path.join(dir, 'nj.loss-report.txt')), 'not JSON, with no --from, wrote a report')
          const asOfp = cli(dir, 'nj.ofp.json', '--from', 'ofp')
          check(asOfp.status === 1, `not JSON, read as OFP: ${show(asOfp)}`)
          check(!fs.existsSync(path.join(dir, 'nj.json')), 'not JSON, read as OFP, wrote an output')
          check(reportBody(read(dir, 'nj.loss-report.txt')) === want, 'not JSON, read as OFP: the report differs from its oracle\'s')
        })
        c.count(1)
      }
    },
    {
      // An import that drops an element still converts: exit 0, the drawing
      // written, and the report saying what was dropped.
      id: 'cli/import-drops-exit-0',
      async run (c) {
        const oracle = c.readJson(`${WE7}/oracle.json`) as { dropped?: { id: string }[] }
        check((oracle.dropped ?? []).some(d => d.id === 'd2'), 'WE7\'s oracle no longer drops d2, so this case tests nothing')
        const input = c.readFixture(`${WE7}/input.ofp.json`)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'we7.ofp.json'), input)
          const r = cli(dir, 'we7.ofp.json')
          check(r.status === 0, `WE7: ${show(r)}`)
          check(fs.existsSync(path.join(dir, 'we7.json')), 'WE7: no drawing written')
          const repaired = section(read(dir, 'we7.loss-report.txt'), 'Repaired')
          const at = repaired.indexOf('  1 opening whose wall does not exist, dropped')
          check(at >= 0 && repaired[at + 1] === '      d2', `the report's "Repaired": ${JSON.stringify(repaired)}`)
        })
        c.count(1)
      }
    },
    {
      // A .zip input, by its name or by its content, is refused, exit 1, with
      // nothing written, whatever --from says.
      id: 'cli/zip-refused',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'bundle.zip'), EMPTY_ZIP)
          fs.writeFileSync(path.join(dir, 'zipped.json'), EMPTY_ZIP)
          fs.writeFileSync(path.join(dir, 'drawing.zip'), original)
          // A zip holding a file starts with that file's header.
          fs.writeFileSync(path.join(dir, 'held.json'), Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(26), Buffer.from('a.json')]))
          const before = listing(dir)
          const NEITHER = 'it is neither an OFP package (plan.json at its root) nor a SimpleDraw data download (a drawings folder or a part file at its root, or account.json or contents.txt with pictures)'
          const DAMAGED = 'it is damaged, or not a zip at all'
          const reports: string[] = []
          for (const [input, report, why, ...args] of [
            ['bundle.zip', 'bundle.loss-report.txt', NEITHER], ['zipped.json', 'zipped.simpledraw.loss-report.txt', NEITHER], ['drawing.zip', 'drawing.loss-report.txt', DAMAGED],
            ['held.json', 'held.simpledraw.loss-report.txt', DAMAGED], ['bundle.zip', 'bundle.loss-report.txt', NEITHER, '--from', 'ofp', '--force']
          ]) {
            const r = cli(dir, input, ...args)
            check(r.status === 1 && r.stdout === '', `${input}: ${show(r)}`)
            check(r.stderr === `ofp-convert: "${input}" was not converted: ${why}. Report: ${report}\n`, `${input}: ${JSON.stringify(r.stderr)}`)
            check(section(read(dir, report), 'Refused')[0] === `  The zip cannot be converted: ${why}; no SimpleDraw file was written`, `${input}: ${read(dir, report)}`)
            reports.push(report)
          }
          check(JSON.stringify(listing(dir)) === JSON.stringify([...new Set([...before, ...reports])].sort()), `a .zip input wrote ${JSON.stringify(listing(dir))}`)
        })
        c.count(1)
      }
    },
    {
      // --images is refused, exit 1, with nothing written, for a folder that is not there,
      // a file in its place, and an input that is an OFP file or a zip.
      id: 'cli/images-refused',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'a.json'), original)
          fs.writeFileSync(path.join(dir, 'b.ofp.json'), simpledraw.toOfp(original).bytes)
          fs.writeFileSync(path.join(dir, 'c.zip'), EMPTY_ZIP)
          fs.mkdirSync(path.join(dir, 'images'))
          const before = listing(dir)
          const DRAWING_ONLY = '--images goes with a SimpleDraw drawing saved as .json, whose pictures are in a folder beside it; nothing was converted'
          for (const [input, folder, why] of [
            ['a.json', 'none', 'the images folder "none" does not exist; nothing was converted'], ['a.json', 'c.zip', 'the images folder "c.zip" is not a folder; nothing was converted'],
            ['b.ofp.json', 'images', DRAWING_ONLY], ['c.zip', 'images', DRAWING_ONLY]
          ]) {
            const r = cli(dir, input, '--images', folder)
            check(r.status === 1 && r.stdout === '', `--images: ${show(r)}`)
            check(r.stderr === `ofp-convert: ${why}\n`, `--images: ${JSON.stringify(r.stderr)}`)
          }
          check(JSON.stringify(listing(dir)) === JSON.stringify(before), `--images wrote ${JSON.stringify(listing(dir))}`)
        })
        c.count(1)
      }
    },
    {
      // With --force, a file that was there before is replaced only once the new one
      // is written in full, and kept whenever the run fails: a report that is a
      // folder, or that cannot be written, leaves the output that was there.
      id: 'cli/force-keeps-files',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          const out = path.join(dir, 'a.ofp.json')
          const report = path.join(dir, 'a.ofp.loss-report.txt')
          fs.writeFileSync(path.join(dir, 'a.json'), original)

          fs.writeFileSync(out, 'PRECIOUS')
          fs.mkdirSync(report)
          fs.writeFileSync(path.join(report, 'inside.txt'), 'kept')
          const folder = cli(dir, 'a.json', '--force')
          check(folder.status === 1 && folder.stderr === 'ofp-convert: cannot write "a.ofp.loss-report.txt": it is a folder\n', `the report is a folder: ${show(folder)}`)
          check(read(dir, 'a.ofp.json') === 'PRECIOUS' && read(report, 'inside.txt') === 'kept', 'the report being a folder lost a file that was there')
          check(JSON.stringify(listing(dir)) === JSON.stringify(['a.json', 'a.ofp.json', 'a.ofp.loss-report.txt']), `the report being a folder left ${JSON.stringify(listing(dir))}`)
          fs.rmSync(report, { recursive: true })

          // Without an output there before, nothing is left either.
          fs.rmSync(out)
          fs.mkdirSync(report)
          const none = cli(dir, 'a.json', '--force')
          check(none.status === 1 && JSON.stringify(listing(dir)) === JSON.stringify(['a.json', 'a.ofp.loss-report.txt']), `the report a folder, no output before: ${show(none)}, left ${JSON.stringify(listing(dir))}`)
          fs.rmSync(report, { recursive: true })

          fs.writeFileSync(out, 'PRECIOUS')
          fs.writeFileSync(report, 'OLD REPORT')
          fs.chmodSync(report, 0o444)
          try {
            const locked = cli(dir, 'a.json', '--force')
            check(locked.status === 1 && locked.stderr.includes('permission denied'), `a read-only report: ${show(locked)}`)
            check(read(dir, 'a.ofp.json') === 'PRECIOUS' && read(dir, 'a.ofp.loss-report.txt') === 'OLD REPORT', 'a read-only report lost a file that was there')
          } finally {
            fs.chmodSync(report, 0o644)
          }
          check(JSON.stringify(listing(dir)) === JSON.stringify(['a.json', 'a.ofp.json', 'a.ofp.loss-report.txt']), `a read-only report left ${JSON.stringify(listing(dir))}`)
        })
        c.count(1)
      }
    },
    {
      // Each step of a write failing in turn, with and without --force: every file
      // there before is as it was, and nothing this run wrote is left.
      id: 'cli/write-failure-keeps-files',
      async run (c) {
        let cases = 0
        for (const force of [true, false]) {
          for (const step of ['temporary', 'aside', 'place'] as const) {
            if (step === 'aside' && !force) continue
            for (const at of ['a.out', 'a.report']) {
              await inTemp(dir => {
                const out = path.join(dir, 'a.out')
                const report = path.join(dir, 'a.report')
                if (force) {
                  fs.writeFileSync(out, 'OLD OUT')
                  fs.writeFileSync(report, 'OLD REPORT')
                }
                const before = listing(dir)
                let reached = false
                const fault: Fault = (st, file) => {
                  if (st === step && path.basename(file) === at) {
                    reached = true
                    throw Object.assign(new Error('fault'), { code: 'EBUSY' })
                  }
                }
                let threw = false
                try {
                  writeFiles([{ file: out, data: 'NEW OUT' }, { file: report, data: 'NEW REPORT' }], force, fault)
                } catch {
                  threw = true
                }
                const what = `${step} of ${at} failing${force ? ', with --force' : ''}`
                check(reached && threw, `${what}: the fault was not reached, or the write did not fail`)
                check(JSON.stringify(listing(dir)) === JSON.stringify(before), `${what}: left ${JSON.stringify(listing(dir))}, not ${JSON.stringify(before)}`)
                if (force) check(read(dir, 'a.out') === 'OLD OUT' && read(dir, 'a.report') === 'OLD REPORT', `${what}: a file there before was changed`)
                cases++
              })
            }
          }
        }
        // Without --force, a file that appears while the run writes is not replaced.
        await inTemp(dir => {
          const out = path.join(dir, 'a.out')
          const appear: Fault = (st, file) => { if (st === 'place' && file === out) fs.writeFileSync(out, 'APPEARED') }
          let threw = false
          try {
            writeFiles([{ file: out, data: 'NEW OUT' }, { file: path.join(dir, 'a.report'), data: 'NEW REPORT' }], false, appear)
          } catch {
            threw = true
          }
          check(threw && read(dir, 'a.out') === 'APPEARED' && JSON.stringify(listing(dir)) === JSON.stringify(['a.out']), `a file appearing meanwhile, without --force: left ${JSON.stringify(listing(dir))}`)
        })
        // And with nothing failing, both are written and nothing else is left.
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'a.out'), 'OLD OUT')
          const left = writeFiles([{ file: path.join(dir, 'a.out'), data: 'NEW OUT' }, { file: path.join(dir, 'a.report'), data: 'NEW REPORT' }], true)
          check(left.length === 0 && JSON.stringify(listing(dir)) === JSON.stringify(['a.out', 'a.report']) && read(dir, 'a.out') === 'NEW OUT', `a write that succeeds: left ${JSON.stringify(listing(dir))}`)
        })
        c.count(cases)
      }
    },
    {
      // A file already at a temporary name the write tries (one an interrupted run
      // left, say) is passed over, never replaced or removed, both for the new
      // files and for moving the old ones aside with --force: here the first name
      // tried at each of the four steps is taken.
      id: 'cli/write-passes-over-leftovers',
      async run (c) {
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'a.out'), 'OLD OUT')
          fs.writeFileSync(path.join(dir, 'a.report'), 'OLD REPORT')
          const leftovers: string[] = []
          let tried = 0
          const names: NameHook = name => {
            if (tried++ % 2 !== 0) return
            fs.writeFileSync(name, `LEFTOVER ${leftovers.length}`)
            leftovers.push(path.basename(name))
          }
          const left = writeFiles([{ file: path.join(dir, 'a.out'), data: 'NEW OUT' }, { file: path.join(dir, 'a.report'), data: 'NEW REPORT' }], true, undefined, names)
          check(leftovers.length === 4, `the names tried: ${tried}, of which taken ${JSON.stringify(leftovers)}`)
          check(left.length === 0 && read(dir, 'a.out') === 'NEW OUT' && read(dir, 'a.report') === 'NEW REPORT', `the write: left ${JSON.stringify(left)}, folder ${JSON.stringify(listing(dir))}`)
          check(JSON.stringify(listing(dir)) === JSON.stringify(['a.out', 'a.report', ...leftovers].sort()), `the folder holds ${JSON.stringify(listing(dir))}`)
          leftovers.forEach((name, i) => check(read(dir, name) === `LEFTOVER ${i}`, `${name} was changed`))
          c.count(leftovers.length)
        })
      }
    },
    {
      // With --force, an output that is a symbolic link is replaced by a regular
      // file holding the output; the file it linked to is left as it was.
      id: 'cli/force-replaces-symbolic-link',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'a.json'), original)
          fs.mkdirSync(path.join(dir, 'real'))
          fs.writeFileSync(path.join(dir, 'real', 'target.json'), 'ORIGINAL')
          try {
            fs.symlinkSync(path.join(dir, 'real', 'target.json'), path.join(dir, 'a.ofp.json'), 'file')
          } catch (e) {
            throw new DidNotRun(`this system would not make a symbolic link: ${(e as Error).message}`)
          }
          const r = cli(dir, 'a.json', '--force')
          check(r.status === 0, `the conversion: ${show(r)}`)
          check(!fs.lstatSync(path.join(dir, 'a.ofp.json')).isSymbolicLink() && read(dir, 'a.ofp.json').includes('"openfloorplan"'), 'a.ofp.json is not a regular file holding the output')
          check(read(dir, 'real/target.json') === 'ORIGINAL', `the link's target now holds ${JSON.stringify(read(dir, 'real/target.json').slice(0, 40))}`)
          c.count(1)
        })
      }
    },
    {
      // An output that is the input under another name is refused even with
      // --force, and the input is unchanged: a hard link, a symbolic link where the
      // system lets one be made, and the name in another case where the file system
      // ignores case.
      id: 'cli/output-aliases-input',
      async run (c) {
        const original = sample29(c, s.root)
        await inTemp(dir => {
          const input = path.join(dir, 'a.json')
          fs.writeFileSync(input, original)
          const aliases: string[] = []
          fs.linkSync(input, path.join(dir, 'hard.ofp.json'))
          aliases.push('hard.ofp.json')
          try {
            fs.symlinkSync(input, path.join(dir, 'soft.ofp.json'), 'file')
            aliases.push('soft.ofp.json')
          } catch {}
          if (fs.existsSync(path.join(dir, 'A.JSON'))) aliases.push('A.JSON')
          for (const alias of aliases) {
            const r = cli(dir, 'a.json', '--force', '--out', alias)
            check(r.status === 1 && r.stderr === `ofp-convert: "${alias}" is the input; give --out another path\n`, `--out ${alias}: ${show(r)}`)
            check(read(dir, 'a.json') === original, `--out ${alias} changed the input`)
          }
          c.count(aliases.length)
        })
        // Where there is no file to compare, the paths are compared as the platform
        // compares names.
        check(samePath('a.json', 'A.JSON', 'win32') && samePath('a.json', 'A.JSON', 'darwin') && !samePath('a.json', 'A.JSON', 'linux'), 'paths are not compared as each platform compares names')
      }
    },
    {
      // A refused conversion never removes an output that was there, even with
      // --force: its report says the file was left. If its report cannot be
      // written, the reason it was refused is still printed.
      id: 'cli/refused-keeps-output',
      async run (c) {
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'bad.json'), DUPLICATE_IDS)
          fs.writeFileSync(path.join(dir, 'bad.ofp.json'), 'PRECIOUS')
          const r = cli(dir, 'bad.json', '--force')
          check(r.status === 1 && read(dir, 'bad.ofp.json') === 'PRECIOUS', `refused with an output there: ${show(r)}`)
          const refusedLines = section(read(dir, 'bad.ofp.loss-report.txt'), 'Refused')
          check(refusedLines.length === 2 && refusedLines[1] === '  The file already at bad.ofp.json was left unchanged; it is not this conversion\'s output', `its report says ${JSON.stringify(refusedLines)}`)

          fs.rmSync(path.join(dir, 'bad.ofp.json'))
          const nowhere = cli(dir, 'bad.json', '--out', path.join('nope', 'x.ofp.json'))
          const missing = path.join('nope', 'x.ofp.loss-report.txt')
          check(nowhere.status === 1 && nowhere.stderr.startsWith('ofp-convert: "bad.json" was not converted: the file\'s ids cannot be converted: p-a is used twice (points[0] and points[1]).') && nowhere.stderr.endsWith(` No report was written: cannot write "${missing}": its folder does not exist\n`), `refused, its report unwritable: ${show(nowhere)}`)
          check(JSON.stringify(listing(dir)) === JSON.stringify(['bad.json', 'bad.ofp.loss-report.txt']), `refused, its report unwritable, left ${JSON.stringify(listing(dir))}`)

          // A value is escaped once: a newline in an id prints as \n.
          fs.writeFileSync(path.join(dir, 'nl.json'), DUPLICATE_IDS.replaceAll('p-a', 'p-a\\nx'))
          const nl = cli(dir, 'nl.json')
          check(nl.status === 1 && nl.stderr.includes('"p-a\\nx" has a character outside') && nl.stderr.includes('; p-a\\nx is used twice') && !nl.stderr.includes('\\\\'), `an id with a newline: ${show(nl)}`)
        })
        c.count(1)
      }
    },
    {
      // A file holding both `openfloorplan` and `data` is an OFP file (3.10).
      id: 'cli/both-keys-read-as-ofp',
      async run (c) {
        await inTemp(dir => {
          fs.writeFileSync(path.join(dir, 'both.json'), JSON.stringify({ openfloorplan: '0.0.1', data: {} }))
          const r = cli(dir, 'both.json')
          check(fs.existsSync(path.join(dir, 'both.simpledraw.loss-report.txt')) && !fs.existsSync(path.join(dir, 'both.ofp.loss-report.txt')), `a file with both keys: ${show(r)}, wrote ${JSON.stringify(listing(dir))}`)
        })
        c.count(1)
      }
    },
    {
      // write-outputs removes only the OFP files an earlier run wrote: a folder
      // holding anything else is refused, and nothing in it is removed.
      id: 'write-outputs/keeps-other-files',
      async run (c) {
        await inTemp(dir => {
          fs.mkdirSync(path.join(dir, 'samples', 'photos'), { recursive: true })
          fs.writeFileSync(path.join(dir, 'samples', 'stale.ofp.json'), '{}')
          fs.writeFileSync(path.join(dir, 'samples', 'notes.txt'), 'kept')
          fs.writeFileSync(path.join(dir, 'samples', 'photos', 'holiday.jpg'), 'kept')
          const r = runIn(s.root, WRITE_OUTPUTS, dir, ['--out', dir])
          check(r.status === 2 && r.stdout === `DID NOT RUN  ${path.join(dir, 'samples')} holds files this tool did not write ("notes.txt", "photos"); nothing was removed. Give --out a folder of its own\n`, `a folder with other files: ${show(r)}`)
          check(read(path.join(dir, 'samples'), 'notes.txt') === 'kept' && read(path.join(dir, 'samples', 'photos'), 'holiday.jpg') === 'kept' && read(path.join(dir, 'samples'), 'stale.ofp.json') === '{}', 'a file in a refused folder was removed')
          check(!fs.existsSync(path.join(dir, 'forward')), 'a refused run made the forward folder')
        })
        c.count(1)
      }
    },
    {
      // `npm run write-outputs`: one OFP file per in-scope sample and forward round
      // trip, nothing left from before, and the count it prints.
      id: 'write-outputs/count',
      async run (c) {
        const registry = loadRegistry(s.root)
        const step = loadBuildStep(s.root)
        const ids = Object.entries(registry).filter(([id, e]) => e.from <= step && /^(sample|forward)\/[^/]+\/round-trip$/.test(id)).map(([id]) => id)
        if (ids.length === 0) throw new DidNotRun('no sample or forward round trip is in scope')
        await inTemp(dir => {
          fs.mkdirSync(path.join(dir, 'samples'))
          fs.writeFileSync(path.join(dir, 'samples', 'stale.ofp.json'), '{}')
          const r = runIn(s.root, WRITE_OUTPUTS, dir, ['--out', dir])
          check(r.status === 0, `write-outputs: ${show(r)}`)
          const files = ['samples', 'forward'].flatMap(sub => listing(path.join(dir, sub)).map(f => `${sub}/${f}`))
          check(!files.includes('samples/stale.ofp.json'), 'a file from before was left')
          const want = ids.map(id => {
            const [kind, name] = id.split('/')
            if (kind === 'forward') return `forward/${name}.ofp.json`
            const sample = samplePaths(s.root).get(name)
            if (sample === undefined) throw new DidNotRun(`there is no sample ${name}`)
            return `samples/${path.basename(sample).replace(/\.json$/, '.ofp.json')}`
          }).sort()
          check(JSON.stringify(files.sort()) === JSON.stringify(want), `wrote ${JSON.stringify(files)}, expected ${JSON.stringify(want)}`)
          for (const f of files) {
            const doc = JSON.parse(read(dir, f)) as JsonObject
            check(typeof doc.openfloorplan === 'string', `${f} is not an OFP file`)
          }
          check(r.stdout.trim().split('\n').at(-1) === `wrote ${ids.length} OFP files to ${dir}; the registry's in-scope sample and forward round trips call for ${ids.length}`, `its last line: ${JSON.stringify(r.stdout)}`)
          c.count(files.length)
        })
      }
    }
  ])
}
