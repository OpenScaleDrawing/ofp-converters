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
    if (isJsonObject(a) && isJsonObject(b)) walk(a, b, [...at, k], out)
    else out.set[formatPointer([...at, k])] = clone(b)
  }
  for (const k of Object.keys(from)) {
    if (!Object.hasOwn(to, k)) out.unset.push(formatPointer([...at, k]))
  }
}

export class ApplyError extends Error {}

// `doc` with `entries` applied: every `set`, then every `unset`. A `set` creates
// the missing objects on its path; an `unset` of something absent changes
// nothing. A pointer that passes through a value that is not an object, or that
// is the whole document, cannot be applied. The input is not changed.
export function applyEntries (doc: JsonObject, entries: Partial<Entries>): JsonObject {
  const out = clone(doc)
  for (const [pointer, value] of Object.entries(entries.set ?? {})) {
    const { holder, key } = locate(out, pointer, true)
    holder[key] = clone(value)
  }
  for (const pointer of entries.unset ?? []) {
    const found = locate(out, pointer, false)
    if (found) delete found.holder[found.key]
  }
  return out
}

function locate (doc: JsonObject, pointer: string, create: true): { holder: JsonObject, key: string }
function locate (doc: JsonObject, pointer: string, create: false): { holder: JsonObject, key: string } | undefined
function locate (doc: JsonObject, pointer: string, create: boolean): { holder: JsonObject, key: string } | undefined {
  const tokens = parsePointer(pointer)
  if (tokens.length === 0) throw new ApplyError('an entry cannot replace or remove the whole document')
  // Assigning this key would replace an object's prototype rather than add a property.
  if (tokens.includes('__proto__')) throw new ApplyError(`${pointer} names "__proto__", which cannot be written as a property`)
  let holder = doc
  for (const t of tokens.slice(0, -1)) {
    const next = Object.hasOwn(holder, t) ? holder[t] : undefined
    if (next === undefined) {
      if (!create) return undefined
      const made: JsonObject = {}
      holder[t] = made
      holder = made
    } else if (isJsonObject(next)) {
      holder = next
    } else {
      throw new ApplyError(`${pointer} passes through a value that is not an object`)
    }
  }
  return { holder, key: tokens[tokens.length - 1] }
}
