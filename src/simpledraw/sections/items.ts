// Furniture, fixtures and appliances: SimpleDraw items of the furniture types, and
// OFP items. Forward, an item keeps its centre, size and turn, takes the OFP type
// the type table gives it (with SimpleDraw's own type as its catalogue id, so the
// exact type comes back), and carries its 3D height, its height off the floor and
// its primary colour as the app resolves them: the item's own value, else the
// drawing's 3D style, else the app's default for the drawing's units. Backward, an
// item is rebuilt as the app's tool places one, with a 3D value written only where
// core's differs from the one the drawing would give it. Kitchen units' worktops
// are in worktops.ts. See DESIGN-NOTES.md, "Items".

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mod360, roundAngle, roundLength, shortestDecimal } from '../../util/round.ts'
import { colourKey, ofpColour } from '../colour.ts'
import { isLoadableColour, isLoadableHeight } from '../load.ts'
import { ITEM_DEFAULT_TOLERANCE, LENGTH_EPSILON, WORKTOP_SLAB } from '../constants.ts'
import { electricalSymbol } from './electrical.ts'
import { angleOf, rotationTooLarge } from './text.ts'

const isNumber = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: Json | undefined): string | undefined => (typeof v === 'string' ? v : undefined)
export const attrsOf = (it: JsonObject): JsonObject => (isJsonObject(it.itemAttributes) ? it.itemAttributes : {})

// ---- Types --------------------------------------------------------------------------

// Each furniture type's OFP type.
const OFP_TYPE: Readonly<Record<string, string>> = {
  shower: 'shower',
  bath: 'bath',
  toilet: 'toilet',
  sink: 'basin',
  bed: 'bed',
  sideTable: 'sideTable',
  wardrobe: 'wardrobe',
  drawers: 'chestOfDrawers',
  sofa: 'sofa',
  armchair: 'armchair',
  shelves: 'shelves',
  table: 'diningTable',
  coffeeTable: 'coffeeTable',
  sideboard: 'sideboard',
  cupboard: 'cupboard',
  kitchenCabinet: 'kitchenCabinet',
  wallCabinet: 'wallCabinet',
  kitchenSink: 'kitchenSink',
  oven: 'oven',
  stovetop: 'stovetop',
  extractorHood: 'extractorHood',
  fridgeFreezer: 'fridgeFreezer',
  dishwasher: 'dishwasher',
  washingMachine: 'washingMachine',
  tumbleDryer: 'tumbleDryer'
}

// The SimpleDraw type each OFP type is drawn as, where SimpleDraw has one.
const SD_TYPE: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(OFP_TYPE).map(([sd, ofp]) => [ofp, sd])),
  showerTray: 'shower',
  singleBed: 'bed',
  doubleBed: 'bed',
  kingBed: 'bed',
  cotBed: 'bed',
  bedsideTable: 'sideTable',
  filingCabinet: 'drawers',
  twoSeatSofa: 'sofa',
  bookcase: 'shelves',
  wallShelf: 'shelves',
  gardenTable: 'table',
  desk: 'table',
  tvUnit: 'sideboard',
  kitchenIsland: 'kitchenCabinet',
  rangeCooker: 'oven',
  fridge: 'fridgeFreezer'
}

// Item types that are not furniture: other parts of the converter take them.
const NOT_FURNITURE = new Set(['staircase', 'oblong', 'ellipse', 'grid', 'trapezoid', 'compassRose', 'scale', 'image'])
const isNotFurniture = (t: string): boolean => NOT_FURNITURE.has(t)

// Whether an item type is one this converter does not know: not furniture of the
// type table, not an electrical symbol, and not one of the other kinds of item.
export const isUnknownType = (t: Json | undefined): boolean => typeof t === 'string' ? !Object.hasOwn(OFP_TYPE, t) && electricalSymbol(t) === undefined && !isNotFurniture(t) : true

// The types that sit along a wall, with the wall at local +x rather than +y.
const ALONG_WALL = new Set(['bath', 'electricalAlarmCo'])

