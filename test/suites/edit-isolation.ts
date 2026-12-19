// Edit isolation (the slow suite): for each core sample's OFP output and each OFP
// element in turn, delete it, and separately move it 0.1 m, then convert back.
// Every other SimpleDraw element must come back exactly, or be named in the report
// (changed, repaired, lost or drawn differently), or be one the edited element's own
// rebuild makes. An element that comes back different and unnamed means a
// fingerprint misses something its rebuild reads.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { CORE_SAMPLE_STEPS } from '../lib/fixture-ids.ts'
import { ELEMENT_DEFS } from '../../src/ofp/checks.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const STEP = 0.1

const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')

// The element moved STEP along x: every absolute position it holds, else, for one
// placed along a wall, its position along it.
function moved (el: JsonObject): JsonObject {
  const out = clone(el)
  const at = (p: [number, number]): [number, number] => [p[0] + STEP, p[1]]
  let any = false
  for (const k of ['start', 'end', 'point', 'position', 'from', 'to', 'center']) if (isPoint(out[k])) { out[k] = at(out[k]); any = true }
  if (isJsonObject(out.polygon) && Array.isArray(out.polygon.outer)) { out.polygon.outer = out.polygon.outer.map(p => (isPoint(p) ? at(p) : p)); any = true }
  if (!any && typeof out.position === 'number') out.position += STEP
  if (!any && isJsonObject(out.of) && typeof out.offset === 'number') out.offset += STEP
  return out
}

// The SimpleDraw elements of a file, by id.
function byId (file: JsonObject): Map<string, JsonObject> {
  const out = new Map<string, JsonObject>()
  for (const list of Object.values(isJsonObject(file.data) ? file.data : {})) if (Array.isArray(list)) for (const e of list) if (isJsonObject(e) && typeof e.id === 'string') out.set(e.id, e)
  return out
}

// The ids an OFP element's rebuild makes: its own, and the names its residue gives.
function madeBy (el: JsonObject): string[] {
  const r = isJsonObject(el.extensions) && isJsonObject(el.extensions.simpledraw) ? el.extensions.simpledraw : {}
  const names = Array.isArray(r.ids) ? r.ids.filter((x): x is string => typeof x === 'string') : []
  const set = isJsonObject(r.set) ? Object.keys(r.set).map(p => p.split('/')[1]) : []
  return [el.id as string, ...names, ...set]
}

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []
  for (const [n, rel] of samplePaths(s.root)) {
    if (!Object.hasOwn(CORE_SAMPLE_STEPS, n) || n === '34' || n === '35') continue
    cases.push({
      id: `sample/${n}/edit-isolation`,
      run (c) {
        const original = JSON.parse(c.readText(rel)) as JsonObject
        const ofp = exporting(original, `sample ${n}`).ofp as JsonObject
        const before = byId(original)
        const lists = Object.keys(ELEMENT_DEFS).filter(l => Array.isArray(ofp[l]))
        const problems: string[] = []
        let edits = 0
        for (const list of lists) {
          ;(ofp[list] as Json[]).forEach((el, i) => {
            if (!isJsonObject(el)) return
            for (const how of ['deleted', 'moved'] as const) {
              const doc = clone(ofp)
              const arr = doc[list] as Json[]
              if (how === 'deleted') arr.splice(i, 1)
              else arr[i] = moved(el)
              const r = importOfp(doc)
              edits++
              if (!r.ok) { problems.push(`${list} ${String(el.id)} ${how}: the import failed: ${r.reason}`); continue }
              const named = new Set<string>(r.report.sections.flatMap(x => x.lines.flatMap(l => l.ids ?? [])))
              for (const id of madeBy(el)) named.add(id)
              const after = byId(r.simpledraw)
              // A line's points go with the line: one named covers its ends.
              for (const e of [...before.values(), ...after.values()]) {
                if (e.type === 'line' && named.has(e.id as string)) { named.add(e.start as string); named.add(e.end as string) }
                if (e.type === 'lineItem' && named.has(e.line as string)) named.add(e.id as string)
              }
              // A door or window on a wall whose end the import moved to join a corner
              // has its position moved with that end, so it stays where it was on the
              // plan: it follows its wall, as the corner's line reports.
              const ends = (file: Map<string, JsonObject>, line: string): Json[] => {
                const l = file.get(line)
                return l === undefined ? [] : [file.get(l.start as string) ?? null, file.get(l.end as string) ?? null]
              }
              const follows = (id: string): boolean => {
                const li = after.get(id)
                return li !== undefined && li.type === 'lineItem' && typeof li.line === 'string' && !jsonEqual(ends(after, li.line), ends(before, li.line)) &&
                  r.notes.lines.some(l => l.key === 'corner-joined' || l.key === 't-end-moved')
              }
              for (const [id, was] of before) {
                const now = after.get(id)
                if (now !== undefined && jsonEqual(now, was)) continue
                if (named.has(id) || follows(id)) continue
                problems.push(`${list} ${String(el.id)} ${how}: ${id} came back ${now === undefined ? 'missing' : 'changed'}, unnamed`)
              }
            }
          })
        }
        if (problems.length > 0) fail(`sample ${n}: ${problems.length} unnamed changes: ${problems.slice(0, 12).join('; ')}`)
        check(edits > 0, `sample ${n}: no element to edit`)
        c.count(edits)
      }
    })
  }
  return cases
}
