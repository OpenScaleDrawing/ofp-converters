// Reading a SimpleDraw file as the app loads it (DESIGN-NOTES.md, "Reading a
// SimpleDraw file"): sample 36's load view against one written by hand from the
// format's migration table; sample 38, written by an agent, loading with nothing
// repaired; one leading byte order mark; each migration and each silent repair on
// a small file; and the list of converted kinds against the build's step table.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { LANDED_OFP, LANDED_SIMPLEDRAW } from '../../src/simpledraw/landed.ts'
import { lineTracks } from '../../src/simpledraw/kinds.ts'
import { showsLength } from '../../src/simpledraw/sections/dimensions.ts'
import { LoadRefusedError, loadSimpleDraw, loadView, type LoadView } from '../../src/simpledraw/load.ts'
import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from '../../src/util/json.ts'
import { firstDifference } from '../../src/util/diff.ts'

const show = (v: unknown): string => JSON.stringify(v)

function same (what: string, got: Json, want: Json): void {
  if (!jsonEqual(got, want)) fail(`${what}: differs at ${show(firstDifference(got, want))}`)
}

const file = (data: JsonObject, extra: JsonObject = {}): JsonObject => ({ name: 'x', width: 10, height: 10, data, formatVersion: 4, ...extra })
const byId = (lv: LoadView, list: string, id: string): JsonObject | undefined =>
  ((lv.view.data as JsonObject)[list] as JsonObject[] | undefined)?.find(e => e.id === id)

