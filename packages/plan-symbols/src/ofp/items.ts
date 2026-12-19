// The OpenFloorPlan layer for items (OFP 18): each item type's definition,
// its settings filled from the item's width and depth, drawn in the item's
// rectangle (x across, the back at +y). One rule keeps every symbol inside
// that rectangle: the drawing is lowered and measured, and if anything lies
// outside, the plain rectangle is drawn instead, noted `drawn-as-box`.

import { defaultEnv, defaultParams, type ItemDefinition } from '../format/define.ts'
import type { RoleStroke } from '../format/format.ts'
import { barStool } from '../format/definitions/barStool.ts'
import { bookcase } from '../format/definitions/bookcase.ts'
import { coffeeTable } from '../format/definitions/coffeeTable.ts'
import { desk } from '../format/definitions/desk.ts'
import { deskChair } from '../format/definitions/deskChair.ts'
import { diningChair } from '../format/definitions/diningChair.ts'
import { floorLamp } from '../format/definitions/floorLamp.ts'
import { gardenTable } from '../format/definitions/gardenTable.ts'
import { mirror } from '../format/definitions/mirror.ts'
import { ottoman, ottomanButtons } from '../format/definitions/ottoman.ts'
import { picture } from '../format/definitions/picture.ts'
import { plant } from '../format/definitions/plant.ts'
import { radiator, radiatorFins } from '../format/definitions/radiator.ts'
import { rangeCooker, rangeCookerStrip } from '../format/definitions/rangeCooker.ts'
import { rug, rugTicks } from '../format/definitions/rug.ts'
import { shelves } from '../format/definitions/shelves.ts'
import { shrub } from '../format/definitions/shrub.ts'
import { tree } from '../format/definitions/tree.ts'
import { tv } from '../format/definitions/tv.ts'
import { tvStand } from '../format/definitions/tvStand.ts'
import { tvUnit } from '../format/definitions/tvUnit.ts'
import { pianoKeys, uprightPiano } from '../format/definitions/uprightPiano.ts'
import { wallShelf } from '../format/definitions/wallShelf.ts'
import {
  bath, bed, cotBed, cupboard, dishwasher, drawers, extractorHood, filingCabinet, fridgeFreezer, kitchenCabinet,
  kitchenIsland, kitchenSink, kitchenSinkGrooves, oven, shower, sideboard, sideTable, sink, stovetop,
  table, toilet, tumbleDryer, wallCabinet, wardrobe, washingMachine
} from '../format/definitions/furniture.ts'
import { RING_RADIUS, stovetopRings } from '../format/definitions/hob-rings.ts'
import { HIDDEN_CENTERED, HIDDEN_INSIDE, OUTLINE_CENTERED, OUTLINE_INSIDE, roleBox } from '../format/definitions/role-pieces.ts'
import { ARM_WIDTH, armchair, sofa } from '../format/definitions/sofa.ts'
import { drawingBounds } from '../bounds.ts'
import { runSymbol } from '../drawing.ts'
import { MAX_COUNT, type Report, requireNumber, requireRecord } from '../guard.ts'
import type { Bounds, OfpItemInput, Primitive, SymbolDrawing, SymbolPaint } from '../types.ts'
import { itemPart, lowerDrawn } from './lower.ts'
import { ofpMapping, type OfpMapping } from './mapping.ts'

/** A definition's parameter values, as OFP sets them. */
export type ItemSettings = Record<string, unknown>

/** How one OFP item type is drawn. */
export interface ItemSymbol {
  def: ItemDefinition<unknown>
  /** The stroke of the box drawn when the symbol does not fit: the type's own
   *  outline role and side. */
  box: RoleStroke
  /** The definition's settings for an item of this size, beyond `width` and
   *  `length`. Null: the item is too small for its symbol, and its box is
   *  drawn. May note to the report. */
  settings?: (w: number, d: number, r: Report) => ItemSettings | null
}

