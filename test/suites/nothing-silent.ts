// Nothing an import is given vanishes, whole or in part. For every OFP file in the
// repo that is an import's input, and one built file for each kind of element the
// schema allows, what every element draws is in the SimpleDraw file, at its place and
// size, or the report has a line that says it is not. The two files and the report's
// text are all this reads (test/lib/built-geometry.ts), so an element is found missing
// whatever the converter believes about it; an import that throws fails the same way.

import fs from 'node:fs'
import path from 'node:path'
import { missingGeometry, reportLines } from '../lib/built-geometry.ts'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { IMPORT_FIXTURES } from '../lib/fixture-ids.ts'
import { ofpPackageRoot } from '../lib/ofp-package.ts'
import { uncovered, variants } from '../lib/ofp-variants.ts'
import { loadRegistry } from '../lib/registry.ts'
import { fixtureDocument, fixtureInput, fixtureNames, importInput, stripped } from './import-repairs.ts'
import { STAGE2_DIR } from '../../tools/scope-from-kinds.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { parseOfp } from '../../src/simpledraw/import/read.ts'
import { printable } from '../../src/simpledraw/report/format.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

// The report's lines that say a whole element is not in the file, each written out: one
// about a part of it ("the segment dropped"), or about how it is drawn, excuses nothing.
const SAYS_NOT_THERE = [
  /^\d+ [a-z ]+ missing a required property, or with one of the wrong type, dropped$/,
  /^\d+ [a-z ]+ whose ends are the same point, dropped$/,
  /^\d+ staircases? left with no valid segment, dropped$/,
  /^\d+ (opening|item)s? whose walls? (does|do) not exist, dropped$/,
  /^\d+ labels? attached to an element that does not exist, dropped$/,
  /^\d+ dimensions? of an element that does not exist, dropped$/,
  /^\d+ openings? whose (sill is|sills are) at or within 0\.1 mm of (its wall's top|their walls' tops), dropped$/,
  /^\d+ shapes? of a kind OFP 0\.0\.1 does not define, dropped$/,
  /^\d+ [a-z ]+ dropped: still invalid after repair \(.*\)$/,
  /^\d+ labels? attached to (an element|elements) with no center and no derived position, not written$/,
  /^\d+ rooms? with neither a name nor a use, not written$/,
  /^\d+ floor openings? with no outline SimpleDraw can draw, lost$/,
  /^\d+ elements? this converter cannot convert \(.*\)$/,
  /^\d+ dining chairs? at (a table|tables), drawn as /,
  /^\d+ [a-z ]+ drawn with no length, (its|their) ends rounded to one point when moved$/,
  /^\d+ images? from outside SimpleDraw's store$/,
  /^\d+ worktops? that (does|do) not match a run of kitchen units$/,
  /^\d+ worktops? absorbed into (its|their) kitchen units/
]

// The noun each such line starts with, after its count, and the lists it names: a line
// names an element of its own list, so that an id another list also has is not said.
// "element" names any.
const NOUNS: readonly [RegExp, readonly string[]][] = [
  [/^floor openings? /, ['floorOpenings']],
  [/^scale bars? /, ['scaleBars']],
  [/^walls? /, ['walls']],
  [/^separators? /, ['separators']],
  [/^openings? /, ['openings']],
  [/^rooms? /, ['rooms']],
  [/^areas? /, ['areas']],
  [/^staircases? /, ['stairs']],
  [/^items? /, ['items']],
  [/^dining chairs? /, ['items']],
  [/^worktops? /, ['worktops']],
  [/^shapes? /, ['shapes']],
  [/^labels? /, ['labels']],
  [/^dimensions? /, ['dimensions']],
  [/^images? /, ['images']],
  [/^compass(es)? /, ['compasses']],
  [/^elements? /, ['*']]
]
const listsNamed = (text: string): readonly string[] => {
  const noun = text.replace(/^\d+ /, '')
  return NOUNS.find(([re]) => re.test(noun))?.[1] ?? ['*']
}

