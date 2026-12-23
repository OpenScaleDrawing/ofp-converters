// The fingerprint of an OFP element's core, and the canonical form it is taken
// on. A residue applies only while the fingerprint of the core it was written
// against still matches, so the canonical form decides which rewrites by another
// tool count as edits. See DESIGN-NOTES.md, "Fingerprints".

import { ELEMENT_KINDS, defaultFor } from '../ofp/defaults.ts'
import { CanonicalError, canonicalJson } from '../util/jcs.ts'
import { sha256Hex } from '../util/hash.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../util/json.ts'
import { formatPointer } from '../util/pointer.ts'
import { mod360, roundTo } from '../util/round.ts'
import { FINGERPRINT_HEX_DIGITS, FINGERPRINT_PLACES } from './constants.ts'

// Thrown for a core or read element with a value that has no canonical form. The
// element's fingerprint cannot be computed, so it cannot be shown unchanged.
export { CanonicalError } from '../util/jcs.ts'

export type ElementKind = typeof ELEMENT_KINDS[number]
// What can be put in canonical form: an element, by its schema definition name; a
// level, whose defaults the table also knows; or the file's metadata, which has
// none. A kind outside these would silently remove no defaults, so it is refused.
export type FingerprintKind = ElementKind | 'level' | 'metadata'
const KINDS = new Set<string>([...ELEMENT_KINDS, 'level', 'metadata'])

// What the canonical form may know beyond the element and the elements it reads.
export interface FingerprintContext {
  // The file's `displayUnits`. It is the default of a scale bar's `units`, and
  // nothing else reads it.
  displayUnits?: string
}

// Another element whose properties an element's rebuild reads.
export interface ReadElement {
  // The key it is written under in `reads`: the element's OFP id, or
  // METADATA_KEY for the file's metadata.
  id: string
  // Its schema definition name, whose defaults apply to it; "metadata" for the
  // file's metadata, which has none.
  kind: FingerprintKind
  // The element as the file holds it, or undefined if the file has none.
  element: JsonObject | undefined
  read: Read
  // Its own fingerprint, where the caller has it already.
  own?: string
}

// The properties read; "core" for the whole core; "centre" for those its centre
// is computed from, which depend on its kind (CENTRE_FROM); "label-centre" for
// those less what an attached label does not read of it (NOT_READ_BY_LABEL);
// "fingerprint" for its own fingerprint, which stands for its whole core at a fixed
// length, so that many elements can read one large one.
export type Read = readonly string[] | 'core' | 'centre' | 'label-centre' | 'fingerprint'

// The `reads` key of the file's metadata. `#` cannot occur in an OFP id.
export const METADATA_KEY = '#metadata'

// The other elements each kind's rebuild reads, by the relation that finds them.
// Resolving a relation against a file belongs to the rule for that kind; this
// table is what the fingerprint covers once it is resolved.
export type Relation =
  | 'host-wall' // an opening's `wall`
  | 'measured-wall' // the wall a dimension's `of` names
  | 'measured-line' // the shape holding the plain line a dimension's residue names
  | 'attachment-target' // a label's core `attachment` target
  | 'attached-stair' // the staircase a label's text is attached to in its residue
  | 'from-stair' // the staircase a staircase's `from` names
  | 'file-metadata' // the file's `metadata`
  | 'grid-lines' // a grid outline's lines, `<id>.c1`… and `<id>.r1`…
  | 'arc-fill' // a filled arc's `<id>.fill` polygon
  | 'run-worktop' // the worktop of a kitchen unit's run

export interface AlsoCovers {
  kind: ElementKind
  relation: Relation
  read: Read
}

export const ALSO_COVERS: readonly AlsoCovers[] = [
  { kind: 'opening', relation: 'host-wall', read: ['leftWidth', 'rightWidth'] },
  { kind: 'dimension', relation: 'measured-wall', read: ['leftWidth', 'rightWidth'] },
  { kind: 'dimension', relation: 'measured-line', read: 'fingerprint' },
  { kind: 'label', relation: 'attachment-target', read: 'label-centre' },
  { kind: 'label', relation: 'attached-stair', read: 'core' },
  { kind: 'stair', relation: 'from-stair', read: 'core' },
  { kind: 'compass', relation: 'file-metadata', read: ['northAngle'] },
  { kind: 'shape', relation: 'grid-lines', read: 'core' },
  { kind: 'shape', relation: 'arc-fill', read: 'core' },
  { kind: 'item', relation: 'run-worktop', read: ['polygon', 'elevation', 'thickness', 'finish'] }
]

