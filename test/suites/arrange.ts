// The import's arrangement, whole: each import fixture's SimpleDraw file and report
// compared with its oracle (and, where frozen, its expected file and report); the
// placing of what SimpleDraw cannot attach; moving a wall corner as an editor does
// and as a slip; the centring move leaving relative values alone; a migration on
// load changing nothing the import wrote; and SimpleDraw's own head-to-head corner
// read back. Expected values are the oracles' or worked here from the mapping,
// never taken from the converter.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { IMPORT_FIXTURES } from '../lib/fixture-ids.ts'
import { NO_VALUES, oracleFormProblems } from '../lib/oracle-form.ts'
import { holds, readOracleValue } from '../lib/oracle-values.ts'
import { fixtureDocument, fixtureInput, fixtureNames, importInput } from './import-repairs.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { loadCheckProblems } from '../../src/simpledraw/import/loadcheck.ts'
import { readOfp } from '../../src/simpledraw/import/read.ts'
import { readsOf, rebuild, wallEndLookups } from '../../src/simpledraw/import/rebuild.ts'
import { loadView } from '../../src/simpledraw/load.ts'
import { fingerprint } from '../../src/simpledraw/fingerprint.ts'
import { itemContext } from '../../src/simpledraw/sections/items.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const DIR = 'test/fixtures/import'
const FORWARD = 'test/fixtures/simpledraw/forward'
const show = (v: unknown): string => JSON.stringify(v)

export interface Oracle {
  refused?: string
  values?: Record<string, Record<string, Json>>
  move?: [number, number]
  canvas?: [number, number]
  report?: string
}

// The report as the oracle holds it: from the line after "Mapping revision".
export function reportBody (text: string): string {
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.startsWith('Mapping revision '))
  return lines.slice(at + 1).join('\n')
}

// A SimpleDraw file with each `data` array keyed by id, object keys carrying no
// meaning. With `inOrder`, the arrays whose order the mapping sets are kept in it:
// lines, line items and items, written in OFP's drawing order (M§3) so that
// SimpleDraw's ties draw as OFP's do. Points and texts have no order it states.
export function keyed (file: JsonObject, inOrder = false): string {
  const c = JSON.parse(canonicalJson(file)) as JsonObject
  const data = isJsonObject(c.data) ? c.data : {}
  for (const [k, v] of Object.entries(data)) {
    if (inOrder && ORDERED.includes(k)) continue
    if (Array.isArray(v)) data[k] = [...v].sort((a, b) => (String((a as JsonObject).id) < String((b as JsonObject).id) ? -1 : String((a as JsonObject).id) > String((b as JsonObject).id) ? 1 : 0))
  }
  return canonicalJson(c)
}
const ORDERED = ['lines', 'lineItems', 'items']

const elementsOf = (file: JsonObject): Map<string, JsonObject> => {
  const out = new Map<string, JsonObject>()
  const data = isJsonObject(file.data) ? file.data : {}
  for (const list of Object.values(data)) if (Array.isArray(list)) for (const e of list) if (isJsonObject(e) && typeof e.id === 'string' && !out.has(e.id)) out.set(e.id, e)
  return out
}

const at = (el: JsonObject, pointer: string): Json | undefined => {
  let v: Json | undefined = el
  for (const k of pointer.split('/').slice(1).map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'))) v = isJsonObject(v) ? v[k] : Array.isArray(v) ? v[Number(k)] : undefined
  return v
}

function imported (c: CaseContext, s: SuiteContext, id: string): ImportResult {
  return importInput(fixtureInput(c, s.root, id), { names: fixtureNames(s.root, id) })
}

// What a later build converts, so this build compares the LLM-written fixtures
// without it. Their oracles hold the whole import; until these kinds land, each
// element of them must be on the "not converted yet" line and is checked there
// only. Left out of the compare, by this list and nothing else: every line of the
// oracle's report naming such an element, the move line, the move and the canvas
// (which those elements' bounds widen), and the move in each oracle position (`/x`,
// `/y`), which is compared less its own move.
export const LANDS_LATER = {
  fixtures: [
    'llm-cc-beverley-hills-8-61', 'llm-cc0-30by35-home-plan', 'llm-cc0-gosschalk-house-sketch',
    'llm-pd-sample-floorplan', 'llm-cc-tva-rum-och-kok-1970', 'llm-own-sketch-2'
  ],
  kinds: [] as readonly { what: string, list: string }[]
} as const

// The ids of the elements of the fixture's input that LANDS_LATER leaves out.
export function landingLater (c: CaseContext, s: SuiteContext, id: string): string[] {
  if (!(LANDS_LATER.fixtures as readonly string[]).includes(id)) return []
  const doc = fixtureDocument(c, s.root, id) as JsonObject
  const out: string[] = []
  for (const k of LANDS_LATER.kinds) {
    for (const el of Array.isArray(doc[k.list]) ? doc[k.list] as Json[] : []) if (isJsonObject(el) && typeof el.id === 'string') out.push(el.id)
  }
  return out
}

// The SimpleDraw ids the mapping's naming rule (§20.1) gives what the import would
// make of those elements: the kind's prefix and the first 10 characters of the
// base64url SHA-256 of the OFP id, and for a line's points, of `<id>:start` and
// `<id>:end`. The oracle's values for them are left out with the elements.
function laterIds (later: readonly string[]): Set<string> {
  const hashed = (prefix: string, name: string): string => `${prefix}-${crypto.createHash('sha256').update(name, 'utf8').digest('base64url').slice(0, 10)}`
  return new Set(later.flatMap(x => [...['l', 'i', 't', 'c'].map(p => hashed(p, x)), hashed('p', `${x}:start`), hashed('p', `${x}:end`)]))
}

// A report body's lines, each with the ids listed under it.
function reportLines (body: string): { text: string, ids: string[] }[] {
  const out: { text: string, ids: string[] }[] = []
  for (const line of body.split('\n')) {
    if (line.startsWith('      ') && out.length > 0) out[out.length - 1].ids.push(line.trim())
    else out.push({ text: line, ids: [] })
  }
  return out
}

const joinLines = (lines: { text: string, ids: string[] }[]): string => lines.flatMap(l => [l.text, ...l.ids.map(i => `      ${i}`)]).join('\n')
const MOVE_LINE = /^  Drawing moved by \(.*\) to centre it on SimpleDraw's canvas$/

// An import against its oracle: refused with its report; or every value it states,
// the move, the canvas and the report, less what `later` (LANDS_LATER's elements of
// the input) leaves out.
// `noValues`: the fixture is one whose import has no element to state (NO_VALUES).
export function againstOracle (oracle: Oracle, r: ImportResult, later: readonly string[], noValues = false): string[] {
  const problems = oracleFormProblems(oracle, noValues, r.ok ? r.simpledraw : undefined, later.length === 0)
  let got = reportBody(r.reportText)
  let want = oracle.report
  if (later.length > 0) {
    // Each element a later build converts is on the "not converted yet" line, and on
    // no other; that line is then left out with the oracle's lines naming them.
    const lines = reportLines(got)
    const at = lines.findIndex(l => l.text === `  ${later.length === 1 ? '1 element of a kind this version of the converter does not convert yet' : `${later.length} elements of a kind this version of the converter does not convert yet`}`)
    if (at < 0 || show([...lines[at].ids].sort()) !== show([...later].sort())) problems.push(`the elements a later build converts (${later.join(', ')}) are not exactly the "not converted yet" line`)
    else lines.splice(at, 1)
    const named = lines.filter(l => l.ids.some(x => later.includes(x)))
    if (named.length > 0) problems.push(`the import's report names an element a later build converts: ${show(named)}`)
    got = joinLines(lines.filter(l => !MOVE_LINE.test(l.text)))
    if (want !== undefined) want = joinLines(reportLines(want).filter(l => !MOVE_LINE.test(l.text) && !l.ids.some(x => later.includes(x))))
  }
  if (want !== undefined && got !== want) problems.push(`report ${show(got)}, expected ${show(want)}`)
  if (oracle.refused !== undefined) {
    if (r.ok) problems.push('imported, not refused')
  } else if (!r.ok) problems.push(`the import failed: ${r.reason}`)
  else {
    const els = elementsOf(r.simpledraw)
    const leftOut = laterIds(later)
    for (const [sdId, values] of Object.entries(oracle.values ?? {})) {
      if (leftOut.has(sdId)) continue
      const el = els.get(sdId)
      if (el === undefined) { problems.push(`${sdId} is not in the file`); continue }
      for (const [pointer, v] of Object.entries(values)) {
        let got = at(el, pointer)
        // Less each side's own move, where LANDS_LATER leaves the move out.
        const axis = pointer === '/x' ? 0 : pointer === '/y' ? 1 : undefined
        if (later.length > 0 && axis !== undefined && typeof got === 'number' && oracle.move !== undefined) got = got - r.notes.canvas.move[axis] + oracle.move[axis]
        if (!holds(readOracleValue(pointer, v), got)) problems.push(`${sdId}${pointer} ${show(got)}, expected ${show(v)}`)
      }
    }
    const move = r.notes.canvas.move
    if (later.length === 0 && oracle.move !== undefined && (move[0] !== oracle.move[0] || move[1] !== oracle.move[1])) problems.push(`move ${show(move)}, expected ${show(oracle.move)}`)
    const canvas = [r.simpledraw.width, r.simpledraw.height]
    if (later.length === 0 && oracle.canvas !== undefined && show(canvas) !== show(oracle.canvas)) problems.push(`canvas ${show(canvas)}, expected ${show(oracle.canvas)}`)
  }
  return problems
}

// The fixture's whole result against its oracle and, once frozen, the expected file
// and report, which must agree with the oracle's.
function compare (c: CaseContext, s: SuiteContext, id: string): void {
  const oracle = c.readJson(`${DIR}/${id}/oracle.json`) as Oracle
  const r = imported(c, s, id)
  const problems = againstOracle(oracle, r, landingLater(c, s, id), Object.hasOwn(NO_VALUES, id))
  if (r.ok && oracle.refused === undefined) {
    const expected = `${DIR}/${id}/expected.json`
    if (fs.existsSync(path.join(s.root, expected)) && keyed(c.readJson(expected) as JsonObject, true) !== keyed(r.simpledraw, true)) problems.push('the file differs from expected.json')
    if (r.notes.problems.length > 0 || r.reportText.includes('The converter found a problem')) problems.push(`OFP's checks still find ${show(r.notes.problems)}`)
    const load = loadCheckProblems(r.simpledraw)
    if (load.length > 0) problems.push(`SimpleDraw would not load it: ${load.join('; ')}`)
  }
  const frozen = `${DIR}/${id}/expected.loss-report.txt`
  if (fs.existsSync(path.join(s.root, frozen))) {
    const text = c.readText(frozen)
    if (oracle.report !== undefined && text !== oracle.report) problems.push('expected.loss-report.txt does not agree with the oracle\'s report')
    if (reportBody(r.reportText) !== text) problems.push('the report differs from expected.loss-report.txt')
  }
  // A pair in two file orders gives one drawing.
  const pair = /^(.*)-([ab])$/.exec(id)
  if (pair !== null && r.ok) {
    const other = imported(c, s, `${pair[1]}-${pair[2] === 'a' ? 'b' : 'a'}`)
    if (!other.ok || keyed(other.simpledraw, true) !== keyed(r.simpledraw, true)) problems.push('its pair in the other file order gives another file')
    else if (reportBody(other.reportText) !== reportBody(r.reportText)) problems.push('its pair in the other file order gives another report')
  }
  if (problems.length > 0) fail(`${id}: ${problems.join('; ')}`)
  c.count(1)
}

// ---- Built inputs --------------------------------------------------------------------

const box = (doc: JsonObject): JsonObject => ({ openfloorplan: '0.0.1', ...doc })
const wall = (id: string, start: number[], end: number[], extra: JsonObject = {}): JsonObject => ({ id, start, end, leftWidth: 0.1, rightWidth: 0.1, ...extra })

// The text, item or point with this id, as written.
function element (r: ImportResult, id: string): JsonObject {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  const el = elementsOf(r.simpledraw).get(id)
  if (el === undefined) fail(`${id} is not in the file`)
  return el
}

// A position read back in the input's frame: the import's move taken off.
function inInput (r: ImportResult, el: JsonObject): [number, number] {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  return [(el.x as number) - r.notes.canvas.move[0], (el.y as number) - r.notes.canvas.move[1]]
}

const near = (a: readonly number[], b: readonly number[], tol = 0.00005): boolean => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol

const linesNamed = (r: ImportResult, key: string): string[] => (r.ok ? r.notes.lines.filter(l => l.key === key).map(l => l.id ?? '') : [])

// A small SimpleDraw plan, all its own: four walls in a loop, a door on one, a bed
// with a text attached by an offset, and a drawing origin set off from the corner.
function plan (): JsonObject {
  const p = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
  const w = (id: string, start: string, end: string): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3 })
  return {
    name: 'Arrange', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
    drawingOrigin: { anchor: 'top-left', offsetX: 1.5, offsetY: -0.5, yDirection: 'down' },
    data: {
      points: [p('p-ArCorner01', 0, 0), p('p-ArCorner02', 4, 0), p('p-ArCorner03', 4, 3), p('p-ArCorner04', 0, 3)],
      lines: [w('l-ArWallA001', 'p-ArCorner01', 'p-ArCorner02'), w('l-ArWallB001', 'p-ArCorner02', 'p-ArCorner03'), w('l-ArWallC001', 'p-ArCorner03', 'p-ArCorner04'), w('l-ArWallD001', 'p-ArCorner04', 'p-ArCorner01')],
      lineItems: [{ id: 'li-ArDoor0001', type: 'lineItem', itemType: 'door', line: 'l-ArWallA001', position: 1.3, width: 0.8, draft: false, itemAttributes: {} }],
      items: [{ id: 'i-ArBed00001', type: 'item', itemType: 'bed', x: 2.03334, y: 1.51117, angle: 0, draft: false, width: 1.4, length: 2, itemAttributes: {} }],
      texts: [{ id: 't-ArLabel001', type: 'text', x: 2.18339, y: 1.71117, draft: false, content: 'Bed', fontSize: 0.2, angle: 0, color: '#000000', attachment: { target: 'i-ArBed00001', kind: 'centerOffset', params: { x: 0.15005, y: 0.2 }, deps: ['i-ArBed00001'] } }]
    }
  }
}

