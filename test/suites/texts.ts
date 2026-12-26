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
import { DECLARATIONS, type Declaration, type EntryFacts, type Verdict } from '../../src/simpledraw/report/declarations.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
import { formatPointer } from '../../src/util/pointer.ts'
import { ROOM_NAME_SIZE } from '../../packages/svg-renderer/src/draw/text.ts'
import { drawSdText } from '../oracles/drawn-sd.ts'
import { NotDrawn } from '../oracles/drawn-text.ts'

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
// with tokens that show as typed. The first door's and the window's
// `itemAttributes.width`, a copy the app does not read, differ from their width.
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
      li('li-TkDoor0001', 'door', 2, 0.9144, { ...door, width: 0.5 }),
      li('li-TkDoorTal', 'door', 4, 0.8, { ...door, height: 2.6 }),
      li('li-TkArch0001', 'door', 6, 1, { doorKind: 'arch', height: 0.05 }),
      li('li-TkWindow01', 'window', 9, 1.2, { offset: 0.15, width: 0.7 })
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
// Inches are metres / 0.0254 (1.23456 m is 48.6047 in, 0.6 m 23.6220 in, 2.4 m
// 94.4882 in, 0.1 m 3.9370 in, 1.2 m 47.2441 in), shown to 0.01 in, and to 0.001
// in feet and inches.
const UNIT_VALUES: Record<string, { w: string, l: string, door: string, doorH: string, tall: string, arch: string, win: string }> = {
  m: { w: '1.235 m', l: '0.6 m', door: '0.914 m', doorH: '2 m', tall: '2.4 m', arch: '0.1 m', win: '1.2 m' },
  cm: { w: '123.5 cm', l: '60 cm', door: '91.4 cm', doorH: '200 cm', tall: '240 cm', arch: '10 cm', win: '120 cm' },
  mm: { w: '1235 mm', l: '600 mm', door: '914 mm', doorH: '2000 mm', tall: '2400 mm', arch: '100 mm', win: '1200 mm' },
  in: { w: '48.6"', l: '23.62"', door: '36"', doorH: '80"', tall: '94.49"', arch: '3.94"', win: '47.24"' },
  ft: { w: '4\'-0.605"', l: '1\'-11.622"', door: '3\'-0"', doorH: '6\'-8"', tall: '7\'-10.488"', arch: '0\'-3.937"', win: '3\'-11.244"' }
}

// A bed of each width given, with a text showing its `{w}`. A width of 0 or less
// gives an item kept whole, whose sizes still fill tokens.
function widthsDrawing (units: string, widths: readonly number[]): JsonObject {
  return drawing({
    items: widths.map((w, i) => bed(`i-TkPin0000${i}`, 0, 2 * i, w, 1)),
    texts: widths.map((_, i) => text(`t-TkPin0000${i}`, 3, 2 * i, '{w}', { reference: `i-TkPin0000${i}` }))
  }, { units })
}

