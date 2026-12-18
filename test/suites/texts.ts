// Attached texts, placeholder tokens, and the texts fixture's residue entries.
// Every expected value here is worked out by hand from the format's text and
// token rules (a token's value in each display unit, a door's `{h}`, escapes) and
// OFP's attachment rule (an item's centre is its position), never taken from the
// converter: tokens filled in each unit, another tool's edit to a filled-in label
// or to the element it reads, a label attached to an item and the position it is
// drawn at, what another tool's changes to either do on the way back, and which
// residue entries the texts fixture leaves and how each is declared.

import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { checkOfp, isClean } from '../../src/ofp/checks.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { partialExport } from '../../src/simpledraw/partial.ts'
import { DECLARATIONS, type Declaration, type EntryFacts, type Verdict } from '../../src/simpledraw/report/declarations.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { formatPointer } from '../../src/util/pointer.ts'

const show = (v: unknown): string => JSON.stringify(v)
const FORWARD = 'test/fixtures/simpledraw/forward'
const CATCH_ALL_LINE = 'other SimpleDraw-only detail'

// The em ratio of answer 1, written out here rather than taken from the converter.
const C = 42 / 23.583984375
const drawn = (fontSize: number, text: string): number => {
  const l = Math.max(1, ...text.split('\n').map(s => s.length))
  return fontSize * C * (1.6 * l) / (1.6 * l + 0.5)
}

// ---- Drawings -------------------------------------------------------------------

const drawing = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({
  name: 'Texts', description: '', width: 20, height: 20, units: 'm', mode: 'floorplan', data, formatVersion: 4, ...extra
})
const text = (id: string, x: number, y: number, content: string, extra: JsonObject = {}): JsonObject => ({
  id, type: 'text', x, y, draft: false, content, fontSize: 0.1, angle: 0, color: '#000000', ...extra
})
const attach = (target: string, x: number, y: number): JsonObject => ({ target, kind: 'centerOffset', params: { x, y }, deps: [target] })
const bed = (id: string, x: number, y: number, width = 1.4, length = 2): JsonObject => ({
  id, type: 'item', itemType: 'bed', x, y, angle: 0, draft: false, width, length, itemAttributes: {}
})

const labels = (r: ExportResult): JsonObject[] => (Array.isArray(r.ofp.labels) ? r.ofp.labels : []) as JsonObject[]
const labelOf = (r: ExportResult, id: string): JsonObject => {
  const l = labels(r).find(x => x.id === id)
  if (l === undefined) fail(`no label ${id} in ${show(labels(r).map(x => x.id))}`)
  return l
}
const textsOf = (file: JsonObject): JsonObject[] => ((file.data as JsonObject).texts ?? []) as JsonObject[]
const textOf = (file: JsonObject, id: string): JsonObject => {
  const t = textsOf(file).find(x => x.id === id)
  if (t === undefined) fail(`no text ${id} in ${show(textsOf(file).map(x => x.id))}`)
  return t
}
const catchAll = (r: ExportResult): string[] => r.report.sections[1].lines.filter(l => l.text.includes(CATCH_ALL_LINE)).flatMap(l => l.ids ?? [])

function sameJson (what: string, got: Json | undefined, want: Json): void {
  if (got === undefined || canonicalJson(got) !== canonicalJson(want)) fail(`${what}: ${show(got)}, expected ${show(want)}${got === undefined ? '' : ` (first difference ${show(firstDifference(got, want))})`}`)
}

// Exported and read back: the OFP file is valid, and the import gives back
// `want` exactly, noting nothing.
function roundTrip (what: string, input: JsonObject, want: JsonObject = input): ExportResult {
  const r = exporting(input, what)
  const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
  if (!isClean(issues)) fail(`${what}: not valid OFP: ${show(issues)}`)
  const back = importing(r.bytes, what)
  sameJson(`${what}, read back`, back.simpledraw, want)
  const problems = notesProblems(back.notes)
  if (problems.length > 0) fail(`${what}: the import noted ${problems.join('; ')}`)
  return r
}

// The OFP file written, as another tool would read it to change it.
const ofpOf = (r: ExportResult): JsonObject => JSON.parse(new TextDecoder().decode(r.bytes)) as JsonObject

// ---- Tokens ---------------------------------------------------------------------

