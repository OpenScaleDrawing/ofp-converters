// Nothing an import is given vanishes. For every OFP file in the repo that is an
// import's input, and one built file for each kind of element the schema allows,
// every element either gives a SimpleDraw element, or changes one, or is named in
// the report. One that does none of these was lost without a word, whatever the
// converter believes about it; and an import that throws fails the same way.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { IMPORT_FIXTURES } from '../lib/fixture-ids.ts'
import { ofpPackageRoot } from '../lib/ofp-package.ts'
import { uncovered, variants } from '../lib/ofp-variants.ts'
import { fixtureDocument, fixtureInput, fixtureNames, stripped } from './import-repairs.ts'
import { STAGE2_DIR } from '../../tools/scope-from-kinds.ts'
import { ELEMENT_DEFS } from '../../src/ofp/checks.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { readOfp } from '../../src/simpledraw/import/read.ts'
import { rebuild } from '../../src/simpledraw/import/rebuild.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { canonicalJson } from '../../src/util/jcs.ts'

const listOf = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : [])

// A SimpleDraw file's elements by id, without their places: an element taken out of
// the input can move the whole drawing, which says nothing about what it gave.
function contents (file: JsonObject): Map<string, string> {
  const out = new Map<string, string>()
  for (const list of Object.values(isJsonObject(file.data) ? file.data : {})) {
    for (const e of listOf(list)) {
      if (!isJsonObject(e)) continue
      const { x: _x, y: _y, ...rest } = e
      out.set(String(e.id), canonicalJson(rest))
    }
  }
  return out
}

export interface Imported { file: JsonObject, gave: Set<string>, named: Set<string> }

// The elements of `input` an import loses without a word, as `list id`. `gave` holds
// `list index` of those a SimpleDraw element in the file was made from, and `named`
// the ids the report lists. An element that gave none and is not named must change
// something in the file: a dimension shows on its wall, a worktop in its units.
export function silentElements (input: JsonObject, got: Imported, without: (list: string, index: number) => JsonObject): string[] {
  const out: string[] = []
  let whole: Map<string, string> | undefined
  for (const list of Object.keys(ELEMENT_DEFS)) {
    listOf(input[list]).forEach((el, i) => {
      if (got.gave.has(`${list} ${i}`)) return
      const id = isJsonObject(el) && typeof el.id === 'string' && el.id !== '' ? el.id : undefined
      if ((id !== undefined && got.named.has(id)) || got.named.has(`${list}[${i}]`)) return
      whole ??= contents(got.file)
      const less = contents(without(list, i))
      if ([...whole].some(([k, v]) => less.has(k) && less.get(k) !== v)) return
      out.push(`${list} ${id ?? i}`)
    })
  }
  return out
}

// Imports `input`. `document` is the OFP file in it, where that is a package's.
function importing (input: string | Uint8Array, document: string | Uint8Array = input): { input: JsonObject, got: Imported } | { refused: string } {
  const r = importOfp(input)
  if (!r.ok) return { refused: r.reason }
  const read = readOfp(document)
  const rebuilt = rebuild(read)
  const present = contents(r.simpledraw)
  const gave = new Set<string>()
  for (const [sdId, from] of rebuilt.madeFrom) if (present.has(sdId)) gave.add(`${from.list} ${read.origin?.get(from.list)?.[from.index] ?? from.index}`)
  const named = new Set(r.report.sections.flatMap(s => s.lines.flatMap(l => l.ids ?? [])))
  return { input: read.asRead, got: { file: r.simpledraw, gave, named } }
}

const less = (input: JsonObject) => (list: string, index: number): JsonObject => {
  const doc = clone(input)
  ;(doc[list] as Json[]).splice(index, 1)
  const r = importOfp(doc)
  if (!r.ok) fail(`without ${list}[${index}] the import is refused: ${r.reason}`)
  return r.simpledraw
}

interface Input { name: string, bytes: string | Uint8Array, document?: string, refused: boolean }

// Every import input in the repo.
function repoInputs (c: CaseContext, root: string): Input[] {
  const out: Input[] = []
  for (const id of Object.values(IMPORT_FIXTURES).flat()) {
    const oracle = `test/fixtures/import/${id}/oracle.json`
    // A fixture of a later step may not be written yet.
    if (!fs.existsSync(path.join(root, oracle))) continue
    out.push({ name: id, bytes: fixtureInput(c, root, id), ...(fixtureNames(root, id).input.endsWith('.zip') ? { document: JSON.stringify(fixtureDocument(c, root, id)) } : {}), refused: (c.readJson(oracle) as JsonObject).refused !== undefined })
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
        const inputs = [...repoInputs(c, s.root), ...vs.map((v): Input => ({ name: v.name, bytes: JSON.stringify(v.doc), refused: false }))]
        const problems: string[] = []
        for (const { name, bytes, document, refused } of inputs) {
          c.count(1)
          try {
            const r = importing(bytes, document)
            if ('refused' in r) { if (!refused) problems.push(`${name}: refused: ${r.refused}`); continue }
            if (refused) { problems.push(`${name}: imported, not refused`); continue }
            for (const el of silentElements(r.input, r.got, less(r.input))) problems.push(`${name}: ${el} gave nothing and is not in the report`)
          } catch (e) {
            problems.push(`${name}: the import threw: ${(e as Error).message}`)
          }
        }
        if (problems.length > 0) fail(`${problems.length} of ${inputs.length} files: ${problems.slice(0, 20).join('; ')}`)
      }
    },
    {
      // The check above can fail: an element whose SimpleDraw element is missing from
      // the file, and one the report leaves out, are each found, and only those.
      id: 'import/nothing-silent-finds',
      run (c) {
        const doc: JsonObject = {
          openfloorplan: '0.0.1',
          walls: [{ id: 'w', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          items: [{ id: 'i', type: 'bed', position: [2, 2], width: 1, depth: 2 }],
          areas: [{ id: 'a', polygon: { outer: [[1, 1], [3, 1], [3, 2]] } }],
          dimensions: [{ id: 'd', of: { element: 'w' } }]
        }
        const r = importing(JSON.stringify(doc))
        if ('refused' in r) fail(`refused: ${r.refused}`)
        const { input, got } = r
        const silent = (g: Imported, w = less(input)): string => silentElements(input, g, w).join(', ')
        check(silent(got) === '', `before anything is taken away: ${silent(got)}`)
        const cases: [string, string, string][] = [
          ['the wall, not in the file', silent({ ...got, gave: new Set([...got.gave].filter(k => k !== 'walls 0')) }, () => got.file), 'walls w, dimensions d'],
          ['the bed, not in the file', silent({ ...got, gave: new Set([...got.gave].filter(k => k !== 'items 0')) }), 'items i'],
          ['a dimension its wall does not show', silent(got, () => got.file), 'dimensions d']
        ]
        for (const [what, found, want] of cases) { check(found === want, `${what}: found "${found}", expected "${want}"`); c.count(1) }
        // The area gives an element, or is named until its kind is converted.
        const bare = silent({ ...got, gave: new Set([...got.gave].filter(k => k !== 'areas 0')), named: new Set() })
        check(bare === 'areas a', `the area, given nothing and not named: found "${bare}"`)
        c.count(1)
      }
    }
  ]
}
