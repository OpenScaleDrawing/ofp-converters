// The pinned OFP checks, through src/ofp/checks.ts: OFP's examples pass, each
// conformance case gives the result OFP's own manifest expects, per-element
// validation agrees with whole-file validation, and a part of the schema can be
// validated on its own by pointer.

import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ELEMENT_LISTS as PACKAGE_ELEMENT_LISTS } from 'openfloorplan-spec/checks'
import { check, fail, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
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
          if (k.issue && !r.referenceIssues.some(i => i.issue === k.issue)) {
            problems.push(`${k.file}: expected ${k.issue}, not detected`)
          }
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
      id: 'ofp/element-lists/from-checks',
      run (c) {
        check(ELEMENT_LISTS === PACKAGE_ELEMENT_LISTS, 'src/ofp/checks.ts does not export the package\'s own ELEMENT_LISTS')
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