/** A length for a note: no floating-point tail. */
const metres = (v: number): string => String(Number(v.toPrecision(6)))
/** An item's size, for a note. */
const size = (w: number, d: number): string => `${metres(w)} × ${metres(d)} m`

// --- Counts that follow size ------------------------------------------------

/** Width of one hinged door, at most. */
export const HINGED_DOOR_WIDTH = 0.6
/** Width of one sliding door, at most. */
export const SLIDING_DOOR_WIDTH = 0.9
/** Width of one sofa seat, at most, and of both arms. */
export const SOFA_SEAT_WIDTH = 0.8
export const SOFA_ARMS_WIDTH = 2 * ARM_WIDTH

/** A count that follows size, capped at MAX_COUNT with `count-capped`. */
function capped (r: Report, n: number, what: string): number {
  if (n <= MAX_COUNT) return n
  r.capped(`${what} over ${MAX_COUNT} capped at ${MAX_COUNT}`)
  return MAX_COUNT
}

/** Notes the cap on a count a definition caps itself, before it is drawn. */
function noteCap (r: Report, n: number, what: string): void {
  capped(r, n, what)
}

/** Hinged doors across a width: one per 0.6 m, at least one. */
export function hingedDoors (w: number, r: Report): number {
  return capped(r, Math.max(1, Math.floor(w / HINGED_DOOR_WIDTH + 1e-9)), 'doors')
}

/** Sliding doors across a width: one per 0.9 m, at least two. */
export function slidingDoors (w: number, r: Report): number {
  return capped(r, Math.max(2, Math.floor(w / SLIDING_DOOR_WIDTH + 1e-9)), 'doors')
}

/** A sofa's seats: one per 0.8 m between its arms, at least one. */
export function sofaSeats (w: number, r: Report): number {
  return capped(r, Math.max(1, Math.floor((w - SOFA_ARMS_WIDTH) / SOFA_SEAT_WIDTH + 1e-9)), 'seats')
}

// --- Hob rings --------------------------------------------------------------

/** The least gap between two rings. */
export const RING_GAP = 0.02
/** From this width a hob may have five rings. */
export const FIVE_RINGS_FROM = 0.75

/** The ring counts tried, in order, for a hob of width `w`. */
export function ringCandidates (w: number): number[] {
  return w >= FIVE_RINGS_FROM ? [5, 4, 2] : [4, 2]
}

/** Whether `n` rings lie inside a hob `w` × `d` with at least RING_GAP between them. */
export function ringsFit (w: number, d: number, n: number): boolean {
  const centres = stovetopRings(w, d, n)
  if (centres.length === 0) return false
  const tol = 1e-9 * Math.max(1, w, d)
  const inside = centres.every(c => Math.abs(c.x) + RING_RADIUS <= w / 2 + tol && Math.abs(c.y) + RING_RADIUS <= d / 2 + tol)
  if (!inside) return false
  for (let i = 0; i < centres.length; i++) {
    for (let j = i + 1; j < centres.length; j++) {
      if (Math.hypot(centres[i].x - centres[j].x, centres[i].y - centres[j].y) < 2 * RING_RADIUS + RING_GAP - tol) return false
    }
  }
  return true
}

/** The rings a hob `w` × `d` draws: the first candidate that fits, or 0 when none does. */
export function hobRings (w: number, d: number): number {
  return ringCandidates(w).find(n => ringsFit(w, d, n)) ?? 0
}

/** The hob rings drawn as `rings`, or null (the box) when none fit. */
function withRings (rings: number): ItemSettings | null {
  return rings === 0 ? null : { rings }
}

// --- Pictograms -------------------------------------------------------------

/** Below this shorter side an appliance shows no pictogram. */
export const PICTOGRAM_MIN_SIDE = 0.2

/** The appliance display: the pictogram, unless the item is too small for one. */
function pictogram (w: number, d: number): 'icon' | 'none' {
  return Math.min(w, d) >= PICTOGRAM_MIN_SIDE ? 'icon' : 'none'
}

