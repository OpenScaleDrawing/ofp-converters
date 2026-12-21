// Edit isolation (the slow suite): for each sample's OFP output and each OFP element
// in turn, delete it, and separately move it 0.1 m, then convert back.
// Every other SimpleDraw element must come back exactly, or be named in the report
// (changed, repaired, lost or drawn differently), or be one the edited element's own
// rebuild makes. An element that comes back different and unnamed means a
// fingerprint misses something its rebuild reads.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { uncovered, variants } from '../lib/ofp-variants.ts'
import { ELEMENT_DEFS, checkOfp, isClean } from '../../src/ofp/checks.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'

const STEP = 0.1

const isPoint = (v: Json | undefined): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number')

// The element moved STEP along x: every absolute position it holds, else, for one
// placed by another, the distance along it or the offset from it.
export function moved (el: JsonObject): JsonObject {
  const out = clone(el)
  const at = (p: Json): Json => (isPoint(p) ? [p[0] + STEP, p[1]] : p)
  let any = false
  const ring = (o: JsonObject, k: string): void => { if (Array.isArray(o[k])) { o[k] = o[k].map(at); any = true } }
  for (const k of ['start', 'end', 'point', 'position', 'from', 'to', 'center']) if (isPoint(out[k])) { out[k] = at(out[k]); any = true }
  // A polyline's points, and a curve's knots.
  ring(out, 'points')
  if (Array.isArray(out.points)) out.points = out.points.map(p => (isJsonObject(p) ? { ...p, at: at(p.at) } : p))
  for (const polygon of [out, out.polygon]) {
    if (!isJsonObject(polygon)) continue
    ring(polygon, 'outer')
    if (Array.isArray(polygon.holes)) polygon.holes = polygon.holes.map(h => (Array.isArray(h) ? h.map(at) : h))
  }
  if (any) return out
  if (typeof out.position === 'number') out.position += STEP
  else if (isJsonObject(out.host) && typeof out.host.position === 'number') out.host.position += STEP
  else if (isJsonObject(out.of)) out.offset = (typeof out.offset === 'number' ? out.offset : 0) + STEP
  else if (isJsonObject(out.attachment)) out.attachment.offset = at(out.attachment.offset ?? [0, 0])
  return out
}

// Every point in an element, but a curve's handles, which are offsets from its knots.
function pointsIn (v: Json | undefined): [number, number][] {
  if (isPoint(v)) return [v]
  if (Array.isArray(v)) return v.flatMap(pointsIn)
  return isJsonObject(v) ? Object.entries(v).flatMap(([k, x]) => (k === 'in' || k === 'out' ? [] : pointsIn(x))) : []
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
  const cases: Case[] = [{
    // The move moves every kind of element the schema allows, its whole geometry by
    // the same step, and leaves it valid. Handles are offsets, so they stay.
    id: 'edit-isolation/moves-every-kind',
    run (c) {
      const vs = variants()
      const missing = uncovered(vs)
      check(missing.length === 0, `no built file holds ${missing.join(', ')}, which the schema allows`)
      const problems: string[] = []
      for (const v of vs) {
        c.count(1)
        const list = v.doc[v.list] as JsonObject[]
        const at = list.findIndex(e => e.id === v.id)
        const was = list[at]
        const now = moved(was)
        if (jsonEqual(now, was)) { problems.push(`${v.name}: unmoved`); continue }
        const [a, b] = [pointsIn(was), pointsIn(now)]
        if (a.length !== b.length && was.attachment === undefined) problems.push(`${v.name}: ${a.length} points became ${b.length}`)
        else if (!a.every((p, i) => Math.abs(b[i][0] - p[0] - STEP) < 1e-9 && b[i][1] === p[1])) problems.push(`${v.name}: ${JSON.stringify(a)} moved to ${JSON.stringify(b)}`)
        const doc = clone(v.doc)
        ;(doc[v.list] as Json[])[at] = now
        if (!isClean(checkOfp(doc))) problems.push(`${v.name}: not valid once moved`)
      }
      if (problems.length > 0) fail(`${problems.length} of ${vs.length} kinds: ${problems.join('; ')}`)
    }
  }]
  for (const [n, rel] of samplePaths(s.root)) {
    // Samples 34 and 35 are empty.
    if (n === '34' || n === '35') continue
    cases.push({
      id: `sample/${n}/edit-isolation`,
      run (c) {
        const original = JSON.parse(c.readText(rel)) as JsonObject
        const ofp = exporting(original, `sample ${n}`).ofp as JsonObject
        const before = byId(original)
        const unedited = importOfp(ofp)
        check(unedited.ok && jsonEqual(unedited.simpledraw, original), `sample ${n} does not come back as it was, before any edit`)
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
              else {
                arr[i] = moved(el)
                if (jsonEqual(arr[i], el)) { problems.push(`${list} ${String(el.id)}: the move left it as it was`); continue }
              }
              const r = importOfp(doc)
              edits++
              if (!r.ok) { problems.push(`${list} ${String(el.id)} ${how}: the import failed: ${r.reason}`); continue }
              // An edit SimpleDraw cannot show (a unit always has its worktop) is reported.
              if (jsonEqual(r.simpledraw, original) && r.reportText === unedited.reportText) { problems.push(`${list} ${String(el.id)} ${how}: the import came back as if it had not been`); continue }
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
              // A text attached to an item goes where the item goes, by as much, and is
              // otherwise as it was.
              const rides = (id: string): boolean => {
                const [was, now] = [before.get(id)!, after.get(id)]
                const target = isJsonObject(was.attachment) ? was.attachment.target as string : undefined
                const [from, to] = [target === undefined ? undefined : before.get(target), target === undefined ? undefined : after.get(target)]
                if (was.type !== 'text' || now === undefined || from === undefined || to === undefined || !named.has(target!)) return false
                const by = (k: 'x' | 'y'): boolean => Math.abs(((now[k] as number) - (was[k] as number)) - ((to[k] as number) - (from[k] as number))) < 1e-9
                return by('x') && by('y') && jsonEqual({ ...now, x: was.x, y: was.y }, was)
              }
              for (const [id, was] of before) {
                const now = after.get(id)
                if (now !== undefined && jsonEqual(now, was)) continue
                if (named.has(id) || follows(id) || rides(id)) continue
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
