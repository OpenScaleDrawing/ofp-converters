// Points. A point a line or curve uses comes back through that element's
// residue `ids`; a point nothing uses (a marker in the editor) has no core form,
// and goes whole into the file residue's `elements`.

import type { JsonObject } from '../../util/json.ts'
import { simpledrawKinds } from '../kinds.ts'

// The points no line or curve uses, as the file holds them, in file order.
export function freePoints (file: JsonObject): JsonObject[] {
  const data = file.data as JsonObject
  const points = Array.isArray(data.points) ? data.points as JsonObject[] : []
  return simpledrawKinds(file)
    .filter(el => el.list === 'points' && el.kinds.includes('point'))
    .map(el => points[el.index])
}
