// The export's cost per wall at any size. Counted, not timed, like the import's
// scaling check: how many walls' joins the export reads through
// `Joins.connections`, by lookup or by walking the map. A scan over another copy of
// the joins (the converted walls' `core.connections`) is not counted.

import { check, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing } from '../lib/convert.ts'
import { ConversionRefused, toOfp, toOfpWithReport } from '../../src/simpledraw/export.ts'
import { forward } from '../../src/simpledraw/forward.ts'
import { fingerprinted } from '../../src/simpledraw/fingerprint.ts'
import { importOfp } from '../../src/simpledraw/import/index.ts'
import { MAX_ELEMENTS, elementCount } from '../../src/simpledraw/limits.ts'
import { idLookups } from '../../src/simpledraw/landed.ts'
import { areaPoints } from '../../src/simpledraw/stacking.ts'
import { joinReads } from '../../src/simpledraw/sections/joins.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import type { JsonObject } from '../../src/util/json.ts'

// A zigzag of `n` walls, each joined at a corner to the next on a shared point.
function zigzag (n: number): JsonObject {
  const id = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(10, '0')}`
  const points = Array.from({ length: n + 1 }, (_, i) => ({ id: id('p', i), type: 'point', x: i * 3, y: i % 2 === 0 ? 0 : 2, draft: false }))
  const lines = Array.from({ length: n }, (_, i) => ({ id: id('l', i), type: 'line', start: id('p', i), end: id('p', i + 1), draft: false, lineType: 'externalWall', outsideWidth: 0.2, insideWidth: 0.1 }))
  return { name: 'Zigzag', width: 5000, height: 50, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points, lines } }
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      // For four times the walls, joined corner to corner, the walls' joins read are
      // under six times as many, where a scan of every wall's joins for each end
      // would give sixteen.
      id: 'export/join-lookups-scaling',
      run (c) {
        const measure = (n: number): number => {
          const lv = loadSimpleDraw(zigzag(n))
          joinReads.walls = 0
          const fw = forward(lv)
          const walls = fw.converted.filter(x => x.list === 'walls').length
          check(walls === n, `${n} walls: ${walls} converted`)
          check(joinReads.walls >= n, `${n} walls: ${joinReads.walls} walls' joins read, fewer than the walls`)
          return joinReads.walls
        }
        const small = measure(1000)
        const large = measure(4000)
        check(large < 6 * small, `1000 walls: ${small} walls' joins read; 4000 walls: ${large}`)
        c.count(1)
      }
    },
    {
      // Each opening's fingerprint reads its wall, found by id. For four times the walls,
      // each with an opening, the elements the export's id lookups go through are under
      // six times as many, where going through every wall for each opening would give
      // sixteen.
      id: 'export/id-lookups-scaling',
      run (c) {
        const measure = (n: number): number => {
          const file = zigzag(n)
          const data = file.data as JsonObject
          // Stored attributes the converter does not write, so each opening has a residue.
          data.lineItems = (data.lines as JsonObject[]).map((l, i) => ({ id: `li-${String(i).padStart(10, '0')}`, type: 'lineItem', itemType: 'door', line: l.id, anchorPoint: l.start, position: 1.5, width: 0.8, draft: false, itemAttributes: { hinge: 'left' } }))
          idLookups.elements = 0
          const out = toOfp(file).ofp
          check((out.openings as JsonObject[]).filter(o => o.extensions !== undefined).length === n, `${n} walls: not every opening has a residue`)
          check(idLookups.elements >= n, `${n} walls: ${idLookups.elements} elements gone through, fewer than the walls`)
          return idLookups.elements
        }
        const small = measure(150)
        const large = measure(600)
        check(large < 6 * small, `150 walls: ${small} elements gone through; 600 walls: ${large}`)
        c.count(1)
      }
    },
    {
      // One closed chain, every line of it showing its length: for four times the lines, the
      // text fingerprints are taken of, and the points areas are worked out from, exported
      // and imported, are each under six times as many. A dimension that read its whole
      // shape, or a sort that worked an area out at each comparison, would give sixteen.
      id: 'export/one-chain-scaling',
      run (c) {
        const measure = (n: number): [number, number] => {
          const id = (prefix: string, i: number): string => `${prefix}-${String(i).padStart(10, '0')}`
          const at = (i: number): [number, number] => [100 * Math.cos(2 * Math.PI * i / n), 100 * Math.sin(2 * Math.PI * i / n)]
          const points = Array.from({ length: n }, (_, i) => ({ id: id('p', i), type: 'point', x: at(i)[0], y: at(i)[1], draft: false }))
          const lines = Array.from({ length: n }, (_, i) => ({ id: id('l', i), type: 'line', start: id('p', i), end: id('p', (i + 1) % n), draft: false, lineType: 'line', displayLayer: 'front', outsideWidth: 0.05, insideWidth: 0.05, showPrimaryLength: 'always' }))
          fingerprinted.characters = 0
          areaPoints.points = 0
          const r = toOfp({ name: 'Ring', width: 300, height: 300, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points, lines } })
          check(importOfp(r.bytes).ok && (r.ofp.shapes as JsonObject[]).length === 1 && (r.ofp.dimensions as JsonObject[]).length === n, `${n} lines: not one shape with ${n} dimensions`)
          check(fingerprinted.characters > 0 && areaPoints.points > 0, `${n} lines: nothing was counted`)
          return [fingerprinted.characters, areaPoints.points]
        }
        const [small, large] = [measure(100), measure(400)]
        check(large[0] < 6 * small[0] && large[1] < 6 * small[1], `100 lines: ${small[0]} characters and ${small[1]} points; 400 lines: ${large[0]} and ${large[1]}`)
        c.count(2)
      }
    },
    {
      // A drawing within the limit whose lengths, one element each in OFP, make a file the
      // import would not read: refused as too large, as a drawing over the limit is, and not
      // as an error of the converter's.
      id: 'export/too-large-once-written',
      run (c) {
        const file = zigzag(12_600)
        const data = file.data as JsonObject
        data.lines = (data.lines as JsonObject[]).map(l => ({ id: l.id, type: 'line', start: l.start, end: l.end, draft: false, lineType: 'line', outsideWidth: 0.05, insideWidth: 0.05, showPrimaryLength: 'always', showSecondaryLength: 'always', showTertiaryLength: 'always', color: Number((l.id as string).slice(2)) % 2 === 0 ? '#ff0000' : '#0000ff' }))
        let thrown: unknown
        try { toOfpWithReport(file, { names: { input: 'a', output: 'b' } }) } catch (e) { thrown = e }
        check(thrown instanceof ConversionRefused && thrown.kind === 'refused' && thrown.cause === 'size', `not refused by size: ${String(thrown).slice(0, 200)}`)
        // 12,600 lines, three lengths of each, and the canvas's view: not what the drawing holds.
        check((thrown as Error).message.includes('its OFP file would hold 50401 elements'), `says otherwise: ${(thrown as Error).message.slice(0, 200)}`)
        c.count(1)
      }
    },
    {
      // The other side of that limit: a file whose lists are just within it, and that holds
      // more than the limit only with the points kept whole in the extension, which the
      // import does not count. It converts, and comes back.
      id: 'export/held-beside-full-lists',
      run (c) {
        const [n, free] = [12_475, 1_000]
        const file = zigzag(n)
        const data = file.data as JsonObject
        data.points = [...data.points as JsonObject[], ...Array.from({ length: free }, (_, i) => ({ id: `p-Free${String(i).padStart(6, '0')}`, type: 'point', x: i, y: 9, draft: false }))]
        data.lines = (data.lines as JsonObject[]).map((l, i) => ({ id: l.id, type: 'line', start: l.start, end: l.end, draft: false, lineType: 'line', displayLayer: 'front', outsideWidth: 0.05, insideWidth: 0.05, showPrimaryLength: 'always', showSecondaryLength: 'always', showTertiaryLength: 'always', color: i % 2 === 0 ? '#ff0000' : '#0000ff' }))
        const r = exporting(file, 'full lists and held points')
        const listed = elementCount(r.ofp)
        const held = ((r.ofp.extensions as JsonObject).simpledraw as JsonObject).elements as JsonObject[]
        check(listed === 4 * n + 1 && listed <= MAX_ELEMENTS && held.length === free && listed + held.length > MAX_ELEMENTS, `${listed} elements in lists and ${held.length} held, about a limit of ${MAX_ELEMENTS}`)
        check(canonicalJson(importing(r.bytes, 'full lists and held points').simpledraw) === canonicalJson(file), 'it does not come back as it was')
        c.count(1)
      }
    },
    {
      // Each plain line's dimension's fingerprint reads the shape its line is in, found by
      // the names its residue gives. For four times the lines, each showing its length,
      // whether they are one long chain or a chain each, the elements gone through are
      // under six times as many, where going through every shape for each would give
      // sixteen.
      id: 'export/chain-lookups-scaling',
      run (c) {
        for (const [what, style] of [['one chain', () => ({})], ['a chain each', (i: number) => ({ color: i % 2 === 0 ? '#ff0000' : '#0000ff' })]] as [string, (i: number) => JsonObject][]) {
          const measure = (n: number): number => {
            const file = zigzag(n)
            const data = file.data as JsonObject
            data.lines = (data.lines as JsonObject[]).map((l, i) => ({ id: l.id, type: 'line', start: l.start, end: l.end, draft: false, lineType: 'line', displayLayer: 'front', outsideWidth: 0.05, insideWidth: 0.05, showPrimaryLength: 'always', ...style(i) }))
            idLookups.elements = 0
            const out = toOfp(file).ofp
            check((out.shapes as JsonObject[]).length === (what === 'one chain' ? 1 : n) && (out.dimensions as JsonObject[]).length === n, `${what}, ${n} lines: ${(out.shapes as JsonObject[]).length} shapes, ${(out.dimensions as JsonObject[]).length} dimensions`)
            check(idLookups.elements > 0, `${what}: nothing was counted`)
            return idLookups.elements
          }
          const small = measure(150)
          const large = measure(600)
          check(large < 6 * small, `${what}: 150 lines, ${small} elements gone through; 600 lines, ${large}`)
          c.count(1)
        }
      }
    }
  ]
}
