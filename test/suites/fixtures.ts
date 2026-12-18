// The copied fixtures are all there, and every element in them has a kind the
// step table lists.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ofpKinds, simpledrawKinds, type ClassifiedElement } from '../../src/simpledraw/kinds.ts'
import { SAMPLES_DIR, STAGE2_DIR, loadKindSteps } from '../../tools/scope-from-kinds.ts'
import { OracleFormError, holds, readOracleValue } from '../lib/oracle-values.ts'
import { isJsonObject, type Json } from '../../src/util/json.ts'

const SAMPLE_COUNT = 38
const STAGE2_COUNT = 37
const two = (n: number) => String(n).padStart(2, '0')

function numbered (root: string, dir: string, suffix: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const f of fs.readdirSync(path.join(root, dir))) {
    if (/^\d\d-/.test(f) && f.endsWith(suffix) && !f.slice(0, -suffix.length).includes('.')) m.set(f.slice(0, 2), f)
  }
  return m
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'fixtures/samples/present',
      run (c) {
        const m = numbered(s.root, SAMPLES_DIR, '.json')
        for (let i = 1; i <= SAMPLE_COUNT; i++) {
          const f = m.get(two(i))
          check(f, `sample ${two(i)} is missing from ${SAMPLES_DIR}`)
          c.readJson(`${SAMPLES_DIR}/${f}`)
          c.count(1)
        }
        check(m.size === SAMPLE_COUNT, `${m.size} samples found, expected ${SAMPLE_COUNT}`)
        check(m.get('38') === '38-l-stair-parts.json', `sample 38 is ${m.get('38')}`)
      }
    },
    {
      id: 'fixtures/stage2/present',
      run (c) {
        const m = numbered(s.root, STAGE2_DIR, '.ofp.json')
        for (let i = 1; i <= STAGE2_COUNT; i++) {
          const f = m.get(two(i))
          check(f, `stage 2 output ${two(i)} is missing from ${STAGE2_DIR}`)
          c.readJson(`${STAGE2_DIR}/${f}`)
          c.count(1)
        }
        check(m.size === STAGE2_COUNT, `${m.size} stage 2 outputs found, expected ${STAGE2_COUNT}`)
      }
    },
    {
      // Every value an import oracle states reads as one of the forms the oracle
      // format has, and each form holds for what it should and not otherwise: a
      // misspelt form is refused, not compared as a value.
      id: 'fixtures/import/oracle-values',
      run (c) {
        const dir = 'test/fixtures/import'
        let forms = 0
        for (const f of fs.readdirSync(path.join(s.root, dir)).sort()) {
          const rel = `${dir}/${f}/oracle.json`
          if (!fs.existsSync(path.join(s.root, rel))) continue
          const oracle = c.readJson(rel)
          const values = isJsonObject(oracle) ? oracle.values : undefined
          if (values === undefined) continue
          check(isJsonObject(values), `${rel}: values is not an object`)
          for (const [id, ptrs] of Object.entries(values)) {
            check(isJsonObject(ptrs), `${rel}: ${id}'s values are not an object`)
            for (const [p, v] of Object.entries(ptrs)) {
              try {
                if (readOracleValue(p, v).kind !== 'exact') forms++
              } catch (e) {
                if (e instanceof OracleFormError) fail(`${rel}: ${id} ${e.message}`)
                throw e
              }
            }
          }
          c.count(1)
        }
        check(forms > 0, 'no oracle states a value by a form')
        const twist = c.readJson(`${dir}/twist-residue-reads-wall/oracle.json`) as { values: Record<string, Record<string, Json>> }
        const offset = readOracleValue('/primaryLengthOffset', twist.values['l-TrWallB001']['/primaryLengthOffset'])
        check(offset.kind === 'absent', `the twist oracle's offset reads as ${JSON.stringify(offset)}`)
        check(holds(offset, undefined) && !holds(offset, null) && !holds(offset, 0) && !holds(offset, false), 'absent holds for a value, or not for a missing key')
        const near = readOracleValue('/x', { approx: 1, tol: 0.001 })
        check(holds(near, 1.0005) && holds(near, 0.9995) && !holds(near, 1.002) && !holds(near, 0.998) && !holds(near, '1') && !holds(near, undefined), 'approx holds outside its tolerance, or not inside it')
        const exact = readOracleValue('/x', 0)
        check(holds(exact, 0) && !holds(exact, undefined) && !holds(exact, false), 'an exact 0 holds for a missing key or false')
        check(holds(readOracleValue('/attachment', { kind: 'centerOffset' }), { kind: 'centerOffset' }), 'an attachment value does not hold for itself')
        for (const [p, bad] of [['/x', { absnet: true }], ['/x', { absent: false }], ['/x', { absent: true, tol: 1 }], ['/x', { approx: 1 }], ['/x', { approx: '1', tol: 0 }], ['/x', { kind: 'centerOffset' }]] as [string, Json][]) {
          let refused = false
          try { readOracleValue(p, bad) } catch (e) { refused = e instanceof OracleFormError }
          check(refused, `${p} ${JSON.stringify(bad)} was read`)
        }
      }
    },
    {
      id: 'kinds/classified',
      run (c) {
        const ks = loadKindSteps(s.root)
        const problems: string[] = []
        const look = (file: string, els: ClassifiedElement[], table: Record<string, number>) => {
          for (const e of els) for (const k of e.kinds) if (!(k in table)) problems.push(`${file} ${e.list}[${e.index}] (${e.id ?? 'no id'}): kind "${k}"`)
          c.count(1)
        }
        for (const f of numbered(s.root, SAMPLES_DIR, '.json').values()) look(f, simpledrawKinds(c.readJson(`${SAMPLES_DIR}/${f}`)), ks.simpledraw)
        for (const f of numbered(s.root, STAGE2_DIR, '.ofp.json').values()) look(f, ofpKinds(c.readJson(`${STAGE2_DIR}/${f}`)), ks.ofp)
        if (problems.length) fail(`kinds not in test/kind-steps.json: ${problems.slice(0, 10).join('; ')}`)
      }
    }
  ]
}
