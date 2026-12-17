// The OFP content outside the elements that an import has no place for in
// SimpleDraw, each named by its JSON pointer in the file as read, so that what the
// import drops is reported rather than lost silently. Carried: the version, the
// name and description, a display unit SimpleDraw has, the first canvas view's id
// and bounds, a default view that is the file's first view or the canvas view the
// canvas is taken from, and the file residue (whose own parts are checked as it is
// read). Elements are noted by kind elsewhere, as
// not converted yet (an entry of `views` that is not an object among them); a list
// that is not a list is noted here.

import { ELEMENT_DEFS } from '../../ofp/checks.ts'
import { isJsonObject, type Json } from '../../util/json.ts'
import { formatPointer } from '../../util/pointer.ts'
import { CANVAS_VIEW_ID, UNITS_FROM_OFP, canvasFromView } from '../sections/envelope.ts'

export interface NotCarried {
  pointer: string
  reason: string
}

const LISTS: ReadonlySet<string> = new Set([...Object.keys(ELEMENT_DEFS), 'levels'])

// The id of the file's first view, if it has one.
export const firstViewId = (views: Json | undefined): string | undefined => {
  const first = Array.isArray(views) ? views[0] : undefined
  return isJsonObject(first) && typeof first.id === 'string' ? first.id : undefined
}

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
          } else note([k, m], 'the import does not carry it')
        }
        break
      case 'displayUnits':
        if (typeof v !== 'string' || !Object.hasOwn(UNITS_FROM_OFP, v)) note([k], 'SimpleDraw has no such display unit')
        break
      case 'views': {
        if (!Array.isArray(v)) { note([k], 'it is not a list'); break }
        let canvas = false
        v.forEach((view, i) => {
          if (!canvas && isJsonObject(view) && view.id === CANVAS_VIEW_ID) {
            canvas = true
            for (const p of Object.keys(view)) if (p !== 'id' && p !== 'bounds') note([k, String(i), p], 'the canvas has no place for it')
          } else if (isJsonObject(view)) note([k, String(i)], 'SimpleDraw has one view, its canvas')
        })
        break
      }
      case 'defaultView':
        if (v === CANVAS_VIEW_ID && canvasFromView(doc) !== undefined) break
        if (typeof v !== 'string' || v !== firstViewId(doc.views)) note([k], 'SimpleDraw opens on its canvas')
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