// Half-way values and the edges of each format, as a width and the text it shows,
// worked out by hand from the decimal written: a value half-way between two shown
// values shows the greater, whatever its sign. 0.0045 m is 4.5 thousandths, so
// 0.005 m; -0.0005 m is -0.5 thousandths, so 0 (no sign on 0); 1.0005 m and
// 1.2345 m likewise; 0.0015 m is 0.15 cm, so 0.2 cm; 0.0045 m is 4.5 mm; 0.000635 m
// is 0.025 in, so 0.03 in, and -0.000635 m -0.025 in, so -0.02 in; 0.0003175 m is
// 0.0125 in, so 0'-0.013", and -0.0003175 m -0'-0.012"; 0.3047873 m is 11.9995 in,
// which shows as 12 in, so 1'-0"; 0.1651 m is 6.5 in, 0'-6.5"; -0.4572 m is -18 in,
// -1'-6"; -0.3 m is -11.811 in, so -0'-11.811". Every half-way value here is
// half-way in binary too: the value in the unit times 10 to the places is a double
// ending in .5.
const HALF_WAY: Record<string, readonly (readonly [number, string])[]> = {
  m: [[0.0045, '0.005 m'], [1.0005, '1.001 m'], [1.2345, '1.235 m'], [-0.0005, '0 m']],
  cm: [[0.0015, '0.2 cm'], [-0.0005, '0 cm']],
  mm: [[0.0045, '5 mm'], [-0.0005, '0 mm']],
  in: [[0.000635, '0.03"'], [-0.000635, '-0.02"'], [0.1651, '6.5"'], [0.9144, '36"']],
  ft: [[0.0003175, '0\'-0.013"'], [-0.0003175, '-0\'-0.012"'], [0.3047873, '1\'-0"'], [0.1651, '0\'-6.5"'], [-0.4572, '-1\'-6"'], [-0.3, '-0\'-11.811"']]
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

      const halfWay = HALF_WAY[units]
      const hr = roundTrip(`the ${units} half-way drawing`, widthsDrawing(units, halfWay.map(([w]) => w)))
      halfWay.forEach(([w, shown], i) => {
        const got = labelOf(hr, `t-TkPin0000${i}`).text
        check(got === shown, `${units}: a width of ${w} m shows as ${show(got)}, expected ${show(shown)}`)
      })

      if (units !== 'm') return

      // A `units` value outside the five shows metres.
      const yards = roundTrip('the token drawing in yards', tokenDrawing('yd'))
      const yd = labelOf(yards, 't-TkItem0001').text
      check(yd === 'W 1.235 m L 0.6 m H 0.6 m A {a}', `in yards, t-TkItem0001's text is ${show(yd)}`)
      // A door of any kind shows its height clamped to at least 0.1 m, so a hinged
      // door 0.05 m tall shows 0.1 m; a reference of "" names nothing, so the text
      // shows as typed, escapes and all.
      const low = tokenDrawing('m')
      const tal = ((low.data as JsonObject).lineItems as JsonObject[]).find(x => x.id === 'li-TkDoorTal')!
      ;(tal.itemAttributes as JsonObject).height = 0.05
      ;((low.data as JsonObject).texts as JsonObject[]).push(text('t-TkEmptyRf1', 0, 13, '{w} \\{w}', { reference: '' }))
      const lr = roundTrip('the token drawing with a low door', low)
      check(labelOf(lr, 't-TkDoorTal1').text === '0.1 m', `a door 0.05 m tall shows ${show(labelOf(lr, 't-TkDoorTal1').text)}`)
      check(labelOf(lr, 't-TkEmptyRf1').text === '{w} \\{w}', `a text whose reference is "" shows ${show(labelOf(lr, 't-TkEmptyRf1').text)}`)

      // A reference to a wall or a point resolves as missing: tokens show as typed,
      // `\{` shows `{` and `\\` shows `\`, and a backslash before anything else, or
      // at the end, stays. A reference to a text, or one that is not a string, is
      // removed on load, so that text shows exactly as typed.
      const typed = '{w} \\{w} \\\\ a\\b \\'
      const refs = tokenDrawing('m')
      ;((refs.data as JsonObject).texts as JsonObject[]).push(
        text('t-TkRefWall1', 0, 14, typed, { reference: 'l-TkWall0001' }),
        text('t-TkRefPnt01', 0, 15, typed, { reference: 'p-TkStart001' }),
        text('t-TkRefText1', 0, 16, typed, { reference: 't-TkItem0001' }),
        text('t-TkRefNum01', 0, 17, typed, { reference: 5 }),
        // The load drops drafts before it checks references, so a reference to a draft
        // text names no text: it stays, and resolves as missing.
        text('t-TkRefDraft1', 0, 18, typed, { reference: 't-TkDraftTxt1' }),
        text('t-TkDraftTxt1', 0, 19, 'draft', { draft: true })
      )
      // The draft text is dropped as the app drops it; everything else comes back.
      const refsBack = JSON.parse(JSON.stringify(refs)) as JsonObject
      ;(refsBack.data as JsonObject).texts = ((refsBack.data as JsonObject).texts as JsonObject[]).filter(x => x.id !== 't-TkDraftTxt1')
      const rr = roundTrip('the token drawing with references to other elements', refs, refsBack)
      for (const [id, shown] of [['t-TkRefWall1', '{w} {w} \\ a\\b \\'], ['t-TkRefPnt01', '{w} {w} \\ a\\b \\'], ['t-TkRefText1', typed], ['t-TkRefNum01', typed]] as const) {
        check(labelOf(rr, id).text === shown, `${id} shows ${show(labelOf(rr, id).text)}, expected ${show(shown)}`)
      }
      check(catchAll(rr).length === 0, `references to other elements: catch-all ${show(catchAll(rr))}`)
      check(labelOf(rr, 't-TkRefDraft1').text === '{w} {w} \\ a\\b \\', `a reference to a draft text shows ${show(labelOf(rr, 't-TkRefDraft1').text)}, as one to a wall does`)
      check(residueOf(labelOf(rr, 't-TkRefDraft1'))?.set?.['/t-TkRefDraft1/reference'] === 't-TkDraftTxt1', `a reference to a draft text is not kept: ${show(residueOf(labelOf(rr, 't-TkRefDraft1')))}`)
      check(!labels(rr).some(x => x.id === 't-TkDraftTxt1'), 'the draft text was converted')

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

      // Another tool changes the element a label's tokens read, or what has its id,
      // and leaves the label alone, so that the template would show other tokens as
      // typed than the label does: fewer, where the element now fills a token the
      // label showed as typed, or more, where it no longer fills one the label showed
      // filled in. The label's text comes back as typed instead, with no reference,
      // and is listed as a label whose sizes are now fixed text, not as changed.
      const items = (d: JsonObject): JsonObject[] => d.items as JsonObject[]
      const openings = (d: JsonObject): JsonObject[] => d.openings as JsonObject[]
      const remade = (d: JsonObject, id: string, kind: string): void => {
        const o = openings(d).find(x => x.id === id)!
        for (const k of Object.keys(o)) if (!['id', 'wall', 'position', 'width', 'anchor'].includes(k)) delete o[k]
        o.kind = kind
      }
      const itemText = `W ${v.w} L ${v.l} H ${v.l} A {a}`
      const doorText = `D ${v.door} x ${v.doorH} {l}`
      const windowText = `${v.win} {h} {w} \\ {w`
      for (const [what, change, id, want] of [
        ['its bed deleted', (d: JsonObject) => { d.items = items(d).filter(x => x.id !== 'i-TkBed00001') }, 't-TkItem0001', itemText],
        ['its bed given another id', (d: JsonObject) => { items(d).find(x => x.id === 'i-TkBed00001')!.id = 'i-TkBedOther' }, 't-TkItem0001', itemText],
        ['its door deleted', (d: JsonObject) => { d.openings = openings(d).filter(x => x.id !== 'li-TkDoor0001') }, 't-TkDoor0001', doorText],
        ['its door made a window', (d: JsonObject) => { remade(d, 'li-TkDoor0001', 'window') }, 't-TkDoor0001', doorText],
        // A door fills the `{h}` the window's label shows as typed.
        ['its window made a door', (d: JsonObject) => { remade(d, 'li-TkWindow01', 'door') }, 't-TkWindow01', windowText],
        // The reference named nothing, so the label shows `{w}` as typed; a bed now
        // has that id and would fill it.
        ['a bed given the id its reference names', (d: JsonObject) => {
          const { extensions: _, ...b } = items(d).find(x => x.id === 'i-TkBed00001')!
          items(d).push({ ...b, id: 'i-TkNothere1' })
        }, 't-TkMissing1', '{w} {']
      ] as const) {
        const doc = ofpOf(r)
        change(doc)
        const b = importing(doc, `the token drawing with ${what}`)
        const t = textOf(b.simpledraw, id)
        check(t.content === want && t.reference === undefined, `with ${what}, ${id} is ${show({ content: t.content, reference: t.reference })}, expected ${show(want)} and no reference`)
        check(b.notes.sizesFixed.includes(id), `with ${what}, ${id} is not listed with sizes now fixed: ${show(b.notes.sizesFixed)}`)
        check(!b.notes.changed.includes(id), `with ${what}, ${id} is listed as changed: ${show(b.notes.changed)}`)
      }
      // Such a label keeps its other residue entries (here a colour OFP cannot
      // hold), and the report says what happened to it.
      const red = roundTrip('a red label naming a bed', drawing({
        items: [bed('i-TkRed00001', 0, 0)],
        texts: [text('t-TkRed00001', 0, 2, 'Bed {w}', { reference: 'i-TkRed00001', color: 'red' })]
      }))
      const rd = ofpOf(red)
      rd.items = []
      const rb = importOfp(rd)
      if (!rb.ok) fail(`a red label with its bed deleted: the import failed: ${rb.reason}`)
      const rt = textOf(rb.simpledraw, 't-TkRed00001')
      sameJson('a red label with its bed deleted', { content: rt.content, reference: rt.reference ?? null, color: rt.color ?? null }, { content: 'Bed 1.4 m', reference: null, color: 'red' })
      const fixedLine = '  1 label whose sizes are now fixed text, because the element it read was changed or removed\n      t-TkRed00001\n'
      check(rb.reportText.includes(fixedLine) && !rb.reportText.includes('changed by another tool'), `a red label with its bed deleted is reported as:\n${rb.reportText}`)
      // An import of a file the export has just written must not note such a label.
      check(notesProblems(rb.notes).some(p => p.startsWith('sizesFixed')), `a label whose sizes are now fixed is not a problem for the write-time check: ${show(notesProblems(rb.notes))}`)
      // A template that fills no token shows the label's text with or without its
      // element, so it comes back with its bed deleted.
      const gone = ofpOf(r)
      gone.items = items(gone).filter(x => x.id !== 'i-TkBed00001')
      const bg = importing(gone, 'the token drawing with its bed deleted')
      const tu = textOf(bg.simpledraw, 't-TkUnknown1')
      check(tu.content === '{x}{sl}{wl}{W}' && tu.reference === 'i-TkBed00001' && !bg.notes.changed.includes('t-TkUnknown1') && !bg.notes.sizesFixed.includes('t-TkUnknown1'),
        `with its bed deleted, t-TkUnknown1 is ${show(tu)}, listed: ${show([bg.notes.changed, bg.notes.sizesFixed])}`)
      // A template naming a shape kept whole in the file residue (here a bed of no
      // width, kept whole, which the file is then edited to make an oblong) is left
      // as its residue gives it: a shape's tokens come with the shapes.
      const held = roundTrip('a text naming an item kept whole', widthsDrawing('m', [-1]))
      const hd = ofpOf(held)
      const entry = ((hd.extensions as JsonObject).simpledraw as JsonObject).elements as JsonObject[]
      entry[0].itemType = 'oblong'
      entry[0].width = 1
      const hl = (hd.labels as JsonObject[])[0]
      ;(residueOf(hl)!.set as JsonObject)['/t-TkPin00000/content'] = 'A {a}'
      const hb = importOfp(hd)
      const ht = hb.ok ? textOf(hb.simpledraw, 't-TkPin00000') : undefined
      check(ht !== undefined && ht.content === 'A {a}' && ht.reference === 'i-TkPin00000', `a template naming a shape kept whole: ${show(hb.ok ? ht : hb.reason)}`)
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
      // The sofa of no width is an item drawn differently.
      const other = catchAll(r)
      sameJson('other SimpleDraw-only detail', [...other].sort(), ['t-AtFlat0001', 't-AtParams01'])
      sameJson('items drawn differently', r.report.sections[1].lines.filter(l => l.text === '1 item drawn differently').flatMap(l => l.ids ?? []), ['i-AtFlat0001'])
      // The stale copy is not read by the app, so it is not listed.
      check(!other.includes('t-AtStale001'), 'the stale position is listed')
      // An item that shows its measurements converts, and with it a text attached to it.
      const measured = { ...bed('i-AtMeasure1', 5, 5), measurements: {} }
      const onMeasured = exporting(drawing({ items: [measured], texts: [text('t-AtOnMeasur', 5, 6, 'Bed', { attachment: attach('i-AtMeasure1', 0, 1) })] }), 'a text on an item that shows its measurements')
      sameJson('the text on an item that shows its measurements', labelOf(onMeasured, 't-AtOnMeasur').attachment, { element: 'i-AtMeasure1', offset: [0, 1] })
      // Its reference comes back through the residue.
      check(residueOf(labelOf(r, 't-AtLabel001'))?.set?.['/t-AtLabel001/reference'] === 'i-AtBed00001', `t-AtLabel001's residue does not hold its reference: ${show(residueOf(labelOf(r, 't-AtLabel001')))}`)

      // A text whose `deps` names an item the drawing lacks loses its attachment on
      // loading and stays where it is stored, (5, 5), not at the bed plus `params`
      // (1, 1): the label is written there, unattached, and the import gives back
      // the text as loaded.
      const stale = drawing({
        items: [bed('i-AtBed00002', 0, 0)],
        texts: [text('t-AtDeps0001', 5, 5, 'Deps', { attachment: { ...attach('i-AtBed00002', 1, 1), deps: ['i-AtBed00002', 'i-AtGone0001'] } })]
      })
      const loaded = clone(stale)
      delete ((loaded.data as JsonObject).texts as JsonObject[])[0].attachment
      const sr = roundTrip('a text whose dependency is missing', stale, loaded)
      const sl = labelOf(sr, 't-AtDeps0001')
      sameJson('the text whose dependency is missing', { position: sl.position, attachment: sl.attachment ?? null }, { position: [5, 5], attachment: null })

      // An attachment of a kind other than `centerOffset`, or of no kind, is kept by
      // the load and does nothing: the text stays at its stored position (here not
      // the bed plus `params`), unattached in core, and the attachment is not read,
      // so not listed.
      const kinds = drawing({
        items: [bed('i-AtBed00003', 0, 0)],
        texts: [
          text('t-AtKind0001', 3, 4, 'Other', { attachment: { ...attach('i-AtBed00003', 0, 1), kind: 'other' } }),
          text('t-AtKind0002', 5, 6, 'None', { attachment: (({ kind: _, ...a }) => a)(attach('i-AtBed00003', 0, 2)) })
        ]
      })
      const kr = roundTrip('attachments of other kinds', kinds)
      sameJson('other SimpleDraw-only detail, attachments of other kinds', [...catchAll(kr)].sort(), [])
      for (const [id, at] of [['t-AtKind0001', [3, 4]], ['t-AtKind0002', [5, 6]]] as const) {
        const l = labelOf(kr, id)
        sameJson(`${id} as drawn`, { position: l.position, attachment: l.attachment ?? null }, { position: [...at], attachment: null })
      }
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
      // (2.5, 2), still attached. SimpleDraw places an attached text from its item
      // whatever it stores, so the label's fingerprint does not read where the bed
      // is: its residue still applies (it gives back the absent colour), and the
      // label is not listed as changed.
      const doc = ofpOf(r)
      itemIn(doc).position = [2, 3]
      labelIn(doc).derived = { position: [2.5, 2] }
      const back = importing(doc, 'the moved-item drawing with its bed moved')
      const t = textOf(back.simpledraw, 't-MvLabel001')
      sameJson('the label after its bed moved', { x: t.x, y: t.y, attachment: t.attachment, color: t.color ?? null }, { x: 2.5, y: 2, attachment: attach('i-MvBed00001', 0.5, -1), color: null })
      check(!back.notes.changed.includes('t-MvLabel001'), `the label is listed as changed: ${show(back.notes.changed)}`)

      // Another tool adds a view, or a worktop, with the bed's id. An attachment
      // names the first element with its id, views taken before items and items
      // before worktops: under a view the attachment names something that is not an
      // element, which the repairs treat as missing, so the label is placed at its
      // derived position, unattached; under a worktop it stays attached to the bed.
      const viewed = ofpOf(r)
      viewed.views = [...(viewed.views as JsonObject[]), { id: 'i-MvBed00001' }]
      const vb = importing(viewed, 'the moved-item drawing with a view of the bed\'s id')
      const keys = vb.notes.repairs.filter(x => x.refs.some(y => y.id === 't-MvLabel001')).map(x => x.key)
      sameJson('with a view of the bed\'s id, the repairs', keys, ['reference-wrong-type', 'label-target-placed'])
      const vt = textOf(vb.simpledraw, 't-MvLabel001')
      sameJson('with a view of the bed\'s id, the label', { x: vt.x, y: vt.y, attachment: vt.attachment ?? null }, { x: 0.5, y: -1, attachment: null })
      const topped = ofpOf(r)
      topped.worktops = [{ id: 'i-MvBed00001', polygon: { outer: [[3, 3], [4, 3], [4, 4], [3, 4]] }, elevation: 0.9 }]
      const tb = importing(topped, 'the moved-item drawing with a worktop of the bed\'s id')
      const tt = textOf(tb.simpledraw, 't-MvLabel001')
      sameJson('the label with a worktop of the bed\'s id', { x: tt.x, y: tt.y, attachment: tt.attachment }, { x: 0.5, y: -1, attachment: attach('i-MvBed00001', 0.5, -1) })
      check(!tb.notes.notConverted.some(n => n.id === 't-MvLabel001'), `with a worktop of the bed's id, the label is listed as not converted: ${show(tb.notes.notConverted)}`)

      // The item panel's label, attached to its bed and naming it, with a token:
      // when another tool moves the bed, or resizes it, the template and the
      // reference come back, and SimpleDraw fills in the bed's width.
      const panel = drawing({
        items: [bed('i-PnBed00001', 0, 0)],
        texts: [text('t-PnLabel001', 0.5, -1, 'Bed {w}', { attachment: attach('i-PnBed00001', 0.5, -1), reference: 'i-PnBed00001' })]
      })
      const pr = roundTrip('the item panel\'s label', panel)
      check(labelOf(pr, 't-PnLabel001').text === 'Bed 1.4 m', `the item panel's label shows ${show(labelOf(pr, 't-PnLabel001').text)}`)
      for (const [what, change, at] of [
        ['moved', (it: JsonObject) => { it.position = [2, 3] }, [2.5, 2]],
        ['resized', (it: JsonObject) => { it.width = 2 }, [0.5, -1]]
      ] as const) {
        const d = ofpOf(pr)
        change((d.items as JsonObject[])[0])
        const b = importing(d, `the item panel's label with its bed ${what}`)
        const pt = textOf(b.simpledraw, 't-PnLabel001')
        sameJson(`the item panel's label with its bed ${what}`, { content: pt.content, reference: pt.reference ?? null, x: pt.x, y: pt.y }, { content: 'Bed {w}', reference: 'i-PnBed00001', x: at[0], y: at[1] })
        check(!b.notes.changed.includes('t-PnLabel001'), `with its bed ${what}, the item panel's label is listed as changed`)
      }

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

      // A label that turns with its item moves with it as SimpleDraw's does, the
      // turning lost and listed; one attached to a wall is placed at the wall's
      // midpoint plus its offset, the attachment lost and listed.
      const turning = clone(other)
      ;((turning.labels as JsonObject[])[0].attachment as JsonObject).follows = 'positionAndRotation'
      const t1 = importOfp(turning)
      const lineKeys = (r: typeof t1): string[] => (r.ok ? r.notes.lines.filter(l => l.id === 't-OtLabel001').map(l => l.key) : [])
      check(t1.ok && t1.notes.notConverted.length === 0 && show(lineKeys(t1)) === show(['label-turns']) && jsonEqual(textOf(t1.simpledraw, 't-OtLabel001').attachment, attach('i-OtBed00001', 1, -0.5)),
        `a label that turns with its item: ${show(t1.ok ? { notConverted: t1.notes.notConverted, lines: lineKeys(t1), text: textOf(t1.simpledraw, 't-OtLabel001') } : t1.reason)}`)
      const onWall = clone(other)
      onWall.walls = [{ id: 'w-1', start: [-2, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1 }]
      ;((onWall.labels as JsonObject[])[0].attachment as JsonObject).element = 'w-1'
      const t2 = importOfp(onWall)
      const t2Text = t2.ok ? textOf(t2.simpledraw, 't-OtLabel001') : {}
      const t2Move = t2.ok ? t2.notes.canvas.move : [0, 0]
      check(t2.ok && t2.notes.notConverted.length === 0 && show(lineKeys(t2)) === show(['label-attachment']) && t2Text.attachment === undefined &&
        Math.abs((t2Text.x as number) - t2Move[0] - 1) <= 0.00005 && Math.abs((t2Text.y as number) - t2Move[1] + 0.5) <= 0.00005,
        `a label attached to a wall: ${show(t2.ok ? { notConverted: t2.notes.notConverted, lines: lineKeys(t2), text: t2Text, move: t2Move } : t2.reason)}`)
      // A label whose item another tool deleted: with no derived position it is
      // dropped, with its reason; with one, it is placed there, unattached.
      const dangling = clone(other)
      dangling.items = []
      const t3 = importOfp(dangling)
      check(t3.ok && t3.notes.notConverted.length === 0 && textsOf(t3.simpledraw).length === 0 &&
        show(t3.notes.droppedElements.map(d => [d.id, d.reason])) === show([['t-OtLabel001', 'attached to an element that does not exist, with no derived position']]),
        `a label whose item is gone: ${show(t3.ok ? { notConverted: t3.notes.notConverted, dropped: t3.notes.droppedElements, texts: textsOf(t3.simpledraw) } : t3.reason)}`)
      ;(dangling.labels as JsonObject[])[0].derived = { position: [1, 2] }
      const t3b = importOfp(dangling)
      const placed = t3b.ok ? textsOf(t3b.simpledraw) : []
      check(t3b.ok && placed.length === 1 && placed[0].x === 1 && placed[0].y === 2 && placed[0].attachment === undefined &&
        t3b.notes.repairs.some(x => x.key === 'label-target-placed' && x.refs.some(y => y.id === 't-OtLabel001')),
        `a label whose item is gone, with a derived position: ${show(t3b.ok ? { repairs: t3b.notes.repairs, texts: placed } : t3b.reason)}`)
      // A label attached to an item hosted on a wall follows the item to where its
      // wall places it: 1 m along w-1 from its start, (-1, 0), and out from the left
      // face by its 0.1 m and half the basin's 0.4 m depth, (-1, 0.3); plus the
      // offset, (0, -0.2), in the input's frame.
      const hosted = clone(other)
      hosted.walls = [{ id: 'w-1', start: [-2, 0], end: [2, 0], leftWidth: 0.1, rightWidth: 0.1 }]
      hosted.items = [{ id: 'i-OtBed00001', type: 'basin', width: 0.5, depth: 0.4, host: { wall: 'w-1', position: 1, face: 'left' } }]
      let t4: ReturnType<typeof importOfp>
      try {
        t4 = importOfp(hosted)
      } catch (e) {
        fail(`a label on a hosted item stopped the import: ${String(e)}`)
      }
      const t4Text = t4.ok ? textOf(t4.simpledraw, 't-OtLabel001') : {}
      const t4Move = t4.ok ? t4.notes.canvas.move : [0, 0]
      check(t4.ok && t4.notes.notConverted.length === 0 && jsonEqual(t4Text.attachment, attach('i-OtBed00001', 1, -0.5)) &&
        Math.abs((t4Text.x as number) - t4Move[0]) <= 0.00005 && Math.abs((t4Text.y as number) - t4Move[1] + 0.2) <= 0.00005,
        `a label on a hosted item: ${show(t4.ok ? { notConverted: t4.notes.notConverted, text: t4Text, move: t4Move } : t4.reason)}`)
      // `follows: "position"` written out is the default: the label converts.
      const follows = clone(other)
      ;((follows.labels as JsonObject[])[0].attachment as JsonObject).follows = 'position'
      const t5 = importing(follows, 'another tool\'s label that follows its item\'s position')
      const ft = textOf(t5.simpledraw, 't-OtLabel001')
      sameJson('a label that follows its item\'s position', { x: ft.x, y: ft.y, attachment: ft.attachment }, { x: 4, y: 3.5, attachment: attach('i-OtBed00001', 1, -0.5) })
      // A level with the item's id comes first in OFP's order of lists, so the
      // attachment names a level, which is not an element: the repairs treat it as
      // missing, and the label, with no derived position, is dropped.
      const level = clone(other)
      level.levels = [{ id: 'i-OtBed00001', name: 'Ground' }]
      const t6 = importOfp(level)
      const t6keys = t6.ok ? t6.notes.repairs.filter(x => x.refs.some(y => y.id === 't-OtLabel001')).map(x => x.key) : []
      check(t6.ok && !t6.notes.notConverted.some(n => n.id === 't-OtLabel001') && show(t6keys) === show(['reference-wrong-type', 'label-target-dropped']),
        `a label whose id names a level and an item: ${show(t6.ok ? { notConverted: t6.notes.notConverted, repairs: t6keys } : t6.reason)}`)
      // An offset that takes the text past the largest number is named as the
      // label's attachment.
      const huge = clone(other)
      ;(huge.items as JsonObject[])[0].position = [1.7e308, 0]
      ;((huge.labels as JsonObject[])[0].attachment as JsonObject).offset = [1.7e308, 0]
      const t7 = importOfp(huge)
      check(!t7.ok && t7.reason.includes('t-OtLabel001\'s attachment is too large'), `an offset past the largest number: ${show(t7.ok ? 'imported' : t7.reason)}`)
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

const O5_FILE = 'test/expected/tokens/area-and-perimeter.json'
const ANSWER_105_FILE = 'test/expected/tokens/area-and-perimeter-answer-105.json'

interface TokenOracleCase { id: string, o5?: string, shape: JsonObject, text: JsonObject, units?: JsonObject, expected: string | null, source?: string }

// One oracle case with a figure: one shape and one text naming it, in the case's units.
// The export writes exactly the figure and does not list the text, and the drawn-text
// oracle draws it too.
function tokenOracleCase (k: TokenOracleCase): void {
  const file = drawing({ items: [clone(k.shape)], texts: [clone(k.text)] })
  delete file.units
  if (k.units?.units !== undefined) file.units = k.units.units
  if (k.units?.legacyText !== undefined) file.legacyText = k.units.legacyText
  const id = k.text.id as string
  const r = exporting(clone(file), k.id)
  const shown = labelOf(r, id).text
  let drawn: string | undefined
  try { drawn = drawSdText(clone(file), id).lines.join('\n') } catch (e) { if (!(e instanceof NotDrawn)) throw e }
  check(shown === k.expected, `${k.id}: the export writes ${show(shown)}, the oracle ${show(k.expected)}`)
  check(!catchAll(r).includes(id), `${k.id}: settled, but the export lists it`)
  check(drawn === k.expected, `${k.id}: the drawn-text oracle draws ${show(drawn)}, the oracle ${show(k.expected)}`)
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      // Area and perimeter tokens as SimpleDraw shows them, none of them listed. The
      // area's unit is the largest of the drawing's family in which it is at least 0.1
      // (metric) or 1 (imperial), else the smallest, with a space before it in both; its
      // decimals are chosen after rounding at the precision each would print, in that
      // unit (9.996 m² is 10.0 m², 99.96 m² is 100 m²). A rounded rectangle, a grid, a
      // whole ellipse (Ramanujan's second approximation for its perimeter, not its true
      // length) and a partial one (Simpson's arc; filled, the segment and its chord;
      // unfilled, no area and the arc alone) are worked out as SimpleDraw does, and start
      // and end the same show both as typed. A sweep is |end − start|, capped at 360: a
      // whole number of turns is whole; a clockwise one is positive; past 360 and not
      // whole, it is a partial one of 360, so unfilled it has no area, and its perimeter
      // is Simpson's arc (4000 m for the flat ellipse, where Ramanujan's is 3998.391 m).
      id: 'tokens/area-and-perimeter',
      run (c) {
        const shape = (type: string, width: number, length: number, attrs: JsonObject = {}): JsonObject =>
          ({ id: 'i-ApShape001', type: 'item', itemType: type, x: 0, y: 0, angle: 0, draft: false, width, length, itemAttributes: { lineWidth: 0.01, strokeColor: '#000000', fillOpacity: 0, ...attrs } })
        for (const [what, units, el, want, listed, typed] of [
          ['mm²', 'm', shape('oblong', 0.0031, 0.0031), 'A 9.61 mm² P 0.012 m', false],
          ['cm², just in', 'm', shape('oblong', 0.01, 0.01), 'A 1.00 cm² P 0.04 m', false],
          ['cm²', 'm', shape('oblong', 0.1, 0.5), 'A 500 cm² P 1.2 m', false],
          ['m², just in', 'm', shape('oblong', 0.5, 0.2), 'A 0.10 m² P 1.4 m', false],
          ['m², large', 'm', shape('oblong', 200, 400), 'A 80000 m² P 1200 m', false],
          ['km²', 'm', shape('oblong', 300, 400), 'A 0.12 km² P 1400 m', false],
          ['in²', 'ft', shape('oblong', 0.032258, 1), `A 50.0 in² P 6'-9.28"`, false],
          ['ft²', 'ft', shape('oblong', 0.09290304, 20), `A 20.0 ft² P 131'-10.118"`, false],
          ['mi²', 'in', shape('oblong', 2589988.110336, 2), 'A 2.00 mi² P 203936229.16"', false],
          ['an imperial perimeter alone', 'ft', shape('oblong', 0.09290304, 20), `P 131'-10.118"`, false, 'P {p}'],
          ['9.996 m², rounding up to 10, so 1 decimal', 'm', shape('oblong', 1, 9.996), 'A 10.0 m² P 21.992 m', false],
          ['9.994 m², 2 decimals', 'm', shape('oblong', 1, 9.994), 'A 9.99 m² P 21.988 m', false],
          ['99.96 m², rounding up to 100, so none', 'm', shape('oblong', 1, 99.96), 'A 100 m² P 201.92 m', false],
          ['99.94 m², 1 decimal', 'm', shape('oblong', 1, 99.94), 'A 99.9 m² P 201.88 m', false],
          ['100,000 m²', 'm', shape('oblong', 1000, 100), 'A 0.10 km² P 2200 m', false],
          ['101,000 m²', 'm', shape('oblong', 1000, 101), 'A 0.10 km² P 2202 m', false],
          ['a whole turn from 10° to 370°', 'm', shape('ellipse', 2, 2, { angleStart: 10, angleEnd: 370 }), 'A 3.14 m² P 6.283 m', false],
          ['a whole turn from 10° to 370°, flat', 'm', shape('ellipse', 2000, 0.002, { angleStart: 10, angleEnd: 370 }), 'A 3.14 m² P 3998.391 m', false],
          ['two whole turns', 'm', shape('ellipse', 2, 1, { angleStart: 0, angleEnd: 720 }), 'A 1.57 m² P 4.844 m', false],
          ['a whole turn from 0° to 360°', 'm', shape('ellipse', 2, 2, { angleStart: 0, angleEnd: 360 }), 'A 3.14 m² P 6.283 m', false],
          ['a rounded rectangle', 'm', shape('oblong', 2, 1, { cornerRadius: 0.25 }), 'A 1.95 m² P 5.571 m', false],
          ['a grid', 'm', shape('grid', 2, 1, { columns: 2, rows: 2 }), 'A 2.00 m² P 6 m', false],
          ['a whole ellipse', 'm', shape('ellipse', 2, 1), 'A 1.57 m² P 4.844 m', false],
          // So flat that Ramanujan's approximation is 1.6 m short of the true length, 4,000 m.
          ['a whole ellipse, very flat', 'm', shape('ellipse', 2000, 0.002), 'A 3.14 m² P 3998.391 m', false],
          ['half a circle, unfilled', 'm', shape('ellipse', 2, 2, { angleStart: 0, angleEnd: 180 }), 'A {a} P 3.142 m', false],
          ['half a circle, filled', 'm', shape('ellipse', 2, 2, { angleStart: 0, angleEnd: 180, fillOpacity: 1 }), 'A 1.57 m² P 5.142 m', false],
          ['start and end the same', 'm', shape('ellipse', 2, 2, { angleStart: 90, angleEnd: 90 }), 'A {a} P {p}', false],
          ['a sweep below 0', 'm', shape('ellipse', 2, 2, { angleStart: 0, angleEnd: -180, fillOpacity: 1 }), 'A 1.57 m² P 5.142 m', false],
          ['a sweep below 0, unfilled', 'm', shape('ellipse', 2, 2, { angleStart: 0, angleEnd: -180 }), 'A {a} P 3.142 m', false],
          ['a sweep past 360, unfilled', 'm', shape('ellipse', 2000, 0.002, { angleStart: 0, angleEnd: 450 }), 'A {a} P 4000 m', false],
          ['a sweep past 360, filled', 'm', shape('ellipse', 2000, 0.002, { angleStart: 0, angleEnd: 450, fillOpacity: 1 }), 'A 3.14 m² P 4000 m', false]
        ] as [string, string, JsonObject, string, boolean, string?][]) {
          const r = exporting(drawing({ items: [el], texts: [text('t-ApText0001', 5, 5, typed ?? 'A {a} P {p}', { reference: 'i-ApShape001' })] }, { units }), what)
          check(labelOf(r, 't-ApText0001').text === want, `${what}: ${show(labelOf(r, 't-ApText0001').text)}, not ${show(want)}`)
          check(catchAll(r).includes('t-ApText0001') === listed, `${what}: ${listed ? 'not ' : ''}listed as other detail`)
          c.count(1)
        }
      }
    },
    {
      // A room's text is drawn at an em of 0.2 m whatever its length, the size the
      // renderer draws a room's name at: its `fontSize`, put through SimpleDraw's
      // text size rule with its longest line, draws at 0.2, and the export's label has that `size`.
      // A name, a use standing in for one, and a name of two lines. A level's name
      // keeps its own `fontSize`.
      id: 'texts/room-name-size',
      run (c) {
        check(ROOM_NAME_SIZE === 0.2, `the renderer draws a room's name at ${ROOM_NAME_SIZE}`)
        const rooms: [string, JsonObject, string][] = [
          ['one letter', { name: 'B' }, 'B'],
          ['a short name', { name: 'Hall' }, 'Hall'],
          ['a long name', { name: 'Kitchen and dining room' }, 'Kitchen and dining room'],
          ['two lines', { name: 'Bed\nroom 2' }, 'Bed\nroom 2'],
          ['a use', { use: 'bathroom' }, 'bathroom']
        ]
        const file: JsonObject = {
          openfloorplan: '0.0.1',
          levels: [{ id: 'g', name: 'Ground', elevation: 0 }, { id: 'f', name: 'First', elevation: 3 }],
          walls: [{ id: 'w1', level: 'g', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }, { id: 'w2', level: 'f', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }],
          rooms: rooms.map(([, r], i) => ({ id: `r${i}`, level: 'g', point: [i + 0.5, 2], ...r }))
        }
        const sd = importing(file, 'rooms').simpledraw
        const back = exporting(sd, 'the imported rooms')
        for (const [what, , content] of rooms) {
          const t = textsOf(sd).find(x => x.content === content)
          if (t === undefined) fail(`${what}: no text ${show(content)}`)
          const em = drawn(t.fontSize as number, content)
          check(Math.abs(em - 0.2) < 1e-12, `${what}: fontSize ${show(t.fontSize)} draws at ${em}`)
          const label = labelOf(back, t.id as string)
          check(Math.abs((label.size as number) - 0.2) < 1e-12, `${what}: exported with size ${show(label.size)}`)
          c.count(1)
        }
        for (const name of ['Ground', 'First']) check(textsOf(sd).find(x => x.content === name)?.fontSize === 0.3, `level ${name}: ${show(textsOf(sd).find(x => x.content === name))}`)
      }
    },
    {
      // Area and perimeter tokens against an oracle written from answer 81 and the format
      // reference alone (test/expected/tokens/area-and-perimeter.json, copied in as its
      // author wrote it): each case one shape and one text naming it. Where the oracle
      // gives the text shown, the export writes exactly it and does not list the text, and
      // the drawn-text oracle draws it too. Where it leaves the figure open (`expected`
      // null), answer 105 has since settled it: exactly one case of the answer's oracle
      // file is that case, the same shape, text and units, and the check below holds it
      // to the answer's figure.
      id: 'oracle/tokens/area-and-perimeter',
      run (c) {
        const cases = c.readJson(O5_FILE) as TokenOracleCase[]
        const answered = c.readJson(ANSWER_105_FILE) as TokenOracleCase[]
        check(Array.isArray(cases) && cases.length === 95, `the oracle holds ${Array.isArray(cases) ? cases.length : 'no list of'} cases, not 95`)
        let settled = 0
        let open = 0
        for (const k of cases) {
          if (k.expected === null) {
            const by = answered.filter(x => x.o5 === k.id)
            check(by.length === 1, `${k.id}: open, and ${by.length} cases of answer 105's oracle settle it, not 1`)
            check(jsonEqual(by[0].shape, k.shape) && jsonEqual(by[0].text, k.text) && jsonEqual(by[0].units ?? null, k.units ?? null), `${k.id}: answer 105's case ${by[0].id} is not the same case`)
            open++
          } else {
            tokenOracleCase(k)
            settled++
          }
          c.count(1)
        }
        check(settled === 83, `${settled} cases settled, not 83`)
        check(open === 12, `${open} cases open, not 12`)
      }
    },
    {
      // Area and perimeter tokens against the cases taken from answer 105, each with the
      // answer's words (test/expected/tokens/area-and-perimeter-answer-105.json): O5's
      // twelve open cases, and what the answer settles beyond them (a clockwise sweep, a
      // sweep past 360 that is or is not a whole number of turns, filled and unfilled, and
      // the legacy font's `2`). Each is checked as O5's settled cases are.
      id: 'oracle/tokens/answer-105',
      run (c) {
        const cases = c.readJson(ANSWER_105_FILE) as TokenOracleCase[]
        check(Array.isArray(cases) && cases.length === 27, `the oracle holds ${Array.isArray(cases) ? cases.length : 'no list of'} cases, not 27`)
        for (const k of cases) {
          check(typeof k.source === 'string' && k.source.startsWith('answer 105('), `${k.id}: its source is not answer 105's words`)
          check(k.expected !== null, `${k.id}: open`)
          tokenOracleCase(k)
          c.count(1)
        }
        check(new Set(cases.flatMap(k => k.o5 ?? [])).size === 12, 'the cases do not cover O5\'s twelve open ones')
      }
    },
    ...['m', 'cm', 'mm', 'in', 'ft'].map(tokenCase),
    attachedDerivedPosition(),
    attachedItemMoved(),
    entriesDeclared()
  ]
}
