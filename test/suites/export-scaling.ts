// The export's cost per wall at any size. Counted, not timed, like the import's
// scaling check: the joins the export's lookups by wall end hand over.

import { check, type Case, type SuiteContext } from '../lib/case.ts'
import { forward, joinLookups } from '../../src/simpledraw/forward.ts'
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
      // For four times the walls, joined corner to corner, the joins handed over are
      // under six times as many, where a scan of every wall's joins for each end
      // would give sixteen.
      id: 'export/join-lookups-scaling',
      run (c) {
        const measure = (n: number): number => {
          const lv = loadSimpleDraw(zigzag(n))
          joinLookups.entries = 0
          const fw = forward(lv)
          const walls = fw.converted.filter(x => x.list === 'walls').length
          check(walls === n, `${n} walls: ${walls} converted`)
          check(joinLookups.entries >= n, `${n} walls: the lookups handed over ${joinLookups.entries} joins, fewer than the walls`)
          return joinLookups.entries
        }
        const small = measure(1000)
        const large = measure(4000)
        check(large < 6 * small, `1000 walls: ${small} joins looked up; 4000 walls: ${large}`)
        c.count(1)
      }
    }
  ]
}
