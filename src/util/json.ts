// JSON values, and equality as JSON: two values are equal when they serialise
// to the same JSON text up to key order. Unlike node's deep equality, 0 and -0
// are equal (JSON cannot tell them apart).

export type Json = null | boolean | number | string | Json[] | JsonObject
export type JsonObject = { [k: string]: Json }

export const isJsonObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)

// Whether a value is truthy as JavaScript tests it (JSON holds no NaN).
export const isTruthy = (v: Json | undefined): boolean => v !== undefined && v !== null && v !== false && v !== 0 && v !== ''

export function jsonEqual (a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]))
  if (isJsonObject(a)) {
    if (!isJsonObject(b)) return false
    const ka = Object.keys(a)
    return ka.length === Object.keys(b).length && ka.every(k => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]))
  }
  return false
}

export function clone<T extends Json> (v: T): T {
  return structuredClone(v)
}
