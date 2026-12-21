// Files made to cost the converter: work that grows with the square of a drawing, and what
// the command line does with a drawing that would take more memory or time than it gives one.
// Every such file is made here, small, never kept.

import { check, type Case, type SuiteContext } from '../lib/case.ts'
import { toOfp } from '../../src/simpledraw/export.ts'
import { fingerprinted } from '../../src/simpledraw/fingerprint.ts'
import type { JsonObject } from '../../src/util/json.ts'

// `n` walls, every one with an end at one point.
export function star (n: number): JsonObject {
  const points = [{ id: 'p-centre', type: 'point', x: 0, y: 0, draft: false }]
  const lines: JsonObject[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    points.push({ id: `p-${i}`, type: 'point', x: Math.round(5e4 * Math.cos(a)) / 1e4, y: Math.round(5e4 * Math.sin(a)) / 1e4, draft: false })
    lines.push({ id: `l-${i}`, type: 'line', start: 'p-centre', end: `p-${i}`, draft: false, lineType: 'internalWall', outsideWidth: 0.1, insideWidth: 0.1 })
  }
  return { name: 'Star', width: 40, height: 40, units: 'm', mode: 'floorplan', formatVersion: 4, data: { points, lines } }
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      // Walls that all meet at one point: for four times the walls, the text fingerprints are
      // taken of is under six times as much. Asking again, for each wall end there, whether
      // each other end's residue applies would give sixteen.
      id: 'export/walls-at-one-point-scaling',
      run (c) {
        const measure = (n: number): number => {
          fingerprinted.characters = 0
          const r = toOfp(star(n))
          check((r.ofp.walls as JsonObject[]).length === n, `${n} walls: ${(r.ofp.walls as JsonObject[]).length} converted`)
          check(fingerprinted.characters > 0, `${n} walls: nothing was counted`)
          return fingerprinted.characters
        }
        const [small, large] = [measure(30), measure(120)]
        check(large < 6 * small, `30 walls: ${small} characters; 120 walls: ${large}`)
        c.count(1)
      }
    }
  ]
}
