// OFP 0.0.1's property defaults, as functions of the element: the value a
// property has when it is absent. A default may depend on where the property
// sits (a landing's `turn`), on the element's kind (a door's and a window's
// `operation` differ), or on the element's other values (`archRise` is half the
// opening's `width`).
//
// The table is keyed by the OFP version a file is read as, which is always
// 0.0.1 today, never by the version a file declares: a file declaring another
// version is read as 0.0.1, and its defaults are 0.0.1's.
//
// defaultFor answers only for defaults that depend on nothing outside the
// element (and the file's display units). The defaults that depend on another
// element are listed apart, in CONTEXT_DEFAULTS, and are deliberately never
// applied. See DESIGN-NOTES.md, "OFP defaults".

import { clone, type Json } from '../util/json.ts'

export const READ_AS_VERSION = '0.0.1'

// What a default can depend on beyond the element itself.
export interface DefaultContext {
  // The file's `displayUnits`, if it has one.
  displayUnits?: string
}

// A default value, wrapped so that "no default" (undefined) cannot be confused
// with a default that is itself absent.
export interface Default {
  value: unknown
}

type Holder = Record<string, unknown>
type Expr = (element: Holder, holder: Holder, ctx: DefaultContext) => Default | undefined

interface Rule {
  kinds: readonly string[]
  // A JSON pointer within the element; `*` matches any array index.
  path: string
  // Values the object holding the property must have, by pointer relative to it.
  when?: Readonly<Record<string, unknown>>
  value?: unknown
  expr?: Expr
}

// Every element kind, by its schema definition name. Levels are not elements,
// but have defaults of their own, under the kind "level".
export const ELEMENT_KINDS = [
  'wall', 'separator', 'opening', 'room', 'area', 'stair', 'floorOpening', 'item',
  'worktop', 'shape', 'label', 'dimension', 'image', 'compass', 'scaleBar'
] as const

// Each kind's own drawing-order band, named after its list (spec section 6.3).
const BANDS: Readonly<Record<string, string>> = {
  wall: 'walls',
  separator: 'separators',
  opening: 'openings',
  room: 'rooms',
  area: 'areas',
  stair: 'stairs',
  floorOpening: 'floorOpenings',
  item: 'items',
  worktop: 'worktops',
  label: 'labels',
  dimension: 'dimensions',
  image: 'images',
  compass: 'compasses',
  scaleBar: 'scaleBars'
}

const isObject = (v: unknown): v is Holder => typeof v === 'object' && v !== null && !Array.isArray(v)
const has = (v: unknown): Default | undefined => (v === undefined ? undefined : { value: v })

// A shape is closed if it is a polygon, a whole ellipse (no arc angles) or a
// closed curve; a closed shape with a fill is drawn in `filledShapes`.
function shapeBand (shape: Holder): string {
  const closed = shape.kind === 'polygon' ||
    (shape.kind === 'ellipse' && shape.startAngle === undefined && shape.sweep === undefined) ||
    (shape.kind === 'curve' && shape.closed === true)
  const filled = isObject(shape.style) && shape.style.fill !== undefined
  return closed && filled ? 'filledShapes' : 'shapes'
}

const ownBand = (kind: string): Expr => element => ({ value: kind === 'shape' ? shapeBand(element) : BANDS[kind] })

const EVERY_ELEMENT = ELEMENT_KINDS
const DOORS = ['door', 'gate'] as const

