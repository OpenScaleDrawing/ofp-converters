// The per-kind sweep over every sample, which asserts that every element is converted or
// kept whole and that every residue entry is declared, and element-level assertions on
// samples.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { forward } from '../../src/simpledraw/forward.ts'
import { SIMPLEDRAW_KINDS, simpledrawKinds } from '../../src/simpledraw/kinds.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { wallJoins, type Connection } from '../../src/simpledraw/sections/joins.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { clone, type JsonObject } from '../../src/util/json.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { parsePointer } from '../../src/util/pointer.ts'

const show = (v: unknown): string => JSON.stringify(v)

const CATCH_ALL_LINE = 'other SimpleDraw-only detail'

// The elements an export lists as holding something no declaration covers.
const undeclared = (r: ExportResult): string[] => r.report.sections[1].lines.filter(l => l.text.includes(CATCH_ALL_LINE)).flatMap(l => l.ids ?? [])

// Every connection of a file's walls, as `<wall>:<end>` → what it meets there.
function connectionsOf (file: JsonObject): Map<string, Connection> {
  const out = new Map<string, Connection>()
  for (const [wall, list] of wallJoins(loadSimpleDraw(file).view).connections) {
    for (const c of list) {
      if (out.has(`${wall}:${c.at}`)) fail(`${wall}'s ${c.at} has two connections`)
      out.set(`${wall}:${c.at}`, c)
    }
  }
  return out
}

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []
  const samples = samplePaths(s.root)
  const sample = (c: Parameters<Case['run']>[0], n: string): JsonObject => {
    const rel = samples.get(n)
    if (rel === undefined) fail(`there is no sample ${n}`)
    return c.parseJson(c.readText(rel), rel) as JsonObject
  }

  for (const [n, rel] of samples) {
    // A sample with no elements has no sweep.
    if (!simpledrawKinds(JSON.parse(fs.readFileSync(path.join(s.root, rel), 'utf8'))).some(el => el.kinds.length > 0)) continue
    cases.push({
      id: `sweep/${n}`,
      run (c) {
        const file = c.parseJson(c.readText(rel), rel) as JsonObject
        // Every element with a kind of its own is converted or kept whole, once: a point a
        // line or curve uses has none, and goes with it.
        const own = simpledrawKinds(file).filter(el => el.kinds.length > 0)
        const ids = new Set(own.map(el => el.id))
        const fw = forward(loadSimpleDraw(file))
        const got = [...fw.converted.flatMap(x => x.sdIds), ...fw.held.map(el => el.id as string)].filter(x => ids.has(x))
        check(own.every(el => el.kinds.every(k => SIMPLEDRAW_KINDS.has(k))), `sample ${n}: ${show(own.map(el => el.kinds))} hold a kind the converter does not list`)
        check(show([...got].sort()) === show(own.map(el => el.id).sort()), `sample ${n}: took ${show(got)}, of ${show(own.map(el => el.id))}`)
        const other = undeclared(exporting(file, `sample ${n}`))
        check(other.length === 0, `sample ${n}: ${show(other)} have residue entries no row declares`)
        c.count(got.length)
      }
    })
  }

  cases.push(
    {
      // Each wall states every join SimpleDraw makes, whatever order the file lists the
      // walls in.
      id: 'joins/stated-in-any-order',
      run (c) {
        const moved = sample(c, '23')
        const lines = (moved.data as JsonObject).lines as JsonObject[]
        lines.push(lines.shift()!)
        const inputs: [string, JsonObject][] = [...[...samples.keys()].map((n): [string, JsonObject] => [`sample ${n}`, sample(c, n)]), ['sample 23, its first line last', moved]]
        const problems: string[] = []
        let laterHosts = 0
        for (const [what, file] of inputs) {
          const { view } = loadSimpleDraw(file)
          const { connections } = wallJoins(view)
          const order = (((view.data as JsonObject).lines ?? []) as JsonObject[]).map(l => l.id as string)
          for (const w of (exporting(file, what).ofp.walls ?? []) as JsonObject[]) {
            const id = w.id as string
            const want = connections.get(id) ?? []
            if (show(want) !== show(w.connections ?? [])) problems.push(`${what}: ${id} states ${show(w.connections)}, not ${show(want)}`)
            laterHosts += want.filter(x => x.toEnd === undefined && order.indexOf(x.to) > order.indexOf(id)).length
          }
          c.count(1)
        }
        check(laterHosts > 0, 'no input has a T whose host comes later in the file, so the order the walls convert in was not tested')
        if (problems.length > 0) fail(problems.join(' | '))
      }
    },
    {
      // An undocumented key on a converted element of each kind
      // must reach the catch-all, so an empty catch-all in the sweep means something.
      id: 'sweep/planted-key',
      run (c) {
        const plant = (n: string, list: string, id: string): void => {
          const file = sample(c, n)
          check(undeclared(exporting(file, `sample ${n}`)).length === 0, `sample ${n} has a catch-all entry before anything is planted`)
          const f = clone(file)
          const el = ((f.data as JsonObject)[list] as JsonObject[]).find(e => e.id === id)
          if (el === undefined) fail(`sample ${n} has no ${id}`)
          el.sparkle = true
          const other = undeclared(exporting(f, `sample ${n}, sparkle on ${id}`))
          check(other.includes(id), `sparkle on ${id} did not reach the catch-all: ${show(other)}`)
          c.count(1)
        }
        plant('03', 'lines', 'l-PzabAUt0y-')
        plant('03', 'points', 'p-l3TAQhprrf')
        plant('03', 'texts', 't-GIHHxtsWNe')
        plant('09', 'lineItems', 'li-g42VneB34a')
        plant('10', 'lineItems', 'li-d_3RXc9iQb')
      }
    },
    {
      // Worked example 5's joins: 7 corners, 6 Ts and 2 ends with no connection. An end
      // within 0.01 m of another line's end is mitred with it before any T: zGSw's start
      // makes a corner with N0HK's end, and TPOO's start is mitred with hG11's end, which
      // hG11 shares with 9-_S, so OFP cannot state it and TPOO alone is drawn differently.
      id: 'partial/29/joins',
      run (c) {
        const file = sample(c, '29')
        const all = connectionsOf(file)
        const corners = new Set<string>()
        for (const [k, v] of all) if (v.toEnd !== undefined) corners.add([k, `${v.to}:${v.toEnd}`].sort().join(' '))
        const ts = [...all].filter(([, v]) => v.toEnd === undefined).map(([k, v]) => `${k} ${v.to}`).sort()
        const wantTs = [
          'l-N0HK0jzgL0:start l-t3zdwjc5Kr', 'l-zGSw2PT_qV:end l-TBGDOlDF3y',
          'l-E23uHDfVhW:end l-SfK9v_U9Z0', 'l-fvSo_UOGi2:start l-p53mdckU9V', 'l--TPOOenk7V:end l-E23uHDfVhW', 'l-9-_SObm6HJ:end l-p53mdckU9V'
        ].sort()
        check(show(ts) === show(wantTs), `the Ts: ${show(ts)}`)
        check(corners.size === 7, `${corners.size} corners, not 7: ${show([...corners])}`)
        check(corners.has('l-N0HK0jzgL0:end l-zGSw2PT_qV:start'), 'no corner at (-0.7, 0) between l-N0HK0jzgL0 and l-zGSw2PT_qV')
        check(corners.has('l-9-_SObm6HJ:start l-hG112xECXD:end'), 'no corner at p-u1lFc7WkM2 between l-hG112xECXD and l-9-_SObm6HJ')
        check(corners.has('l-fvSo_UOGi2:end l-hG112xECXD:start'), 'no corner at (-1.7, 0) between l-fvSo_UOGi2 and l-hG112xECXD')
        const lines = (file.data as JsonObject).lines as JsonObject[]
        const external = new Set(lines.filter(l => l.lineType === 'externalWall').map(l => l.id))
        const outer = [...corners].filter(k => k.split(' ').every(e => external.has(e.split(':')[0])))
        check(outer.length === 4, `${outer.length} corners between external walls, not 4: ${show(outer)}`)
        const used = new Set([...all.keys(), ...[...all.values()].filter(v => v.toEnd !== undefined).map(v => `${v.to}:${v.toEnd}`)])
        for (const free of ['l-E23uHDfVhW:start', 'l--TPOOenk7V:start']) check(!used.has(free), `${free} has a connection`)
        const drawn = [...wallJoins(loadSimpleDraw(file).view).corners]
        check(show(drawn) === show(['l--TPOOenk7V']), `sample 29's wall corners drawn differently: ${show(drawn)}`)
        // The converted walls carry exactly these connections in their core.
        const doc = exporting(file, 'sample 29').ofp
        let n = 0
        for (const w of (doc.walls ?? []) as JsonObject[]) {
          const mine = ((w.connections ?? []) as JsonObject[]).map(x => show(x))
          const want = ['start', 'end'].filter(e => all.has(`${w.id as string}:${e}`)).map(e => show(all.get(`${w.id as string}:${e}`)))
          check(show(mine.sort()) === show(want.sort()), `${w.id as string}'s core connections ${show(mine)}, not ${show(want)}`)
          n++
        }
        check(n === 11, `the export converted ${n} of sample 29's walls, not all 11`)
        c.count(n)
      }
    },
    {
      // Sample 31's head-to-head corner at p-nC9nHalF3i is written as a corner,
      // and both walls are drawn differently.
      id: 'partial/31/head-to-head-corner',
      run (c) {
        const file = sample(c, '31')
        const lines = (file.data as JsonObject).lines as JsonObject[]
        const at = lines.filter(l => l.end === 'p-nC9nHalF3i' || l.start === 'p-nC9nHalF3i')
        check(at.length === 2 && at.every(l => l.end === 'p-nC9nHalF3i'), `the lines at p-nC9nHalF3i: ${show(at.map(l => [l.id, l.start, l.end]))}`)
        const [a, b] = at.map(l => l.id as string)
        const doc = exporting(file, 'sample 31').ofp
        const walls = (doc.walls ?? []) as JsonObject[]
        const stated = walls.flatMap(w => ((w.connections ?? []) as JsonObject[]).map((x): JsonObject => ({ wall: w.id, ...x })))
          .filter(x => (x.wall === a && x.to === b) || (x.wall === b && x.to === a))
        check(stated.length === 1 && stated[0].at === 'end' && stated[0].toEnd === 'end', `the corner between ${a} and ${b}: ${show(stated)}`)
        const corners = forward(loadSimpleDraw(file)).listed.get('wall corners') ?? new Set()
        check(corners.has(a) && corners.has(b), `wall corners counts ${show([...corners])}, not both ${a} and ${b}`)
        c.count(1)
      }
    },
    {
      // No sample text with neither a reference nor an attachment needs its
      // fontSize in the residue: the shortest decimal gives every one back.
      id: 'partial/texts/no-font-size',
      run (c) {
        const bad: string[] = []
        for (const [n] of samples) {
          const file = sample(c, n)
          const texts = new Set(simpledrawKinds(file).filter(el => el.kinds.includes('text')).map(el => el.id))
          if (texts.size === 0) continue
          const doc = exporting(file, `sample ${n}`).ofp
          const labels = ((doc.labels ?? []) as JsonObject[]).filter(l => texts.has(l.id as string))
          check(labels.length === texts.size, `sample ${n}: ${labels.length} labels for ${texts.size} texts`)
          for (const l of labels) {
            const r = residueOf(l)
            const pointers = r === undefined ? [] : [...Object.keys(r.set ?? {}), ...(r.unset ?? [])]
            if (pointers.some(p => parsePointer(p)[1] === 'fontSize')) bad.push(`${n}:${l.id as string}`)
          }
          c.count(labels.length)
        }
        if (bad.length > 0) fail(`texts with fontSize in their residue: ${bad.join(', ')}`)
      }
    }
  )
  return cases
}
