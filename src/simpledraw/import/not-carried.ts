// The OFP content outside the elements that an import has no place for in
// SimpleDraw, each named by its JSON pointer in the file as read, so that what the
// import drops is reported rather than lost silently. Carried: the version, the
// name and description, a display unit SimpleDraw has, the bounds of the view the
// import treats as its canvas, and its id only when that is `simpledraw.canvas`,
// the id every export gives it, a default view that names a view the file has,
// and the file residue (whose own parts are checked as it is read). Elements are
// noted elsewhere, by the repairs or as not converted (an entry of `views` that is
// not an object among them); a list that is not a list is noted here.

import { ELEMENT_DEFS } from '../../ofp/checks.ts'
import { isJsonObject, type Json } from '../../util/json.ts'
import { formatPointer } from '../../util/pointer.ts'
import { CANVAS_VIEW_ID, UNITS_FROM_OFP, canvasViewOf } from '../sections/envelope.ts'

export interface NotCarried {
  pointer: string
  reason: string
}

const LISTS: ReadonlySet<string> = new Set([...Object.keys(ELEMENT_DEFS), 'levels'])

// Whether a view in the list has this id.
export const namesAView = (views: Json | undefined, id: Json | undefined): boolean =>
  typeof id === 'string' && Array.isArray(views) && views.some(v => isJsonObject(v) && v.id === id)

export function notCarried (doc: Json): NotCarried[] {
  const out: NotCarried[] = []
  if (!isJsonObject(doc)) return out
  const note = (tokens: string[], reason: string): void => { out.push({ pointer: formatPointer(tokens), reason }) }
  for (const [k, v] of Object.entries(doc)) {
    switch (k) {
      case 'openfloorplan':
        break
      case 'metadata':
        if (!isJsonObject(v)) { note([k], 'it is not an object'); break }
        for (const [m, mv] of Object.entries(v)) {
          if (m === 'name' || m === 'description') {
            if (typeof mv !== 'string') note([k, m], 'it is not a string')
          } else if (m === 'northAngle' && Array.isArray(doc.compasses) && doc.compasses.length > 0) {
            // Every compass takes it.
          } else note([k, m], 'the import does not carry it')
        }
        break
      case 'displayUnits':
        if (typeof v !== 'string' || !Object.hasOwn(UNITS_FROM_OFP, v)) note([k], 'SimpleDraw has no such display unit')
        break
      case 'views': {
        if (!Array.isArray(v)) { note([k], 'it is not a list'); break }
        const canvas = canvasViewOf(doc)
        v.forEach((view, i) => {
          if (view === canvas) {
            for (const p of Object.keys(view)) {
              if (p === 'bounds') continue
              if (p !== 'id') note([k, String(i), p], 'the canvas has no place for it')
              else if (view.id !== CANVAS_VIEW_ID) note([k, String(i), p], `SimpleDraw names its canvas view ${CANVAS_VIEW_ID}`)
            }
          } else if (isJsonObject(view)) note([k, String(i)], 'SimpleDraw has one view, its canvas')
        })
        break
      }
      case 'defaultView':
        if (!namesAView(doc.views, v)) note([k], 'it names no view the file has')
        break
      case 'extensions':
        if (!isJsonObject(v)) { note([k], 'it is not an object'); break }
        for (const [ns, nv] of Object.entries(v)) {
          if (ns !== 'simpledraw') note([k, ns], 'another tool\'s extension')
          else if (!isJsonObject(nv)) note([k, ns], 'it is not an object, so the file has no file residue')
        }
        break
      default:
        if (!LISTS.has(k)) note([k], 'OFP does not define it')
        else if (!Array.isArray(v)) note([k], 'it is not a list')
    }
  }
  return out
}