/**
 * A fridge or fridge-freezer: up to 0.6 m wide, one door across its front (a
 * freezer under a fridge shows one door in plan); wider, two side by side.
 * Whether it has a freezer says nothing about its doors.
 */
function fridgeDoors (): ItemSymbol {
  return {
    def: fridgeFreezer,
    box: OUTLINE_CENTERED,
    settings: (w, d) => (w <= SINGLE_DOOR_FRIDGE + 1e-9
      ? { doors: 1, doorsOpen: false, applianceId: pictogram(w, d) }
      : { doors: 2, doorWidth: w / 2, doorsOpen: false, applianceId: pictogram(w, d) })
  }
}

/** The widest fridge drawn with one door. */
const SINGLE_DOOR_FRIDGE = 0.6

/** An appliance drawn as its box and pictogram: too small for the pictogram, it is its box, noted. */
function pictogramAppliance (def: ItemDefinition<unknown>): ItemSymbol {
  return {
    def,
    box: OUTLINE_CENTERED,
    settings: (w, d, r) => {
      const applianceId = pictogram(w, d)
      if (applianceId === 'none') r.note('drawn-as-box', `The ${def.type} at ${size(w, d)} is too small for its pictogram, so it is drawn as its box.`)
      return { applianceId }
    }
  }
}

// --- The type table ---------------------------------------------------------

const plain = (def: ItemDefinition<unknown>, box: RoleStroke = OUTLINE_INSIDE): ItemSymbol => ({ def, box })

