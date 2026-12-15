// Which view a drawing shows (spec section 6.2): the one asked for, else the
// file's default view, else none, which shows every element.

type Obj = Record<string, unknown>

/** The id of the view to use, or null for every element. `requested` must name a view of the file to be used. */
export function viewToUse (doc: Obj, requested?: string): string | null {
  const views = Array.isArray(doc.views) ? doc.views as Obj[] : []
  const exists = (id: unknown): id is string => typeof id === 'string' && views.some(v => v.id === id)
  if (exists(requested)) return requested
  if (exists(doc.defaultView)) return doc.defaultView
  return null
}
