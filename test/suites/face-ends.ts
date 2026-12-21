// Every wall dimension the converter writes, checked against the wall geometry
// the renderer draws with. A dimension measuring a face stores that face's ends
// as joined (`derived.from` and `derived.to`, OFP §9); plan-geometry computes the
// same ends from the walls and their connections alone (OFP §14.5), sharing no
// code with the converter. The two must agree within 0.0001 m, for every sample
// and forward fixture whose round trip is in scope. A dimension measuring the
// reference line stores the line's own ends, which joins do not move.
//
// A difference is a disagreement about how OFP §9 and §14.5 place a joined face's
// ends. It is settled by reading the spec and fixing whichever side is wrong, never
// by widening the tolerance.

import fs from 'node:fs'
import path from 'node:path'
import { computePlanGeometry, type ConnectionInput, type FaceEnds, type Vec2, type WallInput } from '@open-scale-drawing/plan-geometry'
import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { plan } from '../../tools/write-outputs.ts'
import type { Json } from '../../src/util/json.ts'

const TOLERANCE = 0.0001

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (doc: Obj, key: string): Obj[] => (Array.isArray(doc[key]) ? (doc[key] as unknown[]).filter(isObj) : [])
const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))
const levelOf = (el: Obj): string => (typeof el.level === 'string' ? el.level : '')
const show = (v: unknown): string => JSON.stringify(v)

export interface WallDimension {
  dimension: string
  wall: string
  edge: 'reference' | 'left' | 'right'
}

// The wall dimensions of one OFP file, and every way each differs from the joined
// geometry. Walls are joined per level, each only to walls of its own level.
export function faceEndDifferences (doc: Obj): { checked: WallDimension[], differences: string[] } {
  const walls = list(doc, 'walls')
  const separators = list(doc, 'separators')
  const byId = new Map(walls.map(w => [w.id as string, w]))
  const levels = new Set(walls.map(levelOf))
  const ends = new Map<string, { left: FaceEnds, right: FaceEnds }>()
  for (const level of levels) {
    const here = walls.filter(w => levelOf(w) === level)
    const ids = new Set(here.map(w => w.id))
    const inputs: WallInput[] = here.map(w => {
      if (!isPoint(w.start) || !isPoint(w.end)) throw new DidNotRun(`wall ${show(w.id)} has no start and end`)
      const connections: ConnectionInput[] = list(w, 'connections')
        .filter(c => typeof c.to === 'string' && (ids.has(c.to) || separators.some(s => s.id === c.to && levelOf(s) === level)))
        .map(c => ({ at: c.at as 'start' | 'end', to: c.to as string, ...(c.toEnd === 'start' || c.toEnd === 'end' ? { toEnd: c.toEnd } : {}) }))
      return {
        id: w.id as string,
        start: w.start,
        end: w.end,
        leftWidth: typeof w.leftWidth === 'number' ? w.leftWidth : 0,
        rightWidth: typeof w.rightWidth === 'number' ? w.rightWidth : 0,
        filled: w.construction !== 'open',
        connections
      }
    })
    const geometry = computePlanGeometry({ walls: inputs, separators: separators.filter(s => levelOf(s) === level).map(s => s.id as string) })
    for (const g of geometry.walls) ends.set(g.id, g.faceEnds)
  }

  const checked: WallDimension[] = []
  const differences: string[] = []
  for (const d of list(doc, 'dimensions')) {
    if (!isObj(d.of)) continue
    const wallId = d.of.element as string
    const wall = byId.get(wallId)
    if (wall === undefined) continue // a separator's dimension measures its reference line only
    const edge = (typeof d.of.edge === 'string' ? d.of.edge : 'reference') as WallDimension['edge']
    checked.push({ dimension: d.id as string, wall: wallId, edge })
    const derived = isObj(d.derived) ? d.derived : {}
    if (!isPoint(derived.from) || !isPoint(derived.to)) {
      differences.push(`${show(d.id)} has no derived.from and derived.to`)
      continue
    }
    let want: FaceEnds
    if (edge === 'reference') want = [wall.start as Vec2, wall.end as Vec2]
    else {
      const faces = ends.get(wallId)
      if (faces === undefined) {
        differences.push(`${show(d.id)}: plan-geometry gave wall ${show(wallId)} no face ends`)
        continue
      }
      want = faces[edge]
    }
    if (want === 'none') {
      differences.push(`${show(d.id)} measures the ${edge} face of ${show(wallId)}, which plan-geometry says has no extent`)
      continue
    }
    const from = derived.from
    const to = derived.to
    const off = Math.max(
      Math.abs(from[0] - want[0][0]), Math.abs(from[1] - want[0][1]),
      Math.abs(to[0] - want[1][0]), Math.abs(to[1] - want[1][1]))
    if (!(off <= TOLERANCE)) {
      differences.push(`${show(d.id)} (${edge} face of ${show(wallId)}): derived ${show([derived.from, derived.to])}, plan-geometry ${show(want)}, ${off.toFixed(6)} m apart`)
    }
  }
  return { checked, differences }
}