// Kitchen units: the types SimpleDraw gives a worktop slab in 3D.
export const UNIT_TYPES = new Set(['kitchenCabinet', 'kitchenSink'])

// The types whose doors have a hinge side.
const HINGED = new Set(['cupboard', 'kitchenCabinet', 'wallCabinet', 'kitchenSink'])

// What the app's tool stores for a new item of each type, sizes apart. A table is
// rebuilt with no chairs; another tool's dining chairs at it may become its own
// (import/fitted.ts).
const PLACED_WITH: Readonly<Record<string, JsonObject>> = {
  wardrobe: { doors: 2, doorType: 'hinged' },
  table: { chairsPerEnd: 0, chairsPerSide: 0 },
  sideboard: { doors: 3, doorWidth: 0.35, doorType: 'hinged' },
  cupboard: { doors: 1, doorWidth: 0.9, doorType: 'hinged' },
  kitchenCabinet: { unitType: 'hinged door', doors: 1 },
  wallCabinet: { doors: 1, doorType: 'hinged' },
  kitchenSink: { doors: 2 },
  oven: { applianceId: 'text', text: 'O' },
  stovetop: { rings: 4 },
  extractorHood: { rings: 4 },
  fridgeFreezer: { doors: 2, doorWidth: 0.6, applianceId: 'none', text: 'F' },
  dishwasher: { applianceId: 'text', text: 'DW' },
  washingMachine: { applianceId: 'text', text: 'W' },
  tumbleDryer: { applianceId: 'text', text: 'D' }
}

// The `doorWidth` the tool stores in an imperial drawing: its default in inches
// (cupboard 32, sideboard 14, fridge-freezer 18), in metres.
const IMPERIAL_DOOR_WIDTH: Readonly<Record<string, number>> = { cupboard: 0.8128, sideboard: 0.3556, fridgeFreezer: 0.4572 }

// Whether another tool changed the type of an item SimpleDraw wrote: the item
// names SimpleDraw's type (its vendor and catalogue id), and its OFP type is not
// one that SimpleDraw type is drawn from (`other`, for a type OFP has none for).
export function retyped (o: JsonObject): boolean {
  const catalogId = o.vendor === 'simpledraw' ? str(o.catalogId) : undefined
  if (catalogId === undefined || catalogId === '') return false
  const t = str(o.type)
  if (!Object.hasOwn(OFP_TYPE, catalogId)) return t !== 'other'
  return t === undefined || !Object.hasOwn(SD_TYPE, t) || SD_TYPE[t] !== catalogId
}

// The SimpleDraw type an OFP item is rebuilt as, with any key its OFP type sets
// beyond the tool's own (a fridge has one door): SimpleDraw's own type when the
// item says it is SimpleDraw's (its catalogue id) and no other tool has changed its
// type, else the type table's; undefined for a type SimpleDraw has none for.
export function sdTypeOf (o: JsonObject): { itemType: string, extra: JsonObject } | undefined {
  const catalogId = o.vendor === 'simpledraw' && !retyped(o) ? str(o.catalogId) : undefined
  if (catalogId !== undefined && (Object.hasOwn(OFP_TYPE, catalogId) || (o.type === 'other' && catalogId !== '' && !isNotFurniture(catalogId)))) return { itemType: catalogId, extra: {} }
  const t = str(o.type)
  if (t === undefined || !Object.hasOwn(SD_TYPE, t)) return undefined
  return { itemType: SD_TYPE[t], extra: t === 'fridge' ? { doors: 1 } : {} }
}

// ---- The drawing's defaults ----------------------------------------------------------

// What an item's absent 3D values resolve to in a drawing: its units family, and
// its 3D style as the app loads it (a height or colour the load would remove is
// read as absent).
export interface ItemContext {
  imperial: boolean
  heights: Readonly<Record<string, number>>
  colours: Readonly<Record<string, string>>
}

const STYLE_HEIGHTS = ['counterHeight', 'wallCabinetBase', 'wallCabinetHeight']
const STYLE_COLOURS = ['cabinetDoorColor', 'sanitarywareColor', 'worktopColor']

