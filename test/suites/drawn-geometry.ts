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
//
// The same for outlines: every shape of every sample and forward fixture whose round
// trip is in scope is drawn twice, by two functions written apart
// (test/oracles/drawn-sd-outline.ts, drawn-ofp-outline.ts), and compared. How many of a
// sample's elements OFP holds in another form, and so must be compared, is stated in
// outlines.json, never counted by the run alone.

import fs from 'node:fs'
import path from 'node:path'
import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting } from '../lib/convert.ts'
import { NotDrawn, textDifferences, type DrawnText } from '../oracles/drawn-text.ts'
import { outlineDifferences, outlineTolerance, NotDrawn as OutlineNotDrawn, type DrawnOutline } from '../oracles/drawn-outline.ts'
import { drawSdOutline } from '../oracles/drawn-sd-outline.ts'
import { drawOfpOutline } from '../oracles/drawn-ofp-outline.ts'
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

// The texts that show an area or a perimeter nobody has said how SimpleDraw works out,
// which the oracle does not draw, by fixture and id: exactly these, each listed by the
// export. Question 105 leaves open whether an imperial area has a space before its unit,
// so every area in the imperial token fixture.
const UNSETTLED_TEXTS: ReadonlySet<string> = new Set(['ellip', 'gridd', 'oblng', 'trape'].flatMap(shape =>
  [1, 2, 3].map(k => `test/fixtures/simpledraw/forward/shape-tokens-imperial.json#t-${shape}Area${k}`)))

// The texts of one SimpleDraw file the export gives a "same encoding" residue
// entry, with the number of entries each.
// `other`: the elements its report lists as other detail.
function sameEncodingTexts (input: Obj, what: string): { ofp: unknown, entries: Map<string, number>, other: Set<string> } {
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
  const other = new Set(r.report.sections[1].lines.filter(l => l.text.includes('other SimpleDraw-only detail')).flatMap(l => l.ids ?? []))
  return { ofp: JSON.parse(new TextDecoder().decode(r.bytes)), entries, other }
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
      const undrawn: string[] = []
      const drawn = new Set<string>()
      for (const p of planned) {
        const what = path.relative(c.root, p.input).split(path.sep).join('/')
        const input = JSON.parse(fs.readFileSync(p.input, 'utf8')) as Obj
        const { ofp, entries, other } = sameEncodingTexts(structuredClone(input), what)
        const texts = (isObj(input.data) && Array.isArray(input.data.texts) ? input.data.texts : []).filter(isObj)
        const attached = texts.filter(t => isObj(t.attachment)).map(t => t.id as string)
        for (const id of new Set([...entries.keys(), ...attached])) {
          let sd: DrawnText
          let od: DrawnText
          try {
            sd = drawSd(structuredClone(input), id)
            od = drawOfpLabel(ofp, id)
          } catch (e) {
            // A figure whose way of being worked out nobody has said: the report lists it.
            if (e instanceof NotDrawn && other.has(id)) { undrawn.push(`${what}#${id}`); continue }
            if (e instanceof NotDrawn) throw new DidNotRun(`${what}: ${id}: ${e.message}`)
            throw e
          }
          // The same where the two work an unsettled figure out in different ways.
          if (other.has(id) && show(sd.lines) !== show(od.lines)) { undrawn.push(`${what}#${id}`); continue }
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
      check(show(undrawn.sort()) === show([...UNSETTLED_TEXTS].sort()), `the texts not drawn are ${show(undrawn.sort())}, not the ${UNSETTLED_TEXTS.size} whose figures nobody has settled`)
      check(attachedDrawn >= 1, `no attached text was drawn (${show([...drawn])})`)
      c.count(entryCount)
    }
  }
}