const RULES: readonly Rule[] = [
  // Common element properties (spec sections 5, 5.2, 5.3, 6.1, 6.3).
  { kinds: EVERY_ELEMENT, path: '/stacking/order', value: 0 },
  ...EVERY_ELEMENT.map((k): Rule => ({ kinds: [k], path: '/stacking/band', expr: ownBand(k) })),
  { kinds: EVERY_ELEMENT, path: '/style/dash', value: 'solid' },
  { kinds: EVERY_ELEMENT, path: '/confidence', value: 0 },
  { kinds: EVERY_ELEMENT, path: '/tags', value: [] },

  // Levels (13.1).
  { kinds: ['level'], path: '/elevation', value: 0 },
  { kinds: ['level'], path: '/height', value: 2.4 },
  { kinds: ['level'], path: '/cutHeight', value: 1.2 },
  { kinds: ['level'], path: '/offset', value: [0, 0] },

  // Walls and separators (14.2, 14.5, 14.6).
  { kinds: ['wall'], path: '/construction', value: 'solid' },
  { kinds: ['wall', 'separator'], path: '/connections', value: [] },

  // Openings (15.1 to 15.3, 6.1).
  { kinds: ['opening'], path: '/anchor', value: 'start' },
  ...(['door', 'doorway'] as const).map((k): Rule => ({ kinds: ['opening'], path: '/height', when: { '/kind': k }, value: 2.0 })),
  { kinds: ['opening'], path: '/height', when: { '/kind': 'window' }, value: 1.2 },
  ...(['door', 'gate', 'doorway'] as const).map((k): Rule => ({ kinds: ['opening'], path: '/sillHeight', when: { '/kind': k }, value: 0 })),
  { kinds: ['opening'], path: '/sillHeight', when: { '/kind': 'window' }, value: 0.9 },
  { kinds: ['opening'], path: '/inset', value: 0 },
  { kinds: ['opening'], path: '/insetFace', value: 'left' },
  { kinds: ['opening'], path: '/inheritTags', value: true },
  { kinds: ['opening'], path: '/shape', value: 'rectangle' },
  { kinds: ['opening'], path: '/archRise', expr: e => (typeof e.width === 'number' ? { value: e.width / 2 } : undefined) },
  ...DOORS.map((k): Rule => ({ kinds: ['opening'], path: '/operation', when: { '/kind': k }, value: 'swing' })),
  { kinds: ['opening'], path: '/operation', when: { '/kind': 'window' }, value: 'fixed' },
  { kinds: ['opening'], path: '/leaves', value: 1 },
  { kinds: ['opening'], path: '/glazed', value: false },
  { kinds: ['opening'], path: '/leafConstruction', when: { '/kind': 'door' }, value: 'solid' },
  { kinds: ['opening'], path: '/leafConstruction', when: { '/kind': 'gate' }, value: 'open' },
  { kinds: ['opening'], path: '/hingeEnd', value: 'start' },
  { kinds: ['opening'], path: '/swingSide', value: 'left' },
  { kinds: ['opening'], path: '/openAngle', value: 90 },
  { kinds: ['opening'], path: '/openFraction', value: 1 },

  // Areas, floor openings and worktops: a polygon's holes (4.4).
  { kinds: ['area', 'floorOpening', 'worktop'], path: '/polygon/holes', value: [] },

  // Staircases (17.1).
  { kinds: ['stair'], path: '/baseHeight', value: 0 },
  { kinds: ['stair'], path: '/treadFinish', expr: e => has(e.finish) },
  { kinds: ['stair'], path: '/segments/*/width', expr: e => has(e.width) },
  { kinds: ['stair'], path: '/segments/*/turn', when: { '/type': 'landing' }, value: 'none' },
  { kinds: ['stair'], path: '/segments/*/angle', when: { '/type': 'landing' }, value: 90 },
  { kinds: ['stair'], path: '/segments/*/angle', when: { '/type': 'winder' }, value: 90 },

  // Items (18.2, 18.3, 6.1) and worktops (18.4).
  { kinds: ['item'], path: '/elevation', value: 0 },
  { kinds: ['item'], path: '/rotation', value: 0 },
  { kinds: ['item'], path: '/mirror', value: false },
  { kinds: ['item'], path: '/inheritTags', value: true },
  { kinds: ['item'], path: '/host/anchor', value: 'start' },
  { kinds: ['item'], path: '/host/distance', value: 0 },
  { kinds: ['worktop'], path: '/elevation', value: 0.9 },
  { kinds: ['worktop'], path: '/thickness', value: 0.03 },

  // Shapes (7, 7.1, 7.2, 4.4). An ellipse's `rotation` has no stated default; an
  // absent one is no rotation, as for items, labels and images.
  { kinds: ['shape'], path: '/closed', when: { '/kind': 'curve' }, value: false },
  { kinds: ['shape'], path: '/rotation', when: { '/kind': 'ellipse' }, value: 0 },
  { kinds: ['shape'], path: '/holes', when: { '/kind': 'polygon' }, value: [] },
  // Only a curve's points are objects; a polyline's are plain [x, y] pairs.
  { kinds: ['shape'], path: '/points/*/in', value: [0, 0] },
  { kinds: ['shape'], path: '/points/*/out', value: [0, 0] },

  // Labels (8, 8.1).
  { kinds: ['label'], path: '/rotation', value: 0 },
  { kinds: ['label'], path: '/attachment/offset', value: [0, 0] },
  { kinds: ['label'], path: '/attachment/follows', value: 'position' },

  // Dimensions (9), images (10), compasses and scale bars (11).
  { kinds: ['dimension'], path: '/offset', value: 0 },
  { kinds: ['dimension'], path: '/of/edge', value: 'reference' },
  { kinds: ['image'], path: '/rotation', value: 0 },
  { kinds: ['compass'], path: '/symbol', value: 'rose' },
  { kinds: ['scaleBar'], path: '/divisions', value: 4 },
  { kinds: ['scaleBar'], path: '/units', expr: (_e, _h, ctx) => has(ctx.displayUnits) }
]