export default function suite (s: SuiteContext): Case[] {
  const sample = (n: string): string => {
    const rel = samplePaths(s.root).get(n)
    if (rel === undefined) fail(`there is no sample ${n}`)
    return rel
  }
  return [
    {
      id: 'load-view/36',
      run (c) {
        const lv = loadSimpleDraw(c.readText(sample('36')))
        same('sample 36 as loaded', lv.view, c.readJson('test/expected/load-view/36.json') as Json)
        check(lv.removed.length === 0 && lv.attachmentsRemoved.length === 0, `the load removed ${show(lv.removed)}`)
        // Sample 29 is sample 36 loaded and saved by the app: every element the same.
        same('sample 36\'s elements as loaded, against sample 29\'s', lv.view.data as Json, (c.readJson(sample('29')) as JsonObject).data)
      }
    },
    {
      id: 'sample/38/loads',
      run (c) {
        const original = c.readJson(sample('38')) as Json
        const lv = loadSimpleDraw(c.readText(sample('38')))
        check(lv.removed.length === 0, `the load removes ${show(lv.removed)}`)
        check(lv.attachmentsRemoved.length === 0, `the load removes the attachments of ${show(lv.attachmentsRemoved)}`)
        check(lv.repairs.length === 0, `the load repairs ${show(lv.repairs)}`)
        check(show(lv.migrations) === show(['always']), `migrations ran: ${show(lv.migrations)}`)
        same('sample 38 as loaded', lv.view, original)
      }
    },
    {
      id: 'load/leading-bom',
      run (c) {
        const text = c.readText(sample('34'))
        const plain = exporting(text, 'sample 34')
        const bom = exporting('﻿' + text, 'sample 34 with a byte order mark')
        check(Buffer.from(plain.bytes).equals(Buffer.from(bom.bytes)), 'a leading byte order mark changed the output')
        for (const [what, t] of [['after a space', ' ﻿' + text], ['twice', '﻿﻿' + text], ['inside', text.replace('{', '{﻿')]]) {
          try {
            loadSimpleDraw(t)
          } catch (e) {
            if (e instanceof LoadRefusedError && e.message.includes('not JSON')) { c.count(1); continue }
            throw e
          }
          fail(`a byte order mark ${what} was read`)
        }
      }
    },
    {
      id: 'load/migrations',
      run () {
        const circle = { id: 'i-c', type: 'item', itemType: 'ellipse', x: 0, y: 0, itemAttributes: {} }
        const measured = { id: 'l-m', type: 'line', start: 'p-1', end: 'p-2', showPrimaryMeasurementAt: 'edges', showSecondaryMeasurementAt: 'adjacent', showSecondaryLengthAt: 'adjacent + edges', showTertiaryMeasurementAt: 'edges' }
        const hidden = { id: 'l-h', type: 'line', start: 'p-1', end: 'p-2', showPrimaryLength: 'never', showPrimaryIntervals: 'never', showSecondaryMeasurement: 'never', showTertiaryLength: 'never' }
        const hiddenWall = { ...hidden, id: 'l-w', lineType: 'internalWall' }
        const contextual = { id: 'l-c', type: 'line', start: 'p-1', end: 'p-2' }
        const old = { id: 'l-o', type: 'line', start: 'p-1', end: 'p-2', showDimension: true, selected: true, highlighted: false }
        const both = { id: 'l-b', type: 'line', start: 'p-1', end: 'p-2', showDimension: true, showPrimaryMeasurement: 'intervals', showPrimaryMeasurementAt: 'edges' }
        const points: JsonObject[] = [{ id: 'p-1', type: 'point', x: 0, y: 0, selected: false }, { id: 'p-2', type: 'point', x: 1, y: 0 }]
        const data: JsonObject = { points, lines: [measured, hidden, hiddenWall, contextual, old, both], items: [circle] }

        const unversioned = file(clone(data))
        delete unversioned.formatVersion
        const v0 = loadSimpleDraw(unversioned)
        check(show(v0.migrations) === show(['1', '2', '3', '4', 'always']) && v0.view.formatVersion === 4, `version 0: ${show(v0.migrations)}, now ${show(v0.view.formatVersion)}`)
        same('a circle at version 0', byId(v0, 'items', 'i-c')!, { ...circle, itemAttributes: { outlinePosition: 'centered' } })
        // The tertiary track has no intervals, so it gains only a length placement.
        same('a line\'s older placement at version 0', byId(v0, 'lines', 'l-m')!, { ...measured, showPrimaryLengthAt: 'edges', showPrimaryIntervalsAt: 'edges', showSecondaryIntervalsAt: 'adjacent', showTertiaryLengthAt: 'edges' })
        same('a plain line hidden on every track', byId(v0, 'lines', 'l-h')!, { ...hidden, measureToLine: false })
        same('a wall hidden on every track', byId(v0, 'lines', 'l-w')!, hiddenWall)
        same('a plain line with no display fields', byId(v0, 'lines', 'l-c')!, contextual)
        // A truthy showDimension is set false, and overwrites the older primary
        // fields with a length shown adjacent, whatever they stored. The rewrite runs
        // before the format steps, so the version 3 step copies that placement into the
        // current fields where they are absent.
        same('showDimension, and the old editor flags', byId(v0, 'lines', 'l-o')!, { id: 'l-o', type: 'line', start: 'p-1', end: 'p-2', showDimension: false, showPrimaryMeasurement: 'length', showPrimaryMeasurementAt: 'adjacent', showPrimaryLengthAt: 'adjacent', showPrimaryIntervalsAt: 'adjacent' })
        same('showDimension beside the field it became', byId(v0, 'lines', 'l-b')!, { id: 'l-b', type: 'line', start: 'p-1', end: 'p-2', showDimension: false, showPrimaryMeasurement: 'length', showPrimaryMeasurementAt: 'adjacent', showPrimaryLengthAt: 'adjacent', showPrimaryIntervalsAt: 'adjacent' })
        const truthy = loadSimpleDraw(file({ points, lines: [{ id: 'l-t', type: 'line', start: 'p-1', end: 'p-2', showDimension: 1, showPrimaryMeasurement: 'never' }, { id: 'l-f', type: 'line', start: 'p-1', end: 'p-2', showDimension: 0, showPrimaryMeasurement: 'never' }] }))
        same('showDimension 1', byId(truthy, 'lines', 'l-t')!, { id: 'l-t', type: 'line', start: 'p-1', end: 'p-2', showDimension: false, showPrimaryMeasurement: 'length', showPrimaryMeasurementAt: 'adjacent' })
        same('showDimension 0', byId(truthy, 'lines', 'l-f')!, { id: 'l-f', type: 'line', start: 'p-1', end: 'p-2', showDimension: 0, showPrimaryMeasurement: 'never' })
        same('a point\'s old editor flags', byId(v0, 'points', 'p-1')!, { id: 'p-1', type: 'point', x: 0, y: 0 })
        // The original is kept as written, for the residue.
        same('the original', (v0.target.data as JsonObject).lines, data.lines)

        const v2 = loadSimpleDraw(file(clone(data), { formatVersion: 2 }))
        check(show(v2.migrations) === show(['3', '4', 'always']), `version 2: ${show(v2.migrations)}`)
        same('a circle at version 2', byId(v2, 'items', 'i-c')!, circle)
        const v4 = loadSimpleDraw(file(clone(data)))
        check(show(v4.migrations) === show(['always']), `version 4: ${show(v4.migrations)}`)
        same('a line\'s older placement at version 4', byId(v4, 'lines', 'l-m')!, measured)
        same('the hidden plain line at version 4', byId(v4, 'lines', 'l-h')!, hidden)

        // Version 4's step counts only the tracks a line has: the primary always, the
        // secondary when the widths sum to more than 0, the tertiary when both are.
        // It skips a line storing a boolean measureToLine, and nothing else.
        const line = (id: string, extra: JsonObject): JsonObject => ({ id, type: 'line', start: 'p-1', end: 'p-2', ...extra })
        const tracks: [string, JsonObject, Json | undefined][] = [
          ['the primary hidden, no widths', { showPrimaryMeasurement: 'never' }, false],
          ['the primary and secondary hidden, an outside width of 0.1', { showPrimaryMeasurement: 'never', showSecondaryMeasurement: 'never', outsideWidth: 0.1 }, false],
          ['the primary hidden, an outside width of 0.1', { showPrimaryMeasurement: 'never', outsideWidth: 0.1 }, undefined],
          ['the primary and secondary hidden, both widths 0.1', { showPrimaryMeasurement: 'never', showSecondaryMeasurement: 'never', outsideWidth: 0.1, insideWidth: 0.1 }, undefined],
          ['every track hidden, both widths 0.1', { showPrimaryMeasurement: 'never', showSecondaryMeasurement: 'never', showTertiaryMeasurement: 'never', outsideWidth: 0.1, insideWidth: 0.1 }, false],
          ['the primary and secondary hidden, widths 0.1 and -0.1', { showPrimaryMeasurement: 'never', showSecondaryMeasurement: 'never', outsideWidth: 0.1, insideWidth: -0.1 }, false],
          ['the primary hidden, a stored measureToLine of "yes"', { showPrimaryMeasurement: 'never', measureToLine: 'yes' }, false],
          ['the primary hidden, a stored measureToLine of true', { showPrimaryMeasurement: 'never', measureToLine: true }, true],
          ['the primary hidden, showDimension ""', { showPrimaryMeasurement: 'never', showDimension: '' }, false],
          ['the primary hidden, showDimension "x"', { showPrimaryMeasurement: 'never', showDimension: 'x' }, undefined]
        ]
        const v3 = loadSimpleDraw(file({ points, lines: tracks.map(([, extra], i) => line(`l-${i}`, extra)) }, { formatVersion: 3 }))
        tracks.forEach(([what, , want], i) => {
          const got = byId(v3, 'lines', `l-${i}`)?.measureToLine
          if (!jsonEqual(got ?? null, want ?? null) || (got === undefined) !== (want === undefined)) fail(`${what}: measureToLine ${show(got)}, not ${show(want)}`)
        })
        // An empty showDimension is not truthy, so the load leaves it and the primary
        // fields as stored.
        same('showDimension ""', byId(v3, 'lines', 'l-8')!, line('l-8', { showPrimaryMeasurement: 'never', showDimension: '', measureToLine: false }))
        // The rules that read a file before the load's rewrite read showDimension as
        // the load does: any truthy value shows the primary length.
        for (const [v, shows] of [[1, true], ['x', true], [true, true], ['', false], [0, false], [null, false]] as [Json, boolean][]) {
          const l = line('l-r', { showDimension: v, showPrimaryMeasurement: 'never' })
          check(lineTracks(l).length === shows && showsLength(l, 'primary') === shows, `showDimension ${show(v)} on the raw file: ${show(lineTracks(l))}, ${String(showsLength(l, 'primary'))}`)
        }
        // The reader refuses a version below 0, but the load view, which the import's
        // load check also runs, never takes more steps than the format has.
        const started = Date.now()
        const low = loadView(file({}, { formatVersion: -1e6 }))
        check(show(low.migrations) === show(['1', '2', '3', '4', 'always']) && Date.now() - started < 1000, `version -1e6: ${low.migrations.length} steps in ${Date.now() - started} ms`)
      }
    },
    {
      id: 'load/repairs',
      run () {
        const original = file({
          points: [
            { id: 'p-1', type: 'point', x: 0, y: 0, draft: true },
            { id: 'p-2', type: 'point', x: 1, y: 0 },
            { id: 'p-3', type: 'point', x: 2, y: 0 },
            { id: 'p-4', type: 'point', x: 3, y: 0 },
            { id: 'p-free', type: 'point', x: 9, y: 9, draft: true }
          ],
          lines: [
            { id: 'l-1', type: 'line', start: 'p-1', end: 'p-2', lineType: 'externalWall' },
            { id: 'l-gone', type: 'line', start: 'p-3', end: 'p-missing', lineType: 'externalWall' },
            { id: 'l-x', type: 'line', start: 'p-2', end: 'p-3', delete: true }
          ],
          curves: [
            { id: 'c-1', type: 'curve', points: ['p-2', 'p-2', 'p-missing', 'p-4'] },
            { id: 'c-2', type: 'curve', points: ['p-4', 'p-missing'] }
          ],
          lineItems: [
            { id: 'li-1', type: 'lineItem', itemType: 'door', line: 'l-1', itemAttributes: { doorKind: 'revolving', hinge: 'up', offset: -0.1, percentOpen: 150, leaves: 5, glazed: 'yes', height: 2000 } },
            { id: 'li-2', type: 'lineItem', itemType: 'door', line: 'l-gone' },
            { id: 'li-3', type: 'lineItem', itemType: 'window', line: 'l-nowhere' },
            { id: 'li-4', type: 'lineItem', itemType: 'door', line: 'l-1', itemAttributes: { doorKind: 'bifold', leaves: 1, percentOpen: 'half' } }
          ],
          items: [
            { id: 'i-1', type: 'item', itemType: 'drawers', x: 1, y: 1, itemAttributes: { drawers: 9, colors3d: { carcass: 'SaddleBrown', handles: 'nonsense', body: '#abc' } } },
            { id: 'i-2', type: 'item', itemType: 'kitchenCabinet', x: 1, y: 1, itemAttributes: { drawers: 9, base: 'low' } },
            { id: 'i-draft', type: 'item', itemType: 'bed', x: 0, y: 0, draft: true }
          ],
          texts: [
            { id: 't-1', type: 'text', x: 0, y: 0, fontSize: 0.1, attachment: { target: 'i-1', kind: 'centerOffset', params: { x: 0.5, y: -0.25 }, deps: ['i-1'] } },
            { id: 't-2', type: 'text', x: 3, y: 3, fontSize: 0.1, attachment: { target: 'li-1', kind: 'centerOffset', params: { x: 0, y: 0 }, deps: ['li-1'] } },
            { id: 't-3', type: 'text', x: 4, y: 4, fontSize: 0.1, attachment: { target: 'i-1', kind: 'centerOffset', params: { x: 0, y: 0 }, deps: ['i-1', 'i-draft'] } }
          ]
        }, { drawingStyle3d: { counterHeight: 'tall', worktopColor: 'slategrey', floorColor: '#12' } })
        const lv = loadSimpleDraw(original)
        const removed = lv.removed.map(r => `${r.id}:${r.reason}`)
        check(show(removed) === show(['p-3:unused point of a dropped element', 'p-free:draft', 'l-gone:missing point', 'l-x:delete', 'c-2:too few points', 'li-2:line dropped', 'li-3:missing line', 'i-draft:draft']),
          `removed ${show(removed)}`)
        check(show(lv.attachmentsRemoved) === show(['t-2', 't-3']), `attachments removed ${show(lv.attachmentsRemoved)}`)
        same('a draft point a wall uses', byId(lv, 'points', 'p-1')!, { id: 'p-1', type: 'point', x: 0, y: 0, draft: false })
        same('a curve with a repeated and a missing knot', byId(lv, 'curves', 'c-1')!.points as Json, ['p-2', 'p-4'])
        same('a door with values the load does not know', byId(lv, 'lineItems', 'li-1')!.itemAttributes as Json, { percentOpen: 100, leaves: 2 })
        same('a bifold with one leaf', byId(lv, 'lineItems', 'li-4')!.itemAttributes as Json, { doorKind: 'bifold', leaves: 2 })
        same('drawers with nine drawers', byId(lv, 'items', 'i-1')!.itemAttributes as Json, { colors3d: { carcass: 'SaddleBrown', body: '#abc' } })
        same('a kitchen cabinet\'s drawers', byId(lv, 'items', 'i-2')!.itemAttributes as Json, { drawers: 9 })
        same('an attached text', byId(lv, 'texts', 't-1')!, { ...(original.data as { texts: JsonObject[] }).texts[0], x: 1.5, y: 0.75 })
        same('a text attached to a door', byId(lv, 'texts', 't-2')!, { id: 't-2', type: 'text', x: 3, y: 3, fontSize: 0.1 })
        same('the 3D style', lv.view.drawingStyle3d as Json, { worktopColor: 'slategrey' })
        // The target is the original less what the load removes, a curve's points
        // included, and nothing else.
        const want = clone(original)
        const d = want.data as Record<string, JsonObject[]>
        const gone = new Set(lv.removed.map(r => r.id))
        for (const k of Object.keys(d)) d[k] = d[k].filter(e => !gone.has(e.id as string))
        for (const t of d.texts) if (t.id !== 't-1') delete t.attachment
        d.curves[0].points = ['p-2', 'p-4']
        same('the target', lv.target, want)
      }
    },
    {
      id: 'landed/agrees-with-kind-steps',
      run (c) {
        const steps = c.readJson('test/kind-steps.json') as Record<string, Record<string, number>>
        const step = (c.readJson('test/build-step.json') as { step: number }).step
        for (const [side, landed] of [['simpledraw', LANDED_SIMPLEDRAW], ['ofp', LANDED_OFP]] as const) {
          if (!isJsonObject(steps[side])) fail(`test/kind-steps.json has no ${side} table`)
          const due = Object.entries(steps[side]).filter(([, n]) => n <= step).map(([k]) => k).sort()
          check(show(due) === show([...landed].sort()), `${side}: the step table converts ${show(due)} by step ${step}, the build ${show([...landed].sort())}`)
          c.count(due.length)
        }
      }
    }
  ]
}