// What the forward fixtures hold that SimpleDraw's half does not draw, and a sample's lines
// that core holds as they are stored. A sample's others are in outlines.json.
const UNDRAWN: ReadonlySet<string> = new Set([
  // Lines head to head or tail to tail, where SimpleDraw draws a notch: no one band.
  'plain-lines-head-to-head#l-endsTFrst1', 'plain-lines-head-to-head#l-strtTSuth2', 'chain-uneven-sides#l-oneSided01', 'chain-uneven-sides#l-revrsUnv01', 'plain-line-dimensions#l-chainFirst',
  // Two lines over one another, which it gives as neither one band nor two.
  'two-line-loop#l-loopTAtoB1',
  // Lines that meet a line of no length, which the outline oracle does not draw; SimpleDraw
  // cuts them square there.
  'plain-line-zero-length#l-neighbour1', 'plain-line-zero-length#l-neighbour2', 'plain-line-zero-length#l-neighbour4',
  // A side with no width beside one that has some; an arrowhead, under which nobody has
  // said where the line stops; lines one of which is cut square where they meet; and a
  // corner a curve runs through.
  'chain-breaks#l-sideSplitA', 'chain-breaks#l-sideSplitB', 'chain-breaks#l-startArrwB', 'chain-breaks#l-oneSquareA', 'chain-breaks#l-knotOnPntA',
  // Curves with uneven sides, which core draws centred, as the report lists; and one with
  // no width stored.
  'curve-uneven-sides#c-unevenOpen', 'curve-uneven-sides#c-leftOnly01', 'curve-uneven-sides#c-unevenClsd', 'curve-uneven-sides#c-noWidths01',
  // Arcs of an ellipse that is not a circle, which the outline oracle does not draw; SimpleDraw
  // takes their angles as OFP does, the ellipse's own parameter.
  'arc-whole-turns#i-ovalArc001', 'arc-whole-turns#i-ovalArcFil',
  // Grids whose inner lines have no width, leave out what they are drawn with, or have
  // another width than the outline's, whose spacing the pictures do not settle.
  'grid-no-inner-lines#i-noLines001', 'grid-no-inner-lines#i-noInner001', 'grid-no-inner-lines#i-noWidthKey', 'grid-no-inner-lines#i-noColorKey', 'grid-no-inner-lines#i-noStyleKey', 'grid-no-inner-lines#i-onlyInner1', 'grid-no-inner-lines#i-allKeys001',
  // A centred outline as wide as its ellipse.
  'outline-collapses#i-ellipsCent',
  // Lines with an arrowhead, under which nobody has said where the line stops.
  '18-lines-styles#l-Pd5WcH_duG', '18-lines-styles#l-3LL0eZi7uD', '18-lines-styles#l-9YF54Mh76x',
  // Images cropped to their frames, which OFP cannot do, as the report lists; and those with a
  // fit, a ratio or a scale SimpleDraw does not document how it reads.
  'image-fits#i-fitCover01', 'image-fits#i-fitCover02', 'image-fits#i-fitUnknown', 'image-fits#i-ratioZero1', 'image-fits#i-ratioMinus', 'image-fits#i-ratioText1', 'image-fits#i-scaleZero1', 'image-fits#i-scaleMinus', 'image-fits#i-scaleText1'
])

// What the export's report lists as drawn differently, and is: a run of lines whose
// middle line could not be offset, so that each is a shape of its own with square ends.
const LISTED: ReadonlySet<string> = new Set(['chain-uneven-sides#l-noOffset01', 'chain-uneven-sides#l-noOffset02', 'chain-uneven-sides#l-noOffset03'])

// The radius of what core draws of an item in straight pieces: a rounded rectangle's
// corners, a filled arc's edge.
function inPieces (it: Obj | undefined, parts: string[]): number {
  if (it === undefined) return 0
  const [w, l] = [it.width as number, it.length as number]
  const r = isObj(it.itemAttributes) && typeof it.itemAttributes.cornerRadius === 'number' ? it.itemAttributes.cornerRadius : 0
  return parts.some(x => x.endsWith('.fill')) ? Math.max(w, l) / 2 : Math.max(0, Math.min(r, w / 2, l / 2))
}

// A shape as OFP draws it. One with no outline in SimpleDraw, which the report lists as
// drawn with a thin one, is drawn with one and that left out, so that the rest is compared.
function drawnOfp (ofp: Obj, el: Obj, parts: string[], it: Obj | undefined): DrawnOutline {
  const doc = structuredClone(ofp)
  if (!isObj(it?.itemAttributes) || it.itemAttributes.lineWidth !== 0) return drawOfpOutline(doc, parts)
  const own = (doc.shapes as Obj[]).find(x => x.id === el.id)!
  own.style = { ...(isObj(el.style) ? el.style : {}), stroke: '#000000' }
  const drawn = drawOfpOutline(doc, parts)
  return { strokes: drawn.strokes.slice(1), areas: drawn.areas }
}

interface OutlineCount { expected: number, excluded: { id: string, reason: string }[] }

