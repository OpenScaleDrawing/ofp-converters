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

// A value given as parsed data that JSON cannot hold: a Date, a Map or another
// class instance, a function, `undefined`, a hole in an array. `pointer` says where.
export class NotJsonError extends Error {
  readonly pointer: string
  constructor (pointer: string, what: string) {
    super(`${pointer === '' ? 'the value' : pointer} is ${what}, which JSON cannot hold`)
    this.pointer = pointer
  }
}

// A deep copy of a JSON value, each object's keys in their order, a key
// `__proto__` kept as a key. Written out rather than `structuredClone`, which is
// several times slower on a whole drawing and grows faster than the drawing does.
// Throws NotJsonError for anything JSON cannot hold, which structuredClone would
// copy as it is (or, for a class instance, as a plain object of its fields).
export function clone<T extends Json> (v: T): T {
  return copy(v, '') as T
}

const escape = (k: string): string => k.replace(/~/g, '~0').replace(/\//g, '~1')

function copy (v: Json, at: string): Json {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (typeof v !== 'object') throw new NotJsonError(at, v === undefined ? 'undefined' : `a ${typeof v}`)
  if (Array.isArray(v)) {
    if (Object.getPrototypeOf(v) !== Array.prototype) throw new NotJsonError(at, 'an instance of a class')
    const out: Json[] = new Array(v.length)
    for (let i = 0; i < v.length; i++) {
      if (!Object.hasOwn(v, i)) throw new NotJsonError(`${at}/${i}`, 'a hole in an array')
      out[i] = copy(v[i], `${at}/${i}`)
    }
    return out
  }
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) throw new NotJsonError(at, `a ${(v as object).constructor?.name ?? 'class'} object`)
  const out: JsonObject = {}
  for (const k of Object.keys(v)) {
    const value = copy(v[k], `${at}/${escape(k)}`)
    if (k === '__proto__') Object.defineProperty(out, k, { value, enumerable: true, writable: true, configurable: true })
    else out[k] = value
  }
  return out
}