// The staircases a built input gives, by SimpleDraw id, and the report lines on them.
function stairsOf (r: ImportResult): JsonObject[] {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  return (((r.simpledraw.data as JsonObject).items ?? []) as JsonObject[]).filter(i => i.itemType === 'staircase')
}

function rises (): Case[] {
  const levels: Json = [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3, height: 2.7 }]
  const flight12: Json = [{ type: 'flight', risers: 12, length: 2.75 }]
  return [
    {
      // A staircase starting on another's landing starts at that landing's height:
      // sA rises 1.5 m over its 6 risers to a landing at 1.5 m; sB starts there and
      // rises to f at 3 m, so by 1.5 m (M§11), not by 3 m less its own baseHeight.
      // Its one flight of 6 risers with no landing after it is a part of 5 treads, a
      // height of 1.5 × 5 / 6 = 1.25, on a base of 1.5. In either file order.
      id: 'arrange/stair-on-landing-rise',
      run (c) {
        const sA: JsonObject = { id: 'sA', from: 'g', start: [1, 1], direction: 0, width: 1, rise: 1.5, segments: [{ type: 'flight', risers: 6, length: 1.25 }, { type: 'landing', length: 1 }] }
        const sB: JsonObject = { id: 'sB', from: { stair: 'sA', segment: 1 }, to: 'f', baseHeight: 0.7, start: [1, 3.25], direction: 90, width: 1, segments: [{ type: 'flight', risers: 6, length: 1.5 }] }
        for (const order of [[sA, sB], [sB, sA]]) {
          const r = importOfp(box({ levels, walls: [wall('w1', [0, 0], [4, 0])], stairs: order }))
          const b = stairsOf(r).find(x => (x.itemAttributes as JsonObject).height !== 0 && (x.itemAttributes as JsonObject).base === 1.5)
          check(b !== undefined && jsonEqual(b.itemAttributes, { height: 1.25, treads: 5, base: 1.5 }), `${String(order[0].id)} first: ${show(stairsOf(r).map(x => x.itemAttributes))}`)
          c.count(1)
        }
      }
    },
    {
      // A `to` level at or below where the staircase starts is read as no `to`: its
      // stated `rise`, the `to` reported as ignored, else its level's height,
      // reported as no stated rise. A flight of 12 risers with no landing is a part
      // of 11 treads, 11 / 12 of the rise.
      id: 'arrange/stair-to-not-above',
      run (c) {
        const one = (s: JsonObject): ImportResult => importOfp(box({ levels, walls: [wall('w1', [0, 0], [4, 0])], stairs: [{ id: 's', start: [1, 1], direction: 0, width: 1, segments: flight12, ...s }] }))
        const height = (r: ImportResult): Json | undefined => (stairsOf(r)[0]?.itemAttributes as JsonObject | undefined)?.height
        const down = one({ from: 'f', to: 'g' })
        check(height(down) === 2.475 && show(linesNamed(down, 'stair-no-rise')) === show(['s']), `down to g: ${show(height(down))}, ${show(linesNamed(down, 'stair-no-rise'))}`)
        const level = one({ from: 'g', to: 'g' })
        check(height(level) === 2.2 && show(linesNamed(level, 'stair-no-rise')) === show(['s']), `to its own level: ${show(height(level))}, ${show(linesNamed(level, 'stair-no-rise'))}`)
        const based = one({ from: 'g', to: 'f', baseHeight: 3 })
        check(height(based) === 2.2 && show(linesNamed(based, 'stair-no-rise')) === show(['s']), `to f from a base of 3 m: ${show(height(based))}`)
        const stated = one({ from: 'f', to: 'g', rise: 1.2 })
        check(height(stated) === 1.1 && linesNamed(stated, 'stair-no-rise').length === 0, `down to g with a rise of 1.2: ${show(height(stated))}, ${show(linesNamed(stated, 'stair-no-rise'))}`)
        check(show(linesNamed(stated, 'stair-to-not-above-rise')) === show(['s']), `down to g with a rise of 1.2, the ignored to: ${show(linesNamed(stated, 'stair-to-not-above-rise'))}`)
        const statedLevel = one({ from: 'g', to: 'g', rise: 1.2 })
        check(height(statedLevel) === 1.1 && show(linesNamed(statedLevel, 'stair-to-not-above-rise')) === show(['s']), `to its own level with a rise of 1.2: ${show(height(statedLevel))}, ${show(linesNamed(statedLevel, 'stair-to-not-above-rise'))}`)
        for (const [what, r] of [['down to g', down], ['to its own level', level], ['from a base of 3 m', based]] as const) {
          check(linesNamed(r, 'stair-to-not-above-rise').length === 0, `${what} with no rise also says the to was ignored`)
        }
        const up = one({ from: 'g', to: 'f', rise: 1.2 })
        check(linesNamed(up, 'stair-to-not-above-rise').length === 0, `up to f with a rise of 1.2 says the to was ignored`)
        c.count(7)
      }
    },
    {
      // A rise worked out from levels is the shortest decimal (revision 33, item 2):
      // 2.71235 − 0 is 2.71235, not 2.7124. The 13 risers and the landing one going
      // after them are one part with the whole rise.
      id: 'arrange/stair-rise-from-levels-decimal',
      run (c) {
        const r = importOfp(box({
          levels: [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 2.71235 }],
          walls: [wall('w1', [0, 0], [4, 0])],
          stairs: [{ id: 's', from: 'g', to: 'f', start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 13, length: 3 }, { type: 'landing', length: 0.25 }] }]
        }))
        check(show(stairsOf(r).map(x => x.itemAttributes)) === show([{ height: 2.71235, treads: 13 }]), show(stairsOf(r).map(x => x.itemAttributes)))
        c.count(1)
      }
    },
    {
      // A staircase's name (M§3, `name` ↔ OFP `name`) goes to SimpleDraw as its first
      // part's and comes back to OFP's core, not to the extension.
      id: 'arrange/stair-name-round-trip',
      run (c) {
        const r = importOfp(box({ walls: [wall('w1', [0, -0.5], [4, -0.5])], stairs: [{ id: 's1', name: 'Main', start: [1, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }] }] }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const back = exporting(r.simpledraw, 'the imported staircase').ofp
        const st = ((back.stairs ?? []) as JsonObject[])[0]
        check(st !== undefined && st.name === 'Main' && !JSON.stringify(st.extensions ?? {}).includes('name'), `exported: ${show(st)}`)
        c.count(1)
      }
    },
    {
      // On a file with levels, a staircase's `baseHeight` is its start above its
      // level's floor (revision 33, item 5): kept, the part's base 0.5, and the rise
      // to f at 3 m is 2.5.
      id: 'arrange/stair-base-on-levels',
      run (c) {
        const r = importOfp(box({ levels, walls: [wall('w1', [0, 0], [4, 0])], stairs: [{ id: 's', from: 'g', to: 'f', baseHeight: 0.5, start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 10, length: 2.25 }, { type: 'landing', length: 0.25 }] }] }))
        check(show(stairsOf(r).map(x => x.itemAttributes)) === show([{ height: 2.5, treads: 10, base: 0.5 }]), show(stairsOf(r).map(x => x.itemAttributes)))
        c.count(1)
      }
    },
    {
      // A landing's height counts its staircase's `baseHeight` (M§11): sA starts 0.5 m
      // above g and rises to f at 3 m, so by 2.5 m over its 12 risers, and its landing
      // after the first 6 is at 0.5 + 2.5 × 6 / 12 = 1.75. sB starts there and rises
      // to f, by 1.25: its flight of 5 risers with no landing after it is a part of 4
      // treads, 1.25 × 4 / 5 = 1 high, on a base of 1.75. In either file order.
      id: 'arrange/stair-on-landing-host-base',
      run (c) {
        const sA: JsonObject = { id: 'sA', from: 'g', to: 'f', baseHeight: 0.5, start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 1 }, { type: 'flight', risers: 6, length: 1.5 }] }
        const sB: JsonObject = { id: 'sB', from: { stair: 'sA', segment: 1 }, to: 'f', start: [1.5, 3], direction: 90, width: 1, segments: [{ type: 'flight', risers: 5, length: 1.25 }] }
        for (const order of [[sA, sB], [sB, sA]]) {
          const r = importOfp(box({ levels, walls: [wall('w1', [0, 0], [4, 0])], stairs: order }))
          const b = stairsOf(r).filter(x => (x.itemAttributes as JsonObject).treads === 4)
          check(b.length === 1 && jsonEqual(b[0].itemAttributes, { height: 1, treads: 4, base: 1.75 }), `${String(order[0].id)} first: ${show(stairsOf(r).map(x => x.itemAttributes))}`)
          c.count(1)
        }
      }
    },
    {
      // A staircase starting above its floor with no `to` and no `rise` rises to the
      // level height from where it starts, its top at the floor above (M§11). g is
      // 3 m high. On a landing: sA rises 3 m over 12 risers, its landing at
      // 3 × 6 / 12 = 1.5; sB rises 3 − 1.5 = 1.5, its flight of 5 risers with no
      // landing after it a part of 4 treads, 1.5 × 4 / 5 = 1.2 high, on a base of 1.5.
      // From a `baseHeight` of 1: a rise of 2, the same flight 2 × 4 / 5 = 1.6 high. With no levels, from a
      // `baseHeight` of 0.4 under the 2.4 m default: a rise of 2, 1.6 high. From a
      // `baseHeight` of 3, at the level height, nothing is left: it rises by the
      // whole 3 m, 3 × 4 / 5 = 2.4 high. Each is reported with the rise it was given:
      // as given the level height where it rises by the whole of it (from 3 m), and
      // as given a rise up to it otherwise.
      id: 'arrange/stair-above-floor-no-rise',
      run (c) {
        const lv: Json = [{ id: 'g', elevation: 0, height: 3 }, { id: 'f', elevation: 3 }]
        const five: Json = [{ type: 'flight', risers: 5, length: 1.25 }]
        const sA: JsonObject = { id: 'sA', from: 'g', to: 'f', start: [1, 1], direction: 0, width: 1, segments: [{ type: 'flight', risers: 6, length: 1.5 }, { type: 'landing', length: 1 }, { type: 'flight', risers: 6, length: 1.5 }] }
        const sB: JsonObject = { id: 'sB', from: { stair: 'sA', segment: 1 }, start: [1.5, 3], direction: 90, width: 1, segments: five }
        for (const order of [[sA, sB], [sB, sA]]) {
          const r = importOfp(box({ levels: lv, walls: [wall('w1', [0, 0], [4, 0])], stairs: order }))
          const b = stairsOf(r).filter(x => (x.itemAttributes as JsonObject).treads === 4)
          check(b.length === 1 && jsonEqual(b[0].itemAttributes, { height: 1.2, treads: 4, base: 1.5 }) && linesNamed(r, 'stair-no-rise').length === 0 && show(linesNamed(r, 'stair-no-rise-part')) === show(['sB']),
            `on a landing, ${String(order[0].id)} first: ${show(stairsOf(r).map(x => x.itemAttributes))}, ${show(r.ok ? r.notes.lines : r.reason)}`)
          const changed = r.report.sections.find(s => s.title === 'Changed to fit SimpleDraw')?.lines.map(l => l.text) ?? []
          check(changed.includes('1 staircase with no stated rise, given a rise of 1.5 m, up to the level height') && !changed.some(l => l.includes('given the level height')),
            `on a landing, ${String(order[0].id)} first: the report's lines ${show(changed)}`)
          c.count(1)
        }
        const one = (doc: JsonObject): ImportResult => importOfp(box({ walls: [wall('w1', [0, 0], [4, 0])], ...doc }))
        const attrs = (r: ImportResult): Json => show(stairsOf(r).map(x => x.itemAttributes))
        const based = one({ levels: lv, stairs: [{ id: 's', from: 'g', baseHeight: 1, start: [1, 1], direction: 0, width: 1, segments: five }] })
        check(attrs(based) === show([{ height: 1.6, treads: 4, base: 1 }]) && show(linesNamed(based, 'stair-no-rise-part')) === show(['s']) && linesNamed(based, 'stair-no-rise').length === 0, `from a base of 1 m: ${attrs(based)}`)
        const bare = one({ stairs: [{ id: 's', baseHeight: 0.4, start: [1, 1], direction: 0, width: 1, segments: five }] })
        check(attrs(bare) === show([{ height: 1.6, treads: 4, base: 0.4 }]) && show(linesNamed(bare, 'stair-no-rise-part')) === show(['s']) && linesNamed(bare, 'stair-no-rise').length === 0, `no levels, from a base of 0.4 m: ${attrs(bare)}`)
        const top = one({ levels: lv, stairs: [{ id: 's', from: 'g', baseHeight: 3, start: [1, 1], direction: 0, width: 1, segments: five }] })
        check(attrs(top) === show([{ height: 2.4, treads: 4, base: 3 }]) && show(linesNamed(top, 'stair-no-rise')) === show(['s']) && linesNamed(top, 'stair-no-rise-part').length === 0, `from a base of 3 m: ${attrs(top)}`)
        c.count(3)
      }
    }
  ]
}

