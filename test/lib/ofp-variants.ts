// One small OFP file for each kind of element OFP's schema allows: each list, each
// shape kind, stair segment, landing turn, opening kind and operation, item type,
// thing a dimension measures and thing a label is attached to. Checks that hold for
// every kind read these, so that a kind no fixture holds is still tried. What the
// schema allows is read from the schema, so a kind OFP adds is missed by no one:
// `uncovered` names it until a file here holds it.

import fs from 'node:fs'
import { ofpSchemaPath } from './ofp-package.ts'
import { ELEMENT_DEFS } from '../../src/ofp/checks.ts'
import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

export interface Variant {
  name: string
  doc: JsonObject
  // The element the file is there for.
  list: string
  id: string
}

type Schema = { $defs: Record<string, any> }
const schema = (): Schema => JSON.parse(fs.readFileSync(ofpSchemaPath(), 'utf8')) as Schema

// The values an enum at `path` under the schema's definitions allows.
function allowed (s: Schema, ...path: (string | number)[]): string[] {
  const v = path.reduce((o: any, k) => o?.[k], s.$defs)
  if (!Array.isArray(v) || v.length === 0) throw new Error(`the schema has no list of values at $defs/${path.join('/')}`)
  return v as string[]
}

const openingOperations = (s: Schema, kind: string): string[] => {
  for (const part of s.$defs.opening.allOf) {
    const is = part.if?.properties?.kind
    if (is !== undefined && (is.const === kind || is.enum?.includes(kind))) return part.then.properties?.operation?.enum ?? []
  }
  return []
}

// What the schema allows, one name per kind, as `variants` names what it holds.
export function allowedKinds (): string[] {
  const s = schema()
  return [
    ...Object.keys(ELEMENT_DEFS),
    ...allowed(s, 'shape', 'allOf', 1, 'properties', 'kind', 'enum').map(k => `shapes/${k}`),
    ...allowed(s, 'stairSegment', 'properties', 'type', 'enum').map(k => `stairs/${k}`),
    ...allowed(s, 'stairSegment', 'allOf', 1, 'then', 'properties', 'turn', 'enum').map(k => `stairs/landing/${k}`),
    ...allowed(s, 'stairSegment', 'allOf', 2, 'then', 'properties', 'turn', 'enum').map(k => `stairs/winder/${k}`),
    ...allowed(s, 'opening', 'allOf', 1, 'properties', 'kind', 'enum').flatMap(k => [`openings/${k}`, ...openingOperations(s, k).map(o => `openings/${k}/${o}`)]),
    ...allowed(s, 'item', 'allOf', 1, 'properties', 'type', 'enum').map(t => `items/${t}`),
    ...allowed(s, 'dimension', 'allOf', 1, 'properties', 'of', 'properties', 'edge', 'enum').map(e => `dimensions/of/${e}`),
    ...allowed(s, 'compass', 'allOf', 1, 'properties', 'symbol', 'enum').map(k => `compasses/${k}`),
    ...allowed(s, 'scaleBar', 'allOf', 1, 'properties', 'units', 'enum').map(k => `scaleBars/${k}`)
  ]
}

const kindsHeld = (list: string, el: JsonObject): string[] => {
  const out = [list]
  if (list === 'shapes') out.push(`shapes/${String(el.kind)}`)
  if (list === 'stairs') {
    for (const seg of el.segments as JsonObject[]) {
      out.push(`stairs/${String(seg.type)}`)
      if (seg.type !== 'flight') out.push(`stairs/${String(seg.type)}/${String(seg.turn ?? 'none')}`)
    }
  }
  if (list === 'openings') out.push(`openings/${String(el.kind)}`, `openings/${String(el.kind)}/${String(el.operation)}`)
  if (list === 'items') out.push(`items/${String(el.type)}`)
  if (list === 'dimensions' && isJsonObject(el.of)) out.push(`dimensions/of/${String(el.of.edge ?? 'reference')}`)
  if (list === 'compasses') out.push(`compasses/${String(el.symbol)}`)
  if (list === 'scaleBars') out.push(`scaleBars/${String(el.units)}`)
  return out
}

