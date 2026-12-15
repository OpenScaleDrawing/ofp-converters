// The worked examples: published values computed before the converter existed.
// The first is sample 09's doors, whose cores and wall widths are written down in
// full, so their fingerprints are the one fixed point the canonical form and the
// defaults table must reproduce.

import { DidNotRun, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { isJsonObject, type JsonObject } from '../../src/util/json.ts'
import { ALSO_COVERS, fingerprint, type ReadElement } from '../../src/simpledraw/fingerprint.ts'

export const FINGERPRINTS_PATH = 'test/expected/fingerprints.json'

// The three doors' cores as the example gives them, defaults written out.
const DOORS: JsonObject[] = [
  { id: 'li-_xw1Ktv2i-', wall: 'l-xdvCJnZdXx', kind: 'door', position: 1.2, width: 0.9, hingeEnd: 'start', swingSide: 'right', openAngle: 90, inset: 0, insetFace: 'right' },
  { id: 'li-0LADu_FskN', wall: 'l-sx_yDAOig_', kind: 'door', position: 1.2, width: 0.9, hingeEnd: 'end', swingSide: 'left', openAngle: 90, inset: 0, insetFace: 'left' }
]
// Their walls: drawn left to right, 0.3 m thick, all of it on the left.
const WALLS: Record<string, JsonObject> = {
  'l-xdvCJnZdXx': { id: 'l-xdvCJnZdXx', start: [-5.5, 5], end: [-3.1, 5], leftWidth: 0.3, rightWidth: 0 },
  'l-sx_yDAOig_': { id: 'l-sx_yDAOig_', start: [0.3, 5], end: [2.7, 5], leftWidth: 0.3, rightWidth: 0 }
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'we/1/fingerprints',
      run (c) {
        const expected = c.readJson(FINGERPRINTS_PATH)
        if (!isJsonObject(expected)) throw new DidNotRun(`${FINGERPRINTS_PATH} is not an object`)
        const row = ALSO_COVERS.find(r => r.kind === 'opening' && r.relation === 'host-wall')
        if (!row) fail('the also-covers table has no row for an opening\'s wall')
        const problems: string[] = []
        for (const door of DOORS) {
          const id = door.id as string
          const want = expected[id]
          if (!isJsonObject(want) || typeof want.fp !== 'string') throw new DidNotRun(`${FINGERPRINTS_PATH} has no fingerprint for ${id}`)
          if (want.status !== 'verified') problems.push(`${id} is ${String(want.status)} in ${FINGERPRINTS_PATH}, not verified`)
          const wallId = door.wall as string
          const reads: ReadElement[] = [{ id: wallId, kind: 'wall', element: WALLS[wallId], read: row.read }]
          const got = fingerprint('opening', door, reads)
          if (got !== want.fp) problems.push(`${id}: computed ${got}, expected ${want.fp}`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    }
  ]
}
