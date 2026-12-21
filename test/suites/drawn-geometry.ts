// The drawn-geometry oracle for texts. A residue entry declared "same encoding"
// claims that the OFP label draws the same thing as the SimpleDraw text, in
// another form. For every such entry on a text, in every sample and forward
// fixture whose round trip is in scope, the text is drawn twice: from the
// SimpleDraw file by SimpleDraw's rules (test/oracles/drawn-sd.ts) and from the
// OFP output by OFP's (test/oracles/drawn-ofp.ts). The two drawings must agree.
//
// Every attached text is drawn too, with or without such an entry: an attachment
// places a text by a different rule in each format, and the entries alone may
// all fall on unattached texts.

import fs from 'node:fs'
import path from 'node:path'
import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting } from '../lib/convert.ts'
import { NotDrawn, textDifferences, type DrawnText } from '../oracles/drawn-text.ts'
import { outlineTolerance } from '../oracles/drawn-outline.ts'
import { drawOfpLabel } from '../oracles/drawn-ofp.ts'
import { DECLARATIONS, type Declaration, type EntryFacts } from '../../src/simpledraw/report/declarations.ts'
import { plan } from '../../tools/write-outputs.ts'
import type { Json } from '../../src/util/json.ts'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const show = (v: unknown): string => JSON.stringify(v)

type DrawSd = (file: unknown, id: string) => DrawnText

async function loadDrawSd (): Promise<DrawSd> {
  let mod: { drawSdText?: unknown }
  try {
    // By URL, so that the suite typechecks and loads while the file is not yet written.
    mod = await import(new URL('../oracles/drawn-sd.ts', import.meta.url).href) as { drawSdText?: unknown }
  } catch (e) {
    throw new DidNotRun(`test/oracles/drawn-sd.ts could not be loaded: ${(e as Error).message}`)
  }
  if (typeof mod.drawSdText !== 'function') throw new DidNotRun('test/oracles/drawn-sd.ts exports no drawSdText')
  return mod.drawSdText as DrawSd
}

// The texts of one SimpleDraw file the export gives a "same encoding" residue
// entry, with the number of entries each.
function sameEncodingTexts (input: Obj, what: string): { ofp: unknown, entries: Map<string, number> } {
  const entries = new Map<string, number>()
  const textIds = new Set(((isObj(input.data) && Array.isArray(input.data.texts)) ? input.data.texts : []).filter(isObj).map(t => t.id))
  const seen = new Set<EntryFacts>()
  const spying: Declaration[] = DECLARATIONS.map(d => ({
    ...d,
    declare (e: EntryFacts) {
      const v = d.declare(e)
      if (v !== undefined && 'notListed' in v && v.notListed.startsWith('same encoding') && e.where === 'element' && textIds.has(e.id) && !seen.has(e)) {
        seen.add(e)
        entries.set(e.id, (entries.get(e.id) ?? 0) + 1)
      }
      return v
    }
  }))
  const r = exporting(input as Json, what, { declarations: spying })
  return { ofp: JSON.parse(new TextDecoder().decode(r.bytes)), entries }
}

function sameEncoding (): Case {
  return {
    id: 'oracle/drawn-geometry/same-encoding',
    async run (c: CaseContext) {
      const drawSd = await loadDrawSd()
      const planned = plan(c.root, path.join(c.root, 'out'))
      check(planned.length > 0, 'no sample or forward round trip is in scope')
      const oracle = c.readJson('test/expected/drawn-geometry/texts.json') as { sameEncoding?: unknown }
      if (typeof oracle.sameEncoding !== 'number') throw new DidNotRun('test/expected/drawn-geometry/texts.json states no sameEncoding count')

      const differences: string[] = []
      let entryCount = 0
      let textsFixtureEntries = 0
      let attachedDrawn = 0
      const drawn = new Set<string>()
      for (const p of planned) {
        const what = path.relative(c.root, p.input).split(path.sep).join('/')
        const input = JSON.parse(fs.readFileSync(p.input, 'utf8')) as Obj
        const { ofp, entries } = sameEncodingTexts(structuredClone(input), what)
        const texts = (isObj(input.data) && Array.isArray(input.data.texts) ? input.data.texts : []).filter(isObj)
        const attached = texts.filter(t => isObj(t.attachment)).map(t => t.id as string)
        for (const id of new Set([...entries.keys(), ...attached])) {
          let sd: DrawnText
          let od: DrawnText
          try {
            sd = drawSd(structuredClone(input), id)
            od = drawOfpLabel(ofp, id)
          } catch (e) {
            if (e instanceof NotDrawn) throw new DidNotRun(`${what}: ${id}: ${e.message}`)
            throw e
          }
          const d = textDifferences(sd, od)
          if (d.length > 0) differences.push(`${what}: ${id}: SimpleDraw and OFP draw it with ${d.join('; ')}`)
          drawn.add(`${what}#${id}`)
          if (attached.includes(id)) attachedDrawn++
        }
        for (const n of entries.values()) entryCount += n
        if (what.endsWith('/forward/texts.json')) textsFixtureEntries = [...entries.values()].reduce((a, b) => a + b, 0)
      }
      if (differences.length > 0) fail(differences.join('; '))
      check(textsFixtureEntries >= oracle.sameEncoding, `the texts fixture gives ${textsFixtureEntries} same-encoding entries; texts.json states at least ${oracle.sameEncoding}`)
      check(attachedDrawn >= 1, `no attached text was drawn (${show([...drawn])})`)
      c.count(entryCount)
    }
  }
}

export default function suite (_s: SuiteContext): Case[] {
  return [sameEncoding(), {
    // Only an ellipse that is not a circle has the wider tolerance.
    id: 'oracle/drawn-geometry/outline-tolerance',
    run () {
      const within = (kind: Parameters<typeof outlineTolerance>[0], yes: number, no: number): void =>
        check(yes <= outlineTolerance(kind) && no > outlineTolerance(kind), `${kind}: ${outlineTolerance(kind)} m does not lie between ${yes} and ${no}`)
      within('ellipse', 0.0009, 0.0011)
      within('curve', 0.00015, 0.00025)
      within('straight', 0.00005, 0.00015)
      const pieces = outlineTolerance('straight', 1) - outlineTolerance('straight')
      check(Math.abs(pieces - 0.0048153) < 1e-6, `an arc of 1 m radius in 11.25° pieces adds ${pieces} m`)
      for (const radius of [NaN, Infinity, -1]) {
        let refused = false
        try { outlineTolerance('straight', radius) } catch { refused = true }
        check(refused, `a radius of ${radius} was taken`)
      }
    }
  }]
}
