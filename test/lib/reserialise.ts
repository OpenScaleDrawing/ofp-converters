// Another tool rewriting an OFP file without changing what it says: every object's
// keys reordered, OFP's defaults written out (from the defaults oracle, not from
// the converter's own table), orientation angles written below 0 or above 360,
// colours in upper case, `derived` hints and another tool's extension added, and
// an extra view made the default. With `rounded`, every number is also rounded
// to OFP's writer precision: lengths to 0.0001 m, angles to 0.001 degrees. Reading
// the result back must give what reading the original gives.

import { ELEMENT_DEFS, validateElement } from '../../src/ofp/checks.ts'
import { clone, isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'
import { parsePointer } from '../../src/util/pointer.ts'
import { roundTo } from '../../src/util/round.ts'
import type { OracleEntry } from '../suites/defaults.ts'

const ORIENTATIONS = new Set(['rotation', 'direction', 'startAngle', 'northAngle'])
const ANGLES = new Set([...ORIENTATIONS, 'sweep', 'openAngle', 'angle', 'turn'])
const COLOURS = new Set(['stroke', 'fill', 'color'])
export const OTHER_NAMESPACE = 'othertool'
export const OTHER_VIEW = 'othertool-view'

// The oracle's constant defaults for an element of `kind` that it does not state,
// written out. A path with `*` is written at every index the element has. A
// default whose writing would make a valid element invalid (one inside an object
// the element must not have, such as a label's `attachment` beside its
// `position`) is not written: another tool writes only what OFP allows.
function writeDefaults (kind: string, element: JsonObject, oracle: readonly OracleEntry[], list?: string): void {
  for (const e of oracle) {
    if (list !== undefined && validateElement(list, element).length === 0) {
      const before = clone(element)
      writeDefaults(kind, element, [e])
      if (validateElement(list, element).length > 0) {
        for (const k of Object.keys(element)) delete element[k]
        Object.assign(element, before)
      }
      continue
    }
    if (e.kind !== kind && e.kind !== 'element') continue
    if (!Object.hasOwn(e, 'value')) continue
    for (const tokens of expand(element, parsePointer(e.path))) {
      let holder: Json = element
      for (const t of tokens.slice(0, -1)) {
        if (Array.isArray(holder)) { holder = holder[Number(t)]; continue }
        if (!isJsonObject(holder)) break
        if (!Object.hasOwn(holder, t)) holder[t] = {}
        holder = holder[t]
      }
      if (!isJsonObject(holder)) continue
      const when = e.when ?? {}
      if (!Object.entries(when).every(([p, v]) => JSON.stringify(valueIn(holder as JsonObject, p)) === JSON.stringify(v))) continue
      const key = tokens[tokens.length - 1]
      if (!Object.hasOwn(holder, key)) holder[key] = clone(e.value as Json)
    }
  }
}

function valueIn (holder: JsonObject, pointer: string): Json | undefined {
  let at: Json | undefined = holder
  for (const t of parsePointer(pointer)) at = isJsonObject(at) ? at[t] : Array.isArray(at) ? at[Number(t)] : undefined
  return at
}

// Every concrete path a pattern names in `element`, `*` standing for each index of
// an array the element has there.
function expand (element: Json, tokens: string[], at: string[] = []): string[][] {
  const i = tokens.indexOf('*')
  if (i < 0) return [[...at, ...tokens]]
  let arr: Json | undefined = element
  for (const t of tokens.slice(0, i)) arr = isJsonObject(arr) ? arr[t] : Array.isArray(arr) ? arr[Number(t)] : undefined
  if (!Array.isArray(arr)) return []
  return arr.flatMap((v, n) => expand(v, tokens.slice(i + 1), [...at, ...tokens.slice(0, i), String(n)]))
}

function rewrite (v: Json, key: string | undefined, rounded: boolean): Json {
  if (typeof v === 'number') {
    let n = v
    if (key !== undefined && ORIENTATIONS.has(key)) n = n > 0 ? n - 360 : n + 360
    if (rounded) n = roundTo(n, key !== undefined && ANGLES.has(key) ? 3 : 4)
    return n
  }
  if (typeof v === 'string') return key !== undefined && COLOURS.has(key) && v.startsWith('#') ? v.toUpperCase() : v
  if (Array.isArray(v)) return v.map(x => rewrite(x, undefined, rounded))
  if (!isJsonObject(v)) return v
  const out: JsonObject = {}
  for (const k of Object.keys(v).reverse()) out[k] = rewrite(v[k], k, rounded)
  return out
}

export function reserialise (doc: JsonObject, oracle: readonly OracleEntry[], rounded = false): JsonObject {
  const d = clone(doc)
  for (const [list, kind] of Object.entries(ELEMENT_DEFS)) {
    const arr = d[list]
    if (!Array.isArray(arr)) continue
    for (const el of arr) {
      if (!isJsonObject(el)) continue
      writeDefaults(kind, el, oracle, list)
      if (!Object.hasOwn(el, 'derived')) {
        el.derived = {}
        if (validateElement(list, el).length > 0) delete el.derived
      }
      el.extensions = { ...(isJsonObject(el.extensions) ? el.extensions : {}), [OTHER_NAMESPACE]: { note: 'kept by another tool' } }
    }
  }
  if (Array.isArray(d.levels)) for (const l of d.levels) if (isJsonObject(l)) writeDefaults('level', l, oracle)
  d.extensions = { ...(isJsonObject(d.extensions) ? d.extensions : {}), [OTHER_NAMESPACE]: { note: 'kept by another tool' } }
  d.views = [{ id: OTHER_VIEW, name: 'Another tool\'s view' }, ...(Array.isArray(d.views) ? d.views : [])]
  d.defaultView = OTHER_VIEW
  return rewrite(d, undefined, rounded) as JsonObject
}