/** The item types drawn with a symbol, by OFP type. */
export const ITEM_SYMBOLS: Readonly<Record<string, ItemSymbol>> = {
  armchair: plain(armchair),
  sofa: { def: sofa, box: OUTLINE_INSIDE, settings: (w, _d, r) => ({ seats: sofaSeats(w, r) }) },
  twoSeatSofa: { def: sofa, box: OUTLINE_INSIDE, settings: () => ({ seats: 2 }) },
  bath: plain(bath),
  shower: { def: shower, box: OUTLINE_INSIDE, settings: () => ({ screens: 'none' }) },
  showerTray: { def: shower, box: OUTLINE_INSIDE, settings: () => ({ screens: 'none' }) },
  toilet: plain(toilet),
  basin: plain(sink),
  bed: plain(bed),
  singleBed: plain(bed),
  doubleBed: plain(bed),
  kingBed: plain(bed),
  bedsideTable: { def: sideTable, box: OUTLINE_INSIDE, settings: () => ({ drawerOpening: 0 }) },
  sideTable: { def: sideTable, box: OUTLINE_INSIDE, settings: () => ({ drawerOpening: 0 }) },
  chestOfDrawers: { def: drawers, box: OUTLINE_INSIDE, settings: () => ({ drawerOpening: 0 }) },
  wardrobe: { def: wardrobe, box: OUTLINE_INSIDE, settings: (w, _d, r) => ({ doorType: 'sliding', doors: slidingDoors(w, r) }) },
  sideboard: {
    def: sideboard,
    box: OUTLINE_INSIDE,
    settings: (w, _d, r) => {
      const doors = slidingDoors(w, r)
      return { doorType: 'sliding', doors, doorWidth: w / doors }
    }
  },
  cupboard: {
    def: cupboard,
    box: OUTLINE_INSIDE,
    settings: (w, _d, r) => {
      const doors = hingedDoors(w, r)
      return { doorType: 'hinged', doors, doorWidth: w / doors, doorsOpen: false }
    }
  },
  wallCabinet: { def: wallCabinet, box: HIDDEN_CENTERED, settings: (w, _d, r) => ({ doors: hingedDoors(w, r), doorsOpen: false }) },
  kitchenCabinet: {
    def: kitchenCabinet,
    box: OUTLINE_CENTERED,
    settings: (w, _d, r) => ({ unitType: 'hinged door', doors: hingedDoors(w, r), doorsOpen: false })
  },
  kitchenSink: {
    def: kitchenSink,
    box: OUTLINE_CENTERED,
    settings: (_w, d, r) => {
      // The definition caps its grooves itself; the cap is noted here.
      if (kitchenSinkGrooves(d) > MAX_COUNT) r.capped(`grooves over ${MAX_COUNT} capped at ${MAX_COUNT}`)
      return { doors: 0 }
    }
  },
  stovetop: {
    def: stovetop,
    box: OUTLINE_CENTERED,
    settings: (w, d) => withRings(hobRings(w, d))
  },
  extractorHood: plain(extractorHood, HIDDEN_INSIDE),
  fridgeFreezer: fridgeDoors(),
  // The fridge is the fridge-freezer's definition, so it shows the snowflake,
  // which SimpleDraw's pictograms key by fridgeFreezer.
  fridge: fridgeDoors(),
  cotBed: plain(cotBed),
  filingCabinet: { def: filingCabinet, box: OUTLINE_INSIDE, settings: () => ({ drawerOpening: 0 }) },
  kitchenIsland: { def: kitchenIsland, box: OUTLINE_CENTERED, settings: (w, d, r) => ({ doors: hingedDoors(Math.max(w, d), r) }) },
  diningTable: { def: table, box: OUTLINE_INSIDE, settings: () => ({ chairsPerEnd: 0, chairsPerSide: 0 }) },
  diningChair: plain(diningChair),
  deskChair: plain(deskChair),
  oven: pictogramAppliance(oven),
  dishwasher: pictogramAppliance(dishwasher),
  washingMachine: pictogramAppliance(washingMachine),
  tumbleDryer: pictogramAppliance(tumbleDryer),
  shelves: plain(shelves),
  bookcase: plain(bookcase),
  wallShelf: plain(wallShelf, HIDDEN_INSIDE),
  coffeeTable: plain(coffeeTable),
  desk: plain(desk),
  gardenTable: plain(gardenTable),
  tvStand: plain(tvStand),
  tvUnit: { def: tvUnit, box: OUTLINE_INSIDE, settings: (w, _d, r) => ({ doors: hingedDoors(w, r) }) },
  tv: plain(tv, HIDDEN_INSIDE),
  barStool: plain(barStool),
  floorLamp: plain(floorLamp),
  ottoman: {
    def: ottoman,
    box: OUTLINE_INSIDE,
    settings: (w, d, r) => {
      noteCap(r, ottomanButtons(w, d), 'ottoman buttons')
      return {}
    }
  },
  uprightPiano: {
    def: uprightPiano,
    box: OUTLINE_INSIDE,
    settings: (w, _d, r) => {
      noteCap(r, pianoKeys(w), 'piano keys')
      return {}
    }
  },
  radiator: {
    def: radiator,
    box: OUTLINE_INSIDE,
    settings: (w, _d, r) => {
      noteCap(r, radiatorFins(w), 'radiator fins')
      return {}
    }
  },
  // The rings sit on the hob, behind the strip at the front.
  rangeCooker: { def: rangeCooker, box: OUTLINE_CENTERED, settings: (w, d) => withRings(hobRings(w, d - rangeCookerStrip(d))) },
  mirror: plain(mirror, HIDDEN_INSIDE),
  picture: plain(picture, HIDDEN_INSIDE),
  plant: plain(plant),
  rug: {
    def: rug,
    box: OUTLINE_INSIDE,
    settings: (w, d, r) => {
      noteCap(r, rugTicks(w, d), 'fringe ticks')
      return {}
    }
  },
  shrub: plain(shrub),
  tree: plain(tree)
}

/** The OFP types drawn as their rectangle, with no note: `other`, for anything that fits no type. */
export const RECTANGLE_TYPES: readonly string[] = ['other']