// The token drawing: a bed 1.23456 by 0.6 m, a door 0.9144 m wide with no height,
// a door whose 2.6 m height is capped, an arch 0.05 m tall (its apex clamped to
// 0.1 m), and a window 1.2 m wide, each named by a text's reference; and texts
// with tokens that show as typed.
function tokenDrawing (units: string): JsonObject {
  const p = (id: string, x: number): JsonObject => ({ id, type: 'point', x, y: 0, draft: false })
  const li = (id: string, itemType: string, position: number, width: number, attrs: JsonObject): JsonObject => ({
    id, type: 'lineItem', itemType, line: 'l-TkWall0001', anchorPoint: 'p-TkStart001', position, width, draft: false, itemAttributes: { width, ...attrs }
  })
  const door = { hinge: 'left', opening: 'inward', offset: 0 }
  return drawing({
    points: [p('p-TkStart001', -6), p('p-TkEnd00001', 6)],
    lines: [{ id: 'l-TkWall0001', type: 'line', start: 'p-TkStart001', end: 'p-TkEnd00001', draft: false, lineType: 'externalWall', fixedDirection: true, outsideWidth: 0.3 }],
    lineItems: [
      li('li-TkDoor0001', 'door', 2, 0.9144, door),
      li('li-TkDoorTal', 'door', 4, 0.8, { ...door, height: 2.6 }),
      li('li-TkArch0001', 'door', 6, 1, { doorKind: 'arch', height: 0.05 }),
      li('li-TkWindow01', 'window', 9, 1.2, { offset: 0.15 })
    ],
    items: [bed('i-TkBed00001', 0, 3, 1.23456, 0.6)],
    texts: [
      text('t-TkItem0001', 0, 5, 'W {w} L {l} H {h} A {a}', { reference: 'i-TkBed00001' }),
      text('t-TkDoor0001', 0, 6, 'D {w} x {h} {l}', { reference: 'li-TkDoor0001' }),
      text('t-TkDoorTal1', 0, 7, '{h}', { reference: 'li-TkDoorTal' }),
      text('t-TkArch0001', 0, 8, '{h}', { reference: 'li-TkArch0001' }),
      text('t-TkWindow01', 0, 9, '{w} {h} \\{w} \\\\ {w', { reference: 'li-TkWindow01' }),
      text('t-TkUnknown1', 0, 10, '{x}{sl}{wl}{W}', { reference: 'i-TkBed00001' }),
      text('t-TkMissing1', 0, 11, '{w} \\{', { reference: 'i-TkNothere1' }),
      text('t-TkNoRef001', 0, 12, '{w} \\{w}')
    ]
  }, { units })
}

// Each unit's values, worked out by hand: the bed's width 1.23456 m and length
// 0.6 m; the door's width 0.9144 m (36 in) and default height (2 m, or 80 in in an
// imperial drawing); the tall door's 2.4 m; the arch's 0.1 m; the window's 1.2 m.
// Inches are metres / 0.0254 (1.23456 m is 48.605 in, 0.6 m 23.622 in, 2.4 m
// 94.488 in, 0.1 m 3.937 in, 1.2 m 47.244 in).
const UNIT_VALUES: Record<string, { w: string, l: string, door: string, doorH: string, tall: string, arch: string, win: string }> = {
  m: { w: '1.235 m', l: '0.6 m', door: '0.914 m', doorH: '2 m', tall: '2.4 m', arch: '0.1 m', win: '1.2 m' },
  cm: { w: '123.5 cm', l: '60 cm', door: '91.4 cm', doorH: '200 cm', tall: '240 cm', arch: '10 cm', win: '120 cm' },
  mm: { w: '1235 mm', l: '600 mm', door: '914 mm', doorH: '2000 mm', tall: '2400 mm', arch: '100 mm', win: '1200 mm' },
  in: { w: '48.6"', l: '23.6"', door: '36"', doorH: '80"', tall: '94.5"', arch: '3.9"', win: '47.2"' },
  ft: { w: '4\'-0.6"', l: '1\'-11.6"', door: '3\'-0"', doorH: '6\'-8"', tall: '7\'-10.5"', arch: '0\'-3.9"', win: '3\'-11.2"' }
}