function outlines (): Case {
  return {
    id: 'oracle/drawn-geometry/outlines',
    run (c: CaseContext) {
      const stated = c.readJson('test/expected/drawn-geometry/outlines.json') as unknown as Record<string, OutlineCount>
      const planned = plan(c.root, path.join(c.root, 'out'))
      const differences: string[] = []
      const undrawn = new Set<string>()
      let compared = 0
      for (const p of planned) {
        const name = path.basename(p.input, '.json')
        const sample = path.dirname(p.input).endsWith('samples')
        const input = JSON.parse(fs.readFileSync(p.input, 'utf8')) as Obj
        const ofp = exporting(structuredClone(input) as Json, name).ofp as Obj
        const count = sample ? stated[name] : undefined
        if (sample && count === undefined) throw new DidNotRun(`outlines.json states nothing for ${name}`)
        const lines = new Map((isObj(input.data) && Array.isArray(input.data.lines) ? input.data.lines : []).filter(isObj).map(l => [l.id as string, l]))
        const items = new Map((isObj(input.data) && Array.isArray(input.data.items) ? input.data.items : []).filter(isObj).map(i => [i.id as string, i]))
        const shapes = (Array.isArray(ofp.shapes) ? ofp.shapes : []).filter(isObj)
        let other = 0
        for (const el of [...shapes, ...(Array.isArray(ofp.images) ? ofp.images : []).filter(isObj)]) {
          const id = el.id as string
          // A grid's lines and an arc's fill are drawn with the shape they are part of.
          if (id.includes('.')) continue
          if (count?.excluded.some(x => x.id === id) === true) continue
          // A chain's lines, by the names its residue gives, in order.
          const ext = isObj(el.extensions) && isObj(el.extensions.simpledraw) ? el.extensions.simpledraw : {}
          const members = lines.has(id) ? (Array.isArray(ext.ids) ? ext.ids as string[] : [id]).filter(x => lines.has(x)) : [id]
          // Even lines are in core as they are stored; the rest is in another form.
          const even = lines.has(id) && members.every(m => (lines.get(m)!.outsideWidth ?? 0) === (lines.get(m)!.insideWidth ?? 0))
          if (!even) other++
          try {
            const parts = [id, ...shapes.map(x => x.id as string).filter(x => x.startsWith(`${id}.`))]
            const kind = el.kind === 'curve' ? 'curve' : el.kind === 'ellipse' && el.radiusX !== el.radiusY ? 'ellipse' : 'straight'
            const d = outlineDifferences(drawSdOutline(structuredClone(input), members), drawnOfp(ofp, el, parts, items.get(id)), outlineTolerance(kind, inPieces(items.get(id), parts)))
            if (d.length > 0 && !LISTED.has(`${name}#${id}`)) differences.push(`${name}: ${id}: ${d.join('; ')}`)
            compared++
          } catch (e) {
            if (!(e instanceof OutlineNotDrawn)) throw e
            if (!UNDRAWN.has(`${name}#${id}`)) throw new DidNotRun(`${name}: ${id}: ${e.message}`)
            undrawn.add(`${name}#${id}`)
          }
        }
        if (count !== undefined && other !== count.expected) differences.push(`${name}: ${other} elements in another form were compared, and outlines.json states ${count.expected}`)
      }
      if (differences.length > 0) fail(differences.join(' | '))
      const names = new Set(planned.map(p => path.basename(p.input, '.json')))
      const drawn = [...UNDRAWN].filter(x => names.has(x.split('#')[0]) && !undrawn.has(x))
      check(drawn.length === 0, `listed as not drawn, and drawn: ${show(drawn)}`)
      c.count(compared)
    }
  }
}

export default function suite (_s: SuiteContext): Case[] {
  return [sameEncoding(), outlines(), {
    // The comparison itself finds what it is for: a stroke moved, one of another width,
    // one missing.
    id: 'oracle/drawn-geometry/outline-differences',
    run (c: CaseContext) {
      const line = (y: number, width = 0.1): { strokes: { path: [number, number][], closed: boolean, width: number }[], areas: [] } => ({ strokes: [{ path: [[0, y], [4, y]], closed: false, width }], areas: [] })
      for (const [what, b, same] of [
        ['itself', line(0), true], ['one 0.00009 m away', line(0.00009), true], ['one 0.00011 m away', line(0.00011), false], ['a wider one', line(0, 0.1002), false], ['none', { strokes: [], areas: [] } as DrawnOutline, false]
      ] as [string, DrawnOutline, boolean][]) {
        const d = outlineDifferences(line(0), b, outlineTolerance('straight'))
        check((d.length === 0) === same, `${what}: ${show(d)}`)
        c.count(1)
      }
    }
  }, {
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