export function itemContext (header: JsonObject): ItemContext {
  const style = isJsonObject(header.drawingStyle3d) ? header.drawingStyle3d : {}
  const heights: Record<string, number> = {}
  for (const k of STYLE_HEIGHTS) if (isLoadableHeight(style[k])) heights[k] = style[k]
  const colours: Record<string, string> = {}
  for (const k of STYLE_COLOURS) if (isLoadableColour(style[k])) colours[k] = style[k] as string
  return { imperial: header.units === 'ft' || header.units === 'in', heights, colours }
}

// The app's own defaults (m), metric and imperial (the format gives inches).
const SYSTEM_HEIGHTS: Readonly<Record<string, readonly [number, number]>> = {
  counterHeight: [0.9, 0.9144],
  wallCabinetBase: [1.25, 1.3716],
  wallCabinetHeight: [0.72, 0.762]
}
const styleHeight = (ctx: ItemContext, k: string): number => ctx.heights[k] ?? SYSTEM_HEIGHTS[k][ctx.imperial ? 1 : 0]

// Each type's 3D height when it stores none, metric and imperial; a style key's
// name where the drawing's 3D style sets it.
const HEIGHTS: Readonly<Record<string, readonly [number, number] | string>> = {
  bath: [0.5, 0.508],
  shower: [2.0, 2.0066],
  sink: [0.8, 0.7874],
  bed: [0.6, 0.6096],
  sideTable: [0.5, 0.508],
  wardrobe: [1.8, 1.8288],
  shelves: [2.1, 2.1336],
  cupboard: [2.15, 2.1336],
  coffeeTable: [0.4, 0.4064],
  sideboard: [0.85, 0.8636],
  drawers: [0.9, 0.889],
  oven: [0.9, 0.9144],
  fridgeFreezer: [1.8, 1.778],
  kitchenCabinet: 'counterHeight',
  kitchenSink: 'counterHeight',
  wallCabinet: 'wallCabinetHeight'
}
// Types the app draws at a fixed height, whatever the item stores.
const FIXED_HEIGHTS: Readonly<Record<string, number>> = { table: 0.8, dishwasher: 0.9, washingMachine: 0.9, tumbleDryer: 0.9 }
// Types the app draws at a fixed height it does not state, or that read no
// `height`: no height in core.
const UNSTATED_HEIGHTS = new Set(['toilet', 'sofa', 'armchair', 'stovetop', 'extractorHood'])

// Whether the app draws a type at a fixed height, whatever the item stores.
export const drawnAtFixedHeight = (t: string): boolean => Object.hasOwn(FIXED_HEIGHTS, t) || UNSTATED_HEIGHTS.has(t)

// Whether an OFP height on an item of this SimpleDraw type is not what the app
// draws: any height on a type drawn at a height it does not state, or one other
// than the fixed height (beyond OFP's precision) on a type drawn at a fixed one.
export function heightNotDrawn (t: string, height: number): boolean {
  if (UNSTATED_HEIGHTS.has(t)) return true
  return Object.hasOwn(FIXED_HEIGHTS, t) && Math.abs(height - FIXED_HEIGHTS[t]) > 0.00005
}

// Whether the app mirrors an item of this SimpleDraw type: only hinged units, by
// their hinge.
export const mirrors = (t: string): boolean => HINGED.has(t)

// The 3D height (m) an item of this type with no `height` of its own is drawn at,
// in SimpleDraw's terms (a kitchen unit's includes its worktop slab); undefined
// where the format gives none.
export function defaultHeight (t: string, ctx: ItemContext): number | undefined {
  if (Object.hasOwn(FIXED_HEIGHTS, t)) return FIXED_HEIGHTS[t]
  const h = HEIGHTS[t]
  if (h === undefined) return undefined
  const d = typeof h === 'string' ? styleHeight(ctx, h) : h[ctx.imperial ? 1 : 0]
  return Object.hasOwn(UNIT_MIN_HEIGHT, t) ? Math.max(UNIT_MIN_HEIGHT[t], d) : d
}