function tokenCase (units: string): Case {
  return {
    id: `tokens/units/${units}`,
    run () {
      const v = UNIT_VALUES[units]
      const input = tokenDrawing(units)
      const r = roundTrip(`the ${units} token drawing`, input)
      const want: Record<string, string> = {
        't-TkItem0001': `W ${v.w} L ${v.l} H ${v.l} A {a}`,
        't-TkDoor0001': `D ${v.door} x ${v.doorH} {l}`,
        't-TkDoorTal1': v.tall,
        't-TkArch0001': v.arch,
        't-TkWindow01': `${v.win} {h} {w} \\ {w`,
        't-TkUnknown1': '{x}{sl}{wl}{W}',
        't-TkMissing1': '{w} {',
        't-TkNoRef001': '{w} \\{w}'
      }
      for (const [id, shown] of Object.entries(want)) {
        const l = labelOf(r, id)
        check(l.text === shown, `${units}: ${id}'s text is ${show(l.text)}, expected ${show(shown)}`)
        check(l.size === drawn(0.1, shown), `${units}: ${id}'s size ${show(l.size)} is not drawn from its shown text (${drawn(0.1, shown)})`)
      }
      const other = catchAll(r)
      check(other.length === 0, `${units}: other SimpleDraw-only detail lists ${show(other)}`)

      if (units !== 'm') return
      // Another tool resizes the bed and leaves the label alone: the template and
      // its reference come back, and SimpleDraw fills in the new size.
      const resized = ofpOf(r)
      const b = (resized.items as JsonObject[]).find(x => x.id === 'i-TkBed00001')!
      b.width = 2
      const back = importing(resized, 'the token drawing with its bed resized')
      const t = textOf(back.simpledraw, 't-TkItem0001')
      check(t.content === 'W {w} L {l} H {h} A {a}' && t.reference === 'i-TkBed00001', `a label left alone lost its template: ${show(t)}`)
      // Another tool edits the label: its text wins, and the tokens are gone.
      const edited = ofpOf(r)
      const l = (edited.labels as JsonObject[]).find(x => x.id === 't-TkItem0001')!
      l.text = 'Bed'
      const back2 = importing(edited, 'the token drawing with a label edited')
      const t2 = textOf(back2.simpledraw, 't-TkItem0001')
      check(t2.content === 'Bed' && t2.reference === undefined, `the edited label is ${show(t2)}, expected its new text and no reference`)
      check(back2.notes.changed.includes('t-TkItem0001'), `the edited label is not listed as changed: ${show(back2.notes.changed)}`)
    }
  }
}

// ---- Attached texts -------------------------------------------------------------------

// A bed at (1, 2); a label attached 0.5 m right and 1 m below its centre, its
// stored position the one the load gives; one whose stored position is stale; one
// attached at the centre; a sofa of no width (no core form) with a label attached;
// and a label whose `params` are not numbers.
function attachedDrawing (): JsonObject {
  return drawing({
    items: [bed('i-AtBed00001', 1, 2), { ...bed('i-AtFlat0001', -3, -3), itemType: 'sofa', width: 0 }],
    texts: [
      text('t-AtLabel001', 1.5, 1, 'Bed', { attachment: attach('i-AtBed00001', 0.5, -1), reference: 'i-AtBed00001' }),
      text('t-AtStale001', 9, 9, 'Stale', { attachment: attach('i-AtBed00001', 0, 0.25) }),
      text('t-AtZero0001', 1, 2, 'Centre', { attachment: attach('i-AtBed00001', 0, 0) }),
      text('t-AtFlat0001', -3, -2, 'Sofa', { attachment: attach('i-AtFlat0001', 0, 1) }),
      text('t-AtParams01', 4, 4, 'Params', { attachment: { ...attach('i-AtBed00001', 0, 0), params: { x: 'a', y: 0 } } })
    ]
  })
}

