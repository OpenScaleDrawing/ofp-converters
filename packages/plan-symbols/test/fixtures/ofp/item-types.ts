// OpenFloorPlan's item types (OFP 18.1), copied from the `item.type` enum of
// schema/openfloorplan-0.0.1.schema.json at OpenFloorPlan commit 8fa0d8c6,
// the commit svg-renderer pins as `openfloorplan-spec`. A copy, because that
// dependency is svg-renderer's and is not installed for this package; when
// the pin moves, compare the enum and update this list by hand.

export const OFP_ITEM_TYPES: readonly string[] = [
  'armchair', 'barStool', 'basin', 'bath', 'bed', 'bedsideTable', 'bookcase',
  'chestOfDrawers', 'coffeeTable', 'cotBed', 'cupboard', 'desk', 'deskChair',
  'diningChair', 'diningTable', 'dishwasher', 'doubleBed', 'extractorHood',
  'filingCabinet', 'floorLamp', 'fridge', 'fridgeFreezer', 'gardenTable',
  'kingBed', 'kitchenCabinet', 'kitchenIsland', 'kitchenSink', 'mirror',
  'oven', 'ottoman', 'picture', 'plant', 'radiator', 'rangeCooker', 'rug',
  'shelves', 'shower', 'showerTray', 'shrub', 'sideTable', 'sideboard', 'singleBed',
  'sofa', 'stovetop', 'toilet', 'tree', 'tumbleDryer', 'tv', 'tvStand', 'tvUnit',
  'twoSeatSofa', 'uprightPiano', 'wallCabinet', 'wallShelf', 'wardrobe',
  'washingMachine', 'other'
]
