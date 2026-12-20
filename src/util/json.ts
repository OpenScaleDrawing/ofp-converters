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

// A deep copy of a JSON value, each object's keys in their order, a key
// `__proto__` kept as a key. Written out rather than `structuredClone`, which is
// several times slower on a whole drawing and grows faster than the drawing does.
export function clone<T extends Json> (v: T): T {
  return copy(v) as T
}

function copy (v: Json): Json {
  if (typeof v !== 'object' || v === null) return v
  if (Array.isArray(v)) {
    const out: Json[] = new Array(v.length)
    for (let i = 0; i < v.length; i++) out[i] = copy(v[i])
    return out
  }
  const out: JsonObject = {}
  for (const k of Object.keys(v)) {
    if (k === '__proto__') Object.defineProperty(out, k, { value: copy(v[k]), enumerable: true, writable: true, configurable: true })
    else out[k] = copy(v[k])
  }
  return out
}
