// Which kinds this build converts. The converter is built kind by kind; until
// every kind is converted, an export of a file holding any other kind is refused,
// naming the kinds, and an import lists the OFP elements of other kinds as not
// converted yet, rather than drop them silently. The kind names are those of
// kinds.ts. This file goes once every kind is converted.

import { ofpKinds, simpledrawKinds } from './kinds.ts'

export const LANDED_SIMPLEDRAW: ReadonlySet<string> = new Set(['point'])
export const LANDED_OFP: ReadonlySet<string> = new Set(['view'])

// The SimpleDraw kinds in a file that this build does not convert, each once, in
// the order first met.
export function unlandedSimpleDrawKinds (file: unknown): string[] {
  const out = new Set<string>()
  for (const el of simpledrawKinds(file)) for (const k of el.kinds) if (!LANDED_SIMPLEDRAW.has(k)) out.add(k)
  return [...out]
}

// The OFP elements of a file that this build does not convert: list, index, id
// and kind. A top-level array OFP does not define holds no OFP elements.
export function unlandedOfpElements (doc: unknown): { list: string, index: number, id: string | undefined, kind: string }[] {
  const out: { list: string, index: number, id: string | undefined, kind: string }[] = []
  for (const el of ofpKinds(doc)) {
    if (el.kinds.some(k => k.startsWith('unknown:list-'))) continue
    const kind = el.kinds.find(k => !LANDED_OFP.has(k))
    if (kind !== undefined) out.push({ list: el.list, index: el.index, id: el.id, kind })
  }
  return out
}
