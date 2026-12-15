// Which level a staircase is on (spec sections 13.3 and 17.1): its `from`
// level; or, when it starts on another staircase's landing, that staircase's
// level, recursively; otherwise the first level.

type Obj = Record<string, unknown>

/**
 * The id of the level a staircase is on, or undefined when the file has no
 * levels (the implied level). `levels` are the level ids, lowest first.
 * Loop-safe: the reader breaks loops of landings, but a loop met here still
 * ends, on the first level.
 */
export function stairLevel (stair: Obj, stairById: (id: string) => Obj | undefined, levels: readonly string[]): string | undefined {
  const seen = new Set<Obj>()
  let cur: Obj | undefined = stair
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const from: unknown = cur.from
    if (typeof from === 'string' && levels.includes(from)) return from
    if (from !== null && typeof from === 'object' && typeof (from as Obj).stair === 'string') {
      cur = stairById((from as Obj).stair as string)
    } else {
      break
    }
  }
  return levels[0]
}