// The properties an element's centre is computed from, as OFP section 8.1 defines
// the centre an attached label's offset is measured from: an item's position, a
// room's point, a shape's bounding box, and so on. Only an element's own properties are
// listed. An opening's centre and a hosted item's also depend
// on their wall, which is not read: the converter never writes a label attached
// to either, so a target that has become one changes what the label reads, which
// breaks its fingerprint. A kind with no centre is read whole. Each kind's list
// differs from an item's, so a target replaced by one of another kind under the
// same id changes the label's fingerprint even where the values agree. A target
// that is not an element (a level, the metadata) has no centre: a caller passes
// it as absent, and reading its centre is refused with a CanonicalError.
export const CENTRE_FROM: Readonly<Record<ElementKind, readonly string[] | 'core'>> = {
  item: ['position', 'host'],
  compass: ['position'],
  scaleBar: ['position'],
  room: ['point'],
  wall: ['start', 'end'],
  separator: ['start', 'end'],
  opening: ['wall', 'anchor', 'position', 'width'],
  shape: ['kind', 'points', 'outer', 'center', 'radiusX', 'radiusY', 'rotation', 'startAngle', 'sweep', 'closed'],
  area: ['polygon'],
  floorOpening: ['polygon'],
  image: ['position'],
  stair: 'core',
  dimension: 'core',
  label: 'core',
  worktop: 'core'
}

// What an attached label's fingerprint leaves out of its target's centre: the `position` of
// an item, an image, a compass or a scale bar, each a SimpleDraw item. SimpleDraw places a
// text attached to an item at the item's position plus the text's offset whenever it loads
// the file, so nothing a label's residue gives back depends on where the item is. A label
// whose item another tool moved keeps its residue, and with it a template whose tokens read
// the item's sizes.
export const NOT_READ_BY_LABEL: Readonly<Partial<Record<ElementKind, readonly string[]>>> = { item: ['position'], image: ['position'], compass: ['position'], scaleBar: ['position'] }

// Orientation angles, reduced modulo 360 wherever they occur. `sweep` is not
// one: a sweep of 0 and of 360 differ.
const ORIENTATIONS = new Set(['rotation', 'direction', 'startAngle', 'northAngle'])
const COLOURS = new Set(['stroke', 'fill', 'color'])
// Kinds whose `connections` carry no meaning in their order.
const CONNECTED = new Set(['wall', 'separator'])
// Dropped from the element's top level only: deeper keys of these names are
// core values like any other.
const NOT_CORE = ['extensions', 'derived']

function normalise (value: Json, key: string | undefined): Json {
  if (typeof value === 'number') {
    if (key !== undefined && ORIENTATIONS.has(key)) {
      const r = roundTo(mod360(value), FINGERPRINT_PLACES)
      return r === 360 ? 0 : r
    }
    return roundTo(value, FINGERPRINT_PLACES)
  }
  if (typeof value === 'string') return key !== undefined && COLOURS.has(key) ? value.toLowerCase() : value
  if (Array.isArray(value)) return value.map(v => normalise(v, undefined))
  if (isJsonObject(value)) {
    // No OFP property may be null, and an optional property of the wrong type
    // is read as absent; a required one makes the element invalid either way.
    const out: JsonObject = {}
    for (const [k, v] of Object.entries(value)) if (v !== null) out[k] = normalise(v, k)
    return out
  }
  return value
}

const text = (v: Json | undefined): string => (typeof v === 'string' ? v : '')

function byEnds (a: Json, b: Json): number {
  const x = isJsonObject(a) ? a : {}
  const y = isJsonObject(b) ? b : {}
  for (const k of ['at', 'to', 'toEnd']) {
    const p = text(x[k])
    const q = text(y[k])
    if (p !== q) return p < q ? -1 : 1
  }
  return 0
}

