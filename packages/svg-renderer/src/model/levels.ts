// Which level a staircase is on (spec sections 13.3 and 17.1): its `from`
// level; or, when it starts on another staircase's landing, that staircase's
// level, recursively; otherwise the first level.

type Obj = Record<string, unknown>

/**
 * The id of the level a staircase is on, or undefined when the file has no
 * levels (the implied level). `levels` are the level ids, lowest first.
 * Loop-safe: the reader breaks loops of landings, but a loop met here still
 * ends, on the first level. With a `cache` shared across calls, every
 * staircase on the walked chain is remembered, so each chain is walked once
 * however many staircases are on it.
 */
export function stairLevel (
  stair: Obj,
  stairById: (id: string) => Obj | undefined,
  levels: readonly string[],
  cache: Map<Obj, string | undefined> = new Map()
): string | undefined {
  const levelIds = new Set(levels)
  const path: Obj[] = []
  const onPath = new Set<Obj>()
  let result: string | undefined = levels[0]
  let cur: Obj | undefined = stair
  while (cur) {
    if (cache.has(cur)) { result = cache.get(cur); break }
    if (onPath.has(cur)) break
    onPath.add(cur)
    path.push(cur)
    const from: unknown = cur.from
    if (typeof from === 'string' && levelIds.has(from)) { result = from; break }
    if (from !== null && typeof from === 'object' && typeof (from as Obj).stair === 'string') {
      cur = stairById((from as Obj).stair as string)
    } else {
      break
    }
  }
  for (const s of path) cache.set(s, result)
  return result
}
