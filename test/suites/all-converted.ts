// Every kind converts, both ways, and no input in the repo reaches the guards that
// list or refuse an element no rule takes: the export's (`unconvertedSimpleDrawKinds`)
// and the import's (`unconvertedOfpElements`), which lists such an element as "an
// element this converter cannot convert".

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ofpPackageRoot } from '../lib/ofp-package.ts'
import { samplePaths } from '../lib/convert.ts'
import { variants } from '../lib/ofp-variants.ts'
import { importInput } from './import-repairs.ts'
import { repoInputs, type Input } from './nothing-silent.ts'
import { loadKindSteps } from '../../tools/scope-from-kinds.ts'
import { OFP_KINDS, SIMPLEDRAW_KINDS, unconvertedSimpleDrawKinds } from '../../src/simpledraw/kinds.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { unconvertedOfpElements } from '../../src/simpledraw/import/unconverted.ts'
import { clone, isJsonObject, type JsonObject } from '../../src/util/json.ts'

const show = (v: unknown): string => JSON.stringify(v)

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'kinds/all-converted',
      run (c) {
        // The kinds converted are the step table's, every one built by now.
        const steps = loadKindSteps(s.root)
        for (const [side, table, converted] of [['simpledraw', steps.simpledraw, SIMPLEDRAW_KINDS], ['ofp', steps.ofp, OFP_KINDS]] as const) {
          const listed = Object.keys(table).sort()
          check(show(listed) === show([...converted].sort()), `${side}: test/kind-steps.json lists ${show(listed)}, kinds.ts converts ${show([...converted].sort())}`)
          const later = listed.filter(k => !(table[k] <= s.buildStep))
          check(later.length === 0, `${side}: ${show(later)} are not built by step ${s.buildStep}`)
        }
        // The guards can find something: a kind no rule takes, and an opening on no wall.
        const held = unconvertedOfpElements({ openfloorplan: '0.0.1', shapes: [{ id: 'hex', kind: 'hexagon' }], openings: [{ id: 'o', wall: 'none', kind: 'door', position: 1, width: 0.8 }] })
        check(show(held.map(r => r.id).sort()) === show(['hex', 'o']), `the import's guard on two elements no rule takes: ${show(held)}`)
        const refused = unconvertedSimpleDrawKinds({ data: { items: [{ id: 'i', type: 'item', itemType: 'bed' }, 7] } })
        check(show(refused) === show(['unknown:items-not-an-object']), `the export's guard on an entry that is not an object: ${show(refused)}`)

        const problems: string[] = []
        // The export: every sample, as loaded.
        const samples = samplePaths(s.root)
        check(samples.size === 38, `${samples.size} samples, not 38`)
        for (const [n, rel] of samples) {
          const kinds = unconvertedSimpleDrawKinds(loadSimpleDraw(c.readText(rel)).view)
          if (kinds.length > 0) problems.push(`sample ${n}: ${show(kinds)}`)
        }
        // The import: every input in the repo, and one built file for each kind of
        // element OFP's schema allows.
        // Each opening's file again with its wall turned head to head with another, so
        // that the import flips it and rewrites the opening's ends and sides.
        const flipped = variants().filter(v => v.list === 'openings').map((v): Input => {
          const doc = clone(v.doc)
          doc.walls = [...(doc.walls as JsonObject[]), { id: 'A-wall', start: [6, 3], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'end', to: 'a-wall', toEnd: 'end' }] }]
          return { name: `${v.name}, its wall flipped`, bytes: JSON.stringify(doc), refused: false }
        })
        check(flipped.length >= 4, `only ${flipped.length} openings flipped`)
        const inputs: Input[] = [...repoInputs(c, s), ...variants().map((v): Input => ({ name: v.name, bytes: JSON.stringify(v.doc), refused: false })), ...flipped]
        let imported = 0
        for (const { name, bytes, refused } of inputs) {
          if (refused) continue
          const r = importInput(bytes)
          if (!r.ok) { problems.push(`${name}: refused: ${r.reason}`); continue }
          imported++
          const keys = r.report.sections.flatMap(x => x.keys ?? [])
          if (r.notes.notConverted.length > 0 || keys.includes('not-converted')) problems.push(`${name}: ${show(r.notes.notConverted.map(x => `${x.list}[${x.index}] ${x.kind}`))}`)
        }
        check(imported > 100, `only ${imported} inputs imported`)
        if (problems.length > 0) fail(`${problems.length} reach the guard: ${problems.slice(0, 20).join('; ')}`)
        c.count(SIMPLEDRAW_KINDS.size + OFP_KINDS.size)
      }
    },
    {
      // The guard aimed at from levels and views: every OFP example, its elements put on a
      // level offset by 10^k m, or drawn under a canvas view 10^k m across, for k up to the
      // largest under the value limit. Moved so far, every wall loses its length to the
      // rounding of the move; each converts, a line of no length, listed as that, and none
      // reaches the guard. Nothing throws, and nothing is refused.
      id: 'kinds/guard-far-levels-and-views',
      run (c) {
        const dir = path.join(ofpPackageRoot(), 'examples')
        const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'manifest.json').sort()
        check(files.length >= 4, `only ${files.length} OFP examples`)
        const FLOOR = ['walls', 'separators', 'rooms', 'areas', 'items', 'worktops', 'floorOpenings', 'shapes', 'labels', 'images', 'compasses', 'scaleBars']
        const problems: string[] = []
        let listed = 0
        for (const f of files) {
          const base = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as JsonObject
          for (const k of [11, 13, 15, 16, 17, 20, 50, 100, 149]) {
            for (const how of ['level', 'view'] as const) {
              const d = clone(base)
              if (how === 'level') {
                d.levels = [...(Array.isArray(d.levels) && d.levels.length > 0 ? d.levels : [{ id: 'ground' }]), { id: 'far', elevation: 100, offset: [10 ** k, 10 ** k] }]
                for (const list of FLOOR) for (const el of Array.isArray(d[list]) ? d[list] : []) if (isJsonObject(el) && el.host === undefined) el.level = 'far'
                for (const st of Array.isArray(d.stairs) ? d.stairs : []) if (isJsonObject(st) && !isJsonObject(st.from)) st.from = 'far'
              } else {
                d.views = [{ id: 'simpledraw.canvas', bounds: [[0, 0], [10 ** k, 0], [10 ** k, 10 ** k], [0, 10 ** k]] }]
                delete d.defaultView
              }
              const what = `${f}, ${how} 1e${k}`
              let r
              try { r = importInput(JSON.stringify(d)) } catch (e) { problems.push(`${what}: threw ${(e as Error).message}`); continue }
              if (!r.ok) { problems.push(`${what}: refused: ${r.reason}`); continue }
              if (r.notes.notConverted.length > 0) problems.push(`${what}: ${show(r.notes.notConverted.map(x => `${x.list} ${x.id ?? x.index}`))} reach the guard`)
              const noLength = new Set(r.notes.lines.filter(l => l.key === 'moved-no-length').map(l => l.id))
              if (k >= 20) {
                const walls = (Array.isArray(d.walls) ? d.walls : []).filter(isJsonObject).map(w => w.id)
                const unlisted = walls.filter(id => !noLength.has(id as string))
                if (unlisted.length > 0) problems.push(`${what}: walls ${show(unlisted)} not listed as drawn with no length`)
              }
              listed += noLength.size
              c.count(1)
            }
          }
        }
        check(listed > 0, 'no wall was listed as drawn with no length')
        if (problems.length > 0) fail(`${problems.length}: ${problems.slice(0, 10).join('; ')}`)
      }
    }
  ]
}
