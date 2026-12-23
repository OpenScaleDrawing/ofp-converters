// Every kind converts, both ways, and no input in the repo reaches the guards that
// list or refuse an element no rule takes: the export's (`unconvertedSimpleDrawKinds`)
// and the import's (`unconvertedOfpElements`), which lists such an element as "an
// element this converter cannot convert".

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { samplePaths } from '../lib/convert.ts'
import { variants } from '../lib/ofp-variants.ts'
import { importInput } from './import-repairs.ts'
import { repoInputs, type Input } from './nothing-silent.ts'
import { loadKindSteps } from '../../tools/scope-from-kinds.ts'
import { OFP_KINDS, SIMPLEDRAW_KINDS, unconvertedSimpleDrawKinds } from '../../src/simpledraw/kinds.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { unconvertedOfpElements } from '../../src/simpledraw/import/unconverted.ts'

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
        const inputs: Input[] = [...repoInputs(c, s), ...variants().map((v): Input => ({ name: v.name, bytes: JSON.stringify(v.doc), refused: false }))]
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
    }
  ]
}
