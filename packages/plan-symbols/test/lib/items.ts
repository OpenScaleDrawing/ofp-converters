// Item symbols in the suites: each type's typical size, and helpers that draw
// an item and read its pieces.

import assert from 'node:assert/strict'
import { drawOfpItem } from '../../src/index.ts'
import type { Bounds, Primitive, SymbolDrawing, SymbolPaint } from '../../src/index.ts'
import { noSafetyNet } from './check.ts'

/** Each type with a symbol at a typical size, width × depth in metres. */
export const TYPICAL: Readonly<Record<string, readonly [number, number]>> = {
  armchair: [0.9, 0.9],
  sofa: [2.4, 0.9],
  twoSeatSofa: [1.6, 0.9],
  bath: [1.7, 0.75],
  shower: [0.9, 0.9],
  showerTray: [0.8, 0.8],
  toilet: [0.4, 0.65],
  basin: [0.5, 0.4],
  bed: [1.4, 2],
  singleBed: [0.9, 2],
  doubleBed: [1.4, 2],
  kingBed: [1.5, 2],
  bedsideTable: [0.45, 0.4],
  sideTable: [0.5, 0.5],
  chestOfDrawers: [0.8, 0.45],
  wardrobe: [1.5, 0.6],
  sideboard: [1.6, 0.45],
  cupboard: [1, 0.4],
  wallCabinet: [0.6, 0.32],
  kitchenCabinet: [0.6, 0.6],
  kitchenSink: [0.8, 0.6],
  stovetop: [0.6, 0.52],
  extractorHood: [0.6, 0.5],
  fridgeFreezer: [0.6, 0.65],
  fridge: [0.6, 0.65],
  cotBed: [0.7, 1.4],
  filingCabinet: [0.47, 0.62],
  kitchenIsland: [1.2, 0.9],
  diningTable: [1.8, 0.9],
  diningChair: [0.45, 0.5],
  deskChair: [0.6, 0.6],
  oven: [0.6, 0.6],
  dishwasher: [0.6, 0.6],
  washingMachine: [0.6, 0.6],
  tumbleDryer: [0.6, 0.6],
  shelves: [0.8, 0.3],
  bookcase: [0.8, 0.3],
  wallShelf: [0.8, 0.25],
  coffeeTable: [1.1, 0.6],
  desk: [1.2, 0.6],
  gardenTable: [1, 1],
  tvStand: [1.2, 0.4],
  tvUnit: [1.6, 0.45],
  tv: [1.2, 0.08],
  barStool: [0.4, 0.4],
  floorLamp: [0.4, 0.4],
  ottoman: [0.6, 0.6],
  uprightPiano: [1.5, 0.6],
  radiator: [1, 0.1],
  rangeCooker: [1, 0.6],
  mirror: [0.6, 0.03],
  picture: [0.6, 0.03],
  plant: [0.4, 0.4],
  rug: [2, 1.4],
  shrub: [1, 1],
  tree: [3, 3]
}

/** An item drawn through the public entry point, failing on either safety net. */
export function drawItem (type: string, width: number, depth: number, paint?: SymbolPaint): SymbolDrawing {
  return noSafetyNet(drawOfpItem({ type, width, depth }, paint), `${type} ${width} × ${depth}`)
}

export const codes = (d: SymbolDrawing): string[] => d.notes.map(n => n.code)

/** A closed polyline's bounding box. */
export function boxOf (p: Primitive): Bounds {
  assert.ok(p.kind === 'polyline' && p.closed, `${p.kind} is not a closed polyline`)
  const xs = p.points.map(q => q.x)
  const ys = p.points.map(q => q.y)
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

/** Whether a box equals [minX, minY, maxX, maxY] to 1e-9. */
export function sameBox (b: Bounds, [minX, minY, maxX, maxY]: readonly [number, number, number, number]): boolean {
  const near = (a: number, c: number): boolean => Math.abs(a - c) <= 1e-9
  return near(b.minX, minX) && near(b.minY, minY) && near(b.maxX, maxX) && near(b.maxY, maxY)
}

/** Asserts the drawing is exactly the item's rectangle: one closed polyline on its edges. */
export function assertRectangle (d: SymbolDrawing, w: number, depth: number, label: string): Primitive {
  assert.equal(d.primitives.length, 1, `${label}: ${d.primitives.length} primitives`)
  const p = d.primitives[0]
  assert.ok(sameBox(boxOf(p), [-w / 2, -depth / 2, w / 2, depth / 2]), `${label}: not the rectangle`)
  return p
}
