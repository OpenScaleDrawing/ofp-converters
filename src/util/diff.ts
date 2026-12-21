// The difference between two JSON objects as pointer entries, and its
// application. The diff descends into objects and stops at arrays: an array that
// differs is set whole, as is any value whose type differs. Applying the entries
// of diff(from, to) to `from` gives a value equal to `to` as JSON.

import { clone, isJsonObject, jsonEqual, type Json, type JsonObject } from './json.ts'
import { formatPointer, parsePointer } from './pointer.ts'

export interface Entries {
  // Pointer to the value to write, in the target's key order.
  set: Record<string, Json>
  // Pointers to remove, in the source's key order.
  unset: string[]
}

export class ApplyError extends Error {}

// Assigning this key would replace an object's prototype rather than add a
// property, so no entry may name it, and the diff refuses to write one.
const PROTO = '__proto__'

export function diff (from: JsonObject, to: JsonObject): Entries {
  const out: Entries = { set: {}, unset: [] }
  walk(from, to, [], out)
  return out
}

function walk (from: JsonObject, to: JsonObject, at: string[], out: Entries): void {
  for (const k of Object.keys(to)) {
    const a = Object.hasOwn(from, k) ? from[k] : undefined
    const b = to[k]
    if (a !== undefined && jsonEqual(a, b)) continue
    if (k === PROTO) throw new ApplyError(`${formatPointer([...at, k])} names "${PROTO}", which no entry can write`)
    if (isJsonObject(a) && isJsonObject(b)) walk(a, b, [...at, k], out)
    else out.set[formatPointer([...at, k])] = clone(b)
  }
  for (const k of Object.keys(from)) {
    if (Object.hasOwn(to, k)) continue
    if (k === PROTO) throw new ApplyError(`${formatPointer([...at, k])} names "${PROTO}", which no entry can write`)
    out.unset.push(formatPointer([...at, k]))
  }
}

// `doc` with `entries` applied: every `set`, then every `unset`. A `set` creates
// the missing objects on its path; an `unset` of something absent changes
// nothing, and something is absent too when the path to it passes through a
// value that is not an object. A `set` through such a value, or an entry for the
// whole document, cannot be applied. The input is not changed.
export function applyEntries (doc: JsonObject, entries: Partial<Entries>): JsonObject {
  const out = clone(doc)
  applyInPlace(out, entries)
  return out
}

// As applyEntries, changing `doc` itself. When it throws, `doc` may hold some of
// the entries: a caller that needs the application to be all or nothing keeps
// what it needs to restore.
export function applyInPlace (doc: JsonObject, entries: Partial<Entries>): void {
  for (const [pointer, value] of Object.entries(entries.set ?? {})) {
    const { holder, key } = locate(doc, pointer, true)
    holder[key] = clone(value)
  }
  for (const pointer of entries.unset ?? []) {
    const found = locate(doc, pointer, false)
    if (found && Object.hasOwn(found.holder, found.key)) delete found.holder[found.key]
  }
}

function locate (doc: JsonObject, pointer: string, create: true): { holder: JsonObject, key: string }
function locate (doc: JsonObject, pointer: string, create: false): { holder: JsonObject, key: string } | undefined
function locate (doc: JsonObject, pointer: string, create: boolean): { holder: JsonObject, key: string } | undefined {
  const tokens = parsePointer(pointer)
  if (tokens.length === 0) throw new ApplyError('an entry cannot replace or remove the whole document')
  if (tokens.includes(PROTO)) throw new ApplyError(`${pointer} names "${PROTO}", which cannot be written as a property`)
  let holder = doc
  for (const t of tokens.slice(0, -1)) {
    const next = Object.hasOwn(holder, t) ? holder[t] : undefined
    if (isJsonObject(next)) {
      holder = next
    } else if (!create) {
      return undefined
    } else if (next === undefined) {
      const made: JsonObject = {}
      holder[t] = made
      holder = made
    } else {
      throw new ApplyError(`${pointer} passes through a value that is not an object`)
    }
  }
  return { holder, key: tokens[tokens.length - 1] }
}

// The value an entry at `tokens` sees in `v`, entering objects only (entries
// never address an array's members), or undefined if there is none.
export function valueAt (v: Json | undefined, tokens: readonly string[]): Json | undefined {
  let cur = v
  for (const t of tokens) {
    if (!isJsonObject(cur) || !Object.hasOwn(cur, t)) return undefined
    cur = cur[t]
  }
  return cur
}

// The pointer of the first place two values differ as JSON, or undefined if they
// are equal: objects are walked in RFC 8785's key order (UTF-16 code units), arrays
// by index, so the answer does not depend on either side's key order. A key on one
// side only, or an array of another length, differs at that key or array.
export function firstDifference (a: Json | undefined, b: Json | undefined, at: string[] = []): string | undefined {
  if (jsonEqual(a, b)) return undefined
  if (isJsonObject(a) && isJsonObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    for (const k of keys) {
      const d = firstDifference(Object.hasOwn(a, k) ? a[k] : undefined, Object.hasOwn(b, k) ? b[k] : undefined, [...at, k])
      if (d !== undefined) return d
    }
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], [...at, String(i)])
      if (d !== undefined) return d
    }
  }
  return formatPointer(at)
}
