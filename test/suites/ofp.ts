// The pinned OFP checks, through src/ofp/checks.ts: OFP's examples pass, each
// conformance case gives the result OFP's own manifest expects, per-element
// validation agrees with whole-file validation, and a part of the schema can be
// validated on its own by pointer.

import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ELEMENT_LISTS as PACKAGE_ELEMENT_LISTS } from 'openfloorplan-spec/checks'
import { CheckFailed, DidNotRun, check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { manifestPath } from '../lib/manifest.ts'
import { ofpPackageRoot, ofpSchemaPath } from '../lib/ofp-package.ts'
import { ELEMENT_DEFS, ELEMENT_LISTS, checkOfp, validateAt, validateElement } from '../../src/ofp/checks.ts'

interface ConformanceCase { file: string, schema: string, issue?: string }

// Its whole-file error is the missing version, which belongs to no element.
const NOT_PER_ELEMENT = 'reject-missing-version.json'

function readPackageJson (c: CaseContext, rel: string): unknown {
  const p = path.join(ofpPackageRoot(), rel)
  let text: string
  try {
    text = fs.readFileSync(p, 'utf8')
  } catch (e) {
    throw new Error(`cannot read ${rel} from the OFP package: ${(e as Error).message}`)
  }
  return c.parseJson(text, `OFP package ${rel}`)
}

// The examples, as the `ofp` fixture manifest names them, so an example that
// disappears from the package is noticed rather than skipped.
function exampleNames (c: CaseContext): string[] {
  const m = c.readJson(manifestPath('ofp'))
  check(typeof m === 'object' && m !== null, `${manifestPath('ofp')} is not an object`)
  return Object.keys(m).filter(k => k.startsWith('examples/')).sort()
}

function conformanceCases (c: CaseContext): ConformanceCase[] {
  const m = readPackageJson(c, 'conformance/manifest.json') as { cases?: unknown }
  check(Array.isArray(m.cases), 'conformance/manifest.json has no cases list')
  return m.cases as ConformanceCase[]
}

// The order OFP's specification gives for resolving duplicate ids (section 20.2).
const EXPECTED_ELEMENT_LISTS = ['walls', 'separators', 'openings', 'rooms', 'areas', 'stairs', 'floorOpenings',
  'items', 'worktops', 'shapes', 'labels', 'dimensions', 'images', 'compasses', 'scaleBars']

const ELEMENT_PATH = /^\/([A-Za-z]+)\/(\d+)(?:\/|$)/

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'ofp/examples/valid',
      run (c) {
        const names = exampleNames(c)
        const problems: string[] = []
        for (const name of names) {
          const r = checkOfp(readPackageJson(c, name))
          const found = [
            ...r.schemaErrors.map(e => e.message),
            ...r.referenceIssues.map(i => i.detail),
            ...r.ringIssues.map(i => i.detail)
          ]
          if (found.length) problems.push(`${name}: ${found.join('; ')}`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'ofp/conformance/expected',
      run (c) {
        const problems: string[] = []
        for (const k of conformanceCases(c)) {
          check(k.schema === 'valid' || k.schema === 'invalid', `conformance case ${k.file} has schema "${k.schema}"`)
          const r = checkOfp(readPackageJson(c, `conformance/${k.file}`))
          const valid = r.schemaErrors.length === 0
          if (valid !== (k.schema === 'valid')) {
            problems.push(`${k.file}: expected schema ${k.schema}, got ${valid ? 'valid' : `invalid (${r.schemaErrors.map(e => e.message).join('; ')})`}`)
          }
          const reported = [...r.referenceIssues, ...r.ringIssues]
          if (k.issue && !r.referenceIssues.some(i => i.issue === k.issue)) {
            problems.push(`${k.file}: expected ${k.issue}, not detected`)
          }
          // Nothing else may be reported: a case expects its one issue, once, or none.
          // A second issue of the expected kind counts as unexpected too.
          let expectedSeen = false
          const unexpected = reported.filter(i => {
            if (i.issue === k.issue && !expectedSeen) { expectedSeen = true; return false }
            return true
          })
          if (unexpected.length) problems.push(`${k.file}: unexpected ${unexpected.map(i => `${i.issue} (${i.detail})`).join('; ')}`)
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'ofp/per-element/agrees',
      run (c) {
        const files = [
          ...exampleNames(c),
          ...conformanceCases(c).filter(k => k.file !== NOT_PER_ELEMENT).map(k => `conformance/${k.file}`)
        ]
        check(files.length > 0, 'no OFP files to compare')
        const problems: string[] = []
        let elements = 0
        for (const name of files) {
          const doc = readPackageJson(c, name) as Record<string, unknown>
          const whole = checkOfp(doc).schemaErrors
          const outside = whole.filter(e => {
            const m = ELEMENT_PATH.exec(e.path)
            return !m || !(m[1] in ELEMENT_DEFS)
          })
          if (outside.length) {
            problems.push(`${name}: whole-file errors outside any element (${outside.map(e => e.message).join('; ')})`)
            continue
          }
          for (const list of ELEMENT_LISTS) {
            const els = doc[list]
            if (!Array.isArray(els)) continue
            els.forEach((el, i) => {
              const prefix = `/${list}/${i}`
              const wholeInvalid = whole.some(e => e.path === prefix || e.path.startsWith(prefix + '/'))
              const own = validateElement(list, el)
              if (wholeInvalid !== (own.length > 0)) {
                problems.push(`${name} ${list}[${i}]: whole file says ${wholeInvalid ? 'invalid' : 'valid'}, element alone ${own.length > 0 ? `invalid (${own.map(e => e.message).join('; ')})` : 'valid'}`)
              }
              elements++
            })
          }
        }
        check(elements > 0, 'the files hold no elements to compare')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'ofp/compile-at/sub-object',
      run () {
        // An inline sub-object, with no definition of its own.
        const attachment = '/$defs/label/allOf/1/properties/attachment'
        check(validateAt(attachment, { element: 'w1' }).length === 0, 'a minimal attachment is rejected')
        check(validateAt(attachment, { element: 'w1', follows: 'positionAndRotation', offset: [0.5, 0] }).length === 0, 'a full attachment is rejected')
        const missing = validateAt(attachment, { offset: [0, 0] })
        check(missing.some(e => e.keyword === 'required'), `an attachment with no element: ${JSON.stringify(missing)}`)
        const badFollows = validateAt(attachment, { element: 'w1', follows: 'sideways' })
        check(badFollows.some(e => e.keyword === 'enum' && e.path === '/follows'), `follows "sideways": ${JSON.stringify(badFollows)}`)
        // A single property.
        const construction = '/$defs/wall/allOf/1/properties/construction'
        check(validateAt(construction, 'open').length === 0, 'construction "open" is rejected')
        check(validateAt(construction, 'glass').length > 0, 'construction "glass" is accepted')
        // The pointer is written without "#".
        let threw = false
        try { validateAt('#' + attachment, {}) } catch { threw = true }
        check(threw, 'a pointer starting with "#" is accepted')
      }
    },
    {
      id: 'ofp/issues/kinds',
      run (c) {
        // One file per kind of problem the checks report that OFP's conformance
        // cases do not exercise, each made by one edit to an OFP example that is
        // clean, so a check that stops reporting it, or reports something else,
        // is seen. Each must still pass the schema: these are problems it cannot see.
        const example = (name: string): Record<string, any> => structuredClone(readPackageJson(c, `examples/${name}`)) as Record<string, any>
        const single = (): Record<string, any> => example('01-single-room.json')
        const house = (): Record<string, any> => example('03-two-level-house.json')

        const wrongReference = single()
        wrongReference.openings[0].wall = 'room-1'
        const levelWithoutLevels = single()
        levelWithoutLevels.walls[0].level = 'ground'
        const loop = readPackageJson(c, 'conformance/repair-stair-from-not-landing.json') as Record<string, any>
        const stairLoop = structuredClone(loop)
        stairLoop.stairs[0].from = { stair: 'stair-left', segment: 1 }
        stairLoop.stairs[1].from = { stair: 'stair-main', segment: 1 }
        stairLoop.stairs[1].segments.push({ type: 'landing', length: 1.2 })
        const ring = (outer: number[][]): Record<string, any> => {
          const d = single()
          d.rooms[0].derived.polygon.outer = outer
          return d
        }
        const longWall = single()
        longWall.walls[0].end = [400, 0]
        const levelsOutOfOrder = house()
        levelsOutOfOrder.levels[1].elevation = -1

        const cases: Array<{ name: string, doc: unknown, issues: string[], warnings?: string }> = [
          { name: 'single room, unedited', doc: single(), issues: [] },
          { name: 'two-level house, unedited', doc: house(), issues: [] },
          { name: 'opening on a room', doc: wrongReference, issues: ['wrong-reference'] },
          { name: 'level named in a file with no levels', doc: levelWithoutLevels, issues: ['dangling-reference', 'level-without-levels'] },
          { name: 'stairs on each other\'s landings', doc: stairLoop, issues: ['stair-loop', 'stair-loop'] },
          { name: 'ring repeating its first point', doc: ring([[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]]), issues: ['ring-closed'] },
          { name: 'ring with consecutive equal points', doc: ring([[0, 0], [4, 0], [4, 0], [4, 3], [0, 3]]), issues: ['ring-duplicate-point'] },
          { name: 'ring crossing itself', doc: ring([[0, 0], [4, 3], [4, 0], [0, 3]]), issues: ['ring-self-intersection'] },
          { name: 'wall over 200 m', doc: longWall, issues: [], warnings: 'more than 200 m' },
          { name: 'levels out of order', doc: levelsOutOfOrder, issues: [], warnings: 'not in ascending order' }
        ]
        const problems: string[] = []
        for (const k of cases) {
          const r = checkOfp(k.doc)
          if (r.schemaErrors.length) problems.push(`${k.name}: not valid against the schema (${r.schemaErrors.map(e => e.message).join('; ')})`)
          const got = [...r.referenceIssues, ...r.ringIssues].map(i => i.issue).sort()
          if (!isDeepStrictEqual(got, [...k.issues].sort())) problems.push(`${k.name}: issues ${JSON.stringify(got)}, expected ${JSON.stringify(k.issues)}`)
          const wantWarning = k.warnings
          if (wantWarning === undefined ? r.warnings.length > 0 : !(r.warnings.length === 1 && r.warnings[0].includes(wantWarning))) {
            problems.push(`${k.name}: warnings ${JSON.stringify(r.warnings)}, expected ${wantWarning === undefined ? 'none' : `one about "${wantWarning}"`}`)
          }
          c.count(1)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'ofp/pin',
      run (c) {
        // The dependency is a commit, and the lock and the installed tree agree with it.
        const SPEC = /^git\+https:\/\/github\.com\/OpenScaleDrawing\/OpenFloorPlan\.git#([0-9a-f]{40})$/
        const read = (rel: string): any => c.readJson(rel)
        const hashOf = (what: string, spec: unknown): string => {
          const m = typeof spec === 'string' ? SPEC.exec(spec) : null
          if (!m) throw new CheckFailed(`${what} is ${JSON.stringify(spec)}, not git+https://github.com/OpenScaleDrawing/OpenFloorPlan.git#<40 hex characters>`)
          return m[1]
        }
        const pinned = hashOf('package.json dependency openfloorplan-spec', read('package.json')?.dependencies?.['openfloorplan-spec'])
        const lock = read('package-lock.json')
        const lockRoot = hashOf('the lock\'s root dependency openfloorplan-spec', lock?.packages?.['']?.dependencies?.['openfloorplan-spec'])
        const resolvedHash = (what: string, entry: any): string => {
          const m = typeof entry?.resolved === 'string' ? /#([0-9a-f]{40})$/.exec(entry.resolved) : null
          if (!m) throw new CheckFailed(`${what} resolves to ${JSON.stringify(entry?.resolved)}, not a commit`)
          return m[1]
        }
        const lockEntry = resolvedHash('the lock\'s node_modules/openfloorplan-spec', lock?.packages?.['node_modules/openfloorplan-spec'])
        // What is installed: a tree left over from another pin, or a `file:` link, is not the pin.
        let installedEntry: string
        try {
          installedEntry = resolvedHash('node_modules/.package-lock.json', read('node_modules/.package-lock.json')?.packages?.['node_modules/openfloorplan-spec'])
        } catch (e) {
          if (e instanceof CheckFailed || e instanceof DidNotRun) throw new DidNotRun(`the installed openfloorplan-spec is not recorded as a pinned commit: ${e.message}`)
          throw e
        }
        const problems: string[] = []
        if (lockRoot !== pinned) problems.push(`the lock's root dependency names ${lockRoot}, package.json ${pinned}`)
        if (lockEntry !== pinned) problems.push(`the lock resolves openfloorplan-spec to ${lockEntry}, package.json names ${pinned}`)
        if (problems.length) fail(problems.join('; '))
        if (installedEntry !== pinned) throw new DidNotRun(`the installed openfloorplan-spec is ${installedEntry}, the pin is ${pinned}: run npm ci`)
        const installed = fs.realpathSync(ofpPackageRoot())
        const expected = fs.realpathSync(path.join(c.root, 'node_modules', 'openfloorplan-spec'))
        if (installed !== expected) throw new DidNotRun(`openfloorplan-spec resolves to ${installed}, not the installed copy at ${expected}`)
        if (fs.lstatSync(path.join(c.root, 'node_modules', 'openfloorplan-spec')).isSymbolicLink()) throw new DidNotRun('node_modules/openfloorplan-spec is a link, not the pinned commit')
      }
    },
    {
      id: 'ofp/element-lists/from-checks',
      run (c) {
        check(ELEMENT_LISTS === PACKAGE_ELEMENT_LISTS, 'src/ofp/checks.ts does not export the package\'s own ELEMENT_LISTS')
        // The order is behaviour: it decides which of two elements with one id is kept.
        check(isDeepStrictEqual([...PACKAGE_ELEMENT_LISTS], EXPECTED_ELEMENT_LISTS),
          `the package lists ${PACKAGE_ELEMENT_LISTS.join(', ')}; expected, in order, ${EXPECTED_ELEMENT_LISTS.join(', ')}`)
        check(Object.isFrozen(PACKAGE_ELEMENT_LISTS), 'the package\'s ELEMENT_LISTS can be changed by a consumer (it is not frozen)')
        check(isDeepStrictEqual(Object.keys(ELEMENT_DEFS).sort(), [...PACKAGE_ELEMENT_LISTS].sort()),
          `ELEMENT_DEFS lists ${Object.keys(ELEMENT_DEFS).join(', ')}; the package lists ${PACKAGE_ELEMENT_LISTS.join(', ')}`)
        // Each list holds its definition, as the schema says.
        const schema = c.parseJson(fs.readFileSync(ofpSchemaPath(), 'utf8'), 'the OFP schema') as { properties?: Record<string, { items?: { $ref?: string } }> }
        for (const list of PACKAGE_ELEMENT_LISTS) {
          const ref = schema.properties?.[list]?.items?.$ref
          check(ref === `#/$defs/${ELEMENT_DEFS[list]}`, `the schema's ${list} holds ${ref}, not #/$defs/${ELEMENT_DEFS[list]}`)
          c.count(1)
        }
      }
    }
  ]
}