// The extractor hood's underside is drawn no higher than this (m).
export const HOOD_MAX_BASE = 2.3

// A kitchen unit is drawn at least this tall (m), its worktop's top included; the
// least differs by type (a sink has a bowl, a plinth and a worktop to fit).
export const UNIT_MIN_HEIGHT: Readonly<Record<string, number>> = { kitchenCabinet: 0.332, kitchenSink: 0.58 }

// The height off the floor (m) an item of this type with no `base` of its own is
// drawn at. A kitchen unit always stands on the floor.
export function defaultBase (t: string, ctx: ItemContext): number {
  if (t === 'wallCabinet') return styleHeight(ctx, 'wallCabinetBase')
  if (t === 'stovetop') return styleHeight(ctx, 'counterHeight')
  if (t === 'extractorHood') return ctx.imperial ? 1.8034 : 1.8
  return 0
}

// The 3D height the app draws an item at, in SimpleDraw's terms; undefined for a
// type with no stated height and none of its own.
export function resolvedHeight (it: JsonObject, ctx: ItemContext): number | undefined {
  const t = str(it.itemType) ?? ''
  if (Object.hasOwn(FIXED_HEIGHTS, t)) return FIXED_HEIGHTS[t]
  if (UNSTATED_HEIGHTS.has(t)) return undefined
  const own = attrsOf(it).height
  if (!isNumber(own)) return defaultHeight(t, ctx)
  return Object.hasOwn(UNIT_MIN_HEIGHT, t) ? Math.max(UNIT_MIN_HEIGHT[t], own) : own
}

// The height off the floor the app draws an item at: never below the floor, and a
// hood no higher than HOOD_MAX_BASE. A kitchen unit does not read its `base`.
export function resolvedBase (it: JsonObject, ctx: ItemContext): number {
  const t = str(it.itemType) ?? ''
  if (UNIT_TYPES.has(t)) return 0
  const own = attrsOf(it).base
  const base = Math.max(0, isNumber(own) ? own : defaultBase(t, ctx))
  return t === 'extractorHood' ? Math.min(base, HOOD_MAX_BASE) : base
}

// ---- Colours ------------------------------------------------------------------------

// The 3D colour slot each type's core finish comes from (the colour a person would
// name); the other slots are 3D detail, but for a kitchen unit's worktop.
export const PRIMARY_SLOT: Readonly<Record<string, string>> = {
  bath: 'body', shower: 'body', toilet: 'body', sink: 'body', oven: 'body', fridgeFreezer: 'body', dishwasher: 'body',
  washingMachine: 'body', tumbleDryer: 'body', extractorHood: 'body',
  bed: 'frame',
  sideTable: 'carcass', wardrobe: 'carcass', shelves: 'carcass', cupboard: 'carcass', sideboard: 'carcass', drawers: 'carcass',
  sofa: 'upholstery', armchair: 'upholstery',
  table: 'surface', coffeeTable: 'surface', stovetop: 'surface',
  kitchenCabinet: 'door', wallCabinet: 'door', kitchenSink: 'door'
}

// Every colour slot a type has, for the types whose slots the format lists in
// full; a key that is none of them is drawn by nothing. Types not here may have
// slots beyond their primary one.
const SLOTS: Readonly<Record<string, readonly string[]>> = {
  bath: ['body'], shower: ['body'], toilet: ['body'], sink: ['body'],
  table: ['surface'], stovetop: ['surface'],
  oven: ['body', 'trim', 'window'],
  fridgeFreezer: ['body'],
  dishwasher: ['body', 'controls'],
  washingMachine: ['body', 'controls', 'drum', 'rim'],
  tumbleDryer: ['body', 'trim'],
  extractorHood: ['body', 'grill'],
  bed: ['frame', 'mattress'],
  coffeeTable: ['surface']
}

