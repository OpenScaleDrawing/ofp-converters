// The SimpleDraw → OFP report's kinds, as data, in the order the report lists
// them. "Lost" holds what the OFP file does not have at all: only what SimpleDraw
// itself drops when it loads the file. "Kept in the file, but other tools won't
// show" holds what the converter keeps but another OFP reader will not draw as
// SimpleDraw does. Each kept kind is a test the forward rules run on the original
// element; `other` is the catch-all every residue entry with no declaration falls
// to (declarations.ts). See DESIGN-NOTES.md, "The loss report".

export interface ExportKind {
  key: string
  // The wording after the count, for one element and for several.
  one: string
  many: string
}

export const LOST_DROPPED: ExportKind = {
  key: 'dropped',
  one: 'unfinished, deleted or broken element, dropped as SimpleDraw drops it on load',
  many: 'unfinished, deleted or broken elements, dropped as SimpleDraw drops them on load'
}

export const LOST_ATTACHMENTS: ExportKind = {
  key: 'attachments',
  one: 'text attachment to something that is not an item, dropped as SimpleDraw drops it on load',
  many: 'text attachments to something that is not an item, dropped as SimpleDraw drops them on load'
}

// A curve whose list names a point that is not there, or one twice running.
export const LOST_KNOTS: ExportKind = {
  key: 'curve points',
  one: 'curve with a missing or repeated point, taken out as SimpleDraw takes it out on load',
  many: 'curves with missing or repeated points, taken out as SimpleDraw takes them out on load'
}

// A door or window the app keeps but never draws, nor cuts its wall for: one at a
// negative position, which OFP cannot hold, or one running past an end of its wall,
// which OFP holds and other tools draw.
export const LOST_UNDRAWN: ExportKind = {
  key: 'undrawn openings',
  one: 'door or window at a negative position or past an end of its wall, which SimpleDraw does not draw',
  many: 'doors and windows at a negative position or past an end of their wall, which SimpleDraw does not draw'
}

export const KEPT_KINDS: readonly ExportKind[] = [
  // Followed by the number of chairs, summed over the tables counted.
  { key: 'chairs', one: 'table drawn with chairs', many: 'tables drawn with chairs' },
  { key: 'appliance marks', one: 'appliance mark (letters and icons)', many: 'appliance marks (letters and icons)' },
  { key: 'unit fronts', one: 'unit with door or drawer fronts', many: 'units with door or drawer fronts' },
  { key: 'hob burners', one: 'hob with burners', many: 'hobs with burners' },
  {
    key: 'electrical symbols',
    one: 'electrical or lighting symbol, drawn as a labelled box without its identifier',
    many: 'electrical and lighting symbols, drawn as labelled boxes without their identifiers'
  },
  { key: 'unknown items', one: 'item of a type this converter does not know', many: 'items of a type this converter does not know' },
  { key: 'items', one: 'item drawn differently', many: 'items drawn differently' },
  // Stored drawing-wide floor, unit carcass or unit handle colours add "and the
  // floor colour", "and the floor and unit handle colours" and so on.
  { key: '3D detail', one: 'item with 3D detail (part colours, drawer and shelf counts)', many: 'items with 3D detail (part colours, drawer and shelf counts)' },
  { key: 'line ends', one: 'line with arrowheads or other line ends', many: 'lines with arrowheads or other line ends' },
  { key: 'dash lengths', one: 'dashed line with a different dash length', many: 'dashed lines with a different dash length' },
  { key: 'no outline', one: 'shape with no outline, drawn by other tools with a thin one', many: 'shapes with no outline, drawn by other tools with a thin one' },
  { key: 'faded images', one: 'faded image (drawn at full strength by other tools)', many: 'faded images (drawn at full strength by other tools)' },
  {
    key: 'measurement figures',
    one: 'line or item with measurement figures other tools won\'t show (intervals, item sizes, gaps)',
    many: 'lines and items with measurement figures other tools won\'t show (intervals, item sizes, gaps)'
  },
  { key: 'slide arrows', one: 'sliding door drawn without arrows', many: 'sliding doors drawn without arrows' },
  { key: 'compass details', one: 'compass with its own label or proportions', many: 'compasses with their own label or proportions' },
  { key: 'compass directions', one: 'compass pointing a different way; other tools point them all up', many: 'compasses pointing different ways; other tools point them all up' },
  { key: 'scale bars', one: 'scale bar (SimpleDraw\'s ticks, labels and thickness)', many: 'scale bars (SimpleDraw\'s ticks, labels and thickness)' },
  {
    key: 'wall colours',
    one: 'wall with a colour that is not text, drawn white by other tools; SimpleDraw stops drawing there, and leaves out this wall and much of what comes after it',
    many: 'walls with a colour that is not text, drawn white by other tools; SimpleDraw stops drawing at the first of them, and leaves out that wall and much of what comes after it'
  },
  { key: 'wall corners', one: 'wall or line corner drawn differently', many: 'wall and line corners drawn differently' },
  { key: 'thick lines in 3D', one: 'plain line with width, which SimpleDraw raises in 3D', many: 'plain lines with width, which SimpleDraw raises in 3D' },
  { key: 'centred curves', one: 'curve with uneven sides, drawn centred', many: 'curves with uneven sides, drawn centred' },
  { key: 'dimensions', one: 'dimension that may show a different length or be drawn differently', many: 'dimensions that may show a different length or be drawn differently' },
  { key: 'openings', one: 'door or window drawn differently', many: 'doors and windows drawn differently' },
  { key: 'staircases', one: 'staircase drawn differently', many: 'staircases drawn differently' },
  {
    key: 'drawing order',
    one: "element drawn in a different order where it overlaps, because SimpleDraw draws one between two parts of the other: a staircase's flights, or a shape's fill and outline",
    many: "elements drawn in a different order where they overlap, because SimpleDraw draws one between two parts of the other: a staircase's flights, or a shape's fill and outline"
  },
  {
    key: 'outlines over fills',
    one: 'shape whose outline SimpleDraw draws over the fill of a shape in front of it',
    many: 'shapes whose outlines SimpleDraw draws over the fills of shapes in front of them'
  },
  { key: 'cropped images', one: 'cropped image, shown uncropped', many: 'cropped images, shown uncropped' },
  {
    key: 'linked images',
    one: 'image linked from SimpleDraw\'s image store: anyone with the link can fetch it, and it stops showing if the image or the account is deleted',
    many: 'images linked from SimpleDraw\'s image store: anyone with the link can fetch them, and they stop showing if the image or the account is deleted'
  },
  { key: 'image placeholders', one: 'empty image frame, which SimpleDraw draws as a placeholder', many: 'empty image frames, which SimpleDraw draws as placeholders' },
  { key: 'texts of no size', one: 'text with a size of 0 or less', many: 'texts with a size of 0 or less' },
  { key: 'other', one: 'element with other SimpleDraw-only detail', many: 'elements with other SimpleDraw-only detail' }
]

export const CATCH_ALL = 'other'

export const KEPT_KEYS: ReadonlySet<string> = new Set(KEPT_KINDS.map(k => k.key))

// What stands for the drawing's header where a kind counts elements: a stored
// floor colour counts it under 3D detail, and an undeclared header entry puts it
// under the catch-all. SimpleDraw ids never hold brackets, so it cannot clash.
export const HEADER_ID = '(header)'
