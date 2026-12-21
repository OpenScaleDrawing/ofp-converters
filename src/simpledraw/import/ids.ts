// SimpleDraw ids for what an import rebuilds without a residue to name it. An
// element keeps its OFP id when that already has SimpleDraw's form for its kind
// and no one with a stronger claim holds it; otherwise its id is the kind's
// prefix and the first 10 characters of the base64url SHA-256 of a name (the OFP
// id, or for a point the smallest `<wall id>:<end>` among the ends it joins), with
// `#2`, `#3` … added to the name on a clash. Claims are taken in this order: ids
// that residues which apply give back, then OFP ids with SimpleDraw's form, then
// the ids of the file residue's elements; names are then given in OFP list order,
// each element before the points made for it.

import type { JsonObject } from '../../util/json.ts'
import { shapeItem } from '../sections/shapes.ts'
import { sha256Base64url } from '../../util/sha256.ts'

export type Prefix = 'p' | 'l' | 'c' | 'li' | 'i' | 't'

export const hasForm = (id: string, prefix: Prefix | undefined): boolean => prefix !== undefined && new RegExp(`^${prefix}-[A-Za-z0-9_-]{10}$`).test(id)

// The prefix of the SimpleDraw element each OFP list's element is rebuilt as, under
// its own id.
export const PREFIX_OF: Readonly<Record<string, Prefix>> = { walls: 'l', separators: 'l', floorOpenings: 'l', areas: 'l', openings: 'li', labels: 't', rooms: 't', items: 'i', stairs: 'i', shapes: 'l', images: 'i', compasses: 'i', scaleBars: 'i' }

// The same for one element: a shape or area is rebuilt as a curve, as a shape, or as lines;
// `lines` says that a residue makes it a chain of lines, whatever its outline.
export const prefixOf = (list: string, el: JsonObject, lines = false): Prefix | undefined =>
  list === 'shapes' && el.kind === 'curve' ? 'c' : !lines && shapeItem(list, el, '') !== undefined ? 'i' : Object.hasOwn(PREFIX_OF, list) ? PREFIX_OF[list] : undefined

const hashed = (prefix: Prefix, name: string): string =>
  `${prefix}-${sha256Base64url(name).slice(0, 10)}`

export class Ids {
  // Every id claimed so far, by whom: a residue's carrier, an OFP element's own
  // id, or a file-residue element.
  private readonly claimed = new Map<string, string>()
  private readonly given = new Set<string>()

  // A claim on `id` by `by`. The first claim stands.
  claim (id: string, by: string): void {
    if (!this.claimed.has(id)) this.claimed.set(id, by)
  }

  // An id `by` already holds by its claim (a residue's carrier giving back its
  // own ids), marked as given.
  take (id: string): string {
    this.given.add(id)
    return id
  }

  // The id for the element `by`: its own OFP id when that has the kind's form, is
  // claimed by it (no stronger claim took it first) and is not yet given;
  // otherwise a name hashed from `name`.
  own (id: string | undefined, prefix: Prefix, by: string, name: string): string {
    if (id !== undefined && hasForm(id, prefix) && this.claimed.get(id) === by && !this.given.has(id)) return this.take(id)
    return this.fresh(prefix, name)
  }

  // A new id hashed from `name`, clear of every claim and every id given.
  fresh (prefix: Prefix, name: string): string {
    for (let k = 1; ; k++) {
      const id = hashed(prefix, k === 1 ? name : `${name}#${k}`)
      if (!this.claimed.has(id) && !this.given.has(id)) return this.take(id)
    }
  }
}
