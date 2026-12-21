// Whole-file checks on the samples: each converts to OFP and back exactly, its OFP
// is valid, and rewriting the OFP the way another tool might, without changing
// what it says, still reads back exactly. Plus the file-level edits of the two
// empty samples: a rename, and a description added. Each check comes into scope
// when the build converts every kind its sample holds (test/scope.json).

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { exporting, importing, notesProblems, samplePaths, samplePicture } from '../lib/convert.ts'
import { OTHER_NAMESPACE, reserialise } from '../lib/reserialise.ts'
import { loadOracle } from './defaults.ts'
import { checkOfp, ELEMENT_DEFS, isClean } from '../../src/ofp/checks.ts'
import { firstDifference } from '../../src/util/diff.ts'
import { sha256Hex } from '../../src/util/hash.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { ELEMENT_ARRAYS } from '../../src/simpledraw/load.ts'
import { ROUNDING_SAMPLES } from '../../tools/scope-from-kinds.ts'

// Lengths and coordinates rounded to 0.0001 m come back within this of the
// original (m).
const ROUNDED_WITHIN = 0.00005 + 1e-12

function sameFile (what: string, got: Json, want: Json): void {
  if (canonicalJson(got) !== canonicalJson(want)) fail(`${what}: differs from the original at ${JSON.stringify(firstDifference(got, want))}`)
}

// Equal, except that numbers may differ by ROUNDED_WITHIN.
function nearlySameFile (what: string, got: Json | undefined, want: Json | undefined, at = ''): void {
  if (typeof got === 'number' && typeof want === 'number') {
    if (Math.abs(got - want) > ROUNDED_WITHIN) fail(`${what}: ${at} is ${got}, not within ${ROUNDED_WITHIN} of ${want}`)
    return
  }
  if (Array.isArray(got) && Array.isArray(want) && got.length === want.length) {
    got.forEach((v, i) => nearlySameFile(what, v, want[i], `${at}/${i}`))
    return
  }
  if (isJsonObject(got) && isJsonObject(want)) {
    for (const k of new Set([...Object.keys(got), ...Object.keys(want)])) nearlySameFile(what, got[k], want[k], `${at}/${k}`)
    return
  }
  if (JSON.stringify(got) !== JSON.stringify(want)) fail(`${what}: differs from the original at ${at || '/'}`)
}

// How many numbers differ between two files of the same shape.
function numbersChanged (got: Json | undefined, want: Json | undefined): number {
  if (typeof got === 'number' && typeof want === 'number') return got === want ? 0 : 1
  if (Array.isArray(got) && Array.isArray(want)) return got.reduce((n: number, v, i) => n + numbersChanged(v, want[i]), 0)
  if (isJsonObject(got) && isJsonObject(want)) return Object.keys(want).reduce((n, k) => n + numbersChanged(got[k], want[k]), 0)
  return 0
}

const isEmptyDrawing = (sd: JsonObject): boolean => {
  const data = sd.data as JsonObject
  return ELEMENT_ARRAYS.every(k => !Array.isArray(data[k]) || data[k].length === 0)
}

