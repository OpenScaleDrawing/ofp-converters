// The worked examples: published values computed before the converter existed.
// The first is sample 09's doors, whose cores and wall widths are written down in
// full, so their fingerprints are the one fixed point the canonical form and the
// defaults table must reproduce. The converter's own export of sample 09 must then
// give those cores, those fingerprints, those residues (and no extension at all on
// the door whose rebuild is exact), and a report with nothing in it.

import { check, DidNotRun, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { residue as residueOf } from '../lib/residues.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { isJsonObject, type JsonObject } from '../../src/util/json.ts'
import { ALSO_COVERS, fingerprint, type ReadElement } from '../../src/simpledraw/fingerprint.ts'
import type { ExportResult } from '../../src/simpledraw/export.ts'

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

// The third door, anchored at its wall's end, as the example gives it.
const THIRD: JsonObject = { id: 'li-g42VneB34a', wall: 'l-lzf8_f_S9P', kind: 'door', anchor: 'end', position: 3, width: 0.8, hingeEnd: 'start', swingSide: 'right', openAngle: 90, inset: 0, insetFace: 'right' }

// Each door's residue as the example gives it: the explicit percentOpen of 50 the
// rebuild leaves out, and nothing on the third door, which carries no extension.
const RESIDUES: Record<string, Record<string, unknown> | undefined> = {
  'li-_xw1Ktv2i-': { set: { '/li-_xw1Ktv2i-/itemAttributes/percentOpen': 50 } },
  'li-0LADu_FskN': { set: { '/li-0LADu_FskN/itemAttributes/percentOpen': 50 } },
  'li-g42VneB34a': undefined
}

const show = (v: unknown): string => JSON.stringify(v)

function sample09 (c: CaseContext, root: string): ExportResult {
  const rel = samplePaths(root).get('09')
  if (rel === undefined) throw new DidNotRun('there is no sample 09')
  return exporting(c.readText(rel), 'sample 09')
}

function opening (r: ExportResult, id: string): JsonObject {
  const o = ((r.ofp.openings ?? []) as JsonObject[]).find(e => e.id === id)
  if (o === undefined) fail(`sample 09's OFP has no opening ${id}`)
  return o
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'we/1/core',
      run (c) {
        const r = sample09(c, s.root)
        for (const want of [...DOORS, THIRD]) {
          const got = { ...opening(r, want.id as string) }
          delete got.extensions
          check(canonicalJson(got) === canonicalJson(want), `${want.id as string}: core ${show(got)}, expected ${show(want)}`)
          c.count(1)
        }
      }
    },
    {
      id: 'we/1/export-fingerprints',
      run (c) {
        const expected = c.readJson(FINGERPRINTS_PATH)
        if (!isJsonObject(expected)) throw new DidNotRun(`${FINGERPRINTS_PATH} is not an object`)
        const r = sample09(c, s.root)
        for (const door of DOORS) {
          const id = door.id as string
          const want = expected[id]
          if (!isJsonObject(want) || typeof want.fp !== 'string') throw new DidNotRun(`${FINGERPRINTS_PATH} has no fingerprint for ${id}`)
          const got = residueOf(opening(r, id))
          check(got !== undefined && got.fp === want.fp, `${id}: the export wrote fingerprint ${show(got?.fp)}, expected ${want.fp}`)
          c.count(1)
        }
      }
    },
    {
      id: 'we/1/residues',
      run (c) {
        const r = sample09(c, s.root)
        for (const [id, want] of Object.entries(RESIDUES)) {
          const ext = opening(r, id).extensions
          if (want === undefined) check(ext === undefined, `${id} carries an extension: ${show(ext)}`)
          else {
            const got = isJsonObject(ext) && isJsonObject(ext.simpledraw) ? { ...ext.simpledraw } : undefined
            check(got !== undefined && typeof got.fp === 'string', `${id} has no residue`)
            delete got.fp
            check(canonicalJson(got) === canonicalJson(want as JsonObject), `${id}: residue ${show(got)}, expected ${show(want)}`)
          }
          c.count(1)
        }
      }
    },
    {
      // Nothing lost and nothing kept that other tools won't show, for sample 09.
      id: 'we/1/report',
      run (c) {
        const r = sample09(c, s.root)
        check(r.report.sections.length === 2 && r.report.sections.every(x => x.lines.length === 0), `sample 09's report: ${show(r.report.sections)}`)
        c.count(1)
      }
    },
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
