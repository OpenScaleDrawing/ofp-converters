// The copied fixtures are all there, and every element in them has a kind the
// step table lists.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ofpKinds, simpledrawKinds, type ClassifiedElement } from '../../src/simpledraw/kinds.ts'
import { SAMPLES_DIR, STAGE2_DIR, loadKindSteps } from '../../tools/scope-from-kinds.ts'
import { coreValueProblems } from '../lib/core-values.ts'
import { againstOracle } from './arrange.ts'
import { importOfp, type ImportResult } from '../../src/simpledraw/import/index.ts'
import { OracleFormError, holds, readOracleValue } from '../lib/oracle-values.ts'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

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
        for (const [p, bad] of [['/x', { absnet: true }], ['/x', { absent: false }], ['/x', { absent: true, tol: 1 }], ['/x', { approx: 1 }], ['/x', { approx: '1', tol: 0 }], ['/x', { kind: 'centerOffset' }], ['/x', { approx: 1, tol: 0.05 }], ['/attachment', { absent: true, kind: 'centerOffset' }]] as [string, Json][]) {
          let refused = false
          try { readOracleValue(p, bad) } catch (e) { refused = e instanceof OracleFormError }
          check(refused, `${p} ${JSON.stringify(bad)} was read`)
        }
      }
    },
    {
      // Each form an expected core-values file can state holds for what it should and
      // for nothing else, on an element and on the file; and an import oracle's
      // absent form, in the check that reads it.
      id: 'fixtures/core-values/forms',
      run (c) {
        const ofp: JsonObject = { openfloorplan: '0.0.1', metadata: { northAngle: 340 }, shapes: [{ id: 's', points: [[0, 0], [1, 0]], style: { width: 0.1 } }] }
        const el = (values: JsonObject): JsonObject => ({ elements: { s: values } })
        const cases: [string, JsonObject, boolean][] = [
          ['a property absent', el({ '/name': { absent: true } }), true],
          ['one there, stated absent', el({ '/style': { absent: true } }), false],
          ['at most two points', el({ '/points/2': { absent: true } }), true],
          ['at most one point', el({ '/points/1': { absent: true } }), false],
          ['absent in what is absent', el({ '/finish/color': { absent: true } }), true],
          ['an exact object', el({ '/style': { width: 0.1 } }), true],
          ['another object', el({ '/style': { width: 0.2 } }), false],
          ['within its tolerance', el({ '/style/width': { approx: 0.1004, tol: 0.0005 } }), true],
          ['outside it', el({ '/style/width': { approx: 0.1006, tol: 0.0005 } }), false],
          ['a missing property', el({ '/name': 'x' }), false],
          ['an element that is not there', { elements: { t: { '/name': { absent: true } } } }, false],
          ['a value of the file', { file: { '/metadata/northAngle': 340 } }, true],
          ['another value of the file', { file: { '/metadata/northAngle': 341 } }, false],
          ['a property of the file absent', { file: { '/displayUnits': { absent: true } } }, true],
          ['one of the file there, stated absent', { file: { '/metadata/northAngle': { absent: true } } }, false]
        ]
        for (const [what, want, ok] of cases) {
          let n = 0
          const problems = coreValueProblems(ofp, want, k => { n += k })
          check((problems.length === 0) === ok, `${what}: ${JSON.stringify(problems)}`)
          check(!ok || n === 1, `${what}: counted ${n}`)
          c.count(1)
        }
        for (const bad of [el({ '/name': { absent: false } }), el({ '/name': { absent: true, tol: 1 } }), el({ '/name': { approx: 1 } }), el({ '/style/width': { approx: 0.1, tol: 1e9 } }), { files: {} }, { file: [] }, { elements: [] }, {}, { elements: {} }, { file: {} }, el({}), el({ '/nmae': { absent: true } }), { file: { '/metadata/northAngel': { absent: true } } }] as JsonObject[]) {
          let refused = false
          try { coreValueProblems(ofp, bad) } catch (e) { refused = e instanceof OracleFormError }
          check(refused, `${JSON.stringify(bad)} was read`)
          c.count(1)
        }
        const r = importOfp({ openfloorplan: '0.0.1', walls: [{ id: 'l-AbsentWall', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }] })
        const absent = (pointer: string): string[] => againstOracle({ values: { 'l-AbsentWall': { [pointer]: { absent: true } } } }, r)
        check(absent('/primaryLengthOffset').length === 0, `an import with no such property: ${JSON.stringify(absent('/primaryLengthOffset'))}`)
        check(absent('/lineType').length === 1, 'an import oracle\'s absent form held for a property that is there')
        c.count(2)
        // An oracle that would hold for any import is a problem; one listed as having
        // no values is not, unless the import made something.
        const none = importOfp({ openfloorplan: '0.0.1' })
        const two = importOfp({ openfloorplan: '0.0.1', walls: [{ id: 'l-AbsentWall', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.1 }, { id: 'l-SecondWall', start: [0, 3], end: [4, 3], leftWidth: 0.1, rightWidth: 0.1 }] })
        const empty: [string, JsonObject, ImportResult, boolean, boolean][] = [
          ['no values', {}, r, false, false],
          ['empty values', { values: {} }, r, false, false],
          ['an element with no pointers', { values: { 'l-AbsentWall': {} } }, r, false, false],
          ['a misspelt key', { vaules: {}, values: { 'l-AbsentWall': { '/lineType': 'internalWall' } } }, r, false, false],
          ['a tolerance that lets anything by', { values: { 'l-AbsentWall': { '/outsideWidth': { approx: 5, tol: 1e9 } } } }, r, false, false],
          ['an element made and not stated', { values: { 'l-AbsentWall': { '/type': 'line' } } }, two, false, false],
          ['a misspelt pointer, absent', { values: { 'l-AbsentWall': { '/lineTpye': { absent: true } } } }, r, false, false],
          ['listed as having none', {}, none, true, true],
          ['listed as having none, and the import made some', {}, r, true, false],
          ['listed as having none, and stating some', { values: { x: { '/x': 1 } } }, none, true, false],
          ['a value stated', { values: { 'l-AbsentWall': { '/type': 'line' } } }, r, false, true]
        ]
        for (const [what, oracle, result, noValues, ok] of empty) {
          const problems = againstOracle(oracle, result, noValues)
          check((problems.length === 0) === ok, `${what}: ${JSON.stringify(problems)}`)
          c.count(1)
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