// The elements of `input` that are not in `file` and that the report does not say are
// not, as `<list> <id>: <what was looked for>`.
export function silentElements (input: JsonObject, file: JsonObject, reportText: string): string[] {
  // `<list> <id>` as the report prints the id, `* <id>` for any list, and `<list>[<i>]`.
  const said = new Set(reportLines(reportText).filter(l => SAYS_NOT_THERE.some(re => re.test(l.text))).flatMap(l => l.ids.flatMap(id => /^[A-Za-z]+\[\d+\]$/.test(id) ? [id] : listsNamed(l.text).map(list => `${list} ${id}`))))
  const idOf = (el: Json): string | undefined => (isJsonObject(el) && typeof el.id === 'string' && el.id !== '' ? el.id : undefined)
  const isSaid = (list: string, i: number, el: Json): boolean => {
    const id = idOf(el)
    // The report prints an id as its text shows it, control characters escaped.
    return (id !== undefined && (said.has(`${list} ${printable(id)}`) || said.has(`* ${printable(id)}`))) || said.has(`${list}[${i}]`)
  }
  // What the report says is not there is not looked for, so it cannot take the place of
  // another element drawn in the same place. Of two elements with one id, the report's
  // id does not say which, so both are looked for; one with no id the report names by
  // its place, which is its own.
  const looked: JsonObject = { ...input }
  for (const [list, els] of Object.entries(input)) {
    if (!Array.isArray(els)) continue
    const ids = els.map(idOf)
    looked[list] = els.map((el, i) => (isSaid(list, i, el) && (ids[i] === undefined || ids.indexOf(ids[i]) === ids.lastIndexOf(ids[i])) ? null : el))
  }
  const out: string[] = []
  for (const [at, what] of missingGeometry(looked, file, reportText)) {
    const [list, i] = at.split(' ')
    const el = (input[list] as Json[])[Number(i)]
    const id = isJsonObject(el) && typeof el.id === 'string' && el.id !== '' ? el.id : undefined
    if (isSaid(list, Number(i), el)) continue
    out.push(`${list} ${id ?? `[${i}]`}: ${what}`)
  }
  return out
}

export interface Input { name: string, bytes: string | Uint8Array, document?: string, refused: boolean }