// The points a wall's line runs between, in the input's frame, by the wall's id as
// kept (each id here already has SimpleDraw's form).
function endsOf (r: ImportResult, id: string): [number, number][] {
  if (!r.ok) fail(`the import failed: ${r.reason}`)
  const line = element(r, id)
  return [line.start, line.end].map(p => inInput(r, element(r, p as string)))
}

function joins (): Case[] {
  const triangle: JsonObject[] = [
    { id: 'l-Triangle00', start: [4.2648, 0.248], end: [-2.0016, 3.1068], leftWidth: 0.2, rightWidth: 0.01, connections: [{ at: 'end', to: 'l-Triangle01', toEnd: 'start' }] },
    { id: 'l-Triangle01', start: [-2.1492, 3.1662], end: [-1.0489, -3.8229], leftWidth: 0.13, rightWidth: 0.09, connections: [{ at: 'end', to: 'l-Triangle02', toEnd: 'end' }] },
    { id: 'l-Triangle02', start: [4.1457, 0.3551], end: [-1.0106, -4.0276], leftWidth: 0.01, rightWidth: 0.15, connections: [{ at: 'start', to: 'l-Triangle00', toEnd: 'start' }] },
    { id: 'l-TriangleT0', start: [0.2927, 0.4339], end: [1.1898, 1.7637], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'l-Triangle00' }] },
    { id: 'l-TriangleT1', start: [0.5936, -0.6954], end: [1.2986, -1.5212], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'l-Triangle02' }] }
  ]
  // A chain of T's: h's end lands on k; w's end would land on h's face 0.1 m past
  // h's end as read, so it is not moved, whichever is read first.
  const chain: JsonObject[] = [
    wall('l-ChainK0001', [3.3, -2], [3.3, 2]),
    wall('l-ChainH0001', [0, 0], [3, 0], { connections: [{ at: 'end', to: 'l-ChainK0001' }] }),
    wall('l-ChainW0001', [3.1, 1], [3.1, 0.3], { connections: [{ at: 'end', to: 'l-ChainH0001' }] })
  ]
  return [
    {
      // Two wall ends that meet with no connection naming either are joined as a
      // stated corner is: one shared point, twists removed, and one line that counts the
      // corners and lists the later wall of each, each wall once. b meets a at (4, 0).
      // A case that is not joined has no such line; where the points are checked too, it
      // keeps one for each wall.
      id: 'arrange/unstated-corners',
      run (c) {
        const KEY = 'corner-unstated'
        const meets = (r: ImportResult, a: string, ae: 'start' | 'end', b: string, be: 'start' | 'end'): boolean => element(r, a)[ae] === element(r, b)[be]
        const counted = (r: ImportResult): number => (r.ok ? r.notes.lines.filter(l => l.key === KEY).reduce((n, l) => n + (l.count ?? 1), 0) : -1)
        const A = 'l-UnstatedA0'
        const B = 'l-UnstatedB0'
        const C = 'l-UnstatedC0'
        const D = 'l-UnstatedD0'
        const a = wall(A, [0, 0], [4, 0])
        const b = wall(B, [4, 0], [4, 3])
        const joined = (what: string, r: ImportResult, ids: string[], corners = ids.length): void => {
          check(show(linesNamed(r, KEY)) === show(ids) && counted(r) === corners, `${what}: lines ${show(r.ok ? r.notes.lines : r.reason)}`)
          c.count(1)
        }
        const one = importOfp(box({ walls: [a, b] }))
        joined('head to tail', one, [B])
        check(meets(one, A, 'end', B, 'start'), 'head to tail: two points')
        check(one.reportText.includes('\n  1 wall corner joined, where two wall ends meet and the file states no connection\n      l-UnstatedB0\n'), one.reportText)

        // Head to head: b is flipped, and nothing says it is drawn with a notch.
        const twist = importOfp(box({ walls: [a, wall(B, [4, 3], [4, 0], { leftWidth: 0.2 })] }))
        joined('head to head', twist, [B])
        check(meets(twist, A, 'end', B, 'start') && element(twist, B).outsideWidth === 0.1 && element(twist, B).insideWidth === 0.2, `head to head: b is ${show(element(twist, B))}`)
        check(linesNamed(twist, 'twist-kept').length === 0, 'head to head: a notch is reported')

        // A closed loop of four: four corners, on three walls.
        const loop = importOfp(box({ walls: [a, b, wall(C, [4, 3], [0, 3]), wall(D, [0, 3], [0, 0])] }))
        joined('a loop', loop, [B, C, D], 4)
        check(loop.reportText.includes('\n  4 wall corners joined, where two wall ends meet and the file states no connection\n      l-UnstatedB0\n      l-UnstatedC0\n      l-UnstatedD0\n'), loop.reportText)

        // Within 1e-6 m, and not beyond. Beyond, nothing moves, but the two ends are still
        // each other's first end within 0.01 m, which SimpleDraw mitres as a corner: listed.
        // So is every case below where two wall ends at one place are left apart and nothing
        // else is nearer either: SimpleDraw joins them whatever OFP's rules leave free.
        joined('0.9e-6 m apart', importOfp(box({ walls: [a, wall(B, [4.0000009, 0], [4, 3])] })), [B])
        const off = importOfp(box({ walls: [a, wall(B, [4.000002, 0], [4, 3])] }))
        joined('2e-6 m apart', off, [B])
        check(!meets(off, A, 'end', B, 'start'), '2e-6 m apart: one point')

        // Three ends at one place, one pair of them stated or none.
        // Three each within 1e-6 m of the next, but not all of each other, are three too.
        const third = wall(C, [4, 0], [7, -2])
        joined('three in a row', importOfp(box({ walls: [a, wall(B, [4.0000008, 0], [4, 3]), wall(C, [4.0000016, 0], [7, -2])] })), [B])
        for (const [what, walls, listed] of [['three ends', [a, b, third], [B]], ['three ends, two stated', [a, { ...b, connections: [{ at: 'start', to: A, toEnd: 'end' }] }, third], []]] as [string, JsonObject[], string[]][]) {
          const r = importOfp(box({ walls }))
          joined(what, r, listed)
          check(!meets(r, A, 'end', C, 'start') && !meets(r, B, 'start', C, 'start'), `${what}: c shares a point`)
        }

        // Collinear walls, end to end.
        const flush = importOfp(box({ walls: [a, wall(B, [4, 0], [8, 0])] }))
        joined('collinear', flush, [])
        check(!meets(flush, A, 'end', B, 'start'), 'collinear: one point')

        // Both ends lie on a third wall's line, which SimpleDraw would join each to as a T;
        // one end, where the third wall is parallel to the other. Each end is the other's
        // first within 0.01 m, which comes first: a corner.
        for (const [what, second, host] of [
          ['two Ts', wall(B, [4, 0], [6, 2]), wall(C, [4, -3], [4, 3])],
          ['one T, of b', wall(B, [4, 0], [4, 3]), wall(C, [2, 0.05], [6, 0.05])],
          ['one T, of a', wall(B, [4, 0], [4, 3]), wall(C, [4.05, -2], [4.05, 2])]
        ] as [string, JsonObject, JsonObject][]) {
          const r = importOfp(box({ walls: [a, second, host] }))
          joined(what, r, [B])
          check(!meets(r, A, 'end', B, 'start'), `${what}: one point`)
        }
        // The third wall 0.2 m away is no T: its side there is 0.1 m, the tolerance 0.01.
        joined('a wall near by', importOfp(box({ walls: [a, b, wall(C, [4.2, -3], [4.2, 3])] })), [B])

        // Either end already connected: a T, a corner elsewhere, or a separator. Not joined;
        // where both ends stay at the place, SimpleDraw mitres them as a corner all the same.
        const far = wall(C, [4.3, 0.3], [8, 3])
        for (const [what, doc, listed] of [
          ['a T stated', { walls: [a, { ...b, connections: [{ at: 'start', to: C }] }, wall(C, [4.1, -3], [4.1, 3])] }, [B]],
          ['a T stated on the first wall', { walls: [{ ...a, connections: [{ at: 'end', to: C }] }, b, wall(C, [4.3, -3], [4.3, 3])] }, []],
          ['a corner stated by another wall', { walls: [a, b, { ...far, connections: [{ at: 'start', to: B, toEnd: 'start' }] }] }, []],
          ['a separator', { walls: [a, b], separators: [{ id: 's1', start: [4, 0], end: [6, -2], connections: [{ at: 'start', to: B, toEnd: 'start' }] }] }, [B]]
        ] as [string, JsonObject, string[]][]) joined(what, importOfp(box(doc)), listed)
        // The other end of either being connected changes nothing.
        joined('the far end connected', importOfp(box({ walls: [a, b, wall(C, [4, 3], [0, 3], { connections: [{ at: 'start', to: B, toEnd: 'end' }] })] })), [B])
        // A connection to a wall the file does not have is dropped first.
        joined('a missing wall named', importOfp(box({ walls: [a, { ...b, connections: [{ at: 'start', to: 'gone', toEnd: 'end' }] }] })), [B])

        // A separator at the same place is no wall end, and keeps a point of its own.
        const sep = importOfp(box({ walls: [a, b], separators: [{ id: 'l-UnstatedS0', start: [4, 0], end: [6, -2] }] }))
        joined('a separator there', sep, [B])
        check(meets(sep, A, 'end', B, 'start') && !meets(sep, A, 'end', 'l-UnstatedS0', 'start'), 'a separator shares the corner\'s point')

        // Levels: the same place on another level is another place. A wall that names
        // no level is on the first.
        const levels: Json = [{ id: 'g', elevation: 0 }, { id: 'f', elevation: 3 }]
        joined('two levels', importOfp(box({ levels, walls: [{ ...a, level: 'g' }, { ...b, level: 'f' }] })), [])
        joined('two levels, a pair on each', importOfp(box({ levels, walls: [a, { ...b, level: 'g' }, wall(C, [0, 0], [4, 0], { level: 'f' }), wall(D, [4, 0], [4, 3], { level: 'f' })] })), [B, D])

        joined('a third wall on another level', importOfp(box({ levels, walls: [a, b, wall(C, [2, 0.05], [6, 0.05], { level: 'f' })] })), [B])

        // The input is not changed.
        const given = box({ walls: [clone(a), clone(b)] })
        const before = show(given)
        importOfp(given)
        check(show(given) === before, 'the input was changed')
      }
    },
    {
      // A wall id used twice: references name the first wall with it, but a corner the
      // file does not state is between the two walls that meet, whichever they are.
      // The second `a` keeps its id in the report, and what refers to `a` stays with
      // the first when the second is flipped or its end is moved.
      id: 'arrange/repeated-wall-id',
      run (c) {
        const lineEnds = (r: ImportResult): string[] => {
          if (!r.ok) fail(`the import failed: ${r.reason}`)
          return ((r.simpledraw.data as JsonObject).lines as JsonObject[]).map(l => show([l.start, l.end].map(p => inInput(r, element(r, p as string)).map(v => Math.round(v * 1e4) / 1e4 + 0)))).sort()
        }
        const points = (r: ImportResult): number => (r.ok ? ((r.simpledraw.data as JsonObject).points as Json[]).length : -1)
        const keys = (r: ImportResult): string => show(r.ok ? r.notes.lines.map(l => [l.key, l.id, l.count ?? 1]) : r.reason)
        const cases: [string, JsonObject[], string[], number, [string, string, number][]][] = [
          // b meets the second a, which lies 0.4 m from the first.
          ['near the first', [wall('a', [0, 0], [4, 0]), wall('a', [0, 0.4], [4, 0.4]), wall('b', [4, 0.4], [4, 3])],
            ['[[0,0],[4,0]]', '[[0,0.4],[4,0.4]]', '[[4,0.4],[4,3]]'], 5, [['corner-unstated', 'b', 1]]],
          // Head to head with the second a, far from the first: b is flipped.
          ['far from the first', [wall('a', [0, 0], [4, 0]), wall('a', [0, 9], [4, 9]), wall('b', [4, 12], [4, 9])],
            ['[[0,0],[4,0]]', '[[0,9],[4,9]]', '[[4,9],[4,12]]'], 5, [['corner-unstated', 'b', 1]]],
          // A third wall already has the id the second a might be given.
          ['a_2 used', [wall('a', [0, 0], [4, 0]), wall('a_2', [0, 6], [4, 6]), wall('a', [0, 9], [4, 9]), wall('b', [4, 9], [4, 12])],
            ['[[0,0],[4,0]]', '[[0,6],[4,6]]', '[[0,9],[4,9]]', '[[4,9],[4,12]]'], 7, [['corner-unstated', 'b', 1]]],
          ['a chain', [wall('a', [0, 0], [4, 0]), wall('a', [4, 0], [4, 3]), wall('b', [4, 3], [0, 3])],
            ['[[0,0],[4,0]]', '[[4,0],[4,3]]', '[[4,3],[0,3]]'], 4, [['corner-unstated', 'a', 1], ['corner-unstated', 'b', 1]]],
          // The first a's end is connected; the second's is not.
          ['the first connected', [wall('a', [0, 0], [4, 0], { connections: [{ at: 'end', to: 'c', toEnd: 'start' }] }), wall('c', [4, 0], [4, -3]), wall('a', [0, 9], [4, 9]), wall('b', [4, 9], [4, 12])],
            ['[[0,0],[4,0]]', '[[0,9],[4,9]]', '[[4,0],[4,-3]]', '[[4,9],[4,12]]'], 6, [['corner-unstated', 'b', 1]]]
        ]
        for (const [what, walls, ends, count, lines] of cases) {
          const r = importOfp(box({ walls }))
          check(show(lineEnds(r)) === show([...ends].sort()), `${what}: lines ${show(lineEnds(r))}`)
          check(points(r) === count, `${what}: ${points(r)} points`)
          check(keys(r) === show(lines), `${what}: ${keys(r)}`)
          c.count(1)
        }
        // OFP draws walls in the order of their ids: the second a is an a there, before
        // a1.
        const crossed = importOfp(box({ walls: [wall('a', [0, 0], [4, 0]), wall('a1', [0, 6], [4, 6]), wall('a', [0, 9], [4, 9], { leftWidth: 0.2 }), wall('Z', [2, 8], [2, 10], { style: { stroke: '#ff0000' } })] }))
        if (!crossed.ok) fail(`the import failed: ${crossed.reason}`)
        const heights = ((crossed.simpledraw.data as JsonObject).lines as JsonObject[]).map(l => Math.round(inInput(crossed, element(crossed, l.start as string))[1]))
        check(show(heights) === show([8, 0, 9, 6]), `drawing order: walls at y ${show(heights)}`)
        c.count(1)
        // The second a is flipped (Z, first by id, keeps its direction), then moved
        // 0.2 m to a corner it states: the door and the dimension on the first stay.
        const door: JsonObject = { id: 'o', wall: 'a', kind: 'door', position: 1, width: 0.8, height: 2, swingSide: 'left' }
        const plan = (second: JsonObject): JsonObject => box({ walls: [wall('Z', [8, 9], [4, 9]), wall('a', [0, 0], [4, 0]), second], openings: [door], dimensions: [{ id: 'd', of: { element: 'a', edge: 'left' }, offset: 0.5 }] })
        const drawn = (r: ImportResult): string => {
          if (!r.ok) fail(`the import failed: ${r.reason}`)
          const li = ((r.simpledraw.data as JsonObject).lineItems as JsonObject[])[0]
          const line = element(r, li.line as string)
          const tracks = Object.fromEntries(Object.entries(line).filter(([k]) => /primary|secondary|tertiary/i.test(k)))
          return show([inInput(r, element(r, li.anchorPoint as string)).map(v => Math.round(v * 1e4) / 1e4 + 0), li.position, (li.itemAttributes as JsonObject).opening, tracks])
        }
        const still = drawn(importOfp(plan(wall('a', [0, 20], [4, 20]))))
        check(still.startsWith('[[0,0],1,"outward",'), `the first wall's door and dimension: ${still}`)
        for (const [what, second] of [
          ['flipped', wall('a', [4, 12], [4, 9])],
          ['flipped by a stated corner', wall('a', [4, 12], [4, 9], { connections: [{ at: 'end', to: 'Z', toEnd: 'end' }] })],
          ['moved', wall('a', [4, 9.2], [4, 12], { connections: [{ at: 'start', to: 'Z', toEnd: 'end' }] })]
        ] as [string, JsonObject][]) {
          const r = importOfp(plan(second))
          check(drawn(r) === still, `the second a ${what}: the first wall's are ${drawn(r)}, were ${still}`)
          c.count(1)
        }
      }
    },
    {
      // A wall 1e16 m out, where neighbouring whole numbers are no longer numbers of
      // their own: the import ends, joins what meets there and here, and says what lies
      // beyond the canvas. With no connection stated, and with one.
      id: 'arrange/far-coordinates',
      run (c) {
        const F = 1e16
        const a = wall('l-FarOutA001', [0, 0], [4, 0])
        for (const [what, connections] of [['none stated', undefined], ['one stated', [{ at: 'start', to: 'l-FarOutA001', toEnd: 'end' }]]] as [string, Json | undefined][]) {
          const r = importOfp(box({ walls: [
            a, wall('l-FarOutB001', [4, 0], [4, 3], connections === undefined ? {} : { connections }),
            wall('l-FarOutC001', [F, 0], [F, 3]), wall('l-FarOutD001', [F, 3], [F + 8, 3]), wall('l-FarOutE001', [-F, 5], [F, 5])
          ] }))
          check(show(linesNamed(r, 'corner-unstated')) === show(connections === undefined ? ['l-FarOutB001', 'l-FarOutD001'] : ['l-FarOutD001']), `${what}: ${show(r.ok ? r.notes.lines : r.reason)}`)
          check(element(r, 'l-FarOutA001').end === element(r, 'l-FarOutB001').start && element(r, 'l-FarOutC001').end === element(r, 'l-FarOutD001').start, `${what}: the corners are not one point each`)
          check(new Set(linesNamed(r, 'beyond-canvas')).has('l-FarOutC001') && r.reportText.includes("Canvas reduced to SimpleDraw's largest"), `${what}: ${r.reportText}`)
          c.count(1)
        }
      }
    },
    {
      // Two walls 0.2 m thick meeting at 5° with no connection: SimpleDraw's mitre there
      // is longer than its limit, so both ends stay square, as the file draws them.
      // They share a point, and no line says a corner was joined, on import or after
      // an export and an import with the extensions left out.
      id: 'arrange/unstated-corner-square',
      run (c) {
        const second = (degrees: number): JsonObject => wall('l-SquareB001', [0, 0], [-4 * Math.cos(degrees * Math.PI / 180), 4 * Math.sin(degrees * Math.PI / 180)].map(v => Number(v.toFixed(4))))
        const meeting = (degrees: number): ImportResult => importOfp(box({ walls: [wall('l-SquareA001', [-4, 0], [0, 0]), second(degrees)] }))
        const r = meeting(5)
        check(element(r, 'l-SquareA001').end === element(r, 'l-SquareB001').start, '5°: two points')
        check(r.ok && r.notes.lines.length === 0, `5°: ${show(r.ok ? r.notes.lines : r.reason)}`)
        const out = exporting((r as { simpledraw: JsonObject }).simpledraw, '5°').ofp
        for (const w of out.walls as JsonObject[]) { check(w.connections === undefined, `5°: ${show(w)}`); delete w.extensions }
        const again = importOfp(out)
        check(linesNamed(again, 'corner-unstated').length === 0, `5°, again: ${show(again.ok ? again.notes.lines : again.reason)}`)
        check(show(linesNamed(meeting(45), 'corner-unstated')) === show(['l-SquareB001']), '45°: no line')
        c.count(2)
      }
    },
    {
      // Two walls sharing a point at 5°, where SimpleDraw cuts both ends square: the
      // export states no connection. Read back, both residues apply, so the pair is
      // as SimpleDraw stored it, with no line; where another tool has since widened
      // one of the walls, the pair is joined like any other, on the point the other
      // wall's residue names; its ends are still cut square, so no line says so.
      id: 'arrange/unstated-corner-of-simpledraw',
      run (c) {
        const p = (id: string, x: number, y: number): JsonObject => ({ id, type: 'point', x, y, draft: false })
        const w = (id: string, start: string, end: string): JsonObject => ({ id, type: 'line', start, end, draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3 })
        const original: JsonObject = {
          name: 'Sharp', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', formatVersion: 4,
          data: { points: [p('p-SharpTop01', -4, 0), p('p-SharpMid01', 0, 0), p('p-SharpEnd01', -4, 0.35)], lines: [w('l-SharpWall1', 'p-SharpTop01', 'p-SharpMid01'), w('l-SharpWall2', 'p-SharpMid01', 'p-SharpEnd01')] }
        }
        const out = exporting(original, 'the sharp corner')
        check(((out.ofp.walls ?? []) as JsonObject[]).every(x => x.connections === undefined), `a connection is written: ${show(out.ofp.walls)}`)
        const back = importOfp(out.bytes)
        check(back.ok && jsonEqual(back.simpledraw, original) && back.notes.lines.length === 0, `read back: ${show(back.ok ? back.notes.lines : back.reason)}`)
        const doc = clone(out.ofp)
        ;(doc.walls as JsonObject[])[1].leftWidth = 0.4
        const edited = importOfp(doc)
        check(linesNamed(edited, 'corner-unstated').length === 0, `edited: ${show(edited.ok ? edited.notes.lines : edited.reason)}`)
        check(element(edited, 'l-SharpWall1').end === 'p-SharpMid01' && element(edited, 'l-SharpWall2').start === 'p-SharpMid01', `edited: ${show(element(edited, 'l-SharpWall2'))}`)
        // Two walls SimpleDraw keeps on separate points at one place, each with a residue
        // that applies and no connection: both points come back, and no line.
        const kept = (id: string, start: number[], end: number[], ids: string[]): JsonObject => {
          const core = wall(id, start, end)
          return { ...core, extensions: { simpledraw: { fp: fingerprint('wall', core), ids } } }
        }
        const pair = importOfp(box({ walls: [kept('l-SharpKeep1', [-4, 0], [0, 0], ['p-SharpKeepA', 'p-SharpKeepB']), kept('l-SharpKeep2', [0, 0], [0, 4], ['p-SharpKeepC', 'p-SharpKeepD'])] }))
        check(pair.ok && pair.notes.lines.length === 0, `separate points: ${show(pair.ok ? pair.notes.lines : pair.reason)}`)
        check(element(pair, 'l-SharpKeep1').end === 'p-SharpKeepB' && element(pair, 'l-SharpKeep2').start === 'p-SharpKeepC', `separate points: ${show([element(pair, 'l-SharpKeep1'), element(pair, 'l-SharpKeep2')])}`)
        c.count(3)
      }
    },
    {
      // A corner join that would turn a short wall end for end, or shrink it to
      // nothing, is not made (M§5.3): the wall is listed as too short to join, and
      // nothing else names the corner. a runs (0, 0) to (0.3, 0); its end would move
      // to b's line at x −0.1 (reversed) or x 0 (nothing left). And from the other
      // side: b (3.2, −0.4) to (3.2, −0.1) would be reversed by a's line at y 0, its
      // door at 0.05 from the start staying where it is.
      id: 'arrange/corner-too-short',
      run (c) {
        const short = (bx: number): ImportResult => importOfp(box({ walls: [wall('l-ShortA0001', [0, 0], [0.3, 0], { connections: [{ at: 'end', to: 'l-ShortB0001', toEnd: 'start' }] }), wall('l-ShortB0001', [bx, 0.3], [bx, 3])] }))
        for (const [what, r] of [['reversed', short(-0.1)], ['shrunk to nothing', short(0)]] as const) {
          check(show(linesNamed(r, 'corner-too-short')) === show(['l-ShortA0001']) && linesNamed(r, 'corner-joined').length === 0 && linesNamed(r, 'corner-too-far').length === 0 && r.ok && r.notes.notConverted.length === 0,
            `${what}: lines ${show(r.ok ? r.notes.lines : r.reason)}`)
          check(near(endsOf(r, 'l-ShortA0001')[1], [0.3, 0]), `${what}: a ends at ${show(endsOf(r, 'l-ShortA0001'))}`)
          c.count(1)
        }
        const r = importOfp(box({
          walls: [wall('l-LongA00001', [0, 0], [3, 0], { connections: [{ at: 'end', to: 'l-ShortB0001', toEnd: 'start' }] }), wall('l-ShortB0001', [3.2, -0.4], [3.2, -0.1], { leftWidth: 0, rightWidth: 0.3 })],
          openings: [{ id: 'li-ShortDoor1', wall: 'l-ShortB0001', kind: 'door', position: 0.05, width: 0.1, height: 2 }]
        }))
        const door = ((r.ok ? (r.simpledraw.data as JsonObject).lineItems : []) as JsonObject[])[0]
        check(show(linesNamed(r, 'corner-too-short')) === show(['l-ShortB0001']) && near(endsOf(r, 'l-ShortB0001')[0], [3.2, -0.4]) && door !== undefined && door.position === 0.05 && r.ok && r.notes.notConverted.length === 0,
          `from b's side: lines ${show(r.ok ? r.notes.lines : r.reason)}, door ${show(door)}`)
        c.count(1)
        // Each end alone would stay beyond the other, but a's start would move to
        // x 0.4 and its end to x 0.2 together: reversed, so neither corner is made.
        const both = importOfp(box({ walls: [
          wall('l-ShortA0001', [0, 0], [0.6, 0], { connections: [{ at: 'start', to: 'l-LeftL00001', toEnd: 'end' }, { at: 'end', to: 'l-RightR0001', toEnd: 'start' }] }),
          wall('l-LeftL00001', [0.4, 2], [0.4, 0.2]), wall('l-RightR0001', [0.2, 0.2], [0.2, 2])
        ] }))
        check(show(linesNamed(both, 'corner-too-short')) === show(['l-ShortA0001']) && linesNamed(both, 'corner-joined').length === 0 && linesNamed(both, 'corner-too-far').length === 0 &&
          near(endsOf(both, 'l-ShortA0001')[0], [0, 0]) && near(endsOf(both, 'l-ShortA0001')[1], [0.6, 0]), `both ends: lines ${show(both.ok ? both.notes.lines : both.reason)}`)
        c.count(1)
      }
    },
    {
      // The same at a T: t's start, 0.4 m off h's face, would move past t's end at
      // (2, 0.2) onto h's face at y 0.1. Not moved; listed as too short, not as a T
      // SimpleDraw draws unjoined.
      id: 'arrange/t-too-short',
      run (c) {
        const r = importOfp(box({ walls: [wall('l-HostH00001', [0, 0], [4, 0]), wall('l-StubT00001', [2, 0.5], [2, 0.2], { connections: [{ at: 'start', to: 'l-HostH00001' }] })] }))
        check(show(linesNamed(r, 't-too-short')) === show(['l-StubT00001']) && linesNamed(r, 't-end-moved').length === 0 && linesNamed(r, 't-unjoined').length === 0 && near(endsOf(r, 'l-StubT00001')[0], [2, 0.5]),
          `lines ${show(r.ok ? r.notes.lines : r.reason)}, t ${show(endsOf(r, 'l-StubT00001'))}`)
        c.count(1)
      }
    },
    {
      // An end moves for at most one T (M§5.3), the first its wall states: t's end,
      // with T's to h1 at y 0 and to h2 at y −0.2, moves onto h1's near face at
      // y 0.05, not through h1 to h2's at y −0.15.
      id: 'arrange/t-one-per-end',
      run (c) {
        const r = importOfp(box({ walls: [
          wall('l-TwoHostH01', [0, 0], [4, 0], { leftWidth: 0.05, rightWidth: 0.05 }),
          wall('l-TwoHostH02', [0, -0.2], [4, -0.2], { leftWidth: 0.05, rightWidth: 0.05 }),
          wall('l-TwoTStub01', [2, 2], [2, 0.3], { leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'l-TwoHostH01' }, { at: 'end', to: 'l-TwoHostH02' }] })
        ] }))
        check(near(endsOf(r, 'l-TwoTStub01')[1], [2, 0.05]) && show(linesNamed(r, 't-end-moved')) === show(['l-TwoTStub01']),
          `t ${show(endsOf(r, 'l-TwoTStub01'))}, lines ${show(r.ok ? r.notes.lines : r.reason)}`)
        c.count(1)
      }
    },
    {
      // Two T's that each keep a wall's direction alone, but together turn it end for
      // end, are not made (M§5.3): b's start would move onto h1 at x 0.2 and its end
      // onto h2 at x 0.1. b is listed as too short and keeps both ends.
      id: 'arrange/t-both-ends-too-short',
      run (c) {
        const r = importOfp(box({ walls: [
          wall('l-BothHost01', [0.2, -1], [0.2, 1], { leftWidth: 0, rightWidth: 0 }),
          wall('l-BothHost02', [0.1, -1], [0.1, 1], { leftWidth: 0, rightWidth: 0 }),
          wall('l-BothStub01', [0, 0], [0.3, 0], { connections: [{ at: 'start', to: 'l-BothHost01' }, { at: 'end', to: 'l-BothHost02' }] })
        ] }))
        const ends = endsOf(r, 'l-BothStub01')
        check(near(ends[0], [0, 0]) && near(ends[1], [0.3, 0]) && show(linesNamed(r, 't-too-short')) === show(['l-BothStub01']) && linesNamed(r, 't-end-moved').length === 0,
          `b ${show(ends)}, lines ${show(r.ok ? r.notes.lines : r.reason)}`)
        c.count(1)
      }
    },
    {
      // A T end moves only if it lands on the host's segment (M§5.3): t's start would
      // land on h's face at x 2.3, 0.3 m past h's end at x 2. It stays, and the T is
      // listed as drawn unjoined.
      id: 'arrange/t-past-host-end',
      run (c) {
        const r = importOfp(box({ walls: [wall('l-HostH00001', [0, 0], [2, 0]), wall('l-StubT00001', [2.3, 0.4], [2.3, 1.5], { connections: [{ at: 'start', to: 'l-HostH00001' }] })] }))
        check(linesNamed(r, 't-end-moved').length === 0 && show(linesNamed(r, 't-unjoined')) === show(['l-StubT00001']) && near(endsOf(r, 'l-StubT00001')[0], [2.3, 0.4]),
          `lines ${show(r.ok ? r.notes.lines : r.reason)}, t ${show(endsOf(r, 'l-StubT00001'))}`)
        c.count(1)
      }
    },
    {
      // An opening centred in the part of a wall a join trims off stays in the file
      // at its place on the plan, past the wall's new end, and is listed as an
      // opening past an end of its wall (M§5.3, M§7.1). Corner: a's end moves from
      // x 4 to b's line at x 3.8, so the window 0.1 m from a's end is left 0.1 m
      // beyond it. T: t's end moves from y −0.3 to h's near face at y 0.1, so the
      // window 0.2 m from t's end is left 0.2 m beyond it.
      id: 'arrange/opening-in-trimmed-part',
      run (c) {
        const cases: [string, JsonObject, string, number][] = [
          ['corner', box({
            walls: [wall('l-TrimA00001', [0, 0], [4, 0], { connections: [{ at: 'end', to: 'l-TrimB00001', toEnd: 'start' }] }), wall('l-TrimB00001', [3.8, 0], [3.8, 3])],
            openings: [{ id: 'li-TrimWin001', wall: 'l-TrimA00001', kind: 'window', anchor: 'end', position: 0.1, width: 0.5 }]
          }), 'l-TrimA00001', -0.1],
          ['T', box({
            walls: [wall('l-TrimH00001', [0, 0], [4, 0]), wall('l-TrimT00001', [2, 2], [2, -0.3], { connections: [{ at: 'end', to: 'l-TrimH00001' }] })],
            openings: [{ id: 'li-TrimWin001', wall: 'l-TrimT00001', kind: 'window', anchor: 'end', position: 0.2, width: 0.5 }]
          }), 'l-TrimT00001', -0.2]
        ]
        for (const [what, doc, host, position] of cases) {
          const r = importOfp(doc)
          if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
          const win = ((r.simpledraw.data as JsonObject).lineItems as JsonObject[] | undefined)?.find(o => o.id === 'li-TrimWin001')
          check(win !== undefined && win.line === host && win.position === position && win.anchorPoint === element(r, host).end,
            `${what}: the window is written as ${show(win)}`)
          check(show(linesNamed(r, 'opening-overhang')) === show(['li-TrimWin001']) && r.notes.notConverted.length === 0,
            `${what}: overhang ${show(linesNamed(r, 'opening-overhang'))}, not converted ${show(r.notes.notConverted)}`)
          check(r.report.sections.find(s => s.title === 'Lost')?.lines.some(l => l.text === '1 opening past an end of its wall, which SimpleDraw does not draw') === true,
            `${what}: Lost holds ${show(r.report.sections.find(s => s.title === 'Lost')?.lines.map(l => l.text))}`)
          c.count(1)
        }
      }
    },
    {
      // Corners and T's give one file and one report whichever wall is read first
      // (M§5.3). The triangle's three imprecise corners and two T's, read in two
      // orders, once differed by 0.0001 m at a point. In the chain, h's end moves onto
      // k's face at x 3.2 and w's end stays where it is, in both orders.
      id: 'arrange/joins-order-independent',
      run (c) {
        const same = (what: string, walls: JsonObject[], order: string[]): [ImportResult, ImportResult] => {
          const a = importOfp(box({ walls }))
          const b = importOfp(box({ walls: order.map(id => walls.find(w => w.id === id)!) }))
          if (!a.ok || !b.ok) fail(`${what}: the import failed`)
          check(keyed(a.simpledraw, true) === keyed(b.simpledraw, true), `${what}: the two orders give two files`)
          // The ids under a line are listed in file order, so the lines are compared as sets.
          const lines = (r: ImportResult): string => reportBody(r.reportText).split('\n').sort().join('\n')
          check(lines(a) === lines(b), `${what}: the two orders give two reports`)
          return [a, b]
        }
        same('the triangle', triangle, ['l-TriangleT1', 'l-TriangleT0', 'l-Triangle02', 'l-Triangle00', 'l-Triangle01'])
        c.count(1)
        for (const r of same('the chain', chain, ['l-ChainK0001', 'l-ChainW0001', 'l-ChainH0001'])) {
          check(near(endsOf(r, 'l-ChainH0001')[1], [3.2, 0]) && near(endsOf(r, 'l-ChainW0001')[1], [3.1, 0.3]), `the chain: h ${show(endsOf(r, 'l-ChainH0001'))}, w ${show(endsOf(r, 'l-ChainW0001'))}`)
        }
        c.count(1)
      }
    },
    {
      // A twist removed by flipping a wall rewrites what refers to its ends and
      // sides (M§5.3 "What a flip rewrites"): b, tail to tail with a, is flipped. The
      // same plan written with b already the other way, its dimension's edge, its
      // offset and its item's anchor and face rewritten by hand, gives the same file.
      id: 'arrange/flip-rewrites',
      run (c) {
        const a = wall('l-FlipA00001', [0, 0], [4, 0], { connections: [{ at: 'end', to: 'l-FlipB00001', toEnd: 'end' }] })
        const twisted = importOfp(box({
          walls: [a, wall('l-FlipB00001', [4, 3], [4, 0], { leftWidth: 0, rightWidth: 0.3 })],
          dimensions: [{ id: 'd-FlipDim001', of: { element: 'l-FlipB00001', edge: 'left' }, offset: 0.5 }],
          items: [{ id: 'i-FlipBasin1', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'l-FlipB00001', position: 1, face: 'left' } }]
        }))
        const straight = importOfp(box({
          walls: [{ ...a, connections: [{ at: 'end', to: 'l-FlipB00001', toEnd: 'start' }] }, wall('l-FlipB00001', [4, 0], [4, 3], { leftWidth: 0.3, rightWidth: 0 })],
          dimensions: [{ id: 'd-FlipDim001', of: { element: 'l-FlipB00001', edge: 'right' }, offset: -0.5 }],
          items: [{ id: 'i-FlipBasin1', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'l-FlipB00001', anchor: 'end', position: 1, face: 'right' } }]
        }))
        if (!twisted.ok || !straight.ok) fail('an import failed')
        check(keyed(twisted.simpledraw) === keyed(straight.simpledraw), `flipped: ${canonicalJson(twisted.simpledraw.data as Json)}; written: ${canonicalJson(straight.simpledraw.data as Json)}`)
        c.count(1)
      }
    },
    {
      // A hosted item anchored at an end a corner moves keeps its place on the plan
      // (M§5.3 "What moves with an end"): b's start moves 0.3 m out to a's line at
      // y 0, so the basin's position from it grows from 1 to 1.3, its centre staying
      // at y 1.3, x 4 − (0.1 + 0.4 / 2) on b's left face.
      id: 'arrange/hosted-item-moved-end',
      run (c) {
        const r = importOfp(box({
          walls: [wall('l-EndA000001', [0, 0], [4, 0]), wall('l-EndB000001', [4, 0.3], [4, 3], { connections: [{ at: 'start', to: 'l-EndA000001', toEnd: 'end' }] })],
          items: [{ id: 'i-EndBasin01', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'l-EndB000001', position: 1, face: 'left' } }]
        }))
        check(near(inInput(r, element(r, 'i-EndBasin01')), [3.7, 1.3]), `the basin at ${show(inInput(r, element(r, 'i-EndBasin01')))}`)
        c.count(1)
      }
    },
    {
      // A label attached to an item counts in the bounds the drawing is centred on
      // (M§20.1): the bed spans x −0.6 to 0.6, y −1 to 1, and its label lies at
      // (10, 9), so the centre is (4.7, 4) and the move (−4.7, −4).
      id: 'arrange/item-label-in-bounds',
      run (c) {
        const r = importOfp(box({ items: [{ id: 'i-FarBed0001', type: 'bed', position: [0, 0], width: 1.2, depth: 2 }], labels: [{ id: 't-FarLabel01', text: 'far', size: 0.2, attachment: { element: 'i-FarBed0001', offset: [10, 9] } }] }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        check(show(r.notes.canvas.move) === show([-4.7, -4]), `move ${show(r.notes.canvas.move)}`)
        c.count(1)
      }
    },
    {
      // A label attached to an opening anchored at the wall's end is placed from the
      // end (OFP §8.1, an opening's centre): 1 m back from (4, 0) is (3, 0), plus the
      // offset (0, 0.5).
      id: 'arrange/label-on-opening-from-end',
      run (c) {
        const r = importOfp(box({ walls: [wall('l-OpenWall01', [0, 0], [4, 0])], openings: [{ id: 'li-EndDoor001', wall: 'l-OpenWall01', kind: 'door', anchor: 'end', position: 1, width: 0.8, height: 2 }], labels: [{ id: 't-DoorLabel1', text: 'door', size: 0.2, attachment: { element: 'li-EndDoor001', offset: [0, 0.5] } }] }))
        check(near(inInput(r, element(r, 't-DoorLabel1')), [3, 0.5]), `the label at ${show(inInput(r, element(r, 't-DoorLabel1')))}`)
        c.count(1)
      }
    }
  ]
}

