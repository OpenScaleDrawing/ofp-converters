// The one reader of the values an oracle states: an import fixture's oracle, for an
// element's keys (its `values`, by JSON pointer), and an expected core-values file, for
// an OFP element's or the file's. A value is one of:
// - a JSON value, which the key must hold exactly;
// - `{ "absent": true }`: the key must be missing;
// - `{ "approx": n, "tol": t }`: a number within t of n, t at most MOST_TOLERANCE, so
//   that no tolerance makes a value hold for anything.
// An object that uses one of those words in any other way is a form this reader does
// not know, such as a misspelt one, and reading it fails rather than comparing it as a
// value. Any other object is a value only where the caller says an object may be one
// (`objectAt`): for an import oracle, at a pointer known to hold an object.

import { MOST_TOLERANCE } from './oracle-form.ts'
import { isJsonObject, jsonEqual, type Json } from '../../src/util/json.ts'

export type OracleValue = { kind: 'exact', value: Json } | { kind: 'absent' } | { kind: 'approx', approx: number, tol: number }

// The pointers of an import oracle whose value is itself an object.
export const OBJECT_VALUED: ReadonlySet<string> = new Set(['/attachment', '/itemAttributes'])

export class OracleFormError extends Error {}

const FORM_WORDS = ['absent', 'approx', 'tol']

// Whether an object has exactly these keys.
const keysAre = (o: object, ...keys: string[]): boolean => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k))

export function readOracleValue (pointer: string, v: Json, objectAt: (pointer: string) => boolean = p => OBJECT_VALUED.has(p)): OracleValue {
  if (!isJsonObject(v)) return { kind: 'exact', value: v }
  if (FORM_WORDS.some(w => Object.hasOwn(v, w))) {
    if (keysAre(v, 'absent') && v.absent === true) return { kind: 'absent' }
    if (keysAre(v, 'approx', 'tol') && typeof v.approx === 'number' && typeof v.tol === 'number' && v.tol >= 0 && v.tol <= MOST_TOLERANCE) return { kind: 'approx', approx: v.approx, tol: v.tol }
  } else if (objectAt(pointer)) return { kind: 'exact', value: v }
  throw new OracleFormError(`${pointer}: ${JSON.stringify(v)} is not a value form this reader knows`)
}

// Whether the value an element holds at a pointer (undefined where it has none)
// is what the oracle states.
export function holds (want: OracleValue, got: Json | undefined): boolean {
  switch (want.kind) {
    case 'absent': return got === undefined
    case 'approx': return typeof got === 'number' && Math.abs(got - want.approx) <= want.tol
    case 'exact': return got !== undefined && jsonEqual(got, want.value)
  }
}