// `value` with every property equal to its default removed, at any depth, and
// every object property left empty removed. Defaults are asked of `whole`, the
// element before anything is removed, so the order of removal cannot matter.
function withoutDefaults (kind: FingerprintKind, whole: JsonObject, value: Json, at: string[], ctx: FingerprintContext): Json {
  if (Array.isArray(value)) return value.map((v, i) => withoutDefaults(kind, whole, v, [...at, String(i)], ctx))
  if (!isJsonObject(value)) return value
  const out: JsonObject = {}
  for (const [k, v] of Object.entries(value)) {
    const path = [...at, k]
    const d = defaultFor(kind, formatPointer(path), whole, ctx)
    if (d !== undefined && jsonEqual(normalise(d.value as Json, k), v)) continue
    const kept = withoutDefaults(kind, whole, v, path, ctx)
    if (isJsonObject(kept) && Object.keys(kept).length === 0) continue
    out[k] = kept
  }
  return out
}

// An element's core in canonical form: `extensions` and `derived` dropped;
// properties that are null dropped; orientation angles reduced into [0, 360); every number rounded to four places
// (-0 as 0, an orientation that rounds to 360 as 0); colours lower-cased; a
// wall's or separator's `connections` sorted by `at`, `to`, `toEnd`; properties
// equal to their default removed, then object properties left empty.
export function canonicalElement (kind: FingerprintKind, element: JsonObject, ctx: FingerprintContext = {}): JsonObject {
  if (!KINDS.has(kind)) throw new Error(`no canonical form for kind ${JSON.stringify(kind)}`)
  const core: JsonObject = {}
  for (const [k, v] of Object.entries(element)) if (!NOT_CORE.includes(k)) core[k] = v
  const n = normalise(core, undefined) as JsonObject
  if (CONNECTED.has(kind) && Array.isArray(n.connections)) n.connections = [...n.connections].sort(byEnds)
  return withoutDefaults(kind, n, n, [], ctx) as JsonObject
}

function centreFrom (kind: FingerprintKind): readonly string[] | 'core' {
  if (kind === 'level' || kind === 'metadata') throw new CanonicalError(`a ${kind} has no centre`)
  return CENTRE_FROM[kind]
}

function labelCentreFrom (kind: FingerprintKind): readonly string[] | 'core' {
  const read = centreFrom(kind)
  const left = NOT_READ_BY_LABEL[kind as ElementKind]
  return read === 'core' || left === undefined ? read : read.filter(p => !left.includes(p))
}

function readsOf (reads: readonly ReadElement[], ctx: FingerprintContext): JsonObject {
  const out: JsonObject = {}
  for (const r of reads) {
    if (Object.hasOwn(out, r.id)) throw new Error(`reads names ${r.id} twice`)
    if (r.element === undefined) { out[r.id] = null; continue }
    if (r.read === 'fingerprint') { out[r.id] = r.own ?? fingerprint(r.kind, r.element, [], ctx); continue }
    const c = canonicalElement(r.kind, r.element, ctx)
    const read = r.read === 'centre' ? centreFrom(r.kind) : r.read === 'label-centre' ? labelCentreFrom(r.kind) : r.read
    if (read === 'core') { out[r.id] = c; continue }
    // A property that is absent, or equal to its default, reads as null.
    const picked: JsonObject = {}
    for (const p of read) picked[p] = Object.hasOwn(c, p) ? c[p] : null
    out[r.id] = picked
  }
  return out
}

// The canonical form's text: RFC 8785 JSON of { core, reads }, `reads` left out
// when the element's rebuild reads no other element.
export function canonicalForm (kind: FingerprintKind, core: JsonObject, reads: readonly ReadElement[] = [], ctx: FingerprintContext = {}): string {
  const form: JsonObject = { core: canonicalElement(kind, core, ctx) }
  if (reads.length > 0) form.reads = readsOf(reads, ctx)
  return canonicalJson(form)
}

export function fingerprint (kind: FingerprintKind, core: JsonObject, reads: readonly ReadElement[] = [], ctx: FingerprintContext = {}): string {
  const form = canonicalForm(kind, core, reads, ctx)
  fingerprinted.characters += form.length
  return sha256Hex(form).slice(0, FINGERPRINT_HEX_DIGITS)
}

// Test only: how much text fingerprints have been taken of since a test last set it to
// 0, so a test can show that it grows with a file and not with its square.
export const fingerprinted = { characters: 0 }
