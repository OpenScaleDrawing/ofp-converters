// Helpers for tests of the reader: reading a fixture's expectations, and
// looking at the result.

import assert from 'node:assert/strict'
import type { ReadResult } from '../../src/read/read.ts'
import type { ReportEntry } from '../../src/report.ts'
import { effectiveReserved } from '../../src/model/tags.ts'
import { stairLevel } from '../../src/model/levels.ts'
import { viewToUse } from '../../src/model/views.ts'

type Obj = Record<string, unknown>

/** Each report entry as [row, id], or [row, at] when it has no id; sorted. */
export function pairs (entries: readonly ReportEntry[]): Array<[string, string]> {
  return entries.map((e): [string, string] => [e.row, e.id ?? e.at ?? '']).sort(comparePairs)
}

export function comparePairs (a: readonly string[], b: readonly string[]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
}

/** The ids in a list of the repaired file, in order. */
export function ids (result: ReadResult, list: string): string[] {
  const l = result.doc?.[list]
  return Array.isArray(l) ? l.map(e => (e as Obj).id as string) : []
}

/** The element of the repaired file with that id, in that list. */
export function element (result: ReadResult, list: string, id: string): Obj | undefined {
  const l = result.doc?.[list]
  return Array.isArray(l) ? (l as Obj[]).find(e => e.id === id) : undefined
}

/** A value in the repaired file by "list/id.path.to.value"; "$absent" when there is none. */
export function valueAt (result: ReadResult, address: string): unknown {
  const m = /^([A-Za-z]+)\/([^.]+)(?:\.(.*))?$/.exec(address)
  assert.ok(m, `not an address: ${address}`)
  const el = element(result, m[1], m[2])
  assert.ok(el, `${m[1]}/${m[2]} is not in the repaired file`)
  let v: unknown = el
  for (const key of m[3] ? m[3].split('.') : []) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, key)) return '$absent'
    v = (v as Obj)[key]
  }
  return v
}

/** Freezes a value and everything in it, so any write to the caller's data throws. */
export function deepFreeze<T> (v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const c of Object.values(v)) deepFreeze(c)
  }
  return v
}

/** Every test of the reader asserts the final check found nothing left to repair. */
export function assertNoRendererFault (result: ReadResult): void {
  assert.deepEqual(result.report.rendererFaults, [], 'the final check found a problem the reader should have repaired')
}

/** What a reading fixture or conformance case says the reader must make of its file. */
export interface Expect {
  version?: string
  repaired: Array<[string, string]>
  dropped: Array<[string, string]>
  limits?: Array<[string, string]>
  kept?: Record<string, string[]>
  values?: Record<string, unknown>
  resolved?: Record<string, [string, number]>
  tagBlocks?: Record<string, string[]>
  effective?: Record<string, Record<string, string>>
  unknownOperations?: Record<string, string>
  unknownTypes?: Record<string, string>
  stairLevels?: Record<string, string>
  /** The view drawn by default: its id, or null for every element. */
  view?: string | null
  /** Each item's type as read. */
  types?: Record<string, string>
}

/** Checks a read against a fixture's or conformance case's expectations. */
export function check (result: ReadResult, expect: Expect): void {
  assertNoRendererFault(result)
  assert.equal(result.report.rejected, undefined)
  if (expect.version !== undefined) assert.equal(result.report.version, expect.version)
  assert.deepEqual(pairs(result.report.repaired), [...expect.repaired].sort(comparePairs), 'repaired')
  assert.deepEqual(pairs(result.report.dropped), [...expect.dropped].sort(comparePairs), 'dropped')
  assert.deepEqual(pairs(result.report.limits), [...(expect.limits ?? [])].sort(comparePairs), 'limits')
  for (const [list, kept] of Object.entries(expect.kept ?? {})) assert.deepEqual(ids(result, list), kept, `kept ${list}`)
  for (const [address, value] of Object.entries(expect.values ?? {})) assert.deepEqual(valueAt(result, address), value, address)
  for (const [address, [list, index]] of Object.entries(expect.resolved ?? {})) {
    const target = valueAt(result, address) as string
    const origin = result.origin.get(target)
    assert.ok(origin, `${address} names ${target}, which is not in the file`)
    assert.deepEqual([origin.list, origin.index], [list, index], `${address} resolves to ${target}`)
  }
  if (expect.tagBlocks) {
    assert.deepEqual(Object.fromEntries([...result.tagBlocks].map(([k, v]) => [k, [...v].sort()])), expect.tagBlocks, 'tag blocks')
  }
  const wall = (id: string): Obj | undefined => element(result, 'walls', id)
  for (const [id, want] of Object.entries(expect.effective ?? {})) {
    const origin = result.origin.get(id)
    assert.ok(origin, `${id} is not in the file`)
    const el = element(result, origin.list, id) as Obj
    assert.deepEqual(effectiveReserved(el, wall, result.tagBlocks.get(id)), want, `effective tags of ${id}`)
  }
  if (expect.unknownOperations) assert.deepEqual(Object.fromEntries(result.unknownOperations), expect.unknownOperations)
  else assert.equal(result.unknownOperations.size, 0)
  if (expect.unknownTypes) assert.deepEqual(Object.fromEntries(result.unknownTypes), expect.unknownTypes)
  else assert.equal(result.unknownTypes.size, 0)
  if (expect.view !== undefined) assert.equal(viewToUse(result.doc ?? {}), expect.view, 'view')
  if (expect.types) {
    const items = (result.doc?.items ?? []) as Obj[]
    assert.deepEqual(Object.fromEntries(items.map(i => [i.id, i.type])), expect.types, 'item types')
  }
  for (const [id, level] of Object.entries(expect.stairLevels ?? {})) {
    const stair = element(result, 'stairs', id) as Obj
    assert.equal(stairLevel(stair, s => element(result, 'stairs', s), ids(result, 'levels')), level, `level of ${id}`)
  }
}

