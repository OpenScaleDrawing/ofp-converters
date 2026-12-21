// Every definition in src/format/definitions, found by reading the folder, and
// how this package lowers each: its mapping's family and its part chooser. A
// definition the table does not name is a test failure, so a new one cannot
// escape the format checks.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ItemDefinition } from '../../src/format/define.ts'
import type { PartChooser } from '../../src/ofp/lower.ts'
import type { SymbolFamily } from '../../src/ofp/mapping.ts'
import { compassPart, unknownMarkPart } from '../../src/ofp/compass.ts'
import { scaleBarPart } from '../../src/ofp/scale-bar.ts'
import { itemPart } from '../../src/ofp/lower.ts'

const DEFINITIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'format', 'definitions')

/** How each definition type is lowered here. */
export const DEFINITION_USE: Readonly<Record<string, { family: SymbolFamily, partFor: PartChooser }>> = {
  compassRose: { family: 'compass', partFor: compassPart },
  northArrow: { family: 'compass', partFor: compassPart },
  northUnknown: { family: 'compass', partFor: unknownMarkPart },
  ofpScaleBar: { family: 'scaleBar', partFor: scaleBarPart },
  ...Object.fromEntries([
    'armchair', 'bath', 'bed', 'cotBed', 'cupboard', 'deskChair', 'diningChair', 'dishwasher', 'drawers', 'extractorHood',
    'filingCabinet', 'fridgeFreezer', 'kitchenCabinet', 'kitchenIsland', 'kitchenSink', 'oven', 'shower', 'sideTable',
    'sideboard', 'sink', 'sofa', 'stovetop', 'table', 'toilet', 'tumbleDryer', 'wallCabinet', 'wardrobe', 'washingMachine',
    'barStool', 'bookcase', 'coffeeTable', 'desk', 'floorLamp', 'gardenTable', 'mirror', 'ottoman', 'picture', 'plant',
    'radiator', 'rangeCooker', 'rug', 'shelves', 'shrub', 'tree', 'tv', 'tvStand', 'tvUnit', 'uprightPiano', 'wallShelf'
  ].map(type => [type, { family: 'item' as const, partFor: itemPart }]))
}

function isDefinition (x: unknown): x is ItemDefinition<unknown> {
  if (typeof x !== 'object' || x === null) return false
  const d = x as Record<string, unknown>
  return typeof d.type === 'string' && Array.isArray(d.params) && Array.isArray(d.parts) && typeof d.draw === 'function'
}

/** Every exported definition in the folder, with the file it came from. */
export async function realDefinitions (): Promise<Array<{ file: string, def: ItemDefinition<unknown> }>> {
  const out: Array<{ file: string, def: ItemDefinition<unknown> }> = []
  const files = fs.readdirSync(DEFINITIONS_DIR).filter(f => f.endsWith('.ts')).sort()
  for (const file of files) {
    const mod = await import(pathToFileURL(path.join(DEFINITIONS_DIR, file)).href) as Record<string, unknown>
    for (const value of Object.values(mod)) if (isDefinition(value)) out.push({ file, def: value })
  }
  return out
}