// Every import input in the repo.
export function repoInputs (c: CaseContext, s: SuiteContext): Input[] {
  const { root } = s
  const registry = loadRegistry(root)
  const out: Input[] = []
  for (const id of Object.values(IMPORT_FIXTURES).flat()) {
    const oracle = `test/fixtures/import/${id}/oracle.json`
    if (!fs.existsSync(path.join(root, oracle))) {
      // A fixture of a later step may not be written yet; one of a step reached must be.
      check(registry[`import/${id}/compare`].from > s.buildStep, `${id} is in scope and has no oracle, so its input would be passed over`)
      continue
    }
    const zipped = fixtureNames(root, id).input.endsWith('.zip')
    out.push({ name: id, bytes: fixtureInput(c, root, id), ...(zipped ? { document: JSON.stringify(fixtureDocument(c, root, id)) } : {}), refused: (c.readJson(oracle) as JsonObject).refused !== undefined })
  }
  for (const f of fs.readdirSync(path.join(root, STAGE2_DIR)).filter(f => f.endsWith('.ofp.json')).sort()) {
    const text = c.readText(`${STAGE2_DIR}/${f}`)
    out.push({ name: f, bytes: text, refused: false }, { name: `${f}, stripped`, bytes: JSON.stringify(stripped(JSON.parse(text) as Json)), refused: false })
  }
  for (const dir of ['examples', 'conformance']) {
    for (const f of fs.readdirSync(path.join(ofpPackageRoot(), dir)).filter(f => f.endsWith('.json') && f !== 'manifest.json').sort()) {
      out.push({ name: `${dir}/${f}`, bytes: fs.readFileSync(path.join(ofpPackageRoot(), dir, f)), refused: f.startsWith('reject-') })
    }
  }
  return out
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'import/nothing-silent',
      run (c) {
        const vs = variants()
        const missing = uncovered(vs)
        check(missing.length === 0, `no built file holds ${missing.join(', ')}, which the schema allows`)
        const inputs = [...repoInputs(c, s), ...vs.map((v): Input => ({ name: v.name, bytes: JSON.stringify(v.doc), refused: false }))]
        const problems: string[] = []
        for (const { name, bytes, document, refused } of inputs) {
          c.count(1)
          try {
            const r = importInput(bytes)
            if (!r.ok) { if (!refused) problems.push(`${name}: refused: ${r.reason}`); continue }
            if (refused) { problems.push(`${name}: imported, not refused`); continue }
            for (const el of silentElements(parseOfp(document ?? bytes), r.simpledraw, r.reportText)) problems.push(`${name}: ${el}, not in the file and not in the report`)
          } catch (e) {
            problems.push(`${name}: threw: ${(e as Error).message}`)
          }
        }
        if (problems.length > 0) fail(`${problems.length} in ${inputs.length} files: ${problems.slice(0, 20).join('; ')}`)
      }
    },
    {
      // The check above can fail: whatever is taken out of a file, moved, or made
      // another size is found, and only that.
      id: 'import/nothing-silent-finds',
      run (c) {
        const doc: JsonObject = {
          openfloorplan: '0.0.1',
          walls: [
            { id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'b', toEnd: 'start' }] },
            { id: 'b', start: [4, 0], end: [4, 5], leftWidth: 0.1, rightWidth: 0.1 }
          ],
          separators: [{ id: 's', start: [0, 6], end: [3, 6] }],
          openings: [{ id: 'o', wall: 'a', kind: 'door', position: 2, width: 0.8 }],
          items: [{ id: 'i', type: 'bed', position: [2, 2], width: 1, depth: 2 }],
          rooms: [{ id: 'r', point: [1, 4], name: 'Bedroom' }],
          floorOpenings: [{ id: 'f', polygon: { outer: [[6, 1], [8, 1], [8, 2], [6, 2]] } }],
          stairs: [{ id: 't', start: [10, 1], direction: 0, width: 1, rise: 2.6, segments: [{ type: 'flight', risers: 5, length: 1.25 }, { type: 'landing', turn: 'left' }, { type: 'flight', risers: 5, length: 1.25 }] }],
          compasses: [{ id: 'c', position: [6, 6], size: 1 }],
          dimensions: [{ id: 'd', of: { element: 'b' } }]
        }
        const r = importOfp(JSON.stringify(doc))
        if (!r.ok) fail(`refused: ${r.reason}`)
        type Data = Record<string, JsonObject[]>
        const silent = (change: (d: Data) => void = () => {}, report = r.reportText): string => {
          const file = clone(r.simpledraw)
          change(file.data as unknown as Data)
          return silentElements(doc, file, report).map(x => x.split(':')[0]).join(', ')
        }
        check(silent() === '', `before anything is taken away: ${silent()}`)
        const at = (d: Data, id: string): [number, number] => { const p = d.points.find(x => x.id === id)!; return [p.x as number, p.y as number] }
        const walls = (d: Data): JsonObject[] => d.lines.filter(l => /Wall$/.test(l.lineType as string))
        const horizontal = (d: Data, l: JsonObject): boolean => at(d, l.start as string)[1] === at(d, l.end as string)[1]
        const drop = (d: Data, list: string, x: JsonObject): void => { d[list] = d[list].filter(y => y !== x) }
        const bed = (d: Data): JsonObject => d.items.find(x => x.itemType === 'bed')!
        const parts = (d: Data): JsonObject[] => d.items.filter(x => x.itemType === 'staircase')
        const cases: [string, (d: Data) => void, string][] = [
          ['a wall\'s line, its points kept', d => drop(d, 'lines', walls(d).find(l => horizontal(d, l))!), 'walls a, openings o'],
          ['one of two walls at a corner, with its own point', d => { const w = walls(d).find(l => horizontal(d, l))!; const other = walls(d).find(l => l !== w)!; drop(d, 'lines', w); d.points = d.points.filter(p => ![w.start, w.end].includes(p.id as string) || [other.start, other.end].includes(p.id as string)) }, 'walls a, openings o'],
          ['the separator', d => drop(d, 'lines', d.lines.find(l => l.strokeStyle === 'dashed')!), 'separators s'],
          ['the door', d => { d.lineItems = [] }, 'openings o'],
          ['the door, moved along', d => { d.lineItems[0].position = 2.25 }, 'openings o'],
          ['the bed', d => drop(d, 'items', bed(d)), 'items i'],
          ['the bed, moved', d => { bed(d).x = (bed(d).x as number) + 0.25 }, 'items i'],
          ['the bed, half its size', d => { bed(d).width = 0.5 }, 'items i'],
          ['the bed, turned', d => { bed(d).angle = Math.PI / 2 }, 'items i'],
          ['the room\'s name', d => { d.texts = [] }, 'rooms r'],
          ['one side of the floor opening', d => drop(d, 'lines', d.lines.find(l => l.displayLayer === 'back' && l.strokeStyle !== 'dashed')!), 'floorOpenings f'],
          ...[0, 1, 2].map((n): [string, (d: Data) => void, string] => [`the staircase's part ${n + 1} of 3`, d => { check(parts(d).length === 3, `the staircase has ${parts(d).length} parts`); drop(d, 'items', parts(d)[n]) }, 'stairs t']),
          ['the length shown on a wall', d => { for (const l of d.lines) for (const k of Object.keys(l)) if (/^show/.test(k)) delete l[k] }, 'dimensions d']
        ]
        for (const [what, change, want] of cases) { check(silent(change) === want, `${what}: found "${silent(change)}", expected "${want}"`); c.count(1) }
        // A shape that is only partly there takes no line from a dimension along it.
        const shed: JsonObject = { openfloorplan: '0.0.1', shapes: [{ id: 'base', kind: 'polygon', outer: [[0, 0], [3, 0], [3, 2], [0, 2]] }], dimensions: [{ id: 'side', from: [0, 0], to: [3, 0] }] }
        const drawn = { data: { points: [{ id: 'p', x: 0, y: 0 }, { id: 'q', x: 3, y: 0 }], lines: [{ id: 'l', start: 'p', end: 'q', lineType: 'line', showPrimaryLength: 'always' }] } }
        const along = silentElements(shed, drawn, '').map(x => x.split(':')[0]).join(', ')
        check(along === 'shapes base', `a dimension along a shape that is not there: found "${along}"`)
        c.count(1)
        // A line about part of an element, or about another kind of thing, does not say it
        // is not there.
        for (const line of ['1 outline that repeats its first point at the end, the repeated point dropped', '1 staircase with a segment of a type OFP 0.0.1 does not define, the segment dropped', '1 floor opening with a value OFP 0.0.1 does not define, dropped', '1 floor opening with an invalid finish, the finish dropped']) {
          const said = `${r.reportText}\n  ${line}\n      f\n      t\n`
          const gone = silent(d => { d.items = d.items.filter(x => x.itemType !== 'staircase'); d.lines = d.lines.filter(l => l.displayLayer !== 'back' || l.strokeStyle === 'dashed') }, said)
          check(gone === 'stairs t, floorOpenings f' || gone === 'floorOpenings f, stairs t', `"${line}" excused what is not there: found "${gone}"`)
          c.count(1)
        }
        const thick = silent(d => { for (const l of d.lines) if (/Wall$/.test(l.lineType as string)) l.outsideWidth = 2 * ((l.outsideWidth as number | undefined) ?? 0) })
        check(thick.includes('walls a') && thick.includes('walls b'), `walls drawn thicker: found "${thick}"`)
        c.count(1)
        // The compass gives an item; and a line
        // that says only how something is drawn excuses nothing.
        const unsaid = silent(d => { d.items = d.items.filter(x => x.itemType !== 'compassRose') }, r.reportText.split('\n').filter(l => l.trim() !== 'c').join('\n'))
        check(unsaid === 'compasses c', `the compass, not there and not named: found "${unsaid}"`)
        const how = silent(d => drop(d, 'lines', d.lines.find(l => l.strokeStyle === 'dashed')!))
        check(/separator drawn as a dashed line/.test(r.reportText) && how === 'separators s', `the separator, said only to be drawn as a dashed line: found "${how}"`)
        c.count(2)
      }
    },
    {
      // The check above finds nothing missing that is there, where one element could be
      // taken for another, and still finds what is not.
      id: 'import/nothing-silent-finds-among-others',
      run (c) {
        const imported = (doc: JsonObject): { silent: (change?: (d: Record<string, JsonObject[]>) => void) => string, reportText: string } => {
          const r = importOfp(JSON.stringify(doc))
          if (!r.ok) fail(`refused: ${r.reason}`)
          return {
            reportText: r.reportText,
            silent: (change = () => {}) => {
              const file = clone(r.simpledraw)
              change(file.data as unknown as Record<string, JsonObject[]>)
              return silentElements(doc, file, r.reportText).map(x => x.split(':')[0]).join(', ')
            }
          }
        }
        // A report line names an element of its own list: an opening dropped whose id a
        // wall also has says nothing of the wall, nor of an opening on it.
        const shared = imported({
          openfloorplan: '0.0.1',
          walls: [{ id: 'a', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          openings: [{ id: 'o', wall: 'a', kind: 'window', position: 1, width: 1 }, { id: 'a', wall: 'gone', kind: 'door', position: 1, width: 0.8 }]
        })
        check(/opening whose wall does not exist, dropped\n {6}a\n/.test(shared.reportText), `the opening on no wall is not named by its id: ${shared.reportText}`)
        check(shared.silent() === '', `an id shared with a dropped opening: found "${shared.silent()}"`)
        const wallGone = shared.silent(d => { d.lines = []; d.lineItems = [] })
        check(wallGone === 'walls a, openings o', `the wall whose id a dropped opening has, not there: found "${wallGone}"`)
        c.count(2)

        // An opening on a wall whose end a join moved may be found up to a metre from its
        // place; one nearer, on another wall, is not taken for it.
        const input: JsonObject = {
          openfloorplan: '0.0.1',
          walls: [{ id: 'p', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }, { id: 'q', start: [0, 0.5], end: [4, 0.5], leftWidth: 0.1, rightWidth: 0.1 }],
          openings: [{ id: 'op', wall: 'p', kind: 'door', position: 1, width: 0.8 }, { id: 'oq', wall: 'q', kind: 'door', position: 1.5, width: 0.8 }]
        }
        const report = 'Changed to fit SimpleDraw\n  1 wall end moved onto the wall it meets\n      p\n'
        const file = (doors: string[]): JsonObject => ({
          data: {
            points: [{ id: 'P1', x: 0, y: 0 }, { id: 'P2', x: 4, y: 0 }, { id: 'Q1', x: 0, y: 0.5 }, { id: 'Q2', x: 4, y: 0.5 }],
            lines: [{ id: 'p', start: 'P1', end: 'P2', lineType: 'externalWall', outsideWidth: 0.1, insideWidth: 0.1 }, { id: 'q', start: 'Q1', end: 'Q2', lineType: 'externalWall', outsideWidth: 0.1, insideWidth: 0.1 }],
            lineItems: [{ id: 'oq', line: 'q', position: 1.5, width: 0.8, itemType: 'door' }, { id: 'op', line: 'p', position: 1, width: 0.8, itemType: 'door' }].filter(x => doors.includes(x.id))
          }
        })
        const near = (doors: string[]): string => silentElements(input, file(doors), report).map(x => x.split(':')[0]).join(', ')
        check(near(['op', 'oq']) === '', `two doors, one on a joined wall: found "${near(['op', 'oq'])}"`)
        check(near(['op']) === 'openings oq', `the door on the wall not joined, not there: found "${near(['op'])}"`)
        c.count(2)

        // A wall named by the report with its id escaped, as the report prints a character
        // that cannot be shown: the join that moved its end and the other wall's is read.
        const escaped = imported({
          openfloorplan: '0.0.1',
          walls: [
            { id: '\ud800', start: [0, 0], end: [4, 0], leftWidth: 0, rightWidth: 0.15, connections: [{ at: 'end', to: 'wall-b', toEnd: 'start' }] },
            { id: 'wall-b', start: [4, -0.15], end: [4, 3], leftWidth: 0, rightWidth: 0.15 }
          ]
        })
        check(/corner joined by moving its ends\n {6}\\ud800\n/.test(escaped.reportText), `the join is not named by the escaped id: ${escaped.reportText}`)
        check(escaped.silent() === '', `a join named by an escaped id: found "${escaped.silent()}"`)
        // wall-b is the line that runs up the page.
        const bGone = escaped.silent(d => { const x = (id: Json | undefined): Json | undefined => d.points.find(p => p.id === id)?.x; d.lines = d.lines.filter(l => x(l.start) !== x(l.end)) })
        check(bGone === 'walls wall-b', `the other wall of that join, not there: found "${bGone}"`)
        c.count(2)

        // An item the report says is drawn unrotated, its rotation too large to use, is
        // looked for unrotated, and found missing turned.
        const spun = imported({ openfloorplan: '0.0.1', items: [{ id: 'i', type: 'bed', position: [2, 2], width: 1, depth: 2, rotation: 1e20 }] })
        check(spun.silent() === '', `an item drawn unrotated: found "${spun.silent()}"`)
        const turnedAfter = spun.silent(d => { d.items[0].angle = Math.PI / 2 })
        check(turnedAfter === 'items i', `an item said to be drawn unrotated, turned: found "${turnedAfter}"`)
        c.count(2)

        // A sliver of a polygon, drawn as a trapezoid whose box its line's width moves out
        // far past its sharpest corner, is found; and found missing when not there, moved,
        // or made taller or wider, though its sharp corner may be far off: each corner is
        // held to its own.
        const sliver = imported({ openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: [[-11.5, 6.5], [11.5, 6.5], [11.5, -6.5], [-11500000, -6.5]], style: { width: 0.06 } }] })
        check(sliver.silent() === '', `a sliver drawn as a trapezoid: found "${sliver.silent()}"`)
        for (const [what, change] of [
          ['not there', d => { d.items = [] }],
          ['moved 20 km', d => { d.items[0].x = (d.items[0].x as number) + 20000 }],
          ['1,000 times taller', d => { d.items[0].length = (d.items[0].length as number) * 1000 }],
          ['its top 100 times wider', d => { const a = d.items[0].itemAttributes as JsonObject; a.topWidth = (a.topWidth as number) * 100 }]
        ] as [string, (d: Record<string, JsonObject[]>) => void][]) {
          const found = sliver.silent(change)
          check(found === 'shapes s', `the sliver, ${what}: found "${found}"`)
        }
        c.count(5)
        // A thin triangle beside a square, its apex 5° or 1°, is found, and found missing
        // moved by a little more than its own width.
        for (const deg of [5, 1]) {
          const half = 2 * Math.tan(deg / 2 * Math.PI / 180)
          const thin = imported({ openfloorplan: '0.0.1', shapes: [{ id: 's', kind: 'polygon', outer: [[-half, 0], [half, 0], [0, 2]], style: { width: 0.06 } }, { id: 'square', kind: 'polygon', outer: [[10, 10], [11, 10], [11, 11], [10, 11]] }] })
          check(thin.silent() === '', `a triangle of ${deg}°: found "${thin.silent()}"`)
          for (const dx of [0.5, 1]) {
            const moved = thin.silent(d => { for (const it of d.items) if ((it.itemAttributes as JsonObject).form === 'triangle') it.x = (it.x as number) + dx })
            check(moved === 'shapes s', `a triangle of ${deg}° moved ${dx} m: found "${moved}"`)
          }
          c.count(3)
        }
        // A rectangle 1 km long turned by 30.0004°, which the import writes turned by 30°,
        // to 0.001°: its far corners are 3.5 mm from the file's, and it is found; moved
        // 5 cm, it is found missing.
        const a = 30.0004 * Math.PI / 180
        const at = (s: number, t: number): number[] => [s * Math.cos(a) - t * Math.sin(a), s * Math.sin(a) + t * Math.cos(a)]
        const long = imported({ openfloorplan: '0.0.1', shapes: [{ id: 'long', kind: 'polygon', outer: [at(-500, -0.5), at(500, -0.5), at(500, 0.5), at(-500, 0.5)] }] })
        check(long.silent() === '', `a rectangle 1 km long, its turn rounded: found "${long.silent()}"`)
        const longMoved = long.silent(d => { d.items[0].x = (d.items[0].x as number) + 0.05 })
        check(longMoved === 'shapes long', `a rectangle 1 km long, moved 5 cm: found "${longMoved}"`)
        c.count(2)
        // A shape whose style is not a style is read with none, which the report says, so
        // its box is its ring with no line's width: it is found, beside one of the same
        // ring that kept its style. With its box not there, one of the two is found
        // missing: which, the judge cannot tell, since the one read as absent may also
        // have kept its style.
        const ring = [[3, 2], [7, 2], [7, 5], [3, 5]]
        const absent = imported({ openfloorplan: '0.0.1', shapes: [{ id: 'bad', kind: 'polygon', outer: ring, style: { width: 0.01, fill: -1 } }, { id: 'good', kind: 'polygon', outer: ring, style: { width: 0.01 } }] })
        check(/shape with an optional property of the wrong type, read as absent\n {6}bad\n/.test(absent.reportText), `the style is not said to be read as absent: ${absent.reportText}`)
        check(absent.silent() === '', `a shape whose style was read as absent: found "${absent.silent()}"`)
        const absentGone = absent.silent(d => { d.items = d.items.filter(x => x.width !== 4) })
        check(absentGone === 'shapes bad' || absentGone === 'shapes good', `the shape whose style was read as absent, not there: found "${absentGone}"`)
        c.count(2)

        // A level whose only element is a staircase, drawn beside the other, is placed by
        // it: the staircase is found where its level is drawn, and found missing in part
        // or whole.
        const upper = imported({
          openfloorplan: '0.0.1',
          levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3 }],
          walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1, level: 'g' }, { id: 'v', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1, level: 'g' }],
          stairs: [{ id: 't', from: 'f', start: [3, 0.5], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }] }]
        })
        check(/levels placed side by side/.test(upper.reportText), `the levels are not drawn apart: ${upper.reportText}`)
        check(upper.silent() === '', `a staircase alone on its level: found "${upper.silent()}"`)
        const stairGone = upper.silent(d => { d.items = d.items.filter(x => x.itemType !== 'staircase') })
        check(stairGone === 'stairs t', `the staircase alone on its level, not there: found "${stairGone}"`)
        const shorter = upper.silent(d => { for (const x of d.items) if (x.itemType === 'staircase') { const k = (x.length as number - 0.25) / (x.length as number); x.length = (x.length as number) * k; x.y = (x.y as number) - 0.125 } })
        check(shorter === 'stairs t', `the staircase alone on its level, its landing not there: found "${shorter}"`)
        c.count(3)
      }
    }
  ]
}
