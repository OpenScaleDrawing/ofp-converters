// The export's cost per wall at any size. Counted, not timed, like the import's
// scaling check: how many walls' joins the export reads through
// `Joins.connections`, by lookup or by walking the map. A scan over another copy of
// the joins (the converted walls' `core.connections`) is not counted.

import { check, type Case, type SuiteContext } from '../lib/case.ts'
import { forward } from '../../src/simpledraw/forward.ts'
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
    }
  ]
}