function attachedDerivedPosition (): Case {
  return {
    id: 'texts/attached-derived-position',
    run () {
      const r = roundTrip('the attached-texts drawing', attachedDrawing())
      // Attached: no position; the position drawn, item plus params, is derived.
      const expect = (id: string, attachment: JsonObject, at: [number, number]): void => {
        const l = labelOf(r, id)
        check(l.position === undefined, `${id} has a position, ${show(l.position)}`)
        sameJson(`${id}'s attachment`, l.attachment, attachment)
        sameJson(`${id}'s derived position`, isJsonObject(l.derived) ? l.derived.position : undefined, at)
      }
      expect('t-AtLabel001', { element: 'i-AtBed00001', offset: [0.5, -1] }, [1.5, 1])
      expect('t-AtStale001', { element: 'i-AtBed00001', offset: [0, 0.25] }, [1, 2.25])
      expect('t-AtZero0001', { element: 'i-AtBed00001' }, [1, 2])
      // Not attached in core: an item with no core form, and `params` the load does
      // not place the text by. Each is where it is drawn, its attachment in the
      // residue, and listed with other SimpleDraw-only detail.
      for (const [id, at] of [['t-AtFlat0001', [-3, -2]], ['t-AtParams01', [4, 4]]] as const) {
        const l = labelOf(r, id)
        check(l.attachment === undefined, `${id} is attached in core: ${show(l.attachment)}`)
        sameJson(`${id}'s position`, l.position, [...at])
        check(residueOf(l)?.set?.[`/${id}/attachment`] !== undefined, `${id}'s residue does not hold its attachment: ${show(residueOf(l))}`)
      }
      const other = catchAll(r)
      sameJson('other SimpleDraw-only detail', [...other].sort(), ['i-AtFlat0001', 't-AtFlat0001', 't-AtParams01'])
      // The stale copy is not read by the app, so it is not listed.
      check(!other.includes('t-AtStale001'), 'the stale position is listed')
      // While shapes are not converted, the partial export skips a text attached to
      // one, needing it, as it skips a door whose wall it skips.
      const oblong = { ...bed('i-AtOblong01', 5, 5), itemType: 'oblong' }
      const partial = partialExport(drawing({ items: [oblong], texts: [text('t-AtOnShape1', 5, 6, 'Shape', { attachment: attach('i-AtOblong01', 0, 1) })] }))
      sameJson('the text on a shape, in the partial export', partial.skipped, [{ id: 't-AtOnShape1', needs: 'i-AtOblong01' }])
      // Its reference comes back through the residue.
      check(residueOf(labelOf(r, 't-AtLabel001'))?.set?.['/t-AtLabel001/reference'] === 'i-AtBed00001', `t-AtLabel001's residue does not hold its reference: ${show(residueOf(labelOf(r, 't-AtLabel001')))}`)
    }
  }
}

// A bed at the origin and a label attached 0.5 m right and 1 m below it, with no
// colour, so that it carries a residue.
function movedDrawing (): JsonObject {
  const t = text('t-MvLabel001', 0.5, -1, 'Bed', { attachment: attach('i-MvBed00001', 0.5, -1) })
  delete t.color
  return drawing({ items: [bed('i-MvBed00001', 0, 0)], texts: [t] })
}

function attachedItemMoved (): Case {
  return {
    id: 'texts/attached-item-moved',
    run () {
      const input = movedDrawing()
      const r = roundTrip('the moved-item drawing', input)
      check(residueOf(labelOf(r, 't-MvLabel001')) !== undefined, 'the label carries no residue')
      const labelIn = (doc: JsonObject): JsonObject => (doc.labels as JsonObject[]).find(x => x.id === 't-MvLabel001')!
      const itemIn = (doc: JsonObject): JsonObject => (doc.items as JsonObject[]).find(x => x.id === 'i-MvBed00001')!

      // Another tool recomputes the label's derived position, or removes it: the
      // label is placed by its item and offset, and its residue still applies.
      for (const [what, change] of [
        ['a derived position moved', (d: JsonObject) => { labelIn(d).derived = { position: [7, 7] } }],
        ['the derived position removed', (d: JsonObject) => { delete labelIn(d).derived }]
      ] as const) {
        const doc = ofpOf(r)
        change(doc)
        const back = importing(doc, `the moved-item drawing with ${what}`)
        sameJson(`with ${what}, read back`, back.simpledraw, input)
        const problems = notesProblems(back.notes)
        if (problems.length > 0) fail(`with ${what}, the import noted ${problems.join('; ')}`)
      }

      // Another tool moves the bed to (2, 3): the label comes with it, to
      // (2.5, 2), still attached; the label's fingerprint reads the bed's position,
      // so its residue no longer applies and it is listed as changed.
      const doc = ofpOf(r)
      itemIn(doc).position = [2, 3]
      labelIn(doc).derived = { position: [2.5, 2] }
      const back = importing(doc, 'the moved-item drawing with its bed moved')
      const t = textOf(back.simpledraw, 't-MvLabel001')
      sameJson('the label after its bed moved', { x: t.x, y: t.y, attachment: t.attachment }, { x: 2.5, y: 2, attachment: attach('i-MvBed00001', 0.5, -1) })
      check(back.notes.changed.includes('t-MvLabel001'), `the label is not listed as changed: ${show(back.notes.changed)}`)

      // Another tool's label attached to its item, with no residue: placed at the
      // item's position plus the offset, attached as the item panel attaches one.
      const other: JsonObject = {
        openfloorplan: '0.0.1',
        views: [{ id: 'simpledraw.canvas', bounds: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }],
        defaultView: 'simpledraw.canvas',
        items: [{ id: 'i-OtBed00001', type: 'bed', position: [3, 4], width: 1.4, depth: 2 }],
        labels: [{ id: 't-OtLabel001', text: 'X', size: 0.2, attachment: { element: 'i-OtBed00001', offset: [1, -0.5] } }]
      }
      const imported = importing(other, 'another tool\'s attached label')
      const ot = textOf(imported.simpledraw, 't-OtLabel001')
      sameJson('another tool\'s attached label', { x: ot.x, y: ot.y, attachment: ot.attachment }, { x: 4, y: 3.5, attachment: attach('i-OtBed00001', 1, -0.5) })

      // Not converted yet, and listed so: a label that turns with its item, and one
      // attached to a wall.
      const turning = clone(other)
      ;((turning.labels as JsonObject[])[0].attachment as JsonObject).follows = 'positionAndRotation'
      const t1 = importOfp(turning)
      check(t1.ok && t1.notes.notConverted.some(n => n.id === 't-OtLabel001'), `a label that turns with its item is not listed as not converted: ${show(t1.ok ? t1.notes.notConverted : t1.reason)}`)
      const onWall = clone(other)
      onWall.walls = [{ id: 'w-1', start: [-2, 0], end: [2, 0] }]
      ;((onWall.labels as JsonObject[])[0].attachment as JsonObject).element = 'w-1'
      const t2 = importOfp(onWall)
      check(t2.ok && t2.notes.notConverted.some(n => n.id === 't-OtLabel001'), `a label attached to a wall is not listed as not converted: ${show(t2.ok ? t2.notes.notConverted : t2.reason)}`)
    }
  }
}