// Whether a `colors3d` key may be one of a type's colour slots: it is one of the
// type's listed slots, or the type's slots are not listed in full.
export const mayBeSlot = (t: string, key: string): boolean => !Object.hasOwn(SLOTS, t) || SLOTS[t].includes(key)

const SANITARYWARE = new Set(['bath', 'shower', 'toilet', 'sink'])
const KITCHEN_UNITS = new Set(['kitchenCabinet', 'wallCabinet', 'kitchenSink'])

// The app's own colour for each type's primary slot, where no 3D style key feeds
// it. Furniture's wood is #D8B589: the drawing's `carcassColor` reaches only the
// kitchen types' carcasses, which are not their primary slot.
const PRIMARY_DEFAULTS: Readonly<Record<string, string>> = {
  bed: '#D8B589',
  sideTable: '#D8B589',
  wardrobe: '#D8B589',
  shelves: '#D8B589',
  cupboard: '#D8B589',
  sideboard: '#D8B589',
  drawers: '#D8B589',
  coffeeTable: '#D8B589',
  table: '#D8B589',
  stovetop: 'black',
  sofa: 'SaddleBrown',
  armchair: 'SaddleBrown',
  oven: 'black',
  fridgeFreezer: 'white',
  dishwasher: 'white',
  washingMachine: 'white',
  tumbleDryer: 'white',
  extractorHood: 'slategrey'
}

// The colour a type's primary slot is drawn in when the item sets none: the 3D
// style's colour for that slot where one feeds it, else the app's own. Undefined
// for a type with none.
export function defaultPrimaryColour (t: string, ctx: ItemContext): string | undefined {
  if (SANITARYWARE.has(t)) return ctx.colours.sanitarywareColor ?? 'white'
  if (KITCHEN_UNITS.has(t)) return ctx.colours.cabinetDoorColor ?? 'grey'
  return Object.hasOwn(PRIMARY_DEFAULTS, t) ? PRIMARY_DEFAULTS[t] : undefined
}

// The worktop colour of a kitchen unit with none of its own.
export const defaultWorktopColour = (ctx: ItemContext): string => ctx.colours.worktopColor ?? 'slategrey'

const ownColour = (it: JsonObject, slot: string): string | undefined => {
  const c = attrsOf(it).colors3d
  return isJsonObject(c) && isLoadableColour(c[slot]) ? c[slot] as string : undefined
}

// The worktop colour a kitchen unit is drawn with.
export const resolvedWorktopColour = (it: JsonObject, ctx: ItemContext): string => ownColour(it, 'worktop') ?? defaultWorktopColour(ctx)

// The value an absent key of an item resolves to in the drawing, by its path in the
// element; undefined where the format gives none.
export function itemDefault (it: JsonObject, path: readonly string[], ctx: ItemContext): Json | undefined {
  const p = path[0] === 'itemAttributes' ? path.slice(1) : path
  const t = str(it.itemType) ?? ''
  if (p.length === 1 && p[0] === 'height') return defaultHeight(t, ctx)
  if (p.length === 1 && p[0] === 'base') return defaultBase(t, ctx)
  if (p.length === 2 && p[0] === 'colors3d') {
    if (p[1] === PRIMARY_SLOT[t]) return defaultPrimaryColour(t, ctx)
    if (p[1] === 'worktop' && UNIT_TYPES.has(t)) return defaultWorktopColour(ctx)
  }
  return undefined
}

// ---- Forward -------------------------------------------------------------------------

// Whether an item can be held in OFP core: a type to name it by, a centre, and a
// width and length above 0.
export function hasCoreForm (it: JsonObject): boolean {
  return typeof it.itemType === 'string' && it.itemType !== '' &&
    isNumber(it.x) && isNumber(it.y) && isNumber(it.width) && isNumber(it.length) && it.width > 0 && it.length > 0
}

