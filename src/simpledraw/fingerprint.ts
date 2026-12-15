// The fingerprint of an OFP element's core, and the canonical form it is taken
// on. A residue applies only while the fingerprint of the core it was written
// against still matches, so the canonical form decides which rewrites by another
// tool count as edits. See DESIGN-NOTES.md, "Fingerprints".

import { defaultFor } from '../ofp/defaults.ts'
import { canonicalJson } from '../util/jcs.ts'
import { sha256Hex } from '../util/hash.ts'
import { isJsonObject, jsonEqual, type Json, type JsonObject } from '../util/json.ts'
import { formatPointer } from '../util/pointer.ts'
import { mod360, roundTo } from '../util/round.ts'
import { FINGERPRINT_HEX_DIGITS, FINGERPRINT_PLACES } from './constants.ts'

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
  kind: string
  // The element as the file holds it, or undefined if the file has none.
  element: JsonObject | undefined
  // The properties read, or "core" for the whole core.
  read: readonly string[] | 'core'
}

// The `reads` key of the file's metadata. `#` cannot occur in an OFP id.
export const METADATA_KEY = '#metadata'

// The other elements each kind's rebuild reads, by the relation that finds them.
// Resolving a relation against a file belongs to the rule for that kind; this
// table is what the fingerprint covers once it is resolved.
export type Relation =
  | 'host-wall' // an opening's `wall`
  | 'measured-wall' // the wall a dimension's `of` names
  | 'attachment-target' // a label's core `attachment` target
  | 'attached-stair' // the staircase a label's text is attached to in its residue
  | 'from-stair' // the staircase a staircase's `from` names
  | 'file-metadata' // the file's `metadata`
  | 'grid-lines' // a grid outline's lines, `<id>.c1`… and `<id>.r1`…
  | 'arc-fill' // a filled arc's `<id>.fill` polygon
  | 'run-worktop' // the worktop of a kitchen unit's run

export interface AlsoCovers {
  kind: string
  relation: Relation
  read: readonly string[] | 'core'
}

export const ALSO_COVERS: readonly AlsoCovers[] = [
  { kind: 'opening', relation: 'host-wall', read: ['leftWidth', 'rightWidth'] },
  { kind: 'dimension', relation: 'measured-wall', read: ['leftWidth', 'rightWidth'] },
  // The properties a target's centre is computed from.
  { kind: 'label', relation: 'attachment-target', read: ['position'] },
  { kind: 'label', relation: 'attached-stair', read: 'core' },
  { kind: 'stair', relation: 'from-stair', read: 'core' },
  { kind: 'compass', relation: 'file-metadata', read: ['northAngle'] },
  { kind: 'shape', relation: 'grid-lines', read: 'core' },
  { kind: 'shape', relation: 'arc-fill', read: 'core' },
  { kind: 'item', relation: 'run-worktop', read: ['polygon', 'elevation', 'thickness', 'finish'] }
]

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
    const out: JsonObject = {}
    for (const [k, v] of Object.entries(value)) out[k] = normalise(v, k)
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
function withoutDefaults (kind: string, whole: JsonObject, value: Json, at: string[], ctx: FingerprintContext): Json {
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
// orientation angles reduced into [0, 360); every number rounded to four places
// (-0 as 0, an orientation that rounds to 360 as 0); colours lower-cased; a
// wall's or separator's `connections` sorted by `at`, `to`, `toEnd`; properties
// equal to their default removed, then object properties left empty.
export function canonicalElement (kind: string, element: JsonObject, ctx: FingerprintContext = {}): JsonObject {
  const core: JsonObject = {}
  for (const [k, v] of Object.entries(element)) if (!NOT_CORE.includes(k)) core[k] = v
  const n = normalise(core, undefined) as JsonObject
  if (CONNECTED.has(kind) && Array.isArray(n.connections)) n.connections = [...n.connections].sort(byEnds)
  return withoutDefaults(kind, n, n, [], ctx) as JsonObject
}

function readsOf (reads: readonly ReadElement[], ctx: FingerprintContext): JsonObject {
  const out: JsonObject = {}
  for (const r of reads) {
    if (Object.hasOwn(out, r.id)) throw new Error(`reads names ${r.id} twice`)
    if (r.element === undefined) { out[r.id] = null; continue }
    const c = canonicalElement(r.kind, r.element, ctx)
    if (r.read === 'core') { out[r.id] = c; continue }
    // A property that is absent, or equal to its default, reads as null.
    const picked: JsonObject = {}
    for (const p of r.read) picked[p] = Object.hasOwn(c, p) ? c[p] : null
    out[r.id] = picked
  }
  return out
}

// The canonical form's text: RFC 8785 JSON of { core, reads }, `reads` left out
// when the element's rebuild reads no other element.
export function canonicalForm (kind: string, core: JsonObject, reads: readonly ReadElement[] = [], ctx: FingerprintContext = {}): string {
  const form: JsonObject = { core: canonicalElement(kind, core, ctx) }
  if (reads.length > 0) form.reads = readsOf(reads, ctx)
  return canonicalJson(form)
}

export function fingerprint (kind: string, core: JsonObject, reads: readonly ReadElement[] = [], ctx: FingerprintContext = {}): string {
  return sha256Hex(canonicalForm(kind, core, reads, ctx)).slice(0, FINGERPRINT_HEX_DIGITS)
}
