// Where in OFP's schema each property of each kind is declared, so the reader
// can validate one property on its own. Kind-specific properties exist only
// inside the schema's if/then branches, so they cannot be found by name from
// the element's definition; this table names them.
//
// A path is the property's name, with "." for a property of a sub-object and
// "[]" for an entry of an array of sub-objects ("segments[].risers"). `when`
// restricts an entry to objects whose discriminator (an opening's or shape's
// `kind`, a stair segment's `type`) has one of the values given; it is tested
// on the nearest object holding the property. A property's pointer is where it
// is declared; its sub-properties' pointers are inside the definition it
// refers to. test/suites/pointers.ts checks that every pointer resolves and
// that every property the schema declares, nested ones included, is listed.

/**
 * How a string the schema does not allow is read (spec section 20.2, "Unknown
 * values"). Only properties whose schema is an enum have one; any other
 * invalid value, and a value of the wrong type, is an invalid property.
 * - absent: an optional property, treated as absent so its default applies;
 * - invalid: a required property, so the object holding it is invalid;
 * - other: read as "other";
 * - doorway: an opening read as a doorway, its leaf properties removed;
 * - operation: removed, the original kept for the symbols, and the leaf drawn
 *   closed with no movement mark.
 */
export type UnknownRule = 'absent' | 'invalid' | 'other' | 'doorway' | 'operation'

export interface PointerEntry {
  path: string
  pointer: string
  when?: { key: string, values: readonly string[] }
  unknown?: UnknownRule
  /** Properties that must be removed with this one (the schema's dependentRequired). */
  partners?: readonly string[]
}

export type Kind =
  | 'file' | 'view' | 'level'
  | 'wall' | 'separator' | 'opening' | 'room' | 'area' | 'stair' | 'floorOpening'
  | 'item' | 'worktop' | 'shape' | 'label' | 'dimension' | 'image' | 'compass' | 'scaleBar'

/** The kind of the entries of each list, by the list's name in the file. */
export const LIST_KIND: Readonly<Record<string, Kind>> = Object.freeze({
  views: 'view',
  levels: 'level',
  walls: 'wall',
  separators: 'separator',
  openings: 'opening',
  rooms: 'room',
  areas: 'area',
  stairs: 'stair',
  floorOpenings: 'floorOpening',
  items: 'item',
  worktops: 'worktop',
  shapes: 'shape',
  labels: 'label',
  dimensions: 'dimension',
  images: 'image',
  compasses: 'compass',
  scaleBars: 'scaleBar'
})

/** An opening's properties that describe a leaf, which a doorway may not have. */
export const LEAF_PROPERTIES: readonly string[] = Object.freeze(
  ['operation', 'leaves', 'glazed', 'leafConstruction', 'hingeEnd', 'swingSide', 'openAngle', 'openFraction'])

type Row = readonly [path: string, pointer: string, extra?: Partial<Omit<PointerEntry, 'path' | 'pointer'>>]

const absent = { unknown: 'absent' } as const
const invalid = { unknown: 'invalid' } as const

const E = '/$defs/element/properties'
const COMMON: Row[] = [
  ['id', `${E}/id`],
  ['name', `${E}/name`],
  ['level', `${E}/level`],
  ['tags', `${E}/tags`],
  ['stacking', `${E}/stacking`],
  ['stacking.band', `${E}/stacking/properties/band`, absent],
  ['stacking.order', `${E}/stacking/properties/order`],
  ['style', `${E}/style`],
  ['style.stroke', '/$defs/style/properties/stroke'],
  ['style.fill', '/$defs/style/properties/fill'],
  ['style.width', '/$defs/style/properties/width'],
  ['style.dash', '/$defs/style/properties/dash', absent],
  ['confidence', `${E}/confidence`],
  ['derived', `${E}/derived`],
  ['derived.levels', '/$defs/derived/properties/levels'],
  ['extensions', `${E}/extensions`]
]

const finish = (path: string, pointer: string): Row[] => [
  [path, pointer],
  [`${path}.material`, '/$defs/finish/properties/material', { unknown: 'other' }],
  [`${path}.color`, '/$defs/finish/properties/color']
]