const TRACKS = ['Primary', 'Secondary', 'Tertiary']

// Shows every track's length on every wall, so that each face of each wall is
// measured, at every corner and T the samples and fixtures hold.
function everyTrack (text: string): Json {
  const file = JSON.parse(text) as Obj
  const lines = isObj(file.data) ? list(file.data, 'lines') : []
  for (const l of lines) {
    if (l.lineType !== 'externalWall' && l.lineType !== 'internalWall') continue
    for (const t of TRACKS) l[`show${t}Length`] = 'always'
  }
  return file as Json
}

function crossCheck (id: string, input: (text: string) => string | Json): Case {
  return {
    id,
    run (c: CaseContext) {
      const planned = plan(c.root, path.join(c.root, 'out'))
      check(planned.length > 0, 'no sample or forward round trip is in scope')
      const differences: string[] = []
      let count = 0
      for (const p of planned) {
        const what = path.relative(c.root, p.input).split(path.sep).join('/')
        const r = exporting(input(fs.readFileSync(p.input, 'utf8')), what)
        const doc = JSON.parse(new TextDecoder().decode(r.bytes)) as Obj
        const got = faceEndDifferences(doc)
        count += got.checked.length
        differences.push(...got.differences.map(d => `${what}: ${d}`))
      }
      if (differences.length > 0) fail(`${differences.length} wall dimension${differences.length === 1 ? '' : 's'} differ from plan-geometry's joined ends: ${differences.join('; ')}`)
      c.count(count)
    }
  }
}

// A face trimmed to nothing by its join has no length to measure: its dimension is
// not written, the track's settings stay with the wall, and the dimension is listed.
const EMPTY_FACE = 'test/fixtures/simpledraw/forward/mitre-fallback-one-square.json'
const emptyFace: Case = {
  id: 'face-ends/empty-face-not-written',
  run (c: CaseContext) {
    const r = exporting(everyTrack(fs.readFileSync(path.join(c.root, EMPTY_FACE), 'utf8')), 'the one-square mitre fallback, every track shown')
    const ids = list(r.ofp as Obj, 'dimensions').map(d => d.id)
    check(!ids.includes('l-MoWallB001.secondary'), `a dimension was written for a face with no extent: ${show(ids)}`)
    check(ids.includes('l-MoWallB001.primary') && ids.includes('l-MoWallA001.secondary'), `the other dimensions were not written: ${show(ids)}`)
    const listed = r.report.sections[1].lines.filter(l => l.text.includes('dimension that may show a different length') || l.text.includes('dimensions that may show a different length')).flatMap(l => l.ids ?? [])
    check(listed.includes('l-MoWallB001.secondary'), `the empty face's dimension is not listed: ${show(listed)}`)
    const back = importing(r.bytes, 'the one-square mitre fallback read back')
    const line = ((back.simpledraw.data as Obj).lines as Obj[]).find(l => l.id === 'l-MoWallB001')
    check(line?.showSecondaryLength === 'always', `the wall's own length setting was lost: ${show(line)}`)
    c.count(1)
  }
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    emptyFace,
    // The files as they are.
    crossCheck('oracle/face-ends/plan-geometry', text => text),
    // The same files with every wall's every track shown.
    crossCheck('oracle/face-ends/every-track', everyTrack)
  ]
}
