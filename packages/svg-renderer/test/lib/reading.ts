// Helpers for tests of the reader: reading a fixture's expectations, and
// looking at the result.

import assert from 'node:assert/strict'
import type { ReadResult } from '../../src/read/read.ts'
import type { ReportEntry } from '../../src/report.ts'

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