const polygon = (path: string, pointer: string): Row[] => [
  [path, pointer],
  [`${path}.outer`, '/$defs/polygon/properties/outer'],
  [`${path}.holes`, '/$defs/polygon/properties/holes']
]

const connections = (base: string): Row[] => [
  ['connections', `${base}/connections`],
  ['connections[]', `${base}/connections/items`],
  ['connections[].at', '/$defs/connection/properties/at', invalid],
  ['connections[].to', '/$defs/connection/properties/to'],
  ['connections[].toEnd', '/$defs/connection/properties/toEnd', absent]
]

const W = '/$defs/wall/allOf/1/properties'
const SEP = '/$defs/separator/allOf/1/properties'
const O = '/$defs/opening/allOf/1/properties'
const R = '/$defs/room/allOf/1/properties'
const A = '/$defs/area/allOf/1/properties'
const WT = '/$defs/worktop/allOf/1/properties'
const ST = '/$defs/stair/allOf/1/properties'
const SEG = '/$defs/stairSegment'
const FO = '/$defs/floorOpening/allOf/1/properties'
const I = '/$defs/item/allOf/1/properties'
const SH = '/$defs/shape/allOf'
const L = '/$defs/label/allOf/1/properties'
const D = '/$defs/dimension/allOf/1/properties'
const IM = '/$defs/image/allOf/1/properties'
const C = '/$defs/compass/allOf/1/properties'
const SB = '/$defs/scaleBar/allOf/1/properties'
const LV = '/$defs/level/properties'
const V = '/$defs/view/properties'
const MD = '/$defs/metadata/properties'

const kind = (values: string[]) => ({ when: { key: 'kind', values } })
const segment = (values: string[], extra: Partial<PointerEntry> = {}) => ({ when: { key: 'type', values }, ...extra })

