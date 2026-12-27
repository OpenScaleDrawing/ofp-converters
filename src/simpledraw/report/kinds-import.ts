// The OFP → SimpleDraw report's kinds, as data, in the order the report lists
// them. Three sections: "Repaired" (what the file got wrong and the import put
// right), "Lost" (what the SimpleDraw file does not hold at all) and "Changed to
// fit SimpleDraw" (what it holds in another form, so it draws differently).
//
// Within a section, the lines about the file as a whole lead (the version line;
// the canvas, the move and the levels), then the element kinds in the order of
// the format's topics (walls, curves, openings, items, labels, staircases, shapes,
// compasses, images, dimensions, drawing order), then what OFP holds that
// SimpleDraw has nowhere to put (levels, tags, views, separators, rooms, areas,
// floor openings, metadata, other tools' extensions), then, in "Lost", what the
// converter's own extension could not give back. A rule that changes an element
// to fit SimpleDraw sits with that element's topic.
//
// An element kind counts OFP elements, each once, and lists their ids; its wording
// takes `{noun}` (the element's kind, "wall", "opening") or `{detail}` where the
// line names one; `{view}` names a view. A file kind is one line with no count.
// See DESIGN-NOTES.md, "The loss report".

export type ImportSection = 'Repaired' | 'Lost' | 'Changed to fit SimpleDraw' | 'Refused'

export interface ImportKind {
  key: string
  section: ImportSection
  // A file kind has `line` only; an element kind has `one` and `many`.
  line?: string
  one?: string
  many?: string
}

const element = (key: string, section: ImportSection, one: string, many: string): ImportKind => ({ key, section, one, many })
const file = (key: string, section: ImportSection, line: string): ImportKind => ({ key, section, line })

// The noun for one element of each OFP list, and for several.
export const NOUNS: Readonly<Record<string, readonly [string, string]>> = {
  walls: ['wall', 'walls'],
  separators: ['separator', 'separators'],
  openings: ['opening', 'openings'],
  rooms: ['room', 'rooms'],
  areas: ['area', 'areas'],
  stairs: ['staircase', 'staircases'],
  floorOpenings: ['floor opening', 'floor openings'],
  items: ['item', 'items'],
  worktops: ['worktop', 'worktops'],
  shapes: ['shape', 'shapes'],
  labels: ['label', 'labels'],
  dimensions: ['dimension', 'dimensions'],
  images: ['image', 'images'],
  compasses: ['compass', 'compasses'],
  scaleBars: ['scale bar', 'scale bars'],
  levels: ['level', 'levels'],
  views: ['view', 'views']
}

const R: ImportSection = 'Repaired'
const L: ImportSection = 'Lost'
const C: ImportSection = 'Changed to fit SimpleDraw'

