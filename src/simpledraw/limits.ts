// How large a file this version of the converter reads. Its work grows faster than
// the number of elements a file holds, and far past this limit a conversion runs out
// of memory, so a larger file is refused, in either direction, before any is done.

import { isJsonObject, type Json } from '../util/json.ts'

export const MAX_ELEMENTS = 50_000

// The elements a file holds: the entries of every list `lists` holds.
export function elementCount (lists: Json | undefined): number {
  if (!isJsonObject(lists)) return 0
  let n = 0
  for (const v of Object.values(lists)) if (Array.isArray(v)) n += v.length
  return n
}

export const tooLarge = (n: number): string => `it holds ${n} elements, and the converter reads up to ${MAX_ELEMENTS}`