// The kinds the schema allows that no file here holds.
export function uncovered (vs: readonly Variant[]): string[] {
  const held = new Set(vs.flatMap(v => Object.keys(ELEMENT_DEFS).flatMap(list => ((v.doc[list] ?? []) as JsonObject[]).flatMap(el => kindsHeld(list, el)))))
  return allowedKinds().filter(k => !held.has(k))
}

const SQUARE: Json = [[1, 1], [3, 1], [3, 2], [1, 2]]
const L_SHAPE: Json = [[1, 1], [4, 1], [4, 2], [2, 2], [2, 3], [1, 3]]
const HOLE: Json = [[1.5, 1.2], [1.5, 1.6], [2.5, 1.6], [2.5, 1.2]]

export function variants (): Variant[] {
  const s = schema()
  const out: Variant[] = []
  // A wall, not joined to anything, and beside it the element, with what it needs.
  const add = (name: string, list: string, el: JsonObject, rest: JsonObject = {}): void => {
    const id = 'the-one'
    const wall: JsonObject = { id: 'a-wall', start: [0, 0], end: [6, 0], leftWidth: 0.1, rightWidth: 0.1 }
    const doc: JsonObject = { openfloorplan: '0.0.1', walls: [wall], ...rest }
    doc[list] = [...((doc[list] ?? []) as Json[]), { id, ...el }]
    out.push({ name, doc, list, id })
  }
  const flight: JsonObject = { type: 'flight', risers: 5, length: 1.25 }
  const stair = (...segments: Json[]): JsonObject => ({ start: [1, 1], direction: 0, width: 0.9, rise: 2.6, segments })

  add('wall', 'walls', { start: [0, 2], end: [4, 2], leftWidth: 0.05, rightWidth: 0.05 })
  add('wall of no width', 'walls', { start: [0, 2], end: [4, 2], leftWidth: 0, rightWidth: 0 })
  add('wall at a corner', 'walls', { start: [6, 0], end: [6, 3], leftWidth: 0.1, rightWidth: 0.1, connections: [{ at: 'start', to: 'a-wall', toEnd: 'end' }] })
  add('separator', 'separators', { start: [0, 2], end: [4, 2] })
  add('room', 'rooms', { point: [2, 2], name: 'Study' })
  add('room with no name', 'rooms', { point: [2, 2] })
  for (const [name, polygon] of [['', { outer: SQUARE }], [', L-shaped', { outer: L_SHAPE }], [' with a hole', { outer: SQUARE, holes: [HOLE] }]] as [string, JsonObject][]) {
    add(`area${name}`, 'areas', { polygon })
    add(`floor opening${name}`, 'floorOpenings', { polygon })
    add(`worktop${name}`, 'worktops', { polygon })
    add(`polygon${name}`, 'shapes', { kind: 'polygon', ...polygon })
  }
  add('area with a name', 'areas', { polygon: { outer: SQUARE }, name: 'Patio' })
  add('polyline', 'shapes', { kind: 'polyline', points: [[1, 1], [2, 1], [2, 2]] })
  add('polyline that closes', 'shapes', { kind: 'polyline', points: [[1, 1], [2, 1], [2, 2], [1, 1]] })
  add('ellipse', 'shapes', { kind: 'ellipse', center: [2, 2], radiusX: 1, radiusY: 0.5 })
  add('arc', 'shapes', { kind: 'ellipse', center: [2, 2], radiusX: 1, radiusY: 1, startAngle: 0, sweep: 90 })
  add('curve', 'shapes', { kind: 'curve', points: [{ at: [1, 1] }, { at: [2, 2] }, { at: [3, 1] }] })
  add('curve that closes', 'shapes', { kind: 'curve', closed: true, points: [{ at: [1, 1] }, { at: [2, 2] }, { at: [3, 1] }] })
  add('text', 'labels', { text: 'Hello', size: 0.2, position: [2, 2] })
  add('image, by URL', 'images', { src: 'https://example.invalid/a.png', position: [2, 2], width: 1, height: 1 })
  add('image, in a package', 'images', { src: 'assets/a.png', position: [2, 2], width: 1, height: 1 })
  for (const symbol of allowed(s, 'compass', 'allOf', 1, 'properties', 'symbol', 'enum')) add(`compass, ${symbol}`, 'compasses', { position: [2, 2], size: 1, symbol })
  for (const units of allowed(s, 'scaleBar', 'allOf', 1, 'properties', 'units', 'enum')) add(`scale bar in ${units}`, 'scaleBars', { position: [2, 2], length: 3, divisions: 3, units })

  for (const kind of allowed(s, 'opening', 'allOf', 1, 'properties', 'kind', 'enum')) {
    add(kind, 'openings', { wall: 'a-wall', kind, position: 2, width: 0.9 })
    for (const operation of openingOperations(s, kind)) add(`${kind}, ${operation}`, 'openings', { wall: 'a-wall', kind, operation, position: 2, width: 0.9 })
  }
  for (const type of allowed(s, 'item', 'allOf', 1, 'properties', 'type', 'enum')) {
    add(`item, ${type}`, 'items', { type, position: [2, 2], width: 1, depth: 0.6 })
  }
  add('item on a wall', 'items', { type: 'radiator', host: { wall: 'a-wall', position: 2, face: 'left' }, width: 1, depth: 0.1 })

  add('stair', 'stairs', stair(flight))
  add('stair of one riser', 'stairs', stair({ type: 'flight', risers: 1, length: 0.25 }))
  add('stair with a landing', 'stairs', stair(flight, { type: 'landing', length: 1 }, flight))
  for (const turn of ['left', 'right']) {
    for (const angle of [90, 45, 30]) {
      add(`stair with a landing turning ${angle}° ${turn}`, 'stairs', stair(flight, { type: 'landing', turn, angle }, flight))
      add(`stair with a winder turning ${angle}° ${turn}`, 'stairs', stair(flight, { type: 'winder', turn, angle, risers: 3 }, flight))
    }
  }
  // One that starts on the landing of a staircase of each sort.
  for (const [name, segments] of [
    ['straight', [flight, { type: 'landing', length: 1 }]],
    ['one with a winder', [flight, { type: 'winder', turn: 'left', risers: 3 }, { type: 'landing', length: 1 }]],
    ['one with a 45° turn', [flight, { type: 'landing', turn: 'left', angle: 45 }, { type: 'landing', length: 1 }]],
    ['one with a flight of one riser', [{ type: 'flight', risers: 1, length: 0.25 }, { type: 'landing', length: 1 }]]
  ] as [string, JsonObject[]][]) {
    add(`stair starting on ${name}`, 'stairs', { ...stair(flight), start: [4, 1], from: { stair: 'under', segment: segments.length - 1 } }, { stairs: [{ id: 'under', ...stair(...segments) }] })
  }

  add('dimension of its own', 'dimensions', { from: [1, 2], to: [3, 2], offset: 0.3 })
  // Along a side of a shape, whose own line may lie in the same place.
  add('dimension along a shape', 'dimensions', { from: [1, 1], to: [3, 1] }, { shapes: [{ id: 'a-shape', kind: 'polygon', outer: L_SHAPE }, { id: 'a-line', kind: 'polyline', points: [[1, 1], [3, 1]] }] })
  const separator: JsonObject = { separators: [{ id: 'a-separator', start: [0, 2], end: [4, 2] }] }
  for (const edge of allowed(s, 'dimension', 'allOf', 1, 'properties', 'of', 'properties', 'edge', 'enum')) {
    add(`dimension of a wall, ${edge}`, 'dimensions', { of: { element: 'a-wall', edge }, offset: 0.3 })
    add(`dimension of a separator, ${edge}`, 'dimensions', { of: { element: 'a-separator', edge }, offset: 0.3 }, separator)
  }

  // A label attached to an element of each list, taken from the files above.
  for (const list of Object.keys(ELEMENT_DEFS)) {
    const v = out.find(o => o.list === list)
    if (v === undefined) continue
    const doc = structuredClone(v.doc)
    doc.labels = [...((doc.labels ?? []) as Json[]), { id: 'the-label', text: 'Hello', size: 0.2, attachment: { element: v.id, offset: [0.5, 0.5] } }]
    out.push({ name: `label on: ${v.name}`, doc, list: 'labels', id: 'the-label' })
  }
  return out
}
