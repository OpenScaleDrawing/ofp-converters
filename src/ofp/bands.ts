// The bands OFP draws in, back to front (OFP §6.3). An element that states no
// `stacking.band` is in the band of its list; a filled shape is in `filledShapes`.
export const BANDS: readonly string[] = ['back', 'images', 'areas', 'rooms', 'filledShapes', 'floorOpenings', 'stairs', 'walls', 'separators', 'openings',
  'items', 'worktops', 'shapes', 'dimensions', 'compasses', 'scaleBars', 'labels', 'front']