export default function suite (s: SuiteContext): Case[] {
  const cases: Case[] = []
  for (const [n, rel] of samplePaths(s.root)) {
    const what = `sample ${n}`
    cases.push(
      {
        id: `sample/${n}/round-trip`,
        run (c) {
          const text = c.readText(rel)
          const original = c.parseJson(text, rel) as Json
          const r = exporting(text, what)
          check(sha256Hex(r.bytes) === r.checkedSha256, `${what}: the write-time check read bytes with SHA-256 ${r.checkedSha256}, not the ${sha256Hex(r.bytes)} written`)
          check(r.removed.length === 0 && r.attachmentsRemoved.length === 0, `${what}: the load removed ${JSON.stringify([...r.removed, ...r.attachmentsRemoved])}`)
          const comesBack = (bytes: Uint8Array, how: string): void => {
            const back = importing(bytes, how)
            sameFile(how, back.simpledraw, original)
            const problems = notesProblems(back.notes)
            if (problems.length > 0) fail(`${how}: the import noted ${problems.join('; ')}`)
          }
          comesBack(r.bytes, what)
          const withPictures = exporting(text, what, { images: samplePicture(s.root) })
          if (withPictures.pictures.length > 0) comesBack(withPictures.bytes, `${what} with its pictures`)
        }
      },
      {
        id: `sample/${n}/validation`,
        run (c) {
          const text = c.readText(rel)
          const r = exporting(text, what)
          const issues = checkOfp(JSON.parse(new TextDecoder().decode(r.bytes)))
          if (!isClean(issues)) fail(`${what}: ${JSON.stringify(issues)}`)
          if (isEmptyDrawing(c.parseJson(text, rel) as JsonObject)) {
            const lists = Object.keys(ELEMENT_DEFS).filter(k => Object.hasOwn(r.ofp, k))
            check(lists.length === 0, `${what} has no elements, but its OFP has ${lists.join(', ')}`)
          }
        }
      },
      ...([false, true] as const).map(rounded => ({
        id: `sample/${n}/${rounded ? 'reserialise-rounded' : 'reserialise'}`,
        run (c: Parameters<Case['run']>[0]) {
          const text = c.readText(rel)
          const original = c.parseJson(text, rel) as Json
          const r = exporting(text, what)
          const rewritten = reserialise(r.ofp, loadOracle(c), rounded)
          const issues = checkOfp(rewritten)
          if (!isClean(issues)) throw new Error(`the rewritten OFP is not valid, so the check cannot say anything: ${JSON.stringify(issues)}`)
          const back = importing(JSON.stringify(rewritten), `${what} rewritten`)
          if (rounded) nearlySameFile(`${what} rewritten and rounded`, back.simpledraw, original)
          else sameFile(`${what} rewritten`, back.simpledraw, original)
          // The other tool's view and its extensions, on the file and on each
          // element, are content SimpleDraw has no place for: noted, and nothing
          // else. Its default view is its first view.
          const problems = notesProblems(back.notes, { notCarried: ['/views/0', `/extensions/${OTHER_NAMESPACE}`], lines: ['other-extensions'] })
          if (problems.length > 0) fail(`${what} rewritten: the import noted ${problems.join('; ')}`)
        }
      }))
    )
  }

  // Rounding to OFP's writer precision changes at least one value of each sample
  // known to hold values finer than it, so its rounded rewrite tests something.
  for (const n of ROUNDING_SAMPLES) {
    const rel = samplePaths(s.root).get(n)
    if (rel === undefined) continue
    cases.push({
      id: `sample/${n}/rounding-changed`,
      run (c) {
        const text = c.readText(rel)
        const original = c.parseJson(text, rel) as Json
        const r = exporting(text, `sample ${n}`)
        const back = importing(JSON.stringify(reserialise(r.ofp, loadOracle(c), true)), `sample ${n} rewritten and rounded`)
        const changed = numbersChanged(back.simpledraw, original)
        check(changed > 0, `sample ${n}: rounding changed no value`)
        c.count(changed)
      }
    })
  }

  // A header value another tool edits wins, and the rest of the file residue still
  // applies: the mode, the 3D settings, the app keys.
  const edit = (id: string, n: string, change: (doc: JsonObject) => void, expect: (sd: JsonObject) => void, staleGuarded: string[] = []): Case => ({
    id,
    run (c) {
      const rel = samplePaths(s.root).get(n)
      if (rel === undefined) fail(`there is no sample ${n}`)
      const text = c.readText(rel)
      const want = c.parseJson(text, rel) as JsonObject
      const r = exporting(text, `sample ${n}`)
      const doc = clone(r.ofp)
      change(doc)
      const back = importing(JSON.stringify(doc), `sample ${n} edited`)
      expect(want)
      sameFile(`sample ${n} edited`, back.simpledraw, want)
      const problems = notesProblems(back.notes, { staleGuarded })
      if (problems.length > 0) fail(`sample ${n} edited: the import noted ${problems.join('; ')}`)
    }
  })
  const metadata = (doc: JsonObject): JsonObject => {
    if (!isJsonObject(doc.metadata)) doc.metadata = {}
    return doc.metadata as JsonObject
  }
  cases.push(
    edit('sample/34/rename', '34', d => { metadata(d).name = 'Renamed elsewhere' }, w => { w.name = 'Renamed elsewhere' }),
    edit('sample/35/rename', '35', d => { metadata(d).name = 'Renamed elsewhere' }, w => {
      if (w.mode !== 'basic') fail('sample 35 is not in basic mode, so its rename shows nothing')
      w.name = 'Renamed elsewhere'
    }),
    edit('sample/34/description-added', '34', d => { metadata(d).description = 'Added elsewhere' }, w => {
      if (Object.hasOwn(w, 'description')) fail('sample 34 has a description, so adding one shows nothing')
      w.description = 'Added elsewhere'
    }, ['/description'])
  )
  return cases
}