// An item's core, from the item as the app loads it.
export function forwardItem (it: JsonObject, ctx: ItemContext): JsonObject {
  const t = str(it.itemType) ?? ''
  const known = Object.hasOwn(OFP_TYPE, t)
  const o: JsonObject = { id: it.id as string }
  if (typeof it.name === 'string') o.name = it.name
  else if (!known) o.name = electricalSymbol(t)?.name ?? t
  o.type = known ? OFP_TYPE[t] : 'other'
  o.vendor = 'simpledraw'
  o.catalogId = t
  o.position = [it.x as number, it.y as number]
  const along = ALONG_WALL.has(t)
  o.width = (along ? it.length : it.width) as number
  o.depth = (along ? it.width : it.length) as number
  if (!known) return withRotation(o, it, along)
  const h = resolvedHeight(it, ctx)
  if (h !== undefined) {
    const height = UNIT_TYPES.has(t) ? unitCoreHeight(h) : h
    if (height > 0) o.height = height
  }
  const base = resolvedBase(it, ctx)
  if (base !== 0) o.elevation = base
  withRotation(o, it, along)
  if (HINGED.has(t) && attrsOf(it).hinge === 'right') o.mirror = true
  const slot = PRIMARY_SLOT[t]
  const colour = ofpColour(ownColour(it, slot) ?? defaultPrimaryColour(t, ctx))
  if (colour !== undefined) o.finish = { color: colour }
  return o
}

// The rotation, in OFP's terms: clockwise degrees, with the back at 12 o'clock; for
// an item that sits along a wall, whose back is at local +x, a quarter turn less.
function withRotation (o: JsonObject, it: JsonObject, along: boolean): JsonObject {
  const angle = isNumber(it.angle) ? it.angle : 0
  const rotation = mod360(roundAngle(mod360((along ? 90 : 0) - angle * 180 / Math.PI)))
  if (rotation !== 0) o.rotation = rotation
  return o
}

// ---- Listed --------------------------------------------------------------------------

const FRONT_TYPES = new Set(['cupboard', 'sideboard', 'wardrobe', 'kitchenCabinet', 'wallCabinet', 'kitchenSink', 'fridgeFreezer'])
// The count each type draws: boards on shelves, drawers on the other two.
const COUNT_TYPES: Readonly<Record<string, string>> = { sideTable: 'drawers', drawers: 'drawers', shelves: 'boards' }
const APPLIANCES = new Set(['oven', 'dishwasher', 'washingMachine', 'tumbleDryer', 'fridgeFreezer'])

// The chairs a table draws: two per end and two per side, a negative count as 0.
export function chairsOf (table: JsonObject): number {
  const a = attrsOf(table)
  const n = (k: string): number => (isNumber(a[k]) && a[k] > 0 ? a[k] : 0)
  return 2 * n('chairsPerEnd') + 2 * n('chairsPerSide')
}

// Whether the app draws an item other than as its type: a type it does not know,
// an empty one or none (a magenta cross), or a width or length of 0 or less.
export function drawnDifferently (it: JsonObject): boolean {
  return isUnknownType(it.itemType) || it.itemType === '' ||
    (isNumber(it.width) && it.width <= 0) || (isNumber(it.length) && it.length <= 0)
}

// The report's kinds an item, as loaded, is counted under.
export function itemListed (it: JsonObject): string[] {
  const t = str(it.itemType) ?? ''
  const a = attrsOf(it)
  const out: string[] = []
  if (t === 'table' && chairsOf(it) > 0) out.push('chairs')
  if (APPLIANCES.has(t) && (a.applianceId === 'icon' || (a.applianceId === 'text' && typeof a.text === 'string' && a.text !== ''))) out.push('appliance marks')
  // A kitchen cabinet with no unit type it knows draws drawers, whatever its doors.
  const drawers = a.unitType === 'drawers' || (t === 'kitchenCabinet' && a.unitType !== 'hinged door')
  if (FRONT_TYPES.has(t) && (drawers || (isNumber(a.doors) && a.doors >= 1))) out.push('unit fronts')
  if (t === 'stovetop' && [2, 4, 5].includes(a.rings as number)) out.push('hob burners')
  if (isUnknownType(t)) out.push('unknown items')
  if (electricalSymbol(t) !== undefined) return ['electrical symbols']
  if (drawnDifferently(it)) out.push('items')
  const colours = isJsonObject(a.colors3d) ? Object.keys(a.colors3d) : []
  if (colours.some(s => s !== PRIMARY_SLOT[t] && s !== 'worktop' && mayBeSlot(t, s)) || (Object.hasOwn(COUNT_TYPES, t) && a[COUNT_TYPES[t]] !== undefined)) out.push('3D detail')
  return out
}

