// Lists of problems as a refusal states them, bounded so that what is written and printed
// does not grow with the input: a file with a million bad ids is refused in a few lines.

// The most problems a list names, and the most characters of each.
export const MAX_LISTED = 20
export const MAX_ITEM = 300

// The first `n` code units of `s`, less half a pair, and how many were left out.
export function cutText (s: string, n = MAX_ITEM): string {
  if (s.length <= n) return s
  const end = /[\uD800-\uDBFF]/.test(s[n - 1] ?? '') ? n - 1 : n
  return `${s.slice(0, end)}... (${s.length - end} more characters)`
}

// The problems joined with "; ": the first MAX_LISTED, each cut short, then how many more.
export function boundedList (items: readonly string[]): string {
  const named = items.slice(0, MAX_LISTED).map(s => cutText(s))
  const more = items.length - named.length
  return [...named, ...(more > 0 ? [`and ${more} more`] : [])].join('; ')
}
