// The values an import fixture's oracle states for an element's keys (its
// `values`, by JSON pointer). A value is one of:
// - a JSON value, which the key must hold exactly;
// - `{ "absent": true }`: the key must be missing;
// - `{ "approx": n, "tol": t }`: a number within t of n.
// Any other object is a value only at a pointer known to hold an object; anywhere
// else it is a form this reader does not know, such as a misspelt one, and reading
// it fails rather than comparing it as a value.

import { canonicalJson } from '../../src/util/jcs.ts'
import { isJsonObject, type Json } from '../../src/util/json.ts'

export type OracleValue = { kind: 'exact', value: Json } | { kind: 'absent' } | { kind: 'approx', approx: number, tol: number }

// The pointers whose value is itself an object.
export const OBJECT_VALUED: ReadonlySet<string> = new Set(['/attachment', '/itemAttributes'])

export class OracleFormError extends Error {}

// Whether an object has exactly these keys.
const keysAre = (o: object, ...keys: string[]): boolean => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k))

export function readOracleValue (pointer: string, v: Json): OracleValue {
  if (!isJsonObject(v)) return { kind: 'exact', value: v }
  if (keysAre(v, 'absent') && v.absent === true) return { kind: 'absent' }
  if (keysAre(v, 'approx', 'tol') && typeof v.approx === 'number' && typeof v.tol === 'number' && v.tol >= 0) return { kind: 'approx', approx: v.approx, tol: v.tol }
  if (OBJECT_VALUED.has(pointer)) return { kind: 'exact', value: v }
  throw new OracleFormError(`${pointer}: ${JSON.stringify(v)} is not a value form this reader knows`)
}

// Whether the value an element holds at a pointer (undefined where it has none)
// is what the oracle states.
export function holds (want: OracleValue, got: Json | undefined): boolean {
  switch (want.kind) {
    case 'absent': return got === undefined
    case 'approx': return typeof got === 'number' && Math.abs(got - want.approx) <= want.tol
    case 'exact': return got !== undefined && canonicalJson(got) === canonicalJson(want.value)
  }
}
