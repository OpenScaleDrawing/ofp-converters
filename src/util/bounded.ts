// Lists of problems as a refusal states them, bounded so that what is written and printed
// does not grow with the input: a file with a million bad ids is refused in a few lines.

// The most problems a list names, and the most characters of each.
export const MAX_LISTED = 20
export const MAX_ITEM = 300

// The first `n` characters of `s`, counted as code points and never parted from the
// accents that follow one, and how many were left out; or the whole of `s` where what
// would be left out is no longer than the note that says so.
export function cutText (s: string, n = MAX_ITEM): string {
  const head = [...s.slice(0, 2 * n + 2)]
  if (head.length <= n) return s
  let end = n
  while (end > 0 && /^\p{M}$/u.test(head[end])) end--
  const kept = head.slice(0, end).join('')
  let more = 0
  for (const _ of s.slice(kept.length)) more++
  const note = `... (${more} more characters)`
  return more <= note.length ? s : kept + note
}

// The problems joined with "; ": the first MAX_LISTED, each cut short, then how many more.
export function boundedList (items: readonly string[]): string {
  const named = items.slice(0, MAX_LISTED).map(s => cutText(s))
  const more = items.length - named.length
  return [...named, ...(more > 0 ? [`and ${more} more`] : [])].join('; ')
}