const ROWS: Record<Kind, Row[]> = {
  file: [
    ['openfloorplan', '/properties/openfloorplan'],
    ['metadata', '/properties/metadata'],
    ...['name', 'description', 'author', 'client', 'project', 'revision', 'created', 'modified']
      .map((p): Row => [`metadata.${p}`, `${MD}/${p}`]),
    ['metadata.generator', `${MD}/generator`],
    ...['tool', 'version', 'model'].map((p): Row => [`metadata.generator.${p}`, `${MD}/generator/properties/${p}`]),
    ['metadata.location', `${MD}/location`],
    ['metadata.location.latitude', `${MD}/location/properties/latitude`],
    ['metadata.location.longitude', `${MD}/location/properties/longitude`],
    ['metadata.northAngle', `${MD}/northAngle`],
    ['displayUnits', '/properties/displayUnits', absent],
    ['defaultView', '/properties/defaultView'],
    ...Object.keys(LIST_KIND).map((list): Row => [list, `/properties/${list}`]),
    ['extensions', '/properties/extensions']
  ],
  view: [
    ['id', `${V}/id`],
    ['name', `${V}/name`],
    ['rules', `${V}/rules`],
    ['rules[]', `${V}/rules/items`],
    ['rules[].tag', '/$defs/viewRule/properties/tag'],
    ['rules[].elementType', '/$defs/viewRule/properties/elementType', absent],
    ['rules[].itemCategory', '/$defs/viewRule/properties/itemCategory', absent],
    ['rules[].visible', '/$defs/viewRule/properties/visible'],
    ['rules[].lock', '/$defs/viewRule/properties/lock', absent],
    ['bounds', `${V}/bounds`],
    ['origin', `${V}/origin`],
    ['extensions', `${V}/extensions`]
  ],
  level: ['id', 'name', 'elevation', 'height', 'cutHeight', 'offset', 'footprint', 'extensions']
    .map((p): Row => [p, `${LV}/${p}`]),
  wall: [
    ...COMMON,
    ...['start', 'end', 'leftWidth', 'rightWidth', 'height'].map((p): Row => [p, `${W}/${p}`]),
    ['construction', `${W}/construction`, absent],
    ...finish('material', `${W}/material`),
    ...finish('leftFinish', `${W}/leftFinish`),
    ...finish('rightFinish', `${W}/rightFinish`),
    ...connections(W)
  ],
  separator: [
    ...COMMON,
    ['start', `${SEP}/start`],
    ['end', `${SEP}/end`],
    ...connections(SEP)
  ],
  opening: [
    ...COMMON,
    ['wall', `${O}/wall`],
    ['kind', `${O}/kind`, { unknown: 'doorway' }],
    ['anchor', `${O}/anchor`, absent],
    ...['position', 'width', 'height', 'sillHeight', 'inset'].map((p): Row => [p, `${O}/${p}`]),
    ['insetFace', `${O}/insetFace`, absent],
    ['shape', `${O}/shape`, absent],
    ...['archRise', 'leaves', 'glazed'].map((p): Row => [p, `${O}/${p}`]),
    ['leafConstruction', `${O}/leafConstruction`, absent],
    ['hingeEnd', `${O}/hingeEnd`, absent],
    ['swingSide', `${O}/swingSide`, absent],
    ['openAngle', `${O}/openAngle`],
    ['openFraction', `${O}/openFraction`],
    ...finish('finish', `${O}/finish`),
    ...finish('revealFinish', `${O}/revealFinish`),
    ['inheritTags', `${O}/inheritTags`],
    ['operation', '/$defs/opening/allOf/2/then/properties/operation', { ...kind(['door', 'gate']), unknown: 'operation' }],
    ['operation', '/$defs/opening/allOf/3/then/properties/operation', { ...kind(['window']), unknown: 'operation' }]
  ],
  room: [
    ...COMMON,
    ['point', `${R}/point`],
    ['use', `${R}/use`, absent],
    ...finish('floorFinish', `${R}/floorFinish`)
  ],
  area: [
    ...COMMON,
    ...polygon('polygon', `${A}/polygon`),
    ...finish('floorFinish', `${A}/floorFinish`)
  ],
  worktop: [
    ...COMMON,
    ...polygon('polygon', `${WT}/polygon`),
    ['elevation', `${WT}/elevation`],
    ['thickness', `${WT}/thickness`],
    ...finish('finish', `${WT}/finish`)
  ],
  stair: [
    ...COMMON,
    ['from', `${ST}/from`],
    ['from.stair', `${ST}/from/oneOf/1/properties/stair`],
    ['from.segment', `${ST}/from/oneOf/1/properties/segment`],
    ...['to', 'rise', 'baseHeight', 'start', 'direction', 'width', 'segments'].map((p): Row => [p, `${ST}/${p}`]),
    ['segments[]', `${ST}/segments/items`],
    ['segments[].type', `${SEG}/properties/type`, invalid],
    ['segments[].width', `${SEG}/properties/width`],
    ['segments[].risers', `${SEG}/allOf/0/then/properties/risers`, segment(['flight'])],
    ['segments[].length', `${SEG}/allOf/0/then/properties/length`, segment(['flight'])],
    ['segments[].turn', `${SEG}/allOf/1/then/properties/turn`, segment(['landing'], absent)],
    ['segments[].length', `${SEG}/allOf/1/then/properties/length`, segment(['landing'])],
    ['segments[].angle', `${SEG}/allOf/1/then/properties/angle`, segment(['landing'])],
    ['segments[].turn', `${SEG}/allOf/2/then/properties/turn`, segment(['winder'], invalid)],
    ['segments[].risers', `${SEG}/allOf/2/then/properties/risers`, segment(['winder'])],
    ['segments[].angle', `${SEG}/allOf/2/then/properties/angle`, segment(['winder'])],
    ...finish('finish', `${ST}/finish`),
    ...finish('treadFinish', `${ST}/treadFinish`)
  ],
  floorOpening: [
    ...COMMON,
    ...polygon('polygon', `${FO}/polygon`),
    ['stair', `${FO}/stair`]
  ],
  item: [
    ...COMMON,
    ['type', `${I}/type`, { unknown: 'other' }],
    ...['vendor', 'catalogId', 'position', 'host'].map((p): Row => [p, `${I}/${p}`]),
    ['host.wall', '/$defs/host/properties/wall'],
    ['host.anchor', '/$defs/host/properties/anchor', absent],
    ['host.position', '/$defs/host/properties/position'],
    ['host.face', '/$defs/host/properties/face', invalid],
    ['host.distance', '/$defs/host/properties/distance'],
    ...['width', 'depth', 'height', 'elevation', 'rotation', 'mirror'].map((p): Row => [p, `${I}/${p}`]),
    ...finish('finish', `${I}/finish`),
    ['inheritTags', `${I}/inheritTags`]
  ],
  shape: [
    ...COMMON,
    ['kind', `${SH}/1/properties/kind`, invalid],
    ['points', `${SH}/2/then/properties/points`, kind(['polyline'])],
    ['outer', '/$defs/polygon/properties/outer', kind(['polygon'])],
    ['holes', '/$defs/polygon/properties/holes', kind(['polygon'])],
    ...['center', 'radiusX', 'radiusY', 'rotation'].map((p): Row => [p, `${SH}/4/then/properties/${p}`, kind(['ellipse'])]),
    ['startAngle', `${SH}/4/then/properties/startAngle`, { ...kind(['ellipse']), partners: ['sweep'] }],
    ['sweep', `${SH}/4/then/properties/sweep`, { ...kind(['ellipse']), partners: ['startAngle'] }],
    ['points', `${SH}/5/then/properties/points`, kind(['curve'])],
    ['points[]', `${SH}/5/then/properties/points/items`, kind(['curve'])],
    ['points[].at', '/$defs/curvePoint/properties/at'],
    ['points[].in', '/$defs/curvePoint/properties/in'],
    ['points[].out', '/$defs/curvePoint/properties/out'],
    ['closed', `${SH}/5/then/properties/closed`, kind(['curve'])]
  ],
  label: [
    ...COMMON,
    ...['text', 'size', 'position', 'rotation', 'attachment'].map((p): Row => [p, `${L}/${p}`]),
    ['attachment.element', `${L}/attachment/properties/element`],
    ['attachment.offset', `${L}/attachment/properties/offset`],
    ['attachment.follows', `${L}/attachment/properties/follows`, absent]
  ],
  dimension: [
    ...COMMON,
    ...['from', 'to', 'offset', 'of'].map((p): Row => [p, `${D}/${p}`]),
    ['of.element', `${D}/of/properties/element`],
    ['of.edge', `${D}/of/properties/edge`, absent]
  ],
  image: [
    ...COMMON,
    ...['src', 'position', 'width', 'height', 'rotation'].map((p): Row => [p, `${IM}/${p}`])
  ],
  compass: [
    ...COMMON,
    ['position', `${C}/position`],
    ['size', `${C}/size`],
    ['symbol', `${C}/symbol`, absent]
  ],
  scaleBar: [
    ...COMMON,
    ...['position', 'length', 'divisions'].map((p): Row => [p, `${SB}/${p}`]),
    ['units', `${SB}/units`, absent]
  ]
}