/** Every OFP type this layer knows. */
export const ITEM_TYPES: readonly string[] = [...Object.keys(ITEM_SYMBOLS), ...RECTANGLE_TYPES]

// --- Drawing ----------------------------------------------------------------

/** Whether the bounds lie within the rectangle `w` × `d` about the origin. */
export function withinRectangle (b: Bounds | null, w: number, d: number): boolean {
  if (b === null) return false
  const tol = 1e-9 * Math.max(1, w, d)
  return b.minX >= -w / 2 - tol && b.maxX <= w / 2 + tol && b.minY >= -d / 2 - tol && b.maxY <= d / 2 + tol
}

/** The item's rectangle, stroked as given. */
function rectangle (stroke: RoleStroke, w: number, d: number, mapping: OfpMapping): Primitive[] {
  return lowerDrawn({ primitives: roleBox(stroke, -w / 2, d / 2, w / 2, -d / 2) }, mapping, itemPart)
}

function drawSymbol (type: string, symbol: ItemSymbol, w: number, d: number, mapping: OfpMapping, r: Report): Primitive[] {
  const settings = symbol.settings !== undefined ? symbol.settings(w, d, r) : {}
  if (settings === null) {
    r.dropCaps()
    r.note('drawn-as-box', `The ${type} at ${size(w, d)} is too small for its symbol, so it is drawn as its box.`)
    return rectangle(symbol.box, w, d, mapping)
  }
  const def = symbol.def
  const drawn = def.draw({ ...defaultParams(def), ...settings, width: w, length: d }, { ...defaultEnv(def), ...mapping.env })
  const lowered = lowerDrawn(drawn, mapping, itemPart)
  if (!withinRectangle(drawingBounds(lowered), w, d)) {
    // A cap describes nothing drawn once the box is drawn instead.
    r.dropCaps()
    // Once is enough: an appliance too small for its pictogram has said so.
    if (!r.notes.some(n => n.code === 'drawn-as-box')) r.note('drawn-as-box', `The ${type}'s symbol does not fit in ${size(w, d)}, so it is drawn as its box.`)
    return rectangle(symbol.box, w, d, mapping)
  }
  return lowered
}

/**
 * An item (OFP 18), in its own frame: centred on the origin, `width` along x,
 * its back at +y. The caller places it (position, rotation, mirror) and adds
 * its label. `width` and `depth` are required and positive; otherwise the
 * drawing is empty, noted `invalid-value`. A type this package draws no
 * symbol for draws the rectangle, noted `unknown-type` unless it is `other`. A symbol that would reach outside the rectangle
 * draws the rectangle instead, noted `drawn-as-box`.
 */
export function drawOfpItem (input: OfpItemInput, paint?: SymbolPaint): SymbolDrawing {
  return runSymbol(report => {
    const x = requireRecord(report, input, 'The item')
    const width = requireNumber(report, x.width, 'width', { positive: true, length: true })
    const depth = requireNumber(report, x.depth, 'depth', { positive: true, length: true })
    const mapping = ofpMapping(report, paint, 'item')
    const type = x.type
    if (typeof type === 'string' && Object.hasOwn(ITEM_SYMBOLS, type)) {
      return drawSymbol(type, ITEM_SYMBOLS[type], width, depth, mapping, report)
    }
    if (typeof type !== 'string' || !RECTANGLE_TYPES.includes(type)) {
      // Cut by code points, so a character outside the BMP is never split.
      const points = typeof type === 'string' ? [...type] : []
      const shown = typeof type === 'string'
        ? JSON.stringify(points.length > 40 ? points.slice(0, 40).join('') + '…' : type)
        : type === undefined ? 'missing' : type === null ? 'null' : `a ${Array.isArray(type) ? 'list' : typeof type}`
      report.note('unknown-type', `The item type ${shown} is not known, so the item is drawn as its rectangle.`)
    }
    return rectangle(OUTLINE_INSIDE, width, depth, mapping)
  })
}