function tokens (pointer: string): string[] {
  if (pointer === '') return []
  if (!pointer.startsWith('/')) throw new Error(`not a JSON pointer: ${JSON.stringify(pointer)}`)
  return pointer.slice(1).split('/').map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'))
}

// Each rule's path as tokens, worked out once: defaultFor runs for every property
// of every element a fingerprint reads.
let RULE_TOKENS: readonly string[][] | undefined
const ruleTokens = (): readonly string[][] => (RULE_TOKENS ??= RULES.map(r => tokens(r.path)))

function matches (pattern: string[], path: string[]): boolean {
  return pattern.length === path.length && pattern.every((p, i) => (p === '*' ? /^(0|[1-9]\d*)$/.test(path[i]) : p === path[i]))
}

function at (value: unknown, path: string[]): unknown {
  let cur = value
  for (const t of path) {
    if (Array.isArray(cur)) cur = cur[Number(t)]
    else if (isObject(cur)) cur = cur[t]
    else return undefined
  }
  return cur
}

function whenHolds (when: Readonly<Record<string, unknown>> | undefined, holder: unknown): boolean {
  if (!when) return true
  return Object.entries(when).every(([p, v]) => at(holder, tokens(p)) === v)
}

// The default of the property at `pointer` (a concrete JSON pointer, array
// indexes and all) in an element of `kind` (its schema definition name, or
// "level"), or undefined if it has none. Array and object defaults are fresh
// copies.
export function defaultFor (
  kind: string,
  pointer: string,
  element: unknown,
  ctx: DefaultContext = {},
  readAs: string = READ_AS_VERSION
): Default | undefined {
  if (readAs !== READ_AS_VERSION) throw new Error(`no defaults for OFP ${readAs}; files are read as ${READ_AS_VERSION}`)
  if (!isObject(element)) return undefined
  const path = tokens(pointer)
  if (path.length === 0) return undefined
  const holder = at(element, path.slice(0, -1))
  if (!isObject(holder)) return undefined
  for (const [i, r] of RULES.entries()) {
    if (!r.kinds.includes(kind) || !matches(ruleTokens()[i], path)) continue
    if (!whenHolds(r.when, holder)) continue
    const d = r.expr ? r.expr(element, holder, ctx) : { value: r.value }
    return d && { value: clone(d.value as Json) }
  }
  return undefined
}

// The defaults that depend on another element. They are recorded so that every
// default the specification states is accounted for, but defaultFor never
// returns them, and the canonical form must not remove a value equal to one:
// a fingerprint reads only its own element.
export type ContextExpr =
  // The file's first level (the first in `levels`), when the file has levels.
  | 'first-level'
  // The height of the element's level.
  | 'level-height'
  // The lower of 2.0 and the host wall's height.
  | 'min-2.0-wall-height'

export interface ContextDefault {
  kinds: readonly string[]
  path: string
  when?: Readonly<Record<string, unknown>>
  expr: ContextExpr
}

export const CONTEXT_DEFAULTS: readonly ContextDefault[] = [
  // A floor plan element without `level` is on the first level (spec section 13.3).
  { kinds: ['wall', 'separator', 'room', 'area', 'floorOpening', 'item', 'worktop'], path: '/level', expr: 'first-level' },
  // A wall's height defaults to its level's (14.2).
  { kinds: ['wall'], path: '/height', expr: 'level-height' },
  // A gate's height defaults to the lower of 2.0 and its wall's height (15.1).
  { kinds: ['opening'], path: '/height', when: { '/kind': 'gate' }, expr: 'min-2.0-wall-height' },
  // A staircase starts on the first level (17.1).
  { kinds: ['stair'], path: '/from', expr: 'first-level' }
]