/** The table: for each kind, every property path it may hold and where the schema declares it. */
export const POINTERS: Readonly<Record<Kind, readonly PointerEntry[]>> = Object.freeze(Object.fromEntries(
  Object.entries(ROWS).map(([k, rows]) => [k, Object.freeze(rows.map(([path, pointer, extra]) => Object.freeze({ path, pointer, ...extra })))])
) as Record<Kind, readonly PointerEntry[]>)

const byPath = new Map<Kind, Map<string, PointerEntry[]>>()
for (const [k, entries] of Object.entries(POINTERS) as [Kind, readonly PointerEntry[]][]) {
  const m = new Map<string, PointerEntry[]>()
  for (const e of entries) {
    const list = m.get(e.path)
    if (list) list.push(e)
    else m.set(e.path, [e])
  }
  byPath.set(k, m)
}

/** The entry for a property of `holder` (the object the property is on), or undefined if the kind has none there. */
export function entryFor (kind: Kind, path: string, holder: Readonly<Record<string, unknown>>): PointerEntry | undefined {
  const entries = byPath.get(kind)?.get(path)
  if (!entries) return undefined
  return entries.find(e => !e.when || e.when.values.includes(holder[e.when.key] as string))
}

/** Whether the kind lists any property under the path: a sub-object (`path.x`) or the entries of an array of sub-objects (`path[]`). */
export function hasEntry (kind: Kind, path: string): boolean {
  return byPath.get(kind)?.has(path) ?? false
}
