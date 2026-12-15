// Each item type's category (spec section 18.1), so a view can select items
// by category. Held as data, as the spec's table gives it.

export type ItemCategory = 'furniture' | 'fixture' | 'appliance' | 'decor' | 'other'

const TABLE: Record<ItemCategory, readonly string[]> = {
  furniture: [
    'armchair', 'barStool', 'bed', 'bedsideTable', 'bookcase', 'chestOfDrawers', 'coffeeTable', 'cotBed',
    'cupboard', 'desk', 'deskChair', 'diningChair', 'diningTable', 'doubleBed', 'filingCabinet', 'floorLamp',
    'gardenTable', 'kingBed', 'ottoman', 'shelves', 'sideTable', 'sideboard', 'singleBed', 'sofa', 'tvUnit',
    'twoSeatSofa', 'uprightPiano', 'wardrobe'
  ],
  fixture: [
    'basin', 'bath', 'kitchenCabinet', 'kitchenIsland', 'kitchenSink', 'radiator', 'shower', 'showerTray',
    'toilet', 'wallCabinet', 'wallShelf'
  ],
  appliance: [
    'dishwasher', 'extractorHood', 'fridge', 'fridgeFreezer', 'oven', 'rangeCooker', 'stovetop', 'tumbleDryer',
    'tv', 'tvStand', 'washingMachine'
  ],
  decor: ['mirror', 'picture', 'plant', 'rug', 'shrub', 'tree'],
  other: ['other']
}

const BY_TYPE = new Map<string, ItemCategory>()
for (const [category, types] of Object.entries(TABLE) as Array<[ItemCategory, readonly string[]]>) {
  for (const t of types) BY_TYPE.set(t, category)
}

/** The category of an item type, as read (an unknown type was read as "other"). */
export function itemCategory (type: unknown): ItemCategory {
  return (typeof type === 'string' ? BY_TYPE.get(type) : undefined) ?? 'other'
}

/** Every item type the table lists. */
export function itemTypes (): string[] {
  return [...BY_TYPE.keys()]
}