// A closed loop of n walls another tool wrote: every third reversed, each corner
// 0.1 m apart, so every corner is joined and some flipped, and a window on each.
function loopOf (n: number): JsonObject {
  const r = n * 2 / (2 * Math.PI)
  const at = (i: number): number[] => [Number((r * Math.cos(2 * Math.PI * i / n)).toFixed(4)), Number((r * Math.sin(2 * Math.PI * i / n)).toFixed(4))]
  const walls: JsonObject[] = []
  const openings: JsonObject[] = []
  const reversed = (i: number): boolean => i % 3 === 0
  for (let i = 0; i < n; i++) {
    const s = at(i)
    const e0 = at(i + 1)
    const l = Math.hypot(e0[0] - s[0], e0[1] - s[1])
    const e = [Number((e0[0] - (e0[0] - s[0]) / l * 0.1).toFixed(4)), Number((e0[1] - (e0[1] - s[1]) / l * 0.1).toFixed(4))]
    const j = (i + 1) % n
    walls.push(wall(`w${i}`, reversed(i) ? e : s, reversed(i) ? s : e, { connections: [{ at: reversed(i) ? 'start' : 'end', to: `w${j}`, toEnd: reversed(j) ? 'end' : 'start' }] }))
    openings.push({ id: `o${i}`, wall: `w${i}`, kind: 'window', position: 0.3, width: 0.5, height: 1, sill: 0.9 })
  }
  return box({ walls, openings })
}

