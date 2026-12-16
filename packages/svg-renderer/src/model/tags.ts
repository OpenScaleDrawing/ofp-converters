// Effective values in the reserved tag namespaces (spec section 6.1): an
// opening, or an item hosted on a wall, inherits its wall's value unless it
// has its own, turns inheritance off, or had a bad tag in that namespace
// removed by the reader (which still blocks inheritance).

import type { ReservedNamespace } from '../read/read.ts'

type Obj = Record<string, unknown>

export const RESERVED_NAMESPACES: readonly ReservedNamespace[] = Object.freeze(['status', 'layer'])

/** An element's own value in a reserved namespace, from its tags: "existing" for "status:existing". */
export function ownReserved (el: Obj, ns: ReservedNamespace): string | undefined {
  if (!Array.isArray(el.tags)) return undefined
  for (const t of el.tags) if (typeof t === 'string' && t.startsWith(`${ns}:`)) return t.slice(ns.length + 1)
  return undefined
}

/** The wall an element inherits tags from, if it inherits. */
function hostWallId (el: Obj): string | undefined {
  if (el.inheritTags === false) return undefined
  if (typeof el.wall === 'string') return el.wall
  const host = el.host
  if (host !== null && typeof host === 'object' && typeof (host as Obj).wall === 'string') return (host as Obj).wall as string
  return undefined
}

/**
 * An element's effective values in the reserved namespaces. `wallById` finds
 * a wall by id; `blocks` are the namespaces in which the reader removed a tag
 * from this element.
 */
export function effectiveReserved (
  el: Obj,
  wallById: (id: string) => Obj | undefined,
  blocks: ReadonlySet<ReservedNamespace> = new Set()
): Partial<Record<ReservedNamespace, string>> {
  const out: Partial<Record<ReservedNamespace, string>> = {}
  const wallId = hostWallId(el)
  const wall = wallId === undefined ? undefined : wallById(wallId)
  for (const ns of RESERVED_NAMESPACES) {
    const own = ownReserved(el, ns)
    const value = own ?? (blocks.has(ns) || !wall ? undefined : ownReserved(wall, ns))
    if (value !== undefined) out[ns] = value
  }
  return out
}

/**
 * An element's effective tags (spec section 6.1): its own, plus its host
 * wall's when it inherits, except the wall's tags in a reserved namespace
 * where the element has its own value or blocks inheritance.
 */
export function effectiveTags (
  el: Obj,
  wallById: (id: string) => Obj | undefined,
  blocks: ReadonlySet<ReservedNamespace> = new Set()
): Set<string> {
  const own = Array.isArray(el.tags) ? el.tags.filter((t): t is string => typeof t === 'string') : []
  const out = new Set(own)
  const wallId = hostWallId(el)
  const wall = wallId === undefined ? undefined : wallById(wallId)
  if (!wall || !Array.isArray(wall.tags)) return out
  for (const t of wall.tags) {
    if (typeof t !== 'string') continue
    const ns = RESERVED_NAMESPACES.find(n => t.startsWith(`${n}:`))
    if (ns !== undefined && (blocks.has(ns) || ownReserved(el, ns) !== undefined)) continue
    out.add(t)
  }
  return out
}