export const IMPORT_KINDS: readonly ImportKind[] = [
  // ---- Refused: no SimpleDraw file is written -------------------------------------
  file('refused/not-json', 'Refused', 'The file is not JSON; no SimpleDraw file was written'),
  file('refused/not-an-object', 'Refused', 'The file is {detail}, not a JSON object; no SimpleDraw file was written'),
  file('refused/no-version', 'Refused', 'The file has no openfloorplan version string; no SimpleDraw file was written'),
  file('refused/too-large', 'Refused', 'The file is too large for this version of the converter: {detail}; no SimpleDraw file was written'),

  // ---- Repaired: in the order of OFP's repair table ---------------------------------
  file('version', R, 'File says OFP version {detail}, which this converter does not know; read as 0.0.1'),
  element('missing-property', R, '{noun} missing a required property, or with one of the wrong type, dropped', '{noun} missing a required property, or with one of the wrong type, dropped'),
  element('zero-length', R, '{noun} whose ends are the same point, dropped', '{noun} whose ends are the same point, dropped'),
  element('list-not-a-list', R, 'element list written as something other than a list, read as absent', 'element lists written as something other than a list, read as absent'),
  file('file-property-wrong-type', R, 'The file\'s {detail} is not a value OFP 0.0.1 allows there; read as absent'),
  element('property-wrong-type', R, '{noun} with an optional property of the wrong type, read as absent', '{noun} with an optional property of the wrong type, read as absent'),
  element('invalid-part', R, '{noun} with an invalid {detail}, the {detail} dropped', '{noun} with an invalid {detail}, the {detail} dropped'),
  element('stair-no-segments', R, 'staircase left with no valid segment, dropped', 'staircases left with no valid segment, dropped'),
  element('id-characters', R, 'id with characters OFP does not allow, each replaced with _', 'ids with characters OFP does not allow, each replaced with _'),
  element('ring-repeats-first', R, 'outline that repeats its first point at the end, the repeated point dropped', 'outlines that repeat their first point at the end, the repeated point dropped'),
  element('levels-sorted', R, 'level listed out of elevation order, sorted', 'levels listed out of elevation order, sorted'),
  element('tag-unknown-value', R, 'element with a tag of unknown value in a reserved namespace, that tag ignored', 'elements with a tag of unknown value in a reserved namespace, that tag ignored'),
  element('tags-two-in-namespace', R, 'element with two tags in one reserved namespace, those tags ignored', 'elements with two tags in one reserved namespace, those tags ignored'),
  element('duplicate-id', R, 'element whose id was already used, given a new id', 'elements whose id was already used, given a new id'),
  element('reference-wrong-type', R, 'reference to an element of the wrong type, treated as missing', 'references to an element of the wrong type, treated as missing'),
  element('opening-no-wall', R, 'opening whose wall does not exist, dropped', 'openings whose walls do not exist, dropped'),
  element('hosted-item-placed', R, 'item whose wall does not exist, placed at its derived position', 'items whose walls do not exist, placed at their derived position'),
  element('hosted-item-dropped', R, 'item whose wall does not exist, dropped', 'items whose walls do not exist, dropped'),
  element('stair-from-not-landing', R, 'staircase starting on something that is not a landing of another staircase, read as starting on the first level', 'staircases starting on something that is not a landing of another staircase, read as starting on the first level'),
  element('stair-from-loop', R, 'staircase whose start leads round in a loop, read as starting on the first level', 'staircases whose start leads round in a loop, read as starting on the first level'),
  file('default-view-missing', R, 'The default view names a view that does not exist; read as absent'),
  element('level-missing', R, 'element names a level that does not exist, read as on the first level', 'elements name a level that does not exist, read as on the first level'),
  // A shape, label, dimension, image, compass or scale bar with no level is on none.
  element('level-missing-none', R, 'element names a level that does not exist, read as on no level', 'elements name a level that does not exist, read as on no level'),
  element('stair-to-missing', R, 'staircase arriving at a level that does not exist, read as having no stated rise', 'staircases arriving at a level that does not exist, read as having no stated rise'),
  element('stair-to-missing-rise', R, 'staircase arriving at a level that does not exist, read as rising by its own rise', 'staircases arriving at a level that does not exist, read as rising by their own rise'),
  element('stair-to-not-above-rise', R, 'staircase arriving at a level no higher than where it starts, read as rising by its own rise', 'staircases arriving at a level no higher than where they start, read as rising by their own rise'),
  element('label-target-placed', R, 'label attached to an element that does not exist, placed at its derived position', 'labels attached to an element that does not exist, placed at their derived position'),
  element('label-target-dropped', R, 'label attached to an element that does not exist, dropped', 'labels attached to an element that does not exist, dropped'),
  element('dimension-target-derived', R, 'dimension of an element that does not exist, drawn between its derived ends', 'dimensions of an element that does not exist, drawn between their derived ends'),
  element('dimension-target-dropped', R, 'dimension of an element that does not exist, dropped', 'dimensions of an element that does not exist, dropped'),
  element('reference-missing', R, 'reference to an element that does not exist, read as absent', 'references to an element that does not exist, read as absent'),
  element('connection-to-itself', R, '{noun} connected to itself, the connection ignored', '{noun} connected to themselves, those connections ignored'),
  element('head-lowered', R, 'opening whose head is above its wall\'s top, lowered to it', 'openings whose head is above their wall\'s top, lowered to it'),
  element('head-dropped', R, 'opening whose sill is at or within 0.1 mm of its wall\'s top, dropped', 'openings whose sills are at or within 0.1 mm of their walls\' tops, dropped'),
  element('unknown-item-type', R, 'item of a type OFP 0.0.1 does not define, read as other', 'items of a type OFP 0.0.1 does not define, read as other'),
  element('unknown-opening-kind', R, 'opening of a kind OFP 0.0.1 does not define, read as a doorway', 'openings of a kind OFP 0.0.1 does not define, read as a doorway'),
  element('unknown-operation', R, 'opening with an operation OFP 0.0.1 does not define, drawn closed', 'openings with an operation OFP 0.0.1 does not define, drawn closed'),
  element('unknown-shape-kind', R, 'shape of a kind OFP 0.0.1 does not define, dropped', 'shapes of a kind OFP 0.0.1 does not define, dropped'),
  element('unknown-segment-type', R, 'staircase with a segment of a type OFP 0.0.1 does not define, the segment dropped', 'staircases with a segment of a type OFP 0.0.1 does not define, the segment dropped'),
  element('unknown-value', R, '{noun} with a value OFP 0.0.1 does not define, dropped', '{noun} with a value OFP 0.0.1 does not define, dropped'),
  element('unknown-band', R, 'element in a drawing band OFP 0.0.1 does not define, given its own band', 'elements in a drawing band OFP 0.0.1 does not define, given their own band'),

  // ---- Lost: element kinds, by topic ----------------------------------------------------
  element('wall-height', L, 'wall with a height other than 2.4 m', 'walls with a height other than 2.4 m'),
  element('wall-material', L, 'wall with a material or face finishes', 'walls with a material or face finishes'),
  element('wall-open', L, 'open wall (railings or balustrades), drawn solid', 'open walls (railings or balustrades), drawn solid'),
  element('curve-handles', L, 'curve whose handles SimpleDraw does not keep: it draws its own curve through the points', 'curves whose handles SimpleDraw does not keep: it draws its own curve through the points'),
  element('curve-fill', L, 'closed curve with a fill, which SimpleDraw does not fill', 'closed curves with a fill, which SimpleDraw does not fill'),
  element('opening-overhang', L, 'opening past an end of its wall, which SimpleDraw does not draw', 'openings past an end of their wall, which SimpleDraw does not draw'),
  element('arch-rise', L, 'arched opening with a rise SimpleDraw does not draw', 'arched openings with a rise SimpleDraw does not draw'),
  element('arch-dropped', L, 'arched opening SimpleDraw draws without its arch (a door, a window, one with a sill, or one 2.4 m tall)', 'arched openings SimpleDraw draws without their arch (doors, windows, ones with a sill, or ones 2.4 m tall)'),
  element('door-sill', L, 'door with a sill height, drawn from the floor', 'doors with a sill height, drawn from the floor'),
  element('opening-material', L, 'opening with a material, reveal finish or leaf construction', 'openings with a material, reveal finish or leaf construction'),
  element('window-operation', L, 'window that opens (operation), drawn fixed', 'windows that open (operation), drawn fixed'),
  element('item-mirror', L, 'mirrored item of a type SimpleDraw does not mirror', 'mirrored items of a type SimpleDraw does not mirror'),
  element('item-height-dropped', L, 'hob or extractor hood with a height, which SimpleDraw does not keep', 'hobs and extractor hoods with a height, which SimpleDraw does not keep'),
  element('symbol-3d-dropped', L, 'electrical symbol with a height, elevation or finish, which SimpleDraw does not keep', 'electrical symbols with a height, elevation or finish, which SimpleDraw does not keep'),
  element('item-host', L, 'item hosted on a wall: the link to the wall', 'items hosted on a wall: the link to the wall'),
  element('label-turns', L, 'label that turns with what it is attached to: the turning', 'labels that turn with what they are attached to: the turning'),
  element('label-attachment', L, 'label attached to something SimpleDraw cannot attach text to: the attachment', 'labels attached to something SimpleDraw cannot attach text to: the attachment'),
  element('label-no-place', L, 'label attached to an element with no center and no derived position, not written', 'labels attached to elements with no center and no derived position, not written'),
  element('label-line-spacing', L, 'label with its own line spacing', 'labels with their own line spacing'),
  element('worktop-unmatched', L, 'worktop that does not match a run of kitchen units', 'worktops that do not match a run of kitchen units'),
  element('worktop-absorbed', L, 'worktop absorbed into its kitchen units, without its material or its own thickness', 'worktops absorbed into their kitchen units, without their material or their own thickness'),
  element('stair-one-riser', L, 'staircase with a flight of one riser, which SimpleDraw cannot draw', 'staircases with a flight of one riser, which SimpleDraw cannot draw'),
  element('stair-from-landing', L, 'staircase starting on another\'s landing: the link between them', 'staircases starting on another\'s landing: the link between them'),
  element('stair-finish', L, 'staircase with a structure finish or finish material', 'staircases with a structure finish or finish material'),
  element('shape-fill', L, 'filled outline written as lines, without its fill', 'filled outlines written as lines, without their fill'),
  element('shape-holes', L, 'shape with holes: the holes', 'shapes with holes: the holes'),
  element('compass-symbol', L, 'compass symbol', 'compass symbols'),
  element('scale-divisions', L, 'scale bar with its own divisions', 'scale bars with their own divisions'),
  element('scale-units', L, 'scale bar with its own units', 'scale bars with their own units'),
  element('image-outside', L, 'image from outside SimpleDraw\'s store', 'images from outside SimpleDraw\'s store'),

  // ---- Lost: what SimpleDraw has nowhere to put ------------------------------------------
  element('levels', L, 'level: its name, elevation and height', 'levels: names, elevations and heights'),
  element('tags', L, 'element with tags', 'elements with tags'),
  element('locks', L, 'element with a lock', 'elements with locks'),
  element('element-name', L, '{noun} with a name, which SimpleDraw does not keep', '{noun} with names, which SimpleDraw does not keep'),
  element('element-style', L, '{noun} with its own style (stroke, fill, width or dash), which SimpleDraw does not keep', '{noun} with their own styles (stroke, fill, width or dash), which SimpleDraw does not keep'),
  element('views', L, 'view: its rules and bounds', 'views: their rules and bounds'),
  file('canvas-view-properties', L, 'The {view} view\'s other properties ({detail})'),
  file('canvas-view-id', L, 'The {view} view\'s id'),
  file('canvas-view-id-and-properties', L, 'The {view} view\'s id and other properties ({detail})'),
  element('confidence', L, 'confidence value', 'confidence values'),
  // Derived values the import does not use to place anything.
  element('derived', L, 'element with derived values SimpleDraw does not use', 'elements with derived values SimpleDraw does not use'),
  element('inherit-tags', L, 'opening or item saying whether it takes its wall\'s tags (inheritTags)', 'openings and items saying whether they take their wall\'s tags (inheritTags)'),
  element('room-use', L, 'room use', 'room uses'),
  element('room-finish', L, 'room floor finish', 'room floor finishes'),
  element('room-unnamed', L, 'room with neither a name nor a use, not written', 'rooms with neither a name nor a use, not written'),
  element('area-finish', L, 'area floor finish', 'area floor finishes'),
  element('floor-opening-lost', L, 'floor opening with no outline SimpleDraw can draw, lost', 'floor openings with no outline SimpleDraw can draw, lost'),
  element('floor-opening-stair', L, 'floor opening: its staircase link', 'floor openings: their staircase links'),
  file('metadata', L, 'The file\'s metadata other than its name and description ({detail})'),
  file('north-angle', L, 'The north angle: SimpleDraw keeps north only on a compass, and the file has none'),
  file('unknown-properties', L, 'The file\'s properties OFP 0.0.1 does not define ({detail})'),
  element('other-extensions', L, 'element with another tool\'s extension', 'elements with other tools\' extensions'),
  file('file-extensions', L, 'The file\'s extensions from other tools ({detail})'),

  // ---- Lost: what SimpleDraw's own extension could not give back ---------------------------
  element('changed-by-another-tool', L, 'element changed by another tool: its SimpleDraw-only detail was not restored', 'elements changed by another tool: their SimpleDraw-only detail was not restored'),
  element('not-restored', L, 'element whose SimpleDraw-only detail could not be restored', 'elements whose SimpleDraw-only detail could not be restored'),
  element('duplicate-residue', L, 'element whose id was already used: its SimpleDraw-only detail, written for the first element with that id, was not restored', 'elements whose ids were already used: their SimpleDraw-only detail, written for the first elements with those ids, was not restored'),
  element('sizes-fixed', L, 'label whose sizes are now fixed text, because the element it read was changed or removed', 'labels whose sizes are now fixed text, because the elements they read were changed or removed'),
  file('header-changed', L, 'The drawing\'s {detail} was changed by another tool; its original form was not restored'),
  file('header-changed-several', L, 'The drawing\'s {detail} were changed by another tool; their original form was not restored'),
  element('residue-elements-dropped', L, 'SimpleDraw-only element dropped, because another tool changed or removed what it was on', 'SimpleDraw-only elements dropped, because another tool changed or removed what they were on'),
  element('residue-elements-host-changed', L, 'SimpleDraw-only element kept on a line another tool changed, where it may now lie elsewhere', 'SimpleDraw-only elements kept on lines another tool changed, where they may now lie elsewhere'),
  element('residue-elements-unusable', L, 'SimpleDraw-only element dropped, because SimpleDraw could not use it', 'SimpleDraw-only elements dropped, because SimpleDraw could not use them'),
  element('attachments-dropped', L, 'text attachment to something that is not an item, dropped as SimpleDraw drops it on load', 'text attachments to something that is not an item, dropped as SimpleDraw drops them on load'),
  element('attachment-dropped-moved', L, 'label whose text attachment SimpleDraw drops on load, its text drawn where SimpleDraw last stored it, not where the file places the label', 'labels whose text attachments SimpleDraw drops on load, their texts drawn where SimpleDraw last stored them, not where the file places the labels'),
  element('settings-replaced', L, 'wall whose SimpleDraw-only length settings were replaced by a dimension another tool added', 'walls whose SimpleDraw-only length settings were replaced by dimensions another tool added'),
  element('entries-ignored', L, 'entry in the file\'s SimpleDraw extension ignored, because SimpleDraw could not use it', 'entries in the file\'s SimpleDraw extension ignored, because SimpleDraw could not use them'),
  // Anything OFP's checks still find once every repair is made: the converter's
  // own fault, never the file's. No test fixture may produce it.
  file('converter-problem', L, 'The converter found a problem it should have repaired: {detail}'),
  element('still-invalid', L, '{noun} dropped: still invalid after repair ({detail})', '{noun} dropped: still invalid after repair ({detail})'),
  // The guard (import/unconverted.ts): an OFP element no rule takes, listed rather
  // than dropped silently. No test fixture may produce it.
  element('not-converted', L, 'element this converter cannot convert ({detail})', 'elements this converter cannot convert ({detail})'),

  // ---- Changed to fit SimpleDraw: the file, then element kinds by topic --------------------
  file('canvas-not-a-box', C, 'Canvas taken from the box around the file\'s {view} view, which is not a rectangle on the axes'),
  file('canvas-clamped', C, 'Canvas reduced to SimpleDraw\'s largest, 5000 m on a side'),
  file('moved', C, 'Drawing moved by ({detail}) to center it on SimpleDraw\'s canvas'),
  file('decimal-feet', C, 'The file\'s display unit, decimal feet (ft), shown as feet and inches'),
  element('levels-side-by-side', C, 'level placed side by side, because its offset would draw it on top of another', 'levels placed side by side, because their offsets would draw them on top of each other'),
  element('level-names', C, 'level name added as text', 'level names added as text'),
  element('beyond-canvas', C, 'element lies beyond SimpleDraw\'s largest canvas; it still loads', 'elements lie beyond SimpleDraw\'s largest canvas; they still load'),
  element('moved-no-length', C, '{noun} drawn with no length, its ends rounded to one point when moved', '{noun} drawn with no length, their ends rounded to one point when moved'),
  element('moved-part-no-length', C, '{noun} drawn with a side or part of no length, two of its points rounded to one when moved', '{noun} drawn with a side or part of no length, two of their points rounded to one when moved'),
  element('corner-joined', C, 'wall corner joined by moving its ends', 'wall corners joined by moving their ends'),
  // Counts corners, and lists the later wall of each once.
  element('corner-unstated', C, 'wall corner joined, where two wall ends meet and the file states no connection', 'wall corners joined, where two wall ends meet and the file states no connection'),
  element('corner-too-far', C, 'wall corner too far apart to join', 'wall corners too far apart to join'),
  element('corner-too-short', C, 'wall too short to join at a corner, left unjoined', 'walls too short to join at a corner, left unjoined'),
  // Counts places, and lists each wall with an end at one once.
  element('three-ends-unjoined', C, 'place where three or more wall ends meet, left unjoined', 'places where three or more wall ends meet, left unjoined'),
  element('t-end-moved', C, 'wall end moved onto the wall it meets', 'wall ends moved onto the wall they meet'),
  element('t-unjoined', C, 'T-junction SimpleDraw draws unjoined', 'T-junctions SimpleDraw draws unjoined'),
  element('t-too-short', C, 'wall too short to join at a T-junction, left unjoined', 'walls too short to join at a T-junction, left unjoined'),
  element('three-walls', C, 'wall where three or more meet, cut square', 'walls where three or more meet, cut square'),
  element('twist-kept', C, 'wall corner where the walls run head to head or tail to tail, drawn with a notch', 'wall corners where the walls run head to head or tail to tail, drawn with a notch'),
  // Each counts ends, and lists each element once.
  element('wall-end-line', C, 'wall end where another line ends, which SimpleDraw may cut at an angle', 'wall ends where another line ends, which SimpleDraw may cut at an angle'),
  element('line-end-met', C, 'wall or line end that meets another line, which SimpleDraw may cut or extend', 'wall or line ends that meet another line, which SimpleDraw may cut or extend'),
  // Counts corners, and lists the wall that states each.
  element('corner-ending', C, 'wall corner drawn square, because SimpleDraw keeps a cap or arrowhead on a wall\'s end', 'wall corners drawn square, because SimpleDraw keeps a cap or arrowhead on a wall\'s end'),
  element('wall-open-line', C, 'open wall (a railing or balustrade) drawn as a plain line, with nothing in 3D', 'open walls (railings or balustrades) drawn as plain lines, with nothing in 3D'),
  element('leaves-clamped', C, 'opening whose leaves were clamped', 'openings whose leaves were clamped'),
  element('opening-height-clamped', C, 'opening with its head above 2.4 m or less than 0.1 m tall, drawn within those limits', 'openings with their heads above 2.4 m or less than 0.1 m tall, drawn within those limits'),
  element('open-angle-capped', C, 'door open wider than 180°, drawn open at 180°', 'doors open wider than 180°, drawn open at 180°'),
  element('door-kind', C, 'door of a kind SimpleDraw does not have, drawn as the nearest kind it has', 'doors of a kind SimpleDraw does not have, drawn as the nearest kind it has'),
  element('rotation-too-large', C, '{noun} with a rotation too large to use, drawn unrotated', '{noun} with rotations too large to use, drawn unrotated'),
  element('label-stair-ambiguous', C, 'label on a staircase several staircases could be, attached to the one with the smallest id', 'labels on a staircase several staircases could be, attached to the one with the smallest id'),
  element('item-no-type', C, 'item of type {detail}, which SimpleDraw has no type for, drawn as a labeled outline', 'items of type {detail}, which SimpleDraw has no type for, drawn as labeled outlines'),
  element('chair-at-table', C, 'dining chair at a table, drawn as one of the table\'s own chairs, which SimpleDraw spaces along the table\'s edge itself', 'dining chairs at tables, drawn as the tables\' own chairs, which SimpleDraw spaces along the tables\' edges itself'),
  element('unit-split', C, 'kitchen unit with an appliance or sink standing in it, drawn as separate units around it', 'kitchen units with appliances or sinks standing in them, drawn as separate units around them'),
  element('oven-in-front', C, 'oven in a taller kitchen unit, drawn standing in front of the unit, which is drawn whole', 'ovens in taller kitchen units, drawn standing in front of the units, which are drawn whole'),
  element('item-flush', C, 'appliance or sink standing in a kitchen unit, drawn as deep as the unit and in line with its back and front', 'appliances and sinks standing in kitchen units, drawn as deep as the units and in line with their backs and fronts'),
  element('item-on-floor', C, 'item SimpleDraw stands on the floor, drawn from the floor up to its top', 'items SimpleDraw stands on the floor, drawn from the floor up to their tops'),
  element('unit-doors', C, 'unit or wardrobe drawn with a door for about each 0.6 m of its width (OFP does not say how its front is divided)', 'units and wardrobes drawn with a door for about each 0.6 m of their width (OFP does not say how their fronts are divided)'),
  element('unit-no-doors', C, 'kitchen unit whose front faces another unit, drawn with no doors', 'kitchen units whose fronts face another unit, drawn with no doors'),
  element('unit-on-floor', C, 'kitchen unit with an elevation, drawn standing on the floor', 'kitchen units with an elevation, drawn standing on the floor'),
  element('unit-raised', C, 'kitchen cabinet lower than SimpleDraw draws one, drawn with its top at 0.332 m', 'kitchen cabinets lower than SimpleDraw draws one, drawn with their top at 0.332 m'),
  element('sink-raised', C, 'kitchen sink lower than SimpleDraw draws one, drawn with its top at 0.58 m', 'kitchen sinks lower than SimpleDraw draws one, drawn with their top at 0.58 m'),
  element('item-fixed-height', C, 'item drawn at the height SimpleDraw fixes for its type', 'items drawn at the height SimpleDraw fixes for their type'),
  element('units-no-worktop-in-file', C, 'kitchen unit with no worktop in the file, given SimpleDraw\'s worktop', 'kitchen units with no worktop in the file, given SimpleDraw\'s worktop'),
  element('units-no-worktop', C, 'kitchen unit with no matching worktop, given SimpleDraw\'s own in 3D', 'kitchen units with no matching worktop, given SimpleDraw\'s own in 3D'),
  element('stair-no-rise', C, 'staircase with no stated rise, given the level height ({detail})', 'staircases with no stated rise, given the level height ({detail})'),
  element('stair-no-rise-part', C, 'staircase with no stated rise, given a rise of {detail}, up to the level height', 'staircases with no stated rise, given a rise of {detail}, up to the level height'),
  element('stair-treads-clamped', C, 'staircase drawn differently: a flight of more than 1000 risers, whose plan SimpleDraw draws with 1000 treads', 'staircases drawn differently: flights of more than 1000 risers, whose plans SimpleDraw draws with 1000 treads'),
  element('stair-going-lengthened', C, 'staircase drawn longer: a flight whose going is under 0.1 mm, drawn 0.1 mm a tread', 'staircases drawn longer: flights whose goings are under 0.1 mm, drawn 0.1 mm a tread'),
  element('stair-landing-thick', C, 'staircase whose landings are drawn one riser thick', 'staircases whose landings are drawn one riser thick'),
  element('stair-top-riser', C, 'staircase whose top riser SimpleDraw\'s 3D view does not draw', 'staircases whose top riser SimpleDraw\'s 3D view does not draw'),
  element('stair-landing-angle', C, 'staircase with a landing that turns by other than 90°, drawn as a flat part', 'staircases with a landing that turns by other than 90°, drawn as a flat part'),
  element('stair-winder', C, 'staircase with winders, written as straight parts', 'staircases with winders, written as straight parts'),
  element('shape-sharp-corner', C, '{noun} with a corner sharper than about 11.5°, whose outline SimpleDraw may draw out past that corner', '{noun} with a corner sharper than about 11.5°, whose outlines SimpleDraw may draw out past that corner'),
  element('image-assets', C, 'image from the file\'s assets, which SimpleDraw shows only if its own image store holds it', 'images from the file\'s assets, which SimpleDraw shows only if its own image store holds them'),
  element('dimension-free', C, 'dimension written as a line with its length shown', 'dimensions written as lines with their length shown'),
  element('dimension-short', C, 'dimension too short for SimpleDraw to show its figure', 'dimensions too short for SimpleDraw to show their figures'),
  element('order', C, 'element drawn in a different order where it overlaps another', 'elements drawn in a different order where they overlap'),
  element('separator', C, 'separator drawn as a dashed line', 'separators drawn as dashed lines'),
  element('room-text', C, 'room written as a text', 'rooms written as texts'),
  element('area-shape', C, 'area written as a shape', 'areas written as shapes'),
  element('area-lines', C, 'area written as lines, without its fill', 'areas written as lines, without their fill'),
  element('area-name', C, 'area name written as a text', 'area names written as texts'),
  element('floor-opening-outline', C, 'floor opening drawn as an outline', 'floor openings drawn as outlines')
]

export const IMPORT_KIND: ReadonlyMap<string, ImportKind> = new Map(IMPORT_KINDS.map(k => [k.key, k]))