function scaling (): Case[] {
  return [
    {
      // The whole import, not one step of it, costs about as much per wall at any
      // size. Counted, not timed: the wall ends and elements on walls that the import's
      // lookups by wall hand over (the rebuild's, and the arrangement's flips and end
      // moves), for four times the walls of the loop, joined, flipped and each with a
      // window, are under six times as many, where lookups that scan every wall's
      // would give sixteen. The times are printed, as a report only.
      id: 'arrange/whole-import-scaling',
      run (c) {
        importOfp(loopOf(100))
        const measure = (n: number): { ends: number, ms: number } => {
          wallEndLookups.ends = 0
          const t = performance.now()
          const r = importOfp(loopOf(n))
          const ms = performance.now() - t
          const ends = wallEndLookups.ends
          if (!r.ok) fail(`${n} walls: the import failed: ${r.reason}`)
          check(linesNamed(r, 'corner-joined').length === n, `${n} walls: ${linesNamed(r, 'corner-joined').length} corners joined`)
          check(ends >= 2 * n, `${n} walls: the lookups handed over ${ends} wall ends, fewer than the walls' ${2 * n}`)
          return { ends, ms }
        }
        const small = measure(2000)
        const large = measure(8000)
        console.log(`  arrange/whole-import-scaling: 2000 walls ${small.ends} wall ends looked up in ${small.ms.toFixed(0)} ms, 8000 walls ${large.ends} in ${large.ms.toFixed(0)} ms (${(large.ms / small.ms).toFixed(2)}x the time; timing not checked)`)
        check(large.ends < 6 * small.ends, `2000 walls: ${small.ends} wall ends looked up; 8000 walls: ${large.ends}`)
        c.count(1)
      }
    },
    {
      // A reference names the first of two elements with one id (OFP §20.2), and among
      // lists the first in OFP's order: what each element's fingerprint reads.
      id: 'arrange/first-of-two-ids',
      run (c) {
        const doc = box({
          walls: [wall('w', [0, 0], [4, 0]), wall('w', [0, 2], [4, 2], { leftWidth: 0.3 })],
          stairs: [{ id: 's', start: [0, 0] }, { id: 's', start: [1, 1] }],
          items: [{ id: 'w', type: 'bed' }, { id: 'i', type: 'bed' }, { id: 'i', type: 'sofa' }]
        })
        const at = (list: string, i: number): JsonObject => (doc[list] as JsonObject[])[i]
        for (const [what, list, el, want] of [
          ['an opening', 'openings', { id: 'o', wall: 'w' }, at('walls', 0)],
          ['a dimension', 'dimensions', { id: 'd', of: { element: 'w' } }, at('walls', 0)],
          ['a staircase', 'stairs', { id: 't', from: { stair: 's', segment: 0 } }, at('stairs', 0)],
          ['a label on an item', 'labels', { id: 'l', attachment: { element: 'i' } }, at('items', 1)],
          ['a label on a wall and an item with one id', 'labels', { id: 'l', attachment: { element: 'w' } }, at('walls', 0)],
          ['an opening on no wall', 'openings', { id: 'o', wall: 'gone' }, undefined]
        ] as [string, string, JsonObject, JsonObject | undefined][]) {
          const reads = readsOf(list, el, doc, itemContext({}))
          check(reads.length === 1 && reads[0].element === want, `${what}: reads ${show(reads)}`)
          c.count(1)
        }
      }
    },
    {
      // How often a wall's `id` is read, over a whole rebuild of walls that each carry an
      // opening, a label and a dimension with an extension of its own, whose
      // fingerprints read the wall or the element named: counted on the walls
      // themselves, as read and as repaired, so a scan of every wall per element
      // shows whatever code does it. Four times the walls: under six times the reads,
      // where a scan each would give sixteen.
      id: 'arrange/wall-id-reads-scaling',
      run (c) {
        const extensions: JsonObject = { simpledraw: { fp: '0' } }
        const measure = (n: number): number => {
          const ids = Array.from({ length: n }, (_, i) => `w${i}`)
          const read = readOfp(box({
            walls: ids.map((id, i) => wall(id, [(i % 50) * 6, Math.floor(i / 50) * 6], [(i % 50) * 6 + 4, Math.floor(i / 50) * 6], { extensions })),
            openings: ids.map(id => ({ id: `o-${id}`, wall: id, kind: 'window', position: 1, width: 0.5, height: 1, sillHeight: 0.9, extensions })),
            labels: ids.map(id => ({ id: `t-${id}`, text: id, size: 0.2, attachment: { element: id }, extensions })),
            dimensions: ids.map(id => ({ id: `d-${id}`, of: { element: id }, extensions }))
          }))
          let reads = 0
          for (const doc of [read.asRead, read.doc]) {
            for (const w of doc.walls as JsonObject[]) {
              let id = w.id
              Object.defineProperty(w, 'id', { enumerable: true, configurable: true, get: () => { reads++; return id }, set: (v: Json) => { id = v } })
            }
          }
          const { file } = rebuild(read)
          check(((file.data as JsonObject).lineItems as Json[]).length === n, `${n} walls: ${show(((file.data as JsonObject).lineItems as Json[]).length)} openings rebuilt`)
          check(reads >= n, `${n} walls: ${reads} reads of a wall's id, fewer than the walls`)
          return reads
        }
        const small = measure(250)
        const large = measure(1000)
        check(large < 6 * small, `250 walls: ${small} reads of a wall's id; 1000 walls: ${large}`)
        c.count(1)
      }
    },
    {
      // The same for walls that meet with no connection stated: a zigzag, every other
      // wall reversed, each corner found, tested for a T, joined and flipped.
      id: 'arrange/unstated-corners-scaling',
      run (c) {
        const measure = (n: number): number => {
          const at = (i: number): number[] => [i * 3, i % 2 === 0 ? 0 : 2]
          const walls = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? wall(`w${i}`, at(i), at(i + 1)) : wall(`w${i}`, at(i + 1), at(i))))
          wallEndLookups.ends = 0
          const r = importOfp(box({ walls }))
          const ends = wallEndLookups.ends
          check(linesNamed(r, 'corner-unstated').length === n - 1, `${n} walls: ${linesNamed(r, 'corner-unstated').length} corners joined`)
          check(ends >= 2 * n, `${n} walls: the lookups handed over ${ends}, fewer than the walls' ${2 * n} ends`)
          return ends
        }
        const small = measure(500)
        const large = measure(2000)
        check(large < 6 * small, `500 walls: ${small} looked up; 2000 walls: ${large}`)
        c.count(1)
      }
    }
  ]
}