// ---- Backward -----------------------------------------------------------------------

// Whether a value differs from a default by more than the tolerance.
const differs = (v: number, d: number): boolean => Math.abs(v - d) > ITEM_DEFAULT_TOLERANCE + LENGTH_EPSILON

// A kitchen unit's core height from its SimpleDraw height, which includes the
// worktop slab: the slab taken off, at OFP's precision.
export const unitCoreHeight = (height: number): number => roundLength(height - WORKTOP_SLAB)

// A kitchen unit's SimpleDraw height from its core height: the worktop slab added
// back, as the shortest decimal whose core height is core's.
export const unitHeightBack = (height: number): number =>
  shortestDecimal(height + WORKTOP_SLAB, c => unitCoreHeight(c) === roundLength(height))

// The item an OFP item gives, as the app's tool places one, with the id given.
// `type` is its SimpleDraw type (sdTypeOf).
export function rebuildItem (o: JsonObject, id: string, type: { itemType: string, extra: JsonObject }, ctx: ItemContext): JsonObject {
  const t = type.itemType
  const along = ALONG_WALL.has(t)
  const [x, y] = o.position as [number, number]
  // One too large to use is read as 0, as a label's is.
  const rotation = isNumber(o.rotation) && !rotationTooLarge(o.rotation) ? o.rotation : 0
  const it: JsonObject = {
    id,
    type: 'item',
    itemType: t,
    x,
    y,
    angle: angleOf(along ? rotation - 90 : rotation),
    draft: false,
    width: (along ? o.depth : o.width) as number,
    length: (along ? o.width : o.depth) as number
  }
  const symbol = electricalSymbol(t)
  const unknown = o.type === 'other' && o.vendor === 'simpledraw' && o.catalogId === t && isUnknownType(t)
  // A name the export gave it, its type's or the palette's, is no name of its own.
  const given = symbol !== undefined ? symbol.name : unknown ? t : undefined
  if (typeof o.name === 'string' && o.name !== given) it.name = o.name
  const a: JsonObject = { ...(PLACED_WITH[t] ?? {}), ...type.extra, ...(symbol?.text !== undefined ? { text: symbol.text } : {}) }
  if (ctx.imperial && Object.hasOwn(IMPERIAL_DOOR_WIDTH, t)) a.doorWidth = IMPERIAL_DOOR_WIDTH[t]
  it.itemAttributes = a
  if (unknown || symbol !== undefined) return it
  if (HINGED.has(t) && o.mirror === true) a.hinge = 'right'
  if (isNumber(o.height) && !Object.hasOwn(FIXED_HEIGHTS, t) && !UNSTATED_HEIGHTS.has(t)) {
    const h = UNIT_TYPES.has(t) ? unitHeightBack(o.height) : o.height
    const d = defaultHeight(t, ctx)
    if (d === undefined || differs(h, d)) a.height = h
  }
  // A kitchen unit reads no `base`: it stands on the floor.
  const elevation = isNumber(o.elevation) ? o.elevation : 0
  if (!UNIT_TYPES.has(t) && differs(elevation, defaultBase(t, ctx))) a.base = elevation
  const finish = isJsonObject(o.finish) ? ofpColour(o.finish.color) : undefined
  const slot = PRIMARY_SLOT[t]
  if (finish !== undefined && slot !== undefined) {
    const d = defaultPrimaryColour(t, ctx)
    if (d === undefined || colourKey(finish) !== colourKey(d)) a.colors3d = { [slot]: finish }
  }
  return it
}
