// RFC 6901 JSON pointers. A token escapes `~` as `~0` and `/` as `~1`; decoding
// replaces `~1` before `~0`, so `~01` is the token `~1`, never `/`.

import { isJsonObject, type Json } from './json.ts'

export class PointerError extends Error {}

export function escapeToken (token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1')
}

export function unescapeToken (token: string): string {
  if (/~(?![01])/.test(token)) throw new PointerError(`not a JSON pointer token: ${JSON.stringify(token)} (a "~" must be followed by 0 or 1)`)
  return token.replace(/~1/g, '/').replace(/~0/g, '~')
}

export function parsePointer (pointer: string): string[] {
  if (pointer === '') return []
  if (!pointer.startsWith('/')) throw new PointerError(`not a JSON pointer: ${JSON.stringify(pointer)}`)
  return pointer.slice(1).split('/').map(unescapeToken)
}

export function formatPointer (tokens: readonly string[]): string {
  return tokens.map(t => '/' + escapeToken(t)).join('')
}

const INDEX = /^(0|[1-9]\d*)$/

// The value at `pointer`, or undefined if there is none. An array is entered
// only by a decimal index without leading zeros.
// The pointers of the numbers in `v` that are not finite: values arithmetic made,
// since JSON cannot hold one.
export function notFinite (v: Json, at: readonly string[] = []): string[] {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [formatPointer(at)]
  if (Array.isArray(v)) return v.flatMap((x, i) => notFinite(x, [...at, String(i)]))
  if (v !== null && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => notFinite(x, [...at, k]))
  return []
}

export function getAt (doc: Json, pointer: string | readonly string[]): Json | undefined {
  let cur: Json | undefined = doc
  for (const t of typeof pointer === 'string' ? parsePointer(pointer) : pointer) {
    if (Array.isArray(cur)) cur = INDEX.test(t) ? cur[Number(t)] : undefined
    else if (isJsonObject(cur)) cur = Object.hasOwn(cur, t) ? cur[t] : undefined
    else return undefined
  }
  return cur
}