// ---- Cases ---------------------------------------------------------------------------------

function placement (): Case[] {
  return [
    {
      // A label another tool attached to a room, with no derived position: at the
      // room's point plus its offset (OFP §8.1: a room's centre is its point), the
      // attachment lost and listed.
      id: 'placement/label-on-room-no-derived',
      run (c) {
        const r = importOfp(box({
          walls: [wall('w1', [0, 0], [4, 0])],
          rooms: [{ id: 'room-1', point: [2, 1.5], name: 'Kitchen' }],
          labels: [{ id: 'label-1', text: 'North wall', size: 0.2, attachment: { element: 'room-1', offset: [0.5, -0.25] } }]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const text = [...elementsOf(r.simpledraw).values()].find(e => e.type === 'text' && e.content === 'North wall')
        check(text !== undefined, 'no text for the label')
        check(near(inInput(r, text), [2.5, 1.25]) && text.attachment === undefined, `the label's text: ${show(text)}, move ${show(r.notes.canvas.move)}`)
        check(show(linesNamed(r, 'label-attachment')) === show(['label-1']) && r.notes.notConverted.length === 0, `lines ${show(r.notes.lines)}, not converted ${show(r.notes.notConverted)}`)
        c.count(1)
      }
    },
    {
      // Items hosted on a wall with no derived position, each at its place on its
      // wall (OFP §18.3): wall w1 runs (0, 0) to (4, 0), 0.1 m each side. One 1 m from
      // the end on the right face, 0.05 m off it: (3, -(0.1 + 0.05 + 0.2)), its back
      // to the wall at 12 o'clock, rotation 0. One 1 m from the start on the left
      // face: (1, 0.1 + 0.2), turned to face away, rotation 180 (π radians).
      id: 'placement/hosted-item-no-derived',
      run (c) {
        const r = importOfp(box({
          walls: [wall('w1', [0, 0], [4, 0])],
          items: [
            { id: 'i-HoRight001', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'w1', anchor: 'end', position: 1, face: 'right', distance: 0.05 } },
            { id: 'i-HoLeft0001', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'w1', position: 1, face: 'left' } }
          ]
        }))
        const right = element(r, 'i-HoRight001')
        const left = element(r, 'i-HoLeft0001')
        const turn = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
        check(near(inInput(r, right), [3, -0.35]) && right.width === 0.5 && right.length === 0.4 && Math.abs(turn(right.angle as number)) <= 1e-9, `on the right face: ${show(right)}`)
        check(near(inInput(r, left), [1, 0.3]) && Math.abs(turn(left.angle as number) - Math.PI) <= 1e-5, `on the left face: ${show(left)}`)
        if (!r.ok) fail('unreachable')
        check(r.notes.notConverted.length === 0 && show(linesNamed(r, 'item-host').sort()) === show(['i-HoLeft0001', 'i-HoRight001']), `lines ${show(r.notes.lines)}, not converted ${show(r.notes.notConverted)}`)
        c.count(1)
      }
    },
    {
      // A label another tool attached to a staircase: at its derived position, in the
      // input's frame, attached to the staircase's first part with params the text
      // less the part, both read from the output. Without a derived position it is
      // not written, and listed.
      id: 'placement/label-on-stair',
      run (c) {
        const stair: JsonObject = { id: 's1', start: [1, 0], direction: 0, width: 1, rise: 2.4, segments: [{ type: 'flight', risers: 12, length: 2.75 }, { type: 'landing', length: 0.25 }] }
        const r = importOfp(box({
          walls: [wall('w1', [0, -0.5], [4, -0.5])],
          stairs: [stair],
          labels: [{ id: 't-OnStair001', text: 'Up', size: 0.2, attachment: { element: 's1' }, derived: { position: [1.2, 1.5] } }]
        }))
        const text = element(r, 't-OnStair001')
        const part = [...elementsOf(r.ok ? r.simpledraw : {}).values()].find(e => e.itemType === 'staircase')
        check(part !== undefined, 'no staircase part')
        const a = text.attachment as JsonObject
        check(near(inInput(r, text), [1.2, 1.5]) && isJsonObject(a) && a.target === part.id && show(a.deps) === show([part.id]) &&
          isJsonObject(a.params) && Math.abs((a.params.x as number) - ((text.x as number) - (part.x as number))) <= 0.00005 && Math.abs((a.params.y as number) - ((text.y as number) - (part.y as number))) <= 0.00005,
        `with a derived position: ${show(text)}, part ${show(part)}`)
        c.count(1)
        const bare = importOfp(box({ walls: [wall('w1', [0, -0.5], [4, -0.5])], stairs: [stair], labels: [{ id: 't-OnStair001', text: 'Up', size: 0.2, attachment: { element: 's1' } }] }))
        if (!bare.ok) fail(`without a derived position, the import failed: ${bare.reason}`)
        check(!elementsOf(bare.simpledraw).has('t-OnStair001') && show(linesNamed(bare, 'label-no-place')) === show(['t-OnStair001']) && bare.notes.notConverted.length === 0,
          `without a derived position: texts ${show((bare.simpledraw.data as JsonObject).texts)}, lines ${show(bare.notes.lines)}`)
        c.count(1)
      }
    }
  ]
}

function moves (): Case[] {
  // The plan exported, its corner (4, 0) where walls A and B meet.
  const exported = (): JsonObject => clone(exporting(plan(), 'the plan').ofp)
  const wallOf = (doc: JsonObject, id: string): JsonObject => (doc.walls as JsonObject[]).find(w => w.id === id)!
  const pointsOf = (file: JsonObject): Map<string, [number, number]> => new Map(((file.data as JsonObject).points as JsonObject[]).map(p => [p.id as string, [p.x as number, p.y as number]]))
  const lineOf = (file: JsonObject, id: string): JsonObject => ((file.data as JsonObject).lines as JsonObject[]).find(l => l.id === id)!
  return [
    {
      // As an editor moves a corner: both walls' ends to one new point. Both walls
      // take it and share it, and are listed as changed; nothing else moves.
      id: 'arrange/move-corner/editor',
      run (c) {
        const doc = exported()
        wallOf(doc, 'l-ArWallA001').end = [4.2, -0.3]
        wallOf(doc, 'l-ArWallB001').start = [4.2, -0.3]
        const r = importing(doc, 'the corner moved')
        const a = lineOf(r.simpledraw, 'l-ArWallA001')
        const b = lineOf(r.simpledraw, 'l-ArWallB001')
        const pts = pointsOf(r.simpledraw)
        check(a.end === b.start && near(pts.get(a.end as string)!, [4.2, -0.3]), `the corner: ${show(a)}, ${show(b)}, ${show(pts.get(a.end as string))}`)
        check(show([...r.notes.changed].sort()) === show(['l-ArWallA001', 'l-ArWallB001']), `changed ${show(r.notes.changed)}`)
        const before = pointsOf(plan())
        for (const [id, p] of before) if (id !== 'p-ArCorner02') check(near(pts.get(id) ?? [NaN, NaN], p, 0), `${id} moved to ${show(pts.get(id))}`)
        const others = (file: JsonObject): JsonObject => { const d = clone(file.data as JsonObject); d.points = (d.points as JsonObject[]).filter(p => p.id !== a.end && p.id !== 'p-ArCorner02'); d.lines = (d.lines as JsonObject[]).filter(l => l.id !== 'l-ArWallA001' && l.id !== 'l-ArWallB001'); return d }
        check(jsonEqual(others(r.simpledraw), others(plan())), 'another element changed')
        c.count(1)
      }
    },
    {
      // As a slip: only wall A's end moved 0.1 m across it, to (4, 0.1). A's line now
      // runs from (0, 0) through (4, 0.1); B's is x = 4. They cross at (4, 0.1), where
      // the corner must be, the same file whichever wall comes first.
      id: 'arrange/move-corner/slip',
      run (c) {
        const doc = exported()
        wallOf(doc, 'l-ArWallA001').end = [4, 0.1]
        const r = importing(doc, 'one end slipped')
        const a = lineOf(r.simpledraw, 'l-ArWallA001')
        const b = lineOf(r.simpledraw, 'l-ArWallB001')
        check(a.end === b.start && near(pointsOf(r.simpledraw).get(a.end as string)!, [4, 0.1]), `the corner: ${show(a)}, ${show(b)}, at ${show(pointsOf(r.simpledraw).get(a.end as string))}`)
        const swapped = clone(doc)
        ;(swapped.walls as JsonObject[]).reverse()
        const r2 = importing(swapped, 'one end slipped, walls reversed')
        check(keyed(r2.simpledraw, true) === keyed(r.simpledraw, true), 'the walls in the other order give another file')
        c.count(1)
      }
    },
    {
      // With the canvas view gone, the plan is centred: its walls' bodies span x −0.3
      // to 4.3 and y −0.3 to 3.3 (outside widths 0.3 m), centre (2, 1.5), so the move
      // is (−2, −1.5). It moves absolute positions only: the door's position along
      // its wall, the text's offset from the bed and the drawing origin's offsets come
      // back as they were. With the view, the move is zero and the file comes back
      // bit for bit.
      id: 'arrange/move-keeps-relative-values',
      run (c) {
        const original = plan()
        const doc = exported()
        const still = importing(clone(doc), 'the plan as exported')
        check(jsonEqual(still.simpledraw, original) && show(still.notes.canvas.move) === show([0, 0]), 'with its canvas view, the plan did not come back bit for bit')
        doc.views = []
        delete doc.defaultView
        const r = importing(doc, 'the plan without its canvas view')
        check(show(r.notes.canvas.move) === show([-2, -1.5]), `move ${show(r.notes.canvas.move)}`)
        const data = r.simpledraw.data as JsonObject
        const door = (data.lineItems as JsonObject[])[0]
        const label = (data.texts as JsonObject[]).find(t => t.id === 't-ArLabel001')!
        const bed = (data.items as JsonObject[]).find(t => t.id === 'i-ArBed00001')!
        check(door.position === 1.3 && door.width === 0.8, `the door: ${show(door)}`)
        check(jsonEqual((label.attachment as JsonObject).params, { x: 0.15005, y: 0.2 }), `the text's params: ${show(label.attachment)}`)
        check(jsonEqual(r.simpledraw.drawingOrigin, original.drawingOrigin), `the drawing origin: ${show(r.simpledraw.drawingOrigin)}`)
        // The text sits where SimpleDraw's load puts it, at the moved bed plus the
        // offset: the move never rounds the two apart (rounded alone, the text's
        // 0.18339 would be 0.1834, not the bed's 0.0333 plus 0.15005).
        check(label.x === (bed.x as number) + 0.15005 && label.y === (bed.y as number) + 0.2, `text ${show([label.x, label.y])}, bed ${show([bed.x, bed.y])}`)
        check(bed.x === 0.0333 && bed.y === 0.0112, `the bed moved to ${show([bed.x, bed.y])}`)
        c.count(1)
      }
    }
  ]
}

function others (): Case[] {
  return [
    {
      // Doors and windows are written in OFP's drawing order (M§3, M§18: band, order,
      // larger area first, then id), not as the file lists them. Two windows of one
      // width on one wall tie until their ids: o-aa, at 3 m, is drawn before o-zz,
      // at 1 m, which the file lists first.
      id: 'arrange/openings-in-drawing-order',
      run (c) {
        const r = importOfp(box({
          walls: [wall('w', [0, 0], [6, 0])],
          openings: [
            { id: 'o-zz', wall: 'w', kind: 'window', position: 1, width: 0.5, height: 1, sill: 0.9 },
            { id: 'o-aa', wall: 'w', kind: 'window', position: 3, width: 0.5, height: 1, sill: 0.9 }
          ]
        }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        const written = (((r.simpledraw.data as JsonObject).lineItems ?? []) as JsonObject[]).map(o => o.position)
        check(show(written) === show([3, 1]), `written at ${show(written)}`)
        c.count(1)
      }
    },
    {
      // Nothing is converted by a later build now, so the compare leaves nothing out: an
      // oracle whose move is 8 m off the import's in each axis, with a wall's point stated
      // where that move puts it, is caught, and one with the import's own move agrees. The
      // far staircase with a winder converts, and widens the bounds the move centres.
      id: 'arrange/lands-later-move',
      run (c) {
        const r = importOfp(box({ walls: [wall('w-a', [0, 0], [4, 0])], stairs: [{ id: 'g-far', segments: [{ type: 'flight', length: 1, risers: 4 }, { type: 'winder', turn: 'left', risers: 3 }, { type: 'flight', length: 1, risers: 4 }], start: [20, 20], direction: 0, width: 1, rise: 2.4 }] }))
        if (!r.ok) fail(`the import failed: ${r.reason}`)
        check(r.notes.notConverted.length === 0, `not converted: ${show(r.notes.notConverted)}`)
        const [mx, my] = r.notes.canvas.move
        const p = [...elementsOf(r.simpledraw).values()].find(e => e.type === 'point')!
        const oracleAt = (dx: number): Oracle => {
          const report = reportBody(r.reportText).split('\n').map(l => (MOVE_LINE.test(l) ? `  Drawing moved by (${mx - dx}, ${my - dx}) to centre it on SimpleDraw's canvas` : l)).join('\n')
          const typed = Object.fromEntries([...elementsOf(r.simpledraw).values()].map(e => [e.id as string, { '/type': e.type as string }]))
          return { move: [mx - dx, my - dx], values: { ...typed, [p.id as string]: { '/x': (p.x as number) - dx, '/y': (p.y as number) - dx } }, report }
        }
        const right = againstOracle(oracleAt(0), r, [])
        check(right.length === 0, `with the import's own move: ${right.join('; ')}`)
        const off = againstOracle(oracleAt(8), r, [])
        check(off.some(x => x.startsWith('move ')), `with a move 8 m off, no move problem: ${off.join('; ')}`)
        c.count(2)
      }
    },
    {
      // Two levels whose own offsets place them touching, sharing an edge but no
      // area, are apart (M§20.1): each keeps its offset and is named. Ground's wall
      // spans x 0 to 4, y -0.1 to 0.1; First's, offset 4, x 4 to 8. Offset 3.9 makes
      // them overlap by 0.1 m: side by side instead.
      id: 'arrange/levels-touching',
      run (c) {
        const file = (dx: number): JsonObject => box({
          levels: [{ id: 'g', name: 'Ground' }, { id: 'f', name: 'First', elevation: 2.7, offset: [dx, 0] }],
          walls: [wall('w1', [0, 0], [4, 0]), wall('w2', [0, 0], [4, 0], { level: 'f' })]
        })
        const keys = (r: ImportResult): string[] => (r.ok ? [...new Set(r.notes.lines.filter(l => l.list === 'levels').map(l => l.key))].sort() : [])
        const touching = importOfp(file(4))
        const over = importOfp(file(3.9))
        check(show(keys(touching)) === show(['level-names', 'levels']), `touching: ${show(keys(touching))}`)
        check(show(keys(over)) === show(['levels', 'levels-side-by-side']), `overlapping by 0.1 m: ${show(keys(over))}`)
        c.count(2)
      }
    },
    {
      // SimpleDraw's own head-to-head corner, exported and read back: its twist is
      // its own drawing, so nothing is flipped, and nothing is reported.
      id: 'forward/head-to-head-corner/reimport',
      run (c) {
        const input = c.readText(`${FORWARD}/head-to-head-corner.json`)
        const r = exporting(input, 'head-to-head-corner')
        const back = importOfp(r.bytes)
        if (!back.ok) fail(`the import failed: ${back.reason}`)
        check(back.report.sections.every(x => x.lines.length === 0), `the re-import reports ${show(back.report.sections)}`)
        check(jsonEqual(back.simpledraw, JSON.parse(input) as Json), 'the re-import is not the original')
        c.count(1)
      }
    },
    {
      // WE7 with a header entry that lowers its format version (unset, read as 0, and
      // each of 1 to 3): SimpleDraw's migrations, run on the file written, change
      // nothing the import wrote. With it a circle, whose outline an old file's load would
      // move, and a plain line.
      id: 'file-level/migration-proof',
      run (c) {
        const we7 = c.readJson(`${DIR}/we7/input.ofp.json`) as JsonObject
        const entries: [string, JsonObject][] = [
          ['unset', { unset: ['/formatVersion'] }],
          ...[0, 1, 2, 3].map((v): [string, JsonObject] => [`set ${v}`, { set: { '/formatVersion': v } }])
        ]
        for (const [what, residue] of entries) {
          const doc = clone(we7)
          doc.shapes = [
            ...(Array.isArray(doc.shapes) ? doc.shapes : []),
            { id: 'circle', kind: 'ellipse', center: [0, 0], radiusX: 0.5, radiusY: 0.5, style: { width: 0.1 } },
            { id: 'line', kind: 'polyline', points: [[0, 0], [1, 0]] }
          ]
          doc.extensions = { ...(isJsonObject(doc.extensions) ? doc.extensions : {}), simpledraw: residue }
          const r = importOfp(doc)
          if (!r.ok) fail(`${what}: the import failed: ${r.reason}`)
          const lv = loadView(r.simpledraw)
          check((((r.simpledraw.data as JsonObject).items ?? []) as JsonObject[]).some(i => i.itemType === 'ellipse'), `${what}: no circle was written`)
          check(jsonEqual(lv.view.data, r.simpledraw.data), `${what}: the load's migrations (${show(lv.migrations)}) changed the elements`)
          c.count(1)
        }
      }
    }
  ]
}

export default function suite (s: SuiteContext): Case[] {
  const ids = Object.values(IMPORT_FIXTURES).flat()
  return [
    ...ids.map((id): Case => ({ id: `import/${id}/compare`, run (c) { compare(c, s, id) } })),
    ...placement(),
    ...moves(),
    ...others(),
    ...rises(),
    ...joins(),
    ...scaling()
  ]
}