// ---- The texts fixture's residue entries ---------------------------------------------------

// The texts fixture's residue entries, worked out by hand: the text with tokens
// gives back its template and its reference (core holds the text they fill in);
// the text with no colour is rebuilt black, which is what SimpleDraw draws for
// it; the attached text is rebuilt exactly, as the item panel writes one.
const TEXTS_ENTRIES: Record<string, 'same encoding' | 'same value'> = {
  '/t-TxTokens01/content': 'same encoding',
  '/t-TxTokens01/reference': 'same encoding',
  '/t-TxNoColor1/color': 'same value'
}

function entriesDeclared (): Case {
  return {
    id: 'forward/texts/entries-declared',
    run (c: CaseContext) {
      // Every verdict every row gives, by entry.
      const verdicts = new Map<EntryFacts, Verdict[]>()
      const spying: Declaration[] = DECLARATIONS.map(d => ({
        ...d,
        declare (e: EntryFacts) {
          const v = d.declare(e)
          if (v !== undefined) verdicts.set(e, [...(verdicts.get(e) ?? []), v])
          return v
        }
      }))
      const r = exporting(c.readText(`${FORWARD}/texts.json`), 'the texts fixture', { declarations: spying })
      const got: Record<string, string> = {}
      for (const [e, vs] of verdicts) {
        if (e.where !== 'element') continue
        const pointer = formatPointer([e.id, ...e.path])
        const kinds = vs.filter(v => 'kind' in v)
        const reasons = vs.flatMap(v => ('notListed' in v ? [v.notListed] : []))
        check(kinds.length === 0, `${pointer} is declared under ${show(kinds)}`)
        const reason = reasons.find(x => x.startsWith('same encoding')) ?? reasons.find(x => x.startsWith('same value'))
        check(reason !== undefined, `${pointer} is declared only as ${show(reasons)}`)
        got[pointer] = reason.startsWith('same encoding') ? 'same encoding' : 'same value'
      }
      // Each entry the residues hold is one the cross-check was asked about.
      const held: string[] = []
      for (const l of labels(r)) {
        const res = residueOf(l)
        if (res !== undefined) held.push(...Object.keys(res.set ?? {}), ...(res.unset ?? []))
      }
      sameJson('the residue entries', [...held].sort(), Object.keys(TEXTS_ENTRIES).sort())
      sameJson('the entries declared', got, TEXTS_ENTRIES)
      const count = Object.values(got).filter(x => x === 'same encoding').length
      const oracle = c.readJson('test/expected/drawn-geometry/texts.json') as { sameEncoding: number }
      check(count === oracle.sameEncoding, `the texts fixture yields ${count} same-encoding entries; its oracle states ${oracle.sameEncoding}`)
      check(catchAll(r).length === 0, `other SimpleDraw-only detail lists ${show(catchAll(r))}`)
      c.count(count)
    }
  }
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    ...['m', 'cm', 'mm', 'in', 'ft'].map(tokenCase),
    attachedDerivedPosition(),
    attachedItemMoved(),
    entriesDeclared()
  ]
}
