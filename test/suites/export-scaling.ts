// The export's cost per wall at any size. Counted, not timed, like the import's
// scaling check: how many walls' joins the export reads through
// `Joins.connections`, by lookup or by walking the map. A scan over another copy of
// the joins (the converted walls' `core.connections`) is not counted.

import { check, type Case, type SuiteContext } from '../lib/case.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { forward } from '../../src/simpledraw/forward.ts'
import { idLookups } from '../../src/simpledraw/landed.ts'
import { joinReads } from '../../src/simpledraw/sections/joins.ts'
import { loadSimpleDraw } from '../../src/simpledraw/load.ts'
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
